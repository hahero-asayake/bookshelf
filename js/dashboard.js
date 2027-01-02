'use strict';

/**
 * BookshelfDashboard — ホーム = ダッシュボード (12 列グリッド + ウィジェット)
 *
 * 設計:
 *   - 12 列 grid (col-span: 3 / 4 / 6 / 8 / 12)
 *   - ウィジェット registry に id → { label, defaultSpan, allowedSpans, render(host, app, config) }
 *   - ユーザ配置は userData._storage.main.home.widgets = [{ id, span, config? }, ...]
 *   - 編集モード: ⋮⋮ ドラッグ並び替え / × 外す / ＋ 追加ピッカー
 *
 * ウィジェット:
 *   heading, counter-total, counter-shelves, counter-this-month, counter-unrated,
 *   recent-books, today-pick, bookshelf-highlights, reading-stats
 *   (ピン留めメモ pinned-memo は標準機能 widget-pack が足す・イシュー#932。切っている間も配置の行は
 *    saveLayout の _keepHiddenRows が残す＝MIGRATE_WIDGETS には入れない)
 *   既定の並び = defaultLayout() = DEFAULT_LAYOUT に、registerWidget の defaultLayout で申告した
 *   プラグインの部品を after の直後へ差した物 (イシュー#978・本体は id を名指ししない)。並びを一度も
 *   保存していない人 (home.widgets の欄が無い) と「最初の並びに戻す」だけが使う＝既に並びを持つ人には足さない。
 *   空の並び [] は全部外した人の形＝既定の並びに戻さず、空の形 (_emptyHomeEl) を出す (イシュー#1188)。
 *   (reading-stats は旧プラグインを既定機能化。heatmap/monthly-additions/rating-dist は
 *    reading-stats に集約して廃止 — MIGRATE_WIDGETS で旧レイアウトを移行)
 */

class BookshelfDashboard {
    constructor(app) {
        this.app = app;
        this.editMode = false;
        this._dragState = null;
        this._registry = this._buildRegistry();
        // ブレークポイントを跨いだら (PC↔スマホ) 大きさセレクトの中身が変わるので再描画。
        // m-half/m-full クラスは常時付くのでレイアウト自体は再描画なしでも正しい。
        // 境目の判定はjs/ui/viewport.jsに一本化(イシュー#505)。
        this._unsubViewport = window.viewport.onChange(() => {
            const host = document.getElementById('dashboard');
            if (host && host.offsetParent !== null) this.render();
        });
    }

    /** 現在スマホ幅か (大きさ設定を「半分/全幅」に切替える基準)。 */
    _isMobile() {
        return window.viewport.isNarrow();
    }

    /**
     * 履歴に段を積む面 (hist: true) を開く時の重なり管理役 (イシュー#911)。管理役と履歴 (NavState) を結ぶフックは
     * アプリの _overlays() が最初に呼ばれた時に結ばれる＝window.overlays を直に使うと、まだ結ばれていない時に段が積まれない
     */
    _histOverlays() {
        return (this.app && typeof this.app._overlays === 'function') ? this.app._overlays() : window.overlays;
    }

    /**
     * ウィジェット registry。各 entry は:
     *   label: 表示名 (追加ピッカー / カードヘッダで使用)
     *   defaultSpan: 初期幅 (3/4/6/8/12)
     *   allowedSizes: ユーザが選べる大きさ (SIZE_COLS のキー。プラグインは registerWidget が写す・#830)
     *   render(host, app, config): ウィジェット本体を host に描画
     */
    // イシュー#911: ウィジェットの設定の宣言を整える (js/ui/widget-settings.js)。部品が無い時は設定なし
    _fields(settings, where) {
        return window.WidgetSettings ? window.WidgetSettings.normalizeFields(settings, undefined, `widget "${where}"`) : [];
    }

    _buildRegistry() {
        // 大きさは T シャツサイズ (allowedSizes のキー)。PC では列数 (SIZE_COLS) に、
        // モバイルでは半分/全幅に自動マッピング (CSS 側)。defaultSpan は列数 (= サイズの実体)。
        return {
            'heading':             { label: '見出し',     icon: 'heading',          defaultSpan: 12, allowedSizes: ['xl'], heading: true, render: this._renderHeading,
                settingsFields: this._fields({ fields: [{ key: 'text', type: 'text', label: '見出しの文', maxLength: 40 }] }, 'heading') },
            'counter-total':       { label: '蔵書数',     icon: 'book-open',        defaultSpan: 3, allowedSizes: ['sm', 'md'], counter: true, render: this._renderCounterTotal },
            'counter-shelves':     { label: '本棚数',     icon: 'library',          defaultSpan: 3, allowedSizes: ['sm', 'md'], counter: true, render: this._renderCounterShelves },
            'counter-this-month':  { label: '今月追加',   icon: 'calendar',         defaultSpan: 3, allowedSizes: ['sm', 'md'], counter: true, render: this._renderCounterThisMonth },
            'counter-unrated':     { label: '未評価',     icon: 'star',             defaultSpan: 3, allowedSizes: ['sm', 'md'], counter: true, render: this._renderCounterUnrated },
            'recent-books':        { label: '最近追加した本', icon: 'clock',         defaultSpan: 9, allowedSizes: ['md', 'lg', 'xl'], render: this._renderRecentBooks },
            'today-pick':          { label: '今日の一冊', icon: 'sparkles',         defaultSpan: 6, allowedSizes: ['sm', 'md'], render: this._renderTodayPick },
            'bookshelf-highlights':{ label: '本棚ハイライト', icon: 'layout-dashboard', defaultSpan: 12, allowedSizes: ['md', 'lg', 'xl'], render: this._renderBookshelfHighlights,
                settingsFields: this._fields({ fields: [{ key: 'shelves', type: 'shelves', label: '出す本棚', help: '選ばない時は全部の本棚を出します。' }] }, 'bookshelf-highlights') },
            'reading-stats':       { label: '読書統計',   icon: 'bar-chart-3',      defaultSpan: 6, allowedSizes: ['md', 'lg', 'xl'], render: this._renderReadingStats }
        };
    }

    static DEFAULT_LAYOUT = [
        // recent-books と today-pick は PC は同じ行 (9+3)・スマホは縦に積む (全幅・イシュー#986→#990)。registry の defaultSpan (足す時の幅) は別
        { id: 'recent-books',         span: 9, spanMobile: 'full' },
        { id: 'today-pick',           span: 3, spanMobile: 'full' },
        { id: 'reading-stats',        span: 12 },
        { id: 'bookshelf-highlights', span: 12 }
    ];

    // 「最近追加した本」で一緒に入れた本とみなす、隣同士の入れた時刻の差の上限 (ms)。1回の取り込みの実測の最大は 51ms (3000冊・遅い CPU)。
    // 長くすると、続けて手動で足した本が1つにまとまり、後に足した本が先頭に来なくなる (イシュー#1188)
    static ADDED_TOGETHER_MS = 1000;

    static PICK_GUIDE = '移動先を押してください。';

    // 廃止したウィジェット → 置換先。既存レイアウトに残っていても読み込み時に読書統計へ寄せる。
    // (追加カレンダー heatmap / 月別の追加数 monthly-additions / 評価分布 rating-dist は廃止し
    //  「読書統計」reading-stats に集約。reading-stats は旧プラグインを既定機能化したもの)
    static MIGRATE_WIDGETS = {
        'heatmap': 'reading-stats',
        'monthly-additions': 'reading-stats',
        'rating-dist': 'reading-stats'
    };

    // ウィジェットの大きさ = T シャツサイズ。PC は列数(SIZE_COLS)、モバイルは半分/全幅(CSS)。
    // 小・中 → モバイル半分 / 大・全幅 → モバイル全幅 (css/bookshelf.css のリフロー参照)。
    static SIZE_COLS  = { sm: 3, md: 6, lg: 9, xl: 12 };
    static SIZE_LABEL = { sm: '小', md: '中', lg: '大', xl: '全幅' };

    // 保存値 (span=列数) から最も近いサイズキーを返す (旧 span 4/8 等の互換)。
    static spanToSizeKey(span) {
        const entries = Object.entries(BookshelfDashboard.SIZE_COLS);
        let best = 'md', bestDiff = Infinity;
        for (const [k, cols] of entries) {
            const d = Math.abs(cols - (span || 6));
            if (d < bestDiff) { bestDiff = d; best = k; }
        }
        return best;
    }

    // --- スマホ専用の大きさ (半分 / 全幅) ---
    // スマホは 2 列グリッドなので意味のある幅は「半分 / 全幅」の 2 択のみ。
    // PC の T シャツサイズとは独立に spanMobile ('half'|'full') を保存する。
    static MOBILE_SIZE_LABEL = { half: '半分', full: '全幅' };

    // PC span から既定のスマホ大きさを導出 (未設定時のフォールバック)。
    // 小・中 (列数 ≤6) → 半分 / 大・全幅 (≥8) → 全幅。
    static mobileSizeFromSpan(span) {
        return (Number(span) || 6) >= 8 ? 'full' : 'half';
    }

    // レイアウトエントリの実効スマホ大きさ。spanMobile 未設定なら span から導出。
    // 見出しは常に全幅 (区切りなので半分は不自然)。
    _mobileSizeOf(w, entry) {
        if (entry && entry.heading) return 'full';
        return (w.spanMobile === 'half' || w.spanMobile === 'full')
            ? w.spanMobile
            : BookshelfDashboard.mobileSizeFromSpan(w.span);
    }

    /**
     * 大きさセレクトの HTML。PC は T シャツ 4 段階 (値=列数)、スマホは半分/全幅 (値='half'|'full')。
     * 選べる段階が 1 つ以下 (見出し) は出さない。値の型で change ハンドラが分岐する。
     */
    _sizeSelectHtml(w, entry) {
        if (!entry.allowedSizes || entry.allowedSizes.length <= 1) return '';
        if (this._isMobile()) {
            const cur = this._mobileSizeOf(w, entry);
            const opts = ['half', 'full'].map(k =>
                `<option value="${k}"${k === cur ? ' selected' : ''}>${BookshelfDashboard.MOBILE_SIZE_LABEL[k]}</option>`).join('');
            return `<select class="widget-size-select" title="大きさ (スマホ)">${opts}</select>`;
        }
        const curKey = BookshelfDashboard.spanToSizeKey(w.span);
        const opts = entry.allowedSizes.map(k => {
            const cols = BookshelfDashboard.SIZE_COLS[k];
            const sel = (k === curKey) ? ' selected' : '';
            return `<option value="${cols}"${sel}>${BookshelfDashboard.SIZE_LABEL[k]}</option>`;
        }).join('');
        return `<select class="widget-size-select" title="大きさ">${opts}</select>`;
    }

    /**
     * userData._storage.main.home.widgets を返す (欄が無い時だけ既定の並び defaultLayout()・イシュー#978・#1188)。
     * 各エントリには配置インスタンスを一意に指す `uid` (= `id#index`) を付与する。
     * これで同一ウィジェットを複数配置しても、削除・幅変更・並び替えが正しいインスタンスに効く。
     * (uid は派生値で保存しない。ストアの並びが安定している限り getLayout 間で一致する)
     * 注: ストア/DEFAULT_LAYOUT のオブジェクトは破壊しないよう新しいオブジェクトに写す。
     */
    getLayout() {
        const home = this.app.userData?._storage?.main?.home;
        const src = (home && Array.isArray(home.widgets))
            ? home.widgets
            : this.defaultLayout();
        // 廃止ウィジェットの移行 + 未知 id 除去。移行先 (読書統計) は重複生成しないよう 1 つに寄せる。
        const out = [];
        let migratedStats = false;
        for (const w of src) {
            const repl = BookshelfDashboard.MIGRATE_WIDGETS[w.id];
            if (repl) {
                if (migratedStats || !this._registry[repl]) continue; // 廃止ウィジェットは出さない
                out.push({ id: repl, span: this._registry[repl].defaultSpan });
                migratedStats = true;
                continue;
            }
            if (!this._registry[w.id]) continue;                    // 未知 id は除外
            out.push({ id: w.id, span: w.span, spanMobile: w.spanMobile, config: w.config });
        }
        // uid (= id#index) を付与: 同一ウィジェット複数配置でも操作が正しいインスタンスに効く
        return out.map((w, i) => ({ ...w, uid: `${w.id}#${i}` }));
    }

    /**
     * 既定の並び (イシュー#978)。DEFAULT_LAYOUT の写しに、registry を登録順に見て defaultLayout の申告が
     * 在る部品を after の直後 (after が無い・その id が並びに無い時は末尾) へ差す。span は申告の span
     * (widgetDefaultLayoutFrom が allowedSizes の列数だけ通す・イシュー#986)、無ければ defaultSpan。
     * 同じ id は2回足さない。registry から消えた部品 (プラグインを切った) は申告ごと消える。
     */
    defaultLayout() {
        const out = BookshelfDashboard.DEFAULT_LAYOUT.map(w => ({ ...w }));
        for (const [id, entry] of Object.entries(this._registry || {})) {
            const dl = entry && entry.defaultLayout;
            if (!dl || out.some(w => w.id === id)) continue;
            const row = { id, span: dl.span || entry.defaultSpan };
            if (dl.spanMobile) row.spanMobile = dl.spanMobile;
            if (dl.config) row.config = JSON.parse(JSON.stringify(dl.config));
            const at = dl.after ? out.findIndex(w => w.id === dl.after) : -1;
            if (at < 0) out.push(row); else out.splice(at + 1, 0, row);
        }
        return out;
    }

    /**
     * レイアウトを保存して同期。
     */
    async saveLayout(widgets) {
        if (!this.app.userData) this.app.userData = {};
        if (!this.app.userData._storage) this.app.userData._storage = {};
        if (!this.app.userData._storage.main) this.app.userData._storage.main = {};
        if (!this.app.userData._storage.main.home) this.app.userData._storage.main.home = {};
        const home = this.app.userData._storage.main.home;
        const rows = widgets.map(w => ({
            id: w.id,
            span: w.span,
            ...(w.spanMobile ? { spanMobile: w.spanMobile } : {}),
            ...(w.config ? { config: w.config } : {})
        }));
        home.widgets = this._keepHiddenRows(Array.isArray(home.widgets) ? home.widgets : [], rows);
        await this.app.saveUserData();
    }

    /**
     * 並びを変える操作 (足す・動かす・大きさ・外す・最初の並びに戻す) は全部ここを通る (イシュー#1205)。保存して描き直し、［元に戻す］の
     * 付いた知らせを出す。戻せるのは最後の1回だけ。戻す時は、操作の前に保存してあった home.widgets をそのまま書き戻す
     * (欄が無かった人は欄ごと消す。切っているプラグインの行・設定も前のまま)。場所も大きさも変わらない時は、保存も知らせも無い。
     * opts: message=知らせの字 / undone=戻した後の読み上げ / focusUid=戻した後にフォーカスを入れる行 (無ければ見出し横の「…」)
     *       added=足した行の rows の中の位置 / always=変わっていなくても保存する
     */
    async _applyLayout(rows, { message, undone, focusUid = null, added = null, always = false }) {
        const bare = (list) => JSON.stringify(list.map(({ uid, ...w }) => w));
        if (!always && bare(rows) === bare(this.getLayout())) { this.render(); return false; }
        this._dropUndo();
        const stored = () => this.app.userData?._storage?.main?.home?.widgets;
        const copy = (v) => (Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : null);
        const before = copy(stored());
        const sameStore = this._sameStoreCheck();
        const saving = this.saveLayout(rows);
        const after = copy(stored());
        // 足した行の設定だけは比べない (ピン留めメモは、描いた後に自分のメモの鍵を config へ書く)
        let skip = -1;
        if (added !== null) {
            const id = rows[added].id, nth = rows.slice(0, added).filter(w => w.id === id).length;
            skip = after.map((w, i) => (w.id === id ? i : -1)).filter(i => i >= 0)[nth];
        }
        const sig = (list) => JSON.stringify((list || []).map((w, i) => (i === skip ? { ...w, config: null } : w)));
        const want = sig(after);
        const undo = { toast: null, valid: () => sameStore() && Array.isArray(stored()) && sig(stored()) === want };
        this._undo = undo;
        await saving;
        this.render();
        if (this._undo !== undo || !window.UndoToast) return true; // 保存を待つ間に次の操作が来た・並びが替わった
        undo.toast = window.UndoToast.show(message, {
            onUndo: async () => {
                if (!undo.valid()) return; // 保存先か並びが替わっていたら、何も書かない
                const btn = document.activeElement;
                const focused = !!btn?.closest?.('.toast-action');
                const byKey = focused && btn.matches(':focus-visible');
                this._undo = null;
                const main = this.app.userData._storage.main;
                if (before) main.home.widgets = before;
                else {
                    delete main.home.widgets;
                    if (!Object.keys(main.home).length) delete main.home; // 変える前の main.json と同じ形にする
                }
                await this.app.saveUserData();
                this.render();
                this._announce(undone);
                if (focused) {
                    const grip = focusUid && document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(focusUid)}"] .widget-grip`);
                    (grip || document.getElementById('dashboard-home-menu-btn'))?.focus({ preventScroll: !byKey });
                }
            },
        });
        return true;
    }

    // 前の［元に戻す］の知らせを消す
    _dropUndo() {
        this._undo?.toast?.remove();
        this._undo = null;
    }

    // 並びか保存先が、知らせを出した時から替わっていたら知らせを消す (押しても何も戻らないため)
    _checkUndo() {
        if (this._undo && !this._undo.valid()) this._dropUndo();
    }

    /**
     * イシュー#830: 今は描けない行 (registry に無く廃止 id でもない＝切っている/消したプラグインの部品) を、
     * 保存済みの並びで直前に在った描ける行の後ろ (無ければ先頭) へ戻す。プラグインを戻すと元の位置に出る。
     * 描ける行が1つも無い時 (全部外した) も残す (イシュー#1188)。
     */
    _keepHiddenRows(stored, rows) {
        if (!stored.length) return rows;
        const D = BookshelfDashboard;
        const hidden = (w) => w && w.id && !this._registry[w.id] && !D.MIGRATE_WIDGETS[w.id];
        if (!stored.some(hidden)) return rows;
        // 保存済みの並びで、隠れた行ごとに直前の描ける行たち (id と、その id の何個目か) を近い順に控える
        const seen = {};
        let anchors = [];
        const groups = []; // { anchors: [{id,nth}...近い順], rows: [...] }
        for (const w of stored) {
            if (hidden(w)) {
                const last = groups[groups.length - 1];
                if (last && last.anchors === anchors) last.rows.push(w);
                else groups.push({ anchors, rows: [w] });
            } else if (w && this._registry[w.id]) {
                seen[w.id] = (seen[w.id] || 0) + 1;
                anchors = [{ id: w.id, nth: seen[w.id] }, ...anchors];
            }
        }
        // 新しい並びで「id の nth 個目」の位置を引く
        const posOf = {};
        const cnt = {};
        rows.forEach((w, i) => { cnt[w.id] = (cnt[w.id] || 0) + 1; posOf[`${w.id}#${cnt[w.id]}`] = i; });
        const after = new Map(); // 新しい並びの位置 (-1 = 先頭) → 戻す行
        for (const g of groups) {
            let at = -1;
            for (const a of g.anchors) {
                const p = posOf[`${a.id}#${a.nth}`];
                if (p !== undefined) { at = p; break; }
            }
            if (!after.has(at)) after.set(at, []);
            after.get(at).push(...g.rows);
        }
        const out = [...(after.get(-1) || [])];
        rows.forEach((w, i) => { out.push(w); if (after.has(i)) out.push(...after.get(i)); });
        return out;
    }

    // ===== ホームの置き方 (案A・切り替え bookshelf.flag.homeLayoutOps・既定は入・'0' で前の編集モードだけの形) =====
    // 入の時: つまみをいつも出し、編集モードに入らずにつまみから動かせる (タッチは長押しを待たず 6px で始まる)。
    _layoutOpsOn() {
        try { return window.localStorage.getItem('bookshelf.flag.homeLayoutOps') !== '0'; } catch (_) { return true; }
    }

    // カードの「…」(とそのメニュー) が出る状態か (イシュー#1000: プラグインの widgetMenuAvailable が聞く口)
    widgetMenuShown() { return this._layoutOpsOn() && !this.editMode; }

    // 並べ替え (つまみ・選んで置く・↑↓) ができる状態か
    _canMove() { return this.editMode || this._layoutOpsOn(); }

    /**
     * ダッシュボードを描画。`#dashboard` を host とする。
     */
    render() {
        // 角を引いている間は描き直さない (カードが作り直されると引いている物が消える)。離した時に描く
        if (this._resizing) { this._renderAfterResize = true; return; }
        const host = document.getElementById('dashboard');
        if (!host) return;
        const layout = this.getLayout();

        const ico = (n, s = 14) => `<span class="h-icon">${window.renderIcon(n, { size: s })}</span>`;

        // ===== toolbar: 既存ノードがあればアクションボタンだけ差し替え、無ければ作る =====
        // (イシュー#265: index.html 側に「蔵書0・同期未設定」前提の静的初期HTMLを置いてあるため、
        //  初回描画では要素を作り直さず再利用する＝LCP要素が消えて再生成されるのを避ける)
        // 案A (切り替えが入): 編集モードは無い。イシュー#926 Q2=案ア: 上の行は「…」1つ。中に「ウィジェットを追加」「最初の並びに戻す」
        // (index.html の静的な行もこの形。'0' の時はここで前の形へ差し替わる)
        const actionsHtml = (this._layoutOpsOn() && !this.editMode)
            ? `<button class="btn btn-secondary btn-small dashboard-home-menu-btn" id="dashboard-home-menu-btn" type="button" title="ホームの操作" aria-label="ホームの操作" aria-haspopup="menu" aria-expanded="${!!this._homeMenuOpen}">${ico('more-horizontal', 16)}</button>`
            : this.editMode
            ? `<button class="btn btn-secondary btn-small" id="dashboard-add-widget" type="button">${ico('plus')}ウィジェット追加</button>
               <button class="btn btn-primary btn-small" id="dashboard-edit-done" type="button">${ico('check')}完了</button>`
            : `<button class="btn btn-secondary btn-small" id="dashboard-edit-toggle" type="button">${ico('pencil')}レイアウト編集</button>`;
        let toolbar = host.querySelector('.dashboard-toolbar');
        if (toolbar) {
            const actions = toolbar.querySelector('.dashboard-toolbar-actions');
            if (actions) actions.innerHTML = actionsHtml;
        } else {
            toolbar = document.createElement('div');
            toolbar.className = 'dashboard-toolbar';
            toolbar.innerHTML = `<h2 class="dashboard-title">${ico('layout-dashboard', 18)}ホーム</h2><div class="dashboard-toolbar-actions">${actionsHtml}</div>`;
            host.insertBefore(toolbar, host.firstChild);
        }

        // ===== welcome: 既存ノードがあれば step1 の状態だけ更新、無ければ作る。出さないなら消す =====
        const showWelcome = !this.editMode && (this.app.books || []).length === 0 && !this._welcomeDismissed();
        // index.html の inline script が「蔵書ありの可能性が高い」と仮判定して
        // html.bs-likely-has-data で welcome を隠している場合がある。実データで
        // showWelcome=true と分かった時点でここを外す (フラッシュ防止・イシュー#265)。
        if (showWelcome) document.documentElement.classList.remove('bs-likely-has-data');
        let welcomeEl = document.getElementById('dashboard-welcome');
        if (showWelcome) {
            if (welcomeEl) {
                this._updateWelcomeStep1(welcomeEl);
                // index.html の静的HTML由来のwelcomeは一度もbindされていないので、
                // ここで初めて見つけた既存ノードにもbindする (bs-boundで二重bindを防ぐ・イシュー#265)。
                if (!welcomeEl.dataset.bsBound) {
                    this._bindWelcome();
                    welcomeEl.dataset.bsBound = '1';
                }
            } else {
                const tmp = document.createElement('div');
                tmp.innerHTML = this._welcomeHtml();
                welcomeEl = tmp.firstElementChild;
                toolbar.after(welcomeEl);
                this._bindWelcome();
                welcomeEl.dataset.bsBound = '1';
            }
        } else if (welcomeEl) {
            welcomeEl.remove();
        }
        this._syncWelcomeMark();

        // ===== grid: 既存ノードがあれば中身だけ作り直す (データ依存なので毎回再構築) =====
        let grid = document.getElementById('dashboard-grid');
        if (!grid) {
            grid = document.createElement('div');
            grid.id = 'dashboard-grid';
            host.appendChild(grid);
        }
        const ops = this._layoutOpsOn();
        const canMove = this.editMode || ops;
        if (!canMove) this._picking = null; // 編集モードを出たら「選んで置く」も解除
        grid.className = `dashboard-grid${this.editMode ? ' is-edit-mode' : ''}${ops ? ' is-layout-ops' : ''}${this._picking ? ' is-picking' : ''}`;
        // イシュー#521 X2: 並べ替え・追加・外すの結果を読み上げる場所 (grid の外に1つ。再描画で消さない)
        if (!document.getElementById('dashboard-live')) {
            const live = document.createElement('div');
            live.id = 'dashboard-live';
            live.className = 'dashboard-live';
            live.setAttribute('aria-live', 'polite');
            host.appendChild(live);
        }
        // 作り直す前に、横に流せる行 (最近追加した本) の位置を部品ごとに覚えておき、作り直した後に戻す。評価・本棚の
        // 所属の変更でも描き直すので、戻さないと読んでいた位置が先頭へ飛ぶ (イシュー#615)
        const rowLefts = new Map();
        grid.querySelectorAll('.dashboard-widget .widget-book-row').forEach(r => {
            if (r.scrollLeft > 0) rowLefts.set(r.closest('.dashboard-widget').dataset.widgetId, r.scrollLeft);
        });
        this._keepRoveKeys(grid);
        grid.innerHTML = '';
        // イシュー#521 X2 (G3): 編集モードの時だけ、流し方で残る穴に「＋ここに追加」の枠を出す。
        // 枠は穴の幅ぴったりなので、差し込んでも他の部品の位置は変わらない。穴の位置は保存しない。
        const items = this._withReserve(layout);
        const holesAt = new Map();
        // 案A: 空きの枠は、編集モードの外では「選んで置く」の間だけ出す
        if (this.editMode || (ops && this._picking)) {
            for (const h of this._computeHoles(items.map(it => it.reserve || layout[it.index]))) {
                if (!holesAt.has(h.index)) holesAt.set(h.index, []);
                holesAt.get(h.index).push(h);
            }
        }
        // 穴の番号は、場所取りの枠を数えない今の並びの番号に直して渡す
        const appendHoles = (at) => (holesAt.get(at) || []).forEach(h => grid.appendChild(this._holeEl({ ...h, index: items.slice(0, at).filter(it => !it.reserve).length })));
        for (let at = 0; at < items.length; at++) {
            appendHoles(at);
            if (items[at].reserve) { grid.appendChild(this._reserveEl(items[at].reserve)); continue; }
            const i = items[at].index;
            const w = layout[i];
            const entry = this._registry[w.id];
            const card = document.createElement('div');
            // #4: 常時 accent 反転はやめ、カウンターは hover/focus 時のみ accent (CSS 側)
            const markerClass = entry.counter ? ' is-counter' : (entry.heading || w.id === 'heading' ? ' is-heading' : '');
            // span-N = PC の列幅 / m-half・m-full = スマホの幅 (CSS のメディアクエリで切替)
            const mSize = this._mobileSizeOf(w, entry);
            card.className = `dashboard-widget span-${w.span} m-${mSize}${markerClass}${this._picking === w.uid ? ' is-picked' : ''}${(ops && !this.editMode && this._menuOpen === w.uid) ? ' is-menu-open' : ''}${this._settingsOpen === w.uid ? ' is-settings-open' : ''}`;
            // 案A: 「…」で開くメニュー (1つだけ)。イシュー#926 Q3=案Y でカードの中の欄をやめ、本棚の木の「…」と同じ浮くメニュー (_openWidgetMenu)。
            // 右下の角はPCで大きさを2つ以上選べる部品だけ
            const menuOpen = ops && !this.editMode && this._menuOpen === w.uid;
            // 大きさは角を引いて変える (AWS のホームと同じ・プルダウンは前の形だけ)。スマホは 半分/全幅 の2段
            const resizable = ops && !this.editMode && !entry.heading && (entry.allowedSizes || []).length > 1;
            card.dataset.widgetId = w.uid;          // インスタンス一意キー (同一ウィジェット複数配置に対応)
            card.dataset.widgetIndex = String(i);
            card.innerHTML = `
                <div class="widget-header">
                    ${canMove ? `<button type="button" class="widget-grip" title="押して移動先を選ぶ・ドラッグ・↑↓で並び替え" aria-label="「${BookshelfEscape.escapeHtml(entry.label)}」を移動" aria-pressed="${this._picking === w.uid}">${window.renderIcon('grip-vertical', { size: 14 })}</button>` : ''}
                    <span class="widget-title">${BookshelfEscape.escapeHtml(entry.label)}</span>
                    ${(ops && !this.editMode) ? `<button type="button" class="widget-menu-btn" title="メニュー" aria-label="「${BookshelfEscape.escapeHtml(entry.label)}」の操作" aria-expanded="${menuOpen}">${window.renderIcon('more-horizontal', { size: 14 })}</button>` : ''}
                    ${this.editMode ? `
                        <span class="widget-actions">
                            ${this.editMode ? this._sizeSelectHtml(w, entry) : ''}
                            ${(entry.settingsFields || []).length ? `<button class="widget-settings-btn" type="button" title="設定" aria-label="「${BookshelfEscape.escapeHtml(entry.label)}」の設定" aria-haspopup="dialog">${window.renderIcon('settings', { size: 14 })}</button>` : ''}
                            <button class="widget-insert-btn" type="button" title="この後ろに追加" aria-label="「${BookshelfEscape.escapeHtml(entry.label)}」の後ろに追加">${window.renderIcon('plus', { size: 14 })}</button>
                            <button class="widget-remove-btn" type="button" title="外す" aria-label="「${BookshelfEscape.escapeHtml(entry.label)}」を外す">${window.renderIcon('x', { size: 14 })}</button>
                        </span>
                    ` : ''}
                </div>
                <div class="widget-body"></div>
                ${resizable ? `<span class="widget-resize" title="角を引いて大きさを変える" aria-hidden="true"></span>` : ''}
            `;
            grid.appendChild(card);
            const body = card.querySelector('.widget-body');
            try {
                entry.render.call(this, body, this.app, w.config || {});
            } catch (e) {
                console.error(`[dashboard] widget "${w.id}" render error:`, e);
                body.innerHTML = `<p style="color:var(--danger);">${BookshelfEscape.escapeHtml(e.message)}</p>`;
            }
        }

        appendHoles(items.length); // 最後の行の残り

        // 描ける行が1つも無い時は空の形。プラグインを読み終える前は、後から出る部品が在るかもしれないので出さず、
        // 読み終えた所 (app._runStartupTail) がこの印を見て描き直す (イシュー#1188)。編集モードは下の追加カードが在る
        const noCards = !layout.length && !this.editMode;
        this._emptyWaiting = noCards && !this.app._pluginsLoadedOnce;
        if (noCards && !this._emptyWaiting) grid.appendChild(this._emptyHomeEl());

        // 編集モード中、末尾に「+ ウィジェット追加」dashed カードを追加 (モックアップ準拠)。
        // 同一ウィジェットを複数置けるので、配置済みかどうかに関わらず常に表示する。
        if (this.editMode) {
            const total = Object.keys(this._registry).length;
            const addCard = document.createElement('button');
            addCard.type = 'button';
            addCard.className = 'add-widget-card';
            addCard.id = 'add-widget-card';
            addCard.innerHTML = `${window.renderIcon('plus', { size: 18 })}<span>ここにウィジェットを追加 (${total} 種)</span>`;
            grid.appendChild(addCard);
        }

        rowLefts.forEach((left, uid) => {
            const r = grid.querySelector(`.dashboard-widget[data-widget-id="${CSS.escape(uid)}"] .widget-book-row`);
            if (r) r.scrollLeft = left;
        });

        this._bindEvents();
        this._checkUndo();
        this._syncPickGuide();
        this._watchReserve();
        // イシュー#931: 設定の面が開いている間はカードが作り直されても面を置き直す (高さが変わるとすぐ下がずれる)
        this._settingsReplace?.();
    }

    // 表紙の並び・本棚の並びは Tab で1回だけ止まり、中は矢印で動く (ui-standards KB-08・イシュー#1205)。描き直すと入れ物ごと替わるので、
    // 矢印で動いた先を、ウィジェットの id と何個目かで控えて、次の並びの始まりに渡す
    static ROVE = '.widget-book-row, .widget-bookshelves-grid';

    _keepRoveKeys(grid) {
        this._roveKeys = {};
        grid.querySelectorAll(BookshelfDashboard.ROVE).forEach(el => {
            const id = el.closest('.dashboard-widget').dataset.widgetId.split('#')[0];
            (this._roveKeys[id] ||= []).push(el._kbRove ? el._kbRove.movedKey() : null);
        });
    }

    _rove(el, item, key) {
        if (!el || !window.KeyNav) return;
        const id = el.closest('.dashboard-widget')?.dataset.widgetId.split('#')[0];
        window.KeyNav.rove(el, { item, key: (it) => it.dataset[key], rows: true, startKey: this._roveKeys?.[id]?.shift() });
    }

    // 全部外した時の空の形。本棚の空の形 (_buildBookshelfEmptyState) と同じ class を使う
    _emptyHomeEl() {
        const el = document.createElement('div');
        el.className = 'bookshelf-empty dashboard-empty';
        el.innerHTML = `<p class="bse-title">ウィジェットはありません。</p>
            <button type="button" class="btn btn-primary btn-small" aria-haspopup="dialog">ウィジェットを追加</button>`;
        el.querySelector('button').addEventListener('click', () => this._openWidgetPicker());
        return el;
    }

    // 部品1つの、今の格子での幅 (列数)。PC は span (12列)、スマホは half=1 / full=2 (2列)。
    _colsOf(w) {
        const entry = this._registry[w.id];
        if (this._isMobile()) return this._mobileSizeOf(w, entry) === 'full' ? 2 : 1;
        return Number(w.span) || (entry ? entry.defaultSpan : 6);
    }

    // 今の格子の列の数と、並びから計算した穴 (js/ui/widget-holes.js)。
    _computeHoles(layout) {
        const C = this._isMobile() ? 2 : 12;
        return window.WidgetHoles.compute(layout.map(w => this._colsOf(w)), C);
    }

    // ===== 遅れて出るウィジェットの場所取り (js/ui/widget-reserve.js・イシュー#1205) =====
    // プラグインを読み終えるまでの間だけ、前に開いた時の高さの空の枠を、並びの間に描く。getLayout・saveLayout には混ぜない。

    // 枠を待つ上限。保存先の読みの1回の上限で一番長い物 (ハブのまとめ読み 30秒) に合わせる
    static RESERVE_MAX_MS = 30000;

    _reserveBand() { return this._isMobile() ? 'narrow' : 'wide'; }

    // 今の並びに枠を差した並び ([{ index } | { reserve }])。置かない時は今の並びのまま
    _withReserve(layout) {
        const plain = layout.map((_, index) => ({ index }));
        const WR = window.WidgetReserve, SCM = window.SyncConfigManager;
        if (!WR || !SCM || this._reserveOff || this.app._pluginsLoadedOnce) return plain;
        const rec = WR.load();
        if (!rec || !rec.ok) return plain;
        const cfg = SCM.load();
        if (rec.dest !== SCM.destinationKey(cfg)) return plain;
        if (navigator.onLine === false && (cfg.method === 'hub' || cfg.method === 'github')) return plain;
        const items = WR.place({
            layout, rec, band: this._reserveBand(), registry: this._registry,
            stored: this.app.userData?._storage?.main?.home?.widgets,
            core: BookshelfDashboard.DEFAULT_LAYOUT, migrate: BookshelfDashboard.MIGRATE_WIDGETS,
            disabled: this.app.userData?.settings?.disabledPlugins || [],
        });
        if (!this._reserveTimer && items.some(it => it.reserve)) {
            this._reserveTimer = setTimeout(() => this.dropReserve({ failed: true }), BookshelfDashboard.RESERVE_MAX_MS);
        }
        return items;
    }

    // .dashboard-widget は付けない (並べ替えの挿入位置の計算が、このクラスで部品を数えるため)
    _reserveEl(r) {
        const el = document.createElement('div');
        el.className = 'widget-reserve';
        el.dataset.homeReserve = '';
        el.setAttribute('aria-hidden', 'true');
        el.style.gridColumn = `span ${this._colsOf(r)}`;
        el.style.minHeight = `${r.height}px`;
        return el;
    }

    // プラグインを待つのをやめて枠を消す。failed = 最後まで読めなかった (次に開いた時は枠を出さない)
    dropReserve({ failed = false } = {}) {
        clearTimeout(this._reserveTimer);
        this._reserveOff = true;
        const WR = window.WidgetReserve, rec = failed && WR ? WR.load() : null;
        if (rec && rec.ok) WR.save({ ...rec, ok: false });
        if (document.querySelector('#dashboard-grid [data-home-reserve]')) this.render();
    }

    // プラグインを読み終えた所 (app._runStartupTail)。read = 一覧まで読めた。残った枠と、出すのを待っていた空の形をここで片づける
    onPluginsLoaded({ read }) {
        const waiting = this._emptyWaiting;
        this._reserveKeep = !!read;
        this.dropReserve({ failed: !read && !!this.app.pluginLoader?.lastListFailed });
        if (waiting && this._emptyWaiting) this.render();
        this._watchReserve();
    }

    // 読み終えた後、プラグインのカードの高さが落ち着いたら控える。描き直すとカードが替わるので、描くたびに見直す
    _watchReserve() {
        if (!this._reserveKeep) return;
        const later = () => { clearTimeout(this._reserveSave); this._reserveSave = setTimeout(() => this._saveReserve(), 300); };
        this._reserveObs?.disconnect();
        if (typeof ResizeObserver === 'function') {
            this._reserveObs = new ResizeObserver(later);
            document.querySelectorAll('#dashboard-grid .dashboard-widget').forEach(el => {
                if (this._registry[el.dataset.widgetId.split('#')[0]]?.plugin) this._reserveObs.observe(el);
            });
        }
        later();
    }

    _saveReserve() {
        const WR = window.WidgetReserve, SCM = window.SyncConfigManager;
        if (!WR || !SCM || this._picking || this._resizing || this.editMode || SCM.pageMoved({ quiet: true })) return;
        const dest = SCM.destinationKey(SCM.load());
        const widgets = Object.entries(this._registry).filter(([, e]) => e.plugin && e.pluginId).map(([id, e]) => ({
            id, pluginId: e.pluginId, span: e.defaultLayout?.span || e.defaultSpan,
            dl: e.defaultLayout ? { after: e.defaultLayout.after || null, spanMobile: e.defaultLayout.spanMobile || null } : null,
        }));
        const prev = WR.load();
        const heights = { ...(prev && prev.dest === dest ? prev.heights : {}) };
        // ホームが見えていない間 (高さ0) は、前の高さのまま
        if (document.getElementById('dashboard-grid')?.offsetParent) {
            const now = {}, nth = {};
            document.querySelectorAll('#dashboard-grid .dashboard-widget').forEach(el => {
                const id = el.dataset.widgetId.split('#')[0];
                nth[id] = (nth[id] || 0) + 1;
                const h = el.getBoundingClientRect().height;
                if (this._registry[id]?.plugin && h > 0) now[`${id}#${nth[id]}`] = Math.round(h * 100) / 100;
            });
            heights[this._reserveBand()] = now;
        }
        WR.save({ dest, ok: true, widgets, heights });
    }

    // 「＋ここに追加」の枠。押すと穴の幅に入る候補が出る。ドラッグの落とす先にもなる (holeSelector)。
    // .dashboard-widget は付けない (並べ替えの挿入位置の計算が、このクラスで部品を数えるため)。
    _holeEl(h) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'widget-hole';
        el.style.gridColumn = `span ${h.width}`;
        el.dataset.holeIndex = String(h.index);
        el.dataset.holeWidth = String(h.width);
        el.setAttribute('aria-label', `ここに追加（${this._isMobile() ? '半分' : `${h.width}列`}の空き）`);
        el.innerHTML = `${window.renderIcon('plus', { size: 16 })}<span>ここに追加</span>`;
        return el;
    }

    // 穴 (幅 width 列) に入る大きさ。PC は部品の allowedSizes のうち列数が width 以下のもの、
    // スマホの穴は常に1列 (=半分) なので sm/md を持つ部品だけ (見出しは全幅だけなので入らない)。
    _sizesFitting(entry, width) {
        const sizes = entry.allowedSizes || [];
        if (this._isMobile()) return (entry.heading || !sizes.some(k => k === 'sm' || k === 'md')) ? [] : ['half'];
        return sizes.filter(k => BookshelfDashboard.SIZE_COLS[k] <= width);
    }

    // ===== 初回オンボーディング (蔵書0のときだけ出す3ステップ案内) =====
    // × で閉じてもそのセッション限り (sessionStorage)。蔵書 0 の間は次回起動でまた出す。
    // 恒久非表示は「本を1冊でも入れる」ことで達成される (showWelcome の books.length 条件)。
    _welcomeDismissed() {
        try { return sessionStorage.getItem('bookshelf_welcome_dismissed') === '1'; } catch (_) { return false; }
    }

    // step1 の「設定済み」は実際に使える状態のときだけ:
    // 一度も保存していなければ未設定。保存済みでも hub は認証キー・github はトークン・
    // local はフォルダハンドル復元まで揃って初めて done (method だけ見ると嘘になる)。
    _computeSyncDone() {
        try {
            const SCM = window.SyncConfigManager;
            if (SCM && SCM.isConfigured()) {
                const cfg = SCM.load();
                if (cfg.method === 'hub') return !!(cfg.hub && cfg.hub.key);
                if (cfg.method === 'github') return !!(cfg.github && cfg.github.token);
                if (cfg.method === 'local') return !!(this.app && this.app.obsidianDirHandle);
            }
        } catch (_) {}
        return false;
    }

    // 静的初期HTML(index.html)・再利用中の既存welcomeノードに対し、step1のdone状態と
    // ボタン文言だけを差し替える (要素自体は残す＝イシュー#265)。
    _updateWelcomeStep1(welcomeEl) {
        const syncDone = this._computeSyncDone();
        const step1 = welcomeEl.querySelector('.dw-steps > .dw-step:nth-child(1)');
        if (!step1) return;
        step1.classList.toggle('is-done', syncDone);
        const num = step1.querySelector('.dw-num');
        if (num) num.innerHTML = syncDone ? window.renderIcon('check', { size: 14 }) : '1';
        const btn = step1.querySelector('button[data-dw="sync"]');
        if (btn) btn.textContent = syncDone ? '設定済' : '保存先を選ぶ';
    }

    // index.html の静的な箱と同じ形 (食い違うと tests/unit/env-variants-1154.test.js が落ちる)。端末で変わる所は全部の形を
    // data-env 付きで書き、箱を足した所で app._applyEnvVariants が当たらない形を外す (イシュー#1154)。
    // 手順3 にボタンは無い: この箱は蔵書 0 の時しか出ず、記事はまだ書けないため、押せないボタンを置かない。
    _welcomeHtml() {
        const syncDone = this._computeSyncDone();
        const btn = (act, label, primary) => `<button class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" data-dw="${act}" type="button">${label}</button>`;
        const step = (n, done, body, actions = '') =>
            `<li class="dw-step${done ? ' is-done' : ''}">
                <span class="dw-num">${done ? window.renderIcon('check', { size: 14 }) : n}</span>
                <div class="dw-body">${body}</div>
                ${actions}
            </li>`;
        return `<div class="dashboard-welcome" id="dashboard-welcome">
            <button class="dw-close" id="dw-close" type="button" title="閉じる">${window.renderIcon('x', { size: 16 })}</button>
            <h3 class="dw-title"><span class="h-icon">${window.renderIcon('sparkles', { size: 18 })}</span>AsayakeBookshelf へようこそ</h3>
            <p class="dw-sub">保存先を決めて、最初の本を入れます。</p>
            <ol class="dw-steps">
                ${step(1, syncDone,
                    '<strong>保存先を選ぶ</strong><span data-env="folder">本のデータの保存場所（Asayake アカウント／この端末のフォルダ／GitHub）</span><span data-env="no-folder">本のデータの保存場所（Asayake アカウント／GitHub）</span>',
                    `<div class="dw-actions">${btn('sync', syncDone ? '設定済' : '保存先を選ぶ', false)}</div>`)}
                ${step(2, false,
                    '<strong data-env="pc">本を取り込む</strong><strong data-env="sp">本を追加する</strong><span data-env="pc">Kindle から取り込むか、本を手動で追加します。</span><span data-env="sp">1冊ずつ登録します。Kindle の本をまとめて取り込む時は、パソコンで開きます。</span>',
                    `<div class="dw-actions" data-env="pc">${btn('import', '本を取り込む', true)}${btn('manual', '本を手動で追加', false)}</div><div class="dw-actions" data-env="sp">${btn('manual', '本を手動で追加', true)}</div>`)}
                ${step(3, false, '<strong>記事を書く</strong><span>本を1冊入れると、記事を書いて公開できます。</span>')}
            </ol>
            <p class="dw-a2hs" data-env="a2hs">ホーム画面に置く時は、Safari の共有ボタンから「ホーム画面に追加」を選びます。</p>
        </div>`;
    }

    // ようこそ案内が在るかを body の印 has-dash-welcome に写す (index.html は案内も印も最初から在る)。帯の「保存先が未設定です」の行を
    // 隠す css が読む。案内の要素を足す・消す所は必ずこれを呼ぶ。css の body:has(…) は並び替えが遅くなるので使わない (イシュー#1062)
    _syncWelcomeMark() {
        document.body.classList.toggle('has-dash-welcome', !!document.getElementById('dashboard-welcome'));
    }

    _bindWelcome() {
        const wel = document.getElementById('dashboard-welcome');
        if (!wel) return;
        this.app._applyEnvVariants(wel);
        const close = document.getElementById('dw-close');
        if (close) close.addEventListener('click', () => {
            try { sessionStorage.setItem('bookshelf_welcome_dismissed', '1'); } catch (_) {}
            wel.remove();
            this._syncWelcomeMark();
        });
        wel.querySelectorAll('[data-dw]').forEach((b) => {
            b.addEventListener('click', async () => {
                const act = b.getAttribute('data-dw');
                if (act === 'import') { if (typeof this.app.showImportModal === 'function') this.app.showImportModal({ keep: true }); return; }
                if (act === 'manual') { if (typeof this.app.showAddBookModal === 'function') this.app.showAddBookModal(); return; }
                // act === 'sync': 設定の同期方式セレクトへ直接ジャンプ (_scrollSettingsTo が details を開く)
                if (typeof this.app._openSettingsModal === 'function') await this.app._openSettingsModal('sync-method-select');
            });
        });
    }

    _bindEvents() {
        const host = document.getElementById('dashboard');
        if (!host) return;
        if (this._abortCtrl) try { this._abortCtrl.abort(); } catch (_) {}
        this._abortCtrl = new AbortController();
        const signal = this._abortCtrl.signal;

        const toolbar = host.querySelector('.dashboard-toolbar-actions');
        toolbar?.addEventListener('click', (e) => {
            if (e.target.closest('#dashboard-edit-toggle')) {
                this.editMode = true;
                this.render();
                // イシュー#511 X1 W8: Surfaceのdashboard-edit(exit:'edit')に段を積む(hist:'mobile'のまま=
                // スマホだけ段あり)。閉じ手(close)はEsc/戻る/完了のどれでも同じ_exitEditModeを呼ぶ
                this.app._surface().open('dashboard-edit', { close: (o) => this._exitEditMode(o) });
            } else if (e.target.closest('#dashboard-edit-done')) {
                this._exitEditMode();
            } else if (e.target.closest('#dashboard-home-menu-btn')) {
                if (this._homeMenuOpen) this._closeHomeMenu();
                else this._openHomeMenu();
            } else if (e.target.closest('#dashboard-add-widget')) {
                this._openWidgetPicker();
            } else if (e.target.closest('#dashboard-reset-layout')) {
                this._resetLayout();
            }
        }, { signal });

        // イシュー#511 X1 W8: 編集モード中のEscは完了と同じ(他の面が既に処理した時は二重に動かない)
        document.addEventListener('keydown', (e) => {
            if (e.defaultPrevented) return;
            if (!this.editMode && !this._picking && !this._menuOpen && !this._homeMenuOpen) return;
            if (!window.Surface.isEsc(e)) return;
            // イシュー#926 Q2: 見出し横の「…」のメニューは Esc で閉じて「…」へフォーカスを戻す
            if (this._homeMenuOpen) { this._closeHomeMenu(); e.preventDefault(); return; }
            // 案A: 「…」で開いた操作欄は Esc で閉じる (選んで置くの途中ならそちらが先)
            if (this._menuOpen && !this._picking) { this._closeWidgetMenu(); e.preventDefault(); return; }
            // イシュー#521 X2: 「選んで置く」の途中なら、Esc はその解除だけ (編集モードは終えない)
            if (this._picking) { this._cancelPicking(); e.preventDefault(); return; }
            this._exitEditMode();
            e.preventDefault();
        }, { signal });

        const grid = document.getElementById('dashboard-grid');
        if (!grid) return;
        // イシュー#521 X2「選んで置く」: つまみを押す → 置きたい部品 (その前に入る)・穴の枠・末尾の追加カードを押す。
        // 選んでいる間は、部品の中のリンクやボタンを動かさない (capture で先に受けて止める)
        grid.addEventListener('click', (e) => {
            const grip = e.target.closest('.widget-grip');
            if (grip) {
                e.preventDefault(); e.stopPropagation();
                const uid = grip.closest('.dashboard-widget')?.dataset.widgetId;
                if (this._picking === uid) this._cancelPicking();
                else this._startPicking(uid);
                return;
            }
            if (!this._picking) return;
            // 選んでいる間でも、「…」・操作欄 (大きさ・＋・×) の押しは置き先にしない＝選ぶのをやめて、その操作へ通す
            if (e.target.closest('.widget-menu-btn, .widget-actions, .widget-resize')) {
                this._picking = null;
                if (e.target.closest('.widget-resize')) this.render(); else this._syncPickGuide(); // 大きさの選ぶ欄は、描き直すと開いている途中で消える
                return;
            }
            e.preventDefault(); e.stopPropagation();
            const uid = this._picking;
            this._picking = null;
            const holeEl = e.target.closest('.widget-hole');
            const card = e.target.closest('.dashboard-widget');
            if (holeEl) {
                this._moveWidgetToHole(uid, Number(holeEl.dataset.holeIndex), Number(holeEl.dataset.holeWidth)).then(() => this._announceMoved(uid));
            } else if (e.target.closest('#add-widget-card')) {
                this._moveWidgetTo(uid, Infinity);
            } else if (card && card.dataset.widgetId !== uid) {
                this._moveWidgetTo(uid, Number(card.dataset.widgetIndex));
            } else {
                this._cancelPicking();
            }
        }, { signal, capture: true });
        // つまみにフォーカスがある時の ↑↓ (記事のブロックに合わせて Alt+↑↓ も同じ)
        grid.addEventListener('keydown', (e) => {
            // 案A: 「…」で開いた操作欄の中で Esc → 閉じて「…」へフォーカスを戻す
            if (this._menuOpen && !this._picking && window.Surface.isEsc(e) && !e.defaultPrevented) {
                this._closeWidgetMenu(); e.preventDefault(); return;
            }
            const grip = e.target.closest('.widget-grip');
            if (!grip || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            const card = grip.closest('.dashboard-widget');
            const from = Number(card?.dataset.widgetIndex);
            this._moveWidgetBy(card?.dataset.widgetId, from, e.key === 'ArrowUp' ? -1 : 1);
        }, { signal });
        grid.addEventListener('click', (e) => {
            const menuBtn = e.target.closest('.widget-menu-btn');
            if (menuBtn) {
                e.stopPropagation();
                const uid = menuBtn.closest('.dashboard-widget')?.dataset.widgetId;
                if (this._menuOpen === uid) this._closeWidgetMenu();
                else this._openWidgetMenu(uid);
                return;
            }
            const settingsBtn = e.target.closest('.widget-settings-btn');
            if (settingsBtn) {
                e.stopPropagation();
                this._openWidgetSettings(settingsBtn.closest('.dashboard-widget')?.dataset.widgetId);
                return;
            }
            const removeBtn = e.target.closest('.widget-remove-btn');
            if (removeBtn) {
                e.stopPropagation();
                const card = removeBtn.closest('.dashboard-widget');
                this._removeWidget(card?.dataset.widgetId);
                return;
            }
            // イシュー#521 X2: 穴の枠 → その位置に入る大きさだけの候補。カードの＋ → そのカードの直後へ
            const holeEl = e.target.closest('.widget-hole');
            if (holeEl) {
                this._openWidgetPicker({ insertAt: Number(holeEl.dataset.holeIndex), holeWidth: Number(holeEl.dataset.holeWidth) });
                return;
            }
            const insertBtn = e.target.closest('.widget-insert-btn');
            if (insertBtn) {
                e.stopPropagation();
                const card = insertBtn.closest('.dashboard-widget');
                this._openWidgetPicker({ insertAt: Number(card?.dataset.widgetIndex) + 1 });
                return;
            }
            // dashed 「+ ウィジェット追加」 カード or ツールバーの追加ボタンから picker 起動
            const addCardEl = e.target.closest('#add-widget-card');
            if (addCardEl) {
                this._openWidgetPicker();
            }
        }, { signal });
        grid.addEventListener('change', (e) => {
            const sizeSelect = e.target.closest('.widget-size-select');
            if (sizeSelect) {
                const card = sizeSelect.closest('.dashboard-widget');
                const val = sizeSelect.value;
                // 値が 'half'/'full' ならスマホ大きさ、数値なら PC 列幅
                if (val === 'half' || val === 'full') {
                    this._changeMobileSize(card?.dataset.widgetId, val);
                } else {
                    this._changeSpan(card?.dataset.widgetId, Number(val));
                }
            }
        }, { signal });

        // イシュー#398: ドラッグ並び替え。HTML5 Drag API (dragstart/dragover/drop) はタッチで
        // 発火しない (実測: dragstartCount=0のまま並び順が変わらない)。_bindPointerReorder
        // (#337・本棚ツリー/本棚管理モーダル/プラグイン一覧と同じ部品) に揃える＝「同じ操作は
        // 同じ見た目・同じ挙動」。PCマウスも同じ経路 (handleSelector無し=6px移動で即開始、
        // タッチは450ms長押し=スクロール優先に分岐、他の一覧と同じ判定)。
        // container (grid) は再描画をまたいで使い回すため、bindは初回のみ (_bindPointerReorder
        // 自身の container._pointerReorderBound ガードで2回目以降は no-op)。実際にドラッグを
        // 許可するかは canDrag で都度の this.editMode を見て判定する。
        this.app._bindPointerReorder(grid, {
            itemSelector: '.dashboard-widget',
            // つまみ (button) からはドラッグを始められるようにする (#521 X2・つまみを button にしたため)
            excludeSelector: '.widget-actions, button:not(.widget-grip), select, .widget-resize',
            dragClass: 'is-dragging',
            zoneMode: 'index',
            indicatorClass: 'widget-drop-indicator',
            computeInsertIndex: (container, clientX, clientY) => this._computeWidgetInsertIndex(container, clientX, clientY),
            getKey: (el) => el.dataset.widgetId,
            onDrop: (uid, idx) => this._reorderWidgetByIndex(uid, idx),
            // イシュー#521 X2: 穴の枠も落とす先 (U4 の口)。指の下にカードが無い時だけ拾われる
            holeSelector: '.widget-hole',
            onDropHole: (uid, holeEl) => this._moveWidgetToHole(uid, Number(holeEl.dataset.holeIndex), Number(holeEl.dataset.holeWidth)),
            // 編集モードではカード全体から。案A の編集モードの外では、つまみから始めた時だけ
            canDrag: (el, e) => this.editMode || (this._layoutOpsOn() && !!(e && e.target.closest('.widget-grip'))),
            // 案A: つまみから始めたタッチは長押しを待たない (つまみは CSS で touch-action:none)
            immediateSelector: () => (this._layoutOpsOn() ? '.widget-grip' : null),
            // 引いたまま端で止めた時に送る箱。スマホの下の端は、箱に重なっている下のメニューの上端
            scrollContainer: () => this._scrollBoxOf(grid),
            scrollBottom: () => {
                const r = document.querySelector('.mobile-bottom-nav')?.getBoundingClientRect();
                return r && r.height ? r.top : null;
            },
            dropNearestAtEdge: true,
        });
        this._bindResize(grid);
    }

    // 案A: 右下の角を引いて大きさを変える (PC だけ)。引いている間は、部品が選べる列数 (allowedSizes) に
    // 吸い付いた幅でカードをその場で描き (仮の枠＝点線)、格子の流し方で他の部品がその場で並び直る。
    // 離した時に幅が変わっていれば保存する。grid は再描画をまたいで使い回すので bind は1回だけ。
    _bindResize(grid) {
        if (grid._widgetResizeBound) return;
        grid._widgetResizeBound = true;
        grid.addEventListener('pointerdown', (e) => {
            const handle = e.target.closest('.widget-resize');
            if (!handle || e.button > 0) return;
            const card = handle.closest('.dashboard-widget');
            const uid = card?.dataset.widgetId;
            const w = this.getLayout().find(x => x.uid === uid);
            const entry = w && this._registry[w.id];
            if (!entry) return;
            e.preventDefault(); e.stopPropagation();
            // スマホは2列の格子 (1=半分・2=全幅)。PC は12列で allowedSizes の列数へ吸い付く
            const mobile = this._isMobile();
            const allowed = mobile ? [1, 2] : (entry.allowedSizes || []).map(k => BookshelfDashboard.SIZE_COLS[k]);
            const cols = mobile ? 2 : 12;
            const gs = getComputedStyle(grid);
            const gap = parseFloat(gs.columnGap) || 0;
            const step = (grid.clientWidth + gap) / cols;
            const left = card.getBoundingClientRect().left;
            const from = mobile ? (this._mobileSizeOf(w, entry) === 'full' ? 2 : 1) : (Number(w.span) || entry.defaultSpan);
            let cur = from;
            const setSpan = (n) => {
                if (mobile) card.className = card.className.replace(/\bm-(half|full)\b/, n === 2 ? 'm-full' : 'm-half');
                else card.className = card.className.replace(/\bspan-\d+\b/, `span-${n}`);
            };
            card.classList.add('is-resizing');
            this._resizing = true;
            this._renderAfterResize = false;
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            // 指に付いて動く絵: カード自身は吸い付いた大きさの点線の仮の枠 (離すとこの大きさになる) になり、
            // その上に今の指の位置までの枠を重ねる (目盛りの間も滑らかに付いてくる)。高さは格子に行の高さが無いので変えない
            const ghost = document.createElement('div');
            ghost.className = 'widget-resize-ghost';
            ghost.setAttribute('aria-hidden', 'true');
            document.body.appendChild(ghost);
            const placeGhost = (x) => {
                const r = card.getBoundingClientRect();
                const minW = step - gap;
                ghost.style.left = `${r.left}px`;
                ghost.style.top = `${r.top}px`;
                ghost.style.height = `${r.height}px`;
                ghost.style.width = `${Math.max(minW, Math.min(grid.getBoundingClientRect().right, x) - r.left)}px`;
            };
            placeGhost(e.clientX);
            const onMove = (ev) => {
                // 格子の右端まで引いたら、行の途中のカードでも一番大きい大きさにする (入らなければ次の行へ回る)
                const atEdge = ev.clientX >= grid.getBoundingClientRect().right - step / 2;
                const n = atEdge ? Math.max(...allowed) : window.WidgetHoles.snapCols((ev.clientX - left + gap) / step, allowed);
                if (n && n !== cur) { cur = n; setSpan(n); }
                placeGhost(ev.clientX);
            };
            const onEnd = () => {
                handle.removeEventListener('pointermove', onMove);
                handle.removeEventListener('pointerup', onEnd);
                handle.removeEventListener('pointercancel', onEnd);
                ghost.remove();
                card.classList.remove('is-resizing');
                this._resizing = false;
                if (cur === from && this._renderAfterResize) this.render();
                if (cur !== from && mobile) {
                    this._changeMobileSize(uid, cur === 2 ? 'full' : 'half').then(() => {
                        this._announce(`「${entry.label}」の大きさを${BookshelfDashboard.MOBILE_SIZE_LABEL[cur === 2 ? 'full' : 'half']}にしました。`);
                    });
                } else if (cur !== from) {
                    this._changeSpan(uid, cur).then(() => {
                        this._announce(`「${entry.label}」の大きさを${BookshelfDashboard.SIZE_LABEL[BookshelfDashboard.spanToSizeKey(cur)]}にしました。`);
                    });
                }
            };
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onEnd);
            handle.addEventListener('pointercancel', onEnd);
        });
    }

    /**
     * イシュー#926 Q3=案Y: カードの「…」のメニュー。本棚の木の「…」(.tree-node-menu) と同じ見た目の浮くメニューを body に置く
     * (カードが伸びて下のカードが動く形をやめる)。開閉は重なり管理役 (kind:'menu')、置き場は共通の _placeAnchoredMenu。
     * Esc は document の keydown (Surface.isEsc) が _closeWidgetMenu を呼ぶ。押した先は今の関数 (設定・追加の面・外す)。
     */
    _openWidgetMenu(uid) {
        this._removeWidgetMenu();
        if (this._homeMenuOpen) this._closeHomeMenu({ focus: false });
        const row = this.getLayout().find(w => w.uid === uid);
        const entry = row && this._registry[row.id];
        if (!entry) return;
        this._menuOpen = uid;
        this.render();
        const card = document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"]`);
        const btn = card?.querySelector('.widget-menu-btn');
        if (!btn) { this._menuOpen = null; return; }
        const esc = BookshelfEscape.escapeHtml;
        const ico = (n) => window.renderIcon(n, { size: 14 });
        const label = esc(entry.label);
        const menu = document.createElement('div');
        menu.id = 'widget-op-menu';
        menu.className = 'tree-node-menu widget-op-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', `「${entry.label}」の操作`);
        menu.dataset.widgetId = uid;
        // イシュー#1000: プラグインが申告した項目 (registerWidget の menuItems) を本体の項目の前に申告の順で出す
        const pluginItems = entry.plugin ? (entry.menuItems || []) : [];
        menu.innerHTML = `
            ${pluginItems.map(it => `<button type="button" role="menuitem" class="widget-plugin-item" data-item-id="${esc(it.id)}">${it.icon ? ico(it.icon) : ''}<span>${esc(it.label)}</span></button>`).join('')}
            ${(entry.settingsFields || []).length ? `<button type="button" role="menuitem" class="widget-settings-btn" aria-haspopup="dialog" aria-label="「${label}」の設定">${ico('settings')}<span>設定</span></button>` : ''}
            <button type="button" role="menuitem" class="widget-insert-btn" aria-label="「${label}」の後ろに追加">${ico('plus')}<span>後ろに追加</span></button>
            <button type="button" role="menuitem" class="widget-remove-btn is-danger" aria-label="「${label}」を外す">${ico('x')}<span>外す</span></button>`;
        document.body.appendChild(menu);
        if (window.overlays) window.overlays.open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', onClose: () => { if (this._menuOpen === uid) this._closeWidgetMenu(); } });
        if (typeof this.app?._placeAnchoredMenu === 'function') this.app._placeAnchoredMenu(btn, menu);
        menu.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            e.stopPropagation();
            const index = Number(document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"]`)?.dataset.widgetIndex);
            if (b.classList.contains('widget-plugin-item')) { this._selectWidgetPluginItem(uid, b.dataset.itemId); return; }
            if (b.classList.contains('widget-settings-btn')) { this._openWidgetSettings(uid); return; }
            // 追加の面は開いた元 (このカードの「…」) へ戻すので、先にフォーカスを「…」へ戻してから開く (#935)
            const insert = b.classList.contains('widget-insert-btn');
            this._closeWidgetMenu({ focus: insert });
            if (insert) this._openWidgetPicker({ insertAt: index + 1 });
            else if (b.classList.contains('widget-remove-btn')) this._removeWidget(uid);
        });
        // 枠の外を押したら閉じる (同じ「…」の押しは grid の click が閉じるので、ここでは見ない)
        const onOutside = (e) => {
            if (!menu.isConnected || !window.Surface.isOutside(e, menu)) return;
            if (e.target.closest?.('.widget-menu-btn')?.closest('.dashboard-widget')?.dataset.widgetId === uid) return;
            this._closeWidgetMenu({ focus: false });
        };
        // 開いた押し (grid の click の途中) は document の capture を過ぎているので、すぐ付けても自分では閉じない
        // (setTimeout で遅らせると、時計を止めた E2E で付かない)
        this._widgetMenuOutside = window.Surface.onOutside(onOutside, true);
        menu.querySelector('button')?.focus();
    }

    // イシュー#1000: メニューのプラグインの項目を押した。閉じて描き直した後 (host は作り直される) の今のカードの
    // .widget-body と行の config の写しを onSelect に渡す。カードが無ければ呼ばない。例外・Promise の拒否は握る。
    _selectWidgetPluginItem(uid, itemId) {
        this._closeWidgetMenu({ focus: true });
        const row = this.getLayout().find(w => w.uid === uid);
        const entry = row && this._registry[row.id];
        const item = entry && entry.plugin && (entry.menuItems || []).find(it => it.id === itemId);
        const host = document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"] .widget-body`);
        if (!item || !host) return;
        let config = {};
        try { config = JSON.parse(JSON.stringify(row.config || {})); } catch (_) { config = {}; }
        const where = `[dashboard] widget "${row.id}" menu item "${itemId}"`;
        try {
            const r = item.onSelect({ host, config });
            if (r && typeof r.then === 'function') r.then(null, (e) => console.error(where, e));
        } catch (e) { console.error(where, e); }
    }

    // 浮くメニューの箱だけを外す (状態 _menuOpen と描き直しは呼ぶ側)
    _removeWidgetMenu() {
        const menu = document.getElementById('widget-op-menu');
        if (this._widgetMenuOutside) { this._widgetMenuOutside(); this._widgetMenuOutside = null; }
        if (!menu) return;
        menu.remove();
        if (window.overlays) window.overlays.close('widget-op-menu', { reason: 'button' });
    }

    _closeWidgetMenu({ focus = true } = {}) {
        const uid = this._menuOpen;
        this._menuOpen = null;
        this._removeWidgetMenu();
        this.render();
        if (uid && focus) document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"] .widget-menu-btn`)?.focus();
    }

    /**
     * イシュー#926 Q2=案ア: 見出し横の「…」のメニュー (ウィジェットを追加／区切り／最初の並びに戻す)。
     * 作りはカードの「…」(_openWidgetMenu) と同じ＝見た目は .tree-node-menu・開閉は重なり管理役 (kind:'menu')・
     * 置き場は _placeAnchoredMenu・枠外は同期で付ける capture の click。body 直下に出るので、行の押下はメニュー側で受ける。
     */
    _openHomeMenu() {
        this._removeHomeMenu();
        this.stopPicking();
        const btn = document.getElementById('dashboard-home-menu-btn');
        if (!btn) return;
        // カードの「…」が開いていれば先に閉じる (浮くメニューは同時に1つ)
        if (this._menuOpen) { this._menuOpen = null; this._removeWidgetMenu(); this.render(); }
        const ico = (n) => window.renderIcon(n, { size: 14 });
        const menu = document.createElement('div');
        menu.id = 'dashboard-home-menu';
        menu.className = 'tree-node-menu dashboard-home-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', 'ホームの操作');
        menu.innerHTML = `
            <button type="button" role="menuitem" id="dashboard-menu-add" aria-haspopup="dialog">${ico('plus')}<span>ウィジェットを追加</span></button>
            <div class="tree-node-menu-sep" role="separator"></div>
            <button type="button" role="menuitem" id="dashboard-menu-reset" aria-haspopup="dialog">${ico('rotate-ccw')}<span>最初の並びに戻す</span></button>`;
        document.body.appendChild(menu);
        this._homeMenuOpen = true;
        btn.setAttribute('aria-expanded', 'true');
        if (window.overlays) window.overlays.open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', onClose: () => { if (this._homeMenuOpen) this._closeHomeMenu(); } });
        if (typeof this.app?._placeAnchoredMenu === 'function') this.app._placeAnchoredMenu(btn, menu);
        menu.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            e.stopPropagation();
            // 面を開く前にメニューを閉じる (面を閉じた後のフォーカスは面の側が決める)
            this._closeHomeMenu({ focus: false });
            if (b.id === 'dashboard-menu-add') this._openWidgetPicker();
            else if (b.id === 'dashboard-menu-reset') this._resetLayout();
        });
        const onOutside = (e) => {
            if (!menu.isConnected || !window.Surface.isOutside(e, menu)) return;
            // 同じ「…」の押しは toolbar の click が閉じる
            if (e.target.closest?.('#dashboard-home-menu-btn')) return;
            this._closeHomeMenu({ focus: false });
        };
        // 開いた押しは document の capture を過ぎている＝同期で付けても自分では閉じない (#926 step4 と同じ)
        this._homeMenuOutside = window.Surface.onOutside(onOutside, true);
        menu.querySelector('button')?.focus();
    }

    _removeHomeMenu() {
        if (this._homeMenuOutside) { this._homeMenuOutside(); this._homeMenuOutside = null; }
        const menu = document.getElementById('dashboard-home-menu');
        if (!menu) return;
        menu.remove();
        if (window.overlays) window.overlays.close('dashboard-home-menu', { reason: 'button' });
    }

    _closeHomeMenu({ focus = true } = {}) {
        this._homeMenuOpen = false;
        this._removeHomeMenu();
        const btn = document.getElementById('dashboard-home-menu-btn');
        btn?.setAttribute('aria-expanded', 'false');
        if (focus) btn?.focus();
    }

    // ［元に戻す］を出した時の保存先を控え、押した時も同じ保存先かを答える関数を返す。替わった保存先へ前の並びを書かないため
    // (端末のフォルダの選び直しは、ページを読み直さずに替わる・イシュー#1188)
    _sameStoreCheck() {
        const now = () => {
            const S = window.SyncConfigManager;
            return [S ? S.destinationKey(S.load()) : '', this.app.obsidianDirHandle || null];
        };
        const [key, dir] = now();
        return () => { const [k, d] = now(); return k === key && d === dir; };
    }

    // 案A: 「最初の並びに戻す」。確認を1回出し、既定の並びへ。UndoToast で1段戻せる (保存の行をそのまま戻す)。
    // 切っているプラグインの部品の行は saveLayout (#830 の _keepHiddenRows) が残す＝プラグインを戻すと出る。
    async _resetLayout() {
        const ok = await window.confirmDialog({
            title: 'ホームを最初の並びに戻しますか？',
            message: '並びと大きさを最初に戻し、足したウィジェットを外します。',
            okLabel: '戻す',
        });
        if (!ok) return;
        this._picking = null;
        this._menuOpen = null;
        this._removeWidgetMenu();
        this._announce('最初の並びに戻しました。');
        await this._applyLayout(this.defaultLayout(), { message: '最初の並びに戻しました。', undone: '前の並びに戻しました。', always: true });
    }

    // grid (12列CSS grid) 上のドラッグ位置から挿入先インデックスを決める。単純な縦1列ではなく
    // span違いのカードが横に並ぶため、カード矩形内ならそのindex、無ければ中心点が最も近いカードの
    // indexを返す (旧実装の「ドロップ先カードの位置に挿入」を踏襲)。
    _computeWidgetInsertIndex(container, clientX, clientY) {
        const items = Array.from(container.querySelectorAll('.dashboard-widget')).filter(el => !el.classList.contains('is-dragging'));
        if (items.length && clientY > Math.max(...items.map(el => el.getBoundingClientRect().bottom))) return items.length; // 一番下の物より下 = 末尾
        let best = items.length, bestDist = Infinity;
        for (let i = 0; i < items.length; i++) {
            const r = items[i].getBoundingClientRect();
            if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return i;
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            const d = (clientX - cx) ** 2 + (clientY - cy) ** 2;
            if (d < bestDist) { bestDist = d; best = i; }
        }
        return best;
    }

    async _reorderWidgetByIndex(uid, idx) {
        if (!uid) return;
        const layout = this.getLayout();
        const fromIdx = layout.findIndex(w => w.uid === uid);
        if (fromIdx < 0) return;
        const [moved] = layout.splice(fromIdx, 1);
        const insertIdx = Math.max(0, Math.min(idx, layout.length));
        layout.splice(insertIdx, 0, moved);
        await this._applyMoved(layout, uid);
    }

    // イシュー#521 X2: 部品を穴へ移す。holeIndex は「今の並び」での挿入位置なので、前から後ろへ
    // 動かす時は取り出した分を1つ引く。穴より大きい部品は、穴に入る大きさがあればそれに縮める
    // (PC は入る中で最大の大きさ、スマホは半分)。入る大きさが無ければ大きさは変えずに位置だけ移す。
    async _moveWidgetToHole(uid, holeIndex, holeWidth) {
        if (!uid || !Number.isFinite(holeIndex)) return;
        const layout = this.getLayout();
        const fromIdx = layout.findIndex(w => w.uid === uid);
        if (fromIdx < 0) return;
        const [moved] = layout.splice(fromIdx, 1);
        const entry = this._registry[moved.id];
        if (entry && this._colsOf(moved) > holeWidth) {
            const fit = this._sizesFitting(entry, holeWidth);
            if (fit[0] === 'half') moved.spanMobile = 'half';
            else if (fit.length) moved.span = BookshelfDashboard.SIZE_COLS[fit[fit.length - 1]];
        }
        const insertIdx = Math.max(0, Math.min(fromIdx < holeIndex ? holeIndex - 1 : holeIndex, layout.length));
        layout.splice(insertIdx, 0, moved);
        this._lastMovedIndex = insertIdx;
        await this._applyMoved(layout, uid);
    }

    // 編集モードを終える(完了・Esc・戻るの共通の閉じ手・イシュー#511 X1 W8)。配置は都度保存済みのため
    // 確認は無い(確認が要る場面はP10/A-dの対象で、ここには無い)。fromHistory(戻る由来)はSurfaceの段を
    // 既に台帳が外しているので、ここでは段を外す呼び出しをしない(他のexit:'edit'実装と同じ型)
    _exitEditMode(opts = {}) {
        if (!this.editMode) return;
        if (!opts.fromHistory) this.app._surface().close('dashboard-edit', {});
        this.editMode = false;
        this.render();
    }

    // イシュー#521 X2: 外した時は UndoToast で「元に戻す」を出す。押すと元の位置へ、大きさ・設定もそのまま戻す
    // (1段だけ。記事のブロック削除の Undo と同じ考え方)。
    async _removeWidget(uid) {
        if (!uid) return;
        const all = this.getLayout();
        const index = all.findIndex(w => w.uid === uid);
        if (index < 0) return;
        const label = this._labelOfUid(uid);
        this._announce(`「${label}」を外しました。`);
        await this._applyLayout(all.filter(w => w.uid !== uid), { message: `「${label}」を外しました。`, undone: this._undoneText(uid), focusUid: uid });
    }

    _undoneText(uid) { return `「${this._labelOfUid(uid)}」を元に戻しました。`; }

    // 動かした並びを保存する (動かす4つの道の終わり)
    _applyMoved(layout, uid) {
        return this._applyLayout(layout, { message: `「${this._labelOfUid(uid)}」を移動しました。`, undone: this._undoneText(uid), focusUid: uid });
    }

    // --- イシュー#521 X2: 「選んで置く」と ↑↓ ---
    _startPicking(uid) {
        if (!uid || !this._canMove()) return;
        this._picking = uid;
        this.render();
        this._announce(BookshelfDashboard.PICK_GUIDE);
        this._focusGripOf(uid);
    }

    // 選ぶのを黙ってやめる。ほかの画面へ移る時 (app._setBodyView) と、上に面を開く時 (設定・検索・メニュー等) に呼ぶ
    stopPicking() {
        const uid = this._picking;
        if (!uid) return;
        const onGrip = !!document.activeElement?.closest?.('#dashboard-grid .widget-grip');
        this._picking = null;
        this.render();
        if (onGrip) this._focusGripOf(uid); // 面を閉じた時に戻る先を残す
    }

    // 移動先を選んでいる間だけ、案内と［やめる］を知らせと同じ所に出す (イシュー#1205)。描き直しの終わりで今の状態に合わせる
    _syncPickGuide() {
        if (window.overlays) window.overlays.hooks.beforeFace = this._picking ? () => this.stopPicking() : null;
        if (!this._picking) { this._pickGuide?.remove(); this._pickGuide = null; return; }
        if (this._pickGuide?.isConnected) return;
        this._pickGuide = window.toast(BookshelfDashboard.PICK_GUIDE, {
            type: 'info', duration: Infinity, closeButton: false,
            action: { label: 'やめる', onClick: () => this._cancelPicking() },
        });
    }

    _cancelPicking() {
        const uid = this._picking;
        if (!uid) return;
        this._picking = null;
        this.render();
        this._announce('移動を取り消しました。');
        this._focusGripOf(uid);
    }

    // to = 「今の並び」での目標位置 (その部品の前に入る。Infinity なら末尾)。
    async _moveWidgetTo(uid, to) {
        const layout = this.getLayout();
        const from = layout.findIndex(w => w.uid === uid);
        if (from < 0) return;
        const idx = from < to ? to - 1 : to; // 取り出した分を引く (_reorderWidgetByIndex は取り出した後の位置)
        await this._reorderWidgetByIndex(uid, Math.min(idx, layout.length - 1));
        this._announceMoved(uid, Math.min(idx, layout.length - 1));
    }

    // ↑↓: 1つ前 / 後ろへ。描画し直した後もフォーカスはつまみに残す (uid は id#index なので新しい位置で探す)
    async _moveWidgetBy(uid, from, delta) {
        const layout = this.getLayout();
        if (!uid || !Number.isFinite(from)) return;
        const to = from + delta;
        if (to < 0 || to >= layout.length) {
            this._announce(delta < 0 ? 'これ以上前へは動かせません。' : 'これ以上後ろへは動かせません。');
            return;
        }
        await this._reorderWidgetByIndex(uid, to);
        this._announceMoved(uid, to);
        this._focusGripAt(to);
    }

    _labelOfUid(uid) {
        const id = String(uid || '').split('#')[0];
        return this._registry[id]?.label || id;
    }

    // 移動の後の読み上げ。toIdx を省いた時は、移した部品を並びから探す (穴へ移した時など)
    _announceMoved(uid, toIdx) {
        const layout = this.getLayout();
        const label = this._labelOfUid(uid);
        let n = toIdx;
        if (!Number.isFinite(n)) {
            n = this._lastMovedIndex;
        }
        if (Number.isFinite(n)) this._announce(`「${label}」を ${n + 1} 番目に移動しました（全 ${layout.length} 件）。`);
    }

    _announce(text) {
        const live = document.getElementById('dashboard-live');
        if (!live) return;
        live.textContent = '';
        // 同じ文でも読み上げ直されるよう、空にしてから次のフレームで入れる
        requestAnimationFrame(() => { live.textContent = text; });
    }

    _focusGripOf(uid) {
        document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"] .widget-grip`)?.focus();
    }

    _focusGripAt(index) {
        document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-index="${index}"] .widget-grip`)?.focus();
    }

    async _changeSpan(uid, span) {
        if (!uid) return;
        const layout = this.getLayout();
        const target = layout.find(w => w.uid === uid);
        if (!target) return;
        target.span = span;
        await this._applyResized(layout, uid);
    }

    _applyResized(layout, uid) {
        return this._applyLayout(layout, { message: `「${this._labelOfUid(uid)}」の大きさを変えました。`, undone: this._undoneText(uid), focusUid: uid });
    }

    // スマホ専用の大きさ ('half'|'full') を変更。PC の span には影響しない。
    async _changeMobileSize(uid, size) {
        if (!uid || (size !== 'half' && size !== 'full')) return;
        const layout = this.getLayout();
        const target = layout.find(w => w.uid === uid);
        if (!target) return;
        target.spanMobile = size;
        await this._applyResized(layout, uid);
    }

    // opts (イシュー#521 X2): insertAt=並びへの挿入位置 (省略=末尾)、holeWidth=穴の幅 (列数。穴の枠から開いた時だけ)。
    // 大きさの欄: 「標準」か、PC は 小/中/大/全幅・スマホは 半分/全幅。穴から開いた時は入らない大きさを選べない。
    _openWidgetPicker(opts = {}) {
        const insertAt = Number.isFinite(opts.insertAt) ? opts.insertAt : null;
        const holeWidth = Number.isFinite(opts.holeWidth) ? opts.holeWidth : null;
        const mobile = this._isMobile();
        // 同一ウィジェットを複数置けるようにするため、全ウィジェットを常に候補にする。
        // 穴から開いた時だけ、穴に入る大きさを持つ部品に絞る
        const candidates = Object.keys(this._registry)
            .filter(id => holeWidth === null || this._sizesFitting(this._registry[id], holeWidth).length > 0);
        const sizeKeys = mobile ? ['half', 'full'] : Object.keys(BookshelfDashboard.SIZE_COLS);
        const sizeLabel = (k) => mobile ? BookshelfDashboard.MOBILE_SIZE_LABEL[k] : BookshelfDashboard.SIZE_LABEL[k];
        const sizeFits = (k) => holeWidth === null || (mobile ? k === 'half' : BookshelfDashboard.SIZE_COLS[k] <= holeWidth);
        // 部品がその大きさを選べるか (スマホの半分/全幅は見出し以外どれでも選べる)
        const entryHas = (entry, k) => mobile ? (k === 'full' || !entry.heading) : (entry.allowedSizes || []).includes(k);
        const initialSize = (holeWidth !== null && mobile) ? 'half' : 'auto';

        // 既存があれば撤去
        document.getElementById('widget-picker-overlay')?.remove();

        const overlay = document.createElement('div');
        overlay.id = 'widget-picker-overlay';
        overlay.className = 'widget-picker-overlay';
        // data-icon-value: 絵のファイルが後から届いた時に renderIcon が差し替える目印 (無いと字の代わりのまま残る)
        const ico = (n) => { const v = this._registry[n].icon || 'layout-dashboard'; return `<span class="wpi-icon" data-icon-value="${BookshelfEscape.escapeHtml(v)}" data-icon-size="20">${window.renderIcon(v, { size: 20 })}</span>`; };
        overlay.innerHTML = `
            <div class="widget-picker-backdrop"></div>
            <div class="widget-picker-panel" role="dialog" aria-modal="true" aria-label="ウィジェットを追加">
                <div class="widget-picker-head">
                    <span>${holeWidth !== null ? 'この空きに追加' : 'ウィジェットを追加'}</span>
                    <button type="button" class="widget-picker-close" title="閉じる">${window.renderIcon('x', { size: 16 })}</button>
                </div>
                <div class="widget-picker-sizes" role="radiogroup" aria-label="大きさ">
                    <span class="wps-label">大きさ</span>
                    ${['auto', ...sizeKeys].map(k => `
                        <button type="button" class="wps-btn" role="radio" data-size="${k}" aria-checked="${k === initialSize}"${sizeFits(k) || k === 'auto' ? '' : ' disabled'}>${k === 'auto' ? '標準' : sizeLabel(k)}</button>`).join('')}
                </div>
                <div class="widget-picker-grid">
                    ${candidates.map(id => `
                        <button type="button" class="widget-picker-item" data-wid="${id}">
                            ${ico(id)}
                            <span class="wpi-label">${BookshelfEscape.escapeHtml(this._registry[id].label)}</span>
                        </button>`).join('')}
                </div>
                <p class="widget-picker-note" role="status"></p>
            </div>`;
        document.body.appendChild(overlay);

        // 重なり管理役 (イシュー#367 step5): 一時的な面として載せる (閉じると DOM ごと消す・旧 z-index 1100 は撤去)。
        // 全画面の重ね (inset 0) なので、保存の失敗・未保存の帯が出ている間は帯の下から始める (belowNotice・イシュー#671)。
        // どの幅でも履歴に段を積む (イシュー#911・#1112)＝戻るで面だけ閉じる。×・枠外・Esc は管理役の close が段も外す
        const close = () => {
            if (!overlay.isConnected) return; // 管理役の onClose 経由と二重に呼ばれても 1 回だけ
            overlay.remove(); document.removeEventListener('keydown', onKey);
            if (window.overlays) window.overlays.close('widget-picker-overlay', { reason: 'button' });
        };
        // role=dialog aria-modal=true の面＝開いている間は背後を止め (trap)、最初の行き先は見えている最初の部品 (#935)。
        // 枠外は面の中の背幕が受けるので inert の影響を受けない
        if (window.overlays) this._histOverlays().open(overlay, {
            kind: 'popover', hist: true, showClass: null, size: 'none', belowNotice: true, trap: true,
            focus: (el) => [...el.querySelectorAll('.widget-picker-item')].find(b => !b.classList.contains('is-unfit') && b.getClientRects().length) || null,
            onClose: () => close(),
        });
        const onKey = (e) => { if (window.Surface.isEsc(e)) close(); };
        document.addEventListener('keydown', onKey);
        overlay.querySelector('.widget-picker-backdrop').addEventListener('click', close);
        overlay.querySelector('.widget-picker-close').addEventListener('click', close);
        // 大きさの欄: 選んだ大きさを持たない部品は隠す (.is-unfit。.widget-picker-item は display:flex
        // なので [hidden] ではなくクラスで隠す＝docs/ui-standards/implementation.md の [hidden] の罠)
        let chosen = initialSize;
        const applySize = () => {
            overlay.querySelectorAll('.wps-btn').forEach(b => b.setAttribute('aria-checked', String(b.dataset.size === chosen)));
            overlay.querySelectorAll('.widget-picker-item').forEach(btn => {
                const entry = this._registry[btn.dataset.wid];
                btn.classList.toggle('is-unfit', chosen !== 'auto' && !entryHas(entry, chosen));
            });
            overlay.querySelector('.widget-picker-note').textContent = overlay.querySelector('.widget-picker-item.is-unfit') ? 'この大きさで置けないウィジェットは、出していません。' : '';
        };
        overlay.querySelectorAll('.wps-btn').forEach(b => b.addEventListener('click', () => {
            if (b.disabled) return;
            chosen = b.dataset.size;
            applySize();
        }));
        applySize();
        overlay.querySelectorAll('.widget-picker-item').forEach(btn => {
            btn.addEventListener('click', () => {
                const newId = btn.dataset.wid;
                const entry = this._registry[newId];
                if (!entry) return;
                const item = { id: newId, span: entry.defaultSpan };
                if (mobile) {
                    if (chosen === 'half' || chosen === 'full') item.spanMobile = chosen;
                } else if (chosen !== 'auto') {
                    item.span = BookshelfDashboard.SIZE_COLS[chosen];
                } else if (holeWidth !== null && item.span > holeWidth) {
                    // 「標準」のままでは穴に入らない時は、入る中で最大の大きさにする
                    const fit = this._sizesFitting(entry, holeWidth);
                    item.span = BookshelfDashboard.SIZE_COLS[fit[fit.length - 1]];
                }
                const layout = this.getLayout();
                if (insertAt === null) layout.push(item);
                else layout.splice(Math.max(0, Math.min(insertAt, layout.length)), 0, item);
                close();
                // 置いたカードの「…」へ入れる (#935: 面を閉じた後に BODY へ落とさない)
                const at = insertAt === null ? layout.length - 1 : Math.max(0, Math.min(insertAt, layout.length - 1));
                this._applyLayout(layout, { message: `「${entry.label}」を追加しました。`, undone: '前の並びに戻しました。', added: at, always: true }).then(() => {
                    document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-index="${at}"] .widget-menu-btn`)?.focus();
                });
            });
        });
    }

    /** プラグインの api.openWidgetSettings(el) から呼ばれる口 (イシュー#911)。開けたら true */
    openWidgetSettings(uid) {
        return this._openWidgetSettings(uid);
    }

    /**
     * イシュー#911 (ハヘロの決裁 Q1=案A): 置いたウィジェット1つの設定の面。開く処理はここだけ
     * (「…」の「設定」・前の編集モードの「設定」・プラグインの api.openWidgetSettings の3つの入口が呼ぶ)。
     * PC はカードの左端にそろえた小さな面、スマホ (狭い幅) は下から出る面。保存ボタンは無く、欄の値が確定した
     * 時点 (change) で置いたウィジェットの config に書く (Q2=案ア)。開閉は重なり管理役 (Esc・枠外・フォーカスの戻り)。
     */
    _openWidgetSettings(uid) {
        const id = String(uid || '').split('#')[0];
        const entry = this._registry[id];
        const fields = entry ? (entry.settingsFields || []) : [];
        if (!fields.length) return false;
        const row = this.getLayout().find(w => w.uid === uid);
        if (!row) return false;
        // 「…」の操作欄は閉じる (Esc が操作欄の閉じと二重に効かないように)。カードは描き直しで変わるので後で引き直す
        if (this._menuOpen) { this._menuOpen = null; this._removeWidgetMenu(); this.render(); }
        const cardOf = () => document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"]`);
        const card = cardOf();
        if (!card) return false;
        document.getElementById('widget-settings-overlay')?.remove();

        const esc = BookshelfEscape.escapeHtml;
        const config = row.config || {};
        const mobile = this._isMobile();
        const title = `${entry.label}の設定`;
        const fieldHtml = (f, i) => {
            const fid = `wst-f${i}`;
            const help = f.help ? `<p class="wst-help" id="${fid}-help">${esc(f.help)}</p>` : '';
            const err = `<p class="wst-error" id="${fid}-err" role="alert" hidden></p>`;
            const desc = `${f.help ? `${fid}-help ` : ''}${fid}-err`;
            const saved = '<span class="wst-saved" aria-hidden="true" hidden>保存済み</span>'; // 読み上げは commit の _announce
            if (f.type === 'shelves') {
                const chosen = new Set(Array.isArray(config[f.key]) ? config[f.key] : []);
                const items = this._settingsShelves().map(bs => {
                    const k = window.WidgetSettings.shelfKey(bs);
                    const name = bs.isSpecial ? (bs.name || 'すべての本') : this._shelfName(bs);
                    return `<label class="wst-check checkbox-label"><input type="checkbox" data-shelf-key="${esc(k)}"${chosen.has(k) ? ' checked' : ''}><span>${esc(name)}</span></label>`;
                }).join('');
                return `<fieldset class="wst-field" data-key="${esc(f.key)}" aria-describedby="${desc}"><legend class="wst-label">${esc(f.label)}${saved}</legend>${help}<div class="wst-checks">${items}</div>${err}</fieldset>`;
            }
            const val = config[f.key];
            const attrs = f.type === 'number'
                ? `type="number" inputmode="numeric" step="1"${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''}`
                : `type="text" maxlength="${f.maxLength}"`;
            return `<div class="wst-field" data-key="${esc(f.key)}"><label class="wst-label" for="${fid}">${esc(f.label)}${saved}</label>${help}
                <div class="wst-input-row"><input id="${fid}" class="wst-input" ${attrs} value="${val === undefined || val === null ? '' : esc(String(val))}" aria-describedby="${desc}">${f.unit ? `<span class="wst-unit">${esc(f.unit)}</span>` : ''}</div>${err}</div>`;
        };
        const overlay = document.createElement('div');
        overlay.id = 'widget-settings-overlay';
        overlay.className = `widget-settings-overlay${mobile ? ' is-sheet' : ' is-anchored'}`;
        overlay.innerHTML = `
            <div class="widget-settings-backdrop"></div>
            <div class="widget-settings-panel" role="dialog" aria-modal="true" aria-label="${esc(title)}">
                <div class="widget-settings-head">
                    <span class="wst-title">${esc(title)}</span>
                    <button type="button" class="widget-settings-close" title="閉じる" aria-label="閉じる">${window.renderIcon('x', { size: 16 })}</button>
                </div>
                <div class="widget-settings-body">${fields.map(fieldHtml).join('')}</div>
            </div>`;
        document.body.appendChild(overlay);
        const panel = overlay.querySelector('.widget-settings-panel');
        let ro = null;
        if (!mobile) {
            this._placeSettingsPanel(card, panel);
            // 案A (イシュー#926): どのカードの設定かの印 (選んで置く時の枠と同じ outline)。描き直しでも残るよう render が読む
            this._settingsOpen = uid;
            card.classList.add('is-settings-open');
            // イシュー#931 ⑤: 開いている間、カードの描き直し (render の末尾)・カードの高さの変化・window の resize で置き直す
            let raf = 0;
            this._settingsReplace = () => {
                if (raf) return;
                raf = requestAnimationFrame(() => { raf = 0; const c = cardOf(); if (c && overlay.isConnected) this._placeSettingsPanel(c, panel); });
            };
            window.addEventListener('resize', this._settingsReplace);
            const grid = document.getElementById('dashboard-grid');
            if (grid && typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => this._settingsReplace?.()); ro.observe(grid); }
        }
        // イシュー#941: 狭い幅の下から出る面は、キーボードが出ている間はキーボードの上に載せる (共通の口 viewport.watchKeyboard)。
        // 上の余白は 48px と帯 (保存の失敗・未保存の帯で面の上端が下がった分) の下端の大きい方。帯は開いた後にも出る＝外枠を渡して測り直す (イシュー#1053)。入れている欄は面の中で送って見せる
        let kbOff = null;
        if (mobile && window.viewport?.watchKeyboard) {
            overlay.setAttribute('data-kb-aware', '');
            kbOff = window.viewport.watchKeyboard((kb) => {
                if (!overlay.isConnected) return;
                const topLimit = Math.max(kb.visTop + 48, overlay.getBoundingClientRect().top);
                overlay.style.setProperty('--kb-inset', `${kb.inset}px`);
                overlay.style.setProperty('--kb-max-h', `${Math.max(120, Math.round(kb.visBottom - topLimit))}px`);
                overlay.toggleAttribute('data-kb-open', kb.open);
                // 送るのはキーボードの有無を問わない: Android は配置の画面ごと縮む (open にならない) ので、窓の resize で送る
                const el = document.activeElement;
                if (el && panel.contains(el) && el.matches('input, textarea')) el.scrollIntoView({ block: 'nearest' });
            }, { box: overlay });
        }
        // イシュー#941 論点ロ: 打ったまま閉じた欄 (change がまだ来ていない) を、閉じる前に確定して保存する。どの道 (Esc・戻る・×・枠外) でも close を通る
        const flushers = [];
        // 保存先へ送れていない間 (状態バーに保存の失敗の行が在る間) は「保存済み」を隠す印。記事のひとことの欄と同じ条件
        const bar = document.getElementById('app-status-bar');
        const markUnsent = () => overlay.classList.toggle('is-unsent', !!bar?.querySelector('[data-sync-failure]'));
        const unsentWatch = new MutationObserver(markUnsent);
        if (bar) unsentWatch.observe(bar, { childList: true, subtree: true });
        markUnsent();

        const close = () => {
            if (!overlay.isConnected) return;
            flushers.forEach((f) => f());
            unsentWatch.disconnect();
            kbOff?.(); kbOff = null;
            overlay.remove();
            // イシュー#931 ⑥: 置き直しの口と、面のために足した余白を外す (位置はブラウザが詰める)
            if (this._settingsReplace) { window.removeEventListener('resize', this._settingsReplace); this._settingsReplace = null; }
            ro?.disconnect();
            this._removeSettingsSpacer();
            this._settingsOpen = null;
            document.querySelectorAll('#dashboard-grid .dashboard-widget.is-settings-open').forEach(c => c.classList.remove('is-settings-open'));
            document.removeEventListener('keydown', onKey, true);
            if (window.overlays) window.overlays.close('widget-settings-overlay', { reason: 'button' });
            // フォーカスは開いた元へ (描き直しでカードが変わるので uid で引き直す)。「…」が無い前の編集モードは「設定」へ
            const c = cardOf();
            (c?.querySelector('.widget-menu-btn') || c?.querySelector('.widget-settings-btn'))?.focus();
        };
        // どの幅でも履歴に段を積む (「ウィジェットを追加」の面と同じ形・イシュー#911・#1112)＝戻るで面だけ閉じ、URL と下の画面は残る
        // role=dialog aria-modal=true の面＝開いている間は背後を止める (trap・#935)。最初の行き先は今のまま (最初の欄)
        if (window.overlays) this._histOverlays().open(overlay, { kind: 'popover', hist: true, showClass: null, size: 'none', belowNotice: true, trap: true, onClose: () => close() });
        // capture で先に取る: 下の層 (操作欄・前の編集モード) の Esc に届かせない
        const onKey = (e) => {
            if (!window.Surface.isEsc(e)) return;
            e.preventDefault(); e.stopPropagation();
            close();
        };
        document.addEventListener('keydown', onKey, true);
        overlay.querySelector('.widget-settings-backdrop').addEventListener('click', close);
        overlay.querySelector('.widget-settings-close').addEventListener('click', close);

        const shelfKeys = () => this._settingsShelves().map(bs => window.WidgetSettings.shelfKey(bs));
        overlay.querySelectorAll('.wst-field').forEach(el => {
            const f = fields.find(x => x.key === el.dataset.key);
            const errEl = el.querySelector('.wst-error');
            const savedEl = el.querySelector('.wst-saved');
            let edits = 0; // 保存が終わる前に次を打った時は、前の分の「保存済み」を出さない
            const touched = () => { savedEl.hidden = true; return ++edits; };
            el.addEventListener('input', touched);
            const commit = (raw) => {
                const mine = touched();
                const r = window.WidgetSettings.checkValue(f, raw, { shelfKeys: shelfKeys() });
                errEl.hidden = r.ok; errEl.textContent = r.ok ? '' : r.error;
                if (!r.ok) return;
                this._saveWidgetConfig(uid, { [f.key]: r.value }).then(ok => {
                    if (!ok) return;
                    this._announce(`${title}を変えました。`);
                    if (mine === edits && this.app._isSyncReady() && !window.SyncConfigManager.conflict()) savedEl.hidden = false;
                });
            };
            if (f.type === 'shelves') {
                el.addEventListener('change', () => commit([...el.querySelectorAll('input[type=checkbox]:checked')].map(c => c.dataset.shelfKey)));
            } else {
                const inp = el.querySelector('input');
                let last = inp.value; // 最後に確定した値 (同じ値を二度保存しない)
                inp.addEventListener('change', (e) => { if (e.target.value === last) return; last = e.target.value; commit(last); });
                flushers.push(() => { if (inp.value !== last) { last = inp.value; commit(last); } });
            }
        });
        panel.querySelector('input')?.focus();
        return true;
    }

    // 設定の面の PC の置き場 (イシュー#926 Q1=案A・#931 で1つの決まりにした): 面はいつもカードのすぐ下 (間 8px・左端をカードにそろえる)。
    // 左右の範囲はカードの上にある縦に動く箱 (ホームの #view-main) の内側 8px＝右の詳細の欄・左ナビへ出ない。はみ出す時だけ左へ寄せる。
    // 下に入らない時は足りない分だけその箱を動かして空きを作る。動かせる残りが足りない (ホームの末尾のカード) 時は、
    // 開いている間だけ箱の末尾に余白 (aria-hidden) を足してから動かす。横・上へは出さない＝カードの中身にも詳細の欄にも重ならない
    _placeSettingsPanel(card, panel) {
        const m = 8;
        const box = this._scrollBoxOf(card);
        const vh = window.innerHeight;
        const h = panel.offsetHeight;
        let c = card.getBoundingClientRect();
        if (box) {
            // 余白は箱の末尾に1つだけ置き、毎回、要る分の高さに付け替える (外して足し直すと scrollTop が古いまま読めて二重に足す)
            let sp = box.querySelector(':scope > .widget-settings-spacer');
            if (!sp) {
                sp = document.createElement('div');
                sp.className = 'widget-settings-spacer';
                sp.setAttribute('aria-hidden', 'true');
                sp.style.cssText = 'flex: 0 0 auto; height: 0px';
            }
            box.appendChild(sp); // 末尾へ (描き直しで後ろに物が足されても末尾に保つ)
            const br = box.getBoundingClientRect();
            const need = c.bottom + m + h - (vh - m);
            const top = need > 0 ? box.scrollTop + need : box.scrollTop;
            // 余白の無い中身の末尾 (箱の中の座標)。足りない分だけ余白にする
            const end = sp.getBoundingClientRect().top - br.top + box.scrollTop + (parseFloat(getComputedStyle(box).paddingBottom) || 0);
            sp.style.height = `${Math.max(0, Math.ceil(top + box.clientHeight - end))}px`;
            if (need > 0) box.scrollTo({ top, behavior: 'instant' });
            c = card.getBoundingClientRect();
        }
        const r = box ? box.getBoundingClientRect() : { left: 0, right: document.documentElement.clientWidth };
        const lo = Math.max(r.left, 0) + m, hi = Math.min(r.right, document.documentElement.clientWidth) - m;
        const w = Math.min(panel.offsetWidth, hi - lo);
        const left = Math.max(lo, Math.min(c.left, hi - w));
        panel.style.left = `${Math.round(left)}px`;
        panel.style.top = `${Math.round(c.bottom + m)}px`;
    }

    // カードから上へたどって最初の縦に動く箱 (今は #view-main)。無ければ null
    _scrollBoxOf(el) {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            const oy = getComputedStyle(p).overflowY;
            if (oy === 'auto' || oy === 'scroll') return p;
        }
        return null;
    }

    _removeSettingsSpacer() {
        document.querySelectorAll('.widget-settings-spacer').forEach(e => e.remove());
    }

    // 設定の面で選べる本棚 (左の木と同じ順)
    _settingsShelves() {
        const app = this.app;
        return (typeof app._bookshelvesInTreeOrder === 'function') ? app._bookshelvesInTreeOrder() : (app.userData?.bookshelves || []).slice();
    }

    _shelfName(bs) {
        const bm = this.app.bookshelfManager;
        if (bm && typeof bm.getShelfLabel === 'function') {
            const label = bm.getShelfLabel(bs);
            if (label) return label;
        }
        return bs.name || '';
    }

    /**
     * イシュー#911: 置いたウィジェット1つの config に書いて保存し、描き直す。uid (id#番号) は並びの派生値なので、
     * 書く直前に今の並びでその番号の行が同じ id かを確かめる (並べ替え・外すで行が変わっていたら書かない)。
     */
    async _saveWidgetConfig(uid, partial) {
        const [id, n] = String(uid || '').split('#');
        const layout = this.getLayout();
        const row = layout[Number(n)];
        if (!row || row.id !== id) {
            console.warn(`[dashboard] widget "${uid}" の行が変わったので設定を書きません`);
            return false;
        }
        row.config = { ...(row.config || {}), ...partial };
        this._dropUndo(); // 前の操作を元に戻すと、変えた設定ごと戻ってしまう
        await this.saveLayout(layout);
        this.render();
        return true;
    }

    // ==================== ウィジェット実装 ====================


    _bigNumber(host, value, sub) {
        host.innerHTML = `
            <div class="widget-big-number">
                <span class="bn-value">${value}</span>
                ${sub ? `<span class="bn-sub">${BookshelfEscape.escapeHtml(sub)}</span>` : ''}
            </div>
        `;
    }

    /**
     * 見出しウィジェット。編集モードではテキスト入力、表示モードでは大きな見出し。
     */
    _renderHeading(host, app, config) {
        const text = (config && config.text) || '見出し';
        if (this.editMode) {
            host.innerHTML = `<input class="widget-heading-input" type="text" placeholder="見出しテキスト">`;
            const input = host.querySelector('.widget-heading-input');
            input.value = text;
            input.addEventListener('change', () => {
                const card = host.closest('.dashboard-widget');
                this._dropUndo();
                this._setWidgetConfig(card, { text: input.value });
            });
            // クリックで詳細遷移などを防ぐ
            input.addEventListener('click', (e) => e.stopPropagation());
        } else {
            host.innerHTML = `<div class="widget-heading-text">${BookshelfEscape.escapeHtml(text)}</div>`;
        }
    }

    /**
     * カードに対応する layout エントリの config を更新して保存 (再描画はしない)。
     * 返り値は保存の Promise<boolean> (カードと行が合わない→false・保存が例外→false)。
     * 見出しの欄はこれを待たずに呼ぶ。プラグインの api.setWidgetConfig (イシュー#986) は待って結果を返す。
     */
    _setWidgetConfig(card, partial) {
        if (!card) return Promise.resolve(false);
        const uid = card.dataset.widgetId;
        const [id, n] = String(uid || '').split('#');
        const layout = this.getLayout();
        if (!layout[Number(n)] || layout[Number(n)].id !== id) return Promise.resolve(false);
        layout[Number(n)].config = { ...(layout[Number(n)].config || {}), ...partial };
        const saving = this.saveLayout(layout);
        this._checkUndo();
        return saving.then(() => true, (e) => { console.warn('[dashboard] _setWidgetConfig: 保存できませんでした', e); return false; });
    }

    _renderCounterTotal(host, app) {
        const n = (app.books || []).length;
        this._bigNumber(host, n.toLocaleString(), '冊');
    }

    _renderCounterShelves(host, app) {
        const n = (app.userData?.bookshelves || []).filter(b => !b.isSpecial).length;
        this._bigNumber(host, n.toLocaleString(), '棚');
    }

    _renderCounterThisMonth(host, app) {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
        const n = (app.books || []).filter(b => (Number(b.addedDate) || 0) >= start).length;
        this._bigNumber(host, n.toLocaleString(), '冊');
    }

    _renderCounterUnrated(host, app) {
        const notes = app.userData?.notes || {};
        const n = (app.books || []).filter(b => !notes[b.asin]?.rating).length;
        this._bigNumber(host, n.toLocaleString(), '冊');
    }

    /**
     * 本をこのアプリに入れた日 (addedDate) の新しい順に並べた新しい配列 (イシュー#1188・ADR-282)。
     * 取り込みは1冊ずつ時刻を取るので、1回の取り込みの中でも時刻が少しずつ違う。1つ前の本との差が ADDED_TOGETHER_MS 以内で
     * 続く本を「一緒に入れた本」とみなし、その中は購入日 (acquiredTime) の新しい順にする。日付が無い・読めない本は 0 = 一番古い扱い。
     */
    static byAddedDate(books) {
        const ms = (v) => Number(v) || 0;
        const groups = [];
        let prev = null;
        for (const book of (books || []).slice().sort((a, b) => ms(b.addedDate) - ms(a.addedDate))) {
            const at = ms(book.addedDate);
            if (prev !== null && prev - at <= BookshelfDashboard.ADDED_TOGETHER_MS) groups[groups.length - 1].push(book);
            else groups.push([book]);
            prev = at;
        }
        return groups.flatMap((g) => g.sort((a, b) => ms(b.acquiredTime) - ms(a.acquiredTime)));
    }

    _renderRecentBooks(host, app, config) {
        // 幅がいくつでも overflow-x:auto で埋まるよう常に溢れる件数を取る (U-8)。
        // 実測ピッチ88px(cell80px+gap8px)基準、xl(span12)・左右ペイン畳み・5120px幅でも埋まる件数
        const limit = (config && config.limit) || 80;
        const sorted = BookshelfDashboard.byAddedDate(app.books).slice(0, limit);
        if (sorted.length === 0) {
            host.innerHTML = '<p style="color:var(--muted);">最近追加された本はありません。</p>';
            return;
        }
        const cellOpts = {
            hasCoverImage: (b) => app.bookManager.hasCoverImage(b),
            getProductImageUrl: (b) => app.bookManager.getProductImageUrl(b),
        };
        host.innerHTML = `
            <div class="widget-book-row">
                ${sorted.map(b => BookList.recentCellHtml(b, cellOpts)).join('')}
            </div>
        `;
        host.querySelectorAll('[data-asin]').forEach(btn => {
            btn.addEventListener('click', () => {
                const book = app.books.find(b => b.asin === btn.dataset.asin);
                if (!book) return;
                if (window.PaletteRecent) window.PaletteRecent.record('book', book.asin);
                app.showBookDetail(book, false);
            });
        });
        this._rove(host.querySelector('.widget-book-row'), '.widget-book-cell', 'asin');
    }

    _renderTodayPick(host, app) {
        const books = app.books || [];
        if (books.length === 0) {
            host.innerHTML = '<p style="color:var(--muted);">蔵書がありません。</p>';
            return;
        }
        // 日付ベースの決定論的ランダム (1日同じ本)
        const today = new Date();
        const seed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
        const pick = books[seed % books.length];
        host.innerHTML = `
            <button type="button" class="widget-today-pick" data-asin="${BookshelfEscape.escapeHtml(pick.asin)}">
                ${app.bookManager.hasCoverImage(pick)
                    ? `<img src="${BookshelfEscape.escapeHtml(app.bookManager.getProductImageUrl(pick))}" alt="" data-cover-fallback="">`
                    : `<div class="widget-today-pick-placeholder">${window.renderIcon('book-open', { size: 32 })}</div>`}
                <div class="widget-today-pick-title">${BookshelfEscape.escapeHtml(pick.title)}</div>
                <div class="widget-today-pick-author">${BookshelfEscape.escapeHtml(pick.authors || '')}</div>
            </button>
        `;
        const btn = host.querySelector('[data-asin]');
        btn?.addEventListener('click', () => {
            if (window.PaletteRecent) window.PaletteRecent.record('book', pick.asin);
            app.showBookDetail(pick, false);
        });
    }

    _renderBookshelfHighlights(host, app, config) {
        // 並び順は左ペインツリーと同じ (ALL 先頭 → ルート配列順 → 子孫を深さ優先)。
        // 旧実装はフラット配列順だったため、親子のある本棚でツリーと順序が食い違っていた。
        const ordered = (typeof app._bookshelvesInTreeOrder === 'function')
            ? app._bookshelvesInTreeOrder()
            : (app.userData?.bookshelves || []).slice();
        // イシュー#911: 設定で選んだ本棚だけを木の順で出す (無い・空は全部＝今までの動き)。
        // 選んだ本棚が1つも残っていない時は、黙って全部に戻さず案内と「設定」を出す
        const selected = Array.isArray(config && config.shelves) ? config.shelves : [];
        const picked = window.WidgetSettings ? window.WidgetSettings.pickShelves(selected, ordered) : { list: ordered, missing: false };
        if (picked.missing) {
            host.innerHTML = `<div class="widget-hl-missing"><p class="widget-empty-text">選んだ本棚が見つかりません。消したか、別の端末で変えた可能性があります。</p>
                <button type="button" class="btn btn-small btn-secondary widget-hl-settings">出す本棚を選ぶ</button></div>`;
            host.querySelector('.widget-hl-settings').addEventListener('click', (e) => {
                e.stopPropagation();
                this._openWidgetSettings(host.closest('.dashboard-widget')?.dataset.widgetId);
            });
            return;
        }
        const filtered = selected.length > 0;
        const hasAll = filtered || ordered.some(b => b.isSpecial);
        const showImages = !!app.showImagesInOverview;
        const textOnlyClass = showImages ? '' : 'text-only';
        // イシュー#575: 表紙の本引き用 asin→本 の Map を描画1回につき1回だけ作る (キャッシュしない=
        // 古い値が残らない)。asin 重複時は find と同じく最初の本を残す。
        const bookByAsin = new Map();
        for (const b of (app.books || [])) if (!bookByAsin.has(b.asin)) bookByAsin.set(b.asin, b);
        const cards = [];
        // 実データに特殊本棚(ALL)が無い場合は擬似 ALL を先頭に合成 (本棚ヘッダーと表示を揃える)
        if (!hasAll) {
            const synthAll = { id: 'all', name: 'すべての本', isSpecial: true, iconName: 'library', description: '', books: [] };
            cards.push(app._renderBookshelfCard(synthAll, textOnlyClass, bookByAsin));
        }
        if (ordered.length === 0 && cards.length === 0) {
            host.innerHTML = '<p style="color:var(--muted);">本棚管理で本棚を作ると、ここに並びます。</p>';
            return;
        }
        for (const bs of picked.list) cards.push(app._renderBookshelfCard(bs, textOnlyClass, bookByAsin));
        host.innerHTML = `<div class="widget-bookshelves-grid" id="widget-bookshelves-grid-host"></div>`;
        const gridHost = host.querySelector('#widget-bookshelves-grid-host');
        gridHost.innerHTML = cards.join('');
        requestAnimationFrame(() => { if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(gridHost); }); // イシュー#746 (T1)
        // バインド (既存の _bindBookshelfOverviewEvents を流用)
        if (typeof app._bindBookshelfOverviewEvents === 'function') {
            app._bindBookshelfOverviewEvents(gridHost);
        }
        this._rove(gridHost, '.bookshelf-preview', 'bookshelfId'); // Enter は上の口が先に受ける
    }

    _renderReadingStats(host, app) {
        // 読書統計 (旧 reading-stats プラグインを既定機能化):
        //   蔵書数 / 購入した年 / 評価分布 / 本棚別 Top5 を 1 ウィジェットに集約。
        const books = app.books || [];
        const notes = app.userData?.notes || {};
        const shelves = (app.userData?.bookshelves || []);

        // 購入した年
        const yearCounts = new Map();
        for (const b of books) {
            const ts = Number(b.acquiredTime);
            if (!Number.isFinite(ts)) continue;
            const y = new Date(ts).getFullYear();
            if (Number.isFinite(y)) yearCounts.set(y, (yearCounts.get(y) || 0) + 1);
        }
        const years = [...yearCounts.entries()].sort((a, b) => a[0] - b[0]);
        const maxYear = years.reduce((m, [, v]) => Math.max(m, v), 0) || 1;

        // 評価分布 (0=未評価)
        const ratings = [0, 0, 0, 0, 0, 0];
        for (const b of books) {
            const r = notes[b.asin]?.rating;
            ratings[(Number.isInteger(r) && r >= 1 && r <= 5) ? r : 0]++;
        }
        const maxRating = Math.max(...ratings) || 1;

        // 本棚別 Top5 (特殊本棚 ALL は除外)
        const shelfTop = shelves.filter(s => !s.isSpecial)
            .map(s => ({ name: s.name, shelf: s, count: app.shelfVisibleAsins(s).length })) // 見える本だけ数える (イシュー#670)
            .sort((a, b) => b.count - a.count).slice(0, 5);

        const esc = (s) => BookshelfEscape.escapeHtml(s);
        const bar = (w, cls) => `<div class="rs-track"><div class="rs-fill ${cls}" style="width:${w}%"></div></div>`;
        host.innerHTML = `
            <div class="widget-reading-stats">
                <div class="rs-total">蔵書 <strong>${books.length.toLocaleString()}</strong> 冊</div>
                <div class="rs-block">
                    <div class="rs-h">購入した年</div>
                    ${years.length ? years.map(([y, c]) => `
                        <div class="rs-row"><span class="rs-k">${y}</span>${bar((c / maxYear * 100).toFixed(1), 'rs-y')}<span class="rs-v">${c}</span></div>
                    `).join('') : '<div class="rs-empty">取得日データなし</div>'}
                </div>
                <div class="rs-block">
                    <div class="rs-h">評価分布</div>
                    ${[5, 4, 3, 2, 1, 0].map(r => `
                        <div class="rs-row"><span class="rs-k">${r === 0 ? '未評価' : '★' + r}</span>${bar((ratings[r] / maxRating * 100).toFixed(1), 'rs-r')}<span class="rs-v">${ratings[r]}</span></div>
                    `).join('')}
                </div>
                <div class="rs-block">
                    <div class="rs-h">本棚別 Top5</div>
                    ${shelfTop.length ? `<ul class="rs-shelves">${shelfTop.map(s =>
                        `<li><span>${(window.BookshelfUI && window.BookshelfUI.shelfPathHtml && app.bookshelfManager) ? window.BookshelfUI.shelfPathHtml(app.bookshelfManager, s.shelf) : esc(s.name)}</span><strong>${s.count}</strong></li>`).join('')}</ul>`
                        : '<div class="rs-empty">ユーザ本棚なし</div>'}
                </div>
            </div>
        `;
        requestAnimationFrame(() => { if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(host); }); // イシュー#746 (T1)
    }
}

window.BookshelfDashboard = BookshelfDashboard;
