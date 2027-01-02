// HubStorageAdapter - Asayake ハブ (hahero 運営) への平文私的同期 (ADR-032, 09 §10.5)
//
// StorageAdapter 実装 (Local / GitHub に次ぐ 3 つ目)。GitHub と同様に path ベース I/O を提供し、
// 既存の同期パイプライン (saveUserData / syncToObsidianFolder / 衝突処理) にそのまま乗る。
//
// バックエンドは Cloudflare Worker + R2 (別紙 09 §10)。アダプタは uid を知らず、
// 認証キー (ハブ公開キー hk_…) を載せて path を送るだけ。Worker 側が data/<uid>/ に名前空間化する。
//
// API 契約 (api/data):
//   GET    {apiBase}/data/<path>            → 200 本文 + ETag ヘッダ / 404 = 存在しない (null)
//   PUT    {apiBase}/data/<path>            → If-Match:<etag> で楽観ロック。201/200 + 新 ETag
//                                              412 = 衝突 / 413 = quota 超過 / 401 = 認証失効
//   DELETE {apiBase}/data/<path>            → 204 / 404 も成功扱い
//   GET    {apiBase}/data/<dir>?list=1      → 200 { files:[name…], dirs:[name…] }
//   POST   {apiBase}/data/batch             → { entries:[{op,path,content?,ifMatch?,ifNoneMatch?}] }
//                                              ifMatch/ifNoneMatch 省略 (旧アプリ互換) は無条件で適用。
//                                              200 = 全適用 / 412 = 1件でも不一致で全体不書込 (イシュー#376) /
//                                              409 = worker側補償ロールバック自体が失敗 (partial)
//
// ※ private データは「テキスト (JSON / Markdown)」のみ。バイナリは扱わない。
// ※ インフラ未稼働 (設計のみ)。Worker の JWT 検証・私的 API は本番前に実機検証必須。

// commitBatch の事前HEAD (期待ETag確定) を同時に送る本数の上限 (イシュー#376 ②指示2026-10-26)。
const BATCH_HEAD_CONCURRENCY = 6;
// 一括書き込み (POST /data/batch) だけは打ち切りを30秒にする (イシュー#600)。保存は毎回「固定7本＋本棚の数」を
// 1回で送るため、本棚の多い利用者は27件以上になる。他の要求は既定の10秒のまま (StorageAdapter.fetchJSON)。
// 30秒で切れても、ハブ側は ctx.waitUntil で書き切るか戻し切る＝次の保存で本文を比べて回復できる。
const BATCH_TIMEOUT_MS = 30000;

// loadAll() は private/ 直下7本 + private/bookshelves/ 配下 N 本を読む (js/storage.js:291)。
// listDir は1階層しか見えないため、この2つの dir を一覧すれば読み出す全パスのETagが揃う。
const ETAG_DIRS = ['private', 'private/bookshelves'];
// 同一 loadAll() 呼び出し(固定7本の並列+本棚N本の並列、2段の runLimited)の間だけ一覧を
// 共有してまとめる猶予。loadAll を呼ぶたびの取り直しは、この期限ではなく入口の forgetRemoteListing() で行う
// (イシュー#679: 期限だけだと、前の一覧から3秒以内の読み直しが前の一覧のまま古い中身と版を返していた。
// ②指示2026-10-29: 使い回すと他端末の書き込みが見えなくなる)。loadAll の外の読みは、この期限の間だけ使い回す。
const ETAG_MAP_TTL_MS = 3000;

class HubConflictError extends Error {
    constructor(message, path) {
        super(message);
        this.name = 'HubConflictError';
        this.path = path;
    }
}

// 412 受信後にリトライしたが、リモート本文が自分の最終認識と異なっていた (= 他タブ/他デバイスが
// 実際に内容を変えている) ケース。GitHubRemoteChangedError (js/github-adapter.js) と同じ役割
// (イシュー#374・案D)。盲目的に上書きしない防波堤であり、HubConflictError (本当の競合=リトライ
// してもなお412) とは区別する。
class HubRemoteChangedError extends Error {
    constructor(message, path, conflicts = []) {
        super(message);
        this.name = 'HubRemoteChangedError';
        this.path = path;
        this.conflicts = conflicts; // 両方が違う値にした項目 (StorageAdapter.mergeConflicts・イシュー#1197)
    }
}

class HubAuthError extends Error {
    constructor(message) {
        super(message);
        this.name = 'HubAuthError';
    }
}

class HubQuotaError extends Error {
    constructor(message) {
        super(message);
        this.name = 'HubQuotaError';
    }
}

class HubStorageAdapter extends StorageAdapter {
    /**
     * @param {object} config
     * @param {string}   config.apiBase  API ルート (例 "https://api.asayake.example")
     * @param {function} config.getKey   ハブ公開キーを返す (() => string|Promise<string>)。失効時の再発行は auth 層の責務
     */
    constructor({ apiBase, getKey, onUnauthorized }) {
        super();
        if (!apiBase || typeof getKey !== 'function') {
            throw new Error('HubStorageAdapter requires apiBase and getKey');
        }
        this.apiBase = String(apiBase).replace(/\/+$/, '');
        this._getKey = getKey;
        this._onUnauthorized = onUnauthorized || null; // 401 で断られた鍵を渡す (イシュー#1208)
        this._etagCache = new Map();
        // 直前に自分が認識していたリモート本文 (412 リカバリの本文比較に使う)。
        // _writeQueues は同一パスへの write/delete の直列化 (イシュー#374・案D、github-adapter.js と同じ型)。
        this._lastKnownContent = new Map();
        // 結果待ちの送信 { path: [中身,...] } (イシュー#771・StorageAdapter.notePending)。応答が消えた自分の書き込みを見分ける
        this._pendingWrites = new Map();
        // 相手の変更と合わせて送り、応答を受けていない物 { path: [{ local: 合わせる前の手元の中身, merged: 送った中身 },...] } (イシュー#1197)。
        // 手元には相手の変更がまだ入っていないので、「自分の送信」(_pendingWrites) とは分ける (_settleBatchEntry)
        this._mergedSent = new Map();
        // 書き込みの世代 { path: n } (イシュー#771 H2・StorageAdapter.bumpWriteGen)。読みの応答が書き込みの控えを巻き戻さないため
        this._writeGens = new Map();
        this._writeQueues = new Map();
        // 手元が元にしている版 (イシュー#1223・下の「手元が元にしている版」)
        this._seen = new Map();      // { path: { text, hash } } 手元の中身が元にしている中身。text が無い時は指紋だけ
        this._seenReady = false;     // このページで、読み込みを1回でも当てたか
        this._staleBase = new Map(); // _seen のうち、保存先の今の版より古い物 { path: { text, hash } }。hash が null = 手元は在る事を知らない
        this._bootTexts = null;      // 最初の読み込みの前の、端末の写し。読むと今の版に替わるので、先に取っておく
        this._batch = null;
        // ===== R (イシュー#391 の共通部品を使う・#392 step4/5 ②承認) =====
        // 一覧+版情報の取得手段 (listDir の entries) だけが GitHubAdapter(tree API) と異なり、
        // 差分判定・ローカル保存は共通の VersionCache(js/storage-adapter.js) をそのまま使う
        // (ハブ専用の二重実装をしない)。
        this._versionCache = new VersionCache(`virtualBookshelf_hubEtagCache_${this.apiBase}`);
        this._etagMapPromise = null; // {fullPath: etag} の取得中/取得済み Promise
        this._etagMapFetchedAt = 0;
        this._remoteListingGen = 0; // forgetRemoteListing() の回数。捨てる前に始まった一覧の取得の結果を使わないため
    }

    // 一覧+ETag ({fullPath: etag}) を取得する。取得失敗/旧応答(entries無し)/truncated:true の
    // dir は map に含めない (そのディレクトリ配下の全ファイルは自然に個別フォールバックになる)。
    async _ensureRemoteEtagMap() {
        const now = Date.now();
        if (this._etagMapPromise && (now - this._etagMapFetchedAt) < ETAG_MAP_TTL_MS) {
            return this._etagMapPromise;
        }
        this._etagMapFetchedAt = now;
        this._etagMapPromise = this._fetchRemoteEtagMap();
        return this._etagMapPromise;
    }

    /**
     * 一覧の控え (ETag の表) を捨てる (イシュー#679)。次の読みで一覧を取り直す。
     * 読み直し (BookshelfStorage.loadAll) の入口で呼ばれる (js/github-adapter.js の forgetRemoteListing と同じ口)。
     * 3秒の期限だけに任せると、前の一覧から3秒以内の読み直し (書き込み時の衝突で上書きを選んだ直後など) は前の一覧のまま、
     * 端末に残した古い中身と版を返し、その版で書いてまた 412 になる。書き込みの照合の版 (_etagCache) は触らない
     */
    forgetRemoteListing() {
        this._etagMapPromise = null;
        this._etagMapFetchedAt = 0;
        this._remoteListingGen++;
    }

    async _fetchRemoteEtagMap() {
        const map = {};
        for (const dir of ETAG_DIRS) {
            let data;
            try { data = await this._list(dir); } catch (_) { continue; }
            if (!data || !Array.isArray(data.entries) || data.truncated) continue; // フォールバック(旧応答/truncated)
            for (const e of data.entries) map[`${dir}/${e.name}`] = e.etag;
        }
        return map;
    }

    // readJSON/readText の先頭で使う。ヒットすれば本文、ミスなら undefined (通常の GET にフォールバック)。
    async _tryReadFromEtagCache(path) {
        const gen = this._remoteListingGen;
        const wgen = StorageAdapter.writeGen(this._writeGens, path);
        const etagMap = await this._ensureRemoteEtagMap();
        // 一覧を待つ間に控えを捨てられた (forgetRemoteListing) 時は、捨てる前に取り始めた一覧は古いかもしれないので使わない
        // (古い中身と版を控えに戻さない)。ミス扱いにして本文を取り直す
        if (gen !== this._remoteListingGen) return undefined;
        const remoteEtag = etagMap[path]; // 一覧に無い(フォールバック対象/本当に存在しない) なら undefined
        const cached = this._versionCache.read(path, remoteEtag);
        // 一覧を待つ間に同じファイルの書き込みが始まった・終わった時は、一覧の版は古いかもしれない＝ミス扱いで取り直す (イシュー#771 H2)
        if (cached !== undefined && !StorageAdapter.readIsFresh(this._writeGens, path, wgen)) return undefined;
        // 控えは前にしか進まない (イシュー#776 A1・github-adapter.js の _tryReadFromShaCache と同じ)。3秒以内に取った一覧の版が
        // 控えと食い違う・結果待ちの送信がある時は、端末の写しで控えを巻き戻さず、保存先から読み直す
        if (cached !== undefined && !StorageAdapter.cacheReadKeepsCtl({
            ctl: this._etagCache.get(path), listed: remoteEtag, pending: this._pendingWrites.get(path)
        })) return undefined;
        if (cached !== undefined) {
            if (remoteEtag) this._etagCache.set(path, remoteEtag);
            this._lastKnownContent.set(path, cached);
        }
        return cached;
    }

    isConnected() {
        return !!this.apiBase;
    }

    // ===== StorageAdapter 実装 =====

    async readJSON(path) {
        const text = await this._read(path);
        if (text == null) return null;
        return text.trim() ? JSON.parse(text) : null;
    }

    async writeJSON(path, data) {
        const text = JSON.stringify(data, null, 2);
        await this._write(path, text);
        // ②指示2026-10-29(3): 自分が書いたPUTが返すETagをVersionCacheに入れ、次の起動で
        // 同じファイルを取り直さないようにする。GitHub側に同じ処理は無い(今回は合わせない・
        // GitHub側の振る舞いは変えない)。_write完了後は _writeOnce/_putOnce (衝突リカバリ経由でも
        // 最終的に _putOnce) が _etagCache を最新化しているので、ここから読むだけでよい。
        const etag = this._etagCache.get(path);
        if (etag) this._versionCache.remember(path, etag, text);
    }

    async readText(path, hooks) {
        return this._read(path, hooks);
    }

    async writeText(path, text) {
        await this._write(path, text);
    }

    async fileExists(path) {
        const wgen = StorageAdapter.writeGen(this._writeGens, path);
        const res = await this._fetch('GET', this._dataUrl(path), { method: 'HEAD' });
        if (res.status === 404) { this._forgetMissing(path, wgen); return false; }
        if (!res.ok) throw this._err(res, `HEAD ${path}`);
        const etag = res.headers.get('ETag');
        // 既に覚えている ETag (自分が最後に読んだ・書いた版) は、「今の」ETag で置き換えない (イシュー#612)。
        // 置き換えると、他の端末が間に書いた変更を、次の保存で気づかずに上書きしてしまう
        if (etag && !this._etagCache.has(path)) this._etagCache.set(path, etag);
        return true;
    }

    // write と同じキューに乗せる (同一パスへの write→delete / delete→write の連打順序を保証・イシュー#374案D)
    async deleteFile(path) {
        return StorageAdapter._enqueue(this._writeQueues, path, () => this._deleteOnce(path));
    }

    async _deleteOnce(path) {
        const res = await this._fetch('DELETE', this._dataUrl(path));
        if (res.status === 404) { this._etagCache.delete(path); this._lastKnownContent.delete(path); return; }
        if (!res.ok) throw this._err(res, `DELETE ${path}`);
        this._etagCache.delete(path);
        this._lastKnownContent.delete(path);
    }

    async listFiles(dirPath) {
        const data = await this._list(dirPath);
        return data ? (data.files || []) : [];
    }

    async listDirs(dirPath) {
        const data = await this._list(dirPath);
        return data ? (data.dirs || []) : [];
    }

    // ===== 手元が元にしている版 (イシュー#1223) =====
    // 保存は変えたファイルしか送らないので、別の端末がほかのファイルを変えていても気づかない。その後に読み直すと、_lastKnownContent と
    // _etagCache は相手の版に替わるが、手元を採った時の手元は、前の版から変えた物のまま。そのまま送ると、照合を通って相手の変更を黙って消す。
    // そこで、手元が元にしている版を別に覚え、手元を採る時に、今の版と違うファイルに印 (_staleBase) を付ける。印の付いたファイルは、
    // 手元が変えていなければ送らず、変えていれば _settleBatchEntry で決める (画面を開いたままの時と同じ＝合わせるか、止めて箱を出す)。

    /** 版を覚える対象。library.json は日時 (exportDate) で見分けるので入れない */
    static isBaseFile(path) { return /^private\/(?:(?:exclusions|notes|bookshelves|settings|main)\.json|bookshelves\/[^/]+\.json)$/.test(path); }

    _hashOf(s) { if (s.hash === undefined) s.hash = StorageAdapter.textHash(s.text); return s.hash; }

    // 中身 text の控え。前と同じ中身なら前の物を使う (指紋を計算し直さない)
    _seenOf(path, text) { const s = this._seen.get(path); return s && s.text === text ? s : { text, hash: undefined }; }

    // 書けた・保存先と同じだと分かった: 手元の元は、この中身になる (null = 消した)
    _markSeen(path, text) {
        if (!HubStorageAdapter.isBaseFile(path)) return;
        this._staleBase.delete(path);
        if (text === null) this._seen.delete(path); else this._seen.set(path, this._seenOf(path, text));
    }

    /** 読み始める前に呼ぶ。最初の読み込みの時だけ、端末の写しを取っておく */
    keepBootTexts() { if (!this._seenReady && !this._bootTexts) this._bootTexts = { ...this._versionCache._load() }; }

    /** 保存先の今の中身を見たことにする (保存先を採った時・手元で上書きすると選んだ時) */
    acceptKnown() {
        this._seen = new Map([...this._lastKnownContent].filter(([p, t]) => typeof t === 'string' && HubStorageAdapter.isBaseFile(p)).map(([p, t]) => [p, this._seenOf(p, t)]));
        this._staleBase.clear();
        this._seenReady = true;
        this._bootTexts = null;
    }

    /** 手元を採る時に呼ぶ。今の版のうち、手元が見ていない物に印を付ける。
     *  base = 端末の控えの指紋の表。このページで読み込みを当てた後は使わない (_seen の方が新しい)。無い時 (この仕組みの前の版が書いた控え) は、今の版を見たことにする
     *  also = 送った物の指紋の表。今の中身がこれと同じなら、自分が書いた物 */
    rebaseKnown({ base = null, also = null } = {}) {
        const first = !this._seenReady;
        if (first && !base) { this.acceptKnown(); return; }
        const texts = this._bootTexts || {};
        const seen = new Map();
        const stale = new Map();
        const paths = new Set([...this._lastKnownContent.keys(), ...(first ? Object.keys(base) : this._seen.keys())].filter(HubStorageAdapter.isBaseFile));
        for (const p of paths) {
            const t = this._lastKnownContent.get(p);
            const now = typeof t === 'string' ? this._seenOf(p, t) : null;
            const nowHash = now ? this._hashOf(now) : null;
            let old = this._seen.get(p) || { hash: null };
            if (first) {
                const c = texts[p];
                old = !base[p] ? { hash: null } : { hash: base[p], text: c && typeof c.text === 'string' && StorageAdapter.textHash(c.text) === base[p] ? c.text : undefined };
            }
            const mine = now && ((also && also[p] === nowHash) || (this._pendingWrites.get(p) || []).includes(t));
            if (mine || this._hashOf(old) === nowHash) { if (now) seen.set(p, now); continue; }
            stale.set(p, old);
            if (old.hash !== null) seen.set(p, old);
        }
        this._seen = seen;
        this._staleBase = stale;
        this._seenReady = true;
        this._bootTexts = null;
        if (stale.size > 0) console.warn('手元がまだ見ていない、別の端末の変更:', [...stale.keys()].join());
    }

    /** 手元がまだ見ていない、別の端末の変更が在るか */
    hasUnseen() { return this._staleBase.size > 0; }

    /** 端末の控えに残す指紋の表 { path: 指紋 }。読み込みを当てる前は null。
     *  entries = これから送る物・merged = 合わせた結果 { path: { merged } }。渡すと、その保存が届いた後の表になる */
    knownFileMap(entries = [], merged = null) {
        if (!this._seenReady) return null;
        const files = {};
        for (const [p, s] of this._seen) files[p] = this._hashOf(s);
        for (const e of entries) {
            if (!HubStorageAdapter.isBaseFile(e.path)) continue;
            if (e.op === 'delete') { delete files[e.path]; continue; }
            const text = merged && merged[e.path] ? merged[e.path].merged : JSON.stringify(e.data, null, 2);
            files[e.path] = this._hashOf(this._seenOf(e.path, text));
        }
        return files;
    }

    // ===== バッチ (1 リクエストで複数 put/delete) =====

    beginBatch() { this._batch = []; }

    addBatchEntry(path, content) {
        if (!this._batch) throw new Error('HubStorageAdapter: no active batch (call beginBatch first)');
        this._batch.push({ op: 'put', path, content });
    }

    addBatchDelete(path) {
        if (!this._batch) throw new Error('HubStorageAdapter: no active batch (call beginBatch first)');
        this._batch.push({ op: 'delete', path });
    }

    discardBatch() { this._batch = null; }

    hasBatchEntries() { return Array.isArray(this._batch) && this._batch.length > 0; }

    // 2026-10-26 イシュー#376 (#374 step2 のコメントを更新): worker 側 handleBatch が
    // ifMatch/ifNoneMatch による楽観ロックに対応した (ADR-132 で発見・ADR-xxx で対応)。
    // 各 entry に期待 ETag (ifMatch) または新規作成条件 (ifNoneMatch:'*') を付けて送り、
    // 412 (衝突) は単発 _writeOnce/_recoverFromConflictAndRetry と同じ意味に揃える:
    // 本文が一致すれば成功扱い (lost update にはならない) / 不一致なら上書きせず HubRemoteChangedError。
    async commitBatch() {
        if (!this._batch || this._batch.length === 0) { this._batch = null; return null; }
        const batch = this._batch;
        this._batch = null;
        this.lastBatchWroteStamp = false;
        this.lastBatchMerged = null;
        const stamps = batch.filter((e) => e.stamp);
        const merged = {}; // 送る前の確かめで、項目ごとに合わせたファイル (イシュー#1157)
        const entries = await this._prepareBatchEntries(this._dropUnchanged(batch.filter((e) => !e.stamp)), merged);
        // 版の印は、他に送る物がある時だけ、照合なし (ifMatch 無し) で一緒に送る。何も変えない保存では印も書かない
        if (entries.length > 0) for (const s of stamps) entries.push({ op: 'put', path: this._normalize(s.path), content: s.content });
        const ok = await this._commitBatchOnce(entries, merged);
        // 送る前に合わせた物が、送った後の 412 でもう一度合わされた時は、手元の中身 (local) は最初の物・結果は後の物
        for (const [p, m] of Object.entries(merged)) {
            const again = this.lastBatchMerged && this.lastBatchMerged[p];
            this.lastBatchMerged = { ...this.lastBatchMerged, [p]: again ? { local: m.local, merged: again.merged } : m };
        }
        this.lastBatchWroteStamp = entries.length > 0 && stamps.length > 0;
        return ok;
    }

    // 版の印 (イシュー#612・BookshelfStorage.syncBatch から)。印なので照合しない＝後から書いた方が勝ち
    addBatchStamp(path, content) {
        if (!this._batch) throw new Error('HubStorageAdapter: no active batch (call beginBatch first)');
        this._batch.push({ op: 'put', path, content, stamp: true });
    }

    // 変えたファイルだけ送る (イシュー#612)。中身が、自分が最後に読んだ・書いた中身 (_lastKnownContent) と同じ put は送らない。
    // 以前は毎回全部 (固定7本＋本棚の数) を送っていたため、変えていないファイルも古い中身で書き直し、他の端末が間に書いた
    // 変更を黙って上書きしていた。送らなければ上書きしない。読んだことの無いファイルは今までどおり送る。
    _dropUnchanged(batch) {
        return batch.filter((e) => {
            if (e.op !== 'put') return true;
            const path = this._normalize(e.path);
            const old = this._staleBase.get(path);
            if (!old) return this._lastKnownContent.get(path) !== e.content;
            // 手元が見ていない変更が在るファイル: 手元が変えたかは、手元が元にしている版と比べる (イシュー#1223)
            return old.text !== undefined ? !StorageAdapter.sameJson(old.text, e.content) : StorageAdapter.textHash(e.content) !== old.hash;
        });
    }

    // 一括書き込みが成功した後の覚え直し (イシュー#612)。ハブが返した「書いた後の ETag」を覚え、次の保存の ifMatch に使う。
    // 送らなかったファイルの ETag は捨てない。ハブが etags を返さない (古いハブ) 時は、今までどおり全部捨てる
    // (次の保存の前に HEAD で取り直す)。
    _rememberBatchResult(entries, res) {
        const etags = (res.json && res.json.etags && typeof res.json.etags === 'object') ? res.json.etags : null;
        if (!etags) this._etagCache.clear();
        for (const e of entries) {
            if (e.op !== 'delete' && etags && etags[e.path]) this._etagCache.set(e.path, etags[e.path]);
            else this._etagCache.delete(e.path);
            this._lastKnownContent.set(e.path, e.op === 'delete' ? undefined : e.content);
            this._markSeen(e.path, e.op === 'delete' ? null : e.content);
        }
    }

    // 各 entry に ifMatch/ifNoneMatch を付与する。_etagCache に値があればそれを使い (追加の通信無し)、
    // 無ければ単発 _writeOnce と同じく HEAD で1回だけ読んで確定する (キャッシュ無し=初回書込み等)。
    // 404 の delete は「既に無い」=目的達成済みとしてバッチから外す (単発 _deleteOnce の404=成功扱いと同じ)。
    // 2026-10-26 ②指示: plugin seed 等 件数の多いバッチで事前HEADが逐次だとRTT×件数で遅くなる
    // (実測: 標準プラグイン初回シード15entry・逐次で14HEAD=ローカルモックで約20ms→本番はRTT分が
    // 直列に積む)。BATCH_HEAD_CONCURRENCY 本ずつ Promise.all で並行化し、1チャンク≒1RTTに圧縮する。
    async _prepareBatchEntries(batch, mergedOut = {}) {
        const results = new Array(batch.length);
        for (let i = 0; i < batch.length; i += BATCH_HEAD_CONCURRENCY) {
            const chunk = batch.slice(i, i + BATCH_HEAD_CONCURRENCY);
            const resolved = await Promise.all(chunk.map((e) => this._resolveBatchEntry(e, mergedOut)));
            for (let j = 0; j < chunk.length; j++) results[i + j] = resolved[j];
        }
        return results.filter((r) => r !== null); // null = 削除対象が既に無い (バッチから除外)
    }

    async _resolveBatchEntry(e, mergedOut) {
        const path = this._normalize(e.path);
        // 手元が見ていない変更が在る (イシュー#1223): 今の版の控えは手元が見ていない中身の物なので、それで上書きしない。消す時と、相手が消していた時も同じ
        if (this._staleBase.has(path)) return this._settleBatchEntry(e.op === 'delete' ? { op: 'delete', path } : { op: 'put', path, content: e.content }, mergedOut);
        // 版の控えだけが無い時の put は、今の版を取って上書きせず、中身を比べてから決める (1件ずつの _writeOnce と同じ・イシュー#1157)。
        // 保存先に無い (相手が消した) 時は、失う中身が無いので今までどおり作る (ifNoneMatch:'*')。delete も今までどおり。
        // この2つまで止めると、食い違いの箱で「上書き」を選んだ後も止まり続ける (loadAll が読まないファイルの控えは新しくならないため)
        if (e.op !== 'delete' && this._versionLost(path)) {
            return this._settleBatchEntry({ op: 'put', path, content: e.content, ifNoneMatch: '*' }, mergedOut);
        }
        let ifMatch = this._etagCache.get(path);
        if (ifMatch === undefined) {
            const head = await this._fetch('GET', this._dataUrl(path), { method: 'HEAD' });
            if (head.ok) {
                ifMatch = head.headers.get('ETag') || undefined;
                if (ifMatch) this._etagCache.set(path, ifMatch);
            } else if (head.status === 404) {
                if (e.op === 'delete') return null; // 削除対象が既に無い: 削除不要
                return { op: 'put', path, content: e.content, ifNoneMatch: '*' };
            } else {
                throw this._err(head, `HEAD ${path}`);
            }
        }
        const entry = e.op === 'delete' ? { op: 'delete', path } : { op: 'put', path, content: e.content };
        if (ifMatch) entry.ifMatch = ifMatch;
        return entry;
    }

    // merged = 送る前に合わせたファイル { path: { local, merged } }
    async _commitBatchOnce(entries, merged = {}) {
        if (entries.length === 0) return true; // 送る物が無い (全部が保存先と同じ中身、または削除対象が既に無い)。覚えた ETag は捨てない
        const res = await this._postBatch(entries, merged);
        if (res.status === 409) {
            // worker 側の補償ロールバック自体が失敗した (partial:true・ADR-xxx 参照)。
            // この回では直せない状態なので、盲目的な再送はせずそのまま呼び出し元へ伝える。
            // 名前の印 HubBatchPartialError (イシュー#812): まとまりごとの流し直し (storage.syncGroups) でも再送しない側で見分ける
            const err = new Error(`hub batch write failed on server (partial compensation): ${res.body ? String(res.body).slice(0, 200) : ''}`);
            err.name = 'HubBatchPartialError';
            throw err;
        }
        if (res.status === 412) return this._recoverBatchConflictAndRetry(entries, res, merged);
        // 容量の上限 (イシュー#813)。ハブは1件も書かずに 413 を返す＝単発の書き込みと同じく HubQuotaError (再試行しない)
        if (res.status === 413) throw new HubQuotaError('Asayake アカウントの保存容量上限に達しました');
        if (!res.ok) throw this._err(res, 'POST data/batch');
        this._rememberBatchResult(entries, res);
        return true;
    }

    // まとめ保存の POST 1回分。送る前に put の中身を「結果待ち」に記録し、応答を受けたら (成否を問わず) 消す。
    // 通信の失敗・中断で応答が来なかった時だけ残る＝次の 412 で自分の送信を見分ける (イシュー#771)
    async _postBatch(entries, merged) {
        const puts = entries.filter((e) => e.op === 'put' && !e.stamp);
        for (const e of puts) {
            if (!merged[e.path]) { StorageAdapter.notePending(this._pendingWrites, e.path, e.content); continue; }
            const sent = (this._mergedSent.get(e.path) || []).filter((m) => m.merged !== e.content);
            this._mergedSent.set(e.path, [...sent, { local: merged[e.path].local, merged: e.content }].slice(-StorageAdapter.PENDING_MAX));
        }
        for (const e of entries) StorageAdapter.bumpWriteGen(this._writeGens, e.path);
        this._noteBatchMerged(merged);
        try {
            const res = await this._fetch('POST', `${this.apiBase}/data/batch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ entries }),
                timeoutMs: BATCH_TIMEOUT_MS
            });
            for (const e of puts) {
                StorageAdapter.clearPending(this._pendingWrites, e.path, e.content);
                // 書けたと分かれば全部、断られたらこの回の分だけを忘れる
                this._mergedSent.set(e.path, res.ok ? [] : (this._mergedSent.get(e.path) || []).filter((m) => m.merged !== e.content));
            }
            return res;
        } finally {
            for (const e of entries) StorageAdapter.bumpWriteGen(this._writeGens, e.path);
        }
    }

    /**
     * batch 412 受信後のリカバリ (_recoverFromConflictAndRetry の複数 entry 版・イシュー#376)。
     * レスポンスの conflicts:[{path,etag}] ごとに最新内容を取り直し、
     *   本文が自分が送ろうとした内容と一致 → 既に反映済み (自分の先行書込の再送 or 他タブが
     *     同じ内容を書いた)。lost update ではないので成功扱いとしてそのentryを再送対象から外す。
     *   本文が自分の知っていた内容 (_lastKnownContent) と一致 → ETag キャッシュのズレだけ。
     *     新しい ETag に差し替えて再送対象に残す。
     *   それ以外 → 他タブ/他デバイスが実際に内容を変えている。盲目的に上書きせず HubRemoteChangedError。
     * 差し替え後に1回だけ再送し、それでも 409/412 なら本当の競合として HubConflictError。
     */
    async _recoverBatchConflictAndRetry(entries, res, merged) {
        const conflicts = (res.json && Array.isArray(res.json.conflicts)) ? res.json.conflicts : null;
        if (!conflicts) {
            // worker が conflicts 詳細を返さない (想定外の応答) → 個別判定できないので安全側に倒す
            throw new HubConflictError('batch conflict on hub (data changed since read, no conflict detail)', null);
        }
        const conflictPaths = new Set(conflicts.map(c => c.path));
        const retry = [];
        const mergedOut = {}; // 項目ごとに合わせて送ったファイル { path: { local, merged } } (イシュー#612)
        for (const e of entries) {
            if (!conflictPaths.has(e.path)) { retry.push(e); continue; }
            console.warn(`[HubStorageAdapter] batch 412 on ${e.path}: etag を破棄して最新状態を取り直します`);
            this._etagCache.delete(e.path);
            const next = await this._settleBatchEntry(e, mergedOut);
            if (mergedOut[e.path] && merged[e.path]) mergedOut[e.path].local = merged[e.path].local; // 手元の中身は、送る前に合わせる前の物
            if (next) retry.push(next);
        }
        if (retry.length === 0) return true; // 衝突した件は全部、既に望む中身だった (ETag は上で覚え直した)
        const res2 = await this._postBatch(retry, { ...merged, ...mergedOut });
        if (res2.status === 409 || res2.status === 412) {
            throw new HubConflictError('batch conflict on hub (data changed since read)', null);
        }
        if (res2.status === 413) throw new HubQuotaError('Asayake アカウントの保存容量上限に達しました'); // イシュー#813 (控えは触らない)
        if (!res2.ok) throw this._err(res2, 'POST data/batch (retry)');
        this._rememberBatchResult(retry, res2);
        // 合わせた結果は、呼び出し元が手元の状態にも入れる (入れないと、次の保存で相手の変更を消す)
        if (Object.keys(mergedOut).length > 0) this.lastBatchMerged = mergedOut;
        return true;
    }

    // まとめ保存の1件分の判定。保存先の今の中身を読み、送る形 (ifMatch を今の版にした entry) を返す。送らなくてよい時は null、
    // 他の端末が変えていて合わせられない時は HubRemoteChangedError。412 の後 (_recoverBatchConflictAndRetry) と、
    // 版の控えが無い時 (_resolveBatchEntry) の両方がここを通る (イシュー#1157)
    async _settleBatchEntry(e, mergedOut) {
        const latestRes = await this._fetch('GET', this._dataUrl(e.path));
        if (!latestRes.ok && latestRes.status !== 404) throw this._err(latestRes, `GET ${e.path}`);
        const latestContent = latestRes.status === 404 ? null : latestRes.body;
        const latestEtag = latestRes.status === 404 ? undefined : (latestRes.headers.get('ETag') || undefined);
        const old = this._staleBase.get(e.path);
        const knownContent = old ? old.text : this._lastKnownContent.get(e.path);
        const wantContent = e.op === 'delete' ? null : e.content;

        if (latestContent === wantContent) {
            // 既に望む状態になっている (delete なら既に無い / put なら同じ内容が既にある)
            if (latestEtag) this._etagCache.set(e.path, latestEtag);
            this._lastKnownContent.set(e.path, wantContent === null ? undefined : wantContent);
            this._markSeen(e.path, wantContent);
            return null; // 送らなくてよい
        }
        const ownSent = latestContent !== null && StorageAdapter.ownWriteMatchOn()
            && (this._pendingWrites.get(e.path) || []).includes(latestContent);
        if (ownSent || (latestContent !== null && knownContent !== undefined && latestContent === knownContent)) {
            // 自分の ETag キャッシュがズレていただけ (リモートは自分が最後に認識した内容のまま)。
            // または、最新が応答を受けられなかった自分の送信 (イシュー#771) → 自分の版とみなして控えを最新にし送り直す
            if (ownSent) this._lastKnownContent.set(e.path, latestContent);
            const next = { ...e, ifMatch: latestEtag };
            delete next.ifNoneMatch;
            if (!next.ifMatch) delete next.ifMatch;
            return next;
        }
        if (latestContent === null && e.ifNoneMatch === '*') {
            // 新規作成を試みた対象が (head 判定後に) 実際には無かった → そのまま続行
            return e;
        }
        // 相手が同じファイルの別の項目を変えていた → 項目ごとに合わせて送り直す (イシュー#612・ADR-163)。
        // 同じ項目を両方が違う値に変えていたら合わせられない＝今までどおり上書きせず止める
        // 無いと思って新しく作ろうとした (ifNoneMatch:'*') ファイルを相手が先に作っていた時は、空を土台にして合わせる
        // 最新が、合わせて送って応答を受けられなかった物の時は、その時の手元の中身を土台にする (イシュー#1197)。手元はそこから変えた物で、
        // 最新との違いは相手の変更だけ＝この端末が同じ項目をさらに直していても、ぶつからずに両方が残る
        const sent = (this._mergedSent.get(e.path) || []).find((m) => m.merged === latestContent);
        const baseContent = sent ? sent.local : knownContent !== undefined ? knownContent : (e.ifNoneMatch === '*' ? '{}' : undefined);
        const merged = (e.op === 'put' && latestContent !== null && baseContent !== undefined)
            ? StorageAdapter.mergeRemoteChange(e.path, baseContent, wantContent, latestContent) : null;
        if (merged !== null) {
            const next = { ...e, content: merged, ifMatch: latestEtag };
            delete next.ifNoneMatch;
            if (!next.ifMatch) delete next.ifMatch;
            mergedOut[e.path] = { local: wantContent, merged };
            return next;
        }
        console.error(`[HubStorageAdapter] ${e.path} はリモートで内容が変わっている。上書きせず中断します`);
        const conflicts = e.op === 'put' ? StorageAdapter.mergeConflicts(e.path, baseContent, wantContent, latestContent) : [];
        throw new HubRemoteChangedError(`${e.path} は他の場所で更新されています。内容を確認して保存し直してください。`, e.path, conflicts);
    }

    // ===== 公開 (共有ハブへのサイト投稿, ADR-033) =====
    // 公開ページ群を /publish に POST し、sites/<siteId>/ を今回集合で置換する。
    // 私的同期 (data/) とは別経路。deleteMissing=true で今回出力に無いファイルをサーバ側で削除。
    // affiliateTag: 本人の Amazon アフィタグ。Worker が uid レコードに記録し、Plus 時に /go が
    //   クリック時に解決して使う (ADR-034追補)。空文字なら送らない。
    // index: 索引 (ADR-099) 用の記事メタ [{publicId,title,description,tags,coverUrl,publishedAt,modifiedAt}]。
    //   サーバは files に置いた記事 (<publicId>/index.html) の分だけを D1 に載せ、deleteMissing 時は無い記事の行を消す。
    //   省略 (旧呼び出し) ならメタは送らない (サーバは files の集合で削除同期だけ行う)。
    // @returns {Promise<{ok, siteId, siteUrl, published, indexed}>}
    // profile: 公開プロフィール (イシュー#808) { displayName, avatar? }。null なら送らない (サーバは行を触らない)。
    //   avatar (イシュー#814): 16進小文字8桁 = 同じ公開で置く avatar-<v>.png の版・null = アイコンなし。
    //   bio・links (イシュー#959): 自己紹介・リンク。在れば両方そろえて送り、ハブが D1 profiles に持つ (無ければ送らない＝行の欄を触らない)。
    // opts.deletes (イシュー#896): 記事ごとの取り消し＝消す記事の publicId の並び (deleteMissing:false の時に使う)
    async publishSite(files, deleteMissing = true, affiliateTag = '', index = null, profile = null, opts = {}) {
        const payload = {
            // encoding='base64' (og.png 等のバイナリ) は Worker がデコードして R2 に置く。未指定は従来どおり文字列。
            files: (files || []).map(f => f.encoding
                ? { path: this._normalize(f.path), content: f.content || '', encoding: f.encoding }
                : { path: this._normalize(f.path), content: f.content || '' }),
            deleteMissing: !!deleteMissing
        };
        if (affiliateTag) payload.affiliateTag = String(affiliateTag);
        if (Array.isArray(index)) payload.index = index;
        if (opts && Array.isArray(opts.deletes) && opts.deletes.length) payload.deletes = opts.deletes.map(String);
        if (profile && typeof profile === 'object') {
            payload.profile = { displayName: String(profile.displayName || '') };
            // アイコンの版 (イシュー#814): profile が avatar を持つ時だけ送る (16進小文字8桁か null)。
            // 持たない (切り替え bookshelf.flag.pubAvatar が切) 時は #808 の時と同じ中身。
            if (Object.prototype.hasOwnProperty.call(profile, 'avatar')) {
                payload.profile.avatar = /^[0-9a-f]{8}$/.test(String(profile.avatar || '')) ? String(profile.avatar) : null;
            }
            // 自己紹介・リンク (イシュー#959): profile が bio か links を持つ時だけ、両方をそろえて送る (ハブは片方だけを断る)。
            // 呼ぶ側 (exporter._prepare) は PublicProfile.normalize の後の値を渡す。リンクは kind・url だけ (label/name は送らない)。
            const has = (k) => Object.prototype.hasOwnProperty.call(profile, k);
            if (has('bio') || has('links')) {
                payload.profile.bio = typeof profile.bio === 'string' ? profile.bio : '';
                payload.profile.links = (Array.isArray(profile.links) ? profile.links : [])
                    .map(l => ({ kind: String((l && l.kind) || ''), url: String((l && l.url) || '') }));
            }
        }
        const res = await this._fetch('POST', `${this.apiBase}/publish`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (res.status === 413) throw new HubQuotaError('Asayake アカウントの容量がいっぱいです。不要なデータを消してください。');
        if (res.status === 429) throw new Error('短時間に操作が集中しました。少し時間をおいてから、もう一度お試しください。');
        if (res.status >= 500) throw new Error('Asayake アカウントでエラーが起きました。時間をおいて再試行してください。');
        if (!res.ok) throw this._err(res, 'POST publish');
        return res.json;
    }

    /**
     * 公開したファイルを1件読む (イシュー#896・GET /publish/file?path=)。自分のサイトの文字のファイルだけ。
     * 無い→null／読めない→例外。公開した版の控え (published.json) を初めて作る時に一覧 (index.html) を読むのに使う。
     */
    async readPublishFile(path) {
        const res = await this._fetch('GET', `${this.apiBase}/publish/file?path=${encodeURIComponent(this._normalize(path))}`);
        if (res.status === 404) return null;
        if (!res.ok) throw this._err(res, `GET publish/file ${path}`);
        return typeof res.body === 'string' ? res.body : '';
    }

    /**
     * 公開の設定を送る (イシュー#966・POST /publish/settings・#958 の口)。今はアソシエイトのタグだけを送る。
     * ハブは切り替え (PUSH_SPLIT) に依らずタグを受け、空も保存する。失敗は例外。
     */
    async savePublishSettings(settings) {
        const body = {};
        if (settings && typeof settings.affiliateTag === 'string') body.affiliateTag = settings.affiliateTag;
        const res = await this._fetch('POST', `${this.apiBase}/publish/settings`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        if (!res.ok) throw this._err(res, 'POST publish/settings');
        return res.json;
    }

    // ===== 内部 =====

    async _read(path, hooks) {
        if (hooks && hooks.peek) return this._peek(path, hooks);
        const cached = await this._tryReadFromEtagCache(path);
        if (cached !== undefined) return cached;
        const wgen = StorageAdapter.writeGen(this._writeGens, path);
        const res = await this._fetch('GET', this._dataUrl(path), {}, hooks);
        if (res.status === 404) { this._forgetMissing(path, wgen); return null; }
        if (!res.ok) throw this._err(res, `GET ${path}`);
        // 読みの間に同じファイルの書き込みが始まった・終わった＝この応答は書き込みより古いかもしれない。
        // 控え (版・中身) は書き込みの側が持っているので上書きしない (イシュー#771 H2)
        if (!StorageAdapter.readIsFresh(this._writeGens, path, wgen)) return res.body;
        const etag = res.headers.get('ETag');
        if (etag) {
            this._etagCache.set(path, etag);
            this._versionCache.remember(path, etag, res.body);
        }
        this._lastKnownContent.set(path, res.body);
        return res.body;
    }

    // 見るだけの読み (本の詳細の読書ノート)。一覧は取らず本文を1回取る。書き込みの照合の版 (_etagCache・_lastKnownContent) は動かさない
    async _peek(path, hooks) {
        const res = await this._fetch('GET', this._dataUrl(path), {}, hooks);
        if (res.status === 404) return null;
        if (!res.ok) throw this._err(res, `GET ${path}`);
        return res.body;
    }

    // 読んで、保存先に無いと分かった＝前に見た中身と版の控えは要らない。残すと、消された後の保存がずっと止まる (イシュー#1157)
    _forgetMissing(path, wgen) {
        if (!StorageAdapter.readIsFresh(this._writeGens, path, wgen)) return;
        this._etagCache.delete(path);
        this._lastKnownContent.delete(path);
    }

    // 同一パスへの write/delete を直列化する (同一タブ内の並行呼び出し対策・イシュー#374案D)。
    // github-adapter.js の _write/_enqueue と同じ型 (StorageAdapter._enqueue を共用)。
    async _write(path, text) {
        return StorageAdapter._enqueue(this._writeQueues, path, async () => {
            StorageAdapter.bumpWriteGen(this._writeGens, path);
            try { return await this._writeOnce(path, text); } finally { StorageAdapter.bumpWriteGen(this._writeGens, path); }
        });
    }

    async _writeOnce(path, text) {
        try {
            // 版の控えだけが無い (ぶつかって止めた後など) 時は、今の版を取って上書きせず、中身を比べてから書く (イシュー#1157)
            if (this._versionLost(path)) { await this._writeIfUnchanged(path, text); return; }
            // 楽観ロック: 既知の ETag があれば If-Match。無ければ (この端末が読んだことも書いたことも無い) 現状 ETag を得てから上書き
            let etag = this._etagCache.get(path);
            if (etag === undefined) {
                const head = await this._fetch('GET', this._dataUrl(path), { method: 'HEAD' });
                if (head.ok) {
                    etag = head.headers.get('ETag') || undefined;
                    if (etag) this._etagCache.set(path, etag);
                } else if (head.status !== 404) {
                    throw this._err(head, `HEAD ${path}`);
                }
            }
            await this._putOnce(path, text, etag);
            this._lastKnownContent.set(path, text);
            StorageAdapter.clearPending(this._pendingWrites, path); // 保存先の今＝text と分かった＝前の結果待ちは要らない
        } catch (e) {
            if (!(e instanceof HubConflictError)) throw e;
            await this._recoverFromConflictAndRetry(path, text);
        }
    }

    // 前に見た中身は覚えているのに、版 (ETag) の控えが無い。ぶつかって止めた時に版を捨てた後・ハブが ETag を返さなかった後に
    // なる。ここで保存先の今の版を無条件に取ると、他の端末の変更を見ないまま上書きしてしまう (イシュー#1157)
    _versionLost(path) {
        return this._etagCache.get(path) === undefined && this._lastKnownContent.get(path) !== undefined;
    }

    async _putOnce(path, text, etag) {
        const headers = { 'Content-Type': 'text/plain; charset=utf-8' };
        if (etag) headers['If-Match'] = etag;
        // 送る前に「結果待ち」に記録し、応答を受けたら (成功も 4xx/5xx も) 消す。通信の失敗・10秒の中断・abort の時は
        // _fetch が投げる＝記録が残り、次の 412 で「保存先の最新＝自分の送信」を見分けられる (イシュー#771)
        StorageAdapter.notePending(this._pendingWrites, path, text);
        const res = await this._fetch('PUT', this._dataUrl(path), { method: 'PUT', headers, body: text });
        StorageAdapter.clearPending(this._pendingWrites, path, text);
        if (res.status === 412) throw new HubConflictError(`etag conflict on ${path}`, path);
        if (res.status === 413) throw new HubQuotaError('Asayake アカウントの保存容量上限に達しました');
        if (!res.ok) throw this._err(res, `PUT ${path}`);
        const newEtag = res.headers.get('ETag');
        if (newEtag) this._etagCache.set(path, newEtag); else this._etagCache.delete(path);
        this._markSeen(path, text);
        return newEtag;
    }

    /**
     * 412 受信後のリカバリ (github-adapter.js の _recoverFromConflictAndRetry と同じ意味・ADR-xxx・
     * イシュー#374案D)。最新 ETag/本文を取り直し、自分の最終認識と同じなら (=単なる ETag キャッシュ
     * のズレ) そのまま同じ内容で 1 回だけ再 PUT する (=自分の先行書き込みの再送として成功扱い)。
     * 異なっていれば他タブ/他デバイスが実際に内容を変えているので、盲目的に上書きせず
     * HubRemoteChangedError を投げて呼び出し元に知らせる (lost update 防止)。再 PUT してもなお
     * 412 なら本当の競合として HubConflictError を投げる。アルゴリズムの核は
     * StorageAdapter.recoverFromConflict (github-adapter.js と共通)。
     */
    async _recoverFromConflictAndRetry(path, text) {
        console.warn(`[HubStorageAdapter] 412 on ${path}: etag を破棄して最新状態を取り直します`);
        this._etagCache.delete(path);
        try {
            await this._writeIfUnchanged(path, text);
            console.warn(`[HubStorageAdapter] 412 on ${path}: リトライで回復しました`);
        } catch (e2) {
            if (e2 instanceof HubConflictError) {
                console.error(`[HubStorageAdapter] ${path} はリトライ後も 412 (本当の競合)`);
            }
            throw e2;
        }
    }

    // 保存先の今の中身を読み、自分の知っている中身のままの時だけ書く (他で変わっていたら HubRemoteChangedError)。
    // 412 の後 (_recoverFromConflictAndRetry) と、版の控えが無い時 (_writeOnce) の両方がここを通る (イシュー#1157)
    async _writeIfUnchanged(path, text) {
        // 一覧の控えも古いかもしれない (イシュー#776 A1)。次の読みは一覧から取り直す
        if (StorageAdapter.saveQueueOn()) this.forgetRemoteListing();
        await StorageAdapter.recoverFromConflict({
            getLatest: async () => {
                const res = await this._fetch('GET', this._dataUrl(path));
                if (res.status === 404) return null;
                if (!res.ok) throw this._err(res, `GET ${path}`);
                return { content: res.body, token: res.headers.get('ETag') || undefined };
            },
            knownContent: this._lastKnownContent.get(path),
            wantContent: text,
            ownContents: this._pendingWrites.get(path) || [],
            onSame: (latest) => {
                // 保存先が既に書きたい中身 (応答の消えた自分の送信が入っていた等)。送らずに控えを最新にする (イシュー#771)
                if (latest.token) this._etagCache.set(path, latest.token);
                StorageAdapter.clearPending(this._pendingWrites, path);
            },
            retryPut: async (latest) => {
                if (latest && latest.token) {
                    this._etagCache.set(path, latest.token);
                    this._lastKnownContent.set(path, latest.content);
                }
                return this._putOnce(path, text, latest ? latest.token : undefined);
            },
            makeRemoteChangedError: () => {
                console.error(`[HubStorageAdapter] ${path} はリモートで内容が変わっている。上書きせず中断します`);
                return new HubRemoteChangedError(`${path} は他の場所で更新されています。内容を確認して保存し直してください。`, path);
            }
        });
        this._lastKnownContent.set(path, text);
        StorageAdapter.clearPending(this._pendingWrites, path);
    }

    async _list(dirPath) {
        const res = await this._fetch('GET', `${this._dataUrl(dirPath)}?list=1`);
        if (res.status === 404) return null;
        if (!res.ok) throw this._err(res, `LIST ${dirPath}`);
        return res.json;
    }

    // path の正規化 + 検証 (パストラバーサル拒否)
    _normalize(path) {
        const p = String(path || '').replace(/^\/+/, '');
        if (p.split('/').some(seg => seg === '..' || seg === '.')) {
            throw new Error(`HubStorageAdapter: unsafe path "${path}"`);
        }
        return p;
    }

    _dataUrl(path) {
        const norm = this._normalize(path);
        const encoded = norm.split('/').map(encodeURIComponent).join('/');
        return `${this.apiBase}/data/${encoded}`;
    }

    async _key() {
        const key = await this._getKey();
        if (!key) throw new HubAuthError('Asayake アカウントのログインが要ります');
        return key;
    }

    // method 引数はログ用。実際の method は init.method を優先
    async _fetch(method, url, init = {}, hooks) {
        const key = await this._key();
        const headers = { ...(init.headers || {}), 'Authorization': `Bearer ${key}` };
        // no-store: GitHubAdapter と同じ理由 (イシュー#150・#374案D) で、ブラウザの自動キャッシュに
        // よる古い ETag/本文の再取得を防ぐ。全リクエスト (GET/HEAD/PUT/DELETE/POST) に一律適用して
        // よい (非 GET はそもそもキャッシュされないため実害は無い・1か所にまとめる)。
        // init.timeoutMs は一括書き込みだけが渡す (無ければ fetchJSON の既定10秒)
        const res = await StorageAdapter.fetchJSON(url, { method: init.method || method, headers, body: init.body, cache: 'no-store' }, init.timeoutMs, hooks);
        if (res.status === 401) {
            if (this._onUnauthorized) this._onUnauthorized(key);
            throw new HubAuthError('Asayake アカウントのログインが切れました。ログインし直してください');
        }
        return res;
    }

    _err(res, ctx) {
        let detail = `${res.status} ${res.statusText}`;
        if (res.body) detail += `: ${res.body.slice(0, 200)}`;
        return new Error(`Hub API error (${ctx}): ${detail}`);
    }
}

if (typeof window !== 'undefined') {
    window.HubStorageAdapter = HubStorageAdapter;
    window.HubConflictError = HubConflictError;
    window.HubRemoteChangedError = HubRemoteChangedError;
    window.HubAuthError = HubAuthError;
    window.HubQuotaError = HubQuotaError;
}
if (typeof globalThis !== 'undefined') {
    globalThis.HubStorageAdapter = HubStorageAdapter;
    globalThis.HubConflictError = HubConflictError;
    globalThis.HubRemoteChangedError = HubRemoteChangedError;
    globalThis.HubAuthError = HubAuthError;
    globalThis.HubQuotaError = HubQuotaError;
}
