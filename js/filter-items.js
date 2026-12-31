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
    // ===== 購入日の期間 (差し戻し 2026-12-20・細かさは年月) =====
    // 月は 'YYYY-MM' の字で持つ (字の大小＝時の前後)。暦は端末のもの (getFullYear/getMonth)。
    const pad2 = (n) => String(n).padStart(2, '0');
    const monthKey = (y, m0) => `${y}-${pad2(m0 + 1)}`; // m0 は 0〜11
    /** 1冊の購入月 'YYYY-MM' (端末の暦)。acquiredTime が無い・読めない本は null */
    function monthOf(book) {
        if (!book || book.acquiredTime === undefined || book.acquiredTime === null || book.acquiredTime === '') return null;
        const ms = Number(book.acquiredTime);
        if (!Number.isFinite(ms)) return null;
        const d = new Date(ms);
        if (!Number.isFinite(d.getTime())) return null;
        return monthKey(d.getFullYear(), d.getMonth());
    }
    /** 'YYYY-MM' を k か月ずらす */
    function shiftMonth(key, k) {
        const y = Number(key.slice(0, 4)), m0 = Number(key.slice(5, 7)) - 1 + k;
        const yy = y + Math.floor(m0 / 12), mm = ((m0 % 12) + 12) % 12;
        return monthKey(yy, mm);
    }
    /** 選べる月 (新しい順)。蔵書の最古の月〜最新の月に、候補 (去年の1月〜今の月) が入る幅を足す */
    function monthsOf(books, now) {
        const d = now instanceof Date ? now : new Date();
        const cur = monthKey(d.getFullYear(), d.getMonth());
        let lo = monthKey(d.getFullYear() - 1, 0), hi = cur;
        for (const b of books || []) {
            const k = monthOf(b);
            if (k === null) continue;
            if (k < lo) lo = k;
            if (k > hi) hi = k;
        }
        const out = [];
        for (let k = hi; k >= lo; k = shiftMonth(k, -1)) out.push(k);
        return out;
    }
    /** 選び (Set の 'from:YYYY-MM-DD'・'to:YYYY-MM-DD') を { from, to } に。無い方は ''。逆なら入れ替える */
    function rangeOf(sel) {
        let from = '', to = '';
        for (const v of sel || []) {
            if (typeof v !== 'string') continue;
            if (v.startsWith('from:')) from = v.slice(5);
            else if (v.startsWith('to:')) to = v.slice(3);
        }
        if (from && to && from > to) [from, to] = [to, from];
        return { from, to };
    }
    /** 1冊の購入日 'YYYY-MM-DD' (端末の暦)。acquiredTime が無い・読めない本は null */
    function dayOf(book) {
        const m = monthOf(book);
        if (m === null) return null;
        return `${m}-${pad2(new Date(Number(book.acquiredTime)).getDate())}`;
    }
    /** Date → 端末の暦の 'YYYY-MM-DD' */
    const dayKey = (d) => `${monthKey(d.getFullYear(), d.getMonth())}-${pad2(d.getDate())}`;
    /** 購入日が期間に入るか。始めの日の 0:00〜終わりの日の 23:59:59.999 (端末の暦)。片方だけでも効く。購入日が無い本は当たらない */
    function inRange(book, sel) {
        const { from, to } = rangeOf(sel);
        if (!from && !to) return true;
        const k = dayOf(book);
        if (k === null) return false;
        if (from && k < from) return false;
        if (to && k > to) return false;
        return true;
    }
    /** すぐ選べる候補の期間: 'this-year' 今年1月1日〜今日／'last-year' 去年1月1日〜12月31日／'past-year' 去年の同じ日の次の日〜今日 (ちょうど1年分) */
    const RANGE_PRESETS = [
        { value: 'this-year', label: '今年' },
        { value: 'last-year', label: '去年' },
        { value: 'past-year', label: '過去1年' },
    ];
    function presetRange(name, now) {
        const d = now instanceof Date ? now : new Date();
        const y = d.getFullYear(), today = dayKey(d);
        if (name === 'this-year') return { from: `${y}-01-01`, to: today };
        if (name === 'last-year') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
        if (name === 'past-year') {
            // 2/29 は去年に無いので 2/28 とみなす (始めは 3/1)
            const same = Math.min(d.getDate(), new Date(y - 1, d.getMonth() + 1, 0).getDate());
            return { from: dayKey(new Date(y - 1, d.getMonth(), same + 1)), to: today };
        }
        return null;
    }
    /** 今の期間に合う候補 (無ければ '')。期間が同じ候補が2つ在る日 (12月31日の今年と過去1年) は、押した方 (pressed) を先に見る */
    function presetOf(sel, now, pressed) {
        const { from, to } = rangeOf(sel);
        if (!from || !to) return '';
        const same = (name) => { const r = presetRange(name, now); return !!r && r.from === from && r.to === to; };
        if (pressed && same(pressed)) return pressed;
        const hit = RANGE_PRESETS.find(p => same(p.value));
        return hit ? hit.value : '';
    }
    /** 'YYYY-MM-DD' → 'YYYY/M/D' (行の右の要約・カレンダーの下の字) */
    const dayLabel = (key) => `${key.slice(0, 4)}/${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
    /** 期間の字: 「2023/11/1〜2023/12/31」・片方だけは「2023/11/1〜」「〜2023/12/31」・無ければ '' */
    function rangeLabel(sel) {
        const { from, to } = rangeOf(sel);
        if (!from && !to) return '';
        return `${from ? dayLabel(from) : ''}〜${to ? dayLabel(to) : ''}`;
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

    // ctx: { books, hasNonManual, kindleCategoriesOf(book), notes, readState(book, note),
    //        shelvedAsins (Set), onManualShelf (手で作った本棚を開いている), months (選べる月・新しい順) }
    // kind: 'seg' (押して選ぶ・複数) / 'range' (始めと終わりの年月・候補つき)。options(ctx) は [{ value, label }]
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
            label: '読了・未読',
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
            label: 'ひとこと・読書ノート',
            kind: 'seg',
            options: () => [{ value: 'short', label: 'ひとことあり' }, { value: 'long', label: '読書ノートあり' }, { value: 'none', label: 'なし' }],
            defaultShown: () => true,
            available: () => true,
            match: (book, sel, ctx) => {
                const kinds = memoKinds(ctx.notes ? ctx.notes[book.asin] : null);
                for (const k of sel) if (kinds.has(k)) return true;
                return false;
            },
        },
        {
            id: 'source',
            label: '登録方法',
            kind: 'seg',
            options: () => [{ value: 'kindle', label: 'Kindleから' }, { value: 'manual', label: '手動で追加' }],
            defaultShown: (ctx) => !!ctx.hasNonManual,
            available: () => true,
            match: (book, sel) => sel.has(sourceKind(book)),
        },
        {
            id: 'shelf',
            label: '本棚への所属',
            kind: 'seg',
            options: () => [{ value: 'none', label: '本棚に入れていない' }],
            defaultShown: () => true,
            // 手で作った本棚を開いている間は出さない (必ず0冊になる)
            available: (ctx) => !ctx.onManualShelf,
            match: (book, sel, ctx) => sel.has('none') && !ctx.shelvedAsins.has(book.asin),
        },
        {
            // 購入日の期間 (カレンダーで始めと終わりの日・片方だけでも効く)。選びは Set に 'from:YYYY-MM-DD'・'to:YYYY-MM-DD' を入れる
            id: 'acquired',
            label: '購入日',
            kind: 'range',
            presets: RANGE_PRESETS,
            options: () => [],
            defaultShown: () => true,
            available: () => true,
            match: (book, sel) => inRange(book, sel),
        },
    ];

    const CORE_IDS = new Set(ITEMS.map(it => it.id));

    // ===== プラグインが足す項目 (加算スロット・ADR-041/042) =====
    // plugin-api.js の registerFilterItem から来る。コアは特定のプラグインを名指ししない＝
    // 標準機能を切ると unloadPlugin がここから外し、ポップオーバーにも設定の行にも出なくなる。
    // def: { id, label, options: [{ value, label }], match(book, selected:Set) => bool,
    //        defaultShown?({ hasNonManual }) => bool, disabledReason?() => string, onOpen?() }
    // 並びはコアの項目の後ろ (登録順)。listeners は表が変わった時に呼ぶ (bookshelf.js が節と設定の行を描き直す)
    const listeners = new Set();
    const notify = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.error('[FilterItems] listener error:', e); } } };
    const safe = (fn, fallback) => (...a) => { try { return fn(...a); } catch (e) { console.error('[FilterItems] plugin item error:', e); return fallback; } };
    /** プラグインの項目を表に足す。id がコアや他の項目と被る・形が足りない時は null */
    function register(def, pluginId) {
        if (!def || typeof def.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(def.id)) return null;
        if (CORE_IDS.has(def.id) || ITEMS.some(it => it.id === def.id)) return null;
        if (typeof def.label !== 'string' || !def.label || typeof def.match !== 'function') return null;
        const opts = (Array.isArray(def.options) ? def.options : [])
            .filter(o => o && typeof o.value === 'string' && typeof o.label === 'string')
            .map(o => ({ value: o.value, label: o.label }));
        if (opts.length === 0) return null;
        const reasonFn = typeof def.disabledReason === 'function' ? safe(def.disabledReason, '') : null;
        const item = {
            id: def.id,
            label: def.label,
            kind: 'seg',
            plugin: pluginId || true,
            options: () => opts,
            defaultShown: typeof def.defaultShown === 'function'
                ? safe((ctx) => def.defaultShown({ hasNonManual: !!(ctx && ctx.hasNonManual) }), true) : () => true,
            available: () => true,
            disabledReason: reasonFn ? () => String(reasonFn() || '') : null,
            onOpen: typeof def.onOpen === 'function' ? safe(def.onOpen, undefined) : null,
            // 選べない時 (理由が在る時) は効かせない＝本を消さない
            match: (book, sel) => (reasonFn && reasonFn()) ? true : safe((b, s) => !!def.match(b, s), true)(book, sel),
        };
        ITEMS.push(item);
        notify();
        return item;
    }
    /** プラグインの項目を表から外す (コアの項目は外さない) */
    function unregister(id) {
        if (CORE_IDS.has(id)) return false;
        const i = ITEMS.findIndex(it => it.id === id);
        if (i < 0) return false;
        ITEMS.splice(i, 1);
        notify();
        return true;
    }
    function onChange(fn) { if (typeof fn === 'function') listeners.add(fn); return () => listeners.delete(fn); }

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

    const FilterItems = { ITEMS, byId, hasNonManual, isShown, activeIds, matches, anySelected, usingAny, register, unregister, onChange, memoKinds, sourceKind, shelvedAsins,
        monthOf, monthsOf, shiftMonth, dayOf, dayKey, rangeOf, inRange, presetRange, presetOf, dayLabel, rangeLabel, RANGE_PRESETS };
    if (typeof window !== 'undefined') window.FilterItems = FilterItems;
    if (typeof globalThis !== 'undefined') globalThis.FilterItems = FilterItems;
})();
