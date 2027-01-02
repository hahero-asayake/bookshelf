// 本の詳細画面 (js/screens/book-detail.js)
// イシュー#542 (U8b): bookshelf.js の VirtualBookshelf が持っていた本の詳細(右ペイン・モバイルの
// 本モーダル)専用メソッド15個(開く・閉じる・ナビゲーション5 + セクション順序並び替え3 +
// 短文メモ自動保存ハンドラ1 + 長文メモ(アプリ内エディタ)の開閉6 = 15。範囲の確定は
// docs/char/u8b-step1-scope.md §1) を、ここへ移した(移動のみ・本文は1行も書き換えていない)。
//
// 取り付け方 (Plan A・U7(article-editor.js)/U8a(settings.js)と同じ形・docs/char/u7-step1-scope.md §7参照):
// 下の class 本体に書いたメソッドは、匿名クラスの prototype から記述子を取り出し、
// VirtualBookshelf.prototype へそのまま上書き定義する。class構文のまま(オブジェクトリテラルの
// カンマ区切りに変換しない)なので、各メソッドの見出し・本体は元のbookshelf.jsと一字一句同じ。
// 呼ばれる時の this は今までと同じ VirtualBookshelf インスタンスを指す
// (window.bookshelf.showBookDetail(...) などは無変更で動く・テストの直接呼び出し・
// plugin-api.jsからの呼び出しも同様)。
//
// 名前についての注記(②指摘2026-11-13・#542 step2):
//  - closeModal は名前が汎用的だが、中身は本の詳細モーダルを閉じる専用の処理(他画面のモーダルは
//    各画面がそれぞれ別の _closeXxxModal を持つ)。呼び出し元(bookshelf.js側に残る
//    removeFromBookshelf/excludeBook/deleteBook/saveBookChanges等、ドメイン操作完了後の後始末)
//    からthis.closeModal()で呼ばれるが、Plan Aでは定義ファイルに関わらず同じ関数を指すため無変更で動く。
//
// 依存一覧(足場・docs/char/u8b-step1-scope.md §2/§3を参照。次の段=クラス化・注入の材料。今回はしない):
//  - VirtualBookshelf 側に残した、本の詳細専用ではないメソッド:
//    saveNote/_toggleAllNoteFlag/saveRating (notesの読み書き本体・saveNoteはarticle-editor.jsの
//    本棚ブロックの短文メモ欄からも呼ばれる共有の書き込み窓口)
//    generateStarRating/_starWidgetHtml/_applyRatingEverywhere/_getStarVisibility/_getStarOverlay/
//    _getMemoVisibility/_setDisplaySetting (一覧カードの表示設定・描画と共用)
//    _dupAsinInfo (一覧カードの重複ASIN判定と共用)
//    openOrCreateBookMemo (長文メモの入口の本体。アプリ内エディタ/Obsidian/システムの3分岐のうち
//    後者2つはメモファイル書き込み・clipboard書き込み・obsidian://リンク生成というドメイン/
//    ファイルI/O処理そのもので画面描画を伴わないため、U7で一旦bookshelf.js残留とされていた
//    判断をここで確定。本の詳細側のボタンハンドラ(showBookDetail内)からthis.openOrCreateBookMemo()
//    で呼ぶ。アプリ内エディタに分岐した場合に呼ばれる_openBookMemoInAppEditor等6件は、
//    実測で「本の詳細からしか開かない」と確認できたためbook-detail.js側に含めた)
//    _openMdEditor/_mdeToolbarConfig/_mdeApplyToolbarLabels/_mdeToggleHeadingMenu/
//    _mdeCloseHeadingMenu/_mdeCurrentHeadingLevel/_mdeApplyHeadingLevel/_mdeDestroyEditor/
//    _ensureEasyMDELoaded/_mountFsHeader (長文メモの共通Markdownエディタ部品。U7で既に
//    記事の文章ブロック全画面とも共用と確定済み・article-editor.js:1164が_openMdEditorを呼ぶ)
//  - nav/overlay/Surfaceの共通基盤(画面ではない・bookshelf.js側に残る・今回は移さない):
//    setupEventListeners/_isHistMobile/_formSnapOf/_formSnapTake/_formBackGuard/
//    _navReopen/_navOnLanded/_overlays/_modalHistPush/_defineSurfaces/_surface/_modalHistPop/
//    _applyRoute/_syncRightPane/_closeOverlayFacesSilently/_navigateFromUi 等。_navReopenのマップに
//    'book-memo-modal': () => this._reopenBookMemo(st.asin) のように、移動後の名前を呼ぶ行があるが、
//    Plan Aではthis.経由なのでファイルを移しても無変更で動く
//  - 本棚・本のドメイン操作(bookshelf.js側に残る・showBookDetailのボタンから呼ぶ):
//    addBookToBookshelf/removeFromBookshelf/excludeBook
//  - VirtualBookshelf 側の状態・入れ物(thisのまま読む): this.userData(notes/bookshelves/settings/
//    hiddenBooks) / this.bookshelfManager(resolveMemo/resolveRating/getById/getBySlug/setMemo) /
//    this.bookManager(getAmazonUrl/isKindleBook/getKindleReadUrl/hasCoverImage/getProductImageUrl) /
//    this.storage(readBookMemo/writeBookMemo) / this.nav / this.router / this._suppressRouterUpdate /
//    this.pluginAPI(_runDetailSections・_emit) / this.saveUserData()
//  - showBookDetailが持つ状態を、bookshelf.js側の共通基盤が逆に読む箇所(実測・docs/char/u8b-step1-scope.md §3):
//    this._lastDetailBook/this._lastDetailEditMode は showBookDetail内で設定されるが、
//    setupEventListeners内(表示設定変更時の再描画)と_applyRoute内(編集モード保持判定)の2箇所から
//    読まれる。Plan Aでは状態はインスタンス(this)に乗るため、定義ファイルが変わっても影響しない
//  - プラグインとの橋: js/plugin-api.js:389がthis._app.showBookDetail(b)を、
//    js/plugin-api.js:283-284がthis._app._currentBookshelfInternalId()を直接呼ぶ。
//    ファイルを分けても呼び方は変わらないため影響なし
//  - js/nav-state.jsが起動時にwrap(app, 'showBookDetail', ...)・wrap(app, '_closeBookModalDom', ...)で
//    インスタンスの同名プロパティを読んでラップする(nav-state.js:120-128のwrap実装を確認済み)。
//    obj[name]はprototypeチェーンをたどる通常のプロパティアクセスのため、定義ファイルが変わっても影響しない
//  - 他画面からこの一覧の名前を直接読み書きする箇所(bookshelf.js側・js/nav-state.js側に残る・無変更で動く):
//    一覧は docs/char/u8b-step1-scope.md §4 参照

class _BookDetailMethods {
    // 本詳細ペインのセクション順序 (全本共通、settings 永続化)
    // デフォルト: 所属本棚 → 短文メモ → 長文メモ → 基本情報
    _getDetailSectionOrder() {
        const DEFAULT = ['bookshelves', 'short-memo', 'long-memo', 'basic-info'];
        const saved = this.userData?.settings?.detailSectionOrder;
        if (Array.isArray(saved) && saved.length === DEFAULT.length
            && DEFAULT.every(id => saved.includes(id))) {
            return saved.slice();
        }
        return DEFAULT.slice();
    }

    async _saveDetailSectionOrder(order) {
        if (!this.userData.settings) this.userData.settings = {};
        this.userData.settings.detailSectionOrder = order;
        await this.saveUserData();
    }

    // 編集中の節の並び替え (イシュー#337・#1212)。つまみ (.bd-grip) を引くか、押して出るメニューで動かす。
    // 引いたと見るのは 6px 動いてから＝動かさずに離せば click になり、メニューが開く (引いた後の click は js/ui/reorder.js が捨てる)
    _bindDetailSectionReorder(root) {
        const container = root.querySelector('#bd-sections');
        if (!container) return;
        const gripOf = (e) => e.target.closest('.bd-grip');
        // マウスで速く引いても、6px の判定がつまみの外へ逃げないようにする (記事の本棚ブロックのつまみと同じ)
        container.addEventListener('pointerdown', (e) => {
            const grip = gripOf(e);
            if (grip && e.button === 0) { try { grip.setPointerCapture(e.pointerId); } catch (_) { /* 試験の作り物の pointer は捕まえられない */ } }
        });
        this._bindPointerReorder(container, {
            itemSelector: '.bd-section',
            canDrag: (el, e) => !!gripOf(e),
            immediateSelector: '.bd-grip', // css で touch-action: none
            dragClass: 'is-dragging',
            zoneMode: 'index',
            indicatorClass: 'bd-section-drop-indicator',
            // 引いている節は数えない (数えると、下へ引いた時に1つ行き過ぎる)
            computeInsertIndex: (c, cx, cy) => this._computeInsertIndexByY(c, '.bd-section:not(.is-dragging)', cy),
            getKey: (el) => el.dataset.section,
            onDrop: (sectionId, idx) => {
                const el = container.querySelector(`.bd-section[data-section="${sectionId}"]`);
                const others = Array.from(container.querySelectorAll('.bd-section')).filter((x) => x !== el);
                if (el) this._placeDetailSection(container, el, others[idx] || null, { preventScroll: true });
            },
        });
        container.addEventListener('click', (e) => {
            const grip = gripOf(e);
            if (grip) this._openDetailSectionMenu(container, grip);
        });
    }

    /** つまみのメニュー: 上へ移動・下へ移動 (端の節は、動かせない向きを押せない形にする) */
    _openDetailSectionMenu(container, grip) {
        const all = Array.from(container.querySelectorAll('.bd-section'));
        const el = grip.closest('.bd-section'), at = all.indexOf(el);
        this._openShelfActionMenu(grip, {
            id: 'bd-section-menu',
            className: 'tree-node-menu shelf-menu',
            label: grip.getAttribute('aria-label'),
            place: { align: 'start', gap: 4 },
            toggle: true,
            items: [
                { act: 'up', icon: 'arrow-up', label: '上へ移動', off: at <= 0, run: () => this._placeDetailSection(container, el, all[at - 1]) },
                { act: 'down', icon: 'arrow-down', label: '下へ移動', off: at >= all.length - 1, run: () => this._placeDetailSection(container, el, all[at + 2] || null) },
            ],
        });
    }

    // 節を before の前 (null は末尾) に置いて、並びを覚える。詳細の全体は描き直さない (打っている途中の欄を残すため)。
    // 置き直すとつまみのフォーカスが落ちるので、戻す
    _placeDetailSection(container, el, before, focus) {
        container.insertBefore(el, before);
        el.querySelector('.bd-grip').focus(focus);
        return this._saveDetailSectionOrder(Array.from(container.querySelectorAll('.bd-section')).map((s) => s.dataset.section).filter(Boolean));
    }

    _currentBookshelfInternalId() {
        // ホームビューでは「from 文脈」は無い（本棚を開いていない）
        if (document.body.classList.contains('app-view-main')) return null;
        if (!this.currentBookshelf) return null;
        const bs = this.bookshelfManager.getBySlug(this.currentBookshelf);
        // 特殊本棚（all）は notes.json スコープを指すので null を返す
        if (!bs || bs.isSpecial) return null;
        // internalId 欠落データは id (slug) を識別子として使う (getById が id フォールバック対応済み)
        return bs.internalId || bs.id;
    }

    // イシュー#757: 所属本棚を字下げの木で見せるかの切り替え (#742・#746 と同じ形)。ハヘロが iPhone で使って承認するまで残す。
    // 全員を前の形 (チップ) に戻す時は DETAIL_SHELF_TREE_DEFAULT を false にする (1行)。
    // 端末ごと: localStorage 'bookshelf.flag.detailShelfTree' が '0' = 前の形・'1' = 新しい形・それ以外 = 既定。
    _detailShelfTreeOn() {
        const DETAIL_SHELF_TREE_DEFAULT = true;
        try {
            const v = window.localStorage.getItem('bookshelf.flag.detailShelfTree');
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return DETAIL_SHELF_TREE_DEFAULT;
    }

    // 前の形 (チップ) の行の中身 (イシュー#757 で _detailShelvesBodyHtml から字を変えずに移した)。
    _detailShelfChipsHtml(book, isEditMode, contextInternalId) {
        const esc = BookshelfEscape.escapeHtml;
        const contextBookshelf = contextInternalId ? this.bookshelfManager.getById(contextInternalId) : null;
        // 所属本棚 (chips) — 開いている本棚 (context) は色を強調
        const contextSlug = contextBookshelf ? contextBookshelf.id : null;
        const memberBookshelves = (this.userData.bookshelves || [])
            .filter(bs => !bs.isSpecial && Array.isArray(bs.books) && bs.books.includes(book.asin));
        return memberBookshelves.map(bs => {
            const isCtx = contextSlug && bs.id === contextSlug;
            return `
            <span class="bd-chip${isCtx ? ' is-context' : ''}" data-bookshelf-id="${esc(bs.id)}"${isCtx ? ' title="いま開いている本棚"' : ''}>
                <span class="bd-chip-icon" data-icon-value="${(bs.iconName || 'library').replace(/"/g,'&quot;')}">${window.renderIcon(bs.iconName || 'library', { size: 12 })}</span>
                <span>${(window.BookshelfUI && window.BookshelfUI.shelfPathHtml && typeof this.bookshelfManager?.getShelfPath === 'function') ? window.BookshelfUI.shelfPathHtml(this.bookshelfManager, bs) : esc(bs.name)}</span>
                ${isEditMode ? `<button class="bd-chip-remove remove-from-bookshelf" type="button" data-asin="${esc(book.asin)}" data-bookshelf-id="${esc(bs.id)}" title="この本棚から外す">外す</button>` : ''}
            </span>`;
        }).join('');
    }

    // イシュー#757: 木に出す本棚 (所属と、その祖先) を、根は userData.bookshelves の順・子は getChildren の順に並べる。
    // 所属でない祖先 (ADR-008「子⊆親」の違反の写し) も行にする (member: false)。below = その行より下の所属の数 (自分は数えない)。
    _detailShelfTreeNodes(asin) {
        const bm = this.bookshelfManager;
        const key = (s) => s.internalId || s.id;
        const shelves = this.userData.bookshelves || [];
        const members = shelves.filter(bs => !bs.isSpecial && Array.isArray(bs.books) && bs.books.includes(asin));
        const mem = new Set(members.map(key));
        const ancestorsOf = (bs) => bm.getAncestors(key(bs)).filter(a => !a.isSpecial);
        const nodes = new Map();
        for (const m of members) {
            nodes.set(key(m), m);
            for (const a of ancestorsOf(m)) nodes.set(key(a), a);
        }
        const order = shelves.map(key);
        const roots = [...nodes.values()].filter(n => ancestorsOf(n).length === 0)
            .sort((x, y) => order.indexOf(key(x)) - order.indexOf(key(y)));
        const out = [];
        const seen = new Set();
        const walk = (n, depth) => {
            const k = key(n);
            if (seen.has(k)) return 0; // 循環ガード
            seen.add(k);
            const item = { bs: n, depth, member: mem.has(k), below: 0 };
            out.push(item);
            for (const c of bm.getChildren(k).filter(c => nodes.has(key(c)))) {
                item.below += walk(c, depth + 1);
            }
            return item.below + (item.member ? 1 : 0);
        };
        for (const r of roots) walk(r, 0);
        return out;
    }

    // イシュー#757: 開閉の状態 (同じ本の詳細を開いている間だけ覚える・localStorage には置かない)。
    // 無い時・別の本の時は既定から作る＝畳む。本棚の画面から開いた時は、根からその本棚までと、その本棚自身を開く。
    _detailShelfTreeState(asin, contextInternalId) {
        const st = this._detailShelfTree;
        if (st && st.asin === asin) return st;
        const open = new Set();
        const ctx = contextInternalId ? this.bookshelfManager.getById(contextInternalId) : null;
        if (ctx && this._detailShelfTreeNodes(asin).some(n => n.bs === ctx)) {
            this._detailShelfTreeOpenTo(open, ctx);
        }
        this._detailShelfTree = { asin, open };
        return this._detailShelfTree;
    }

    // 本棚 bs の祖先と bs 自身を open に足す (bs の子が1段見える)
    _detailShelfTreeOpenTo(open, bs) {
        const key = (s) => s.internalId || s.id;
        for (const a of this.bookshelfManager.getAncestors(key(bs))) if (!a.isSpecial) open.add(key(a));
        open.add(key(bs));
    }

    // イシュー#757 (#753 案2＋折り畳み): 1行＝本棚1つ。列は [アイコン][名前][開閉の欄][外す(編集だけ)]・字下げは行の padding。
    _detailShelfTreeHtml(book, isEditMode, contextInternalId) {
        const esc = BookshelfEscape.escapeHtml;
        const bm = this.bookshelfManager;
        const key = (s) => s.internalId || s.id;
        const nodes = this._detailShelfTreeNodes(book.asin);
        if (nodes.length === 0) return '';
        const { open } = this._detailShelfTreeState(book.asin, contextInternalId);
        const ctx = contextInternalId ? bm.getById(contextInternalId) : null;
        const pathText = (bs) => (typeof bm.getShelfPath === 'function' ? bm.getShelfPath(bs) : [bs.name]).join(' / ');
        const rows = [];
        let hideBelow = Infinity; // この段より深い行は、畳んだ祖先の下なので出さない
        for (const n of nodes) {
            if (n.depth > hideBelow) continue;
            hideBelow = Infinity;
            const k = key(n.bs);
            const isOpen = n.below > 0 && open.has(k);
            if (n.below > 0 && !isOpen) hideBelow = n.depth;
            const isCtx = !!(ctx && ctx === n.bs);
            const nameEsc = esc(n.bs.name);
            const toggle = n.below > 0
                ? `<button class="bd-tree-toggle" type="button" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="「${nameEsc}」の下の${n.below}つを${isOpen ? '畳む' : '開く'}">${window.renderIcon(isOpen ? 'chevron-down' : 'chevron-right', { size: 14 })}</button>`
                : '<span class="bd-tree-toggle-cell" aria-hidden="true"></span>';
            const remove = !isEditMode ? ''
                : (n.member
                    ? `<button class="btn btn-secondary bd-tree-remove remove-from-bookshelf" type="button" data-asin="${esc(book.asin)}" data-bookshelf-id="${esc(n.bs.id)}" title="「${esc(pathText(n.bs))}」から外す${n.below > 0 ? '（下の段も外れる）' : ''}" aria-label="「${esc(pathText(n.bs))}」から外す${n.below > 0 ? '（下の段も外れる）' : ''}">外す</button>`
                    : '<span class="bd-tree-x-cell" aria-hidden="true"></span>');
            rows.push(`<div class="bd-tree-row${n.member ? '' : ' is-missing'}${isCtx ? ' is-context' : ''}${n.below > 0 ? ' has-kids' : ''}" data-shelf-key="${esc(k)}" data-bookshelf-id="${esc(n.bs.id)}" style="--bd-depth:${n.depth}"${isCtx ? ' title="いま開いている本棚"' : ''}>`
                + `<span class="bd-tree-icon" data-icon-value="${esc(n.bs.iconName || 'library')}">${window.renderIcon(n.bs.iconName || 'library', { size: 12 })}</span>`
                + (isEditMode ? `<span class="bd-tree-name">${nameEsc}</span>`
                    : `<button class="bd-tree-name bd-tree-open" type="button" aria-label="本棚「${nameEsc}」を開く">${nameEsc}</button>`)
                + `${toggle}${remove}</div>`);
        }
        return `<div class="bd-tree${isEditMode ? ' is-edit' : ''}">${rows.join('')}</div>`;
    }

    // イシュー#757: 開閉を押した後、本棚セクションの本体を描き直し、押した行の開閉へフォーカスを戻す。
    _toggleDetailShelfTree(shelfKey) {
        const book = this._lastDetailBook;
        if (!book) return;
        const st = this._detailShelfTreeState(book.asin, this._currentBookshelfInternalId());
        if (st.open.has(shelfKey)) st.open.delete(shelfKey); else st.open.add(shelfKey);
        this._applyDetailShelvesEverywhere([book.asin]);
        const pane = document.querySelector('#book-detail-pane .bd-section[data-section="bookshelves"] .bd-section-body');
        const btn = pane && Array.from(pane.querySelectorAll('.bd-tree-row')).find(r => r.dataset.shelfKey === shelfKey)?.querySelector('.bd-tree-toggle');
        if (btn) btn.focus();
    }

    // 本棚セクションの本体 (所属の行と、編集の形の［本棚に追加］) の HTML (イシュー#620)。
    // 詳細を描く時 (showBookDetail) と、所属が変わった時の書き換え (_applyDetailShelvesEverywhere) の両方がここを通る。
    _detailShelvesBodyHtml(book, isEditMode) {
        const ico = (n, s = 14) => `<span class="h-icon">${window.renderIcon(n, { size: s })}</span>`;
        const esc = BookshelfEscape.escapeHtml;
        const contextInternalId = this._currentBookshelfInternalId();

        // イシュー#757: 所属の見せ方は、字下げの木 (新しい形) か、今のチップ (前の形) か (_detailShelfTreeOn)
        const treeOn = this._detailShelfTreeOn();
        // イシュー#746 (T1): チップの本棚のパスは、描いた後に欄の幅で根の側を省く
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(document); });
        const chipsHtml = treeOn
            ? this._detailShelfTreeHtml(book, isEditMode, contextInternalId)
            : this._detailShelfChipsHtml(book, isEditMode, contextInternalId);

        // 押すと小窓 (_openShelfPicker)。本棚が1つも無い時も、小窓の［本棚を追加］から作れるよう出す (イシュー#1215)
        const addBookshelfHtml = isEditMode
            ? `<button class="btn btn-secondary bd-btn bd-shelf-add" type="button" data-asin="${esc(book.asin)}" aria-expanded="false" aria-controls="bulk-shelf-popover">${ico('library', 16)}本棚に追加</button>`
            : '';

        return `
            <div class="bd-chips-row${treeOn ? ' is-tree' : ''}" id="current-bookshelves-${esc(book.asin)}">
                ${chipsHtml || '<span class="bd-empty-note">どの本棚にも入っていません。</span>'}
            </div>
            ${addBookshelfHtml}
        `;
    }

    // 本棚セクションの［本棚に追加］と［外す］のつなぎ込み (イシュー#620)。詳細を描いた時と、本棚セクションを書き換えた後の両方から呼ぶ。
    _bindDetailShelvesEvents(root) {
        root.querySelector('.bd-shelf-add')?.addEventListener('click', (e) => {
            const { asin } = e.currentTarget.dataset;
            this._openShelfPicker({
                anchor: () => document.querySelector('#book-detail-pane .bd-shelf-add'),
                onPick: (internalId) => this.addBookToBookshelf(asin, internalId),
                align: 'start', // パソコンで、右の列の外 (本の一覧の上) へはみ出さない
            });
        });

        // Remove from bookshelf buttons
        root.querySelectorAll('.remove-from-bookshelf').forEach(button => {
            button.addEventListener('click', (e) => {
                const { asin, bookshelfId } = e.currentTarget.dataset;
                this.removeFromBookshelf(asin, bookshelfId);
            });
        });

        // イシュー#1111 (ADR-268 決定4): 開け閉めは右端の矢印だけ。本棚の名前を押すと、その本棚を開く (左の列で押した時と同じ道)
        root.querySelectorAll('.bd-tree').forEach(tree => {
            tree.addEventListener('click', (e) => {
                const row = e.target.closest('.bd-tree-row');
                if (!row) return;
                if (e.target.closest('.bd-tree-toggle')) { this._toggleDetailShelfTree(row.dataset.shelfKey); return; }
                if (!e.target.closest('.bd-tree-open')) return;
                this._noteRecent('shelf', row.dataset.bookshelfId);
                this.switchBookshelf(row.dataset.bookshelfId);
                if (e.detail === 0) this._focusAfterPalette('shelf'); // キーで押した時 (detail 0) は本の一覧へ
            });
        });
    }

    // ===== 読了日の行 (イシュー#866・題の下の1行) =====
    // 見る: どの本にも出す。値は 日付／不明／なし、出どころは（手で入れた日）（★を付けた日）（手で選んだ）か無し。
    // ボタンはどの状態でも「直す」(イシュー#903)。
    // 直す: その場に fieldset (読了日) で 日付 (type=date・端末の暦 #631)／不明／なし の3択と キャンセル・消す・決定 を出す。
    // 消すは手で入れた日か手で選んだ印 (readMark) が在る時だけ＝★・Kindle の記録から決める自動へ戻す。
    // 書くのは saveReadDate の1か所 (画面から notes を直に書かない)。描き直しは _applyRatingEverywhere と同じ型で
    // この行だけを同じ関数で書き換える (showBookDetail は同じ本・同じモードでは描き直さない #330)。
    _readDateView(book) {
        const NF = (typeof window !== 'undefined') ? window.NoteFields : null;
        if (!NF) return { read: false, hide: true }; // note-fields.js を読まない環境 (単体の一部) では行を出さない
        const note = ((this.userData && this.userData.notes) || {})[book.asin] || {};
        const st = NF.readState(book, note);
        const day = NF.calendarDay(note.readDate);
        // 手で選んだ印は、日付が無い時だけ効く (readState と同じ＝日付が先)
        const mark = day ? null : NF.readMarkValue(note.readMark);
        const manual = !!day || !!mark;
        if (!st.read) return { read: false, ymd: '', source: null, manual, mark };
        let ymd = '';
        if (st.source === 'readDate') ymd = day || '';
        else if (st.source === 'ratedAt') ymd = this.bookManager.acquiredTimeToDateInput(Date.parse(st.readAt));
        return { read: true, ymd, source: st.source, manual, mark };
    }

    _readDateLabel(ymd) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
        return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : '';
    }

    _detailReadDateHtml(book, opt = {}) {
        const esc = (s) => BookshelfEscape.escapeHtml(String(s ?? ''));
        const v = this._readDateView(book);
        if (v.hide) {
            if (this._readDateEditingAsin === book.asin) this._readDateEditingAsin = null;
            return `<div class="bd-readdate" data-asin="${esc(book.asin)}" hidden></div>`;
        }
        const editing = this._readDateEditingAsin === book.asin;
        const err = opt.error ? `<p class="bd-readdate-err" role="alert">${esc(opt.error)}</p>` : '';
        if (editing) {
            // 初めに選ぶのは今の表示の種類 (日付あり→日付・読了で日付無し→不明・読了でない→なし)。打ち直しの時は選んだ物を保つ
            const kind = opt.kind || (v.ymd ? 'date' : (v.read ? 'unknown' : 'none'));
            const ymd = opt.ymd !== undefined ? opt.ymd : v.ymd;
            const name = `bd-readdate-kind-${esc(book.asin)}`;
            const radio = (val, label, extra = '') => `<label class="bd-readdate-opt">
                        <input type="radio" class="bd-readdate-radio" name="${name}" value="${val}"${kind === val ? ' checked' : ''}>
                        <span>${label}</span>${extra}
                    </label>`;
            const dateInput = `<input type="date" id="bd-readdate-input" class="bd-readdate-input" value="${esc(ymd)}" max="${esc(window.NoteFields.today())}" min="1900-01-01" aria-label="読了日の日付">`;
            // 3択の値と字は NoteFields.READ_CHOICES の1か所 (手で足す本の入口と同じ・イシュー#929)
            const [cDate, ...cRest] = window.NoteFields.READ_CHOICES;
            return `<div class="bd-readdate is-editing" data-asin="${esc(book.asin)}">
                <fieldset class="bd-readdate-set">
                    <legend class="bd-readdate-k">読了日</legend>
                    <div class="bd-readdate-line">${radio(cDate.value, cDate.label)}${dateInput}</div>
                    ${cRest.map((c) => radio(c.value, c.label)).join(`
                    `)}
                </fieldset>
                <div class="bd-readdate-actions">
                    <button type="button" class="btn btn-secondary bd-readdate-cancel">キャンセル</button>
                    ${v.manual ? '<button type="button" class="btn btn-danger bd-readdate-clear">消す</button>' : ''}
                    <button type="button" class="btn btn-primary bd-readdate-save">決定</button>
                </div>
                ${v.manual ? '<p class="bd-readdate-note">消すと、★や Kindle の読了の記録から決めます。</p>' : ''}
                ${err}
            </div>`;
        }
        const src = v.mark ? '手で選んだ' : (v.source === 'readDate' ? '手で入れた日' : (v.source === 'ratedAt' ? '★を付けた日' : ''));
        return `<div class="bd-readdate" data-asin="${esc(book.asin)}">
                <span class="bd-readdate-k">読了日</span>
                <span class="bd-readdate-v">${!v.read ? 'なし' : (v.ymd ? esc(this._readDateLabel(v.ymd)) : '不明')}</span>
                ${src ? `<span class="bd-readdate-src">（${src}）</span>` : ''}
                <button type="button" class="btn btn-secondary bd-btn bd-readdate-edit" aria-label="読了日を編集"><span class="h-icon">${window.renderIcon('pencil', { size: 14 })}</span>編集</button>
                ${err}
            </div>`;
    }

    /** 直す中身の今の選び (radio) と日付の欄の値 */
    _readDateChoice(row) {
        const r = row.querySelector('.bd-readdate-radio:checked');
        const input = row.querySelector('.bd-readdate-input');
        return { kind: r ? r.value : 'date', ymd: input ? input.value : '' };
    }

    /** 開いた時・描き直した時の focus 先: 日付を選んでいれば日付の欄、ほかは選んだ radio */
    _readDateEditFocus(kind) {
        return kind === 'date' ? '.bd-readdate-input' : `.bd-readdate-radio[value="${kind}"]`;
    }

    _bindDetailReadDate(root) {
        const row = root && root.querySelector('.bd-readdate');
        if (!row || row.dataset.bound === '1') return;
        row.dataset.bound = '1';
        const asin = row.dataset.asin;
        const save = async () => {
            const c = this._readDateChoice(row);
            if (c.kind === 'date' && !c.ymd) {
                // 日付を選んで空のまま決定 → 書かずに知らせる
                this._applyReadDateEverywhere(asin, { error: '読了日が空です。', kind: 'date', ymd: '', focus: '.bd-readdate-input' });
                return;
            }
            await this._saveReadDateFromUi(asin, c.kind === 'date' ? c.ymd : c.kind, c);
        };
        // 日付の欄に触れたら「日付」を選んだ状態にする (欄はいつでも使える)
        const pickDate = (e) => {
            if (!e.target.closest('.bd-readdate-input')) return;
            const r = row.querySelector('.bd-readdate-radio[value="date"]');
            if (r && !r.checked) r.checked = true;
        };
        row.addEventListener('focusin', pickDate);
        row.addEventListener('input', pickDate);
        row.addEventListener('click', async (e) => {
            if (e.target.closest('.bd-readdate-edit')) {
                this._readDateEditingAsin = asin;
                const v = this._readDateView(this._lastDetailBook && this._lastDetailBook.asin === asin ? this._lastDetailBook : { asin });
                this._applyReadDateEverywhere(asin, { focus: this._readDateEditFocus(v.ymd ? 'date' : (v.read ? 'unknown' : 'none')) });
            } else if (e.target.closest('.bd-readdate-cancel')) {
                this._readDateEditingAsin = null;
                this._applyReadDateEverywhere(asin, { focus: '.bd-readdate-edit' });
            } else if (e.target.closest('.bd-readdate-clear')) {
                await this._saveReadDateFromUi(asin, null);
            } else if (e.target.closest('.bd-readdate-save')) {
                await save();
            }
        });
        row.addEventListener('keydown', async (e) => {
            if (!e.target.closest('.bd-readdate-input, .bd-readdate-radio')) return;
            if (Surface.isEsc(e)) {
                // 本の詳細を閉じずに、直すのだけをやめる (radio・日付の欄のどちらにいても)
                e.preventDefault(); e.stopPropagation();
                this._readDateEditingAsin = null;
                this._applyReadDateEverywhere(asin, { focus: '.bd-readdate-edit' });
            } else if (e.key === 'Enter') {
                e.preventDefault();
                await save();
            }
        });
    }

    async _saveReadDateFromUi(asin, value, choice = null) {
        const before = this._readDateView((this.books || []).find((b) => b.asin === asin) || { asin });
        const undo = window.BookUndo.capture(this, [asin], { only: 'readDate' });
        const saving = this.saveReadDate(asin, value === '' ? null : value);
        const done = undo.done(); // 書き換えはもう済んでいる。保存を待つ間の変更を混ぜない
        const r = await saving;
        if (!r.ok) {
            const msg = r.reason === 'range' ? '読了日は1900年1月1日から今日までです。'
                : (r.reason === 'noBook' ? 'この本は蔵書に無いため、読了日を入れられません。' : '読了日を日付として読めません。');
            const kind = choice ? choice.kind : 'date';
            this._applyReadDateEverywhere(asin, { error: msg, kind, ymd: choice ? choice.ymd : undefined, focus: this._readDateEditFocus(kind) });
            return r;
        }
        this._readDateEditingAsin = null;
        this._applyReadDateEverywhere(asin, { focus: '.bd-readdate-edit' });
        // ホームの年間読書目標などの集計を描き直す (★を変えた時と同じ入口・#615)
        this._onLibraryChanged();
        // 出ていた日付を「なし」「不明」「消す」にした時だけ、元に戻せる (日付から日付への直しでは出さない・イシュー#1215)
        if (done && before.ymd && (!value || value === 'none' || value === 'unknown')) this._offerBookUndo(`読了日（${this._readDateLabel(before.ymd)}）を外しました。`, done);
        return r;
    }

    _applyReadDateEverywhere(asin, opt = {}) {
        // 読了で絞っている時は当て直す (イシュー#982 K8・詳細を閉じていても効くよう先に呼ぶ)。★経由は呼び手が1回で済ませる
        if (!opt.noRefilter && typeof this._refilterIfUsing === 'function') this._refilterIfUsing(['read']);
        const book = this._lastDetailBook;
        if (!book || book.asin !== asin) return;
        const row = document.querySelector('#book-detail-pane .bd-readdate');
        if (!row || row.dataset.asin !== asin) return;
        const input = row.querySelector('.bd-readdate-input');
        const typed = input && this._readDateEditingAsin === asin && opt.kind === undefined
            && (input.value !== input.defaultValue || !row.querySelector('.bd-readdate-radio:checked')?.defaultChecked);
        if (typed) opt = { ...opt, ...this._readDateChoice(row) }; // ★の変更や［元に戻す］で描き直しても、選んだ物と打った日を残す
        const tmp = document.createElement('div');
        tmp.innerHTML = this._detailReadDateHtml(book, opt);
        const next = tmp.firstElementChild;
        row.replaceWith(next);
        this._bindDetailReadDate(next.parentElement);
        if (opt.focus) { const f = next.querySelector(opt.focus); if (f) f.focus(); }
    }

    // 本の所属本棚 (bookshelves[].books) の変化を、開いている本の詳細の本棚セクションへ即時反映する (イシュー#620)。
    // showBookDetail は同じ本・同じモードなら描き直さない (#330 の冪等化ガード) ため、_applyRatingEverywhere と
    // 同じ型で本棚セクションの本体だけを描画と同じ関数で書き換える (詳細全体を描き直すと、編集モードの未保存の入力が
    // 消える・#611 step1 の実測)。開いている詳細の本が asins に無い時・詳細を閉じている時は何もしない (保存を待つ間に
    // 閉じた・別の本へ移った時に、元の本を開き直さない・#620 step1 の実測)。
    _applyDetailShelvesEverywhere(asins) {
        // 「本棚に入れていない」で絞っている時は当て直す (イシュー#982 K8・本棚の出し入れはここを通る)
        if (typeof this._refilterIfUsing === 'function') this._refilterIfUsing(['shelf']);
        const book = this._lastDetailBook;
        if (!book || !document.body.classList.contains('book-detail-pinned')) return;
        if (!(asins || []).includes(book.asin)) return;
        const body = document.querySelector('#book-detail-pane .bd-section[data-section="bookshelves"] .bd-section-body');
        if (!body) return;
        const hadFocus = body.contains(document.activeElement);
        body.innerHTML = this._detailShelvesBodyHtml(book, this._lastDetailEditMode);
        this._bindDetailShelvesEvents(body);
        if (hadFocus) {
            body.querySelector('.bd-shelf-add')?.focus({ preventScroll: true });
        }
    }

    /** 「Kindleで読む」の行き先と開き方 (設定 settings.kindleOpenWith: 'web' 既定 / 'app')。app は別タブにしない (今のタブのまま外部アプリが起動する) */
    _kindleLinkAttrs(book) {
        const app = this.userData?.settings?.kindleOpenWith === 'app';
        const href = this.bookManager.getKindleReadUrl(book, app ? 'app' : 'web');
        return app
            ? { href, title: 'Kindle アプリで開きます。スマホはアプリが開くだけです。' }
            : { href, target: '_blank', rel: 'noopener', title: 'Kindle Cloud Reader で開く（所有していればその本が開きます）' };
    }

    /** 開き方の設定を変えた時: 開いている詳細のリンクだけを替える。全体を描き直すと、編集中に打った字が消える (イシュー#1215) */
    _applyKindleOpenWith() {
        const link = document.querySelector('#book-detail-pane .kindle-link');
        if (!link || !this._lastDetailBook) return;
        ['target', 'rel'].forEach((k) => link.removeAttribute(k));
        Object.entries(this._kindleLinkAttrs(this._lastDetailBook)).forEach(([k, v]) => link.setAttribute(k, v));
    }

    showBookDetail(book, isEditMode = false) {
        // イシュー#330: 冪等化(安全策)。既に同じ本が同じモードで開いていれば何もしない
        // (「進む」で開く処理が2回走っても、2回目はここで止まり二重アニメーションにならない)。
        if (book && this._lastDetailBook && this._lastDetailBook.asin === book.asin
            && !!this._lastDetailEditMode === !!isEditMode
            && document.body.classList.contains('book-detail-pinned')) {
            // 開いたまま右の列を畳んだ後に、同じ本を押した時は列を開く。戻る・進むの着地では開かない (イシュー#1129)
            if (!this._suppressRouterUpdate) this._syncRightPane();
            return;
        }
        if (this._shelfPicker) this._closeShelfPicker(); // 前の本へ入れる小窓を残さない (イシュー#1215)
        this._commitBookInfo(); // 描き替える前に、直した欄を保存する (イシュー#1212)
        // 同じ本を編集の形のまま描き直す時は、打った番号を描いた後に欄へ戻す。それ以外は離れた時と同じに確かめる
        const numbers = this._takeNumberEdit();
        const keepNumbers = !!numbers && !!book && isEditMode && numbers.asin === book.asin;
        if (numbers && !keepNumbers) this._askNumberEdit(numbers);
        if (book) this._dropSavedBookInfo(book.asin);
        // イシュー#757: 所属本棚の木の開閉は、同じ本の詳細を開いている間だけ覚える (閉じた後・別の本は既定から)
        if (!document.body.classList.contains('book-detail-pinned') || !book || !this._lastDetailBook
            || this._lastDetailBook.asin !== book.asin) {
            this._detailShelfTree = null;
            this._detailMemo = null; // 読書ノートの中身も同じ間だけ覚える (イシュー#1204)
            if (book && this._detailNoteView(book.asin)?.done) this._detailNoteEdits.delete(book.asin); // 開いた時は「保存済み」を出さない
        }
        // Router 連携（_applyRoute 由来でない場合のみ URL を更新）
        if (this.nav) {
            // イシュー#359 段階③: 台帳へ「本を開く」を入力 (URL #book/ と本詳細の段を 1 回の pushState で)。
            // 同じ本の編集モード切替は写しの更新 (replace) になり、進む/戻るで開き直しても編集のまま (R08i)。
            // 着地 (_applyRoute 由来・_suppressRouterUpdate) では台帳が既に正しいので入力しない
            if (!this._suppressRouterUpdate && book && book.asin) {
                this._closeOverlayFacesSilently();
                this.nav.openBook(book.asin, !!isEditMode, this._currentBookshelfInternalId());
            }
        } else if (this.router && !this._suppressRouterUpdate && book && book.asin) {
            const fromInternalId = this._currentBookshelfInternalId();
            this._navigateFromUi('book', book.asin, fromInternalId);
        }
        // PC v2: 本詳細は右ペインに表示する。modal は使わず、右ペインの #book-detail-pane に inject。
        // ホームビューでは右ペインを表示するため book-detail-pinned を付ける。
        const modal = document.getElementById('book-modal');
        if (modal) modal.classList.remove('show'); // 念のため閉じる
        document.body.classList.add('book-detail-pinned');
        // 右の列を畳んでいても、本を開いている間は開く。利用者の選び (保存する値) は変えない (イシュー#1129)
        this._syncRightPane();
        const modalBody = document.getElementById('book-detail-pane');
        if (!modalBody) return;
        this._lastDetailBook = book;
        this._lastDetailEditMode = isEditMode;

        const isHidden = this.userData.hiddenBooks && this.userData.hiddenBooks.includes(book.asin);
        const contextInternalId = this._currentBookshelfInternalId();
        const allRecord = this.userData.notes[book.asin] || {};
        const resolvedMemo = this.bookshelfManager.resolveMemo(book.asin);
        const userNote = {
            memo: resolvedMemo,
            rating: this.bookshelfManager.resolveRating(book.asin),
            hasDetailMemo: allRecord.hasDetailMemo || false,
            hideMemo: !!allRecord.hideMemo,
            hideDetailMemo: !!allRecord.hideDetailMemo
        };
        const contextBookshelf = contextInternalId ? this.bookshelfManager.getById(contextInternalId) : null;
        const amazonUrl = this.bookManager.getAmazonUrl(book, this.userData.settings.affiliateId);
        const ico = (n, s = 14) => `<span class="h-icon">${window.renderIcon(n, { size: s })}</span>`;
        const esc = BookshelfEscape.escapeHtml;

        // Kindleで読む (タイトル直下)。紙書籍 (ISBN ASIN) では出さない
        const kindleReadHtml = this.bookManager.isKindleBook(book)
            ? `<div class="bd-read"><a class="kindle-link"${Object.entries(this._kindleLinkAttrs(book)).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}>${ico('book-open')}Kindleで読む</a></div>`
            : '';

        // 短文メモ section (2026-06-20: 本棚 override 廃止 → ALL 1段のみ。閲覧/編集どちらでも直接編集可)
        const allMemoValue = (allRecord && allRecord.memo) || '';

        // ===== セクション本体 (順序は設定で並び替え可、デフォルト: 本棚→短文→長文→基本情報) =====
        const grip = window.renderIcon('grip-vertical', { size: 12 });

        // 本棚セクション body (所属が変わった時の書き換えと同じ関数・イシュー#620)
        const bookshelvesBody = this._detailShelvesBodyHtml(book, isEditMode);

        // 短文メモセクション body (ALL 1段。閲覧/編集どちらでも直接編集できる textarea。星と対称)
        const shortMemoBody = `
            <div class="bd-memo">
                <textarea class="note-textarea bd-textarea" data-asin="${esc(book.asin)}" data-scope="all" rows="4" placeholder="この本のメモ">${esc(allMemoValue)}</textarea>
                <div class="bd-memo-state save-note-status" data-asin="${esc(book.asin)}" data-scope="all" role="status"></div>
                ${isEditMode ? `
                    <label class="bd-flag-label">
                        <input type="checkbox" class="hide-memo-check" data-asin="${esc(book.asin)}" ${userNote.hideMemo ? 'checked' : ''}>
                        ひとことを記事に載せない
                    </label>
                ` : ''}
            </div>
        `;

        // 読書ノートの節。中身・状態の行・［編集］は、描いた後に _detailMemoSync が入れる (イシュー#1204)
        const longMemoBody = `
            <div class="bd-note" data-note-body></div>
            <div class="bd-note-state" data-note-state role="status"></div>
            ${isEditMode ? `
                <label class="bd-flag-label">
                    <input type="checkbox" class="hide-detail-memo-check" data-asin="${esc(book.asin)}" ${userNote.hideDetailMemo ? 'checked' : ''}>
                    読書ノートを記事に載せない
                </label>
            ` : ''}
        `;

        // 基本情報セクション body (meta-row + メタ編集フィールド)。
        // 案A (イシュー#453・②決裁2026-11-02): 旧 <details class="bd-meta-edit"> の折りたたみ入れ子
        // (ui-standards ST-01 違反) を撤去し、常時展開のインライン欄にする。専用の「保存」「キャンセル」
        // ボタンは無い。タイトル・著者・購入日は欄を離れた時に、ASIN の2つの欄は［変更］か Enter で保存する (イシュー#1212)。
        // イシュー#484: 重複ASIN案内。別の本に同じASINが付いた場合(sameTitle=false)は
        // 「編集」→「ASIN（Amazonの商品番号）」欄(book.asin自体を書き換える方。もう1つの ASIN の欄は表示・
        // リンク用の上書きで移行処理は走らない)での付け直しを案内する。付け直すと、もう一方の本の
        // メモ・並び順・除外・非表示・本棚所属はそのまま残り、新ASIN側へは同じ内容がコピーされる
        // (②差し戻し2026-11-02: 旧実装は「移す」=もう一方の本から消えてしまっていた。既存データは
        // 削除・統合しない方針のため、付け直し後しばらくは両方に同じ内容が残る=不要な方は利用者が
        // 消す、という前提をここで案内する)。同じ本の二重登録(sameTitle=true・実害小)は文言を分け、
        // 削除・統合は促さない(②指示)。
        const dupGroup = this._dupAsinInfo().get(book.asin);
        const dupNoticeHtml = dupGroup ? (dupGroup.sameTitle
            ? `<div class="bd-dup-asin-notice">${ico('info')}<span>同じ本が複数登録されています(ASIN: ${esc(dupGroup.asin)})。統合・削除は必要ありません。</span></div>`
            : `<div class="bd-dup-asin-notice">${ico('alert-triangle')}<span>この ASIN は他の本と共有されています。「編集」で正しい ASIN に付け直せます。</span></div>`
        ) : '';
        const basicInfoBody = `
            ${isEditMode ? '' : `<div class="bd-meta">
                <div class="bd-meta-row"><span class="k">購入日</span><span data-info-date>${new Date(book.acquiredTime).toLocaleDateString('ja-JP')}</span></div>
                <div class="bd-meta-row"><span class="k">ASIN</span><span>${esc(book.asin)}${book.updatedAsin ? ` → ${esc(book.updatedAsin)}` : ''}</span></div>
            </div>`}
            ${dupNoticeHtml}
            ${isEditMode ? `
                <div class="bd-meta-edit-inline">
                    ${this._bookInfoFieldHtml(book, 'title')}
                    ${this._bookInfoFieldHtml(book, 'authors')}
                    ${this._bookInfoFieldHtml(book, 'acquiredTime')}
                    ${this._bookInfoFieldHtml(book, 'asin')}
                    ${this._bookInfoFieldHtml(book, 'updatedAsin')}
                </div>
            ` : ''}
        `;

        const sectionDefs = {
            'bookshelves': { icon: 'library',      title: '所属本棚', body: bookshelvesBody, context: !!contextBookshelf },
            'short-memo':  { icon: 'notebook-pen', title: 'ひとこと', body: shortMemoBody },
            'long-memo':   { icon: 'file-text',    title: '読書ノート', body: longMemoBody, head: '<span class="bd-section-act" data-note-act></span>' },
            'basic-info':  { icon: 'info',         title: '基本情報', body: basicInfoBody }
        };
        const order = this._getDetailSectionOrder();
        const sectionsHtml = order.map(id => {
            const def = sectionDefs[id];
            if (!def) return '';
            return `
                <div class="bd-section${def.context ? ' has-context' : ''}" data-section="${id}">
                    <div class="bd-section-head">
                        ${isEditMode ? `<button class="bd-grip" type="button" title="「${def.title}」を移動" aria-label="「${def.title}」を移動" aria-haspopup="menu" aria-expanded="false">${grip}</button>` : ''}
                        <span class="bd-section-title">${ico(def.icon, 12)}${def.title}</span>${def.head || ''}
                    </div>
                    <div class="bd-section-body">${def.body}</div>
                </div>
            `;
        }).join('');

        // 星 widget。本詳細は編集面なので常に表示・常に編集可。配置のみ全体設定の
        // 「表紙に重ねる」(starOverlay) に従う。表示/非表示の visibility 設定は一覧カード専用。
        const overlayOnDetail = this._getStarOverlay();
        const starWidget = this._starWidgetHtml(book.asin, userNote.rating || 0, 18);
        // 評価解除は「同じ星を再クリック」で行えるため専用リセットボタンは廃止
        const showOverlay = overlayOnDetail;
        const showBelow = !overlayOnDetail;

        modalBody.innerHTML = `
            <div class="bd${isEditMode ? ' editing' : ''}">
                <div class="bd-cover-wrap">
                    <div class="bd-cover">
                        ${this.bookManager.hasCoverImage(book)
                            ? `<img src="${esc(this.bookManager.getProductImageUrl(book))}" alt="${esc(book.title)}" data-cover-fallback="${esc(book.title)}">`
                            : `<span class="bd-cover-placeholder">${window.renderIcon('book-open', { size: 40 })}</span>`}
                        ${showOverlay ? `<div class="bd-cover-stars stars-overlay">${starWidget}</div>` : ''}
                    </div>
                </div>

                <h3 class="bd-title">${esc(book.title)}</h3>
                <div class="bd-author">${esc(book.authors)}</div>
                ${BookList.kindleBadgesHtml(book)}

                ${kindleReadHtml}

                ${showBelow ? `<div class="bd-stars">${starWidget}</div>` : ''}

                ${this._detailReadDateHtml(book)}

                <div class="bd-sections" id="bd-sections">
                    ${sectionsHtml}
                </div>

                <div class="bd-actions">
                    <a class="amazon-link" href="${esc(amazonUrl)}" target="_blank" rel="noopener">${ico('external-link')}Amazon</a>
                    ${(typeof this._artWriteEntryOn === 'function' && this._artWriteEntryOn()) ? `<a href="#" class="amazon-link bd-write-article" data-asin="${esc(book.asin)}">${ico('pencil')}<span class="bd-write-lbl">この本で記事を書く</span></a>` : ''}
                    ${isEditMode ? `<button class="btn btn-warning exclude-btn" data-asin="${esc(book.asin)}" type="button" title="「すべての本」から除外">${ico('ban')}除外</button>` : ''}
                </div>
            </div>
        `;
        this._renderDetailHead(book, isEditMode);
        if (isEditMode) { this._bindDetailSectionReorder(modalBody); this._bindBookInfo(modalBody); }
        if (keepNumbers) this._putNumberEdit(numbers.typed);
        
        // Setup modal event listeners
        // 短文メモ textarea は閲覧/編集どちらでも自動保存 (星と対称に、閲覧のまま書ける)
        modalBody.querySelectorAll('.note-textarea').forEach(ta => {
            // 変換の途中は、別の端末の字を欄へ当てず、選ぶ箱も出さない (イシュー#1218)
            ta.addEventListener('compositionstart', () => { ta.memoComposing = true; });
            ta.addEventListener('compositionend', () => { ta.memoComposing = false; });
            ta.addEventListener('input', (e) => {
                this._scheduleNoteAutoSave(e.target.dataset.asin, e.target.value, modalBody, e.target.dataset.scope || 'all');
            });
            // 短文メモの有無で絞っている時は、欄から出た時に当て直す (打っている途中でカードを消さない・イシュー#982 K8)。
            // 保存の予約を先に確定する (saveNote は最初の await より前にメモリへ書く)
            ta.addEventListener('change', (e) => {
                const asin = e.target.dataset.asin;
                if (window.PendingSave) window.PendingSave.flush(`book-note:${asin}::${e.target.dataset.scope || 'all'}`);
                if (typeof this._refilterIfUsing === 'function') this._refilterIfUsing(['memo']);
            });
        });

        const hideDetailMemoCheck = modalBody.querySelector('.hide-detail-memo-check');
        if (hideDetailMemoCheck) {
            hideDetailMemoCheck.addEventListener('change', async (e) => {
                await this._toggleAllNoteFlag(e.currentTarget.dataset.asin, 'hideDetailMemo', e.currentTarget.checked);
            });
        }
        const hideMemoCheck = modalBody.querySelector('.hide-memo-check');
        if (hideMemoCheck) {
            hideMemoCheck.addEventListener('change', async (e) => {
                await this._toggleAllNoteFlag(e.currentTarget.dataset.asin, 'hideMemo', e.currentTarget.checked);
            });
        }
        // ひとことの保存の状態の行 (開いた時は、前の分が届いていない時だけ出る・イシュー#1204)
        const noteState = modalBody.querySelector('.save-note-status');
        if (noteState) noteState.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-status-action]');
            if (btn) this._runStatusAction(btn.dataset.statusAction);
        });
        this._renderDetailNoteState();
        
        // 本棚セクションの「追加」と × (書き換えた後も同じ関数でつなぎ直す・イシュー#620)
        this._bindDetailShelvesEvents(modalBody);

        // イシュー#770 ⑤ writeEntry (#758 の本の詳細の入口): この本の本ブロック1つの新しい記事を開く
        const writeBtn = modalBody.querySelector('.bd-write-article');
        if (writeBtn) {
            writeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this._artStartFromBook(writeBtn.dataset.asin);
            });
            // イシュー#908: 記事を開く途中に描き直された詳細にも押せない見た目を当てる
            if (typeof this._artApplyStartBusy === 'function') this._artApplyStartBusy();
        }

        const excludeBtn = modalBody.querySelector('.exclude-btn');
        if (excludeBtn) {
            excludeBtn.addEventListener('click', (e) => {
                this._commitBookInfo();
                this.excludeBook(e.currentTarget.dataset.asin);
            });
        }

        this._bindDetailMemo(modalBody, book);

        // 星評価 (クリックで編集 / hover プレビュー)。SVG 子要素クリックにも closest で対応。
        const starRating = modalBody.querySelector('.star-rating');
        // 矢印で続けて下げた時は、下げ始める前の★へ戻す (1つ前へ戻すと、★5 が★1 になる・イシュー#1215)。続きが切れるのは、
        // 上げた時・★からフォーカスが離れた時・ほかの道で★が変わった時。時間では切らない (ゆっくり押す人の★が消えるため)
        let run = null; // { undo, left: 続きの中で最後に入れた★ }
        const starOf = () => { const n = this.userData.notes?.[book.asin] || {}; return JSON.stringify([Number(n.rating) || 0, n.ratedAt || null]); };
        const lowering = (n) => {
            const now = Number(this.userData.notes?.[book.asin]?.rating) || 0;
            if (n >= now) { run = null; return null; }
            if (!run || run.left !== starOf()) run = { undo: window.BookUndo.capture(this, [book.asin], { only: 'rating' }) };
            const { undo } = run;
            return { done: () => { run.left = starOf(); return undo.done(); } };
        };
        if (starRating && window.KeyNav) {
            starRating.addEventListener('blur', () => { run = null; });
            // キーでは矢印で数を変える (APG の slider の型・js/ui/key-nav.js)。一覧のカードの星は Tab で止めない (一覧に1回だけ止まる決まり)
            window.KeyNav.slider(starRating, {
                min: 0, max: 5, label: '評価',
                get: () => parseInt(starRating.dataset.currentRating) || 0,
                set: (n) => this.rateFromUi(book.asin, n, lowering(n)),
                text: (n) => (n ? `星${n}つ` : '評価なし'),
            });
        }
        if (starRating) {
            const previewFill = (n) => {
                starRating.querySelectorAll('.star').forEach((star, index) => {
                    const ic = star.querySelector('.lucide-star');
                    if (!ic) return;
                    const on = (index + 1) <= n;
                    ic.classList.toggle('is-filled', on);
                    ic.classList.toggle('is-empty', !on);
                });
            };

            starRating.addEventListener('mousemove', (e) => {
                const st = e.target.closest('.star');
                if (st) previewFill(parseInt(st.dataset.rating) || 0);
            });
            starRating.addEventListener('mouseleave', () => {
                previewFill(parseInt(starRating.dataset.currentRating) || 0);
            });
            starRating.addEventListener('click', (e) => {
                const st = e.target.closest('.star');
                if (!st) return;
                const asin = starRating.dataset.asin;
                let rating = parseInt(st.dataset.rating) || 0;
                const cur = parseInt(starRating.dataset.currentRating) || 0;
                if (rating === cur) rating = 0; // 同じ星を再クリックで解除
                run = null;
                this.rateFromUi(asin, rating);
            });
        }
        this._bindDetailReadDate(modalBody);
        
        // modal は使わず右ペインに表示する (PC v2)
        // プラグインの本詳細セクションを描画 + イベント発火
        if (this.pluginAPI) {
            this.pluginAPI._runDetailSections(modalBody, book, contextBookshelf);
            this.pluginAPI._emit('ui:book-detail-rendered', { asin: book.asin, book, container: modalBody });
            // [非推奨] 旧名 (互換用): #book-modal を前提とした旧プラグインは動かないが名前は残す
            this.pluginAPI._emit('ui:book-modal-opened', { asin: book.asin });
        }
    }

    closeModal() {
        this._closeBookModalDom();
        // イシュー#359 段階③: × で本を閉じる = 台帳から本詳細を外し、URL を from の本棚かホームへ (旧と同じく replace)。
        // 画面は旧 replace 経路と同じく同期 dispatch で合わせる
        if (this.nav) {
            const cur = this.nav.state.route;
            if (cur && cur.view === 'book') {
                let route = { view: 'main' };
                if (cur.from) {
                    const bs = this.bookshelfManager?.getByInternalId?.(cur.from) || this.bookshelfManager?.getById?.(cur.from);
                    if (bs?.slug) route = { view: 'bookshelf', slug: bs.slug };
                }
                this.nav.closeBook(route);
                if (this.router) this.router._dispatch(route);
                this._syncSelectFace(); // 選択の状態の段を積み直す (イシュー#1125)
            }
            return;
        }
        // Router 連携: 現在のルートが book なら戻す
        if (this.router && !this._suppressRouterUpdate) {
            const cur = this.router.current;
            if (cur && cur.view === 'book') {
                if (cur.from) {
                    const bs = this.bookshelfManager?.getByInternalId?.(cur.from)
                            || this.bookshelfManager?.getById?.(cur.from);
                    if (bs?.slug) {
                        this.router.navigateBookshelf(bs.slug, { replace: true });
                        return;
                    }
                }
                this.router.navigateMain({ replace: true });
            }
        }
    }

    /**
     * メモ自動保存（textarea の oninput から呼ばれる）
     * 300ms 入力停止で saveNote 実行。さらに saveUserData 側で 800ms debounce されるので
     * 連続入力時の Obsidian I/O は最小化される。
     * イシュー#618: 予約は PendingSave (js/ui/pending-save.js) に置く。保存待ちの間にページを離れたら、その場で
     * saveNote を呼ぶ (最初の await より前に localStorage と未反映の印へ書く=端末に残る)。続けて flushSync で、
     * 保存先への同期の予約 (800ms) を待たずに送る (#609 の記事エディタの本のメモと同じ)
     */
    _scheduleNoteAutoSave(asin, value, modalRoot, scope = 'all') {
        if (!this._detailNoteEdits) this._detailNoteEdits = new Map();
        const edit = { value, seq: this._syncOkSeq || 0, done: false, failed: false };
        this._detailNoteEdits.set(asin, edit);
        window.PendingSave.schedule(`book-note:${asin}::${scope}`, async ({ reason }) => {
            edit.seq = this._syncOkSeq || 0;
            const saving = this.saveNote(asin, value);
            if (reason === 'leave') this.flushSync().catch(() => {});
            try {
                await saving;
            } catch (e) {
                console.error('メモ自動保存エラー:', e);
                edit.failed = true;
            }
            this._renderDetailNoteState();
        }, 300);
        this._renderDetailNoteState();
    }

    // ===== ひとことの保存の状態 (イシュー#1204) =====
    // 打った本ごとに控えを持つ (this._detailNoteEdits)。value = 打った字・seq = 手元へ書いた時の「保存の成功の番号」(_syncOkSeq)・
    // done = 保存先へ届いた。届いた後は、★など別の保存が走っても「保存済み」のまま、次に打つまで変えない。
    // 何を出すかは _detailNoteView の1か所で決める。描き直しは _renderSyncState と _runPendingSync の終わりから呼ばれる

    /** 出す字 (null = 何も出さない)。act = ボタン (状態バーと同じ操作) */
    _detailNoteView(asin) {
        const e = this._detailNoteEdits?.get(asin);
        if (!e) return null;
        if (window.PendingSave.has(`book-note:${asin}::all`)) return { text: '保存中' }; // 打っている途中
        if ((this.bookshelfManager.resolveMemo(asin) || '') !== e.value) { this._detailNoteEdits.delete(asin); return null; } // 保存先の字を選んだ・別の画面で書き直した
        return this._detailSaveView(e);
    }

    /** 手元へ書いた編集1つ (e = { seq, done, failed }) の保存の状態。ひとことと、本の情報の3つの欄で同じ判定・字・ボタンを使う */
    _detailSaveView(e) {
        const SAVING = { text: '保存中' };
        const NETWORK = '保存できませんでした。通信を確かめてください。';
        const fail = (text = '保存できませんでした。', act = '', label = '') => ({ text, bad: true, act, label });
        if (e.failed) return fail();
        const done = () => { e.done = true; return { text: '保存済み', done: true }; };
        if (e.done) return done();
        if (SyncConfigManager.pageMoved({ quiet: true })) return fail(); // 別のタブで保存先が替わり、端末にも書いていない。わけと［読み直す］は知らせに出ている (イシュー#1166)
        if (this._loadConflictHold || SyncConfigManager.conflict()) return fail(undefined, 'resolve-hold', '使用するデータを選択');
        if (this._pendingSync || this._syncInProgress) return SAVING;
        const f = this._syncError ? this._syncFail : null;
        if (f) {
            const offline = !!window.OnlineWatcher && !window.OnlineWatcher.isOnline();
            if (f.phase === 'quiet' && !offline) return SAVING; // 1回目の自動の送り直しを待つ間は、状態バーも出さない
            return f.retryable ? fail(f.kind === 'network' ? NETWORK : undefined, 'retry-sync', 'もう一度保存') : fail();
        }
        if ((this._syncOkSeq || 0) > e.seq) return done();
        const v = this._syncStateView();
        if (!v) return this._deviceSaveFailed ? fail() : done(); // 保存先が未設定: 端末に書けたら終わり
        if (!v.error) return SAVING;
        return this._initLoadFailed ? fail(NETWORK, 'retry-load', 'もう一度保存') : fail();
    }

    _renderDetailNoteState() {
        this._renderBookInfoState();
        const el = document.querySelector('#book-detail-pane .save-note-status[data-asin]');
        if (!el) return;
        this._putNoteState(el, this._detailNoteView(el.dataset.asin), (v) => `data-status-action="${v.act}"`);
    }

    /** 状態の行 (ひとこと・読書ノート) を描く。字が同じなら触らない */
    _putNoteState(el, v, actAttr) {
        const key = v ? `${v.text}|${v.act || ''}` : '';
        if (!el || (el._noteKey || '') === key) return;
        el._noteKey = key;
        const esc = BookshelfEscape.escapeHtml;
        el.innerHTML = v && v.text
            ? `<span class="bd-note-msg${v.bad ? ' is-error' : ''}">${esc(v.text)}</span>${v.act ? `<button class="btn btn-secondary bd-btn" ${actAttr(v)} type="button">${esc(v.label)}</button>` : ''}`
            : '';
    }

    // ===== 本の情報の編集: タイトル・著者・購入日 (イシュー#1212) =====
    // 欄を離れた時 (blur・Enter) と、詳細を離れる・描き替える・ページを離れる前に、直した欄だけを保存する。保存する所は _commitBookInfo の1か所。
    // 送った編集の控えを this._bookInfoEdits に持つ (鍵 = 番号:欄)。value = 保存した値・n = 直した順・seq/done/failed はひとことの控えと同じ。

    _bookInfoFields() {
        return [
            { key: 'title', cls: 'edit-title', label: 'タイトル', type: 'text', show: (b) => b.title || '' },
            { key: 'authors', cls: 'edit-authors', label: '著者', type: 'text', show: (b) => b.authors || '' },
            { key: 'acquiredTime', cls: 'edit-acquired-time', label: '購入日', type: 'date', show: (b) => this.bookManager.acquiredTimeToDateInput(b.acquiredTime) },
        ];
    }

    /** ASIN の2つの欄。打っている途中の番号で表紙とリンクが変わらないよう、［変更］か Enter の時だけ保存する */
    _bookNumberFields() {
        return [
            { key: 'asin', cls: 'edit-original-asin', label: 'ASIN（Amazonの商品番号）', type: 'text', number: true, show: (b) => b.asin },
            { key: 'updatedAsin', cls: 'edit-updated-asin', label: '表紙とリンクに使う ASIN（任意）', type: 'text', number: true, show: (b) => b.updatedAsin || '' },
        ];
    }

    /** 欄1つ: 名前と、その横の状態・欄 (ASIN は［変更］も)・直せない理由・送れない時の字とボタン */
    _bookInfoFieldHtml(book, key) {
        const esc = BookshelfEscape.escapeHtml;
        const f = [...this._bookInfoFields(), ...this._bookNumberFields()].find((x) => x.key === key);
        const id = `bd-info-${f.cls}`;
        const input = `<input type="${f.type}" id="${id}" class="${f.cls}" data-asin="${esc(book.asin)}" data-reason-box="${id}-reason" value="${esc(f.show(book))}"${f.number ? ' autocomplete="off" autocapitalize="characters" spellcheck="false"' : ''}>`;
        return `<div class="edit-field" data-info-field="${f.key}"><div class="bd-info-head"><label for="${id}">${f.label}</label><span class="bd-info-state" role="status"></span></div>
                        ${f.number ? `<div class="bd-info-row">${input}<button class="btn btn-secondary bd-number-btn" type="button" aria-label="変更（${f.label}）">変更</button></div>` : input}
                        <p class="asin-status error" id="${id}-reason" role="alert" style="display: none;"></p>
                        <div class="bd-note-state bd-info-fail" role="status"></div></div>`;
    }

    _bindBookInfo(root) {
        // ページを離れる時 (読み直し・タブを閉じる・裏へ回る) は、保存の予約 (0.8秒) を待たずに送る
        if (!this._bookInfoLeave) this._bookInfoLeave = window.PendingSave.beforeLeave(() => { if (this._commitBookInfo()) this.flushSync().catch(() => {}); });
        this._bookInfoFields().forEach((f) => {
            const input = root.querySelector(`.${f.cls}`);
            input.addEventListener('blur', () => this._commitBookInfo());
            input.addEventListener('input', () => this._setAddBookReason(input, '')); // 打ち直したら理由を消す
            input.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' || window.Surface.isComposing(e)) return;
                e.preventDefault();
                this._commitBookInfo();
            });
        });
        this._bookNumberFields().forEach((f) => {
            const input = root.querySelector(`.${f.cls}`);
            input.addEventListener('input', () => this._setAddBookReason(input, ''));
            input.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' || window.Surface.isComposing(e)) return;
                e.preventDefault();
                this._submitBookNumber(f.key);
            });
            input.parentElement.querySelector('.bd-number-btn').addEventListener('click', () => this._submitBookNumber(f.key));
        });
        // 読み直し・タブを閉じる時は、アプリの箱を出せないので、ブラウザの確かめに任せる
        if (!this._numberLeave) window.addEventListener('beforeunload', this._numberLeave = (e) => {
            if (!this._numberAsking && !this._takeNumberEdit({ look: true })) return;
            e.preventDefault();
            e.returnValue = '';
        });
        root.querySelector('.bd-meta-edit-inline').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-status-action]');
            if (btn) this._runStatusAction(btn.dataset.statusAction);
        });
    }

    /**
     * 直した欄だけを保存する。保存したら true。
     * 比べる相手は「欄を出した時の字」(defaultValue)。今の本の値と比べると、ほかの端末から届いた新しい値を、触っていない欄の古い字で戻してしまう。
     * 手元の本・端末・未反映の印までを、待たずにこの場で書く (閉じる・読み直す途中でも残る)
     */
    _commitBookInfo() {
        const pane = document.getElementById('book-detail-pane');
        const title = pane && pane.querySelector('.edit-title');
        if (!title) return false;
        const asin = title.dataset.asin;
        const book = this.bookManager.findBookByASIN(asin);
        if (!book) return false; // 蔵書から消えた本
        const patch = {};
        const inputError = (text) => ({ reason: text });
        const read = {
            title: (v) => v.trim() || inputError('タイトルを入力してください。'),
            authors: (v) => v.trim() || '著者未設定',
            acquiredTime: (v) => this._bookInfoDateValue(book, v) ?? inputError('日付を入力してください。'),
        };
        this._bookInfoFields().forEach((f) => {
            const input = pane.querySelector(`.${f.cls}`);
            if (!input || (input.value === input.defaultValue && !(input.validity && input.validity.badInput))) return;
            const v = read[f.key](input.value);
            if (v.reason) { // 空・途中までの日付: 保存せず前の字へ戻す
                input.value = input.defaultValue;
                this._setAddBookReason(input, v.reason);
                return;
            }
            input.defaultValue = f.show({ [f.key]: v });
            if (input.value !== input.defaultValue) input.value = input.defaultValue;
            if (v !== book[f.key]) patch[f.key] = v;
        });
        const keys = Object.keys(patch);
        if (!keys.length) return false;
        // 題でファイル名が変わる読書ノートは、次の保存で新しい名前へ移す (イシュー#594)
        if (patch.title) this.storage.queueBookMemoMove(this.storage.bookMemoPath(asin, book.title), this.storage.bookMemoPath(asin, patch.title));
        if (!this._bookInfoEdits) this._bookInfoEdits = new Map();
        const edits = keys.map((key) => {
            const edit = { value: patch[key], seq: this._syncOkSeq || 0, n: this._bookInfoSeq = (this._bookInfoSeq || 0) + 1, done: false, failed: false };
            this._bookInfoEdits.set(`${asin}:${key}`, edit);
            return edit;
        });
        this.bookManager.updateBook(asin, patch).catch((e) => { // 手元の本と端末へは、待たずに書き終わっている
            console.error('本の更新エラー:', e);
            edits.forEach((edit) => { edit.failed = true; });
            this._renderBookInfoState();
        });
        this.saveUserData(); // 未反映の印と、保存先へ送る予約 (イシュー#614)
        this.books = this.bookManager.getAllBooks();
        this._showBookInfo(pane, book);
        this.applyFilters();
        this._renderBookInfoState();
        return true;
    }

    // ===== ASIN の2つの欄 (イシュー#1212) =====
    // 番号を確かめて替える所は js/bookshelf.js の _changeBookNumbers。ここは欄の読み書きと、押さずに離れた時の確かめ

    _numberInputs() {
        const pane = document.getElementById('book-detail-pane');
        return this._bookNumberFields().map((f) => ({ key: f.key, input: pane && pane.querySelector(`.${f.cls}`) })).filter((x) => x.input);
    }

    /** ［変更］を押していない番号 { asin, typed: { 欄: 字 } } を取り出し、欄を元の字へ戻す (同じ字を2回確かめない)。無ければ null。look = 見るだけ */
    _takeNumberEdit({ look = false } = {}) {
        const dirty = this._numberInputs().filter(({ input }) => input.value !== input.defaultValue && !input.readOnly); // readOnly = 替えている途中
        if (!dirty.length) return null;
        const edit = { asin: dirty[0].input.dataset.asin, typed: Object.fromEntries(dirty.map(({ key, input }) => [key, input.value])) };
        if (!look) dirty.forEach(({ input }) => { input.value = input.defaultValue; });
        return edit;
    }

    _putNumberEdit(typed, error = {}) {
        this._numberInputs().forEach(({ key, input }) => {
            if (typed[key] !== undefined) input.value = typed[key];
            if (error[key]) this._setAddBookReason(input, error[key]);
        });
    }

    /** ［変更］・Enter。押した欄だけを保存する */
    _submitBookNumber(key) {
        const { input } = this._numberInputs().find((x) => x.key === key) || {};
        if (!input || this._numberSaving || input.value === input.defaultValue) return;
        return this._saveBookNumbers(input.dataset.asin, { [key]: input.value });
    }

    _saveBookNumbers(asin, typed) {
        return this._numberRun = this._saveBookNumbersOnce(asin, typed);
    }

    async _saveBookNumbersOnce(asin, typed) {
        const busy = this._numberInputs().filter(({ key, input }) => typed[key] !== undefined && input.dataset.asin === asin).map(({ input }) => input);
        busy.forEach((input) => { input.readOnly = true; });
        this._numberSaving = { asin, typed };
        this._renderBookInfoState();
        let error;
        try {
            error = await this._changeBookNumbers(asin, typed);
        } catch (e) {
            console.error('本の更新エラー:', e);
            toast(`本の情報を更新できませんでした（${e.message}）。`);
            error = {};
        }
        busy.forEach((input) => { input.readOnly = false; });
        this._numberSaving = null;
        this._renderBookInfoState();
        if (error) this._backToNumberEdit(asin, typed, error);
        return error; // 無ければ null
    }

    /** 打った字 (と直せない理由) を残して、編集の形へ戻す */
    _backToNumberEdit(asin, typed, error = {}) {
        const book = (this.books || []).find((b) => b.asin === asin);
        if (!book) return;
        this.showBookDetail(book, true); // もう編集の形なら何もしない
        this._putNumberEdit(typed, error);
        const first = this._numberInputs().find(({ key }) => error[key]) || this._numberInputs().find(({ key }) => typed[key] !== undefined);
        if (!first) return;
        first.input.focus();
        document.getElementById(first.input.dataset.reasonBox).scrollIntoView?.({ block: 'nearest' });
    }

    /**
     * ［変更］を押さずに離れた時の確かめ。離れ方ごとに止めず、どれも離れた後に出す
     * (左の列からの移動や、「戻る」で別の本へ移る時は、閉じる前に止める口を通らない)。続けて離れた時は1つずつ出す
     */
    _askNumberEdit({ asin, typed }) {
        this._numberAsking = (this._numberAsking || 0) + 1;
        const ask = async () => {
            await new Promise((r) => setTimeout(r, 0)); // 移り終わってから出す (下の行は、「←」と × の着地を待つ)
            await this._bookLeaveLanding;
            await this._numberRun; // もう1つの欄の番号を替えている途中に離れた時
            const book = this._bookByNumber(asin);
            if (!book) return; // 蔵書から消えた本
            const answer = await this._confirmNumberEdit(book);
            if (answer === null) this._backToNumberEdit(book.asin, typed);
            else if (answer) await this._saveBookNumbers(book.asin, typed);
        };
        this._numberAskLast = (this._numberAskLast || Promise.resolve()).then(ask)
            .catch((e) => console.error('ASIN の変更の確かめに失敗:', e))
            .then(() => { this._numberAsking -= 1; });
    }

    /** true = 保存・false = 保存しない・null = 編集へ戻る (Esc・枠の外) */
    _confirmNumberEdit(book) {
        return window.confirmDialog({
            title: 'ASIN の変更を保存しますか？',
            message: `保存しないと、「${book.title}」の ASIN は元のままです。`,
            okLabel: '保存', cancelLabel: '保存しない', dismissValue: null,
        });
    }

    /**
     * 本を除外する前に、［変更］を押していない番号を片づける (イシュー#1215)。続けてよければ true。
     * 編集へ戻る時と、直せない番号だった時 (わけは欄の下に出る) は false
     */
    async _settleNumberEdit(asin) {
        await this._numberRun; // 番号を替えている途中
        const book = this._bookByNumber(asin);
        const edit = this._takeNumberEdit({ look: true });
        if (!book || !edit || edit.asin !== book.asin) return true;
        const answer = await this._confirmNumberEdit(book);
        if (answer === null) { this._backToNumberEdit(book.asin, edit.typed); return false; }
        if (answer) return !(await this._saveBookNumbers(book.asin, edit.typed));
        this._takeNumberEdit();
        return true;
    }

    /** 離れる前に: タイトル・著者・購入日を保存し、［変更］を押していない番号が在れば、離れた後に確かめる */
    _leaveBookInfo() {
        this._commitBookInfo();
        const numbers = this._takeNumberEdit();
        if (numbers) this._askNumberEdit(numbers);
    }

    /** 番号を替えた後: 番号で持っている控えを新しい番号へ移す */
    _moveBookEditsTo(from, to) {
        const note = this._detailNoteEdits && this._detailNoteEdits.get(from);
        if (note) { this._detailNoteEdits.delete(from); this._detailNoteEdits.set(to, note); }
        [...this._bookInfoFields(), ...this._bookNumberFields()].forEach(({ key }) => {
            const edit = this._bookInfoEdits && this._bookInfoEdits.get(`${from}:${key}`);
            if (edit) { this._bookInfoEdits.delete(`${from}:${key}`); this._bookInfoEdits.set(`${to}:${key}`, edit); }
        });
        const date = this._bookInfoDates && this._bookInfoDates.get(from);
        if (date) { this._bookInfoDates.delete(from); this._bookInfoDates.set(to, date); }
        if (this._bookMemoLast) this._bookMemoLast.delete(from); // 届いた物だけ (届いていない間は番号を替えない)
    }

    /** 欄の日付を取得日時にする。元の日へ戻した時は、元の時刻も戻す (欄は日付しか持てない・イシュー#631)。日付でなければ null */
    _bookInfoDateValue(book, value) {
        if (!this._bookInfoDates) this._bookInfoDates = new Map();
        let was = this._bookInfoDates.get(book.asin);
        if (!was || was.last !== book.acquiredTime) was = { date: this.bookManager.acquiredTimeToDateInput(book.acquiredTime), time: book.acquiredTime };
        const time = value && value === was.date ? was.time : this.bookManager.dateInputToAcquiredTime(value);
        if (time === null) return null;
        was.last = time;
        this._bookInfoDates.set(book.asin, was);
        return time;
    }

    /** 詳細に出ている題と著者の字だけを替える (全体を描き直すと、次の欄のフォーカスを失う) */
    _showBookInfo(pane, book) {
        const put = (sel, text) => { const el = pane.querySelector(sel); if (el && el.textContent !== text) el.textContent = text; };
        put('.bd-title', book.title || '');
        put('.bd-author', book.authors || '');
        put('[data-info-date]', new Date(book.acquiredTime).toLocaleDateString('ja-JP'));
    }

    /** 保存先から新しい値が来た時: 開いたままの詳細の字と、触っていない欄を入れ替える。打っている途中の欄は触らない */
    _refreshBookInfo() {
        const open = this._lastDetailBook;
        const pane = document.getElementById('book-detail-pane');
        if (!open || !pane || !document.body.classList.contains('book-detail-pinned')) return;
        const book = this.bookManager.findBookByASIN(open.asin);
        if (!book || (this.books || []).filter((b) => b.asin === open.asin).length > 1) return; // 同じ番号の本が2冊ある時は、どちらか決められない
        this._lastDetailBook = book;
        this._showBookInfo(pane, book);
        [...this._bookInfoFields(), ...this._bookNumberFields()].forEach((f) => {
            const input = pane.querySelector(`.${f.cls}`);
            if (!input || input.dataset.asin !== book.asin || input.value !== input.defaultValue || (input.validity && input.validity.badInput)) return;
            const v = f.show(book);
            if (input.value !== v) { input.defaultValue = v; input.value = v; }
        });
        this._renderBookInfoState();
    }

    _bookInfoView(asin, key) {
        const saving = this._numberSaving;
        if (saving && saving.asin === asin && saving.typed[key] !== undefined) return { text: '保存中' }; // 読書ノートが届くのを待っている間
        const e = this._bookInfoEdits && this._bookInfoEdits.get(`${asin}:${key}`);
        if (!e) return null;
        const book = this.bookManager.findBookByASIN(asin);
        if (!book || book[key] !== e.value) { this._bookInfoEdits.delete(`${asin}:${key}`); return null; } // 保存先の値を選んだ
        return { ...this._detailSaveView(e), n: e.n };
    }

    /** 開いた時は「保存済み」を出さない (ひとことと同じ) */
    _dropSavedBookInfo(asin) {
        if (!this._bookInfoEdits) return;
        [...this._bookInfoFields(), ...this._bookNumberFields()].forEach((f) => { if (this._bookInfoView(asin, f.key)?.done) this._bookInfoEdits.delete(`${asin}:${f.key}`); });
    }

    /** 欄の名前の横に短い字。送れない時の長い字とボタンは、最後に直した欄の下に1つだけ (どの欄も同じまとめ保存で送る) */
    _renderBookInfoState() {
        const fields = [...document.querySelectorAll('#book-detail-pane [data-info-field]')];
        if (!fields.length) return;
        const asin = fields[0].querySelector('input').dataset.asin;
        const views = fields.map((el) => this._bookInfoView(asin, el.dataset.infoField));
        const last = views.reduce((a, v) => (v && v.bad && (!a || v.n > a.n) ? v : a), null);
        fields.forEach((el, i) => {
            const v = views[i];
            const text = v ? (v.bad ? '未保存' : v.text) : '';
            const state = el.querySelector('.bd-info-state');
            if (state.textContent !== text) state.textContent = text;
            this._putNoteState(el.querySelector('.bd-info-fail'), v && v === last ? v : null, (x) => `data-status-action="${x.act}"`);
        });
    }

    /** 上の1行の真ん中: 見る時は［本の情報を編集］・編集中は［編集を終える］ (押した時の道は js/bookshelf.js の document の click)。book が無ければ空にする */
    _renderDetailHead(book, isEditMode) {
        const slot = document.getElementById('book-detail-hd-act');
        if (!slot) return;
        const hadFocus = slot.contains(document.activeElement);
        const asin = book ? BookshelfEscape.escapeHtml(book.asin) : '';
        if (!book) slot.innerHTML = '';
        else if (isEditMode) slot.innerHTML = `<button class="btn btn-secondary bd-btn bd-edit-toggle cancel-edit-btn" data-asin="${asin}" type="button">編集を終える</button>`;
        else slot.innerHTML = `<button class="btn btn-secondary bd-btn bd-edit-toggle edit-mode-btn" data-asin="${asin}" type="button"><span class="h-icon">${window.renderIcon('pencil', { size: 14 })}</span>本の情報を編集</button>`;
        if (hadFocus && book) slot.firstElementChild.focus({ preventScroll: true }); // 押したボタンが入れ替わっても、キーだけで続けられるように
    }

    // 本の詳細を閉じる (手元の資料・×/Esc/スマホ戻るの共通の閉じ手・イシュー#511 X1 P11)。
    // D03: #book/ で開いている時は履歴で戻す (ハッシュの段を残さない)。それ以外 (ホームの右ペイン等) は従来どおり
    // イシュー#1110: URL を直に開いた本 (アプリの中に前の画面が無い) は、戻るとアプリの外へ出る。親の本棚を見せる
    _exitBookDetail() {
        this._leaveBookInfo(); // 下の1行目の道は _closeBookModalDom を通らない (イシュー#1212)
        if (!location.hash.startsWith('#book/')) { document.body.classList.remove('book-detail-pinned'); this._syncRightPane(); return; }
        if (!(this.nav && this.nav.atFirstEntry())) {
            // 着地は後から来る。その前に ASIN の確かめの箱を出すと、着地が箱を閉じ、離れるのも取り消される (js/nav-state.js の onPopstate)
            this._bookLeaveLanding = new Promise((done) => { window.addEventListener('popstate', done, { once: true }); setTimeout(done, 2000); });
            history.back();
            return;
        }
        const route = this._bookParentRoute();
        this._closeBookModalDom();
        this.nav.closeBook(route);
        if (this.router) this.router._dispatch(route);
        this._syncSelectFace(); // 選択の状態の段を積み直す (イシュー#1125)
    }

    // 本の詳細の親 (ADR-268 決定2)。URL の from の本棚が在ればそれ (パソコンではもう左に見えている)・無ければ「すべての本」
    _bookParentRoute() {
        const from = this.nav && this.nav.state.route && this.nav.state.route.from;
        const bs = from ? (this.bookshelfManager?.getByInternalId?.(from) || this.bookshelfManager?.getById?.(from)) : null;
        return { view: 'bookshelf', slug: (bs && (bs.slug || bs.id)) || 'all' };
    }

    /**
     * 本詳細ペインの DOM をクリア（router の都合でナビゲーション無し）
     * PC v2: モーダルではなく右ペイン (#book-detail-pane) を placeholder に戻す
     */
    _closeBookModalDom() {
        if (this._shelfPicker) this._closeShelfPicker();
        this._leaveBookInfo(); // 消す前に、直した欄を保存する (イシュー#1212)
        this._detailShelfTree = null; // イシュー#757: 木の開閉は閉じたら忘れる
        this._detailMemo = null; // 読書ノートの中身も忘れる。途中の読みは、着いても捨てる (イシュー#1204)
        const modal = document.getElementById('book-modal');
        if (modal) modal.classList.remove('show');
        const pane = document.getElementById('book-detail-pane');
        // 詳細の中にフォーカスがあった時は、閉じた後に一覧の元の本へ戻す (キーだけで続けられるように)
        const ae = document.activeElement;
        const act = document.getElementById('book-detail-hd-act'); // ［本の情報を編集］は上の1行に在る (イシュー#1204)
        const hadFocus = !!(pane && ae && (pane.contains(ae) || (act && act.contains(ae))));
        const backAsin = this._lastDetailBook && this._lastDetailBook.asin;
        if (hadFocus && typeof ae.blur === 'function') ae.blur(); // 消す前に外す (WebKit で次の Tab が止まらないように)
        if (pane) {
            pane.innerHTML = `
                <div class="detail-placeholder">
                    <p></p>
                    <p>選択した本の詳細を表示します。</p>
                </div>
            `;
        }
        this._renderDetailHead(null);
        // 詳細ピン留め解除 (ホームでは右ペインが消える)
        document.body.classList.remove('book-detail-pinned');
        this._syncRightPane();
        // 旧 modal-body も互換のためクリア
        const oldBody = document.getElementById('modal-body');
        if (oldBody) oldBody.innerHTML = '';
        if (hadFocus && backAsin) {
            const list = document.getElementById('bookshelf');
            if (list && list._kbRove) list._kbRove.focusKey(backAsin);
        }
    }

    // ===== 本の詳細の読書ノート (イシュー#1204) =====
    // 開いている詳細1つ分の状態を this._detailMemo に持つ (閉じた時・別の本へ移った時に捨てる。端末には残さない)。
    //   asin・dest (保存先の鍵)・state ('idle' まだ読んでいない | 'loading' | 'ready' | 'failed')・body (本文)・
    //   expanded (長い物を全部出しているか)・seq (読みの番号。遅れて着いた読みを捨てる)
    // 何を出すかは _detailMemoView の1か所で決める。順は、届く前の字 → 印が無ければ［読書ノートを書く］→ 保存先の中身。
    // 保存先は見るだけの読み (peek) で読む。ふつうの読みは照合の版を進め、止まっている送信が別の端末の字を上書きする。

    /** ［編集］(在る時) と［読書ノートを書く］(無い時) の中身。どちらも押すと書く画面を開く (.memo-file-btn) */
    _detailMemoBtnInner(hasDetailMemo) {
        return `<span class="h-icon">${window.renderIcon(hasDetailMemo ? 'pencil' : 'file-text', { size: 14 })}</span>${hasDetailMemo ? '編集' : '読書ノートを書く'}`;
    }

    _detailMemoBtnHtml(asin, hasDetailMemo) {
        return `<button class="btn btn-secondary bd-btn memo-file-btn" data-asin="${BookshelfEscape.escapeHtml(asin)}" type="button"${hasDetailMemo ? ' aria-label="読書ノートを編集"' : ''}>${this._detailMemoBtnInner(hasDetailMemo)}</button>`;
    }

    // 読書ノートの有無 (notes[asin].hasDetailMemo) の変化を、画面に出ている詳細へ即時反映する (イシュー#611)。
    // showBookDetail は同じ本・同じモードなら描き直さない (#330 の冪等化ガード) ため、読書ノートの節だけを書き換える
    // (詳細全体を描き直すと、編集モードの未保存の入力が消える・#611 step1 の実測)。
    _applyDetailMemoEverywhere(asin) {
        // 長文メモの有無で絞っている時は当て直す (イシュー#982 K8)
        if (typeof this._refilterIfUsing === 'function') this._refilterIfUsing(['memo']);
        this._detailMemoSync({ asin });
    }

    /** 詳細を描いた後に、読書ノートの節をつなぐ。編集の入り切りの描き直しでは、覚えている中身を使い、読み直さない */
    _bindDetailMemo(root, book) {
        if (!this._detailMemo) this._detailMemo = { asin: book.asin, dest: this._bookMemoDest(), state: 'idle', body: '', expanded: false, seq: 0 };
        const section = root.querySelector('[data-section="long-memo"]');
        if (section) section.addEventListener('click', (e) => {
            const btn = e.target.closest('button');
            if (!btn) return;
            if (btn.classList.contains('memo-file-btn')) { this._commitBookInfo(); this.openOrCreateBookMemo(btn.dataset.asin); }
            else if (btn.dataset.noteDo) this._detailMemoAct(btn.dataset.noteDo);
        });
        this._detailMemoSync();
    }

    /** 状態の行のボタン */
    _detailMemoAct(act) {
        const m = this._detailMemo;
        if (!m) return;
        if (act === 'more') this._detailMemoToggle(m);
        else if (act === 'reread') this._detailMemoSync({ reread: true });
        else if (act === 'choose') this.openOrCreateBookMemo(m.asin); // 開くと書きかけが入り、選ぶ箱が1回出る (閉じた後の知らせのボタンと同じ)
        else if (act === 'resave') {
            const own = this._detailMemoOwn(m);
            if (own) this._bookMemoFlush(own); else this._bookMemoRecoverDrafts();
            this._detailMemoSync();
        }
    }

    /** この起動の中で書いて、まだ届いていない分の状態 (無ければ null) */
    _detailMemoOwn(m) {
        const last = this._bookMemoLast?.get(m.asin);
        return last && last.dest === m.dest && !this._bookMemoDelivered(last, last.body) ? last : null;
    }

    _detailMemoMarked(m) { const n = this.userData.notes[m.asin]; return !!(n && n.hasDetailMemo); }

    /** 中身を今の状態に合わせて描き直す。要る時だけ保存先を読む。reread = 保存先の中身が変わったかもしれない (読む間は今の中身を出しておく) */
    _detailMemoSync({ asin = null, reread = false } = {}) {
        const m = this._detailMemo;
        if (!m || (asin != null && m.asin !== asin)) return;
        const dest = this._bookMemoDest();
        if (m.dest !== dest) Object.assign(m, { dest, state: 'idle', body: '', seq: m.seq + 1 }); // 保存先が替わった: 前の中身と途中の読みを捨てる
        const unsent = this._bookMemoUnsent(m.asin, dest);
        if (unsent) Object.assign(m, { state: 'ready', body: unsent.body, seq: m.seq + 1 }); // 送り終わった後も、この字をそのまま出す
        else if (!this._detailMemoMarked(m)) Object.assign(m, { state: 'idle', body: '', seq: m.seq + 1 });
        else if (m.state === 'idle' || reread) this._detailMemoRead(m);
        this._detailMemoRender(m);
    }

    async _detailMemoRead(m) {
        if (!this._isSyncReady()) {
            // 起動の途中は、保存先につながるのを「読み込み中」で待つ (つながった後に _detailMemoSync がもう一度呼ばれる)
            if (m.state !== 'ready') m.state = this._startupSynced ? 'failed' : 'idle';
            return;
        }
        const seq = ++m.seq;
        const had = m.state === 'ready';
        if (!had) m.state = 'loading';
        const book = (this.books || []).find((b) => b.asin === m.asin) || this._lastDetailBook;
        let text = null; let failed = false;
        try {
            if (this.syncMethod !== 'github' && this.syncMethod !== 'hub') this.storage.setDirHandle(this.obsidianDirHandle);
            text = await this.storage.readBookMemo(m.asin, book ? book.title : '', { peek: true });
        } catch (e) {
            console.warn('読書ノートを読み込めませんでした:', e);
            failed = true;
        }
        if (this._detailMemo !== m || m.seq !== seq) return; // 閉じた・別の本へ移った・書いた・読み直した
        if (m.dest !== this._bookMemoDest()) { this._detailMemoSync(); return; }
        if (!failed) Object.assign(m, { state: 'ready', body: text == null ? '' : BookshelfStorage.splitFrontmatter(text).body });
        else {
            if (!had) m.state = 'failed'; // 読み直しだけの失敗では、出ている中身を消さない
            this._watchSyncRecovery(); // 通信が戻った時・タブに戻った時に読み直す (_bookMemoRecover)
        }
        this._detailMemoRender(m);
    }

    /** 書く画面を閉じた時・送信が終わった時: 届いている本文を写す (閉じた直後に古い中身を出さない・読み直さない) */
    _detailMemoFromEditor(st) {
        const m = this._detailMemo;
        if (!m || !st || m.asin !== st.asin) return;
        if (m.dest === st.dest && this._bookMemoLast?.get(st.asin) === st && this._bookMemoDelivered(st, st.body)) {
            Object.assign(m, { state: 'ready', body: st.base ?? '', seq: m.seq + 1 });
        }
        this._detailMemoSync();
    }

    /** 詳細に何を出すか。body = 読書ノートの本文 (null は出さない)・btn = 'edit' | 'write' | ''・text/act = 状態の行 */
    _detailMemoView(m) {
        const FAILED = '保存できませんでした。通信を確かめてください。';
        const conflict = () => ({ text: `保存できませんでした。${CONFLICT_DIALOG.title}。`, bad: true, act: 'choose', label: 'どちらを残すか選ぶ' });
        const show = (body, row = { text: '' }) => (body.trim() ? { body, btn: 'edit', ...row } : { body: null, btn: 'write', ...row });
        const unsent = this._bookMemoUnsent(m.asin, m.dest);
        if (unsent) {
            const own = this._detailMemoOwn(m);
            const draft = this._bookMemoDraftTries?.get(this._bookMemoDraftKey(m.asin, m.dest)); // 残った書きかけの送り直しの結果
            if (own ? own.stopped : draft === 'conflict') return show(unsent.body, conflict());
            if ([...(this._bookMemoSends?.values() || [])].includes(m.asin)) return show(unsent.body, { text: '保存中' });
            if (own && own.failed && !(this.books || []).some((b) => b.asin === m.asin)) return show(unsent.body, { text: '蔵書に無い本のため、保存できませんでした。', bad: true });
            if (own ? own.failed : draft === 'failed') return show(unsent.body, { text: FAILED, bad: true, act: 'resave', label: 'もう一度保存' });
            return show(unsent.body, { text: '未保存' });
        }
        if (!this._detailMemoMarked(m)) return show('');
        if (m.state === 'ready') return show(m.body);
        if (m.state === 'failed') return { body: null, btn: '', text: '読書ノートを読み込めませんでした。', bad: true, act: 'reread', label: 'もう一度読み込む' };
        return { body: null, btn: '', text: '読み込み中' };
    }

    /** 変わった所だけ書き換える (読んでいる途中の位置と、フォーカスを保つ) */
    _detailMemoRender(m) {
        const section = document.querySelector('#book-detail-pane [data-section="long-memo"]');
        if (!section || this._detailMemo !== m) return;
        const v = this._detailMemoView(m);
        const hadFocus = section.contains(document.activeElement);
        const put = (sel, key, html) => {
            const el = section.querySelector(sel);
            if (!el || el._noteKey === key) return;
            el._noteKey = key;
            el.innerHTML = html();
        };
        put('[data-note-act]', v.btn === 'edit' ? 'edit' : '', () => (v.btn === 'edit' ? this._detailMemoBtnHtml(m.asin, true) : ''));
        put('[data-note-body]', v.body != null ? `body:${v.body}` : v.btn, () => (v.body != null
            ? `<div class="bd-note-clip" id="bd-note-clip"><div class="md-body bd-note-md">${this.pluginAPI.renderMarkdown(v.body)}</div></div>
                <button class="btn btn-secondary bd-btn bd-note-more" data-note-do="more" aria-controls="bd-note-clip" type="button" hidden></button>`
            : v.btn === 'write' ? this._detailMemoBtnHtml(m.asin, false) : ''));
        this._putNoteState(section.querySelector('[data-note-state]'), v, (s) => `data-note-do="${s.act}"`);
        this._detailMemoWatch(m, section);
        // 押したボタンが描き直しで消えた時は、節の中の残ったボタンへ移す (キーだけで続けられるように)
        if (hadFocus && !section.contains(document.activeElement)) section.querySelector('[data-note-state] button, .memo-file-btn')?.focus({ preventScroll: true });
    }

    /** 本文の高さが変わるたび (絵が後から届いた・列の幅が変わった) に、畳むかを決め直す */
    _detailMemoWatch(m, section) {
        const md = section.querySelector('.bd-note-md');
        if (this._detailMemoSized !== md) {
            if (this._detailMemoRO) this._detailMemoRO.disconnect();
            this._detailMemoSized = md;
            this._detailMemoRO = md && window.ResizeObserver ? new ResizeObserver(() => { if (this._detailMemo) this._detailMemoFit(this._detailMemo); }) : null;
            if (this._detailMemoRO) this._detailMemoRO.observe(md);
            // 畳んだ下のリンクへ Tab で入った時は、全部出す (見えない所にフォーカスを置かない)
            if (md) md.addEventListener('focusin', (e) => {
                const clip = md.parentElement;
                // ブラウザは focusin より先に、畳んだ枠の中を送ってリンクを見せる (この時は scrollTop が0でない)
                if (!clip.classList.contains('is-clipped') || (!clip.scrollTop && e.target.getBoundingClientRect().bottom <= clip.getBoundingClientRect().bottom)) return;
                clip.scrollTop = 0;
                if (this._detailMemo) this._detailMemoToggle(this._detailMemo);
                e.target.scrollIntoView({ block: 'nearest' }); // 枠を広げると、リンクは下へ動く
            });
        }
        this._detailMemoFit(m);
    }

    /** 長い本文を畳む。畳むのは、畳んだ形 (238＋間8＋ボタン36) より高い時だけ＝畳んだ方が高くなる事は無い */
    _detailMemoFit(m) {
        const md = this._detailMemoSized;
        if (!md || !md.isConnected || !md.clientWidth) return; // 列を畳んでいる間は測れない
        const MAX = 238;
        const clip = md.parentElement;
        const btn = clip.nextElementSibling;
        const long = md.offsetHeight > MAX + 8 + 36;
        const cut = long && !m.expanded;
        clip.classList.toggle('is-clipped', cut);
        clip.style.maxHeight = cut ? `${this._detailMemoCut(md, MAX - 1) + 1}px` : ''; // 1 は下の線
        btn.hidden = !long;
        const open = String(!!m.expanded);
        if (long && btn.getAttribute('aria-expanded') !== open) {
            btn.setAttribute('aria-expanded', open);
            btn.innerHTML = `${m.expanded ? '一部だけ表示' : 'すべて表示'}<span class="h-icon">${window.renderIcon(m.expanded ? 'chevron-up' : 'chevron-down', { size: 14 })}</span>`;
        }
    }

    /** 字の行の途中で切れない高さ (max 以下)。行が無い・大きい絵だけの時は max のまま */
    _detailMemoCut(md, max) {
        const top = md.getBoundingClientRect().top;
        const walker = document.createTreeWalker(md, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        const lines = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.data.trim()) continue;
            range.selectNodeContents(n);
            const rects = [...range.getClientRects()].map((r) => [r.top - top, r.bottom - top]);
            if (rects.length && rects[0][0] > max) break;
            lines.push(...rects);
        }
        let cut = max;
        for (let hit = true; hit;) {
            hit = false;
            for (const [a, b] of lines) if (a < cut && b > cut) { cut = Math.floor(a) - 1; hit = true; }
        }
        return cut > max / 2 ? cut : max;
    }

    _detailMemoToggle(m) {
        m.expanded = !m.expanded;
        this._detailMemoFit(m);
        const section = this._detailMemoSized && this._detailMemoSized.closest('.bd-section');
        const pane = document.getElementById('book-detail-pane');
        // 長い本文の下で畳んだ時は、節の頭が見える所まで戻す
        if (!m.expanded && section && pane && section.getBoundingClientRect().top < pane.getBoundingClientRect().top) section.scrollIntoView({ block: 'start' });
    }

    // アプリ内 Markdown エディタ (EasyMDE) でメモを開く
    async _openBookMemoInAppEditor(asin, book) {
        const modal = document.getElementById('book-memo-modal');
        const titleEl = document.getElementById('book-memo-fs-title');
        const textareaEl = document.getElementById('book-memo-textarea');
        if (!modal || !textareaEl) return;
        // 別のタブで保存先が替わったページで開くと、新しい保存先の本文を読み、書きかけもその保存先の名前で残る。開かずに知らせる (イシュー#1166)
        if (window.SyncConfigManager && window.SyncConfigManager.pageMoved()) return;

        // ハヘロ追加決裁(2026-10-13 01:22): ヘッダーの「長文メモ: 」接頭辞を外し書名だけ出す
        // (書名を少しでも長く見せるため)。読み上げ用に aria-label/title には接頭辞つきを残す。
        if (titleEl) {
            const plain = book.title || asin;
            titleEl.textContent = plain;
            titleEl.setAttribute('aria-label', `読書ノート: ${plain}`);
            titleEl.setAttribute('title', `読書ノート: ${plain}`);
        }
        this._bookMemoShowStatus('loading');
        this._bookMemoWasNew = false;
        this._renderBookMemoTplEntry(); // イシュー#819: テンプレートの登録がある時だけ、「…」に［テンプレートを挿入］
        this._bookMemoDropFailToast(asin); // 閉じた後の失敗の知らせは、開き直したら画面の中の状態に任せる
        textareaEl.placeholder = '';
        textareaEl.readOnly = false;

        // 前の読書ノートが開いたままなら、書きかけを送ってから捨てる (イシュー#1173。エディタに残った字は _mdeValue が写す)
        if (this._bookMemoAuto) { const prev = this._bookMemoAuto; this._bookMemoLeaveFlush(); if (prev.timer) clearTimeout(prev.timer); this._bookMemoAuto = null; }
        if (this._bookMemoEditor) {
            this._mdeDestroyEditor(this._bookMemoEditor);
            this._bookMemoEditor = null;
        }

        let existing = null;
        try {
            existing = await this.storage.readBookMemo(asin, book.title);
        } catch (e) {
            // 読込失敗 (通信/認証/権限エラー等) は「まだ書いていない」と取り違えない。
            // テンプレートで開いて保存すると、既存の長文メモを空/テンプレで上書きしてしまうため、
            // ここで止めてエディタを作らない (保存導線の _bookMemoEditorContext も張らない)。
            // ctx/editorが無い間は「←」(_bookMemoFsDone)も保存せず閉じるだけになる(イシュー#282)。
            console.error('長文メモ読み込みに失敗:', e);
            this._bookMemoEditorContext = null;
            textareaEl.value = '';
            this._overlays().open(modal, { kind: 'modal', size: 'full', hist: false }); // 重なり管理役 (イシュー#367): 全画面
            this._surface().open('book-memo-modal', { close: (o) => this._bookMemoFsDone(o), extra: { asin } });
            this._bookMemoLoadFailed(textareaEl);
            return;
        }
        // base = 保存先に届いている本文 (無ければ null)。本文が空のファイルは「まだ無い」と同じくテンプレートから始める (イシュー#1173 K5)
        const read = existing == null ? null : BookshelfStorage.splitFrontmatter(existing);
        const base = read ? read.body : null;
        let frontmatter = read ? read.frontmatter : null;
        let body = base;
        const openedNew = base == null || !base.trim();
        if (openedNew) {
            const tpl = BookshelfStorage.splitFrontmatter(this.storage.buildBookMemoTemplate(book, this.pluginAPI?.getBookMemoTemplateBody?.(book)));
            body = tpl.body;
            if (!frontmatter) frontmatter = tpl.frontmatter;
            this._bookMemoWasNew = true; // イシュー#819: 新しく作った (未編集なら一覧で選んだ物と入れ替える)
        }
        // frontmatter はアプリ内では見せない (ADR-024)。保存時に再結合するため保持
        this._bookMemoFrontmatter = frontmatter;
        // 自動の保存の状態 (イシュー#1173)。clean = 届いている状態に当たるエディタの本文 (新しい時はテンプレートのまま)。
        // seen = base を読んだ (書いた) 時のファイルの全文。base と一緒に進め、確かめていない間は null (題を変えた後に残る元のファイルが、
        // 自分の古い写しかを見分けるため、書く時に保存の層へ渡す・イシュー#1198)
        const st = { asin, title: book.title, dest: this._bookMemoDest(), base, seen: existing, clean: body, tplBody: openedNew ? body : null, openedNew, frontmatter, body, editor: null, timer: null, sending: null, again: false, stopped: false, failed: false, askedOnClose: false };
        // 端末の書きかけ (K8): 保存先と同じなら消す。保存先が書きかけの元のままなら本文に入れて送る。どちらでもなければ本文に入れ、送らずに箱を1回出す
        const draft = this._bookMemoUnsent(asin, st.dest);
        let resend = false;
        if (draft) {
            if (draft.body === body || (base != null && draft.body === base)) this._bookMemoDraftDrop(asin, st.dest);
            else {
                st.body = draft.body;
                if ((draft.base ?? null) === base) resend = true;
                else { st.stopped = true; st.base = draft.base ?? null; st.seen = null; } // 元は書きかけの元のまま。今の保存先を元にすると、選ばずに閉じた後の送り直しが相手の字へ上書きする
                if (draft.memory) this._bookMemoDraftPut(st, st.body); // 前は端末に書けなかった分。書けるようになっていれば残す
            }
        }
        textareaEl.value = st.body;
        st.snap = st.body; // ［開いた時の中身に戻す］の控え。記事と同じく、端末の書きかけを本文に入れた後の姿を控える
        if (!this._bookMemoLast) this._bookMemoLast = new Map();
        this._bookMemoLast.set(asin, st); // 閉じた後の［もう一度保存］が、後から開き直した分より古い本文を送らないため

        // 重なり管理役 (イシュー#367): 全画面 (full・設計案 19 §5「編集に集中する」)。履歴は従来どおり _modalHistPush/Pop
        this._overlays().open(modal, { kind: 'modal', size: 'full', hist: false });
        this._surface().open('book-memo-modal', { close: (o) => this._bookMemoFsDone(o), extra: { asin } });

        try {
            await this._ensureEasyMDELoaded();
        } catch (e) {
            console.error('EasyMDE読み込みに失敗:', e);
            this._bookMemoLoadFailed(textareaEl);
            return;
        }
        // モーダルを開いた後の非同期読み込みなので、待っている間にモーダルが閉じられている
        // 可能性がある (閉じた後に旧テキストエリアへエディタを生やさないためのガード)。
        if (!modal.classList.contains('show')) return;
        // イシュー#279: EasyMDE生成は _openMdEditor (文章ブロック全画面と共通)。
        // showStatus:false (EasyMDE内蔵の行数/単語数バーは使わない)。上の帯に出すのは保存の状態だけ (イシュー#1173)。
        const onChange = (md) => this._bookMemoOnChange(st, md);
        this._bookMemoEditor = this._openMdEditor({ textareaEl, compact: false, showStatus: false, autoFocusIfWide: true, onChange }); // PC 幅は開いたら本文へ (打った字が本文に入る)。狭い幅は今のまま (キーボードが急に出ない)
        this._bookMemoEditorContext = { asin, title: book.title };
        st.editor = this._bookMemoEditor;
        this._bookMemoAuto = st;
        if (this._bookMemoKbOff) this._bookMemoKbOff();
        this._bookMemoKbOff = this._watchFsKeyboard(modal, () => this._bookMemoEditor); // イシュー#990: キーボードの上で本文の欄を終える
        this._bookMemoInitial = body;   // 新しく作ってまだ変えていないかの判定用 (テンプレートの入れ替え)
        if (st.stopped) this._bookMemoStatus(st, 'conflict');
        else if (resend) { this._bookMemoStatus(st, 'saving'); this._bookMemoSchedule(st); }
        else this._bookMemoStatus(st, this._bookMemoRestKind(st));
        if (st.stopped) this._bookMemoAskOnce(st); // 次に開いた時に1回 (K7)。待たない
    }

    // ===== 読書ノートの自動の保存 (イシュー#1173) =====
    // 決まりは記事と同じ: 打った字はまず端末の書きかけ (localStorage・同期しない) に残し、最後の入力から
    // ART_REMOTE_FLUSH_DEBOUNCE_MS (記事と同じ定数) の後に保存先へ1回送り、届いてから書きかけを消す。閉じた時と画面を離れた時は
    // 待たずに送る。別の端末が変えていた時 (StorageAdapter.isRemoteConflict) は、選ぶまで送らない (書きかけは書き続ける)。
    // 開いている読書ノート1つ分の状態を this._bookMemoAuto に持つ (作るのは _openBookMemoInAppEditor)。

    /** 今の保存先を見分ける鍵 (方式＋つなぎ先。フォルダは名前も)。書きかけは、書いた時の保存先でだけ使う */
    _bookMemoDest() {
        let key = '';
        try { key = window.SyncConfigManager ? window.SyncConfigManager.destinationKey(window.SyncConfigManager.load()) : ''; } catch (_) { key = ''; }
        return key === 'local' && this.obsidianDirHandle && this.obsidianDirHandle.name ? `local|${this.obsidianDirHandle.name}` : key;
    }

    /** 端末の書きかけの鍵 (記事の bookshelf_art_draft_* と同じ並び)。保存先ごとに分ける＝別の保存先の書きかけを読まない・送らない・消さない */
    _bookMemoDraftPrefix() { return 'bookshelf_memo_draft_'; }
    _bookMemoDraftKey(asin, dest) { return `${this._bookMemoDraftPrefix()}${asin}@${dest}`; }

    _bookMemoDraftRead(asin, dest) {
        try {
            const d = JSON.parse(localStorage.getItem(this._bookMemoDraftKey(asin, dest)) || 'null');
            return d && typeof d.body === 'string' && d.asin === asin && d.dest === dest ? d : null;
        } catch (_) { return null; }
    }

    /** 届いていない本文: 端末の書きかけ。端末に書けなかった時は、この起動の中で最後に開いた分に残る本文を同じに扱う */
    _bookMemoUnsent(asin, dest) {
        const draft = this._bookMemoDraftRead(asin, dest);
        const last = this._bookMemoLast?.get(asin);
        if (!last || last.dest !== dest || (draft && !last.draftFailed) || this._bookMemoDelivered(last, last.body)) return draft;
        return { body: this._bookMemoOut(last, last.body), base: last.base, memory: true };
    }

    /** 送る物が無い: 届いている本文と同じ・無かった所へ空を書くだけ (K4) */
    _bookMemoDelivered(st, shown) {
        const body = this._bookMemoOut(st, shown);
        return shown === st.clean || body === st.base || (st.base == null && !body.trim());
    }

    _bookMemoDraftDrop(asin, dest) {
        try { localStorage.removeItem(this._bookMemoDraftKey(asin, dest)); } catch (_) { /* 消せなくても続ける */ }
    }

    /** 書きかけを端末に書く (同期)。届いている本文と同じなら消す。書けなくても投げない (打つのも保存先へ送るのも止めない) */
    _bookMemoDraftPut(st, body) {
        if (body === st.clean) { this._bookMemoDraftDrop(st.asin, st.dest); st.draftFailed = false; return; }
        try {
            localStorage.setItem(this._bookMemoDraftKey(st.asin, st.dest), JSON.stringify({
                asin: st.asin, title: st.title, dest: st.dest, updatedAt: Date.now(), body: this._bookMemoOut(st, body), base: st.base, baseKind: 'delivered', wasNew: st.openedNew
            }));
            this._bookMemoDraftFailed = false;
            st.draftFailed = false;
        } catch (e) {
            if (!this._bookMemoDraftFailed) {
                console.warn('読書ノートの書きかけを端末に残せませんでした:', e);
                toast('書きかけをこの端末に残せませんでした。', { type: 'error' }); // 書けない間は1回だけ
            }
            this._bookMemoDraftFailed = true;
            st.draftFailed = true; // 端末に在る書きかけは、在っても古い写し
        }
    }

    /** 状態の字は、その読書ノートがまだ開いている時だけ書く (閉じた後・別の本を開いた後は触らない) */
    _bookMemoLive(st) { return !!st && this._bookMemoAuto === st && this._bookMemoEditor === st.editor; }
    _bookMemoStatus(st, kind) { if (this._bookMemoLive(st)) this._bookMemoShowStatus(kind); }

    /** 上の帯の状態の字と、その横のボタン (失敗＝もう一度保存・食い違いで止めた＝どちらを残すか選ぶ)。短い字を出し、長い説明は title (記事の _artSetSaveStatus と同じ) */
    _bookMemoShowStatus(kind) {
        const V = {
            loading: { text: '読み込み中' },
            unread: { text: '読み込めませんでした', detail: '読み込めませんでした。接続を確認して開き直してください。', bad: true },
            saving: { text: '保存中' },
            saved: { text: '保存済み' },
            failed: { text: '保存できませんでした', detail: '保存できませんでした。通信を確かめてください。', bad: true, act: 'もう一度保存' },
            conflict: { text: '未保存', detail: kind === 'conflict' ? CONFLICT_DIALOG.title : '', bad: true, act: 'どちらを残すか選ぶ' }
        };
        const v = V[kind] || { text: '' };
        const el = window.SaveStatus.set(document.getElementById('book-memo-status'), v.text, { state: v.bad ? 'error' : '' });
        if (el) { if (v.detail) el.title = v.detail; else el.removeAttribute('title'); }
        const btn = document.getElementById('book-memo-fs-act');
        if (btn) { btn.hidden = !v.act; btn.textContent = v.act || ''; }
    }

    /** 送る物が無い時の状態: 保存先に届いている物が在れば「保存済み」、まだ何も無ければ空 */
    _bookMemoRestKind(st) { return st.base != null && st.base.trim() ? 'saved' : ''; }

    /** 読めなかった時: 帯は短い字、書く所に長い説明。書いても保存されないので打てなくする */
    _bookMemoLoadFailed(textareaEl) {
        this._bookMemoShowStatus('unread');
        textareaEl.placeholder = '読み込めませんでした。接続を確認して開き直してください。';
        textareaEl.readOnly = true;
    }

    /** 保存先と書きかけに出す本文。開いた時に無かった読書ノートで、中身がテンプレートのままの時は「空」(空にした時と同じ扱い) */
    _bookMemoOut(st, shown) { return st.openedNew && shown === st.tplBody ? '' : shown; }

    /** エディタの本文が変わった: すぐ端末に残し、保存先へ送る予約を取り直す。食い違いで止めている間は予約しない */
    _bookMemoOnChange(st, md) {
        if (this._bookMemoAuto !== st) return;
        st.body = md;
        this._bookMemoDraftPut(st, md);
        if (st.stopped) return;
        this._bookMemoStatus(st, 'saving'); // まだ届いていないので「保存済み」のままにしない
        this._bookMemoSchedule(st);
    }

    _bookMemoSchedule(st) {
        if (st.timer) clearTimeout(st.timer);
        st.timer = setTimeout(() => { st.timer = null; this._bookMemoFlush(st); }, ART_REMOTE_FLUSH_DEBOUNCE_MS);
    }

    /** 保存先へ送る (1本ずつ)。送っている間に呼ばれたら、終わった後にもう1回送る。返り値は 'sent'・'same'・'conflict'・'failed'・'stopped'・'moved' (保存先が替わった)・'gone' (蔵書に無い) */
    _bookMemoFlush(st) {
        if (!st) return Promise.resolve('same');
        if (st.timer) { clearTimeout(st.timer); st.timer = null; }
        if (st.stopped) return Promise.resolve('stopped');
        if (this._bookMemoLive(st)) st.body = this._mdeValue(st.editor); // 送る中身は、送り始めた時の写し (K3)
        if (st.sending) { st.again = true; return st.sending; }
        if (!this._bookMemoSends) this._bookMemoSends = new Map(); // 送信 → 本の番号
        const run = (async () => {
            await null; // run を控えてから始める
            try {
                for (;;) {
                    st.again = false;
                    const r = await this._bookMemoSendOnce(st);
                    if (r !== 'sent' || !st.again) { this._bookMemoAfterSend(st, r); return r; }
                }
            } catch (e) {
                console.error('読書ノートの保存に失敗:', e);
                this._bookMemoStatus(st, 'failed');
                this._bookMemoAfterSend(st, 'failed');
                return 'failed';
            } finally {
                st.sending = null;
                this._bookMemoSends.delete(run);
                this._detailMemoFromEditor(st);
            }
        })();
        st.sending = run;
        this._bookMemoSends.set(run, st.asin);
        return run;
    }

    /** 進んでいる送信が全部終わるのを待つ (試験と、離れる前の確かめ用) */
    async _bookMemoSettled() {
        while (this._bookMemoSends && this._bookMemoSends.size) await Promise.all([...this._bookMemoSends.keys()]);
    }

    async _bookMemoSendOnce(st) {
        if (this._bookMemoLive(st)) st.body = this._mdeValue(st.editor);
        const shown = st.body;
        const body = this._bookMemoOut(st, shown);
        // 届いている本文と同じ・無かった所へ空を書くだけ、の時は送らない (K4)
        if (this._bookMemoDelivered(st, shown)) {
            this._bookMemoDraftDrop(st.asin, st.dest);
            st.failed = false;
            this._bookMemoStatus(st, this._bookMemoRestKind(st));
            return 'same';
        }
        // 書いた時の保存先へだけ、本の今の題のファイルへだけ送る。閉じた後の送り直しの間に、保存先や題が替わっている事が在る
        const held = this._bookMemoHeld(st);
        if (held) return held;
        const title = this._bookMemoTitle(st);
        this._bookMemoStatus(st, 'saving');
        // 保存先に無かった読書ノートを初めて送る前に、もう一度読む。ハブと GitHub は、「無い」と読んだ後に別の端末が作った
        // ファイルを照合せずに上書きするため (端末のフォルダは保存の層が止める)。在って中身が違えば、食い違いとして止める。
        // 題が替わって別のファイルへ書く時も同じ (元の本文のままか、送る本文と同じ時だけ書く)
        if (st.base == null || title !== st.title) {
            let now;
            try {
                now = await this.storage.readBookMemo(st.asin, title);
            } catch (e) {
                console.error('読書ノートの保存の前の読み込みに失敗:', e);
                st.failed = true;
                if (typeof this._watchSyncRecovery === 'function') this._watchSyncRecovery(); // 通信が戻った時・タブに戻った時に送り直す
                this._bookMemoStatus(st, 'failed');
                return 'failed';
            }
            const there = now == null ? null : BookshelfStorage.splitFrontmatter(now).body;
            if (there != null && there !== body && there !== st.base) {
                st.stopped = true;
                this._bookMemoStatus(st, 'conflict');
                return 'conflict';
            }
            const changed = this._bookMemoHeld(st); // 読んでいる間に替わった
            if (changed) return changed;
            if (this._bookMemoTitle(st) !== title) return this._bookMemoSendOnce(st);
            st.seen = now;
        }
        const text = BookshelfStorage.joinFrontmatter(st.frontmatter, body);
        try {
            await this.storage.writeBookMemo(st.asin, title, text, { seen: st.seen });
        } catch (e) {
            console.error('読書ノートの保存に失敗:', e);
            if (StorageAdapter.isRemoteConflict(e)) {
                st.stopped = true; // 選ぶまで、自動でも送り直しでも送らない (K7)
                this._bookMemoStatus(st, 'conflict');
                return 'conflict';
            }
            st.failed = true;
            if (typeof this._watchSyncRecovery === 'function') this._watchSyncRecovery(); // 通信が戻った時・タブに戻った時に送り直す
            this._bookMemoStatus(st, 'failed');
            return 'failed';
        }
        st.failed = false;
        st.title = title;
        if (this._bookMemoLive(st) && this._bookMemoEditorContext) this._bookMemoEditorContext.title = title;
        st.base = body;
        st.seen = text;
        st.clean = shown;
        // 端末に書けなかった時に残っている書きかけは、送った本文より古い写しなので消す (残すと、後の送り直しが新しい字へ上書きする)。
        // それ以外で書きかけを消すのは、送った本文と同じ時だけ。送っている間に打った字が入っていたら、元 (base) だけ進めて残す
        const d = this._bookMemoDraftRead(st.asin, st.dest);
        if (d && (d.body === body || st.draftFailed)) this._bookMemoDraftDrop(st.asin, st.dest);
        else if (d) { try { localStorage.setItem(this._bookMemoDraftKey(st.asin, st.dest), JSON.stringify({ ...d, base: body })); } catch (_) { /* 次の入力で書き直す */ } }
        await this._bookMemoSetMark(st.asin, !!body.trim());
        await this._bookMemoSaveIfRenamed(st, title);
        this._bookMemoStatus(st, this._bookMemoLive(st) && this._mdeValue(st.editor) !== shown ? 'saving' : 'saved'); // 送っている間に打った字が在れば、まだ「保存済み」と言わない
        return 'sent';
    }

    /** 送っている間に題が変わっていたら、まとめ保存をもう1回予約する。移動待ちの記録は届いた時に決まるので、先に走った保存には載っていない (イシュー#1207)。
     *  字はもう届いているので、ここの失敗で読書ノートの保存を失敗にしない */
    async _bookMemoSaveIfRenamed(st, sentTitle) {
        if (this._bookMemoTitle(st) === sentTitle) return;
        try { await this.saveUserData(); } catch (e) { console.warn('読書ノートの題の変更の保存を予約できませんでした:', e); }
    }

    /** 本の今の題 (ファイル名に使う)。開いている間に蔵書から消えた時は、開いた時の題 */
    _bookMemoTitle(st) {
        const book = (this.books || []).find((b) => b.asin === st.asin);
        return book ? book.title : st.title;
    }

    /** 送ってはいけない時のわけ (送ってよければ null)。書きかけは残す */
    _bookMemoHeld(st) {
        const live = this._bookMemoLive(st);
        const dest = this._bookMemoDest();
        let r = null;
        if (dest !== st.dest) r = live || dest === 'local' ? 'failed' : 'moved'; // local だけ＝フォルダの許可が切れた・つながっていない
        else if (!live && !(this.books || []).some((b) => b.asin === st.asin)) r = 'gone';
        if (!r) return null;
        st.failed = true;
        if (r === 'failed' && typeof this._watchSyncRecovery === 'function') this._watchSyncRecovery();
        this._bookMemoStatus(st, 'failed');
        return r;
    }

    /** まとめ保存に載せる読書ノートの移動のうち、その本の読書ノートを今送っている・送り終わった物を外す (古い中身を新しい字へ上書きしない)。
     *  送り終わると、移動の記録は「元を消す」に替わる (BookshelfStorage.writeBookMemo)。外した分は次の保存で片付く */
    _bookMemoHoldMoves({ entries, records }) {
        const sending = new Set(this._bookMemoSends ? this._bookMemoSends.values() : []);
        const held = records.filter((r) => {
            if (r.kind !== 'memo-move') return false;
            const book = (this.books || []).find((b) => this.storage.bookMemoPath(b.asin, b.title) === r.to);
            return !!book && (sending.has(book.asin) || this.storage.bookMemoFullPath(book.asin, book.title) !== r.from);
        });
        if (!held.length) return { entries, records };
        const paths = new Set(held.flatMap((r) => [r.from, r.to, ...(r.via || [])]));
        return { entries: entries.filter((e) => !paths.has(e.path)), records: records.filter((r) => !held.includes(r)) };
    }

    /** 送り終わった後: 画面を閉じた後に届かなかった時だけ、閉じるまで残す知らせを出す (画面が開いている間は上の帯に出る) */
    _bookMemoAfterSend(st, r) {
        if (r === 'sent' || r === 'same') { this._bookMemoDropFailToast(st.asin); return; }
        if (this._bookMemoLive(st) || r === 'stopped') return;
        if (this._bookMemoLast?.get(st.asin) !== st) return; // 後から同じ本を開き直している
        this._bookMemoDropFailToast(st.asin);
        if (!this._bookMemoFailToasts) this._bookMemoFailToasts = new Map();
        const conflict = r === 'conflict';
        const other = { moved: '保存先が変わったため、保存できませんでした。', gone: '蔵書に無い本のため、保存できませんでした。' }[r];
        const item = toast(conflict ? `保存できませんでした。${CONFLICT_DIALOG.title}。` : other || '保存できませんでした。通信を確かめてください。', {
            type: 'error', duration: Infinity,
            action: conflict
                ? { label: 'どちらを残すか選ぶ', onClick: () => this.openOrCreateBookMemo(st.asin) } // 開くと書きかけが入り、選ぶ箱が1回出る
                : other ? null // 保存先の替わり・蔵書に無い本は、押しても同じ失敗になるので × だけ。書きかけは残る
                : { label: 'もう一度保存', onClick: () => { if (this._bookMemoLast?.get(st.asin) === st) this._bookMemoFlush(st); } }
        });
        if (item) this._bookMemoFailToasts.set(st.asin, item);
    }

    _bookMemoDropFailToast(asin) {
        const item = this._bookMemoFailToasts?.get(asin);
        if (!item) return;
        this._bookMemoFailToasts.delete(asin);
        item.remove();
    }

    /** 印 (notes[asin].hasDetailMemo) と saveUserData は、印の値が変わる時だけ (K5) */
    async _bookMemoSetMark(asin, on) {
        const notes = this.userData.notes;
        if (!!(notes[asin] && notes[asin].hasDetailMemo) === on) return;
        if (!notes[asin]) notes[asin] = { memo: '', rating: 0 };
        const prevNote = { ...notes[asin] };
        if (on) notes[asin].hasDetailMemo = true; else delete notes[asin].hasDetailMemo;
        NoteFields.stamp(asin, prevNote, notes[asin]); // 長文メモの日付は写さない (イシュー#853・ADR)
        this._applyDetailMemoEverywhere(asin); // イシュー#611: 詳細のボタンの字を合わせる
        await this.saveUserData();
    }

    /** 画面を離れる時 (beforeunload・pagehide・裏へ回った): 端末に残し、待たずに送る */
    _bookMemoLeaveFlush() {
        const st = this._bookMemoAuto;
        if (!st || !st.editor) return;
        st.body = this._mdeValue(st.editor);
        this._bookMemoDraftPut(st, st.body);
        this._bookMemoFlush(st);
    }

    /** もう一度保存 (失敗の後)。食い違いで止めている時は箱を出す */
    _bookMemoRetry() {
        const st = this._bookMemoAuto;
        if (!st) return Promise.resolve('same');
        if (st.stopped) return this._bookMemoAskOnce(st);
        return this._bookMemoFlush(st);
    }

    /** 通信が戻った・タブに戻った: 開いている読書ノートの失敗した分を送り直し、残った書きかけを送る */
    _bookMemoRecover() {
        const st = this._bookMemoAuto;
        if (st && st.failed && !st.stopped) this._bookMemoFlush(st);
        this._detailMemoRecover();
        return this._bookMemoRecoverDrafts();
    }

    /** 詳細で読めなかった読書ノートを読み直す (通信が戻った・起動の読み直しが通った) */
    _detailMemoRecover() { if (this._detailMemo && this._detailMemo.state === 'failed') this._detailMemoSync({ reread: true }); }

    /** 残った書きかけの送り直し (K9): 1件ずつ、保存先を読んでから、書きかけの元のままの時だけ送る。読まずに送らない */
    async _bookMemoRecoverDrafts() {
        if (this._bookMemoRecovering) return;
        this._bookMemoRecovering = true;
        try {
            const dest = this._bookMemoDest();
            const prefix = this._bookMemoDraftPrefix();
            const keys = [];
            try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(prefix)) keys.push(k); } } catch (_) { return; }
            let later = 0;
            for (const key of keys) {
                let d = null;
                try { d = JSON.parse(localStorage.getItem(key)); } catch (_) { continue; }
                // 別の保存先 (別のアカウント・リポジトリ・フォルダ) の書きかけは、送らず、消しもしない
                if (!d || typeof d.body !== 'string' || d.dest !== dest || key !== this._bookMemoDraftKey(d.asin, dest)) continue;
                // 今エディタで開いている本は、開いている側の道だけが送る
                if (this._bookMemoAuto && this._bookMemoAuto.asin === d.asin) continue;
                // 端末に書けなくなった後の字が届かずに残っている本は、端末の書きかけの方が古いので送らない (新しい方は、知らせのボタンか開き直した時に送る)
                const last = this._bookMemoLast?.get(d.asin);
                if (last && last.draftFailed && last.dest === dest && !this._bookMemoDelivered(last, last.body)) continue;
                // 書いたばかりの物は、別のタブが書いている途中かもしれないので、少し後で見直す
                const wait = 2 * ART_REMOTE_FLUSH_DEBOUNCE_MS - (Date.now() - (Number(d.updatedAt) || 0));
                if (wait > 0) { later = Math.max(later, wait); continue; }
                // ファイル名は本の今の題で決める。蔵書に無い本の書きかけは送らずに残す
                const book = (this.books || []).find((b) => b.asin === d.asin);
                if (!book) continue;
                if (this._bookMemoDest() !== dest) return; // 前の1件の間に保存先が替わった
                let failed = false;
                const run = this._bookMemoRecoverOne(key, d, book).catch((e) => { failed = !StorageAdapter.isRemoteConflict(e); console.warn('読書ノートの書きかけを送れませんでした:', e); });
                if (!this._bookMemoSends) this._bookMemoSends = new Map();
                this._bookMemoSends.set(run, d.asin);
                this._detailMemoSync({ asin: d.asin });
                try { await run; } finally { this._bookMemoSends.delete(run); }
                this._bookMemoAfterRecover(d, book.title, failed);
            }
            if (later > 0 && !this._bookMemoRecoverTimer) {
                this._bookMemoRecoverTimer = setTimeout(() => { this._bookMemoRecoverTimer = null; this._bookMemoRecoverDrafts(); }, later + 100);
            }
        } finally {
            this._bookMemoRecovering = false;
        }
    }

    /** 書きかけの送り直しが1件終わった後: 残ったわけを控えて、詳細に出す (イシュー#1204)。
     *  通信の失敗でないのに同じ書きかけが残っている＝別の端末も変えていた。送り直しの読みで照合の版が進んでいるので、閉じた後の［もう一度保存］が
     *  そのまま送ると相手の字を上書きする。選ぶまで送らない印を立て、出ている知らせも選ぶ方へ替える */
    _bookMemoAfterRecover(d, title, failed) {
        if (!this._bookMemoDraftTries) this._bookMemoDraftTries = new Map();
        const key = this._bookMemoDraftKey(d.asin, d.dest);
        const now = this._bookMemoDraftRead(d.asin, d.dest);
        const left = !!now && now.body === d.body && (now.base ?? null) === (d.base ?? null);
        const moved = this._bookMemoDest() !== d.dest || this._bookMemoTitle(d) !== title || this._bookMemoAuto?.asin === d.asin; // 送らずに残した
        this._bookMemoDraftTries.delete(key);
        if (left && !moved) {
            this._bookMemoDraftTries.set(key, failed ? 'failed' : 'conflict');
            if (failed) this._watchSyncRecovery();
            else {
                const last = this._bookMemoLast?.get(d.asin);
                if (last && last.dest === d.dest && !last.stopped && !this._bookMemoDelivered(last, last.body)) {
                    last.stopped = true;
                    if (this._bookMemoFailToasts?.has(d.asin)) this._bookMemoAfterSend(last, 'conflict');
                }
            }
        }
        this._detailMemoSync({ asin: d.asin });
    }

    async _bookMemoRecoverOne(key, d, book) {
        const title = book.title;
        const existing = await this.storage.readBookMemo(d.asin, title);
        // 読んでいる間に、保存先・題が替わった・その本を開いた: 送らずに残す (次の送り直しか、開いた側が送る)
        if (this._bookMemoDest() !== d.dest || this._bookMemoTitle(d) !== title || this._bookMemoAuto?.asin === d.asin) return;
        const read = existing == null ? null : BookshelfStorage.splitFrontmatter(existing);
        const remote = read ? read.body : null;
        const last = this._bookMemoLast?.get(d.asin);
        const arrived = (text) => { // 閉じた後に残る控えにも、届いた事を写す (text = 保存先に在るファイルの全文)
            if (!last || last.dest !== d.dest || last.base !== (d.base ?? null)) return;
            last.base = d.body;
            last.seen = text;
            if (this._bookMemoOut(last, last.body) === d.body) last.clean = last.body;
        };
        const drop = () => { try { localStorage.removeItem(key); } catch (_) { /* 続ける */ } };
        if (remote != null && d.body === remote) { arrived(existing); drop(); return; }
        if ((d.base ?? null) !== remote) return; // 相手も変えていた: 黙って残す。開いた時に箱を出す
        if (remote == null && !d.body.trim()) { drop(); return; }
        const frontmatter = read ? read.frontmatter
            : BookshelfStorage.splitFrontmatter(this.storage.buildBookMemoTemplate(book, this.pluginAPI?.getBookMemoTemplateBody?.(book))).frontmatter;
        const text = BookshelfStorage.joinFrontmatter(frontmatter, d.body);
        await this.storage.writeBookMemo(d.asin, title, text, { seen: existing });
        arrived(text);
        // 送っている間に書きかけが変わっていたら (別のタブ)、元だけ進めて残す
        let now = null;
        try { now = JSON.parse(localStorage.getItem(key)); } catch (_) { now = null; }
        if (now && now.body === d.body) drop();
        else if (now) { try { localStorage.setItem(key, JSON.stringify({ ...now, base: d.body })); } catch (_) { /* 続ける */ } }
        await this._bookMemoSetMark(d.asin, !!d.body.trim());
        await this._bookMemoSaveIfRenamed(d, title);
        this._bookMemoDropFailToast(d.asin);
    }

    // 読書ノートを閉じる (「←」・Esc・戻る)。端末に残し、待たずに送って閉じる (送信の終わりを待たせない)。
    // 食い違いで止めている時は、閉じる前に1回だけ箱を出す。選ばずに箱を閉じたら、書きかけを残してそのまま閉じる。
    // 読込失敗時 (_bookMemoAuto/_bookMemoEditor が無い) は閉じるだけ。
    async _bookMemoFsDone({ fromHistory = false } = {}) {
        const st = this._bookMemoAuto;
        const editor = this._bookMemoEditor;
        if (!st || !editor || st.editor !== editor) return this._bookMemoFsClose({ fromHistory });
        if (this._bookMemoBusy === editor) return false; // 箱を出している・選んだ後の通信の間に重ねて押された (イシュー#1157)
        st.body = this._mdeValue(editor); // 打ってすぐ閉じても最後の字まで (イシュー#1055)
        this._bookMemoDraftPut(st, st.body);
        if (st.stopped && !st.askedOnClose) {
            st.askedOnClose = true;
            const asked = this._bookMemoAskOnce(st);
            // 戻るで来た時は、選ぶのを待たずに「まだ開いている」を返す。待つと履歴の段が積み直されず、箱が出ている間の戻るでアプリの外へ出る。
            // 選んだ (か箱を閉じた) 後に、段を1つ戻して閉じる
            if (fromHistory) {
                asked.then(() => { if (this._bookMemoEditor === editor) this._bookMemoFsDone(); });
                return false;
            }
            await asked;
            if (this._bookMemoEditor !== editor) return true; // 箱の間に閉じてある
        }
        this._bookMemoFlush(st);
        return this._bookMemoFsClose({ fromHistory });
    }

    /** 食い違いの箱を出す (重ねて出さない) */
    async _bookMemoAskOnce(st) {
        const editor = st.editor;
        if (this._bookMemoBusy === editor) return 'busy';
        this._bookMemoBusy = editor;
        try { return await this._askBookMemoConflict(st); }
        finally { if (this._bookMemoBusy === editor) this._bookMemoBusy = null; }
    }

    // 別の端末が同じ読書ノートを変えていて送信を止めた時の選択 (イシュー#1157)。
    // 箱は蔵書の食い違いと同じ定義 (js/bookshelf.js CONFLICT_DIALOG)。選ばない限り、保存先もこの端末の本文も変えない。
    async _askBookMemoConflict(st) {
        const editor = st.editor;
        const ctx = { asin: st.asin, title: this._bookMemoTitle(st) };
        const gone = () => this._bookMemoEditor !== editor; // 通信の間に閉じた
        for (;;) {
            const choice = await this._showConflictChoiceDialog('memo-conflict-dialog', this._syncLabel(), ['remote', 'local', 'export'], ctx.title ? `「${ctx.title}」の読書ノート` : '読書ノート');
            if (gone()) return 'gone';
            if (choice === 'export') {
                try { this._exportBookMemo(ctx, editor); toast(CONFLICT_DIALOG.exported, { type: 'success' }); }
                catch (e) { console.warn('読書ノートの書き出しに失敗:', e); toast('書き出せませんでした。', { type: 'error' }); }
                continue;
            }
            if (choice !== 'remote' && choice !== 'local') return 'none'; // 選ばずに閉じた: 止めたまま
            // どちらも保存先を読み直してから進める。読めなければ何も変えずに選び直してもらう (イシュー#645 と同じ型)
            this._bookMemoStatus(st, choice === 'remote' ? 'loading' : 'saving');
            let remote;
            try {
                remote = await this.storage.readBookMemo(ctx.asin, ctx.title);
            } catch (e) {
                console.warn('読書ノートの読み直しに失敗:', e);
                if (gone()) return 'gone';
                this._bookMemoStatus(st, 'conflict');
                toast(choice === 'local' ? CONFLICT_DIALOG.overwriteFailed : '読み込めませんでした。', { type: 'error' });
                continue;
            }
            if (gone()) return 'gone';
            if (choice === 'remote') { this._bookMemoAdoptRemote(ctx, editor, remote); return 'remote'; }
            // この端末の内容で上書き: 読み直した今の保存先を元にして送る
            const body = remote == null ? null : BookshelfStorage.splitFrontmatter(remote).body;
            st.base = body;
            st.seen = remote;
            if (body != null) st.clean = body;
            st.stopped = false;
            this._bookMemoDraftPut(st, this._mdeValue(editor));
            const r = await this._bookMemoFlush(st);
            if (r !== 'conflict' || gone()) return r;
        }
    }

    // 開いたままの本文を、保存先の中身に置き換える。保存先から消えていた・本文が空の時は、開いた時と同じくテンプレートから
    _bookMemoAdoptRemote(ctx, editor, remote) {
        const read = remote == null ? null : BookshelfStorage.splitFrontmatter(remote);
        const base = read ? read.body : null;
        let frontmatter = read ? read.frontmatter : null;
        let body = base;
        const openedNew = base == null || !base.trim();
        if (openedNew) {
            const book = this.books.find((b) => b.asin === ctx.asin) || { asin: ctx.asin, title: ctx.title };
            const tpl = BookshelfStorage.splitFrontmatter(this.storage.buildBookMemoTemplate(book, this.pluginAPI?.getBookMemoTemplateBody?.(book)));
            body = tpl.body;
            if (!frontmatter) frontmatter = tpl.frontmatter;
        }
        this._bookMemoWasNew = openedNew;
        this._mdeFlushPending(editor); // 残った字が、置き換えた後の本文へ遅れて入らないようにする (イシュー#1055)
        this._bookMemoFrontmatter = frontmatter;
        this._bookMemoInitial = body;
        const st = this._bookMemoAuto;
        if (st && st.editor === editor) {
            Object.assign(st, { base, seen: remote, clean: body, tplBody: openedNew ? body : null, openedNew, frontmatter, body, stopped: false, failed: false, snap: body }); // 控えも取り直す＝「戻す」で相手の分を消さない
            this._bookMemoDraftDrop(st.asin, st.dest);
        }
        editor.value(body);
        if (st && st.timer) { clearTimeout(st.timer); st.timer = null; } // 入れ替えただけなので送る物は無い
        if (st) this._bookMemoStatus(st, this._bookMemoRestKind(st));
    }

    // ===== 読書ノートの上の帯の「…」(イシュー#1173) =====
    // 記事を書く画面の「…」と同じ部品 (.art-more-menu) と同じ開け閉め。外側・Esc の配線は js/bookshelf.js (見出しの3択と同じ所)
    _toggleBookMemoMore(force, { fromHistory = false } = {}) {
        const menu = document.getElementById('book-memo-more-menu');
        const btn = document.getElementById('book-memo-more-btn');
        if (!menu || !btn) return;
        const open = typeof force === 'boolean' ? force : menu.hidden;
        const wasOpen = !menu.hidden;
        menu.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        if (open) {
            this._renderBookMemoTplEntry();
            const rev = document.getElementById('book-memo-revert');
            if (rev) {
                if (this._bookMemoChangedSinceOpen()) { rev.removeAttribute('aria-disabled'); rev.removeAttribute('title'); }
                else { rev.setAttribute('aria-disabled', 'true'); rev.title = ART_REVERT_NONE; }
            }
            this._placeAnchoredMenu(btn, menu, { align: 'end', gap: 4 });
        }
        if (open && !wasOpen) this._surface().open('book-memo-more-menu', { opener: btn, close: (o) => this._toggleBookMemoMore(false, o) });
        else if (!open && wasOpen) this._surface().close('book-memo-more-menu', { fromHistory });
    }

    _bookMemoChangedSinceOpen() {
        const st = this._bookMemoAuto;
        return !!(st && st.editor && this._mdeValue(st.editor) !== st.snap);
    }

    /** 開いた時の中身に戻す。保存先へは、打った時と同じ自動の保存の道で届く */
    async _bookMemoRevert() {
        const st = this._bookMemoAuto;
        if (!this._bookMemoLive(st)) return;
        if (!this._bookMemoChangedSinceOpen()) { toast(ART_REVERT_NONE, { type: 'info' }); return; }
        const ok = await confirmDialog({
            title: '開いた時の中身に戻す',
            message: '開いてから書いた分が、全部消えます。',
            okLabel: '戻す', danger: true
        });
        if (!ok || !this._bookMemoLive(st)) return;
        // 開いた時に無かった読書ノートは、初めのテンプレートに戻す＝保存先は「空にした時」と同じになる (_bookMemoOut)
        if (st.openedNew && st.snap === this._bookMemoInitial) { if (st.clean === st.tplBody) st.clean = st.snap; st.tplBody = st.snap; }
        this._mdeFlushPending(st.editor); // 残った字が、戻した後の本文へ遅れて入らないようにする (イシュー#1055)
        st.editor.value(st.snap);
        toast('開いた時の中身に戻しました。', { type: 'success' });
    }

    // 長文メモ: この端末の本文を、保存先と同じファイル名の .md で端末に保存する
    _exportBookMemo(ctx, editor) {
        const content = BookshelfStorage.joinFrontmatter(this._bookMemoFrontmatter, this._mdeValue(editor));
        const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = this.storage.bookMemoFileName(ctx.asin, ctx.title);
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    // 長文メモ: モーダルを閉じて状態をリセットする共通処理
    _bookMemoFsClose({ fromHistory = false } = {}) {
        this._toggleBookMemoMore(false, { fromHistory });
        this._closeBookMemoTplSheet({ fromHistory }); // イシュー#819: 上にテンプレートの一覧が開いていれば先に閉じる
        this._overlays().close('book-memo-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('book-memo-modal', { fromHistory });
        if (this._bookMemoEditor) {
            this._mdeDestroyEditor(this._bookMemoEditor);
            this._bookMemoEditor = null;
        }
        const closed = this._bookMemoAuto;
        if (closed && closed.timer) { clearTimeout(closed.timer); closed.timer = null; }
        this._bookMemoAuto = null; // 送信の途中の分は、送り始めた時の写しで最後まで送る (イシュー#1173 K3)
        // 開いている間のまとめ保存は、この読書ノートの移動 (題の変更) を見送っている。閉じたら送る (イシュー#1212)
        const ctx = this._bookMemoEditorContext;
        if (ctx && typeof this._isSyncReady === 'function' && this._isSyncReady()
            && this.storage.hasBookMemoMove(ctx.asin, ctx.title)) this._scheduleSync();
        this._bookMemoEditorContext = null;
        this._bookMemoFrontmatter = null;
        this._bookMemoInitial = null;
        this._bookMemoWasNew = false;
        if (this._bookMemoKbOff) { this._bookMemoKbOff(); this._bookMemoKbOff = null; } // イシュー#990: キーボードの購読をやめる
        this._detailMemoFromEditor(closed); // 後ろの詳細に、書いた字をすぐ出す (イシュー#1204)
        return true;
    }

    // ===== 全画面の Markdown の面とキーボード (イシュー#990) =====
    // 長文メモの面と、プラグインが api.openMarkdownEditor で開く汎用の面 (#md-face) の両方が使う1つの作り。
    // 開いている間だけ viewport.watchKeyboard を購読し、キーボードの高さ (可視域の下端から窓の下端まで) を
    // 面の css 変数 --fs-kb に入れる＝面の中身の下に同じだけ余白が入り、本文の欄がキーボードの上で終わる
    // (窓ごと縮む形では 0 のまま)。高さが変わったらエディタを測り直してカーソルの行を見える所へ送る。
    // getEditor: 今の EasyMDE を返す関数 (まだ無ければ null)。返り値は購読をやめる関数。
    _watchFsKeyboard(modal, getEditor) {
        const vp = window.viewport;
        if (!modal || !vp || typeof vp.watchKeyboard !== 'function') return () => {};
        let last = -1;
        const off = vp.watchKeyboard((kb) => {
            const inset = kb && kb.open ? kb.inset : 0;
            if (inset === last) return;
            last = inset;
            if (inset > 0) { modal.style.setProperty('--fs-kb', `${inset}px`); modal.setAttribute('data-fs-kb', ''); }
            else { modal.style.removeProperty('--fs-kb'); modal.removeAttribute('data-fs-kb'); }
            const ed = typeof getEditor === 'function' ? getEditor() : null;
            const cm = ed && ed.codemirror;
            if (!cm) return;
            // 測り直しは画面の字を値から描き直す＝まだ値へ写っていない字 (打って80ms 以内) が消える。先に写す (イシュー#1189)
            const remeasure = () => { try { this._mdeFlushPending(ed); cm.refresh(); if (cm.hasFocus()) cm.scrollIntoView(null); } catch (_) { /* 測り直せなくても止めない */ } };
            const composing = cm.display.input.composing;
            if (!composing || composing.done) remeasure();
            else cm.getInputField().addEventListener('compositionend', remeasure, { once: true }); // 変換の途中は描き直さず、決まってから
        });
        return () => { off(); modal.style.removeProperty('--fs-kb'); modal.removeAttribute('data-fs-kb'); };
    }

    // 汎用の Markdown の面 (イシュー#990・プラグイン API openMarkdownEditor の本体)。本体はプラグインの id を名指ししない＝
    // 誰が開いたかは owner ('plugin:<id>') として覚えるだけ。骨は長文メモと同じ (class・頭は _mountFsHeader・全画面)。
    // 同時に開けるのは1つ (開いていれば null)。EasyMDE を読めない・開けない時は null。
    // 返り値: { close(), getValue(), setValue(text) }。完了・Esc・戻る＝onDone(text) を呼んで閉じる
    // (onDone が false を返す・例外の時は閉じない＝長文メモの _bookMemoFsDone と同じ規則)。
    // キャンセル＝変わっていれば破棄の確認の後、onChange(開いた時の本文) で元に戻して閉じる (onDone は呼ばない)。
    async _openMdFace({ owner = '', title = '', value = '', placeholder = '', onChange = null, onDone = null, onClose = null } = {}) {
        if (this._mdFace) return null;
        const state = { owner, onChange, onDone, onClose, initial: String(value == null ? '' : value), editor: null, closed: false };
        this._mdFace = state;
        try {
            await this._ensureEasyMDELoaded();
        } catch (e) {
            console.error('EasyMDE読み込みに失敗:', e);
            this._mdFace = null;
            return null;
        }
        if (state.closed || this._mdFace !== state) return null;
        let modal = document.getElementById('md-face');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'md-face';
            modal.className = 'modal book-memo-modal';
            modal.innerHTML = '<div class="modal-content book-memo-modal-content"><div class="modal-body book-memo-modal-body"></div></div>';
            document.body.appendChild(modal);
            const hd = this._mountFsHeader(modal.querySelector('.book-memo-modal-body'), { idPrefix: 'md-face-fs' });
            hd.cancelBtn.addEventListener('click', () => this._mdFaceCancel());
            hd.doneBtn.addEventListener('click', () => this._mdFaceDone());
            // Esc＝完了 (長文メモと同じ・確認の箱やエディタのメニューが上に在る時は奪わない)
            window.Surface.onEsc(document, (e) => {
                if (!modal.classList.contains('show')) return;
                if (document.querySelector('.cfm-overlay') || document.querySelector('.mde-heading-menu, .mde-table-menu')) return;
                this._mdFaceDone();
                e.stopImmediatePropagation();
                e.preventDefault();
            }, true);
        }
        const body = modal.querySelector('.book-memo-modal-body');
        this._mountFsHeader(body, { idPrefix: 'md-face-fs', title });
        body.querySelector('textarea')?.remove();
        const ta = document.createElement('textarea');
        ta.value = state.initial;
        if (placeholder) ta.placeholder = placeholder;
        body.appendChild(ta);
        this._overlays().open(modal, { kind: 'modal', size: 'full', hist: false, owner });
        this._surface().open('md-face', { close: (o) => this._mdFaceDone(o) });
        state.editor = this._openMdEditor({
            textareaEl: ta, compact: false, showStatus: false, autoFocusIfWide: true,
            onChange: (md) => { if (typeof state.onChange === 'function') { try { state.onChange(md); } catch (err) { console.error('[md-face] onChange', err); } } },
        });
        if (!state.editor) { this._mdFaceClose(); return null; }
        if (placeholder) { try { state.editor.codemirror.setOption('placeholder', placeholder); } catch (_) { /* 無くてよい */ } }
        state.kbOff = this._watchFsKeyboard(modal, () => state.editor);
        return {
            close: () => this._mdFaceClose(state),
            getValue: () => (state.editor ? this._mdePeekValue(state.editor) : state.initial),
            setValue: (text) => { if (state.editor && !state.closed) state.editor.value(String(text == null ? '' : text)); },
        };
    }

    async _mdFaceDone({ fromHistory = false } = {}) {
        const state = this._mdFace;
        if (!state) return true;
        const text = state.editor ? this._mdeValue(state.editor) : state.initial;
        if (this._mdFace !== state) return true; // 写した時の onChange の中で、持ち主が閉じた
        if (typeof state.onDone === 'function') {
            let r;
            try { r = await state.onDone(text); } catch (e) { console.error('[md-face] onDone', e); return false; }
            if (r === false) return false;
        }
        return this._mdFaceClose(state, { fromHistory });
    }

    async _mdFaceCancel({ fromHistory = false } = {}) {
        const state = this._mdFace;
        if (!state) return true;
        const text = state.editor ? this._mdeValue(state.editor) : state.initial;
        if (this._mdFace !== state) return true; // 写した時の onChange の中で、持ち主が閉じた
        if (text !== state.initial) {
            const ok = await confirmDialog({
                title: '変更を破棄しますか？',
                message: 'このメモで行った変更を取り消します。',
                okLabel: '変更を破棄',
                cancelLabel: '編集を続ける',
                danger: true
            });
            if (!ok) return false;
            if (typeof state.onChange === 'function') { try { state.onChange(state.initial); } catch (err) { console.error('[md-face] onChange', err); } }
        }
        return this._mdFaceClose(state, { fromHistory, discard: true });
    }

    /**
     * 汎用の面を閉じる。state を渡した時は、その面が今も開いている時だけ閉じる。owner を渡すとその持ち主の面だけ閉じる。
     * 打ったばかりの字は、閉じる前に onChange で届ける (onClose より前・イシュー#1055)。discard = 破棄を選んだ道＝届けない
     */
    _mdFaceClose(state = this._mdFace, { fromHistory = false, owner, discard = false } = {}) {
        if (!state || state !== this._mdFace) return true;
        if (owner && state.owner !== owner) return true;
        if (!discard) {
            this._mdeFlushInput(state.editor);
            if (this._mdFace !== state) return true; // onChange の中で持ち主が閉じた (onClose は1回だけ)
        }
        state.closed = true;
        this._mdFace = null;
        if (state.kbOff) { state.kbOff(); state.kbOff = null; }
        if (document.getElementById('md-face')?.classList.contains('show')) {
            this._overlays().close('md-face', { reason: fromHistory ? 'history' : 'button' });
            this._surface().close('md-face', { fromHistory });
        }
        if (state.editor) { this._mdeDestroyEditor(state.editor); state.editor = null; }
        // 閉じた知らせ (完了・Esc・戻る・キャンセル・止めた、どれでも1回)
        if (typeof state.onClose === 'function') { try { state.onClose(); } catch (e) { console.error('[md-face] onClose', e); } }
        return true;
    }

    // ===== 読書ノートのテンプレート (イシュー#819・属性プロバイダの一覧から選ぶ面) =====
    // コアは特定のプラグインを名指ししない: 一覧は pluginAPI.getBookMemoTemplateList()、管理の行き先は
    // 「テンプレートを登録したプラグインのうち registerSettings を持つ物」の設定の画面 (_openBookMemoTplPage)。

    /** ［テンプレートを挿入］は、登録が1つ以上ある時だけ「…」の中に出す */
    _renderBookMemoTplEntry() {
        const item = document.getElementById('book-memo-tpl-item');
        if (item) item.hidden = !(this.pluginAPI?.getBookMemoTemplateList?.() || []).length;
    }

    /** テンプレートを登録したプラグインのうち、設定の画面 (registerSettings) を持つ物の id (一覧の順・重複なし) */
    _bookMemoTplManagers(list) {
        const ids = [];
        for (const t of list) {
            if (ids.includes(t.pluginId)) continue;
            if (this.pluginAPI?.getPluginSettingsRenderer?.(t.pluginId)) ids.push(t.pluginId);
        }
        return ids;
    }

    /** 管理の入口 (「テンプレートを管理」) を host に描く。1つならボタン1つ、2つ以上ならプラグインの名前の行を並べる。 */
    _renderBookMemoTplManage(host, list, onBeforeOpen) {
        if (!host) return 0;
        host.innerHTML = '';
        const ids = this._bookMemoTplManagers(list);
        const name = (id) => (this._getPluginManifest?.(id)?.name) || id;
        for (const id of ids) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn-secondary book-memo-tpl-manage-btn';
            b.dataset.pluginId = id;
            b.textContent = ids.length > 1 ? `テンプレートを管理（${name(id)}）` : 'テンプレートを管理';
            b.addEventListener('click', () => { if (onBeforeOpen) onBeforeOpen(); this._openBookMemoTplPage(id); });
            host.appendChild(b);
        }
        host.hidden = ids.length === 0;
        return ids.length;
    }

    /**
     * 「テンプレートを管理」の行き先 (イシュー#819 step6・ハヘロ「1ア」のモック m3)。コアの全画面の面
     * #book-memo-tpl-page に、登録したプラグインの registerSettings の中身だけを描く (有効のトグル・アイコン・版の札は出さない。
     * それらは設定→プラグインの管理者向けの入口のまま)。頭は「← 戻る／読書ノートのテンプレート」。
     * render の第3引数 ctx.setHeader({ title, back }) で、プラグインが編集の画面の題と「← 戻る」の行き先 (一覧へ戻る) を変えられる。
     * ← 戻る・Esc は、プラグインが行き先を決めていればそれを呼び、決めていなければ面を閉じて元の所 (エディタ・設定) へ戻る。
     * 編集の画面 (back が在る間) で打ちかけの時は、どの離れ方でも先に確かめる (イシュー#1216)。プラグインの版に関わらず効くように、
     * 本体が欄の値を見て決める。プラグインの［キャンセル］は ctx.goBack() で「←」と同じ道を通る。
     */
    _openBookMemoTplPage(pluginId) {
        const page = document.getElementById('book-memo-tpl-page');
        const body = document.getElementById('book-memo-tpl-page-body');
        const title = document.getElementById('book-memo-tpl-page-title');
        const render = this.pluginAPI?.getPluginSettingsRenderer?.(pluginId);
        if (!page || !body || !title || typeof render !== 'function') return false;
        const setHeader = (h) => {
            title.textContent = (h && h.title) || '読書ノートのテンプレート';
            const back = (h && typeof h.back === 'function') ? h.back : null;
            this._bookMemoTplPageBack = back;
            // 控えは、プラグインが欄を描き終えた所で取る (setHeader の後に描くので、今の処理が終わるまで待つ)
            if (this._formSnaps) delete this._formSnaps['book-memo-tpl-page-body'];
            if (back) queueMicrotask(() => { if (this._bookMemoTplPageBack === back) this._formSnapTake('book-memo-tpl-page-body'); });
        };
        if (!this._bookMemoTplPageWired) {
            this._bookMemoTplPageWired = true;
            const back = document.getElementById('book-memo-tpl-page-back');
            if (back) back.addEventListener('click', () => this._bookMemoTplPageGoBack());
            // 長文メモの Esc (完了扱い) や全モーダル共通の Esc より先に、この面の「← 戻る」と同じことをする
            window.Surface.onEsc(document, (e) => {
                if (!page.classList.contains('show')) return;
                if (document.querySelector('.cfm-overlay')) return;
                this._bookMemoTplPageGoBack();
                e.stopImmediatePropagation();
                e.preventDefault();
            }, true);
            // 読み直し・タブを閉じる時は、アプリの箱を出せないので、ブラウザの確かめに任せる
            window.addEventListener('beforeunload', (e) => {
                if (!this._bookMemoTplDirty()) return;
                e.preventDefault();
                e.returnValue = '';
            });
        }
        setHeader(null);
        body.innerHTML = '';
        if (!page.classList.contains('show')) {
            this._overlays().open(page, { kind: 'modal', size: 'full', hist: false });
            this._surface().open('book-memo-tpl-page', { close: (o) => this._leaveBookMemoTplPage(o), extra: { pluginId } });
        }
        try { render(body, this.pluginAPI.forPlugin(pluginId), { surface: 'page', setHeader, goBack: () => this._bookMemoTplPageGoBack() }); }
        catch (e) {
            console.error('[book-memo-tpl-page] 描画に失敗:', e);
            body.innerHTML = `<p class="muted-hint">テンプレートの画面を出せませんでした（${BookshelfEscape.escapeHtml(e.message || String(e))}）。</p>`;
        }
        if (typeof window.applyIcons === 'function') window.applyIcons(page);
        return true;
    }

    /** テンプレートの編集の画面に、打ちかけの字 (開いた時と違う値) が在るか */
    _bookMemoTplDirty() {
        const snap = (this._formSnaps || {})['book-memo-tpl-page-body'];
        return snap !== undefined && snap !== this._formSnapOf('book-memo-tpl-page-body');
    }

    /** 「←」・Esc・プラグインの［キャンセル］。編集の画面からは、打ちかけなら確かめてから一覧へ */
    async _bookMemoTplPageGoBack() {
        const fn = this._bookMemoTplPageBack;
        if (!fn) { this._closeBookMemoTplPage(); return; }
        await this._formBackGuard('book-memo-tpl-page-body', {}, () => fn());
    }

    /**
     * 履歴や画面の移動で離れる時。編集の画面からの1回の「戻る」は「←」と同じく一覧へ着き、面は開いたまま (false で段を積み直す)。
     * ほかの画面へ移る時は、打ちかけなら確かめてから面を閉じる。
     */
    async _leaveBookMemoTplPage(o) {
        if (o && o.fromHistory && this._bookMemoTplPageBack && history.state) {
            const ids = (faces) => (faces || []).map((f) => f.id).filter((id) => id !== 'book-memo-tpl-page').join();
            if (ids(history.state.nav && history.state.nav.faces) === ids(this.nav.state.faces)) {
                await this._bookMemoTplPageGoBack();
                return false;
            }
        }
        return this._formBackGuard('book-memo-tpl-page-body', o, (oo) => this._closeBookMemoTplPage(oo));
    }

    _closeBookMemoTplPage({ fromHistory = false } = {}) {
        const page = document.getElementById('book-memo-tpl-page');
        if (!page || !page.classList.contains('show')) return;
        this._bookMemoTplPageBack = null;
        if (this._formSnaps) delete this._formSnaps['book-memo-tpl-page-body'];
        this._overlays().close('book-memo-tpl-page', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('book-memo-tpl-page', { fromHistory });
    }

    /** 新しく作って、まだ何も変えていないか (入れ替えてよいか)。既にあった長文メモは必ず false。 */
    _bookMemoTplWillReplace() {
        const ed = this._bookMemoEditor;
        return !!(ed && this._bookMemoWasNew && this._mdeValue(ed) === this._bookMemoInitial);
    }

    /** 入口を押した: 一覧のシートを開く (重なり管理役 sm・Surface に段を積む) */
    _openBookMemoTplSheet() {
        const modal = document.getElementById('book-memo-tpl-modal');
        const listEl = document.getElementById('book-memo-tpl-list');
        if (!modal || !listEl || !this._bookMemoEditor) return;
        const list = this.pluginAPI?.getBookMemoTemplateList?.() || [];
        const note = document.getElementById('book-memo-tpl-note');
        if (note) note.textContent = this._bookMemoTplWillReplace()
            ? 'まだ何も書いていないので、選んだ物と入れ替えます。'
            : 'カーソルのある行の後ろに足します。書いた文は消えません。';
        listEl.innerHTML = '';
        for (const t of list) {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'book-memo-tpl-row';
            row.dataset.key = t.key;
            row.innerHTML = `<span class="book-memo-tpl-name">${BookshelfEscape.escapeHtml(t.label)}</span>${t.forNew ? '<span class="book-memo-tpl-def">★ 新しい読書ノートに入る</span>' : ''}`;
            row.addEventListener('click', () => {
                this._closeBookMemoTplSheet();
                this._insertBookMemoTemplate(t.key);
            });
            listEl.appendChild(row);
        }
        this._renderBookMemoTplManage(document.getElementById('book-memo-tpl-manage'), list, () => this._closeBookMemoTplSheet());
        if (!this._bookMemoTplWired) {
            this._bookMemoTplWired = true;
            const closeBtn = document.getElementById('book-memo-tpl-close');
            if (closeBtn) closeBtn.addEventListener('click', () => this._closeBookMemoTplSheet());
            // 枠外 (上の暗い所) を押すと一覧だけを閉じる (エディタは閉じない)
            modal.addEventListener('click', (e) => { if (window.Surface?.isBackdrop?.(e, modal)) this._closeBookMemoTplSheet(); });
        }
        // 390 では中身の高さのシートとして下から出す (#742 の narrow:'fit'・上に暗い所が残り枠外で閉じられる)
        // 開いた直後の行き先は「×」でなく最初の行 (#935・キーだけでも ↓/Tab なしで Enter で選べる)
        this._overlays().open(modal, { kind: 'modal', size: 'sm', hist: false, narrow: 'fit', focus: '.book-memo-tpl-row' });
        this._surface().open('book-memo-tpl-modal', { close: (o) => this._closeBookMemoTplSheet(o), extra: { asin: this._bookMemoEditorContext?.asin } });
    }

    _closeBookMemoTplSheet({ fromHistory = false } = {}) {
        const modal = document.getElementById('book-memo-tpl-modal');
        if (!modal || !modal.classList.contains('show')) return;
        this._overlays().close('book-memo-tpl-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('book-memo-tpl-modal', { fromHistory });
    }

    /**
     * 一覧で選んだテンプレートを入れる。新しく作って未編集なら本文を入れ替え、それ以外はカーソルの行の末尾の後ろに
     * (行を割らずに) 前後1行空けて足す (書いた文は消さない・ハヘロ 2026-12-05 問2ア)。保存は自動 (打った時と同じ道)。
     * @returns {'replace'|'insert'|null}
     */
    _insertBookMemoTemplate(key) {
        const ed = this._bookMemoEditor;
        const ctx = this._bookMemoEditorContext;
        if (!ed || !ctx) return null;
        const book = (this.books || []).find((b) => b.asin === ctx.asin) || { asin: ctx.asin, title: ctx.title };
        const body = this.pluginAPI?.buildBookMemoTemplateBodyByKey?.(key, book);
        if (!body) {
            toast('テンプレートを作れませんでした。', { type: 'error' });
            return null;
        }
        let mode;
        if (this._bookMemoTplWillReplace()) {
            // 入れ替えたテンプレートも「まだ何も書いていない」扱い＝書きかけにも保存先にも出さない (イシュー#1173 K5)
            if (this._bookMemoAuto && this._bookMemoAuto.editor === ed) { this._bookMemoAuto.clean = `\n${body}\n`; this._bookMemoAuto.tplBody = `\n${body}\n`; }
            ed.value(`\n${body}\n`); // 新しいメモの形 (storage.buildBookMemoTemplate の本文) と同じ
            mode = 'replace';
        } else {
            const cm = ed.codemirror;
            if (cm && cm.getDoc) {
                this._mdeFlushInput(ed); // 打ったばかりの字を消さない (イシュー#1055)
                const doc = cm.getDoc();
                // 今の行を割らない: カーソルの行の末尾の後ろ (次の行の頭) に足す (#819 step6 ②の指示)
                const c0 = doc.getCursor();
                const cur = { line: c0.line, ch: doc.getLine(c0.line).length };
                const all = doc.getValue();
                const idx = doc.indexFromPos(cur);
                const piece = this._memoInsertPiece(all.slice(0, idx), all.slice(idx), body);
                doc.replaceRange(piece, cur);
                cm.focus();
            } else {
                // codemirror が無いエディタ (テストの模擬など) は末尾に足す
                const all = this._mdeValue(ed);
                ed.value(all + this._memoInsertPiece(all, '', body));
            }
            mode = 'insert';
        }
        return mode;
    }

    /** before と after の間に body を置く時の文字列。前後に空行1つ (文頭・既に空行がある時は足さない)。 */
    _memoInsertPiece(before, after, body) {
        let pre = '';
        if (before.length && !before.endsWith('\n\n')) pre = before.endsWith('\n') ? '\n' : '\n\n';
        let post;
        if (!after.length) post = '\n';
        else if (after.startsWith('\n\n')) post = '';
        else post = after.startsWith('\n') ? '\n' : '\n\n';
        return pre + body + post;
    }

    // イシュー#291: 「進む」で長文メモを開き直す。state.asin から本を特定する。
    async _reopenBookMemo(asin) {
        if (!asin) return;
        const book = this.bookManager.getAllBooks().find((b) => b.asin === asin);
        if (!book) return;
        await this._openBookMemoInAppEditor(asin, book);
    }

}

const _bookDetailDescriptors = Object.getOwnPropertyDescriptors(_BookDetailMethods.prototype);
delete _bookDetailDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _bookDetailDescriptors);
