// StorageAdapter - 同期ストレージの抽象基底クラス
//
// bookshelf は同期方式を切り替えられる (Local FS / GitHub / Asayake ハブ)。
// この基底クラスは「path 文字列ベースの最小 I/O インタフェース」を定義する。
// 具象クラスは継承して各 API を実装する。
//
// パス表現: スラッシュ区切り。例 "bookshelves/all.json", "books/B0XXXX__title.md"
// 戻り値の規約: 読み込み系は「存在しない場合 null」を返し、例外を投げない。

class StorageAdapter {
    /**
     * 接続状態。書き込み可能かを返す。
     * @returns {boolean}
     */
    isConnected() {
        return false;
    }

    /**
     * JSON ファイル読み込み。存在しなければ null。
     * @param {string} path
     * @returns {Promise<object|null>}
     */
    async readJSON(path) {
        throw new Error('StorageAdapter.readJSON() must be implemented');
    }

    /**
     * JSON ファイル書き込み。親ディレクトリは必要に応じて作成する。
     * @param {string} path
     * @param {object} data
     * @returns {Promise<void>}
     */
    async writeJSON(path, data) {
        throw new Error('StorageAdapter.writeJSON() must be implemented');
    }

    /**
     * テキストファイル読み込み。存在しなければ null。
     * @param {string} path
     * @returns {Promise<string|null>}
     */
    async readText(path) {
        throw new Error('StorageAdapter.readText() must be implemented');
    }

    /**
     * テキストファイル書き込み。
     * @param {string} path
     * @param {string} text
     * @returns {Promise<void>}
     */
    async writeText(path, text) {
        throw new Error('StorageAdapter.writeText() must be implemented');
    }

    /**
     * ファイル存在確認。
     * @param {string} path
     * @returns {Promise<boolean>}
     */
    async fileExists(path) {
        throw new Error('StorageAdapter.fileExists() must be implemented');
    }

    /**
     * ファイル削除。存在しない場合は黙って成功扱い。
     * @param {string} path
     * @returns {Promise<void>}
     */
    async deleteFile(path) {
        throw new Error('StorageAdapter.deleteFile() must be implemented');
    }

    /**
     * ディレクトリ内のファイル一覧。
     * 戻り値は path 直下のエントリ名 (ファイルのみ、ディレクトリは含めない)。
     * 存在しない場合は []。
     * @param {string} dirPath
     * @returns {Promise<string[]>}
     */
    async listFiles(dirPath) {
        throw new Error('StorageAdapter.listFiles() must be implemented');
    }

    /**
     * ディレクトリ内のサブディレクトリ一覧。
     * プラグインスキャン (plugins/<id>/) で使用。
     * @param {string} dirPath
     * @returns {Promise<string[]>}
     */
    async listDirs(dirPath) {
        throw new Error('StorageAdapter.listDirs() must be implemented');
    }

    /**
     * fetch() をタイムアウト付きで実行し、レスポンス本文まで読み切って返す (イシュー#134/#143)。
     *
     * なぜ: #134 では Response をそのまま返す fetchWithTimeout を実装したが、これは「ヘッダ受信まで」
     * しかタイムアウトを保証しない欠陥があった。fetch() の Promise はレスポンスヘッダを受信した時点で
     * resolve するため、finally の clearTimeout もそこで実行されてしまい、以後どれだけ本文の送信が
     * 遅延・停止しても abort は発火しない (イシュー#143 で実機再現・特定)。
     *
     * このメソッドは「ヘッダ受信から本文読了まで」を1つのタイマーで覆う。加えて、Response を返さず
     * 本文まで読み切った結果を返すことで、呼び出し側が res.text()/res.json() を無防備に書いて
     * 同じ穴を再現する余地を構造的に無くす。StorageAdapter の具象クラスは素の fetch() は勿論、
     * Response を直接扱う実装もせず、これ (または fetchJSON) を経由すること。
     * @param {string} url
     * @param {RequestInit} [init]
     * @param {number} [timeoutMs=10000] 10秒: ハブ/GitHub 双方の通常応答 (概ね数百ms〜2秒) に
     *   対して十分な余裕を持たせつつ、無応答時に「生成中…」が体感で壊れて見えるほど長引かせない値。
     * @param {{onHeaders?:function, onBody?:function}} [hooks] イシュー#156: 段階トレース用の任意コールバック。
     *   onHeaders はヘッダ受信直後 (本文読み取り開始前)、onBody は本文読み切り直後に呼ばれる。どちらも
     *   省略可・戻り値は無視する (計装のみ・成否やタイミングに一切影響しない)。
     * @returns {Promise<{status:number, ok:boolean, statusText:string, headers:Headers, body:string}>}
     */
    static async fetchText(url, init = {}, timeoutMs = 10000, hooks = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(url, { ...init, signal: controller.signal });
            if (typeof hooks.onHeaders === 'function') hooks.onHeaders({ status: res.status, ok: res.ok });
            const body = await res.text();
            if (typeof hooks.onBody === 'function') hooks.onBody();
            return { status: res.status, ok: res.ok, statusText: res.statusText, headers: res.headers, body };
        } catch (e) {
            if (e.name === 'AbortError') {
                throw new Error(`通信がタイムアウトしました (${timeoutMs}ms): ${url}`);
            }
            throw e;
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * fetchText の結果を JSON.parse する。本文が空、または JSON として不正な場合は
     * 例外を投げず json:null を返す (呼び出し側は status/ok で成否判定してから json を使う設計のため、
     * エラーレスポンスの本文が非JSONでも呼び出し側の分岐を壊さない)。
     * @param {{onHeaders?:function, onBody?:function}} [hooks] fetchText 参照 (イシュー#156)。
     * @returns {Promise<{status, ok, statusText, headers, body, json}>}
     */
    static async fetchJSON(url, init = {}, timeoutMs = 10000, hooks = {}) {
        const result = await StorageAdapter.fetchText(url, init, timeoutMs, hooks);
        let json = null;
        if (result.body) {
            try { json = JSON.parse(result.body); } catch (_) { /* 呼び出し側は json===null なら body を使う */ }
        }
        return { ...result, json };
    }

    /**
     * fetch 以外の Promise (File System Access API 等、AbortController を受け付けない API) に
     * タイムアウトを掛ける汎用ヘルパー (イシュー#153)。LocalFSAdapter.readText/readJSON はこれまで
     * fetchText/fetchJSON のタイムアウト保護の外にあり、権限プロンプト待ちやハンドル失効時に
     * 無期限で pending する余地があった。元の Promise 自体はキャンセルできない (FS API に signal は
     * 無い) ため、タイムアウト後もバックグラウンドで実行され続ける点に注意 (諦めてエラーを返すだけ)。
     * @template T
     * @param {Promise<T>} promise
     * @param {number} timeoutMs
     * @param {string} label エラーメッセージに含める操作名
     * @returns {Promise<T>}
     */
    static async withTimeout(promise, timeoutMs, label) {
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label}がタイムアウトしました (${timeoutMs}ms)`)), timeoutMs);
        });
        try {
            return await Promise.race([promise, timeout]);
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * 同一パスへの書き込み/削除を直列化する汎用キュー (同一タブ内の並行呼び出し対策)。
     * GitHubAdapter の `_writeQueues` (イシュー#11〜) を一般化し、HubStorageAdapter もこれを使う
     * (イシュー#374・案D)。queue は呼び出し側 (adapter インスタンス) が path→Promise の Map として持つ。
     * @param {Map<string, Promise>} queueMap
     * @param {string} path
     * @param {function():Promise} task
     * @returns {Promise}
     */
    static _enqueue(queueMap, path, task) {
        const prev = queueMap.get(path) || Promise.resolve();
        const result = prev.then(task, task);
        queueMap.set(path, result.catch(() => {}));
        return result;
    }

    /**
     * 衝突 (409/412) 受信後のリカバリ共通アルゴリズム。GitHubAdapter の
     * `_recoverFromConflictAndRetry` (ADR-080/081・イシュー#142/#150) を一般化し、
     * HubStorageAdapter もこれを使う (イシュー#374・案D)。
     *
     * 最新の内容を取り直し、「直前に自分が認識していたリモート内容 (knownContent)」と比較する。
     *   一致 (= 誰も割り込んでいない。sha/etag キャッシュのズレだけ。両者とも null = 相手も
     *     自分と同じく「存在しない」と認識している、も含む) → retryPut を1回だけ呼び、その戻り値を
     *     返す (単なる自分の先行書き込みの再送として成功扱い)。
     *   不一致 (= 他タブ/他デバイスが実際に内容を変えている。相手が削除した結果 latestContent が
     *     null になるケースも含む・2026-10-26 イシュー#381で修正=以前は latestContent===null を
     *     無条件で「一致」扱いし、削除されたファイルを盲目的に再作成していた) → 盲目的に上書きせず、
     *     makeRemoteChangedError が作るエラーを投げて中断する (lost update 防止)。
     * retryPut が再び衝突エラーを投げた場合はそのまま呼び出し元へ伝播する (本当の競合)。
     *
     * @param {object} ctx
     * @param {function():Promise<{content:string, token:*}|null>} ctx.getLatest 現在の内容とトークン(sha/etag)。ファイル無しなら null
     * @param {string|null|undefined} ctx.knownContent 直前に自分が認識していたリモート内容
     * @param {function(latest:{content:string,token:*}|null):Promise<*>} ctx.retryPut 1回だけ再送する
     * @param {function(latestContent:string|null):Error} ctx.makeRemoteChangedError 不一致時に投げるエラーを作る
     * @returns {Promise<*>} retryPut の戻り値
     */
    /**
     * 保存先の衝突 (他の端末・タブが先に書いていた) を表すエラーか。同期の3択・公開・記事の保存はこれ1つで判定する (イシュー#616)。
     *   *ConflictError      … 楽観ロック (sha/ETag) が再送後も合わない
     *   *RemoteChangedError … 取り直した最新の中身が、自分の知っている中身とも書きたい中身とも違う (上書きすると相手の変更が消える)
     * @param {*} err @returns {boolean}
     */
    static isRemoteConflict(err) {
        const name = err && err.name;
        return name === 'GitHubConflictError' || name === 'HubConflictError' || StorageAdapter.isRemoteChanged(err);
    }

    /** isRemoteConflict のうち「中身が他で変わっていた」方だけ (記事の保存の専用の文言に使う) */
    static isRemoteChanged(err) {
        const name = err && err.name;
        return name === 'GitHubRemoteChangedError' || name === 'HubRemoteChangedError' || name === 'LocalRemoteChangedError';
    }

    /**
     * 同じファイルを相手が別の項目で変えていた時に、項目ごとに3者で合わせる (イシュー#612・ADR-163)。判定はここ1か所
     * (ハブ・GitHub・この端末のフォルダのまとめ保存から使う・イシュー#1197)。対象は StorageAdapter.MERGEABLE_PATHS のファイルだけ。
     *   base = 自分が最後に読んだ・書いた中身 / local = これから書く中身 / remote = 保存先の今の中身 (どれも JSON の文字列)
     * 項目 (入れ子のオブジェクトのキー) ごとに、片方だけが変えていればその値を、両方が同じ値にしていればその値を採る。
     * 両方が同じ項目を違う値に変えていたら合わせられない＝null (呼び出し元は今までどおり衝突として扱う)。配列は1つの値として比べる。
     * @returns {string|null} 合わせた JSON (JSON.stringify(v, null, 2))。合わせられない・対象外なら null
     */
    static mergeRemoteChange(path, base, local, remote) {
        const docs = StorageAdapter._mergeDocs(path, base, local, remote);
        if (!docs) return null;
        const m = StorageAdapter._merge3(...docs.plain);
        if (!m.ok) return null;
        return JSON.stringify(docs.NF ? docs.NF.attachMergedDates(m.value, docs.l, docs.r) : m.value, null, 2);
    }

    // 合わせる3つの中身を読む。plain は合わせ・比べに使う形。notes.json は日付の欄 (ratedAt・memoAt) を外して合わせ、合わせた後に付け直す
    // (日付だけを理由にぶつけない・古い版が落とした日付を手元から戻す。イシュー#853)。対象外・読めない中身なら null
    static _mergeDocs(path, base, local, remote) {
        if (!StorageAdapter.MERGEABLE_PATHS.includes(path)) return null;
        if (typeof base !== 'string' || typeof local !== 'string' || typeof remote !== 'string') return null;
        let b, l, r;
        try { b = JSON.parse(base); l = JSON.parse(local); r = JSON.parse(remote); } catch (_) { return null; }
        const NF = (path === 'private/notes.json' && typeof window !== 'undefined' && window.NoteFields) || null;
        return { NF, l, r, plain: NF ? [b, l, r].map((d) => NF.withoutDates(d)) : [b, l, r] };
    }

    /**
     * mergeRemoteChange が合わせられなかった時に、両方が違う値にした項目の一覧を返す (イシュー#1197)。食い違いの箱に、何がぶつかったかを出すため。
     * 止めたエラー (…RemoteChangedError) の conflicts に載せる。引数は mergeRemoteChange と同じ
     * @returns {Array<{asin:string, field:(string|null)}|{key:string}>} notes.json は本の番号と欄の名前 (field が null＝本の行ごと)・
     *   settings.json は項目の名前 (入れ子なら外側の名前)。合わせられる・対象外・土台が無い時は空
     */
    static mergeConflicts(path, base, local, remote) {
        const docs = StorageAdapter._mergeDocs(path, base, local, remote);
        if (!docs) return [];
        const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
        const keysOf = (l, r) => [...new Set([...Object.keys(l || {}), ...Object.keys(r || {})])];
        const clash = (b, l, r, k) => !StorageAdapter._merge3((b || {})[k], (l || {})[k], (r || {})[k]).ok;
        const [b, l, r] = docs.plain;
        if (!isObj(l) || !isObj(r)) return [];
        const top = keysOf(l, r).filter((k) => clash(b, l, r, k));
        if (path !== 'private/notes.json') return top.map((key) => ({ key }));
        return top.flatMap((key) => {
            const [bn, ln, rn] = [b, l, r].map((d) => (d || {})[key]);
            if (key !== 'notes' || !isObj(ln) || !isObj(rn)) return [{ key }];
            return keysOf(ln, rn).filter((asin) => clash(bn, ln, rn, asin)).flatMap((asin) => {
                const [bo, lo, ro] = [bn, ln, rn].map((d) => (d || {})[asin]);
                const fields = keysOf(lo, ro);
                // 片方が欄を全部空にして本の行が無くなった時は、欄ごとにはぶつかっていなくても合わせは止まる → 違っている欄を全部載せる
                const hit = fields.filter((f) => clash(bo, lo, ro, f));
                const named = hit.length ? hit : fields.filter((f) => JSON.stringify((lo || {})[f]) !== JSON.stringify((ro || {})[f]));
                return named.length ? named.map((field) => ({ asin, field })) : [{ asin, field: null }];
            });
        });
    }

    /** まとめ保存で、相手の変更と合わせた中身を保存先へ書く直前に、書き込み1回につき1回呼ぶ (イシュー#1221)。書いた後・返事の前にページが
     *  閉じると合わせの結果 (lastBatchMerged) は失われるので、呼び手 (storage.syncBatch の onMerged) が先に端末へ控えられるようにする */
    _noteBatchMerged(merged) {
        if (this.onBatchMerged && Object.keys(merged).length > 0) this.onBatchMerged(merged);
    }

    /** 中身の指紋 (字数＋53bit)。端末の控えに中身そのものを残さずに、同じ中身かを見る (イシュー#1223)。守りには使わない */
    static textHash(s) {
        let a = 0xdeadbeef, b = 0x41c6ce57;
        for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
        a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
        b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
        return `${s.length.toString(36)}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
    }

    /** 2つの JSON の字が、キーの順と空白を除いて同じ中身か (イシュー#1223) */
    static sameJson(x, y) {
        if (x === y) return true;
        const sorted = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((n) => [n, v[n]])) : v);
        try { return JSON.stringify(JSON.parse(x), sorted) === JSON.stringify(JSON.parse(y), sorted); } catch (e) { return false; }
    }

    static _merge3(b, l, r) {
        const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
        if (same(l, r)) return { ok: true, value: l };
        if (same(l, b)) return { ok: true, value: r };
        if (same(r, b)) return { ok: true, value: l };
        const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
        if (!isObj(l) || !isObj(r) || (b !== undefined && !isObj(b))) return { ok: false };
        const bb = b || {};
        const out = {};
        // 並びは手元 (local) の順、相手だけが持つ項目は後ろに足す (次の保存で手元から作る中身と同じ並びにするため)
        const keys = [...Object.keys(l), ...Object.keys(r).filter((k) => !Object.prototype.hasOwnProperty.call(l, k))];
        for (const k of keys) {
            const m = StorageAdapter._merge3(bb[k], l[k], r[k]);
            if (!m.ok) return m;
            if (m.value !== undefined) out[k] = m.value;
        }
        return { ok: true, value: out };
    }

    /**
     * 切り替え bookshelf.flag.ownWriteMatch (イシュー#771)。既定 on。'0' で前の形 (自分の送った中身を見分けない)。
     * 全員を前の形へ戻す時は OWN_WRITE_MATCH_DEFAULT を false にする (読む所はここ1か所)。
     */
    static ownWriteMatchOn() {
        const OWN_WRITE_MATCH_DEFAULT = true;
        try {
            const v = globalThis.localStorage ? globalThis.localStorage.getItem('bookshelf.flag.ownWriteMatch') : null;
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return OWN_WRITE_MATCH_DEFAULT;
    }

    /**
     * 切り替え bookshelf.flag.saveQueue (イシュー#776・記事の保存の仕組みの直し)。既定 on。'0' でその端末だけ前の形。
     * 全員を前の形へ戻す時は SAVE_QUEUE_DEFAULT を false にする (読む所はここ1か所)。
     */
    static saveQueueOn() {
        const SAVE_QUEUE_DEFAULT = true;
        try {
            const v = globalThis.localStorage ? globalThis.localStorage.getItem('bookshelf.flag.saveQueue') : null;
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return SAVE_QUEUE_DEFAULT;
    }

    /**
     * 切り替え bookshelf.flag.artMerge (イシュー#778・案C＝記事がぶつかったら3方向で合わせて送り直す)。既定 on。
     * '0' でその端末だけ前の形 (#776 のまま＝ぶつかったら止めて知らせる)。saveQueue が '0' の時は合わせない
     * (合わせの共通の元＝store の「届いた中身」は送信の列が on の時だけ控える)。全員を戻す時は ART_MERGE_DEFAULT を false に。
     */
    static artMergeOn() {
        const ART_MERGE_DEFAULT = true;
        if (!StorageAdapter.saveQueueOn()) return false;
        try {
            const v = globalThis.localStorage ? globalThis.localStorage.getItem('bookshelf.flag.artMerge') : null;
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return ART_MERGE_DEFAULT;
    }

    /**
     * 照合の控えは前にしか進まない (イシュー#776 A1)。端末の写し (VersionCache) で読みを返してよいかを決める。
     * 控え (書き込みの照合の版) を動かしてよいのは、通信で確かめた版だけ＝自分の送信の成功と、保存先からの読み。
     * 一覧の版 (起動の時の木・3秒以内の ETag 表) は古いことがある。次のどちらかなら端末の写しを使わず、保存先から読み直す:
     *   - 一覧の版が控えと食い違う (自分がその後に書いた・他の端末が書いた、のどちらか＝一覧か控えが古い)
     *   - 結果待ちの送信がある (応答が消えただけで、保存先には入ったかもしれない)
     * 前の形 (切り替え '0') は常に true＝一覧の版と端末の写しで控えを上書きする (1台でも次の保存が 409/412 になる・#776 の芯)。
     * @param {{ctl:(string|undefined), listed:(string|undefined), pending:(string[]|undefined)}} a
     */
    static cacheReadKeepsCtl({ ctl, listed, pending }) {
        if (!StorageAdapter.saveQueueOn()) return true;
        if (Array.isArray(pending) && pending.length) return false;
        if (ctl === undefined) return true;
        return VersionCache._stripWeak(ctl) === VersionCache._stripWeak(listed);
    }

    /**
     * 「結果待ち」の送信 (イシュー#771)。このタブがファイルへ送ったが、応答を受け取れなかった中身 (ファイルごと最大3件)。
     * iPhone が裏に回って止まる・10秒の中断・通信の失敗では、保存先には入ったのに応答だけが消えることがある。
     * 送る前に notePending で記録し、応答を受けたら (成功も 4xx/5xx も) clearPending で消す＝通信の失敗の時だけ残る。
     * 次の保存が 412 になった時、保存先の最新がこのどれかなら自分の版とみなす (recoverFromConflict の ownContents)。
     * @param {Map<string,string[]>} map
     */
    static notePending(map, path, content) {
        if (typeof content !== 'string') return;
        const list = (map.get(path) || []).filter((c) => c !== content);
        list.push(content);
        while (list.length > StorageAdapter.PENDING_MAX) list.shift();
        map.set(path, list);
    }

    /**
     * 書き込みの世代 (イシュー#771 H2)。同じファイルの書き込みが始まる時と終わる時に1つ進める。
     * 読みは始める前に writeGen で世代を取り、応答を受けた時に同じかを見る。違えば (読みの間に書き込みが始まった・終わった)
     * その応答は書き込みより古いかもしれないので、版と中身の控えを上書きしない。切り替え ownWriteMatch が '0' なら常に上書きする (前の形)。
     * @param {Map<string,number>} map
     */
    static bumpWriteGen(map, path) { map.set(path, (map.get(path) || 0) + 1); }

    static writeGen(map, path) { return map.get(path) || 0; }

    static readIsFresh(map, path, gen) {
        return !StorageAdapter.ownWriteMatchOn() || StorageAdapter.writeGen(map, path) === gen;
    }

    static clearPending(map, path, content) {
        if (content === undefined) { map.delete(path); return; }
        const list = (map.get(path) || []).filter((c) => c !== content);
        if (list.length) map.set(path, list); else map.delete(path);
    }

    /**
     * 412 の後の判定 (1件ずつ書く時の芯)。
     *   (1) 最新＝今書きたい中身 (wantContent) → 送らずに成功 (onSame で控えを最新にする・まとめ保存と同じ)
     *   (2) 最新＝結果待ちの自分の送信 (ownContents のどれか) → 自分の版。控え＝最新にして1回だけ送り直す
     *   (3) 最新＝控えの中身 (knownContent) → 版の控えがずれていただけ。送り直す
     *   それ以外 → 他の場所の変更。上書きせず makeRemoteChangedError を投げる
     * (1)(2) は bookshelf.flag.ownWriteMatch が on の時だけ (イシュー#771)。
     */
    static async recoverFromConflict({ getLatest, knownContent, retryPut, makeRemoteChangedError, wantContent, ownContents, onSame }) {
        const latest = await getLatest();
        const latestContent = latest ? latest.content : null;
        if (latest && latestContent !== null && StorageAdapter.ownWriteMatchOn()) {
            if (wantContent !== undefined && latestContent === wantContent) {
                return onSame ? onSame(latest) : undefined;
            }
            if (Array.isArray(ownContents) && ownContents.includes(latestContent)) {
                return retryPut(latest);
            }
        }
        // 以前は `latestContent !== null` を先に見ていたため、相手が削除して latestContent が
        // null になったケースが素通りして retryPut(null=無条件PUT) に落ち、削除された直後の
        // ファイルを盲目的に再作成してしまっていた (イシュー#381・バッチ側の同種ギャップと対で修正)。
        // null同士の一致 (= 相手も「存在しない」ままで、自分の知識と食い違っていない) だけは
        // そのまま retryPut (= 新規作成の再送) を許す。
        if (knownContent === undefined || latestContent !== knownContent) {
            throw makeRemoteChangedError(latestContent);
        }
        return retryPut(latest);
    }

    /**
     * 失敗したら delayMs 待って retries 回まで再試行する汎用ヘルパー (イシュー#391 TO+D の抽出・
     * #392 step4 で②承認。GitHubAdapter._getContent にベタ書きされていた「5秒タイムアウトで失敗
     * したら2秒待って1回だけ再試行」をここに移す・振る舞いは変えない)。fn は1回分の試行を行う
     * 関数(Promiseを返す)。5xx/429 の判定等、再試行すべきかどうかの分岐は今回未実装(GitHubAdapter
     * のコメントのとおり次回の課題)。
     * @param {function():Promise} fn
     * @param {{retries?:number, delayMs?:number}} [opts]
     */
    static async withRetry(fn, { retries = 1, delayMs = 2000 } = {}) {
        let lastErr;
        for (let attempt = 0; attempt <= retries; attempt++) {
            try {
                return await fn();
            } catch (e) {
                lastErr = e;
                if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs));
            }
        }
        throw lastErr;
    }
}

/**
 * 「一覧+版情報 (sha/ETag等)」と前回読んだ版をローカル (localStorage) に対応付けて覚えておき、
 * リモートの版が前回と同じならネットワーク取得をスキップするための共通キャッシュ
 * (イシュー#391 R の抽出・#392 step4 で②承認)。
 *
 * GitHubAdapter(_loadLocalCache/_saveLocalCache/_tryReadFromShaCache/_rememberShaCache)に
 * ベタ書きされていたロジックをここに移した(振る舞いは変えない)。「一覧+版情報の取得手段」
 * (GitHub=tree API 一括 / Hub=listDir の entries) はバックエンドごとに異なるため adapter 側に残し、
 * 「版が一致するかどうかの判定・ローカル保存・読み出し」だけをここに持つ。
 *
 * ns (namespace): adapter が自分の識別子(owner/repo/branch や apiBase 等)から作る localStorage キー。
 * fullPath: adapter 内部のフルパス表現(basePath 等を含めた実パス)。
 */
class VersionCache {
    constructor(ns) {
        this.ns = ns;
        this._data = null; // 遅延読み込み: {[fullPath]: {version, text}}
    }

    _load() {
        if (this._data) return this._data;
        try {
            const raw = localStorage.getItem(this.ns);
            this._data = raw ? JSON.parse(raw) : {};
        } catch (_) { this._data = {}; }
        return this._data;
    }

    _save() {
        try { localStorage.setItem(this.ns, JSON.stringify(this._data || {})); }
        catch (_) { /* QuotaExceeded等は諦める(キャッシュが使えないだけで機能は壊れない) */ }
    }

    /**
     * remoteVersion (リモートの一覧取得で分かった版) がローカル保存分と一致すれば本文を返す。
     * 比較前に弱い ETag 接頭辞 (W/) を正規化する(#392 step6 本番実測で発見: listDir の entries[].etag
     * は R2 の httpEtag をそのまま返す強い ETag だが、GET レスポンスの ETag ヘッダは本番の
     * Cloudflare 経由で `W/"..."` に変わることがあり、文字列比較だけだと値が同じでも常にミスする
     * =「変更なしでも毎回GET」という本末転倒になっていた。GitHub の sha にはこの接頭辞が付かない
     * ため正規化しても無害)。
     * @param {string} fullPath
     * @param {string|undefined} remoteVersion 一覧に無い(取得失敗・旧応答・truncated等)なら undefined
     * @returns {string|undefined} ヒットすれば本文、ミスなら undefined (呼び出し側は通常取得にフォールバック)
     */
    read(fullPath, remoteVersion) {
        if (remoteVersion === undefined) return undefined;
        const entry = this._load()[fullPath];
        if (entry && VersionCache._stripWeak(entry.version) === VersionCache._stripWeak(remoteVersion)) return entry.text;
        return undefined;
    }

    static _stripWeak(v) {
        return typeof v === 'string' ? v.replace(/^W\//, '') : v;
    }

    remember(fullPath, version, text) {
        const local = this._load();
        // 大きな本文は控えない (イシュー#934): localStorage (約5MB) を埋めて他の保存を壊さないため。
        // 前の版の控えは消す＝次に読む時は取り直すだけで、古い本文を返さない。
        if (typeof text === 'string' && text.length > VersionCache.MAX_TEXT_CHARS) {
            if (!(fullPath in local)) return;
            delete local[fullPath];
            this._save();
            return;
        }
        local[fullPath] = { version, text };
        this._save();
    }
}
// 控えに入れる本文の上限 (字数・イシュー#934)。localStorage は UTF-16 で約5MB＝その1/20 未満に抑える
VersionCache.MAX_TEXT_CHARS = 256 * 1024;

// 項目ごとに合わせてよいファイル (イシュー#612・ADR-163)。短文メモ・評価 (本ごと) と、共通の設定 (キーごと・更新時刻の表)
StorageAdapter.MERGEABLE_PATHS = ['private/notes.json', 'private/settings.json'];
// 結果待ちの送信をファイルごとに何件まで覚えるか (イシュー#771)
StorageAdapter.PENDING_MAX = 3;
window.StorageAdapter = StorageAdapter;
window.VersionCache = VersionCache;
