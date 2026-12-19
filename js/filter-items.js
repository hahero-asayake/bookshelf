// 本棚の絞り込みの項目の表 (イシュー#982)。
// ポップオーバーに出す項目 (評価は常に出すので表に入れない) を1か所に並べ、
// 「出すか (設定・既定)」「その本棚で出せるか」「1冊が当たるか」を純関数で返す。
// 項目を足す時はこの ITEMS に行を1つ足す (bookshelf.js は表を読むだけ)。
//
// 設定: settings.filterItems = { <id>: true|false } (利用者が変えた項目だけ入る・端末ごと＝ADR-137)。
// 選び: selections = { <id>: Set } (セッション限り・本棚の切り替えで外す)。項目の中は OR・項目どうしは AND。
(function () {
    'use strict';

    // ===== 1冊の判定に使う純関数 (単体テストで直に見る) =====
    /** メモの種類の集合: 'short' (短文メモが1字以上) / 'long' (長文メモが在る) / 'none' (どちらも無い) */
    function memoKinds(note) {
        const out = new Set();
        if (note && typeof note.memo === 'string' && note.memo.trim().length > 0) out.add('short');
        if (note && note.hasDetailMemo === true) out.add('long');
        if (out.size === 0) out.add('none');
        return out;
    }
    /** 追加の仕方: 'manual' (手動で追加) / 'kindle' (それ以外＝source の欄が無い古い本・'unknown' も) */
    function sourceKind(book) {
        return book && book.source === 'manual_add' ? 'manual' : 'kindle';
    }
    /** 購入年 (端末の暦)。acquiredTime が無い・読めない本は null */
    function yearOf(book) {
        if (!book || book.acquiredTime === undefined || book.acquiredTime === null || book.acquiredTime === '') return null;
        const ms = Number(book.acquiredTime);
        if (!Number.isFinite(ms)) return null;
        const y = new Date(ms).getFullYear();
        return Number.isFinite(y) ? y : null;
    }
    /** 蔵書に在る購入年 (新しい順・重なりなし) */
    function yearsOf(books) {
        const set = new Set();
        for (const b of books || []) { const y = yearOf(b); if (y !== null) set.add(y); }
        return [...set].sort((x, y) => y - x);
    }
    /** 手で作った本棚 (isSpecial でない・自動の本棚でない) に入っている asin の集合 */
    function shelvedAsins(shelves, isSmart) {
        const set = new Set();
        for (const sh of shelves || []) {
            if (!sh || sh.isSpecial) continue;
            if (typeof isSmart === 'function' && isSmart(sh)) continue;
            for (const a of sh.books || []) set.add(a);
        }
        return set;
    }

    /** ハイライトのデータ (private/highlights.json) から、ハイライトが1件以上在る asin の集合。データが無い時は null */
    function highlightAsinsOf(data) {
        if (!data || !data.books || typeof data.books !== 'object') return null;
        const set = new Set();
        for (const [asin, b] of Object.entries(data.books)) {
            if (b && Array.isArray(b.items) && b.items.length > 0) set.add(asin);
        }
        return set;
    }

    // ctx: { books, hasNonManual, kindleCategoriesOf(book), notes, readState(book, note),
    //        shelvedAsins (Set), onManualShelf (手で作った本棚を開いている), years (新しい順) }
    // kind: 'seg' (押して選ぶ・複数) / 'select' (1つ選ぶ・'' は指定なし)。options(ctx) は [{ value, label }]
    const ITEMS = [
        {
            id: 'kindle',
            label: 'Kindle区分',
            static: true, // 節は index.html に直書き (#kindle-seg・data-kindle は今の spec が読む)
            // Kindle から入った本 (手動で追加でない本) が1冊でも在れば出す。無ければ出さない (K3)
            defaultShown: (ctx) => !!ctx.hasNonManual,
            available: () => true,
            match: (book, sel, ctx) => {
                const cats = ctx.kindleCategoriesOf(book);
                for (const k of sel) if (cats.has(k)) return true;
                return false;
            },
        },
        {
            id: 'read',
            label: '読了',
            kind: 'seg',
            options: () => [{ value: 'read', label: '読了' }, { value: 'unread', label: '未読' }],
            defaultShown: () => true,
            available: () => true,
            // 読了の決まりは NoteFields.readState の1か所 (写さずに呼ぶ)
            match: (book, sel, ctx) => {
                const st = ctx.readState(book, ctx.notes ? ctx.notes[book.asin] : null);
                return sel.has(st && st.read ? 'read' : 'unread');
            },
        },
        {
            id: 'memo',
            label: 'メモ',
            kind: 'seg',
            options: () => [{ value: 'short', label: '短文メモあり' }, { value: 'long', label: '長文メモあり' }, { value: 'none', label: 'メモなし' }],
            defaultShown: () => true,
            available: () => true,
            match: (book, sel, ctx) => {
                const kinds = memoKinds(ctx.notes ? ctx.notes[book.asin] : null);
                for (const k of sel) if (kinds.has(k)) return true;
                return false;
            },
        },
        {
            id: 'highlight',
            label: 'ハイライト',
            kind: 'seg',
            options: () => [{ value: 'yes', label: 'ハイライトあり' }, { value: 'no', label: 'ハイライトなし' }],
            // 判定はコアのデータ (HighlightsStore)。標準機能を切っていても同じに効く (ADR-041/042)
            defaultShown: (ctx) => !!ctx.hasNonManual,
            available: () => true,
            // 選べない時の理由 (データが無い・読めない・読んでいる途中)。空なら選べる
            disabledReason: (ctx) => {
                const st = ctx.highlight || { state: 'unloaded' };
                if (st.state === 'ok') return '';
                if (st.state === 'none') return 'ハイライトを取り込むと選べます。';
                if (st.state === 'error') return 'ハイライトを読めませんでした。';
                return 'ハイライトを読み込んでいます。';
            },
            match: (book, sel, ctx) => {
                const asins = ctx.highlight && ctx.highlight.state === 'ok' ? ctx.highlight.asins : null;
                if (!asins) return true; // データが無い時は効かせない (本を消さない)
                return sel.has(asins.has(book.asin) ? 'yes' : 'no');
            },
        },
        {
            id: 'source',
            label: '追加の仕方',
            kind: 'seg',
            options: () => [{ value: 'kindle', label: 'Kindleから' }, { value: 'manual', label: '手動で追加' }],
            defaultShown: (ctx) => !!ctx.hasNonManual,
            available: () => true,
            match: (book, sel) => sel.has(sourceKind(book)),
        },
        {
            id: 'shelf',
            label: '本棚',
            kind: 'seg',
            options: () => [{ value: 'none', label: '本棚に入れていない' }],
            defaultShown: () => true,
            // 手で作った本棚を開いている間は出さない (必ず0冊になる)
            available: (ctx) => !ctx.onManualShelf,
            match: (book, sel, ctx) => sel.has('none') && !ctx.shelvedAsins.has(book.asin),
        },
        {
            id: 'year',
            label: '購入年',
            kind: 'select',
            options: (ctx) => (ctx.years || []).map(y => ({ value: String(y), label: `${y}年` })),
            defaultShown: () => true,
            available: () => true,
            match: (book, sel) => {
                const y = yearOf(book);
                return y !== null && sel.has(String(y));
            },
        },
    ];

    const byId = (id) => ITEMS.find(it => it.id === id) || null;

    /** 蔵書に「手動で追加」でない本が1冊でも在るか (source の欄が無い古い本・'unknown' も Kindle 側に数える) */
    function hasNonManual(books) {
        return (books || []).some(b => b && b.source !== 'manual_add');
    }

    /** 設定で出すか。利用者が選んだ値が先・無ければ既定 */
    function isShown(id, settings, ctx) {
        const it = byId(id);
        if (!it) return false;
        const fi = settings && settings.filterItems;
        if (fi && typeof fi[id] === 'boolean') return fi[id];
        return !!it.defaultShown(ctx || {});
    }

    /** 今効く項目の id (設定で出す ∧ その本棚で出せる)。絞り込み・印・空の時・解除はこれだけを読む */
    function activeIds(settings, ctx) {
        return ITEMS.filter(it => isShown(it.id, settings, ctx) && it.available(ctx || {})).map(it => it.id);
    }

    /** 1冊が今の選びに当たるか。効かない項目・空の選びは見ない */
    function matches(book, selections, active, ctx) {
        for (const id of active) {
            const sel = selections && selections[id];
            if (!sel || sel.size === 0) continue;
            const it = byId(id);
            if (it && !it.match(book, sel, ctx)) return false;
        }
        return true;
    }

    /** 効いている項目に選びが1つでも在るか */
    function anySelected(selections, active) {
        return active.some(id => selections && selections[id] && selections[id].size > 0);
    }

    /** 値が変わった時に当て直すか (K8): ids の項目のどれかが今効いていて選びが在る */
    function usingAny(ids, selections, active) {
        const on = new Set(active || []);
        return (ids || []).some(id => on.has(id) && selections && selections[id] && selections[id].size > 0);
    }

    const FilterItems = { ITEMS, byId, hasNonManual, isShown, activeIds, matches, anySelected, usingAny, highlightAsinsOf, memoKinds, sourceKind, yearOf, yearsOf, shelvedAsins };
    if (typeof window !== 'undefined') window.FilterItems = FilterItems;
    if (typeof globalThis !== 'undefined') globalThis.FilterItems = FilterItems;
})();
