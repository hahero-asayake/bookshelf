// HighlightsStore (イシュー#934・U-8)
//
// Kindle のハイライトはコアのデータ private/highlights.json の1ファイル (06_データ仕様書)。
//   { version:1, source:'kindle-notebook', importedAt:ISO, stats:{books,items,limitedBooks},
//     books:{ <ASIN>: { title, author, items:[{text, note?, location?, page?, color?}],
//                       declared?:{highlights,notes}, limited?:true, limitedNote? } } }
// 取込のたびにファイルごと置き換える (差分を計算しない)。起動の読込とまとめ保存 (saveUserData) には載せない＝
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
            const text = await this._storage().readText(HighlightsStore.PATH);
            if (text == null || text === '') return null;
            let data;
            try { data = JSON.parse(text); } catch (e) { throw new Error('ハイライトのデータを読めません (JSON の形が壊れています)'); }
            HighlightsStore.validate(data);
            return data;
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

    /** 形を検める (合わなければ例外)。stats は books から数え直す */
    static validate(data) {
        const fail = (m) => { throw new Error(`ハイライトのデータの形が違います: ${m}`); };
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

    /** ファイルごと置き換える。payload は books (と任意で importedAt・source) を持つ。書けたら highlights:updated */
    async replaceAll(payload) {
        const books = payload && payload.books;
        const data = {
            version: 1,
            source: (payload && payload.source) || 'kindle-notebook',
            importedAt: (payload && payload.importedAt) || new Date().toISOString(),
            stats: null,
            books
        };
        HighlightsStore.validate(data);
        data.stats = HighlightsStore.statsOf(books);
        await this._storage().syncBatch(
            [{ op: 'put', path: HighlightsStore.PATH, data }],
            { message: 'chore: Kindle のハイライトを取り込む' }
        );
        this._gen++;
        this._promise = Promise.resolve(data);
        this._emit({ importedAt: data.importedAt, stats: { ...data.stats }, reason: 'import' });
        return { importedAt: data.importedAt, stats: { ...data.stats } };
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
