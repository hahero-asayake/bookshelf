// 本棚の絞り込みの項目の表 (イシュー#982)。
// ポップオーバーに出す項目 (評価は常に出すので表に入れない) を1か所に並べ、
// 「出すか (設定・既定)」「その本棚で出せるか」「1冊が当たるか」を純関数で返す。
// 項目を足す時はこの ITEMS に行を1つ足す (bookshelf.js は表を読むだけ)。
//
// 設定: settings.filterItems = { <id>: true|false } (利用者が変えた項目だけ入る・端末ごと＝ADR-137)。
// 選び: selections = { <id>: Set } (セッション限り・本棚の切り替えで外す)。項目の中は OR・項目どうしは AND。
(function () {
    'use strict';

    // ctx: { books, hasNonManual, kindleCategoriesOf(book) }
    const ITEMS = [
        {
            id: 'kindle',
            label: 'Kindle区分',
            // Kindle から入った本 (手動で追加でない本) が1冊でも在れば出す。無ければ出さない (K3)
            defaultShown: (ctx) => !!ctx.hasNonManual,
            available: () => true,
            match: (book, sel, ctx) => {
                const cats = ctx.kindleCategoriesOf(book);
                for (const k of sel) if (cats.has(k)) return true;
                return false;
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

    const FilterItems = { ITEMS, byId, hasNonManual, isShown, activeIds, matches, anySelected };
    if (typeof window !== 'undefined') window.FilterItems = FilterItems;
    if (typeof globalThis !== 'undefined') globalThis.FilterItems = FilterItems;
})();
