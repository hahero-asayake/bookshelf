// 本棚の「効いている条件の帯」(イシュー#1127・設計書24 K-3・ADR-270)。
// bookshelf-list.js と同じ理由で VirtualBookshelf 定義後・インスタンス化より前に、prototype へ取り付ける。
//
// 受け持つのは3つ:
//   1. いま効いている条件の一覧 (_activeConditions)。帯・検索と絞り込みのボタンの印・面と0件の画面の［すべて解除］は、全部これを読む
//   2. 帯を描き、幅に収める (入らなければ1つ目の札と「ほかN件」)
//   3. 帯の出し入れで本を動かさない・全部外したら効かせる前の位置へ戻す
//
// 3 は送った量を自分で足し引きする。ブラウザの自動の位置合わせ (overflow-anchor) は、Safari では 27 から有り 26 までは無いので当てにしない。
// 「効かせる前の位置」は送った量の数でなく、見えていた本で覚える。画面の外の本の高さは見積もり
// (content-visibility:auto) で、描かれた時に本当の高さへ替わるため、数で戻すとずれる。

const _SHELF_FIT_MAX_FRAMES = 40; // 合わせ直しの上限 (コマ)
const _SHELF_FIT_STILL = 6;       // この数だけ続けて動かなければ終わり
const _SHELF_FIT_WATCH_MS = 1500; // 本が出てくる動き (0.6秒) を待つ上限。終わりが分からない時も、ここで見張りを外す
const _SHELF_FIT_EPS = 0.4;       // px。これ以下のずれは合っていると見る
const _SHELF_FIT_STOP_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown']; // 人が動かした印

class _ShelfFilterBandMethods {
    /** 検索が効いているか (空白だけは打っていないのと同じ) */
    _searchActive() {
        return !window.SearchText.query(this.searchQuery).empty;
    }

    /**
     * いま効いている条件。並びは 検索 → 評価 → 項目の表の順 → 名前つきのプラグインの条件。
     * [{ id, text, clear() }]。clear は状態だけを変える (描き直しは呼ぶ側の applyFilters)
     */
    _activeConditions(ctx) {
        const list = [];
        if (this._searchActive()) {
            list.push({ id: 'search', text: `検索「${this.searchQuery.trim()}」`, clear: () => this._clearSearchState() });
        }
        if (this.ratingFilter && this.ratingFilter.size > 0) {
            const vals = [...this.ratingFilter].sort((a, b) => a - b).map((v) => (v ? String(v) : '未評価'));
            list.push({ id: 'rating', text: `評価 ${vals.join('・')}`, clear: () => { this.ratingFilter.clear(); this._updateRatingFilterUI(); } });
        }
        const FI = window.FilterItems;
        const c = ctx || this._filterCtx();
        const sels = this._filterSelections();
        for (const id of this._activeFilterItems(c)) {
            const set = sels[id];
            if (!set || set.size === 0) continue;
            const it = FI.byId(id);
            let value;
            if (it.kind === 'range') {
                const preset = (it.presets || []).find((p) => p.value === FI.presetOf(set, c.now, this._rangePreset[id]));
                value = preset ? preset.label : FI.rangeLabel(set);
            } else {
                // Kindle区分の選択肢は index.html に直書き。字を2か所に持たず、面のボタンから読む
                const options = it.static
                    ? [...document.querySelectorAll('#kindle-seg .rseg')].map((b) => ({ value: b.dataset.kindle, label: b.textContent.trim() }))
                    : it.options(c);
                value = options.filter((o) => set.has(o.value)).map((o) => o.label).join('・');
            }
            list.push({ id: `item:${id}`, text: `${it.label} ${value}`, clear: () => { set.clear(); this._updateKindleFilterUI(); this._updateItemFilterUI(); } });
        }
        list.push(...(this.pluginAPI?.namedActiveFilters?.(this._shelfOpenedBy) || []));
        return list;
    }

    _clearSearchState() {
        this.searchQuery = '';
        const input = document.getElementById('search-input');
        if (input) input.value = '';
    }

    /** 検索・評価・項目・名前つきのプラグインの条件を全部外す (状態と欄だけ)。効いていない項目の選びも残さない (イシュー#982) */
    _clearConditionState() {
        this._clearSearchState();
        if (this.ratingFilter) this.ratingFilter.clear();
        Object.values(this._filterSelections()).forEach((s) => { if (s) s.clear(); });
        (this.pluginAPI?.namedActiveFilters?.(this._shelfOpenedBy) || []).forEach((c) => c.clear());
        this._updateRatingFilterUI();
        this._updateKindleFilterUI();
        this._updateItemFilterUI();
    }

    /**
     * ［すべて解除］。帯・絞り込みの面・0件の画面の3つとも、ここを通る。
     * シリーズまとめのようなプラグインの表示の切り替えは残す。
     * emptyScreen: 0件の画面から押した時。外してもプラグインの絞りのせいで0件のままなら、それも外す (行き止まりにしない)
     */
    _clearAllConditions({ emptyScreen = false } = {}) {
        const back = this._shelfBack;
        this._clearConditionState();
        this.applyFilters();
        const api = this.pluginAPI;
        if (emptyScreen && this.filteredBooks.length === 0 && this._countBeforePluginFilters > 0 && api?.isAnyFilterActive?.()) {
            api.resetActiveFilters();
            this.applyFilters();
            if (back) this._restoreShelfPos(back);
        }
    }

    // ===== 帯 =====

    _setupShelfCondBand() {
        const band = document.getElementById('shelf-cond');
        if (!band) return;
        band.addEventListener('click', (e) => {
            const x = e.target.closest('.sc-x');
            if (x) { this._clearOneCondition(x.dataset.cond); return; }
            if (e.target.closest('.sc-more')) { document.getElementById('toggle-filter')?.click(); return; }
            if (e.target.closest('.sc-all')) {
                const only = this._onlySearchActive();
                this._clearAllConditions();
                this._focusAfterCond(0, only);
            }
        });
        // 幅が変わったら収め直す。高さは変わらないので、幅が同じ時は何もしない
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(() => { if (!band.hidden && band.clientWidth !== this._shelfCondWidth) this._fitShelfCond(band); }).observe(band);
        }
    }

    _onlySearchActive() {
        const list = this._activeConditions();
        return list.length === 1 && list[0].id === 'search';
    }

    _clearOneCondition(id) {
        const list = this._activeConditions();
        const i = list.findIndex((c) => c.id === id);
        if (i < 0) return;
        list[i].clear();
        this.applyFilters();
        this._focusAfterCond(i, id === 'search');
    }

    // 押したボタンは描き直しで消える。フォーカスは次の札の × → ［すべて解除］ → 帯が消えたら元のボタン (ui-standards KB-03)
    _focusAfterCond(index, wasSearch) {
        const band = document.getElementById('shelf-cond');
        const xs = band.hidden ? [] : [...band.querySelectorAll('.sc-x')];
        const to = band.hidden
            ? document.getElementById(wasSearch ? 'toggle-search' : 'toggle-filter')
            : (xs[Math.min(index, xs.length - 1)] || band.querySelector('.sc-all'));
        to?.focus({ preventScroll: true });
    }

    _renderShelfCond(list) {
        const band = document.getElementById('shelf-cond');
        band.hidden = list.length === 0;
        document.getElementById('toggle-search')?.classList.toggle('has-active-filter', list.some((c) => c.id === 'search'));
        this._updateFilterCounts(); // 面の［すべて解除］は、検索だけが効いている時も出す
        this._shelfConds = list;
        const count = document.getElementById('shelf-cond-count');
        if (band.hidden) { count.textContent = ''; document.getElementById('shelf-cond-tags').textContent = ''; return; }
        const text = `${this.filteredBooks.length}冊／${this._currentShelfAsins().length}冊`;
        if (count.textContent !== text) count.textContent = text; // 同じ字を書き直すと、読み上げがくり返す
        this._fitShelfCond(band);
    }

    // 全部入れば全部。入らなければ1つ目と「ほかN件」。それでも入らなければ1つ目の字だけを「…」で切る (× と「ほかN件」は残す)
    _fitShelfCond(band) {
        const list = this._shelfConds || [];
        const box = document.getElementById('shelf-cond-tags');
        const over = () => box.scrollWidth > box.clientWidth;
        this._shelfCondWidth = band.clientWidth;
        const focused = box.contains(document.activeElement) ? document.activeElement.dataset.cond : null;
        const draw = (n) => box.replaceChildren(...list.slice(0, n).map((c) => this._shelfCondTag(c)),
            ...(n < list.length ? [this._shelfCondMore(list.length - n)] : []));
        box.classList.remove('is-tight');
        draw(list.length);
        if (over() && list.length > 1) draw(1);
        if (over()) box.classList.add('is-tight');
        if (focused) box.querySelector(`.sc-x[data-cond="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    }

    _shelfCondTag(cond) {
        const tag = document.createElement('span');
        tag.className = 'sc-tag';
        const label = document.createElement('span');
        label.className = 'sc-label';
        label.textContent = cond.text;
        label.title = cond.text;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'sc-x';
        x.dataset.cond = cond.id;
        x.title = `${cond.text}を解除`;
        x.setAttribute('aria-label', x.title);
        x.innerHTML = window.renderIcon('x', { size: 14 });
        tag.append(label, x);
        return tag;
    }

    _shelfCondMore(n) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sc-more';
        b.textContent = `ほか${n}件`;
        return b;
    }

    // ===== 位置 (設計書24 K-3「位置を動かさない」・目63) =====

    /** applyFilters が一覧を描き直す前に呼ぶ。帯が出るか消えるかを決め、出るなら今の位置を覚える */
    _beginShelfHold(ctx) {
        const scroller = document.getElementById('view-bookshelf');
        const band = document.getElementById('shelf-cond');
        if (!scroller || !band) return null;
        const pending = this._stopShelfFit ? this._shelfFitTo : null; // 戻している途中でまた効かせた時は、戻し先を引き継ぐ
        this._stopShelfFit?.();
        const conds = this._activeConditions(ctx);
        const was = !band.hidden;
        const on = conds.length > 0;
        // 別の本棚へ移った時は、前の本棚で覚えた位置を使わない
        const sameShelf = this._shelfBackOf === this.currentBookshelf;
        this._shelfBackOf = this.currentBookshelf;
        if (!sameShelf) this._shelfBack = null;
        const top = scroller.scrollTop;
        const hold = { scroller, band, conds, was, on, sameShelf, top };
        if (on === was || !sameShelf) return hold;
        if (on) this._shelfBack = pending || this._shelfPosNow(scroller);
        scroller.style.overflowAnchor = 'none'; // ブラウザの位置合わせと二重に動かさない
        return hold;
    }

    /** 描き直した後に呼ぶ。帯を描き、位置を合わせる */
    _endShelfHold(hold) {
        if (!hold) return;
        const { scroller, band, conds, was, on, sameShelf, top } = hold;
        this._renderShelfCond(conds);
        if (on === was || !sameShelf) return;
        if (on) {
            // 一番上に居る時は下がってよい (帯に押された本が頭に隠れない)
            if (top > 0) scroller.scrollTop = top + band.offsetHeight;
            requestAnimationFrame(() => { if (!this._stopShelfFit) scroller.style.overflowAnchor = ''; });
            return;
        }
        const back = this._shelfBack;
        this._shelfBack = null;
        this._restoreShelfPos(back || { top: 0 });
    }

    /** 頭のすぐ下に見えている本と、その高さ。一番上なら { top: 0 } */
    _shelfPosNow(scroller) {
        const top = scroller.scrollTop;
        if (top <= 0) return { top: 0 };
        const base = scroller.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom;
        const el = [...document.getElementById('bookshelf').children].find((e) => e.dataset.dedupKey && e.getBoundingClientRect().bottom > base + 1);
        return el ? { top, key: el.dataset.dedupKey, y: el.offsetTop - top } : { top };
    }

    _shelfItemByKey(key) {
        return [...document.getElementById('bookshelf').children].find((e) => e.dataset.dedupKey === key) || null;
    }

    /**
     * 覚えた位置へ戻す。覚えた本が無くなっていたら (除外した後など) 送った量の数で戻す。
     * 画面に入った本は次の描画で見積もりの高さが本当の高さに替わるので、動かなくなるまで毎コマ合わせ直す。
     * 人が送る・押す・打つをしたら、その場でやめる。
     * 本が出てくる動き (下から30px) の途中で自動の位置合わせを戻すと、WebKit は動きの分を並びのずれと読み違え、
     * 人が送った先から動かす (イシュー#1130)。送る・打つは動きもそこで終え、触る・押すは送り始めた時に終え、何も無ければ動きが終わるまで待ってから戻す。
     * 高さは offsetTop で測る (getBoundingClientRect は、本が出てくる動きの途中の値を拾う)
     */
    _restoreShelfPos(back) {
        const scroller = document.getElementById('view-bookshelf');
        this._stopShelfFit?.();
        let el = back.key ? this._shelfItemByKey(back.key) : null;
        if (back.key && !el && this._listTail) { // まだ置いていない残りの中に居る
            this._flushListTail();
            el = this._shelfItemByKey(back.key);
        }
        scroller.style.overflowAnchor = 'none';
        scroller.scrollTop = back.top;
        const list = document.getElementById('bookshelf');
        // 新しく置いた本は同じコマで動き始めるので、最後の1冊だけを見る
        let last = list.lastElementChild;
        while (last?.classList.contains('bk-settled')) last = last.previousElementSibling;
        const appearing = last?.getAnimations() || [];
        let raf = 0;
        const stop = (e) => {
            if (e) for (const c of list.children) c.classList.add('bk-settled'); // 人が動かした時 (イベントで呼ばれた時) だけ
            cancelAnimationFrame(raf);
            _SHELF_FIT_STOP_EVENTS.forEach((v) => window.removeEventListener(v, touched, true));
            scroller.removeEventListener('scroll', scrolled);
            scroller.style.overflowAnchor = '';
            this._stopShelfFit = null;
        };
        // 押した・触っただけなら、合わせ直しだけをやめる (動きをその場で終えると本が最大30px 上がり、押した本の下から外れる)。送り始めたら動きも終える
        let heldAt = null;
        const touched = (e) => {
            if (e.type === 'wheel' || e.type === 'keydown') { stop(e); return; }
            heldAt ??= scroller.scrollTop;
        };
        const scrolled = (e) => { if (heldAt !== null && scroller.scrollTop !== heldAt) stop(e); };
        scroller.addEventListener('scroll', scrolled, { passive: true });
        this._stopShelfFit = stop;
        this._shelfFitTo = back;
        _SHELF_FIT_STOP_EVENTS.forEach((v) => window.addEventListener(v, touched, { capture: true, passive: true }));
        const fit = () => {
            if (!el?.isConnected || heldAt !== null) return 0;
            const d = el.offsetTop - scroller.scrollTop - back.y;
            if (Math.abs(d) > _SHELF_FIT_EPS) scroller.scrollTop += d;
            return d;
        };
        fit();
        let frames = 0, still = 0, since = 0;
        const again = (now) => {
            since ||= now;
            still = Math.abs(fit()) > _SHELF_FIT_EPS ? 0 : still + 1;
            const moving = now - since < _SHELF_FIT_WATCH_MS && appearing.some((a) => a.playState === 'running');
            if (moving) { raf = requestAnimationFrame(again); return; }
            if (!el?.isConnected || still >= _SHELF_FIT_STILL || ++frames >= _SHELF_FIT_MAX_FRAMES) { stop(); return; }
            raf = requestAnimationFrame(again);
        };
        raf = requestAnimationFrame(again);
    }
}

const _shelfFilterBandDescriptors = Object.getOwnPropertyDescriptors(_ShelfFilterBandMethods.prototype);
delete _shelfFilterBandDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _shelfFilterBandDescriptors);
