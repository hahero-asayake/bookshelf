// PublishOgpCache: 記事の OGP の絵 (og.png と同じ PNG) を端末の IndexedDB に控える (イシュー#785・#779 step2-ogp-cache 案)。
//
// 方針:
//  - 絵を描くのは PublishOgpImage.render だけ (一覧用の別レイアウトは作らない)。ここは「同じ入力なら描かない」の控えだけ。
//  - 鍵 = PublishOgpImage.hash(PublishOgpImage.layout(...))。式は写さない (LAYOUT_VERSION を上げると全部が1回ずつ作り直る)。
//  - 入れ物 = DB bookshelf-art-ogp (version 1)・object store art (keyPath id)・値 { id, hash, png, at }。
//    既存の DB bookshelf-sync (js/bookshelf.js) とは別 (向こうの version を上げない)。
//  - 保存先 (GitHub・ハブ) には何も置かない。捨てても作り直せる (iOS の保存期限で消えても次に見えた時に作る)。
//  - IndexedDB が開けない端末は、その回だけメモリに持つ (一覧は出る・再読込で作り直し)。
//  - png は Blob で置く。Blob を置けない端末 (古い WebKit 等) は ArrayBuffer で置き直す。
//  - DOM に触らない。
class PublishOgpCache {
    static get DB_NAME() { return 'bookshelf-art-ogp'; }
    static get DB_VERSION() { return 1; }
    static get STORE() { return 'art'; }

    // opts: { indexedDB (差し替え・null で IndexedDB を使わない), image (PublishOgpImage の差し替え), now }
    constructor(opts = {}) {
        this._idbFactory = 'indexedDB' in opts ? opts.indexedDB
            : (typeof indexedDB !== 'undefined' ? indexedDB : null);
        this._image = opts.image || (typeof PublishOgpImage !== 'undefined' ? PublishOgpImage : null);
        this._now = typeof opts.now === 'function' ? opts.now : () => Date.now();
        this._dbPromise = null;
        this._mem = new Map();      // IndexedDB が使えない時の入れ物 (その回だけ)
        this._inflight = new Map(); // id → ensure の Promise (同じ id の重なりを1本に畳む)
    }

    // アプリ全体で1つの控え (一覧と公開が同じ控えを見る)
    static shared() {
        if (!PublishOgpCache._shared) PublishOgpCache._shared = new PublishOgpCache();
        return PublishOgpCache._shared;
    }

    // ---- 入れ物 ----
    _db() {
        if (this._dbPromise) return this._dbPromise;
        this._dbPromise = new Promise((resolve) => {
            const f = this._idbFactory;
            if (!f || typeof f.open !== 'function') return resolve(null);
            let req;
            try { req = f.open(PublishOgpCache.DB_NAME, PublishOgpCache.DB_VERSION); } catch (_) { return resolve(null); }
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(PublishOgpCache.STORE)) db.createObjectStore(PublishOgpCache.STORE, { keyPath: 'id' });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
            req.onblocked = () => resolve(null);
        });
        return this._dbPromise;
    }

    async _tx(mode, fn) {
        const db = await this._db();
        if (!db) return { mem: true };
        return new Promise((resolve, reject) => {
            let tx;
            try { tx = db.transaction(PublishOgpCache.STORE, mode); } catch (e) { return reject(e); }
            const st = tx.objectStore(PublishOgpCache.STORE);
            let out;
            try { out = fn(st); } catch (e) { try { tx.abort(); } catch (_) {} return reject(e); }
            tx.oncomplete = () => resolve({ value: out && 'result' in out ? out.result : undefined });
            tx.onerror = () => reject(tx.error || new Error('idb'));
            tx.onabort = () => reject(tx.error || new Error('idb-abort'));
        });
    }

    // 読み書きの失敗はメモリへ倒す (控えは無くても一覧・公開は続く)
    async get(id) {
        if (id == null) return null;
        try {
            const r = await this._tx('readonly', st => st.get(String(id)));
            if (r.mem) return this._mem.get(String(id)) || null;
            return r.value || null;
        } catch (_) { return this._mem.get(String(id)) || null; }
    }

    async put(id, hash, png) {
        const rec = { id: String(id), hash: String(hash), png, at: this._now() };
        try {
            const r = await this._tx('readwrite', st => st.put(rec));
            if (r.mem) { this._mem.set(rec.id, rec); return rec; }
            return rec;
        } catch (_) {
            // Blob を置けない端末 (DataCloneError 等) は ArrayBuffer で置き直す
            try {
                const buf = await PublishOgpCache._toArrayBuffer(png);
                const rec2 = { ...rec, png: buf };
                await this._tx('readwrite', st => st.put(rec2));
                return rec2;
            } catch (_) { this._mem.set(rec.id, rec); return rec; }
        }
    }

    async remove(id) { return this.removeMany([id]); }

    async removeMany(ids) {
        const list = (ids || []).filter(i => i != null).map(String);
        for (const i of list) this._mem.delete(i);
        if (list.length === 0) return;
        try { await this._tx('readwrite', st => { for (const i of list) st.delete(i); }); } catch (_) {}
    }

    async keys() {
        let idb = [];
        try {
            const r = await this._tx('readonly', st => st.getAllKeys());
            if (!r.mem) idb = (r.value || []).map(String);
        } catch (_) {}
        return Array.from(new Set([...idb, ...this._mem.keys()]));
    }

    // ---- 作る (控えがあれば描かない) ----
    // 戻り値: { ok:true, hash, png, bytes(Uint8Array), made } | { ok:false, reason }
    //   made = 今回描いたか (false = 控えをそのまま返した)
    ensure(article, theme, opts = {}) {
        const id = article && article.id != null ? String(article.id) : '';
        if (!id) return this._ensure(article, theme, opts, '');
        const running = this._inflight.get(id);
        if (running) return running;
        const p = this._ensure(article, theme, opts, id).finally(() => { this._inflight.delete(id); });
        this._inflight.set(id, p);
        return p;
    }

    async _ensure(article, theme, opts, id) {
        const img = this._image;
        if (!img) return { ok: false, reason: 'no-image' };
        const hash = img.hash(img.layout(article, theme, opts));
        if (id) {
            const rec = await this.get(id);
            if (rec && rec.hash === hash && rec.png) {
                const bytes = await PublishOgpCache.toBytes(rec.png);
                if (bytes && img.isPng(bytes)) return { ok: true, hash, png: rec.png, bytes, made: false };
            }
        }
        const r = await img.render(article, theme, opts);
        if (!r || !r.ok) return { ok: false, reason: (r && r.reason) || 'error' };
        const png = PublishOgpCache._toBlob(r.bytes);
        if (id) await this.put(id, r.hash, png);
        return { ok: true, hash: r.hash, png, bytes: r.bytes, made: true };
    }

    // ---- 変換 ----
    static async toBytes(png) {
        if (!png) return null;
        // 別の realm (IndexedDB から戻った値等) でも見分けられるよう instanceof を使わない
        if (ArrayBuffer.isView(png)) return new Uint8Array(png.buffer, png.byteOffset, png.byteLength);
        if (Object.prototype.toString.call(png) === '[object ArrayBuffer]') return new Uint8Array(png);
        try {
            if (typeof png.arrayBuffer === 'function') return new Uint8Array(await png.arrayBuffer());
            if (typeof FileReader !== 'undefined') {
                const buf = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsArrayBuffer(png); });
                return new Uint8Array(buf);
            }
        } catch (_) { return null; }
        return null;
    }
    static async _toArrayBuffer(png) {
        const b = await PublishOgpCache.toBytes(png);
        return b ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : null;
    }
    static _toBlob(bytes) {
        if (typeof Blob === 'undefined') return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        return new Blob([bytes], { type: 'image/png' });
    }
}

if (typeof window !== 'undefined') window.PublishOgpCache = PublishOgpCache;
if (typeof globalThis !== 'undefined') globalThis.PublishOgpCache = PublishOgpCache;
