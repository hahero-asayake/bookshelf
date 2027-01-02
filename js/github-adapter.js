// GitHubAdapter - GitHub Contents API ベースの StorageAdapter 実装
//
// 全環境 (PC / iOS PWA / Android) で動作。PAT (Personal Access Token) を使用。
// 必要な PAT スコープ: classic = `repo`, fine-grained = Contents: Read & Write
//
// 単一ファイル単位の PUT で動作する (段階2-1)。
// Trees API による複数ファイル一括 commit + 楽観ロックは段階2-3 で追加。
//
// sha 管理 (イシュー#142 で改訂):
//   - readJSON / readText で取得した sha と本文を _shaCache / _lastKnownContent に保持
//   - writeJSON / writeText 時に sha を載せて PUT (既存ファイル更新)
//   - sha 不一致は 409 (422 ではない、イシュー#142 で実 API 実測して確定)。GitHubConflictError として
//     throw されるが、_write() 内で 1 回だけ自動リカバリを試みる: キャッシュを破棄して最新 sha を
//     取り直し、取得した最新本文が自分が最後に認識していた本文と同じなら (=単なる sha 管理のズレ)
//     そのまま再 PUT して回復する。本文が異なっていれば (=他タブ/他デバイスが実際に内容を変えた)
//     盲目的に上書きすると相手の編集を消すため、再 PUT はせず GitHubRemoteChangedError を投げる。
//     再 PUT してもなお 409 なら本当の競合として GitHubConflictError を投げる。
//   - 422 (サイズ超過・content 不正等) は GitHubValidationError としてレスポンスボディ付きで throw
//     (409 と原因が違うため区別する)
//   - 同一 path への write/delete はパス単位のキューで直列化する (同一タブ内の並行呼び出し対策。
//     複数タブ/複数デバイス間の競合はこのキューでは防げない＝上記の本文比較が担当)
//
// path 表現は StorageAdapter 規約に従う (スラッシュ区切り)。
// basePath が指定されれば各 path にプレフィックス付与。

class GitHubConflictError extends Error {
    constructor(message, path) {
        super(message);
        this.name = 'GitHubConflictError';
        this.path = path;
    }
}

class GitHubValidationError extends Error {
    constructor(message, path, detail) {
        super(message);
        this.name = 'GitHubValidationError';
        this.path = path;
        this.detail = detail;
    }
}

class GitHubRemoteChangedError extends Error {
    constructor(message, path, conflicts = []) {
        super(message);
        this.name = 'GitHubRemoteChangedError';
        this.path = path;
        this.conflicts = conflicts; // 両方が違う値にした項目 (StorageAdapter.mergeConflicts・イシュー#1197)
    }
}

class GitHubAuthError extends Error {
    constructor(message) {
        super(message);
        this.name = 'GitHubAuthError';
    }
}

class GitHubAdapter extends StorageAdapter {
    /**
     * @param {object} config
     * @param {string} config.owner       リポジトリオーナー (例: "hahero-asayake")
     * @param {string} config.repo        リポジトリ名 (例: "my-book-backup")
     * @param {string} [config.branch]    対象 branch (default: "main")
     * @param {string} [config.basePath]  repo 内のサブディレクトリ (default: "")
     * @param {string} config.token       PAT
     */
    constructor({ owner, repo, branch = 'main', basePath = '', token }) {
        super();
        if (!owner || !repo || !token) {
            throw new Error('GitHubAdapter requires owner, repo, token');
        }
        this.owner = owner;
        this.repo = repo;
        this.branch = branch;
        this.basePath = (basePath || '').replace(/^\/+|\/+$/g, '');
        this.token = token;
        this._shaCache = new Map();
        this._lastKnownContent = new Map();
        // 結果待ちの送信と書き込みの世代 (イシュー#771・hub-adapter.js と同じ型。StorageAdapter.notePending / bumpWriteGen)
        this._pendingWrites = new Map();
        this._writeGens = new Map();
        this._writeQueues = new Map();
        // 409 リトライの発火をアプリ層へ伝える (path, status) => void。
        // status: 'retrying' | 'recovered' | 'conflict' | 'remote-changed'。イシュー#142。
        this.onWriteStatus = null;
        // ===== 読み込みの共通規約 (イシュー#391 R+PAR+TO) =====
        // R: 起動時に直列12本フェッチしていた問題(step1実測)の本線対策。git trees API
        // (ref→commit→tree recursive=1) を1回だけ呼んで全ファイルのshaを把握し、前回読んだ時の
        // shaと一致すれば本文取得をスキップしてローカルキャッシュ(localStorage)の内容を返す。
        // 既定で有効(②指示2026-10-29)。tree取得が失敗(ネットワーク不調・テスト環境でモック未対応等)
        // しても _ensureRemoteShaMap() が例外を飲み込み _remoteShaMap={} にフォールバックするため、
        // 個別取得(contents API)の経路へ安全に落ちる(tests/unit/github-adapter.test.js のmockFetchは
        // tree系URLを既定で404にし、この経路を固定で確認する)。
        // 版キャッシュ本体(ローカル保存・差分判定)は VersionCache(js/storage-adapter.js) に抽出済み
        // (イシュー#391 R の共通化・#392 step4・②承認)。一覧+版情報の取得手段(tree API)だけは
        // GitHub固有なのでここに残す。ns は同期先・リポジトリ単位で分ける(owner/repo/branch/basePath
        // が変われば別キャッシュ、旧 _localCacheKey() と同じ命名)。
        this._shaCacheEnabled = true;
        this._remoteShaMap = null; // path(フルパス) -> sha。null=tree未取得。Map取得後は空でも{}を置く
        this._treeFetchPromise = null; // 同時に複数readJSONが呼ばれても tree 取得は1回にまとめる
        this._remoteListingGen = 0; // forgetRemoteListing() の回数。捨てる前に始まった tree 取得の結果を控えに入れないため
        this._versionCache = new VersionCache(
            `virtualBookshelf_ghShaCache_${this.owner}/${this.repo}/${this.branch}${this.basePath ? '/' + this.basePath : ''}`
        );
    }

    // tree 一括取得 (ref→commit→tree recursive=1、実測: 本物のリポジトリで各0.3〜0.7秒・3本直列)。
    // 失敗したら諦めて _remoteShaMap={} を返す (呼び出し側は個別取得にフォールバックする)。
    // ref の GET は no-store (イシュー#645)。GitHub の ref の GET は max-age=60 で返り、ブラウザに残った古い ref から
    // tree を作ると、開き直し・読み直しでも他の端末が書く前の中身 (VersionCache) が返る。commit・tree は sha で
    // 指す中身が変わらないのでキャッシュのままでよい
    async _ensureRemoteShaMap() {
        if (this._remoteShaMap) return this._remoteShaMap;
        if (this._treeFetchPromise) return this._treeFetchPromise;
        const gen = this._remoteListingGen;
        const promise = (async () => {
            let map = {};
            try {
                const refUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/refs/heads/${encodeURIComponent(this.branch)}`;
                const refRes = await StorageAdapter.fetchJSON(refUrl, { headers: this._headers(), cache: 'no-store' }, 5000);
                if (refRes.ok) {
                    const commitSha = refRes.json.object.sha;
                    const commitUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/commits/${commitSha}`;
                    const commitRes = await StorageAdapter.fetchJSON(commitUrl, { headers: this._headers() }, 5000);
                    if (commitRes.ok) {
                        const treeSha = commitRes.json.tree.sha;
                        const treeUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/trees/${treeSha}?recursive=1`;
                        const treeRes = await StorageAdapter.fetchJSON(treeUrl, { headers: this._headers() }, 5000);
                        if (treeRes.ok && treeRes.json && Array.isArray(treeRes.json.tree)) {
                            for (const entry of treeRes.json.tree) {
                                if (entry.type === 'blob') map[entry.path] = entry.sha;
                            }
                        }
                    }
                }
            } catch (_) {
                // ネットワーク不調等。tree取得を諦めて個別取得(contents API)にフォールバックする。
                map = {};
            }
            // 取得の途中で控えを捨てられた (forgetRemoteListing) 時は、古いかもしれないので控えには入れない
            if (gen === this._remoteListingGen) this._remoteShaMap = map;
            return map;
        })();
        this._treeFetchPromise = promise;
        return promise;
    }

    /**
     * tree の sha の控えを捨てる (イシュー#645)。次の読みで ref→commit→tree を取り直す。
     * 読み直し (BookshelfStorage.loadAll) の入口で呼ばれる。控えを持ち続けると、同じページのまま読み直しても
     * 控えにあるファイルは起動した時の中身 (VersionCache) が返り、控えに無いファイルだけ最新になって混ざる。
     * 中身は今までどおり sha が変わったファイルだけ contents API で取る。_shaCache (書き込みの照合の版) は触らない
     */
    forgetRemoteListing() {
        this._remoteShaMap = null;
        this._treeFetchPromise = null;
        this._remoteListingGen++;
    }

    _notifyWriteStatus(path, status) {
        if (typeof this.onWriteStatus === 'function') {
            try { this.onWriteStatus(path, status); } catch (_) { /* 通知失敗は書込結果に影響させない */ }
        }
    }

    isConnected() {
        return !!this.token && !!this.owner && !!this.repo;
    }

    /**
     * token を差し替える (refresh 後に呼ぶ)。
     * _headers() が毎リクエスト this.token を参照するため、差し替え後のリクエストから有効。
     */
    setToken(token) {
        this.token = token;
    }

    // ===== 接続テスト (UI からの「接続確認」用) =====

    async testConnection() {
        const url = `https://api.github.com/repos/${this.owner}/${this.repo}`;
        const { status, ok, statusText, json } = await StorageAdapter.fetchJSON(url, { headers: this._headers() });
        if (status === 401) throw new GitHubAuthError('GitHub authentication failed (invalid token)');
        if (status === 404) throw new Error(`Repository not found: ${this.owner}/${this.repo}`);
        if (!ok) {
            throw new Error(`GitHub API error: ${status} ${statusText}`);
        }
        return {
            defaultBranch: json.default_branch,
            private: json.private,
            permissions: json.permissions
        };
    }

    // ===== StorageAdapter 実装 =====

    // R: tree一括取得のshaとlocalStorageの前回保存shaが一致すれば、本文を取らずローカル保存分を返す。
    // 戻り値が undefined ならキャッシュミス(呼び出し側が通常どおり _getContent で取得する)。
    // tree に存在しない path (=リモートに無い) なら null (readJSON/readText の「不存在」と同じ扱い)。
    async _tryReadFromShaCache(path, peek = false) {
        if (!this._shaCacheEnabled) return undefined;
        const wgen = StorageAdapter.writeGen(this._writeGens, path);
        const shaMap = await this._ensureRemoteShaMap();
        const fullPath = this._fullPath(path);
        const remoteSha = shaMap[fullPath];
        // remoteSha===undefined (tree未取得=ネットワーク不調等、または「本当に存在しない」) なら
        // VersionCache.read が undefined を返す=通常取得にフォールバックする(振る舞い不変)。
        const cached = this._versionCache.read(fullPath, remoteSha);
        // 木の一覧を待つ間に同じファイルの書き込みが始まった・終わった時は、一覧の sha は古いかもしれない＝取り直す (イシュー#771 H2)
        if (cached !== undefined && !StorageAdapter.readIsFresh(this._writeGens, path, wgen)) return undefined;
        // 控えは前にしか進まない (イシュー#776 A1)。一覧の sha が控えと食い違う・結果待ちの送信がある時は、
        // 端末の写しで控えを巻き戻さず、保存先から読み直す (呼び出し側の _readFresh)
        if (cached !== undefined && !StorageAdapter.cacheReadKeepsCtl({
            ctl: this._shaCache.get(path), listed: remoteSha, pending: this._pendingWrites.get(path)
        })) return undefined;
        if (cached !== undefined && !peek) {
            this._shaCache.set(path, remoteSha);
            this._lastKnownContent.set(path, cached);
        }
        return cached;
    }

    _rememberShaCache(path, sha, text) {
        this._versionCache.remember(this._fullPath(path), sha, text);
    }

    // 自分の書き込みが届いた＝保存先の今はこの版 (イシュー#776 A1)。端末の写しと、木の一覧の控え (この一覧が
    // 知っているファイルだけ) も同じ版へ進める。進めないと、次の読みが起動した時の一覧と写しから古い中身を返す
    _noteDelivered(path, sha, text) {
        if (!sha || !StorageAdapter.saveQueueOn()) return;
        const full = this._fullPath(path);
        if (this._remoteShaMap && Object.prototype.hasOwnProperty.call(this._remoteShaMap, full)) this._remoteShaMap[full] = sha;
        this._rememberShaCache(path, sha, text);
    }

    // 409 になった＝木の一覧の控えのこのファイルは古い (イシュー#776 A1)。次の読みは保存先から取り直す
    _dropListed(path) {
        if (!StorageAdapter.saveQueueOn() || !this._remoteShaMap) return;
        delete this._remoteShaMap[this._fullPath(path)];
    }

    async readJSON(path) {
        const cached = await this._tryReadFromShaCache(path);
        if (cached !== undefined) return cached.trim() ? JSON.parse(cached) : null;
        const text = await this._readFresh(path);
        if (text === null) return null;
        return text.trim() ? JSON.parse(text) : null;
    }

    async writeJSON(path, data) {
        const text = JSON.stringify(data, null, 2);
        await this._write(path, text);
    }

    async readText(path, hooks) {
        const peek = !!(hooks && hooks.peek);
        const cached = await this._tryReadFromShaCache(path, peek);
        if (cached !== undefined) return cached;
        return this._readFresh(path, hooks);
    }

    // 保存先から本文を取り、sha と中身を控える。読みの間に同じファイルの書き込みが始まった・終わった時は、
    // この応答は書き込みより古いかもしれないので控えを上書きしない (イシュー#771 H2・hub-adapter.js の _read と同じ)
    async _readFresh(path, hooks) {
        const wgen = StorageAdapter.writeGen(this._writeGens, path);
        const content = await this._getContent(path, hooks);
        const peek = !!(hooks && hooks.peek);
        if (!content || content.type !== 'file') { if (!peek) this._forgetMissing(path, wgen); return null; }
        const text = this._decodeBase64(content.content);
        if (peek || !StorageAdapter.readIsFresh(this._writeGens, path, wgen)) return text;
        this._shaCache.set(path, content.sha);
        this._lastKnownContent.set(path, text);
        this._rememberShaCache(path, content.sha, text);
        return text;
    }

    async writeText(path, text) {
        await this._write(path, text);
    }

    async fileExists(path) {
        const wgen = StorageAdapter.writeGen(this._writeGens, path);
        const content = await this._getContent(path);
        if (content && content.type === 'file') return true;
        this._forgetMissing(path, wgen);
        return false;
    }

    // 読んで、保存先に無いと分かった＝前に見た中身と sha の控えは要らない。残すと、消された後の保存がずっと止まる (イシュー#1157)
    _forgetMissing(path, wgen) {
        if (!StorageAdapter.readIsFresh(this._writeGens, path, wgen)) return;
        this._shaCache.delete(path);
        this._lastKnownContent.delete(path);
    }

    /**
     * prefix の下で、保存先に無いファイルの控え (sha と中身) を捨てる (イシュー#1162)。
     * 利用者が「この端末の内容で保存先を上書き」を選び、読み直し (BookshelfStorage.loadAll) が済んだ後だけ呼ぶ。読み直しは保存先の
     * 一覧から消えた本棚のファイルを読まないので、控えが残り、まとめ保存 (_assertBatchNotStale) が選んだ後も止め続ける。
     * 選んでいない道で呼ぶと、相手が消したファイルを黙って作り直す (#1157 で塞いだ穴)。
     * 読み直しで取った一覧に無い物だけを、1件ずつ保存先で確かめてから捨てる (一覧が取れていない時も、在るファイルの控えは捨てない)。
     * 確かめられない時は投げる
     */
    async forgetMissingFiles(prefix) {
        const listed = await this._ensureRemoteShaMap();
        const paths = new Set([...this._shaCache.keys(), ...this._lastKnownContent.keys()]);
        for (const path of paths) {
            if (path.startsWith(prefix) && !listed[this._fullPath(path)]) await this.fileExists(path); // 無ければ _forgetMissing が捨てる
        }
    }

    async deleteFile(path) {
        return this._enqueue(path, () => this._deleteOnce(path));
    }

    async _deleteOnce(path) {
        let sha = this._shaCache.get(path);
        if (!sha) {
            const existing = await this._getContent(path);
            if (!existing) return;
            sha = existing.sha;
        }
        await this._deleteContent(path, sha);
        this._shaCache.delete(path);
        this._lastKnownContent.delete(path);
    }

    async listFiles(dirPath) {
        const content = await this._getContent(dirPath);
        if (!content || !Array.isArray(content)) return [];
        return content.filter(e => e.type === 'file').map(e => e.name);
    }

    async listDirs(dirPath) {
        const content = await this._getContent(dirPath);
        if (!content || !Array.isArray(content)) return [];
        return content.filter(e => e.type === 'dir').map(e => e.name);
    }

    // ===== バッチコミット (Trees API) =====
    //
    // 段階2-3 実装。複数ファイルを 1 commit にまとめる。
    // フロー:
    //   beginBatch() で蓄積開始
    //     ↓ addBatchEntry / addBatchDelete を任意回数
    //   commitBatch(message) で:
    //     1. 現在の branch ref → 最新 commit sha
    //     2. その commit から base tree sha
    //     3. 各 put: blob を作って sha 取得
    //        各 delete: tree entry に sha:null を置く
    //     4. base_tree + 変更 entries で新 tree を作成
    //     5. 新 commit を作成 (parents = 旧 commit)
    //     6. ref を新 commit sha に向ける (force: false = 楽観ロック)
    //        → 422 = 他で更新あり → GitHubConflictError
    //
    // discardBatch() で破棄。バッチ中に commitBatch を呼ばずに新たに beginBatch すると上書き。

    beginBatch() {
        this._batch = [];
    }

    // encoding='base64' なら content は既に base64 (バイナリ。og.png 等) でそのまま blob にする。未指定は従来どおり UTF-8 文字列。
    addBatchEntry(path, content, encoding) {
        if (!this._batch) throw new Error('GitHubAdapter: no active batch (call beginBatch first)');
        this._batch.push({ op: 'put', path, content, encoding });
    }

    // 版の印 (イシュー#612・BookshelfStorage.syncBatch から)。同じ commit に入れるが、古い版の照合 (_assertBatchNotStale) には
    // かけない＝印なので、後から書いた方が勝ち (かけると、2台を交互に使うだけで毎回「他で変わった」になる)
    addBatchStamp(path, content) {
        if (!this._batch) throw new Error('GitHubAdapter: no active batch (call beginBatch first)');
        this._batch.push({ op: 'put', path, content, stamp: true });
    }

    addBatchDelete(path) {
        if (!this._batch) throw new Error('GitHubAdapter: no active batch (call beginBatch first)');
        this._batch.push({ op: 'delete', path });
    }

    discardBatch() {
        this._batch = null;
    }

    hasBatchEntries() {
        return Array.isArray(this._batch) && this._batch.length > 0;
    }

    async commitBatch(message) {
        this.lastBatchMerged = null; // 項目ごとに合わせて書いたファイル { path: { local, merged } } (ハブと同じ・イシュー#1197)
        if (!this._batch || this._batch.length === 0) {
            this._batch = null;
            return null;
        }
        const batch = this._batch;
        this._batch = null;

        // 1. 現在の branch ref を取得
        // _getContent と同じ Cache-Control 脆弱性を抱える (イシュー#150)。こちらは 409 ではなく
        // 6. の ref 更新が 422 でconflict検知するだけでリトライ機構が無いため、古い ref を
        // ブラウザキャッシュから拾うと「実は最新ではないbase treeで作ったcommit」が422で弾かれず
        // 気づかれにくい形で失敗しうる。no-store で必ず最新を取る。
        const refUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/refs/heads/${encodeURIComponent(this.branch)}`;
        const refRes = await StorageAdapter.fetchJSON(refUrl, { headers: this._headers(), cache: 'no-store' });
        if (!refRes.ok) throw this._batchError(refRes, `get ref ${this.branch}`);
        const latestCommitSha = refRes.json.object.sha;

        // 2. 既存 commit の base tree sha
        const commitUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/commits/${latestCommitSha}`;
        const commitRes = await StorageAdapter.fetchJSON(commitUrl, { headers: this._headers() });
        if (!commitRes.ok) throw this._batchError(commitRes, `get commit ${latestCommitSha}`);
        const baseTreeSha = commitRes.json.tree.sha;

        // 2'. 削除は土台の tree にあるパスだけに絞る (イシュー#587)。Trees API は無いパスの削除をエラーにする
        //     (公式「Returns an error if you try to delete a file that does not exist.」・状態コードは当てにしない)。
        //     作ってすぐ消した本棚など、保存先にまだ無いファイルの削除が混ざってもまとめ保存全体を失敗させない。
        let entries = batch;
        const deletes = batch.filter(e => e.op === 'delete');
        if (deletes.length > 0) {
            const existing = await this._existingPaths(baseTreeSha, deletes);
            entries = batch.filter(e => e.op !== 'delete' || existing.has(this._fullPath(e.path)));
            if (entries.length === 0) return null;
        }

        // 2''. 古い版のまま上書きしない (イシュー#616)。土台は最新の head なので、そのまま書くと他の端末の変更を黙って消す
        // 別々の項目の変更なら合わせた中身に差し替わる (合わせた分は merged に入る・イシュー#1197)
        const merged = {};
        await this._assertBatchNotStale(baseTreeSha, entries, merged);

        // 3. Tree entries 構築 (put = blob 作成, delete = sha:null)
        const treeEntries = [];
        const written = []; // 書いた後に sha と中身で覚え直す分 (イシュー#616)
        for (const e of entries) {
            const fullPath = this._fullPath(e.path);
            if (e.op === 'delete') {
                treeEntries.push({ path: fullPath, mode: '100644', type: 'blob', sha: null });
            } else {
                const blobRes = await StorageAdapter.fetchJSON(`https://api.github.com/repos/${this.owner}/${this.repo}/git/blobs`, {
                    method: 'POST',
                    headers: { ...this._headers(), 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        content: e.encoding === 'base64' ? e.content : this._encodeBase64(e.content),
                        encoding: 'base64'
                    })
                });
                if (!blobRes.ok) throw this._batchError(blobRes, `create blob ${e.path}`);
                treeEntries.push({ path: fullPath, mode: '100644', type: 'blob', sha: blobRes.json.sha });
                if (e.encoding !== 'base64') written.push({ path: e.path, sha: blobRes.json.sha, content: e.content });
            }
        }

        // 4. Tree を作成
        const treeRes = await StorageAdapter.fetchJSON(`https://api.github.com/repos/${this.owner}/${this.repo}/git/trees`, {
            method: 'POST',
            headers: { ...this._headers(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
                base_tree: baseTreeSha,
                tree: treeEntries
            })
        });
        if (!treeRes.ok) throw this._batchError(treeRes, 'create tree');

        // 5. Commit を作成
        const msg = message || `chore(bookshelf): batch update ${entries.length} file(s)`;
        const newCommitRes = await StorageAdapter.fetchJSON(`https://api.github.com/repos/${this.owner}/${this.repo}/git/commits`, {
            method: 'POST',
            headers: { ...this._headers(), 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: msg,
                tree: treeRes.json.sha,
                parents: [latestCommitSha]
            })
        });
        if (!newCommitRes.ok) throw this._batchError(newCommitRes, 'create commit');

        // 6. Ref を更新 (force: false = 楽観ロック)。送る前に put の中身を「結果待ち」に記録し、応答を受けたら消す (イシュー#771)
        // 合わせた中身は記録しない: 応答が消えた後に「自分の送信」と見ると、次の保存で手元の中身 (相手の変更が入っていない) を上書きする。
        // 記録しなければ、次の保存でもう一度合わせる (イシュー#1197)
        for (const w of written) if (!merged[w.path]) StorageAdapter.notePending(this._pendingWrites, w.path, w.content);
        for (const e of entries) StorageAdapter.bumpWriteGen(this._writeGens, e.path); // 読みの応答が控えを巻き戻さない (イシュー#771 H2)
        this._noteBatchMerged(merged);
        const updateRefRes = await StorageAdapter.fetchJSON(refUrl, {
            method: 'PATCH',
            headers: { ...this._headers(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ sha: newCommitRes.json.sha, force: false })
        });
        for (const w of written) StorageAdapter.clearPending(this._pendingWrites, w.path, w.content);
        if (updateRefRes.status === 422) {
            throw new GitHubConflictError(`Branch ${this.branch} was updated since batch start`, this.branch);
        }
        if (!updateRefRes.ok) throw this._batchError(updateRefRes, `update ref ${this.branch}`);

        // 書いたパスは、作った blob の sha と中身で覚え直す (全部捨てると、次のまとめ保存で古い版を見分けられない・
        // イシュー#616)。消したパスは忘れる。書いていないパスの sha はこの commit で変わらないので、そのまま残す
        for (const w of written) { this._shaCache.set(w.path, w.sha); this._lastKnownContent.set(w.path, w.content); }
        for (const e of entries) StorageAdapter.bumpWriteGen(this._writeGens, e.path);
        for (const e of entries) {
            if (e.op === 'delete') { this._shaCache.delete(e.path); this._lastKnownContent.delete(e.path); }
            else if (e.encoding === 'base64') { this._shaCache.delete(e.path); this._lastKnownContent.delete(e.path); }
        }
        // 合わせた結果は、呼び手が手元の状態にも入れる (入れないと、次の保存で相手の変更を消す)
        if (Object.keys(merged).length > 0) this.lastBatchMerged = merged;
        return newCommitRes.json.sha;
    }

    /**
     * まとめ保存の土台 (最新の head の tree) が、自分が最後に読んだ/書いた版から変わっていないかを確かめる (イシュー#616)。
     * 対象は put するパスのうち sha か中身を覚えているもの (読んだことも書いたこともないパスは見分けられないので見ない)。
     * 1件ずつの道で止めた後は sha の控えだけが無い＝中身で比べる (イシュー#1157)。
     * sha が違えば最新の中身を取り、ハブのまとめ保存 (hub-adapter.js の batch 412) と同じ3通りで決める:
     *   望む中身と同じ → 書いても同じなのでそのまま / 自分の知っている中身と同じ → sha の覚え違いだけなのでそのまま /
     *   どちらでもない (他の端末が中身を変えた・消した) → 別々の項目の変更なら合わせて、その entry の中身を差し替える (イシュー#1197・
     *     判定はハブと同じ StorageAdapter.mergeRemoteChange)。合わせられなければ上書きせず GitHubRemoteChangedError
     * @param {Object<string,{local:string,merged:string}>} mergedOut 合わせたファイルをここに入れる
     */
    async _assertBatchNotStale(baseTreeSha, entries, mergedOut) {
        const known = entries.filter(e => e.op === 'put' && !e.stamp && e.encoding !== 'base64'
            && (this._shaCache.has(e.path) || this._versionLost(e.path)));
        if (known.length === 0) return;
        const treeUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/trees/${baseTreeSha}?recursive=1`;
        const treeRes = await StorageAdapter.fetchJSON(treeUrl, { headers: this._headers(), cache: 'no-store' });
        if (!treeRes.ok) throw this._batchError(treeRes, `get tree ${baseTreeSha}`); // 401 は GitHubAuthError (イシュー#603 と同じ)
        // 一覧が切れた (truncated) 時は sha で決めず、全部中身で確かめる
        const shas = treeRes.json.truncated ? null
            : new Map(treeRes.json.tree.filter(t => t.type === 'blob').map(t => [t.path, t.sha]));
        for (const e of known) {
            if (shas && this._shaCache.has(e.path) && shas.get(this._fullPath(e.path)) === this._shaCache.get(e.path)) continue;
            const content = await this._getContent(e.path);
            const latest = content && content.type === 'file' ? this._decodeBase64(content.content) : null;
            if (latest === e.content) continue;
            // sha の控えだけが無く、保存先にも無い＝失う中身が無いので今までどおり作る (ハブのまとめ保存と同じ・イシュー#1157)
            if (latest === null && !this._shaCache.has(e.path)) continue;
            const knownContent = this._lastKnownContent.get(e.path);
            if (latest !== null && knownContent !== undefined && latest === knownContent) continue;
            // 最新が応答を受けられなかった自分の送信 (イシュー#771) → 自分の版。控えを最新にしてそのまま書く
            if (latest !== null && StorageAdapter.ownWriteMatchOn() && (this._pendingWrites.get(e.path) || []).includes(latest)) {
                this._lastKnownContent.set(e.path, latest);
                continue;
            }
            const merged = StorageAdapter.mergeRemoteChange(e.path, knownContent, e.content, latest);
            if (merged !== null) {
                mergedOut[e.path] = { local: e.content, merged };
                e.content = merged;
                continue;
            }
            console.error(`[GitHubAdapter] ${e.path} はリモートで内容が変わっている。上書きせず中断します`);
            throw new GitHubRemoteChangedError(`${e.path} は他の場所で更新されています。内容を確認して保存し直してください。`, e.path,
                StorageAdapter.mergeConflicts(e.path, knownContent, e.content, latest));
        }
    }

    // 土台の tree (treeSha) にある、targets のうち存在するパス (fullPath) の集合。一覧が大きすぎて
    // 切れた (truncated) 時は1件ずつ確かめる。
    async _existingPaths(treeSha, targets) {
        const treeUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/trees/${treeSha}?recursive=1`;
        const treeRes = await StorageAdapter.fetchJSON(treeUrl, { headers: this._headers(), cache: 'no-store' });
        if (!treeRes.ok) throw new Error(this._ghErr(treeRes, `get tree ${treeSha}`));
        if (!treeRes.json.truncated) {
            return new Set(treeRes.json.tree.filter(t => t.type === 'blob').map(t => t.path));
        }
        const found = new Set();
        for (const e of targets) {
            const content = await this._getContent(e.path);
            if (content && content.type === 'file') found.add(this._fullPath(e.path));
        }
        return found;
    }

    // まとめ保存 (Trees API) の失敗。401 はトークン失効＝GitHubAuthError にして、呼び手の
    // 「トークンを更新して1回だけ保存し直す」(js/bookshelf.js _syncWithAuthRetry) に渡す (イシュー#603)
    _batchError(fetchResult, ctx) {
        if (fetchResult.status === 401) return new GitHubAuthError(`GitHub authentication failed (${ctx})`);
        return new Error(this._ghErr(fetchResult, ctx));
    }

    _ghErr(fetchResult, ctx) {
        let detail = `${fetchResult.status} ${fetchResult.statusText}`;
        if (fetchResult.json && fetchResult.json.message) detail += `: ${fetchResult.json.message}`;
        return `${ctx}: ${detail}`;
    }

    // ===== 楽観ロック管理 (段階2-3 で本格利用) =====

    /**
     * 書込み前に最新 sha を再取得 (キャッシュ無視) して衝突検知用に使う。
     * @param {string} path
     * @returns {Promise<string|null>} 最新 sha、ファイル無ければ null
     */
    async refreshSha(path) {
        const content = await this._getContent(path);
        const sha = content && content.type === 'file' ? content.sha : null;
        if (sha) {
            this._shaCache.set(path, sha);
        } else {
            this._shaCache.delete(path);
        }
        return sha;
    }

    getCachedSha(path) {
        return this._shaCache.get(path) || null;
    }

    clearShaCache() {
        this._shaCache.clear();
    }

    // ===== 内部: HTTP =====

    _headers() {
        return {
            'Authorization': `Bearer ${this.token}`,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28'
        };
    }

    _fullPath(path) {
        return this.basePath ? `${this.basePath}/${path}` : path;
    }

    _apiUrl(path) {
        const full = this._fullPath(path);
        // path 内のスラッシュは保持しつつ、他の特殊文字 (日本語タイトル含む) はエンコード
        const encoded = full.split('/').map(encodeURIComponent).join('/');
        return `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${encoded}`;
    }

    async _getContent(path, hooks) {
        const url = `${this._apiUrl(path)}?ref=${encodeURIComponent(this.branch)}`;
        // GitHub Contents API の GET は `Cache-Control: private, max-age=60` を返す (実測)。
        // このURL(?ref=付き)はPUT/DELETE(クエリ無し)と別URLのため、書込成功時のブラウザ自動キャッシュ
        // 無効化が効かず、60秒間ブラウザキャッシュから古い sha が返り続けることがある。409 リカバリ
        // (_recoverFromConflictAndRetry) がこの古い sha を「最新」として再取得してしまうと、実際には
        // 競合していないのに何度リトライしても 409 になる (イシュー#150で実機再現・特定)。
        // no-store で必ずネットワークから最新を取る。
        // TO (イシュー#391 R+PAR+TO): タイムアウトを5秒に短縮し、失敗(タイムアウト/ネットワークエラー)
        // したら2秒待って1回だけ再試行する。5xx/429の再試行判定は今回未実装 (次回の課題・notesに記載)。
        // リトライの枠組み自体は StorageAdapter.withRetry に抽出済み(イシュー#392 step4・②承認、
        // 振る舞いは変えない)。
        const result = await StorageAdapter.withRetry(
            () => StorageAdapter.fetchJSON(url, { headers: this._headers(), cache: 'no-store' }, 5000, hooks),
            { retries: 1, delayMs: 2000 }
        );
        const { status, ok, statusText, headers, json } = result;
        if (status === 404) return null;
        if (status === 401) throw new GitHubAuthError('GitHub authentication failed');
        if (status === 403) {
            const remaining = headers.get('X-RateLimit-Remaining');
            if (remaining === '0') {
                const reset = headers.get('X-RateLimit-Reset');
                throw new Error(`GitHub rate limit exceeded. Reset at ${new Date(Number(reset) * 1000).toLocaleString()}`);
            }
            throw new Error(`GitHub API forbidden: ${status} ${statusText}`);
        }
        if (!ok) {
            throw new Error(`GitHub API error: ${status} ${statusText} on GET ${path}`);
        }
        // 1MB を超えるファイル (イシュー#934): Contents API の JSON は 1MB〜100MB で content を空・encoding 'none' で返す
        // (GitHub の仕様)。その時だけ git/blobs/{sha} (100MB まで base64 で返る) で取り直し、content を埋めて返す。
        // 1MB 以下 (encoding 'base64') はここを通らない＝今までと同じ。
        if (json && json.type === 'file' && json.encoding === 'none' && json.sha) {
            const blobUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/git/blobs/${json.sha}`;
            const br = await StorageAdapter.withRetry(
                () => StorageAdapter.fetchJSON(blobUrl, { headers: this._headers(), cache: 'no-store' }, 15000, hooks),
                { retries: 1, delayMs: 2000 }
            );
            if (br.status === 401) throw new GitHubAuthError('GitHub authentication failed');
            if (!br.ok || !br.json || typeof br.json.content !== 'string') {
                throw new Error(`GitHub API error: ${br.status} ${br.statusText} on GET blob ${path}`);
            }
            return { ...json, content: br.json.content, encoding: 'base64' };
        }
        return json;
    }

    async _putContent(path, content, { sha = null, message = null } = {}) {
        const url = this._apiUrl(path);
        const body = {
            message: message || `chore(bookshelf): update ${this._fullPath(path)}`,
            content: this._encodeBase64(content),
            branch: this.branch
        };
        if (sha) body.sha = sha;

        // 送る前に「結果待ち」に記録し、応答を受けたら (成否を問わず) 消す。通信の失敗・中断の時だけ残る＝
        // 次の 409 で「保存先の最新＝自分の送信」を見分ける (イシュー#771・hub-adapter.js の _putOnce と同じ)
        StorageAdapter.notePending(this._pendingWrites, path, content);
        const { status, ok, statusText, body: text, json } = await StorageAdapter.fetchJSON(url, {
            method: 'PUT',
            headers: { ...this._headers(), 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        StorageAdapter.clearPending(this._pendingWrites, path, content);
        if (status === 401) throw new GitHubAuthError('GitHub authentication failed');
        if (status === 409) {
            throw new GitHubConflictError(`sha conflict on ${path}`, path);
        }
        if (status === 422) {
            throw new GitHubValidationError(`GitHub validation error on PUT ${path}: ${text}`, path, text);
        }
        if (!ok) {
            throw new Error(`GitHub API error: ${status} ${statusText} on PUT ${path}\n${text}`);
        }
        return json.content && json.content.sha;
    }

    async _deleteContent(path, sha) {
        const url = this._apiUrl(path);
        const body = {
            message: `chore(bookshelf): delete ${this._fullPath(path)}`,
            sha,
            branch: this.branch
        };
        const { status, ok, statusText, body: text } = await StorageAdapter.fetchJSON(url, {
            method: 'DELETE',
            headers: { ...this._headers(), 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        if (status === 404) return;
        if (status === 401) throw new GitHubAuthError('GitHub authentication failed');
        if (status === 409) {
            throw new GitHubConflictError(`sha conflict on delete ${path}`, path);
        }
        if (status === 422) {
            throw new GitHubValidationError(`GitHub validation error on DELETE ${path}: ${text}`, path, text);
        }
        if (!ok) {
            throw new Error(`GitHub API error: ${status} ${statusText} on DELETE ${path}\n${text}`);
        }
    }

    // ===== 書き込みキュー (同一パスへの write/delete を直列化。同一タブ内の並行呼び出し対策) =====
    // 実体は StorageAdapter._enqueue (イシュー#374・案D で HubStorageAdapter と共通化)。

    _enqueue(path, task) {
        return StorageAdapter._enqueue(this._writeQueues, path, task);
    }

    async _write(path, text) {
        return this._enqueue(path, async () => {
            StorageAdapter.bumpWriteGen(this._writeGens, path);
            try { return await this._writeOnce(path, text); } finally { StorageAdapter.bumpWriteGen(this._writeGens, path); }
        });
    }

    async _writeOnce(path, text) {
        try {
            // sha の控えだけが無い (ぶつかって止めた後など) 時は、今の sha を取って上書きせず、中身を比べてから書く (イシュー#1157)
            if (this._versionLost(path)) { await this._writeIfUnchanged(path, text); return; }
            let sha = this._shaCache.get(path);
            if (!sha) {
                // この端末が読んだことも書いたことも無い。新規かもしれないが、既存があれば sha を取得する必要がある
                const existing = await this._getContent(path);
                if (existing && existing.type === 'file' && existing.sha) {
                    sha = existing.sha;
                    this._shaCache.set(path, sha);
                    this._lastKnownContent.set(path, this._decodeBase64(existing.content));
                }
            }
            const newSha = await this._putContent(path, text, { sha });
            if (newSha) this._shaCache.set(path, newSha);
            this._lastKnownContent.set(path, text);
            this._noteDelivered(path, newSha, text);
            StorageAdapter.clearPending(this._pendingWrites, path); // 保存先の今＝text と分かった＝前の結果待ちは要らない
        } catch (e) {
            if (!(e instanceof GitHubConflictError)) throw e;
            await this._recoverFromConflictAndRetry(path, text);
        }
    }

    // 前に見た中身は覚えているのに、sha の控えが無い (hub-adapter.js の _versionLost と同じ・イシュー#1157)
    _versionLost(path) {
        return !this._shaCache.get(path) && this._lastKnownContent.get(path) !== undefined;
    }

    /**
     * 409 受信後のリカバリ (イシュー#142)。
     * 最新 sha/本文を取り直し、リモート本文が自分の最終認識と同じなら (=単なる sha キャッシュの
     * ズレ) そのまま同じ内容で 1 回だけ再 PUT する。異なっていれば他タブ/他デバイスが実際に
     * 内容を変えているので、盲目的に上書きせず GitHubRemoteChangedError を投げて呼び出し元に
     * 知らせる。再 PUT してもなお 409 なら本当の競合として GitHubConflictError を投げる。
     * アルゴリズムの核は StorageAdapter.recoverFromConflict (イシュー#374・案D で
     * HubStorageAdapter と共通化・挙動はここでは一切変えていない)。
     */
    async _recoverFromConflictAndRetry(path, text) {
        console.warn(`[GitHubAdapter] 409 on ${path}: sha を破棄して最新状態を取り直します`);
        this._notifyWriteStatus(path, 'retrying');
        this._shaCache.delete(path);
        try {
            await this._writeIfUnchanged(path, text);
            console.warn(`[GitHubAdapter] 409 on ${path}: リトライで回復しました`);
            this._notifyWriteStatus(path, 'recovered');
        } catch (e2) {
            if (e2 instanceof GitHubConflictError) {
                console.error(`[GitHubAdapter] ${path} はリトライ後も 409 (本当の競合)`);
                this._notifyWriteStatus(path, 'conflict');
            }
            throw e2;
        }
    }

    // 保存先の今の中身を読み、自分の知っている中身のままの時だけ書く (他で変わっていたら GitHubRemoteChangedError)。
    // 409 の後 (_recoverFromConflictAndRetry) と、sha の控えが無い時 (_writeOnce) の両方がここを通る (イシュー#1157)
    async _writeIfUnchanged(path, text) {
        this._dropListed(path);
        const retrySha = await StorageAdapter.recoverFromConflict({
            getLatest: async () => {
                const latest = await this._getContent(path);
                if (!latest || latest.type !== 'file') return null;
                return { content: this._decodeBase64(latest.content), token: latest.sha };
            },
            knownContent: this._lastKnownContent.get(path),
            wantContent: text,
            ownContents: this._pendingWrites.get(path) || [],
            onSame: (latest) => latest.token, // 保存先が既に書きたい中身＝送らずに、その sha を控える (イシュー#771)
            retryPut: async (latest) => {
                if (latest && latest.token) {
                    this._shaCache.set(path, latest.token);
                    this._lastKnownContent.set(path, latest.content);
                }
                return this._putContent(path, text, { sha: latest ? latest.token : null });
            },
            makeRemoteChangedError: () => {
                console.error(`[GitHubAdapter] ${path} はリモートで内容が変わっている。上書きせず中断します`);
                this._notifyWriteStatus(path, 'remote-changed');
                return new GitHubRemoteChangedError(`${path} は他の場所で更新されています。内容を確認して保存し直してください。`, path);
            }
        });
        if (retrySha) this._shaCache.set(path, retrySha);
        this._lastKnownContent.set(path, text);
        this._noteDelivered(path, retrySha, text);
        StorageAdapter.clearPending(this._pendingWrites, path);
    }

    // ===== Base64 (UTF-8 対応) =====

    _encodeBase64(text) {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    _decodeBase64(b64) {
        const cleaned = (b64 || '').replace(/\s+/g, '');
        const binary = atob(cleaned);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new TextDecoder('utf-8').decode(bytes);
    }
}

window.GitHubAdapter = GitHubAdapter;
window.GitHubConflictError = GitHubConflictError;
window.GitHubValidationError = GitHubValidationError;
window.GitHubRemoteChangedError = GitHubRemoteChangedError;
window.GitHubAuthError = GitHubAuthError;
