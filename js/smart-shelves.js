// SmartShelves — 自動の本棚 (条件で中身が決まる本棚) の登録簿 (イシュー#942・ADR-227)
//
// プラグインが registerSmartShelf({ id, label, icon, match(book, note), sort?(a, b), emptyText?, description? }) で足す本棚を持つ。
// - 本体のデータ (userData.bookshelves・bookshelves.json・bookOrder) には何も書かない。保存・書き出し・公開に乗らない (K1)。
// - getBookshelves() 等の「手の本棚」の読み口は変えない。出すと決めた所だけが list()/get() から足す (K2)。
// - 鍵は '~' + id (URL #/bookshelf/~<id>・currentBookshelf)。頭の '~' は本体の予約 (K5)。
// - 中身 asinsOf(key) = 除外していない蔵書へ match を当て、true を返した本だけを sort で並べた ASIN の列 (K3)。
//   match の真以外 (1・文字・Promise) と例外は「入れない」。例外の warn は本棚ごとに1回。
//   控えは invalidate() (蔵書か notes が変わった時に本体が呼ぶ) か、蔵書の配列が差し替わるまで使い回す。
(function () {
    const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
    const KEY_PREFIX = '~';
    const DEFAULT_ICON = 'sparkles';
    const DEFAULT_EMPTY = '条件に合う本が、ここに自動で入ります。';
    const EMPTY_NOTE = Object.freeze({ memo: '', rating: 0 });

    const byAcquiredDesc = (a, b) => (Number(b.book.acquiredTime) || 0) - (Number(a.book.acquiredTime) || 0);

    class SmartShelves {
        /**
         * @param {() => { books: object[], notes: object, isExcluded?: (asin: string) => boolean }} source
         *   中身を出す時に読む元 (app が渡す)。books は除外していない蔵書。
         */
        constructor(source) {
            this._source = typeof source === 'function' ? source : () => ({ books: [], notes: {} });
            this._list = [];
            this._cache = new Map(); // key -> asins[]
            this._cacheBooksRef = null;
            this._warned = new Set();
            this._listeners = [];
        }

        static isSmartKey(key) {
            return typeof key === 'string' && key.startsWith(KEY_PREFIX) && key.length > 1;
        }

        static keyOf(id) { return KEY_PREFIX + id; }

        /** 登録・解除の後に呼ぶ (本体の描き直し)。 */
        onChange(fn) { if (typeof fn === 'function') this._listeners.push(fn); }
        _changed() {
            for (const fn of this._listeners) { try { fn(); } catch (e) { console.warn('[SmartShelves] onChange', e); } }
        }

        register({ id, label, icon, match, sort, emptyText, description } = {}, pluginId = null) {
            if (typeof id !== 'string' || !ID_RE.test(id)) {
                console.warn('[SmartShelves] registerSmartShelf: id は英小文字・数字・- の40字まで', id);
                return null;
            }
            const name = typeof label === 'string' ? label.trim().slice(0, 40) : '';
            if (!name || typeof match !== 'function') {
                console.warn('[SmartShelves] registerSmartShelf: label と match(book, note) が要る', id);
                return null;
            }
            const key = SmartShelves.keyOf(id);
            if (this._list.some(e => e.key === key)) {
                console.warn('[SmartShelves] registerSmartShelf: 同じ id が登録済み (先の物が勝つ)', id);
                return null;
            }
            const entry = Object.freeze({
                key, id, pluginId,
                label: name,
                icon: (typeof icon === 'string' && icon) ? icon : DEFAULT_ICON,
                match,
                sort: typeof sort === 'function' ? sort : null,
                emptyText: (typeof emptyText === 'string' && emptyText.trim()) ? emptyText.trim().slice(0, 80) : DEFAULT_EMPTY,
                // 本棚の画面の題の下に出す説明 (なぜこの本が入ったか)。渡されない時は null＝本体の決まった字を出す
                description: (typeof description === 'string' && description.trim()) ? description.trim().slice(0, 80) : null,
            });
            this._list.push(entry);
            this._changed();
            return entry;
        }

        unregister(id, pluginId) {
            const before = this._list.length;
            this._list = this._list.filter(e => !(e.id === id && (pluginId === undefined || e.pluginId === pluginId)));
            if (this._list.length !== before) { this._cache.delete(SmartShelves.keyOf(id)); this._changed(); }
        }

        unregisterPlugin(pluginId) {
            const gone = this._list.filter(e => e.pluginId === pluginId);
            if (!gone.length) return;
            this._list = this._list.filter(e => e.pluginId !== pluginId);
            gone.forEach(e => this._cache.delete(e.key));
            this._changed();
        }

        list() { return this._list.slice(); }

        get(key) { return this._list.find(e => e.key === key) || null; }

        invalidate() { this._cache.clear(); }

        /** 自動の本棚の中身 (ASIN の列・写し)。登録の無い鍵は null。 */
        asinsOf(key) {
            const entry = this.get(key);
            if (!entry) return null;
            const src = this._source() || {};
            const books = Array.isArray(src.books) ? src.books : [];
            if (this._cacheBooksRef !== books) { this._cache.clear(); this._cacheBooksRef = books; }
            let asins = this._cache.get(key);
            if (!asins) {
                asins = SmartShelves.computeMembers(entry, books, src.notes || {}, src.isExcluded, (err) => {
                    if (this._warned.has(key)) return;
                    this._warned.add(key);
                    console.warn(`[SmartShelves] ${key} の match/sort が例外を投げた (その本は入れない)`, err);
                });
                this._cache.set(key, asins);
            }
            return asins.slice();
        }

        /** 純粋な関数: books のうち match が true の本を sort で並べた ASIN の列。 */
        static computeMembers(entry, books, notes, isExcluded, onError) {
            const picked = [];
            for (const b of books) {
                if (!b || !b.asin) continue;
                if (typeof isExcluded === 'function' && isExcluded(b.asin)) continue;
                const n = notes[b.asin];
                const book = Object.freeze({ ...b });
                const note = n ? Object.freeze({ memo: '', rating: 0, ...n }) : EMPTY_NOTE;
                let ok = false;
                try { ok = entry.match(book, note) === true; } catch (e) { if (onError) onError(e); ok = false; }
                if (ok) picked.push({ book, note });
            }
            let cmp = byAcquiredDesc;
            if (entry.sort) {
                cmp = (a, b) => {
                    let r;
                    try { r = entry.sort(a, b); } catch (e) { if (onError) onError(e); r = NaN; }
                    return (typeof r === 'number' && !Number.isNaN(r)) ? r : byAcquiredDesc(a, b);
                };
            }
            picked.sort(cmp);
            return picked.map(p => p.book.asin);
        }
    }

    SmartShelves.KEY_PREFIX = KEY_PREFIX;
    SmartShelves.DEFAULT_EMPTY_TEXT = DEFAULT_EMPTY;
    if (typeof window !== 'undefined') window.SmartShelves = SmartShelves;
    if (typeof module !== 'undefined' && module.exports) module.exports = SmartShelves;
})();
