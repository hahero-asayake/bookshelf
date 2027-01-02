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
        const byParent = new Map(); // parent internalId -> [bookshelf]
        bookshelves.forEach(bs => {
            const key = bs.parent || null;
            if (!byParent.has(key)) byParent.set(key, []);
            byParent.get(key).push(bs);
        });
        const expanded = this._treeExpanded = this._readTreeExpanded(byParent);

        // 開け閉め (矢印のボタンと、キーの ← → で共通)。初めて開け閉めした時は、見えている状態にその変化を足して保存する
        const toggleNode = (nodeKey) => {
            if (expanded.has(nodeKey)) expanded.delete(nodeKey);
            else expanded.add(nodeKey);
            this._saveTreeExpanded(expanded);
            this._renderSidebarTree();
        };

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
            this._markTreeItem(node, { name: bs.name || bs.id, level: depth + 1, expanded: hasChildren ? isExpanded : null, active: isActive });
            const toggleIconName = isExpanded ? 'chevron-down' : 'chevron-right';
            // 本棚の「アイコン+名前+冊数」は共通コンポーネントで描画 (ツリー固有の indent/more/toggle だけ付加)
            node.innerHTML = `
                <span class="tree-indent"></span>
                ${window.BookshelfUI.rowCore(bs, { count: bookCount })}
                <button class="tree-more" type="button" tabindex="-1" title="${bs.isSpecial ? '本棚の操作 (編集)' : '本棚の操作 (編集 / 子追加 / 削除)'}">${window.renderIcon('more-horizontal', { size: 14 })}</button>
                ${hasChildren
                    ? `<button class="tree-toggle" type="button" tabindex="-1" title="${isExpanded ? '折りたたむ' : '展開'}">${window.renderIcon(toggleIconName, { size: 12 })}</button>`
                    : '<span class="tree-toggle-placeholder"></span>'}
            `;
            // 本棚選択。キーは木の全体で受ける (_bindTreeKeys)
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
                    toggleNode(nodeKey);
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
        this._bindTreeKeys(container);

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

    // 木の開き具合 (端末ごと)。保存値が無い人だけ、「すべての本」の直下が7つ以下なら開いて見せる (イシュー#1129・設計書24 既38。
    // 「すべての本」「お気に入り」と合わせて9行＝高さ800のパソコンで、送らずに見える数)。見せるだけで、ここでは保存しない
    _readTreeExpanded(byParent) {
        try {
            const raw = localStorage.getItem('bookshelf_treeExpanded_v1');
            if (raw !== null) return new Set(JSON.parse(raw));
        } catch { return new Set(); }
        const all = [...byParent.values()].flat().find((bs) => bs.isSpecial);
        const allKey = all && this.bookshelfManager._keyOf(all);
        const under = (allKey && byParent.get(allKey) || []).length;
        return new Set(under > 0 && under <= 7 ? [allKey] : []);
    }

    _saveTreeExpanded(set) {
        try { localStorage.setItem('bookshelf_treeExpanded_v1', JSON.stringify([...set])); } catch { /* 保存できない端末でも、開け閉めはできる */ }
    }

    // 木の1行の読み上げの名前と状態 (W3C APG の Tree View)
    _markTreeItem(node, { name, level, expanded, active }) {
        node.setAttribute('role', 'treeitem');
        node.setAttribute('aria-label', name);
        node.setAttribute('aria-level', String(level));
        node.setAttribute('aria-selected', String(!!active));
        if (expanded !== null) node.setAttribute('aria-expanded', String(expanded));
    }

    // 木のキー (イシュー#1129・設計書24 候22): Tab で1回止まり、↑↓ で移り、→ ← で開け閉め、「…」は今の行だけもう1つの Tab で止まる。
    // 選んだ時の行き先は ⌘K で本棚を選んだ時と同じ＝本の一覧 (_focusAfterPalette の1か所で決める)
    _bindTreeKeys(container) {
        if (!window.KeyNav) return;
        container.setAttribute('role', 'tree');
        container.setAttribute('aria-label', '本棚');
        const open = (el) => (el.hasAttribute('aria-expanded') ? el.getAttribute('aria-expanded') === 'true' : null);
        window.KeyNav.rove(container, {
            item: '.tree-node',
            key: (el) => el.dataset.internalId,
            onActivate: (el) => { el.click(); this._focusAfterPalette('shelf'); },
            tree: {
                expanded: open,
                level: (el) => Number(el.getAttribute('aria-level')),
                toggle: (el) => el.querySelector('.tree-toggle')?.click(),
                prefer: (list) => list.find((el) => el.classList.contains('is-active')),
                extra: '.tree-more',
            },
        }).sync();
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
        const shown = new Set(this._treeExpanded || []); // 動かす前に見えていた開き具合
        const moved = await this._moveShelf(draggedId, { parent, before: before ? bm._keyOf(before) : null });
        if (!moved) return;
        // 並べ替えたら、見えていた開き具合を保存する。親に入れた時は、そこを開いて結果を見せる
        if (inside) shown.add(parent);
        this._saveTreeExpanded(shown);
        this._renderSidebarTree();
        if (inside) {
            this._shelvesFolded?.delete(parent);
            this.renderBookshelfList();
        }
    }

    // 本棚の操作のメニューの部品 (左の列の「…」・本棚管理の「…」・本棚の画面の右上の「…」で共通・イシュー#1129)。
    // items は { act, icon, label, off, danger, run, refuse } の並びで、null は区切りの線。off の行は押せない見た目で、押しても run を呼ばない
    // (refuse が在れば、閉じてから呼ぶ)。閉じるのは 項目・外・Esc・Tab と、管理役からの片付け (画面が替わる時)。
    // toggle: 開いた元のボタンをもう一度押すと閉じる (閉じる口を this._shelfMenuClose[id] に控える)
    _openShelfActionMenu(anchorEl, { id, className, label, items, place, toggle = false }) {
        const closers = this._shelfMenuClose || (this._shelfMenuClose = {});
        if (toggle && closers[id]) { closers[id](); return; }
        document.getElementById(id)?.remove();
        const menu = document.createElement('div');
        menu.id = id;
        menu.className = className;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', label);
        menu.innerHTML = items.map((it) => (it ? `<button type="button" role="menuitem" data-act="${it.act}"${it.danger ? ' class="is-danger"' : ''}${it.off ? ' aria-disabled="true"' : ''}>${window.renderIcon(it.icon, { size: 14 })}<span>${it.label}</span></button>` : '<hr>')).join('');
        document.body.appendChild(menu);
        anchorEl.setAttribute('aria-expanded', 'true');
        this._placeAnchoredMenu(anchorEl, menu, place);

        let offOutside = () => {};
        const cleanup = () => {
            if (!menu.isConnected) return; // 管理役の onClose 経由と二重に呼ばれても 1 回だけ
            if (closers[id] === cleanup) delete closers[id];
            menu.remove();
            anchorEl.setAttribute('aria-expanded', 'false');
            offOutside();
            document.removeEventListener('keydown', onKey, true);
            this._overlays().close(id, { reason: 'button' });
        };
        closers[id] = cleanup;
        // 重なり管理役 (イシュー#367 step5): メニューは「移る前に閉じる」側 (kind:'menu'・closeOthers・履歴に積まない・旧 z-index 1200 は撤去)
        this._overlays().open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', onClose: () => cleanup() });
        const onOutside = (e) => { if (window.Surface.isOutside(e, menu, toggle ? anchorEl : null)) cleanup(); };
        const onKey = (e) => { if (window.Surface.isEsc(e)) { e.preventDefault(); cleanup(); } }; // 1回の Esc で閉じるのは1つ
        menu.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-act]');
            const it = btn && items.find((x) => x && x.act === btn.dataset.act);
            if (!it) return;
            const off = btn.getAttribute('aria-disabled') === 'true';
            if (off && !it.refuse) return;
            cleanup();
            if (toggle) anchorEl.focus({ preventScroll: true }); // 開いた小窓を閉じた後に、ここへ戻る (#935 と同じ)
            (off ? it.refuse : it.run)();
        });
        setTimeout(() => {
            if (!menu.isConnected) return;
            offOutside = window.Surface.onOutside(onOutside, true);
            document.addEventListener('keydown', onKey, true);
        }, 0);
    }

    /**
     * ツリーノードの操作メニュー (Phase G): 編集 / 子の本棚を追加 / 削除。
     */
    _openTreeNodeMenu(bs, anchorEl, { page = false } = {}) {
        const bm = this.bookshelfManager, key = bm._keyOf(bs);
        const line = page ? [null] : [];
        // 「すべての本」は 開く と 編集 だけ (移動・子の追加・削除は無い。slug/親はフォーム側でロック)
        this._openShelfActionMenu(anchorEl, {
            id: 'tree-node-menu',
            className: page ? 'tree-node-menu shelf-menu' : 'tree-node-menu',
            label: `「${bs.name || ''}」の操作`,
            place: page ? { align: 'end', gap: 4 } : { align: 'start', gap: 4 },
            items: [
                ...(page ? [{ act: 'open', icon: 'library', label: 'この本棚を開く', run: () => { this._noteRecent('shelf', bs.id); this.switchBookshelf(bs.id); this._focusAfterPalette('shelf'); } }, null] : []),
                { act: 'edit', icon: 'pencil', label: '編集', run: () => this.editBookshelf(bs.id) },
                ...(bs.isSpecial ? [] : [
                    ...this._shelfPlaceItems(key), ...line,
                    { act: 'delete', icon: 'trash-2', label: '削除', danger: true, run: () => (page ? this._deleteShelfRow(bs) : this.deleteBookshelf(bs.id)) },
                ]),
            ],
        });
    }

    // 子の本棚を追加・上へ移動・下へ移動 (端の本棚は、動かせない向きを押せない形にする)
    _shelfPlaceItems(key) {
        const sib = this.bookshelfManager.siblingsOf(key), at = sib.findIndex((b) => this.bookshelfManager._keyOf(b) === key);
        return [
            { act: 'add-child', icon: 'plus', label: '子の本棚を追加', run: () => this.showBookshelfForm(null, key) },
            { act: 'up', icon: 'arrow-up', label: '上へ移動', off: at <= 0, run: () => this._stepShelf(key, -1) },
            { act: 'down', icon: 'arrow-down', label: '下へ移動', off: at >= sib.length - 1, run: () => this._stepShelf(key, 1) },
        ];
    }

    // 本棚の画面の右上の「…」(イシュー#1129・設計書24 K-4・ADR-270 決定4)。中身は、開いている本棚の種類で3通り。
    // 自動の本棚 (登録簿の物) は蔵書の本棚ではない＝編集・移動・削除が無い
    _toggleShelfMoreMenu(btn) {
        const id = this.currentBookshelf, bm = this.bookshelfManager;
        const bs = id ? (bm.getBySlug(id) || bm.getById(id)) : null;
        const own = !!bs && !bs.isSpecial, key = bs ? bm._keyOf(bs) : null;
        const edit = { act: 'shelf-edit', icon: 'pencil', label: '本棚を編集', run: () => this.editBookshelf(bs.id) };
        const books = [
            { act: own ? 'manual-here' : 'manual', icon: 'book-plus', label: own ? 'この本棚に本を手動で追加' : '本を手動で追加', run: () => this.showAddBookModal(own ? { shelfKey: key } : (bs || id === 'all' ? {} : { smartKey: id })) },
            // スマホの［本を取り込む］は設定の「蔵書」だけ (ADR-280)。「＋」のメニューと検索の窓も同じ
            ...(this._envFlags().sp ? [] : [{ act: 'import', icon: 'download', label: '本を取り込む', run: () => this.showImportModal({ keep: true }) }]),
        ];
        const write = own && this._artWriteEntryOn()
            ? [{ act: 'write', icon: 'file-text', label: 'この本棚の記事を作成', run: () => this._artStartFromShelf(key), refuse: () => this._artStartRefuse() }, null] : [];
        this._openShelfActionMenu(btn, {
            id: 'shelf-more-menu',
            className: 'tree-node-menu shelf-menu shelf-more-menu',
            label: 'この本棚の操作',
            place: { align: 'end', gap: 4 },
            toggle: true,
            items: own
                ? [...write, edit, ...this._shelfPlaceItems(key), null, ...books, null, { act: 'shelf-delete', icon: 'trash-2', label: '本棚を削除', danger: true, run: () => this.deleteBookshelf(bs.id) }]
                : (bs ? [edit, null, ...books] : books),
        });
        this._artApplyStartBusy(); // 記事を開いている途中なら、一番上の行を押せない見た目にする
    }

    // 見出し「本棚」の「＋」のメニュー (イシュー#1111・ADR-268): 本棚を追加・本を取り込む (パソコンだけ・ADR-280)・本を手動で追加。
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
            ${this._envFlags().sp ? '' : `<button type="button" role="menuitem" data-act="import">${ico('download')}<span>本を取り込む</span></button>`}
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
            else if (act === 'import') this.showImportModal({ keep: true });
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
            this._markTreeItem(node, { name: entry.label, level: 1, expanded: null, active: isActive });
            node.innerHTML = `
                <span class="tree-indent"></span>
                ${window.BookshelfUI.rowCore({ name: entry.label, iconName: entry.icon }, { count: reg.asinsOf(entry.key).length })}
                <span class="tree-toggle-placeholder"></span>
            `;
            const open = () => { this._noteRecent('shelf', entry.key); this.switchBookshelf(entry.key); };
            node.addEventListener('click', open);
            if (atTop && first) container.insertBefore(node, first);
            else container.appendChild(node);
        });
    }

    // 左の列で色を付ける所 (1か所だけ・ADR-268 決定5)。プラグインの画面は設定の上に載るので「設定」。本を取り込むページは「＋」
    _sidebarPlace() {
        const page = this._topPageFace();
        if (page) return { 'shelves-page': 'manage', 'import-modal': 'add' }[page] || 'settings';
        return document.body.classList.contains('app-view-main') ? 'home' : 'shelf';
    }

    _updateSidebarActive() {
        const place = this._sidebarPlace();
        const settingsBtn = document.getElementById('sidebar-settings');
        if (settingsBtn) settingsBtn.classList.toggle('is-active', place === 'settings');
        const manageBtn = document.getElementById('sidebar-manage-bookshelves');
        if (manageBtn) manageBtn.classList.toggle('is-active', place === 'manage');
        document.getElementById('sidebar-add-bookshelf')?.classList.toggle('is-active', place === 'add');
        const tree = document.getElementById('sidebar-bookshelf-tree');
        if (tree) tree.querySelectorAll('.tree-node').forEach(node => {
            const id = node.dataset.bookshelfId;
            const internalId = node.dataset.internalId;
            const matches = place === 'shelf' && (this.currentBookshelf === id || this.currentBookshelf === internalId);
            node.classList.toggle('is-active', !!matches);
            node.setAttribute('aria-selected', String(!!matches));
        });
        tree?._kbRove?.sync(); // 木の中に居ない間は、開いている本棚の行で Tab が止まる
        // 下部フッターの現在地ハイライト (ADR-047 P1)。ホーム=main ビュー / 本棚=本棚ビュー。
        // 検索は小窓なので付けない。設定は開いている間だけ (イシュー#1110)。
        const nav = document.getElementById('mobile-bottom-nav');
        if (nav) nav.querySelectorAll('[data-mobile-nav]').forEach(btn => {
            const a = btn.dataset.mobileNav;
            const active = a === (['shelf', 'manage', 'add'].includes(place) ? 'shelves' : place);
            btn.classList.toggle('is-active', active);
        });
        this._placeImportToast?.(); // 取り込みのページの上に設定などが載った・どいた時 (知らせの位置・イシュー#1211)
    }

}

const _bookshelfListDescriptors = Object.getOwnPropertyDescriptors(_BookshelfListMethods.prototype);
delete _bookshelfListDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _bookshelfListDescriptors);
