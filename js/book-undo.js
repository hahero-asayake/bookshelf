// BookUndo — 本を外す・除外する・★や読了日を消す操作を、操作の前の姿へ戻す控え (イシュー#1215)
//
//   const undo = BookUndo.capture(app, [asin, ...]); // 操作の前 (確かめの箱の後)
//   ……操作……
//   const done = undo.done();                        // 操作の直後 (保存の前)。何も変わっていなければ null
//   const { restored, kept, asins, unexcluded, noted } = done.restore(); // ［元に戻す］を押した時。保存・知らせ・描き直しは呼び手がする
//                                                    // asins = 今の番号・unexcluded = 除外を外した本・noted = 記録を戻した本
//   capture(app, asins, { only: 'rating' | 'readDate' }) は、★か読了日の組だけを見る。続けて押す操作の間に、別の端末から届いたほかの直しを混ぜない
//
// - 1冊でも何冊でも同じ口を使う。控えは画面の中だけに持ち、保存する形は変えない。
// - 戻すのは、この操作で変わった所のうち、今も操作の直後と同じままの所だけ。間に別の画面や別の端末が直した所は、後から直した分として残す
//   (kept に数える)。本棚や並びの全体を書き戻さないので、間に足した本・並べ替えた順も残る。
// - 触る記録は★ (rating・ratedAt) と読了日 (readDate・readMark) の組だけ。ひとこと・読書ノートの印・知らない欄には触らない。
// - 本棚の books と bookOrder は同じ配列の事が在る。中を書き換えず、新しい配列を入れる。
(function () {
    'use strict';

    // 記録を見る組。片方だけを戻さない
    const PAIRS = [['rating', 'ratedAt'], ['readDate', 'readMark']];
    const pairOf = (note, keys) => JSON.stringify(keys.map((k) => (note && note[k]) || null));
    const copyList = (v) => (Array.isArray(v) ? [...v] : null);
    const keyOf = (shelf) => shelf.internalId || shelf.id;

    /** 今の並び now の、どこへ asin を入れるか。was の並びで、すぐ後ろの本の前 → 無ければすぐ前の本の後ろ → 無ければ終わり */
    function placeOf(now, was, asin) {
        const from = was.indexOf(asin);
        if (from < 0) return now.length;
        const at = new Map(now.map((a, i) => [a, i]));
        for (let j = from + 1; j < was.length; j += 1) if (at.has(was[j])) return at.get(was[j]);
        for (let j = from - 1; j >= 0; j -= 1) if (at.has(was[j])) return at.get(was[j]) + 1;
        return now.length;
    }
    const putAt = (list, at, items) => [...list.slice(0, at), ...items, ...list.slice(at)];
    // 新しい並びを返す。ほかの本の順は変えない
    const insertAt = (now, was, asin) => putAt(now, placeOf(now, was, asin), [asin]);

    function capture(app, asins, { only = null } = {}) {
        const targets = [...new Set(asins)];
        const pairs = PAIRS.filter((keys) => !only || keys[0] === only);
        const state = () => {
            const u = app.userData;
            const notes = new Map(targets.map((a) => [a, { ...((u.notes || {})[a] || {}) }]));
            if (only) return { shelves: new Map(), excluded: new Set(), library: [], all: null, notes };
            return {
                shelves: new Map((u.bookshelves || []).filter((s) => !s.isSpecial)
                    .map((s) => [keyOf(s), { books: copyList(s.books) || [], order: copyList((u.bookOrder || {})[s.id]) }])),
                excluded: new Set(((u._storage || {}).exclusions || []).filter((a) => targets.includes(a))),
                library: app.bookManager.library.books.map((b) => b.asin),
                all: copyList((u.bookOrder || {}).all),
                notes,
            };
        };
        const before = state();
        const books = app.bookManager.library.books.filter((b) => targets.includes(b.asin)).map((b) => ({ ...b }));

        return {
            done() {
                const after = state();
                const shelves = [...before.shelves].flatMap(([key, was]) => {
                    const now = after.shelves.get(key);
                    const lost = now ? was.books.filter((a) => targets.includes(a) && !now.books.includes(a)) : [];
                    return lost.length ? [{ key, was, lost }] : [];
                });
                const excluded = [...after.excluded].filter((a) => !before.excluded.has(a));
                const notes = targets.flatMap((asin) => pairs
                    .filter((keys) => pairOf(before.notes.get(asin), keys) !== pairOf(after.notes.get(asin), keys))
                    .map((keys) => ({ asin, keys, was: before.notes.get(asin), left: pairOf(after.notes.get(asin), keys) })));
                if (!shelves.length && !excluded.length && !notes.length) return null;
                return { restore: () => restore(app, { ...before, books }, { targets, shelves, excluded, notes }) };
            },
        };
    }

    function restore(app, before, { targets, shelves, excluded, notes }) {
        const u = app.userData;
        const count = { restored: 0, kept: 0 };
        const tally = (ok) => { count[ok ? 'restored' : 'kept'] += 1; return ok; };
        // 間に番号を替えた本は、今の番号で見る
        const now = (a) => (app._bookNumberMoved && app._bookNumberMoved.has(a) && app._bookByNumber(a)?.asin) || a;
        const nowAll = (list) => (app._bookNumberMoved && app._bookNumberMoved.size ? list.map(now) : list);

        const unexcluded = excluded.filter((asin) => tally(restoreExcluded(app, asin, nowAll(before.library), before.all && nowAll(before.all), before.books.filter((b) => b.asin === asin))));

        const inLibrary = new Set(app.bookManager.library.books.map((b) => b.asin));
        const manager = app.bookshelfManager;
        shelves.forEach(({ key, was, lost }) => {
            const shelf = (u.bookshelves || []).find((s) => keyOf(s) === key);
            const books = nowAll(was.books);
            const order = was.order && nowAll(was.order);
            lost.map(now).forEach((asin) => {
                const ok = !!shelf && inLibrary.has(asin) && !(shelf.books || []).includes(asin);
                tally(ok);
                if (!ok) return;
                shelf.books = insertAt(shelf.books || [], books, asin);
                manager.addToReverseIndex(shelf.internalId, asin);
                const orders = u.bookOrder || {};
                if (Array.isArray(orders[shelf.id]) && !orders[shelf.id].includes(asin)) orders[shelf.id] = insertAt(orders[shelf.id], order || books, asin);
            });
        });
        // 子の本棚は親の一部。間に別の親の下へ移っていたら、今の親にも入れる
        shelves.forEach(({ key, lost }) => {
            const shelf = (u.bookshelves || []).find((s) => keyOf(s) === key);
            if (!shelf) return;
            const parents = manager.getAncestors(key).filter((p) => !p.isSpecial);
            lost.map(now).filter((a) => (shelf.books || []).includes(a)).forEach((asin) => parents.forEach((p) => manager.addBookToBookshelf(keyOf(p), asin)));
        });

        const noted = new Set();
        notes.forEach(({ asin: a, keys, was, left }) => {
            const asin = now(a);
            const ok = pairOf((u.notes || {})[asin], keys) === left;
            tally(ok);
            if (!ok) return;
            noted.add(asin);
            if (!u.notes) u.notes = {};
            const note = { memo: '', rating: 0, ...u.notes[asin] };
            keys.forEach((k) => { if (was[k] === undefined) delete note[k]; else note[k] = was[k]; });
            if (window.NoteFields.toStored(note)) u.notes[asin] = note; else delete u.notes[asin];
        });
        return { ...count, asins: targets.map(now), unexcluded, noted: [...noted] };
    }

    // 除外した1冊を、元の位置へ戻す。今も除外に在る時だけ。戻したら true
    function restoreExcluded(app, asin, wasLibrary, wasAll, wasBooks) {
        const u = app.userData;
        const st = u._storage || {};
        if (!(st.exclusions || []).includes(asin)) return false;
        st.exclusions = st.exclusions.filter((a) => a !== asin);
        const manager = app.bookManager;
        const { library } = manager;
        if (!library.books.some((b) => b.asin === asin)) {
            // 書誌は写しの今の物 (間に別の端末の直しが入っている事が在る)。写しに無い時と、同じ番号の本が2冊以上在った時は、操作の前の控え
            const copy = [...(st.libraryBooks || []), ...(st.excludedBooks || [])].find((b) => b && b.asin === asin);
            const back = copy && wasBooks.length < 2 ? [{ ...copy }] : wasBooks;
            library.books = putAt(library.books, placeOf(library.books.map((b) => b.asin), wasLibrary, asin), back);
            library.metadata.totalBooks = library.books.length;
            app.books = manager.getAllBooks();
            manager._bumpRev();
        }
        const { bookOrder } = u;
        if (bookOrder && Array.isArray(bookOrder.all) && !bookOrder.all.includes(asin)) bookOrder.all = insertAt(bookOrder.all, wasAll || wasLibrary, asin);
        return true;
    }

    window.BookUndo = { capture };
})();
