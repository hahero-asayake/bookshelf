// HighlightsStore (イシュー#934・U-8)
//
// Kindle のハイライトはコアのデータ private/highlights.json の1ファイル (06_データ仕様書)。
//   { version:1, source:'kindle-notebook', importedAt:ISO, stats:{books,items,limitedBooks},
//     books:{ <ASIN>: { title, author, items:[{text, note?, location?, page?, color?}],
//                       declared?:{highlights,notes}, limited?:true, limitedNote? } } }
// 取込のたびにファイルごと置き換える (差分を計算しない)。ただし、この端末が見た後に別の端末が取り込んでいたら、
// その端末が足した・変えた本は残す (イシュー#1162・mergeImport)。起動の読込とまとめ保存 (saveUserData) には載せない＝
// 要る時に1回読んでメモリに持つ。読み直し (_applyLoadedState) で invalidate する。
//
// 契約 (readPluginFile と同じ・ADR-186): ファイルが無い→null／読めない (通信・権限)・未接続→例外。
// 書くのは storage.syncBatch (serialWrite の行列を通る・イシュー#667)。
// 変わった時はイベント highlights:updated { importedAt, stats, reason } を出す ('import' | 'reload')。

class HighlightsStore {
    /**
     * @param {{ getStorage: () => any, isReady?: () => boolean, onUpdated?: (data: any) => void }} deps
     *   onUpdated は変わった時に呼ぶ (本体が highlights:updated としてプラグインへ出す)
     */
    constructor(deps) {
        this._deps = deps || {};
        this._promise = null;
        this._gen = 0;
    }

    static get PATH() { return 'private/highlights.json'; }

    _storage() {
        const s = this._deps.getStorage ? this._deps.getStorage() : null;
        if (!s) throw new Error('保存先が未接続です');
        if (this._deps.isReady && !this._deps.isReady()) throw new Error('保存先が未接続です');
        return s;
    }

    /** 全体を読む (メモリに持つ)。無い→null・読めない→例外 (例外の時は控えを残さない＝次に呼ぶと読み直す) */
    load() {
        if (this._promise) return this._promise;
        const gen = this._gen;
        const p = (async () => {
            return HighlightsStore.parse(await this._storage().readText(HighlightsStore.PATH));
        })();
        this._promise = p;
        p.catch(() => { if (this._gen === gen && this._promise === p) this._promise = null; });
        return p;
    }

    /** 1冊分。{ title, author, items, declared, limited, limitedNote, importedAt } か null (取り込んでいない・その本が無い) */
    async get(asin) {
        const data = await this.load();
        if (!data || !asin) return null;
        const b = data.books[asin];
        if (!b) return null;
        return {
            title: b.title || '',
            author: b.author || '',
            items: b.items.map(it => ({ ...it })),
            declared: b.declared ? { ...b.declared } : null,
            limited: !!b.limited,
            limitedNote: b.limitedNote || '',
            importedAt: data.importedAt
        };
    }

    /** 取込の概要。{ importedAt, stats } か null */
    async info() {
        const data = await this.load();
        if (!data) return null;
        return { importedAt: data.importedAt, stats: { ...data.stats } };
    }

    /** ファイルの本文→中身。無い・空→null、壊れている・形が違う→例外 */
    static parse(text) {
        if (text == null || text === '') return null;
        let data;
        try { data = JSON.parse(text); } catch (e) { throw new Error('ハイライトのデータが壊れています'); }
        return HighlightsStore.validate(data);
    }

    /** 形を検める (合わなければ例外)。stats は books から数え直す */
    static validate(data) {
        const fail = (m) => { throw new Error(`ハイライトのデータの中身が違います: ${m}`); };
        if (!data || typeof data !== 'object' || Array.isArray(data)) fail('全体');
        if (data.version !== 1) fail('version');
        if (typeof data.importedAt !== 'string' || Number.isNaN(Date.parse(data.importedAt))) fail('importedAt');
        if (!data.books || typeof data.books !== 'object' || Array.isArray(data.books)) fail('books');
        for (const [asin, b] of Object.entries(data.books)) {
            if (!/^[A-Za-z0-9]{10}$/.test(asin)) fail(`ASIN ${asin}`);
            if (!b || typeof b !== 'object' || !Array.isArray(b.items)) fail(`${asin}.items`);
            for (const it of b.items) {
                if (!it || typeof it.text !== 'string') fail(`${asin}.items[].text`);
            }
        }
        return data;
    }

    static statsOf(books) {
        const list = Object.values(books);
        return {
            books: list.length,
            items: list.reduce((a, b) => a + b.items.length, 0),
            limitedBooks: list.filter(b => b.limited).length
        };
    }

    /**
     * 今回の取込 (mine) を、別の端末の取込と本 (ASIN) の単位で合わせる (イシュー#1162)。渡した物は変えない。
     *   base = この端末が取り込む前に見ていた中身 (undefined=読めていない・null=見た時には無かった) / remote = 保存先の今の中身 (null=無い)
     * base の後に別の端末が取り込んでいなければ mine のまま (丸ごと置き換え)。取り込んでいたら、今回に無い本のうち、
     * 別の端末が足した・変えた本を残す。base と同じ本は、1台で取り込み直した時と同じく消える
     */
    static mergeImport(base, remote, mine) {
        const books = { ...mine.books };
        if (base !== undefined && remote && !(base && base.importedAt === remote.importedAt)) {
            const seen = (base && base.books) || {};
            for (const [asin, b] of Object.entries(remote.books)) {
                if (!books[asin] && JSON.stringify(b) !== JSON.stringify(seen[asin])) books[asin] = b;
            }
        }
        return { ...mine, books, stats: HighlightsStore.statsOf(books) };
    }

    /** ファイルごと置き換える (別の端末が足した本は残す・mergeImport)。payload は books (と任意で importedAt・source) を持つ。書けたら highlights:updated */
    async replaceAll(payload) {
        const mine = HighlightsStore.validate({
            version: 1,
            source: (payload && payload.source) || 'kindle-notebook',
            importedAt: (payload && payload.importedAt) || new Date().toISOString(),
            stats: null,
            books: payload && payload.books
        });
        const storage = this._storage();
        const base = this._promise ? await this._promise.catch(() => undefined) : undefined;
        let data;
        for (let tries = 0; ; tries++) {
            data = HighlightsStore.mergeImport(base, await this._readLatest(storage, base), mine);
            try {
                await storage.syncBatch(
                    [{ op: 'put', path: HighlightsStore.PATH, data }],
                    { message: 'chore: Kindle のハイライトを取り込む' }
                );
                break;
            } catch (e) {
                // 読み直してから書くまでの間に割り込まれた時は、1回だけ読み直して合わせ直す
                if (tries > 0 || !StorageAdapter.isRemoteConflict(e)) throw e;
            }
        }
        this._gen++;
        this._promise = Promise.resolve(data);
        this._emit({ importedAt: data.importedAt, stats: { ...data.stats }, reason: 'import' });
        return { importedAt: data.importedAt, stats: { ...data.stats } };
    }

    /** 保存先の今の中身。一覧の控え (GitHub・ハブ) を捨ててから読む＝端末の控えの古い中身を返さない。読めない→例外 */
    async _readLatest(storage, base) {
        const a = storage.adapter;
        if (a && typeof a.forgetRemoteListing === 'function') a.forgetRemoteListing();
        const text = await storage.readText(HighlightsStore.PATH);
        // 元を読めていない時は丸ごと置き換えるので、中身は見ない (壊れたファイルを取り込み直して直せる)
        return base === undefined ? null : HighlightsStore.parse(text);
    }

    /** 控えを捨てる (保存先から読み直した時)。次に読む時に取り直す */
    invalidate() {
        this._gen++;
        this._promise = null;
        this._emit({ reason: 'reload' });
    }

    _emit(data) {
        try { if (this._deps.onUpdated) this._deps.onUpdated(data); }
        catch (e) { console.error('[highlights] highlights:updated の通知に失敗', e); }
    }
}

window.HighlightsStore = HighlightsStore;
