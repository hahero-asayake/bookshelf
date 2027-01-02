// キーボードで届く・動ける要素の共通の口。面ごとに keydown を書き足さず、ここを通す。
// 決まりの正本は docs/ui-standards/KB.md の KB-02〜KB-06。
//   KeyNav.pressable(el, opts) … クリックで動く div/span を、Tab で止まり Enter/Space で押せる要素にする
//   KeyNav.rove(container, opts) … 一覧の中を矢印で動く (Tab では一覧に1回だけ止まる＝今の1個だけ tabindex=0)
// キーの割り当ては W3C APG の型 (Button・Grid/Listbox の roving tabindex) に合わせる。キーを足す・変える時は先に js/ui/shortcuts.js の表に行を足す。
(function () {
    'use strict';

    const isSpace = (e) => e.key === ' ' || e.key === 'Spacebar';
    const visible = (el) => !!(el && el.isConnected && el.getClientRects().length > 0);

    /**
     * 押せる要素にする。tabindex=0・role=button を付け、Enter と Space で click と同じ動きをする。
     * opts.label … 読み上げの名前 (aria-label)。opts.onActivate … click の代わりに呼ぶ関数
     * 中のボタン等 (子) にフォーカスがある時のキーは横取りしない
     */
    function pressable(el, opts) {
        if (!el) return el;
        const o = opts || {};
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
        if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
        if (o.label) el.setAttribute('aria-label', o.label);
        if (el._kbPressable) return el;
        el._kbPressable = true;
        el.addEventListener('keydown', (e) => {
            if (e.target !== el || window.Surface.isComposing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key !== 'Enter' && !isSpace(e)) return;
            e.preventDefault();
            if (typeof o.onActivate === 'function') o.onActivate(e);
            else el.click();
        });
        return el;
    }

    /**
     * 中身を文字列で描き直す入れ物の中の「押せる要素」(セレクタで指す) に、Enter/Space を1か所で付ける。
     * 要素の側は HTML に tabindex="0" role="button" を書く (描き直しのたびに付け直さない)。
     * opts.onActivate(el, e) … click の代わりに呼ぶ関数 (無ければ el.click())
     */
    function pressableWithin(root, selector, opts) {
        if (!root) return;
        const o = opts || {};
        root._kbPressWithin = root._kbPressWithin || {};
        if (root._kbPressWithin[selector]) return;
        root._kbPressWithin[selector] = true;
        root.addEventListener('keydown', (e) => {
            if (e.defaultPrevented || window.Surface.isComposing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key !== 'Enter' && !isSpace(e)) return;
            const el = e.target.closest && e.target.closest(selector);
            if (!el || el !== e.target || !root.contains(el)) return;
            e.preventDefault();
            if (typeof o.onActivate === 'function') o.onActivate(el, e); else el.click();
        });
    }

    /**
     * 数を矢印で変える要素 (星の評価)。APG の slider の型: ←↓ で1つ減らす・→↑ で1つ増やす・Home で最小・End で最大。
     * opts: min, max, get() … 今の値, set(n) … 値を変える, label … 読み上げの名前, text(n) … 値の読み上げ
     */
    function slider(el, opts) {
        if (!el) return el;
        const o = opts || {};
        const min = o.min ?? 0, max = o.max ?? 5;
        const paint = () => {
            const v = o.get();
            el.setAttribute('aria-valuenow', String(v));
            if (o.text) el.setAttribute('aria-valuetext', o.text(v));
        };
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'slider');
        el.setAttribute('aria-valuemin', String(min));
        el.setAttribute('aria-valuemax', String(max));
        if (o.label) el.setAttribute('aria-label', o.label);
        el._kbPaint = paint; // ほかの道で数が変わった時 (押した・［元に戻す］) に、読み上げの値を合わせる
        paint();
        if (el._kbSlider) return el;
        el._kbSlider = true;
        el.addEventListener('keydown', (e) => {
            if (e.target !== el || window.Surface.isComposing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
            const v = o.get();
            let n = null;
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') n = v + 1;
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') n = v - 1;
            else if (e.key === 'Home') n = min;
            else if (e.key === 'End') n = max;
            if (n === null) return;
            e.preventDefault();
            n = Math.max(min, Math.min(max, n));
            if (n !== v) o.set(n);
            paint();
        });
        return el;
    }

    // 横に並んでいる数 (最初の項目と上端が同じ物の数)。リスト表示は 1
    function columnsOf(items) {
        if (items.length < 2) return 1;
        const top = items[0].getBoundingClientRect().top;
        let n = 0;
        for (const it of items) {
            if (Math.abs(it.getBoundingClientRect().top - top) > 2) break;
            n++;
        }
        return Math.max(1, n);
    }

    // 1つ下 (down=false なら上) の行の、左端が一番近い項目。その向きに行が無ければ null
    function inNextRow(items, from, down) {
        const at = from.getBoundingClientRect();
        let best = null, bestTop = 0, bestDx = 0;
        for (const el of items) {
            const r = el.getBoundingClientRect();
            const dy = down ? r.top - at.top : at.top - r.top;
            if (dy <= 2) continue;
            const dx = Math.abs(r.left - at.left);
            if (!best || dy < bestTop - 2 || (dy <= bestTop + 2 && dx < bestDx)) { best = el; bestTop = dy; bestDx = dx; }
        }
        return best;
    }

    /**
     * 一覧の中を矢印で動く口。入れ物に keydown を1つだけ付ける。
     * opts:
     *   item       … 項目のセレクタ (必須)
     *   key        … 項目の識別子を返す関数 (描き直しの後に同じ項目へ戻すため・既定は data-key)
     *   find       … 識別子から項目を探す関数 (既定は item と key で総当たり)
     *   onActivate … Enter で呼ぶ (既定は項目の click)
     *   onSpace    … Space で呼ぶ (既定は onActivate と同じ)
     *   beforeMove … 移る前に呼ぶ (段階描画の残りを置く等)。引数は 'next' | 'end' 等
     *   label      … 項目の読み上げの名前を返す関数 (aria-label)
     *   host, extra … 項目とボタンが並んで入っている入れ物 (カード) と、その中のボタンのセレクタ。ボタンは今の項目の物だけ Tab で止まる
     *   rows       … true なら ↑↓ を画面の上の行で動かす (見出しで段が分かれ、行ごとの数が違う一覧)。1つ上・下の行の、左端が一番近い項目へ
     *   startKey   … 初めに Tab で止まる項目の識別子 (入れ物ごと描き直す画面が、前に居た項目へ戻すため。無ければ先頭)
     *   tree       … 木 (APG の Tree View) として動かす: { expanded(el), toggle(el), level(el), prefer(list), extra }
     *                ↑↓ は1行ずつ・→ は開く (開いていれば最初の子へ)・← は閉じる (閉じていれば親へ)。
     *                expanded は true / false / null (子が無い)。prefer は、中に居ない間に Tab で止まる行を返す。
     *                extra は行の中のボタンのセレクタで、今の行の物だけ Tab で止まる
     * 描き直しは MutationObserver で拾う: 今の項目が消えたら同じ識別子の項目へ印を移し、
     * フォーカスが一覧の中にあった時はそこへ入れ直す。項目が0になった時は入れ物へ (BODY に落とさない)
     */
    function rove(container, opts) {
        if (!container || container._kbRove) return container && container._kbRove;
        const o = opts || {};
        const keyOf = o.key || ((el) => el.dataset.key);
        const items = () => [...container.querySelectorAll(o.item)];
        const findByKey = o.find || ((k) => items().find((el) => keyOf(el) === k) || null);
        const tree = o.tree || null;
        const state = { current: null, focused: false, key: o.startKey ?? null };
        // 木: 行の中のボタンは、今の行の物だけ Tab で止まる
        const markExtra = () => {
            const sel = tree ? tree.extra : o.extra;
            if (!sel) return;
            const host = state.current && o.host ? state.current.closest(o.host) : state.current;
            container.querySelectorAll(sel).forEach((b) => b.setAttribute('tabindex', host && host.contains(b) ? '0' : '-1'));
        };

        const mark = (el) => {
            if (!el) return;
            if (state.current && state.current !== el && state.current.isConnected) state.current.setAttribute('tabindex', '-1');
            el.setAttribute('tabindex', '0');
            state.current = el;
            state.key = keyOf(el);
            markExtra();
        };
        const prep = (el) => {
            if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
            if (o.label && !el.hasAttribute('aria-label')) { const l = o.label(el); if (l) el.setAttribute('aria-label', l); }
        };
        // 印 (tabindex=0) を1個だけに保つ。今の項目が消えていれば同じ識別子へ、無ければ先頭へ
        const sync = () => {
            const list = items();
            list.forEach(prep);
            let cur = state.current && state.current.isConnected && container.contains(state.current) ? state.current : null;
            if (!cur && state.key != null) cur = findByKey(state.key);
            if (tree && tree.prefer && !state.focused) cur = tree.prefer(list) || cur;
            if (!cur) cur = list[0] || null;
            list.forEach((el) => { if (el !== cur && el.getAttribute('tabindex') === '0') el.setAttribute('tabindex', '-1'); });
            if (cur) mark(cur); else state.current = null;
            if (state.focused) {
                const ae = document.activeElement;
                if (!ae || ae === document.body || !ae.isConnected) {
                    const t = cur || container;
                    if (t === container && !container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
                    try { t.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
                }
            }
        };
        let queued = false;
        const mo = new MutationObserver(() => {
            if (queued) return;
            queued = true;
            queueMicrotask(() => { queued = false; sync(); });
        });
        mo.observe(container, { childList: true, subtree: true });

        container.addEventListener('focusin', (e) => {
            state.focused = true;
            const host = o.host && e.target.closest ? e.target.closest(o.host) : null;
            const it = (e.target.closest && e.target.closest(o.item)) || (host && host.querySelector(o.item));
            if (it && container.contains(it)) mark(it);
        });
        container.addEventListener('focusout', (e) => {
            // 項目が描き直しで消えた時は relatedTarget が null のまま＝印を残して入れ直す。外へ移った時だけ外す
            if (e.relatedTarget && !container.contains(e.relatedTarget)) state.focused = false;
            // 木は、行き先が無いまま外れた時 (何も無い所を押した) も外れた事にする。描き直しで消えた時は、元の要素がもう無い
            else if (tree && !e.relatedTarget) queueMicrotask(() => { if (e.target.isConnected && !container.contains(document.activeElement)) state.focused = false; });
        });

        const go = (el) => {
            if (!el) return;
            mark(el);
            try { el.focus({ preventScroll: false }); } catch (e) { /* ignore */ }
            if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
        };

        container.addEventListener('keydown', (e) => {
            if (e.defaultPrevented || window.Surface.isComposing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
            const it = e.target.closest && e.target.closest(o.item);
            if (!it || it !== e.target || !container.contains(it)) return; // 項目の中のボタン (星等) のキーは横取りしない
            const k = e.key;
            if (k === 'Enter' || isSpace(e)) {
                e.preventDefault();
                const fn = isSpace(e) && o.onSpace ? o.onSpace : o.onActivate;
                if (typeof fn === 'function') fn(it, e); else it.click();
                return;
            }
            const moves = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
            if (!moves.includes(k)) return;
            e.preventDefault();
            if ((k === 'End' || k === 'ArrowDown' || k === 'ArrowRight') && typeof o.beforeMove === 'function') o.beforeMove(k);
            const list = items().filter(visible);
            const i = list.indexOf(it);
            if (i === -1 || !list.length) return;
            if (tree && (k === 'ArrowRight' || k === 'ArrowLeft')) {
                const open = tree.expanded(it), lv = tree.level(it);
                if (k === 'ArrowRight' ? open === false : open === true) tree.toggle(it);
                else if (k === 'ArrowRight') { if (open === true && list[i + 1]) go(list[i + 1]); }
                else for (let p = i - 1; p >= 0; p--) if (tree.level(list[p]) < lv) { go(list[p]); break; }
                return;
            }
            if (o.rows && (k === 'ArrowDown' || k === 'ArrowUp')) { go(inNextRow(list, it, k === 'ArrowDown')); return; }
            const cols = (k === 'ArrowDown' || k === 'ArrowUp') ? columnsOf(list) : 1;
            let j = i;
            if (k === 'ArrowRight') j = i + 1;
            else if (k === 'ArrowLeft') j = i - 1;
            else if (k === 'ArrowDown') j = i + cols;
            else if (k === 'ArrowUp') j = i - cols;
            else if (k === 'Home') j = 0;
            else if (k === 'End') j = list.length - 1;
            j = Math.max(0, Math.min(list.length - 1, j));
            if (j !== i) go(list[j]);
        });

        const api = {
            sync,
            /** 項目の識別子 (一覧の中に無い要素は null) */
            keyOf: (el) => { const it = el && el.closest && el.closest(o.item); return it && container.contains(it) ? keyOf(it) : null; },
            /** 今の項目 (印のある物)。無ければ先頭 */
            current: () => { sync(); return state.current; },
            /** 先頭から動いている時だけ、今の項目の識別子 (先頭のままなら null)。startKey に渡す */
            movedKey: () => (state.current && state.current !== items()[0] ? state.key : null),
            /** 識別子の項目に印を付けてフォーカスする (詳細を閉じた後に元の本へ戻す等) */
            focusKey: (k) => { const el = findByKey(k); if (el) { go(el); return true; } return false; },
        };
        container._kbRove = api;
        sync();
        return api;
    }

    window.KeyNav = { pressable, pressableWithin, rove, slider };
})();
