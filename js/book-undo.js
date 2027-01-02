// BookUndo — 本を外す・除外する・★や読了日を消す・本棚を消す操作を、操作の前の姿へ戻す控え (イシュー#1215・#1220)
//
//   const undo = BookUndo.capture(app, [asin, ...]); // 操作の前 (確かめの箱の後)
//   ……操作……
//   const done = undo.done();                        // 操作の直後 (保存の前)。何も変わっていなければ null
//   const { restored, kept, asins, unexcluded, noted, shelves } = done.restore(); // ［元に戻す］を押した時。保存・知らせ・描き直しは呼び手がする
//                                                    // asins = 今の番号・unexcluded = 除外を外した本・noted = 記録を戻した本・shelves = 戻した本棚
//   capture(app, asins, { only: 'rating' | 'readDate' }) は、★か読了日の組だけを見る。続けて押す操作の間に、別の端末から届いたほかの直しを混ぜない
//   capture(app, [], { shelves }) は、これから消す本棚 (BookshelfManager.remove の confirmCallback が受ける物。親が先) を控える
//
// - 1冊でも何冊でも同じ口を使う。控えは画面の中だけに持ち、保存する形は変えない。
// - 戻すのは、この操作で変わった所のうち、今も操作の直後と同じままの所だけ。間に別の画面や別の端末が直した所は、後から直した分として残す
//   (kept に数える)。本棚や並びの全体を書き戻さないので、間に足した本・並べ替えた順も残る。
// - 消した本棚は、同じ物を元の位置へ入れる (名前・アイコン・説明・親・プラグイン・知らない欄がそのまま戻る)。消している間に親の本棚から外した本は
//   入れない (子の本棚は親の一部)。親がもう無ければ「すべての本」の下へ。slug をほかの本棚が使っていたら、新しい slug を付ける。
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

    // 同じ番号が2つ以上在る時に (イシュー#1211)、何番目かで見分ける印。1つ目は番号のまま
    const nth = (keys) => {
        const seen = new Map();
        return keys.map((a) => { const n = seen.get(a) || 0; seen.set(a, n + 1); return n ? `${a} ${n}` : a; });
    };

    /**
     * 並び list へ、add の番号をまとめて入れた新しい並び。1件ずつ insertAt した時と同じ並びになる (何百冊でも1回で済む)。
     * id = list の物の番号・put = 入れる物。was に同じ番号が2つ在れば、それぞれの位置で put を呼ぶ。was に無い番号は終わりへ
     */
    function insertAll(list, was, add, { id = (x) => x, put = (a) => a } = {}) {
        const adding = new Set(add);
        const at = new Map(nth(list.map(id)).map((a, i) => [a, i]));
        const mark = nth(was);
        const stays = (i) => !adding.has(was[i]) && at.has(mark[i]);
        const before = new Map();
        const after = new Map();
        const last = [];
        const into = (map, i, x) => { if (map.has(i)) map.get(i).push(x); else map.set(i, [x]); };
        const next = new Array(was.length); // すぐ後ろに今も在る物の位置
        for (let i = was.length - 1, n; i >= 0; i -= 1) { next[i] = n; if (stays(i)) n = at.get(mark[i]); }
        let prev;
        was.forEach((a, i) => {
            if (stays(i)) prev = at.get(mark[i]);
            if (!adding.has(a)) return;
            if (next[i] !== undefined) into(before, next[i], put(a));
            else if (prev !== undefined) into(after, prev, put(a));
            else last.push(put(a));
        });
        const known = new Set(was);
        return [
            ...list.flatMap((x, i) => [...(before.get(i) || []), x, ...(after.get(i) || [])]),
            ...last,
            ...[...adding].filter((a) => !known.has(a)).map(put),
        ];
    }

    // 消す本棚 shelves の控え
    function captureShelves(app, shelves) {
        const u = app.userData;
        return {
            keys: (u.bookshelves || []).map(keyOf),
            shelves: shelves.map((shelf) => {
                const parent = app.bookshelfManager.getById(shelf.parent);
                return {
                    shelf, key: keyOf(shelf), parent, books: copyList(shelf.books) || [], order: copyList((u.bookOrder || {})[shelf.id]),
                    parentBooks: parent && !parent.isSpecial ? copyList(parent.books) || [] : [],
                };
            }),
        };
    }

    function capture(app, asins, { only = null, shelves: removing = [] } = {}) {
        const picked = new Set(asins); // 何百冊もまとめて選べるので、1冊ずつ探さない
        const targets = [...picked];
        const pairs = PAIRS.filter((keys) => !only || keys[0] === only);
        const state = () => {
            const u = app.userData;
            const notes = new Map(targets.map((a) => [a, { ...((u.notes || {})[a] || {}) }]));
            if (only) return { shelves: new Map(), excluded: new Set(), library: [], all: null, notes };
            return {
                shelves: new Map((u.bookshelves || []).filter((s) => !s.isSpecial)
                    .map((s) => [keyOf(s), { books: copyList(s.books) || [], order: copyList((u.bookOrder || {})[s.id]) }])),
                excluded: new Set(((u._storage || {}).exclusions || []).filter((a) => picked.has(a))),
                library: app.bookManager.library.books.map((b) => b.asin),
                all: copyList((u.bookOrder || {}).all),
                notes,
            };
        };
        const before = state();
        const books = app.bookManager.library.books.filter((b) => picked.has(b.asin)).map((b) => ({ ...b }));
        const removed = captureShelves(app, removing);

        return {
            done() {
                const after = state();
                const shelves = [...before.shelves].flatMap(([key, was]) => {
                    const now = after.shelves.get(key);
                    const stays = now && new Set(now.books);
                    const lost = now ? was.books.filter((a) => picked.has(a) && !stays.has(a)) : [];
                    return lost.length ? [{ key, was, lost }] : [];
                });
                const excluded = [...after.excluded].filter((a) => !before.excluded.has(a));
                const notes = targets.flatMap((asin) => pairs
                    .filter((keys) => pairOf(before.notes.get(asin), keys) !== pairOf(after.notes.get(asin), keys))
                    .map((keys) => ({ asin, keys, was: before.notes.get(asin), left: pairOf(after.notes.get(asin), keys) })));
                const gone = removed.shelves.filter(({ key }) => !findShelf(app, key));
                if (!shelves.length && !excluded.length && !notes.length && !gone.length) return null;
                return { restore: () => restore(app, { ...before, books, shelfKeys: removed.keys }, { targets, shelves, excluded, notes, gone }) };
            },
        };
    }

    const findShelf = (app, key) => (app.userData.bookshelves || []).find((s) => keyOf(s) === key);

    function restore(app, before, { targets, shelves, excluded, notes, gone }) {
        const u = app.userData;
        const count = { restored: 0, kept: 0 };
        const tally = (ok) => { count[ok ? 'restored' : 'kept'] += 1; return ok; };
        // 間に番号を替えた本は、今の番号で見る
        const now = (a) => (app._bookNumberMoved && app._bookNumberMoved.has(a) && app._bookByNumber(a)?.asin) || a;
        const nowAll = (list) => (app._bookNumberMoved && app._bookNumberMoved.size ? list.map(now) : list);

        const unexcluded = restoreExcluded(app, excluded, nowAll(before.library), before.all && nowAll(before.all), before.books);
        const isBack = new Set(unexcluded);
        excluded.forEach((a) => tally(isBack.has(a)));

        const shelvesBack = gone.filter((was) => tally(restoreShelf(app, was, before, nowAll))).map(({ shelf }) => shelf);
        if (shelvesBack.length) app.bookshelfManager.rebuildReverseIndex();

        const inLibrary = new Set(app.bookManager.library.books.map((b) => b.asin));
        const manager = app.bookshelfManager;
        shelves.forEach(({ key, was, lost }) => {
            const shelf = findShelf(app, key);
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
            const shelf = findShelf(app, key);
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
        return { ...count, asins: targets.map(now), unexcluded, noted: [...noted], shelves: shelvesBack };
    }

    // 消した本棚を1つ、元の位置へ戻す (親から順に呼ぶ)。同じ本棚が今も在れば (別の端末から届いた) 触らずに false
    function restoreShelf(app, { shelf, key, parent, parentBooks, books, order }, before, nowAll) {
        const u = app.userData;
        const list = u.bookshelves || [];
        if (findShelf(app, key)) return false;

        // 親: 読み直しで物が替わっている事が在るので、鍵でも引く。slug で指していた時は、今の slug へ
        const home = parent && (list.includes(parent) ? parent : findShelf(app, keyOf(parent)));
        if (home && shelf.parent !== home.internalId) shelf.parent = home.id;
        if (parent && !home) shelf.parent = app.bookshelfManager.getAllInternalId();

        // 消している間に、親から外した本と、蔵書から無くなった本は入れない。除外した本は所属に残す (ADR-166)
        const inHome = new Set((home && home.books) || []);
        const left = new Set(home && !home.isSpecial ? nowAll(parentBooks).filter((a) => !inHome.has(a)) : []);
        const alive = new Set([...app.bookManager.library.books.map((b) => b.asin), ...((u._storage || {}).exclusions || [])]);
        nowAll(before.library).forEach((a) => { if (!alive.has(a)) left.add(a); });
        const keep = (l) => nowAll(l).filter((a) => !left.has(a));
        shelf.books = keep(books);

        if (list.some((s) => s.id === shelf.id)) shelf.id = app._generateDefaultSlug();
        if (order) { if (!u.bookOrder) u.bookOrder = {}; u.bookOrder[shelf.id] = keep(order); }
        u.bookshelves = putAt(list, placeOf(list.map(keyOf), before.shelfKeys, key), [shelf]);
        return true;
    }

    // 除外した本を、まとめて元の位置へ戻す。戻すのは今も除外に在る本だけ。戻した番号を返す
    function restoreExcluded(app, asins, wasLibrary, wasAll, wasBooks) {
        const u = app.userData;
        const st = u._storage || {};
        const excluded = new Set(st.exclusions || []);
        const back = asins.filter((a) => excluded.has(a));
        if (!back.length) return back;
        const isBack = new Set(back);
        st.exclusions = st.exclusions.filter((a) => !isBack.has(a));
        const manager = app.bookManager;
        const { library } = manager;
        const has = new Set(library.books.map((b) => b.asin));
        const missing = back.filter((a) => !has.has(a));
        if (missing.length) {
            // 書誌は写しの今の物 (間に別の端末の直しが入っている事が在る)。写しに無い時と、同じ番号の本が2冊以上在った時は、操作の前の控え
            const copies = new Map([...(st.libraryBooks || []), ...(st.excludedBooks || [])].filter((b) => b && isBack.has(b.asin)).reverse().map((b) => [b.asin, b])); // 先に在る方が勝つ
            const records = new Map(missing.map((a) => [a, []]));
            wasBooks.forEach((b) => { if (records.has(b.asin)) records.get(b.asin).push(b); });
            records.forEach((list, a) => { if (list.length < 2 && copies.has(a)) records.set(a, [{ ...copies.get(a) }]); });
            library.books = insertAll(library.books, wasLibrary, missing.filter((a) => records.get(a).length), { id: (b) => b.asin, put: (a) => records.get(a).shift() });
            library.metadata.totalBooks = library.books.length;
            app.books = manager.getAllBooks();
            manager._bumpRev();
        }
        const { bookOrder } = u;
        if (bookOrder && Array.isArray(bookOrder.all)) {
            const ordered = new Set(bookOrder.all);
            bookOrder.all = insertAll(bookOrder.all, [...new Set(wasAll || wasLibrary)], back.filter((a) => !ordered.has(a)));
        }
        return back;
    }

    window.BookUndo = { capture };
})();
