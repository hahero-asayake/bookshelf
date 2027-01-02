// LocalFSAdapter - File System Access API ベースの StorageAdapter 実装
//
// 同期フォルダ (ユーザが picker で選択した directory handle) をルートとして
// 読み書きする。Chrome / Edge / Android Capacitor (SAF) で動作。
// Firefox / Safari (iOS PWA 含む) では File System Access API が無いため利用不可。
//
// path は "bookshelves/all.json" のようなスラッシュ区切り文字列。
// adapter 内で split して FileSystemDirectoryHandle を辿る。
//
// 他の場所の変更との照合 (イシュー#1162): 同じフォルダを2台で同期している人や、外のエディタで直した人の分を黙って上書きしない。
// フォルダには版の印 (ETag・sha) が無いので、この端末が最後に読んだ・書いた中身を控え、書く前に今の中身と比べる。
// 違えば書かずに LocalRemoteChangedError を投げる (ハブ・GitHub と同じ結果)。
// 比べてから書くまでの短い間に割り込まれた分は見分けられない (FS API に「変わっていなければ書く」が無いため)。

class LocalFSAdapter extends StorageAdapter {
    constructor() {
        super();
        this.dirHandle = null;
        this._batch = null;
        this._writeQueues = new Map(); // path→Promise。同じファイルの書き込みを順に行う
        this._resetKnown(null);
    }

    // 控えを空にする (フォルダが替わった時)
    _resetKnown(handle) {
        this._knownHandle = handle;
        this._known = new Map();         // path→この端末が最後に読んだ・書いた中身 (null=無かった)。キーが無い＝読んだ事も書いた事も無い
        this._pendingWrites = new Map(); // path→書き始めて、まだ成功の結果を受けていない中身
        this._writeGens = new Map();     // path→書き込みの世代。読みの途中に書き込みがあったら、その読みで控えを動かさない
        this._refusedDeletes = new Set(); // まとめ保存の消す指示を1回止めた path
    }

    // known: 読み書きを始めた時の控え。途中でフォルダが替わっていたら、前のフォルダの中身を新しい控えに入れない
    _remember(path, text, known = this._known) {
        if (known !== this._known) return;
        known.set(path, text);
        this._refusedDeletes.delete(path);
    }

    // ===== 接続管理 =====

    setDirHandle(handle) {
        // 保存のたびに同じ handle が渡り直す・外れたフォルダをつなぎ直す (null の後に同じ handle) 時は、控えを残す
        if (handle && handle !== this._knownHandle) this._resetKnown(handle);
        this.dirHandle = handle;
    }

    hasDirHandle() {
        return !!this.dirHandle;
    }

    isConnected() {
        return !!this.dirHandle;
    }

    // ===== パス解決 =====

    _splitPath(path) {
        const parts = path.split('/').filter(Boolean);
        if (parts.length === 0) {
            throw new Error('LocalFSAdapter: empty path');
        }
        return {
            dirParts: parts.slice(0, -1),
            fileName: parts[parts.length - 1]
        };
    }

    async _resolveDir(pathParts, { create = false } = {}) {
        if (!this.dirHandle) {
            throw new Error('LocalFSAdapter: dirHandle not set');
        }
        let dir = this.dirHandle;
        for (const name of pathParts) {
            dir = await dir.getDirectoryHandle(name, { create });
        }
        return dir;
    }

    // ===== StorageAdapter 実装 =====

    async readJSON(path) {
        const text = await this._read(path);
        return text && text.trim() ? JSON.parse(text) : null;
    }

    async writeJSON(path, data) {
        await this._write(path, JSON.stringify(data, null, 2));
    }

    // hooks (イシュー#156: onHeaders/onBody) は fetch を使わないこの実装には無縁のため受け取っても無視する。
    async readText(path, hooks) {
        return hooks && hooks.peek ? this._readCurrent(path) : this._read(path);
    }

    async writeText(path, text) {
        await this._write(path, text);
    }

    // 読んで控える。時間切れの読みは呼び手に届いていないので控えない
    async _read(path) {
        const gen = StorageAdapter.writeGen(this._writeGens, path);
        const known = this._known;
        const text = await this._readCurrent(path);
        if (StorageAdapter.writeGen(this._writeGens, path) === gen) this._remember(path, text, known);
        return text;
    }

    // 今の中身 (無ければ null)。控えは動かさない
    async _readCurrent(path) {
        try {
            return await StorageAdapter.withTimeout(this._readTextRaw(path), 10000, `${path} の読み込み`);
        } catch (e) {
            if (e.name === 'NotFoundError') return null;
            throw e;
        }
    }

    async _readTextRaw(path) {
        const { dirParts, fileName } = this._splitPath(path);
        const dir = await this._resolveDir(dirParts);
        const fileHandle = await dir.getFileHandle(fileName);
        const file = await fileHandle.getFile();
        return await file.text();
    }

    async _write(path, text) {
        return StorageAdapter._enqueue(this._writeQueues, path, async () => {
            const { state } = await this._compare(path, text);
            if (state === 'changed' || state === 'gone') {
                // フォルダごと無い時は、他の場所の変更でなく「フォルダが無い」失敗 (NotFoundError) として返す
                if (state === 'gone') await this._resolveDir(this._splitPath(path).dirParts, { create: true });
                throw this._changedError(path);
            }
            if (state === 'same') this._remember(path, text);
            else await this._putRaw(path, text);
        });
    }

    // 今の中身と控えを比べる。
    //   'same' = もう書きたい中身になっている / 'ok' = 書いてよい (控えのまま・自分の書きかけ・控えが無い)
    //   'gone' = 他の場所で消された / 'changed' = 他の場所で変えられた
    // 止めた時に控えは動かさない＝読み直すまで何回でも止まる。now は比べた今の中身 (控えが無い時は読まない)
    async _compare(path, want) {
        if (!this._known.has(path)) return { state: 'ok' };
        const now = await this._readCurrent(path);
        if (now === want) return { state: 'same', now };
        if (now === this._known.get(path)) return { state: 'ok', now };
        if (now === null) return { state: 'gone', now };
        return { state: (this._pendingWrites.get(path) || []).includes(now) ? 'ok' : 'changed', now };
    }

    _changedError(path, conflicts) {
        console.error(`[LocalFSAdapter] ${path} は他の場所で内容が変わっている。上書きせず中断します`);
        return new LocalRemoteChangedError(`${path} は他の場所で更新されています。内容を確認して保存し直してください。`, path, conflicts);
    }

    // 照合せずに書き、控えを進める
    async _putRaw(path, text) {
        const known = this._known;
        // 無いファイルは、作った直後に空のファイルができる。そこで失敗した時の空も自分の書きかけとして覚える
        if (known.get(path) === null) StorageAdapter.notePending(this._pendingWrites, path, '');
        StorageAdapter.notePending(this._pendingWrites, path, text);
        StorageAdapter.bumpWriteGen(this._writeGens, path);
        try {
            const { dirParts, fileName } = this._splitPath(path);
            const dir = await this._resolveDir(dirParts, { create: true });
            const fileHandle = await dir.getFileHandle(fileName, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(text);
            await writable.close();
            this._remember(path, text, known);
            StorageAdapter.clearPending(this._pendingWrites, path);
        } finally {
            StorageAdapter.bumpWriteGen(this._writeGens, path);
        }
    }

    // 無いと分かったら、控えの在るパスの控えも「無い」にする＝外で消された読書ノートを、外のエディタで開く道で作れる (ハブ・GitHub と同じ)。
    // 在る時は控えを動かさない (中身は読んでいない)
    async fileExists(path) {
        const { dirParts, fileName } = this._splitPath(path);
        const gen = StorageAdapter.writeGen(this._writeGens, path);
        const known = this._known;
        try {
            const dir = await this._resolveDir(dirParts);
            await dir.getFileHandle(fileName);
            return true;
        } catch (e) {
            if (e.name !== 'NotFoundError') throw e;
            if (known.has(path) && StorageAdapter.writeGen(this._writeGens, path) === gen) this._remember(path, null, known);
            return false;
        }
    }

    // このフォルダの蔵書のファイルを、この端末が読んだ・書いた事があるか (初めてつなぐ空のフォルダと、使っている間に中身が消えたフォルダを見分ける)
    hasKnownLibrary() {
        return [...this._known].some(([path, text]) => text !== null && path.startsWith('private/'));
    }

    // 1件だけ消す時は照合しない (ハブと同じ)
    async deleteFile(path) {
        return StorageAdapter._enqueue(this._writeQueues, path, () => this._deleteRaw(path));
    }

    async _deleteRaw(path) {
        const known = this._known;
        StorageAdapter.bumpWriteGen(this._writeGens, path);
        try {
            const { dirParts, fileName } = this._splitPath(path);
            try {
                const dir = await this._resolveDir(dirParts);
                await dir.removeEntry(fileName);
            } catch (e) {
                if (e.name !== 'NotFoundError') throw e;
            }
            this._remember(path, null, known);
            StorageAdapter.clearPending(this._pendingWrites, path);
        } finally {
            StorageAdapter.bumpWriteGen(this._writeGens, path);
        }
    }

    // ===== まとめ保存 (BookshelfStorage.syncBatch から・イシュー#1162) =====
    // 先に全件を照合し、1件でも止まるなら1つも書かない。通ったら順に書く (途中で書けなければ、そこまでの分は残る)

    beginBatch() { this._batch = []; }

    _addToBatch(entry) {
        if (!this._batch) throw new Error('LocalFSAdapter: no active batch (call beginBatch first)');
        this._batch.push(entry);
    }

    addBatchEntry(path, content) { this._addToBatch({ op: 'put', path, content }); }

    addBatchDelete(path) { this._addToBatch({ op: 'delete', path }); }

    // 版の印 (イシュー#612)。照合しない＝後から書いた方が勝ち
    addBatchStamp(path, content) { this._addToBatch({ op: 'put', path, content, stamp: true }); }

    discardBatch() { this._batch = null; }

    async commitBatch() {
        const batch = this._batch || [];
        this._batch = null;
        this.lastBatchMerged = null; // 項目ごとに合わせて書いたファイル { path: { local, merged } } (ハブと同じ・イシュー#1197)
        const merged = {};
        const bases = new Map(); // 合わせたファイルの、合わせる前の控え
        const known = this._known;
        const checks = await Promise.all(batch.map((e) => (e.stamp ? { state: 'ok' } : this._compare(e.path, e.op === 'delete' ? null : e.content))));
        // 無いと分かっていたファイルを相手が先に作っていた時は、空を土台にして合わせる (ハブと同じ)
        const baseOf = (e) => (known.get(e.path) === null ? '{}' : known.get(e.path));
        batch.forEach((e, i) => {
            if (checks[i].state !== 'changed' || e.op === 'delete') return;
            const m = StorageAdapter.mergeRemoteChange(e.path, baseOf(e), e.content, checks[i].now);
            if (m === null) return;
            merged[e.path] = { local: e.content, merged: m };
            bases.set(e.path, known.get(e.path));
            checks[i].state = 'merged';
        });
        // 相手が消したファイルは作り直す (失う中身が無い)。相手が変えたファイルを消す指示は、1回目は止め、2回目は消す。
        // この2つまで止めると、食い違いの箱で「上書き」を選んだ後も止まり続ける (loadAll が読まないファイルの控えは新しくならない・#1157)
        const stopped = batch.filter((e, i) => checks[i].state === 'changed' && !(e.op === 'delete' && this._refusedDeletes.has(e.path)));
        if (stopped.length > 0) {
            stopped.forEach((e) => { if (e.op === 'delete') this._refusedDeletes.add(e.path); });
            const first = stopped[0];
            throw this._changedError(first.path, first.op === 'delete' ? []
                : StorageAdapter.mergeConflicts(first.path, baseOf(first), first.content, checks[batch.indexOf(first)].now));
        }
        this._noteBatchMerged(merged);
        try {
            for (const e of batch) {
                await StorageAdapter._enqueue(this._writeQueues, e.path, async () => {
                    if (e.op === 'delete') await this._deleteRaw(e.path);
                    else await this._putRaw(e.path, merged[e.path] ? merged[e.path].merged : e.content); // 中身が同じでも書く (前からの動き。飛ばすと、保存が途中で切れた時に切れる所が変わる)
                });
            }
        } catch (err) {
            // 途中で失敗した時、合わせた結果は手元に入らない。控えを合わせる前に戻し、次の保存でもう一度合わせる
            // (合わせた中身を控えたままにすると、次の保存で手元の中身をそのまま書き、相手の変更を消す)
            if (known === this._known) for (const [path, base] of bases) {
                this._remember(path, base);
                StorageAdapter.clearPending(this._pendingWrites, path);
            }
            throw err;
        }
        if (bases.size > 0) this.lastBatchMerged = merged;
        return true;
    }

    async listFiles(dirPath) {
        const parts = dirPath.split('/').filter(Boolean);
        try {
            const dir = await this._resolveDir(parts);
            const names = [];
            for await (const [name, entry] of dir.entries()) {
                if (entry.kind === 'file') names.push(name);
            }
            return names;
        } catch (e) {
            if (e.name === 'NotFoundError') return [];
            throw e;
        }
    }

    async listDirs(dirPath) {
        const parts = dirPath.split('/').filter(Boolean);
        try {
            const dir = await this._resolveDir(parts);
            const names = [];
            for await (const [name, entry] of dir.entries()) {
                if (entry.kind === 'directory') names.push(name);
            }
            return names;
        } catch (e) {
            if (e.name === 'NotFoundError') return [];
            throw e;
        }
    }
}

// この端末が最後に読んだ・書いた中身と、フォルダの今の中身が違う (他の端末・外のエディタが変えた)。上書きせずに止めた印
class LocalRemoteChangedError extends Error {
    constructor(message, path, conflicts = []) {
        super(message);
        this.name = 'LocalRemoteChangedError';
        this.path = path;
        this.conflicts = conflicts; // 両方が違う値にした項目 (StorageAdapter.mergeConflicts・イシュー#1197)
    }
}

window.LocalFSAdapter = LocalFSAdapter;
window.LocalRemoteChangedError = LocalRemoteChangedError;
