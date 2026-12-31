// 本棚の一覧とツリー (js/screens/bookshelf-list.js)
// イシュー#545 (U8d): bookshelf.js の VirtualBookshelf が持っていたサイドバーの本棚ツリー・
// 本棚の一覧画面・本棚の作成編集フォーム(画面部分)専用メソッド13個(サイドバーツリー4 + 本棚一覧
// 画面8 + フォームのリロード対応1 = 13。範囲の確定は docs/char/u8d-step1-scope.md §1) を、
// ここへ移した(移動のみ・本文は1行も書き換えていない)。
//
// 取り付け方 (Plan A・U7(article-editor.js)/U8a(settings.js)/U8b(book-detail.js)/
// U8c(import.js)と同じ形・docs/char/u7-step1-scope.md §7参照):
// 下の class 本体に書いたメソッドは、匿名クラスの prototype から記述子を取り出し、
// VirtualBookshelf.prototype へそのまま上書き定義する。class構文のまま(オブジェクトリテラルの
// カンマ区切りに変換しない)なので、各メソッドの見出し・本体は元のbookshelf.jsと一字一句同じ。
// 呼ばれる時の this は今までと同じ VirtualBookshelf インスタンスを指す
// (window.bookshelf.showBookshelfManager(...) などは無変更で動く・テストの直接呼び出しも同様。
// plugin-api.jsからの直接参照は0件・§4参照)。
//
// 依存の前提(②指示・#545 step1): setupBookshelfDragAndDrop と _renderSidebarTree は
// this._bindPointerReorder (U4・イシュー#517でjs/ui/reorder.jsへ抽出済み。bookshelf.js側に
// 1行委譲のメソッドが残る)に依存する。Plan Aでは全メソッドが同じVirtualBookshelf.prototypeに
// 乗るため、移動先ファイルが分かれても this._bindPointerReorder(...) の呼び出しは無変更で動く
// (book-detail.js・dashboard.js・settings.jsの既存3箇所も同じ形で動いている)。
//
// 本棚の一覧画面と作成編集フォームは、イシュー#1114 で1つのページ (js/screens/shelves-page.js) に作り直し、ここからは外した。
//
// 移さなかったもの(実測の結果、依頼の想定と異なり共通部品/データ操作主体と判明したもの含む)は
// docs/char/u8d-step1-scope.md §2 参照(saveBookshelfForm・deleteBookshelf・addBookToBookshelf・
// updateDisplay系・_renderBookshelfCard・_bindBookshelfOverviewEvents・_bookshelvesInTreeOrder・
// switchBookshelf系 等)。

class _BookshelfListMethods {
    _renderSidebarTree() {
        const container = document.getElementById('sidebar-bookshelf-tree');
        if (!container) return;
        const bookshelves = this.bookshelfManager?.getBookshelves?.() || [];
        if (bookshelves.length === 0) {
            container.innerHTML = '<p class="tree-empty">本棚がありません。</p>';
            return;
        }
        // 展開状態を localStorage から復元
        const expandedKey = 'bookshelf_treeExpanded_v1';
        let expanded;
        try {
            expanded = new Set(JSON.parse(localStorage.getItem(expandedKey) || '[]'));
        } catch { expanded = new Set(); }
        this._treeExpanded = expanded;

        const byParent = new Map(); // parent internalId -> [bookshelf]
        bookshelves.forEach(bs => {
            const key = bs.parent || null;
            if (!byParent.has(key)) byParent.set(key, []);
            byParent.get(key).push(bs);
        });

        const renderNode = (bs, depth) => {
            const nodeKey = this.bookshelfManager._keyOf(bs);  // internalId||id (実データは slug)
            const children = byParent.get(nodeKey) || [];
            const hasChildren = children.length > 0;
            const isExpanded = expanded.has(nodeKey);
            const bookCount = this.shelfVisibleAsins(bs).length; // 見える本だけ数える (除外した本は所属に残る・イシュー#670)
            const isActive = this._sidebarPlace() === 'shelf' && this.currentBookshelf && (bs.id === this.currentBookshelf || bs.internalId === this.currentBookshelf);

            const node = document.createElement('div');
            node.className = `tree-node lv${Math.min(depth, 4)}${isActive ? ' is-active' : ''}`;
            node.dataset.bookshelfId = bs.id;
            node.dataset.internalId = bs.internalId;
            node.dataset.special = bs.isSpecial ? '1' : '0';
            const toggleIconName = isExpanded ? 'chevron-down' : 'chevron-right';
            // 本棚の「アイコン+名前+冊数」は共通コンポーネントで描画 (ツリー固有の indent/more/toggle だけ付加)
            node.innerHTML = `
                <span class="tree-indent"></span>
                ${window.BookshelfUI.rowCore(bs, { count: bookCount })}
                <button class="tree-more" type="button" title="${bs.isSpecial ? '本棚の操作 (編集)' : '本棚の操作 (編集 / 子追加 / 削除)'}">${window.renderIcon('more-horizontal', { size: 14 })}</button>
                ${hasChildren
                    ? `<button class="tree-toggle" type="button" title="${isExpanded ? '折りたたむ' : '展開'}">${window.renderIcon(toggleIconName, { size: 12 })}</button>`
                    : '<span class="tree-toggle-placeholder"></span>'}
            `;
            // 本棚選択。Tab で止まり Enter/Space で選べる (js/ui/key-nav.js・中の ⋯ と開閉のボタンのキーは横取りしない)
            // キーで選んだ時の行き先は ⌘K で本棚を選んだ時と同じ＝本の一覧 (_focusAfterPalette の1か所で決める)
            if (window.KeyNav) window.KeyNav.pressable(node, { label: bs.name || bs.id, onActivate: () => { this._noteRecent('shelf', bs.id); this.switchBookshelf(bs.id); this._focusAfterPalette('shelf'); } });
            node.addEventListener('click', (e) => {
                if (e.target.closest('.tree-toggle') || e.target.closest('.tree-more')) return;
                this._noteRecent('shelf', bs.id);
                this.switchBookshelf(bs.id);
            });
            // 本棚操作メニュー (Phase G: ツリーから直接編集)
            const moreBtn = node.querySelector('.tree-more');
            if (moreBtn) {
                moreBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this._openTreeNodeMenu(bs, moreBtn);
                });
            }
            // 展開トグル
            const toggleBtn = node.querySelector('.tree-toggle');
            if (toggleBtn) {
                toggleBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    // 描き直しで押したボタンが消える＝描き直した同じ本棚の開閉ボタンへ移す (キーで続けて辿れるように)
                    this._overlays().handoffFocus(toggleBtn, () => container.querySelector(`.tree-node[data-internal-id="${CSS.escape(String(bs.internalId))}"] .tree-toggle`));
                    if (expanded.has(nodeKey)) expanded.delete(nodeKey);
                    else expanded.add(nodeKey);
                    try { localStorage.setItem(expandedKey, JSON.stringify([...expanded])); } catch {}
                    this._renderSidebarTree();
                });
            }
            // ===== D&D: 並び替え (同階層) + 親変更 (Phase H2-2, Pointer Events化=イシュー#337) =====
            // 実際のバインドは container 単位 (_bindPointerReorder、_renderSidebarTree 末尾で1回だけ) で行う。

            container.appendChild(node);
            if (hasChildren && isExpanded) {
                children.forEach(child => renderNode(child, depth + 1));
            }
        };

        container.innerHTML = '';
        // ルート (parent なし)
        const roots = byParent.get(null) || [];
        // all 本棚を先頭に
        roots.sort((a, b) => {
            if (a.isSpecial && !b.isSpecial) return -1;
            if (!a.isSpecial && b.isSpecial) return 1;
            return 0;
        });
        roots.forEach(bs => {
            renderNode(bs, 0);
            if (bs.isSpecial) this._renderSmartShelfRows(container);
        });
        if (!roots.some(bs => bs.isSpecial)) this._renderSmartShelfRows(container, true);

        this._bindPointerReorder(container, {
            itemSelector: '.tree-node',
            canDrag: (el) => el.dataset.special !== '1',
            dragClass: 'tree-dragging',
            zoneMode: 'segment',
            zoneClassPrefix: 'tree-drop-',
            computeZone: (targetEl, clientY) => {
                if (targetEl.dataset.special === '1') return 'inside';
                const rect = targetEl.getBoundingClientRect();
                const y = clientY - rect.top;
                return y < rect.height * 0.3 ? 'before' : (y > rect.height * 0.7 ? 'after' : 'inside');
            },
            getKey: (el) => el.dataset.internalId,
            onDrop: (draggedId, targetId, zone) => this._onTreeDrop(draggedId, targetId, zone),
        });
    }

    // ツリー D&D のドロップ処理 (Phase H2-2)
    //   zone: 'before' | 'after' (= target の兄弟として並び替え) / 'inside' (= target の子にする)
    //   (T06: 確認モーダルが async のため async。drop ハンドラからの fire-and-forget で問題ない)
    async _onTreeDrop(draggedId, targetId, zone) {
        const bm = this.bookshelfManager;
        if (!bm || draggedId === targetId) return;
        const dragged = bm.getById(draggedId);
        const target = bm.getById(targetId);
        if (!dragged || !target || dragged.isSpecial) return;
        const allId = bm.getAllInternalId();

        // 親が無い本棚と、親が「すべての本」の本棚は、どちらも一番上 (イシュー#1114)
        const inside = zone === 'inside';
        const parent = inside ? bm._keyOf(target) : (bm.placeKeyOf(target) || allId);
        let before = null;
        if (!inside) {
            const sibs = bm.siblingsOf(targetId).filter(b => b !== dragged);
            before = zone === 'before' ? target : sibs[sibs.indexOf(target) + 1];
        }
        if (!bm.canSetParent(draggedId, parent)) {
            toast('本棚を自分の中の本棚へは移せません。');
            return;
        }
        const moved = await this._moveShelf(draggedId, { parent, before: before ? bm._keyOf(before) : null });
        // 親に入れたら展開して結果を見せる
        if (moved && inside) {
            this._shelvesFolded?.delete(parent);
            try {
                const key = 'bookshelf_treeExpanded_v1';
                const set = new Set(JSON.parse(localStorage.getItem(key) || '[]'));
                set.add(parent);
                localStorage.setItem(key, JSON.stringify([...set]));
            } catch (_) {}
            this._renderSidebarTree();
            this.renderBookshelfList();
        }
    }

    /**
     * ツリーノードの操作メニュー (Phase G): 編集 / 子の本棚を追加 / 削除。
     */
    _openTreeNodeMenu(bs, anchorEl, { page = false } = {}) {
        document.getElementById('tree-node-menu')?.remove();
        const ico = (n) => window.renderIcon(n, { size: 14 });
        const menu = document.createElement('div');
        menu.id = 'tree-node-menu';
        menu.className = page ? 'tree-node-menu shelf-menu' : 'tree-node-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', `「${bs.name || ''}」の操作`);
        // 特殊本棚(ALL)は編集のみ (slug/親はフォーム側でロック、削除・子追加は不可)
        const bm = this.bookshelfManager, key = bm._keyOf(bs), sib = bm.siblingsOf(key), at = sib.indexOf(bs);
        const item = (act, icon, label, off = false, cls = '') => `<button type="button" role="menuitem" data-act="${act}"${cls}${off ? ' aria-disabled="true"' : ''}>${ico(icon)}<span>${label}</span></button>`;
        const line = page ? '<hr>' : '';
        // 「すべての本」は 開く と 編集 だけ (移動・子の追加・削除は無い)
        menu.innerHTML = (page ? item('open', 'library', 'この本棚を開く') + line : '') + item('edit', 'pencil', '編集')
            + (bs.isSpecial ? '' : item('add-child', 'plus', '子の本棚を追加') + item('up', 'arrow-up', '上へ移動', at <= 0) + item('down', 'arrow-down', '下へ移動', at >= sib.length - 1)
                + line + item('delete', 'trash-2', '削除', false, ' class="is-danger"'));
        document.body.appendChild(menu);
        anchorEl.setAttribute('aria-expanded', 'true');
        this._placeAnchoredMenu(anchorEl, menu, page ? { align: 'end', gap: 4 } : { align: 'start', gap: 4 });

        let offOutside = () => {};
        const cleanup = () => {
            if (!menu.isConnected) return; // 管理役の onClose 経由と二重に呼ばれても 1 回だけ
            menu.remove();
            anchorEl.setAttribute('aria-expanded', 'false');
            offOutside();
            document.removeEventListener('keydown', onKey, true);
            this._overlays().close('tree-node-menu', { reason: 'button' });
        };
        // 重なり管理役 (イシュー#367 step5): メニューは「移る前に閉じる」側 (kind:'menu'・closeOthers・履歴に積まない・旧 z-index 1200 は撤去)
        this._overlays().open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', onClose: () => cleanup() });
        const onOutside = (e) => { if (window.Surface.isOutside(e, menu)) cleanup(); };
        const onKey = (e) => { if (window.Surface.isEsc(e)) { e.preventDefault(); cleanup(); } }; // 1回の Esc で閉じるのは1つ
        const on = (act, fn) => menu.querySelector(`[data-act="${act}"]`)?.addEventListener('click', (e) => { if (e.currentTarget.getAttribute('aria-disabled') === 'true') return; cleanup(); fn(); });
        on('open', () => { this._noteRecent('shelf', bs.id); this.switchBookshelf(bs.id); this._focusAfterPalette('shelf'); });
        on('edit', () => this.editBookshelf(bs.id));
        on('add-child', () => this.showBookshelfForm(null, key));
        on('up', () => this._stepShelf(key, -1));
        on('down', () => this._stepShelf(key, 1));
        on('delete', () => (page ? this._deleteShelfRow(bs) : this.deleteBookshelf(bs.id)));
        setTimeout(() => {
            offOutside = window.Surface.onOutside(onOutside, true);
            document.addEventListener('keydown', onKey, true);
        }, 0);
    }

    // 見出し「本棚」の「＋」のメニュー (イシュー#1111・ADR-268): 本棚を追加・本を取り込む・本を手動で追加。
    // 作りは木の「⋯」と同じ (押すたびに作り、閉じたら消す・キーは重なり管理役の menuKeys)。もう一度押すと閉じる
    _toggleSidebarAddMenu(btn) {
        if (this._sidebarAddMenuClose) { this._sidebarAddMenuClose(); return; }
        const menu = document.createElement('div');
        menu.id = 'sidebar-add-menu';
        menu.className = 'tree-node-menu sidebar-add-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', '本棚または本を追加');
        const ico = (n) => window.renderIcon(n, { size: 16 });
        menu.innerHTML = `
            <button type="button" role="menuitem" data-act="shelf">${ico('plus')}<span>本棚を追加</span></button>
            <button type="button" role="menuitem" data-act="import">${ico('download')}<span>本を取り込む</span></button>
            <button type="button" role="menuitem" data-act="manual">${ico('book-plus')}<span>本を手動で追加</span></button>`;
        document.body.appendChild(menu);
        let offOutside = () => {};
        const cleanup = () => {
            if (this._sidebarAddMenuClose !== cleanup) return; // 管理役の onClose 経由と二重に呼ばれても1回だけ
            this._sidebarAddMenuClose = null;
            btn.setAttribute('aria-expanded', 'false');
            offOutside();
            document.removeEventListener('keydown', onKey, true);
            menu.remove();
            this._overlays().close('sidebar-add-menu', { reason: 'button' });
        };
        // 「＋」の押しは上の切り替えが閉じるので、ここでは見ない
        const onOutside = (e) => { if (window.Surface.isOutside(e, menu) && !btn.contains(e.target)) cleanup(); };
        const onKey = (e) => { if (window.Surface.isEsc(e)) { e.preventDefault(); cleanup(); } }; // 1回の Esc で閉じるのは1つ
        this._sidebarAddMenuClose = cleanup;
        btn.setAttribute('aria-expanded', 'true');
        this._overlays().open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', onClose: () => cleanup() });
        this._placeAnchoredMenu(btn, menu, { align: window.viewport.isNarrow() ? 'end' : 'start', inset: 8, gap: 8 });
        menu.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (!act) return;
            // 開いた小窓を閉じた後に「＋」へ戻るよう、先にフォーカスを戻す (#935 と同じ)
            cleanup();
            btn.focus({ preventScroll: true });
            if (act === 'shelf') this.showBookshelfForm();
            else if (act === 'import') this.showImportModal();
            else this.showAddBookModal();
        });
        offOutside = window.Surface.onOutside(onOutside, true);
        document.addEventListener('keydown', onKey, true);
        menu.querySelector('button').focus({ preventScroll: true });
    }

    // イシュー#942 (ADR-227・表 #1): 登録簿の自動の本棚を「すべての本」のすぐ下に足す。手の本棚の木の外＝⋯・ドラッグ・開閉なし。
    // 冊数は登録簿の中身の数。data-special="1" で並べ替えのつまみ (canDrag) から外す。atTop は「すべての本」が無い時の置き場
    _renderSmartShelfRows(container, atTop = false) {
        const reg = typeof this._smartShelves === 'function' ? this._smartShelves() : null;
        const list = reg && typeof reg.list === 'function' ? reg.list() : [];
        if (!list.length) return;
        const first = container.firstChild;
        list.forEach(entry => {
            const isActive = this._sidebarPlace() === 'shelf' && this.currentBookshelf === entry.key;
            const node = document.createElement('div');
            node.className = `tree-node lv0 tree-node-smart${isActive ? ' is-active' : ''}`;
            node.dataset.bookshelfId = entry.key;
            node.dataset.internalId = entry.key;
            node.dataset.special = '1';
            node.dataset.smart = '1';
            node.innerHTML = `
                <span class="tree-indent"></span>
                ${window.BookshelfUI.rowCore({ name: entry.label, iconName: entry.icon }, { count: reg.asinsOf(entry.key).length })}
                <span class="tree-toggle-placeholder"></span>
            `;
            const open = () => { this._noteRecent('shelf', entry.key); this.switchBookshelf(entry.key); };
            if (window.KeyNav) window.KeyNav.pressable(node, { label: entry.label, onActivate: () => { open(); this._focusAfterPalette('shelf'); } });
            node.addEventListener('click', open);
            if (atTop && first) container.insertBefore(node, first);
            else container.appendChild(node);
        });
    }

    // 左の列で色を付ける所 (1か所だけ・ADR-268 決定5)。プラグインの画面は設定の上に載るので「設定」
    _sidebarPlace() {
        const page = this._topPageFace();
        if (page) return page === 'shelves-page' ? 'manage' : 'settings';
        return document.body.classList.contains('app-view-main') ? 'home' : 'shelf';
    }

    _updateSidebarActive() {
        const place = this._sidebarPlace();
        const settingsBtn = document.getElementById('sidebar-settings');
        if (settingsBtn) settingsBtn.classList.toggle('is-active', place === 'settings');
        const manageBtn = document.getElementById('sidebar-manage-bookshelves');
        if (manageBtn) manageBtn.classList.toggle('is-active', place === 'manage');
        const tree = document.getElementById('sidebar-bookshelf-tree');
        if (tree) tree.querySelectorAll('.tree-node').forEach(node => {
            const id = node.dataset.bookshelfId;
            const internalId = node.dataset.internalId;
            const matches = place === 'shelf' && (this.currentBookshelf === id || this.currentBookshelf === internalId);
            node.classList.toggle('is-active', !!matches);
        });
        // 下部フッターの現在地ハイライト (ADR-047 P1)。ホーム=main ビュー / 本棚=本棚ビュー。
        // 検索は小窓なので付けない。設定は開いている間だけ (イシュー#1110)。
        const nav = document.getElementById('mobile-bottom-nav');
        if (nav) nav.querySelectorAll('[data-mobile-nav]').forEach(btn => {
            const a = btn.dataset.mobileNav;
            const active = a === (place === 'shelf' || place === 'manage' ? 'shelves' : place);
            btn.classList.toggle('is-active', active);
        });
    }

}

const _bookshelfListDescriptors = Object.getOwnPropertyDescriptors(_BookshelfListMethods.prototype);
delete _bookshelfListDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _bookshelfListDescriptors);
