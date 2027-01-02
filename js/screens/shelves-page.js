// 本棚管理のページ (js/screens/shelves-page.js・イシュー#1114・ADR-265 決定2・ADR-268・ADR-269)
//
// URL は #/shelves・面は shelves-page (exit:'page'・親は「すべての本」の本棚)。全部の本棚を「すべての本」を根にした
// 1本の木で並べ、行を押すとその下に編集の欄が開く (開くのは1つだけ)。保存ボタンは無く、変えたらその場で保存する。
//
// いつ保存するか:
//   名前・説明 … 打つのが止まって 0.8 秒後・Enter・欄を離れた時・編集の欄を閉じる時・ページを離れる時の、早い方。
//                日本語の変換中は保存しない。端末と保存先への書き込みは saveUserData → _scheduleSync にまとまる
//   アイコン・親の本棚・移動・追加・削除 … その場で
// 欄 (名前・説明) は描き直しをまたいで同じ要素を使い回す = 保存が走っても、打っている字とカーソルが動かない。
//
// 取り付け方は js/screens/ のほかのファイルと同じ (メソッドを VirtualBookshelf.prototype へ移す)。

const SHELF_TEXT_SAVE_DELAY_MS = 800; // 短文メモ (js/screens/book-detail.js) と同じ長さ
const SHELF_PAGE_COVERS = 3;

class _ShelvesPageMethods {
    // ===== 開く・閉じる =====
    // edit: 編集の欄を開いておく本棚の鍵。add: 本棚を1つ足して、その編集の欄を開く (parent: 足す先)
    showBookshelfManager({ edit = null, add = false, parent = null } = {}) {
        const page = document.getElementById('shelves-page');
        if (!page) return;
        this._bindShelvesPage(page);
        if (!this._overlays().has('shelves-page')) {
            const close = (o) => this._closeShelvesPage(o);
            const nav = this.nav;
            const from = nav ? ['drawer', 'command-palette'].filter((id) => nav.hasFace(id)) : [];
            this._closeOverlayFacesSilently();
            this._overlays().open(page, { kind: 'modal', size: 'lg', hist: false });
            // 引き出し・パレットから来た時は、その段をこのページの段で置き換える (「←」で引き出しに戻らない)
            if (from.length) this._surface().switchTo(from, 'shelves-page', { close, route: { view: 'shelves' } });
            else this._surface().open('shelves-page', { close, route: { view: 'shelves' } });
            this._shelfEditKey = null;
        } else if (this._topPageFace() !== 'shelves-page') {
            // もう下に在る = 上に載っているページ (設定) の段の数だけ戻る
            const f = this.nav.state.faces, i = f.findIndex((x) => x.id === 'shelves-page');
            if (i >= 0 && i < f.length - 1) history.go(i - (f.length - 1));
        } else if (this.nav && this.nav.hasFace('drawer')) {
            // もう開いているページの上の引き出しから来た = 引き出しだけを閉じる。段が戻ると、段に覚えた編集の欄も前の物に戻るので書き直す
            this._closeDrawer();
            window.addEventListener('popstate', () => setTimeout(() => {
                if (this.nav.hasFace('shelves-page')) this.nav.setExtra('shelves-page', { edit: this._shelfEditKey });
            }, 0), { once: true });
        }
        this._updateSidebarActive();
        if (add) { this._addShelfAndEdit(parent); return; }
        this.renderBookshelfList();
        if (edit) this._openShelfEditor(edit, { focus: true });
    }

    // 一番上に出ているページ (左の列で色を付ける所・ページどうしの行き来に使う)
    _topPageFace() {
        const f = [...this._overlays().stack].reverse().find((x) => ['settings-modal', 'plugins-page', 'shelves-page', 'import-modal'].includes(x.id));
        return f ? f.id : null;
    }

    _closeShelvesPage({ fromHistory = false } = {}) {
        this._closeShelfEditor();
        this._overlays().close('shelves-page', { reason: fromHistory ? 'history' : 'button' });
        // ここで消した本棚が下の段に在った時: 戻って着いた後に「すべての本」へ替える (戻るで閉じた時は _applyRoute が替える)
        if (!fromHistory) this._landOnRemovedShelf();
        if (!fromHistory) this._surface().close('shelves-page', { route: this._surface().parent('shelves-page') || { view: 'main' } });
        this._updateSidebarActive();
    }

    // ページを閉じて着いた下の段が、そのページの上で消えた本棚だった時に「すべての本」へ替える。プラグインの画面で「自動の本棚」を
    // 切って、また入れた時 (イシュー#1165) は、着いた本棚が生きているのでそのまま開く
    _landOnRemovedShelf() {
        const gone = this._shelvesRemovedOnPage;
        if (!gone) return;
        window.addEventListener('popstate', () => setTimeout(() => {
            const r = this.router.parse(window.location.hash);
            if (r.view === 'bookshelf' && gone.has(r.slug)) this.switchBookshelf(this._smartShelfOf(r.slug) ? r.slug : 'all', { replace: true });
        }, 0), { once: true });
    }

    // 左の列の「…」「＋」・⌘K から来る口。どれもこのページで開く (編集の小窓は無い)
    showBookshelfForm(bookshelfToEdit = null, presetParentInternalId = null) {
        if (bookshelfToEdit) this.showBookshelfManager({ edit: this.bookshelfManager._keyOf(bookshelfToEdit) });
        else this.showBookshelfManager({ add: true, parent: presetParentInternalId });
    }

    editBookshelf(bookshelfId) {
        const bs = this.bookshelfManager.getBySlug(bookshelfId);
        if (bs) this.showBookshelfForm(bs);
    }

    _bindShelvesPage(page) {
        if (page.dataset.bound) return;
        page.dataset.bound = '1';
        document.getElementById('shelves-page-back').addEventListener('click', () => this._closeShelvesPage());
        document.getElementById('add-bookshelf').addEventListener('click', () => this._addShelfAndEdit(null));
        document.getElementById('shelves-save-state').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-status-action]');
            if (btn) this._runStatusAction(btn.dataset.statusAction);
        });
        for (const [type, down] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) window.addEventListener(type, () => { this._shelfPointerDown = down; }, true);
        const list = document.getElementById('bookshelves-list');
        list.addEventListener('click', (e) => this._onShelfListClick(e));
        list.addEventListener('change', (e) => { if (e.target.id === 'bookshelf-parent') this._changeShelfParent(e.target.value); });
        // 編集の欄が開いている時の Esc は欄だけを閉じる (ページは閉じない)
        window.Surface.onEsc(list, (e) => {
            if (!this._shelfEditKey) return;
            e.preventDefault(); e.stopPropagation();
            const key = this._shelfEditKey;
            this._closeShelfEditor();
            this._shelfRow(key)?.querySelector('.shelf-name')?.focus();
        });
        this._bindPointerReorder(list, {
            itemSelector: '.shelf-row',
            handleSelector: '.shelf-grip',
            canDrag: (el) => el.dataset.special !== '1',
            dragClass: 'is-dragging',
            zoneMode: 'segment',
            zoneClassPrefix: 'shelf-drop-',
            computeZone: (el, y) => {
                if (el.dataset.special === '1') return 'inside';
                const r = el.getBoundingClientRect(), p = (y - r.top) / r.height;
                return p < 0.3 ? 'before' : (p > 0.7 ? 'after' : 'inside');
            },
            getKey: (el) => el.dataset.internalId,
            scrollContainer: () => document.getElementById('shelves-page-body'),
            onDrop: (key, targetKey, zone) => { if (targetKey && targetKey !== key) this._onTreeDrop(key, targetKey, zone); },
        });
    }

    // ===== 描く =====
    // 本棚の木。親が無い本棚と、親が「すべての本」の本棚は、どちらも「すべての本」の子 (並びは bookshelves の順)
    _shelfTreeNodes() {
        const bm = this.bookshelfManager;
        const shelves = bm.getBookshelves();
        const all = shelves.find((b) => b.isSpecial) || null;
        const kids = new Map();
        shelves.forEach((bs) => {
            if (bs === all) return;
            const p = bm.placeKeyOf(bs);
            if (!kids.has(p)) kids.set(p, []);
            kids.get(p).push(bs);
        });
        const seen = new Set();
        const mk = (bs, depth, up) => {
            seen.add(bs);
            const node = { bs, depth, up, kids: [] };
            const key = bs === all ? null : bm._keyOf(bs);
            node.kids = (kids.get(key) || []).filter((c) => !seen.has(c)).map((c) => mk(c, depth + 1, node));
            return node;
        };
        const root = all ? mk(all, 0, null) : { bs: null, depth: 0, up: null, kids: (kids.get(null) || []).map((c) => mk(c, 1, null)) };
        // 親子が輪になっている壊れたデータも見えるように、残りは一番上に足す
        shelves.filter((b) => !seen.has(b)).forEach((b) => { if (!seen.has(b)) root.kids.push(mk(b, 1, root)); });
        return root;
    }

    renderBookshelfList() {
        const list = document.getElementById('bookshelves-list');
        if (!list || !this._overlays().has('shelves-page')) return;
        const root = this._shelfTreeNodes();
        const flat = (n) => [n, ...n.kids.flatMap(flat)];
        const nodes = flat(root).filter((n) => n.bs);
        const bm = this.bookshelfManager;
        const cur = nodes.find((n) => bm._keyOf(n.bs) === this._shelfEditKey) || null;
        if (!cur) this._shelfEditKey = null;
        const path = new Set(); for (let n = cur; n; n = n.up) path.add(n);
        const folded = this._shelvesFolded || (this._shelvesFolded = new Set());
        const isFolded = (n) => n.kids.length > 0 && folded.has(bm._keyOf(n.bs));
        const editor = cur ? this._shelfEditorEl(cur) : null;
        const active = editor && editor.contains(document.activeElement) ? document.activeElement : null;
        const sel = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
        const frag = document.createDocumentFragment();
        const put = (n) => {
            if (n.bs) {
                frag.appendChild(this._shelfRowEl(n, { path, cur, folded: isFolded(n) }));
                if (n === cur) { editor.querySelector('.shelf-lines').innerHTML = this._shelfLines(n, { path, cur, form: true }); frag.appendChild(editor); }
            }
            if (!n.bs || !isFolded(n)) n.kids.forEach(put);
        };
        put(root);
        const body = document.getElementById('shelves-page-body');
        const top = body.scrollTop;
        list.style.setProperty('--deep', Math.max(1, ...nodes.map((n) => n.depth)));
        list.replaceChildren(frag);
        body.scrollTop = top;
        if (editor) this._growShelfName();
        if (active) { active.focus({ preventScroll: true }); if (sel) try { active.setSelectionRange(sel[0], sel[1]); } catch (_) { /* 選ぶ欄には無い */ } }
        this._renderShelfSaveState();
    }

    // 枝線。c: 縦 (mid=上から下まで・end=上から行の真ん中まで・all=欄を貫く・stem=アイコンの下から) と横 (arm)。
    // 青 (is-on) は「すべての本」から編集中の本棚までの道筋だけ。--k は線を引く段
    _shelfLines(node, { path, cur, form = false, folded = false }) {
        const out = [];
        const line = (cls, k, on) => out.push(`<i class="shelf-line is-${cls}${on ? ' is-on' : ''}" style="--k:${k}"></i>`);
        const isLast = (n) => !n.up || n.up.kids[n.up.kids.length - 1] === n;
        const nextOnPath = (n) => (n === cur ? null : n.kids.find((k) => path.has(k)));
        for (let n = node; n.up; n = n.up) {
            const on = path.has(n.up) ? nextOnPath(n.up) : null;
            const above = !!on && n.up.kids.indexOf(n) < n.up.kids.indexOf(on);
            if (n === node && !form) {
                line(isLast(n) ? 'end' : 'mid', n.depth, above || (n === on && isLast(n)));
                if (n === on && !isLast(n)) line('end', n.depth, true);
                line('arm', n.depth, n === on);
            } else if (!isLast(n)) line('all', n.depth, above);
        }
        if (node.kids.length && form) line('all', node.depth + 1, false);
        if (node.kids.length && !form && !folded) line('stem', node.depth + 1, path.has(node) && node !== cur);
        return out.join('');
    }

    _shelfRowEl(node, { path, cur, folded }) {
        const { bs } = node;
        const bm = this.bookshelfManager;
        const esc = BookshelfEscape.escapeHtml;
        const ico = (n, size) => window.renderIcon(n, { size });
        const key = bm._keyOf(bs), name = esc(bs.name || '');
        const asins = this.shelfVisibleAsins(bs); // 見える本だけ数える (イシュー#670)
        const covers = asins.slice(0, SHELF_PAGE_COVERS).map((a) => this._shelfCoverHtml(a)).join('');
        const row = document.createElement('div');
        row.className = `shelf-row${node.depth < 2 ? ' is-top' : ''}${node === cur ? ' is-open' : ''}`;
        row.dataset.id = bs.id; row.dataset.internalId = key; row.dataset.special = bs.isSpecial ? '1' : '0';
        row.style.setProperty('--d', node.depth);
        row.innerHTML = `${this._shelfLines(node, { path, cur, folded })}
            <span class="shelf-grip" ${bs.isSpecial ? 'title="移動不可"' : `title="「${name}」を移動"`} aria-hidden="true">${ico(bs.isSpecial ? 'lock' : 'grip-vertical', bs.isSpecial ? 14 : 16)}</span>
            <span class="shelf-icon" data-icon-value="${esc(bs.iconName || 'library')}" data-icon-size="16" aria-hidden="true">${ico(bs.iconName || 'library', 16)}</span>
            <button type="button" class="shelf-name" data-act="toggle-edit" aria-expanded="${node === cur}" aria-label="「${name}」を編集${folded ? `（子の本棚 ${node.kids.length}）` : ''}"><b>${name}</b>${folded ? `<small>子の本棚 ${node.kids.length}</small>` : ''}</button>
            <span class="shelf-covers" aria-hidden="true">${covers}</span>
            <span class="shelf-count book-count">${asins.length}冊</span>
            <button type="button" class="shelf-more" data-act="menu" aria-haspopup="menu" aria-expanded="false" aria-label="「${name}」の操作">${ico('more-horizontal', 16)}</button>
            ${node.kids.length ? `<button type="button" class="shelf-fold" data-act="fold" aria-expanded="${!folded}" aria-label="「${name}」の子の本棚を${folded ? '展開' : '折りたたむ'}">${ico(folded ? 'chevron-right' : 'chevron-down', 16)}</button>` : ''}`;
        return row;
    }

    _shelfCoverHtml(asin) {
        const list = this.books || [];
        if (this._shelfBookOf !== list) { this._shelfBookOf = list; this._shelfBookMap = new Map(list.map((b) => [b.asin, b])); }
        const book = this._shelfBookMap.get(asin);
        const url = book ? this.bookManager.getProductImageUrl(book) : '';
        return `<span>${url ? `<img src="${BookshelfEscape.escapeHtml(url)}" alt="" loading="lazy" data-cover-fallback="">` : ''}</span>`;
    }

    _shelfRow(key) { return document.querySelector(`#bookshelves-list .shelf-row[data-internal-id="${CSS.escape(String(key))}"]`); }

    // ===== 編集の欄 =====
    // 同じ本棚を開いている間は同じ要素を使い回し、まわり (親の選択肢・押せる向き・子の数) だけ書き換える
    _shelfEditorEl(node) {
        const { bs } = node;
        const bm = this.bookshelfManager, key = bm._keyOf(bs), esc = BookshelfEscape.escapeHtml;
        const ico = (n, size = 16) => window.renderIcon(n, { size });
        let el = this._shelfEditor;
        if (!el || el.dataset.key !== String(key)) {
            el = document.createElement('div');
            el.className = 'shelf-editor'; el.dataset.key = key;
            el.setAttribute('role', 'group');
            const btn = (act, icon, label, cls = '') => `<button type="button" class="btn ${cls}" data-act="${act}">${ico(icon)}<span>${label}</span></button>`;
            el.innerHTML = `<div class="shelf-lines"></div>
                <div class="shelf-fields">
                    <div class="shelf-field"><span class="shelf-label">名前・アイコン</span>
                        <div class="shelf-name-line"><button type="button" id="bookshelf-icon-trigger" class="shelf-icon-btn" data-act="icon" aria-label="アイコンを選択"></button>
                        <span class="shelf-name-field"><textarea id="bookshelf-name" rows="1" aria-label="名前" aria-describedby="bookshelf-name-error" autocomplete="off"></textarea></span></div>
                        <p class="shelf-error" id="bookshelf-name-error" role="alert"></p></div>
                    <div class="shelf-field"><label class="shelf-label" for="bookshelf-parent">親の本棚</label>
                        <span class="ui-select"><select id="bookshelf-parent"></select></span>
                        <small class="shelf-parent-hint">${bs.isSpecial ? '「すべての本」は移動・削除の対象外です。' : 'この本棚に追加した本は、親の本棚にも入ります。'}</small></div>
                </div>
                <div class="shelf-field"><label class="shelf-label" for="bookshelf-description">説明（任意）</label>
                    <textarea id="bookshelf-description" rows="2"></textarea></div>
                ${bs.isSpecial ? '' : `<div class="shelf-actions">${btn('up', 'arrow-up', '上へ移動', 'btn-secondary')}${btn('down', 'arrow-down', '下へ移動', 'btn-secondary')}${btn('add-child', 'plus', '子の本棚を追加', 'btn-secondary shelf-act-child')}${btn('delete', 'trash-2', '削除', 'btn-danger shelf-act-delete')}</div>`}
                <p class="shelf-kids-title"></p>`;
            const name = el.querySelector('#bookshelf-name'), desc = el.querySelector('#bookshelf-description');
            name.value = bs.name || ''; desc.value = bs.description || '';
            for (const f of [name, desc]) {
                f.addEventListener('input', (e) => { if (f === name) this._growShelfName(); if (!window.Surface.isComposing(e)) this._scheduleShelfText(key); });
                f.addEventListener('compositionstart', () => { el._composing = true; });
                f.addEventListener('compositionend', () => { el._composing = false; this._scheduleShelfText(key); });
                f.addEventListener('blur', () => this._flushShelfTextOnBlur());
            }
            name.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' || window.Surface.isComposing(e)) return;
                e.preventDefault(); // 名前は1行
                window.PendingSave.flush('shelf-edit', 'enter');
            });
            this._shelfEditor = el;
        }
        el.style.setProperty('--d', node.depth);
        el.setAttribute('aria-label', `「${bs.name || ''}」の編集`);
        el.querySelector('#bookshelf-icon-trigger').innerHTML = `<span data-icon-value="${esc(bs.iconName || 'library')}" data-icon-size="18">${ico(bs.iconName || 'library', 18)}</span>${ico('chevron-down', 12)}`; // data-icon-value: 後から読み込む形のアイコンが、そろったら差し替わる (js/icons.js)
        const sel = el.querySelector('#bookshelf-parent');
        const allName = esc((bm.getBySlug('all') || {}).name || 'すべての本');
        if (bs.isSpecial) { sel.innerHTML = '<option value="">なし</option>'; sel.disabled = true; } else {
            const out = new Set([key, ...bm.getDescendants(key).map((b) => bm._keyOf(b))]);
            sel.innerHTML = `<option value="">${allName}（最上位）</option>` + bm.getBookshelves().filter((b) => !b.isSpecial && !out.has(bm._keyOf(b)))
                .map((b) => `<option value="${esc(bm._keyOf(b))}">${esc(this._shelfParentLabel(b))}</option>`).join('');
            sel.value = bm.placeKeyOf(bs) || '';
            el.querySelector('.shelf-parent-hint').hidden = !sel.value; // 親が「すべての本」の時は、言うまでもないので出さない
            const sib = bm.siblingsOf(key), i = sib.indexOf(bs);
            this._setShelfActOff(el.querySelector('[data-act="up"]'), i <= 0);
            this._setShelfActOff(el.querySelector('[data-act="down"]'), i < 0 || i >= sib.length - 1);
        }
        const cap = el.querySelector('.shelf-kids-title');
        cap.hidden = !node.kids.length;
        cap.textContent = node.kids.length ? `「${bs.name || ''}」の子の本棚（${node.kids.length}）` : '';
        return el;
    }

    // 親の本棚の選択肢の字。狭い幅で後ろが切れても親が分かるように、名前を先に、そこまでの道筋を後ろに置く
    _shelfParentLabel(bs) {
        const bm = this.bookshelfManager, up = bm.shelfPathOn() ? bm.getShelfPath(bs).slice(0, -1) : [];
        return `${bs.name || ''}${up.length ? `（${up.join(' / ')}）` : ''}`;
    }

    // 押せない向き。disabled だと、押した直後に端へ着いた時にフォーカスが落ちるので aria-disabled にする
    _setShelfActOff(btn, off) { if (btn) { if (off) btn.setAttribute('aria-disabled', 'true'); else btn.removeAttribute('aria-disabled'); } }

    // 名前の欄は中身の行数に合わせて伸びる。同じ字を見えない写し (.shelf-name-field::after) に入れ、その高さに欄を合わせる
    // (高さを js で測らないので、幅や字体が後から変わっても合う)
    _growShelfName() {
        const f = document.getElementById('bookshelf-name') || (this._shelfEditor && this._shelfEditor.querySelector('#bookshelf-name'));
        if (f) f.parentElement.dataset.value = f.value;
    }

    _openShelfEditor(key, { focus = false } = {}) {
        if (this._shelfEditKey !== key) this._closeShelfEditor({ render: false });
        this._shelfEditKey = key;
        const bm = this.bookshelfManager;
        bm.getAncestors(key).forEach((a) => this._shelvesFolded?.delete(bm._keyOf(a))); // 折りたたんだ中の本棚なら開く
        const all = bm.getBySlug('all'); if (all) this._shelvesFolded?.delete(bm._keyOf(all));
        this.renderBookshelfList();
        if (this.nav && this.nav.hasFace('shelves-page')) this.nav.setExtra('shelves-page', { edit: key }); // 読み直しても同じ欄が開く
        if (!focus) return;
        const name = document.getElementById('bookshelf-name');
        if (name) { name.focus({ preventScroll: true }); name.select(); }
        this._revealShelfEditor(key);
    }

    // 編集の欄の全体が見える所まで送る。欄が画面より高い時は、名前の欄が見える所で止める。
    // keepRow: 行を押して開いた時。押した行が画面から消えないように、その行の上端が一番上に来る所で止める
    _revealShelfEditor(key, { keepRow = false } = {}) {
        const body = document.getElementById('shelves-page-body'), row = this._shelfRow(key), el = this._shelfEditor;
        if (!body || !row || !el || !el.isConnected) return;
        const view = body.getBoundingClientRect();
        const above = row.getBoundingClientRect().top - view.top;
        const below = el.getBoundingClientRect().bottom - view.bottom;
        if (above < 0) body.scrollTop += above;
        else if (below > 0) body.scrollTop += Math.min(below, keepRow ? above : el.querySelector('.shelf-label').getBoundingClientRect().top - view.top - 8);
    }

    _closeShelfEditor({ render = true } = {}) {
        if (!this._shelfEditKey) return;
        window.PendingSave.flush('shelf-edit', 'close');
        this._shelfEditKey = null; this._shelfEditor = null; this._shelfNewKey = null;
        if (this.nav && this.nav.hasFace('shelves-page')) this.nav.setExtra('shelves-page', { edit: null });
        if (render) this.renderBookshelfList();
    }

    // ===== 名前・説明の保存 =====
    _scheduleShelfText(key) {
        this._shelfTyping = true; this._renderShelfSaveState();
        window.PendingSave.schedule('shelf-edit', ({ reason }) => this._commitShelfText(key, reason), SHELF_TEXT_SAVE_DELAY_MS);
    }

    // 欄を離れた時。ほかの物を押して離れた時は、その押しが済んでから保存する (押している間に描き直すと、押した物が
    // 作り直されて click が届かない)。マウスは pointerup の後、指は続けて来る mousedown→click の後になる
    _flushShelfTextOnBlur() {
        const run = () => setTimeout(() => window.PendingSave.flush('shelf-edit', 'blur'), 0);
        if (this._shelfPointerDown) window.addEventListener('pointerup', run, { once: true, capture: true });
        else run();
    }

    _commitShelfText(key, reason) {
        const el = this._shelfEditor, bm = this.bookshelfManager, bs = bm.getById(key);
        if (el && el._composing && reason === 'timer') return; // 変換中は保存しない (確定した時に予約し直す)
        this._shelfTyping = false;
        if (!el || el.dataset.key !== String(key) || !bs) { this._renderShelfSaveState(); return; }
        const name = el.querySelector('#bookshelf-name').value.replace(/\s*\n\s*/g, ' ').trim();
        const description = el.querySelector('#bookshelf-description').value.trim();
        const conflict = name && name !== bs.name ? bm.findSiblingNameConflict(name, bs.parent, key) : null;
        const sameName = conflict && bm.constructor.normalizeShelfName(name) !== bm.constructor.normalizeShelfName(bs.name);
        this._setShelfNameError(!name ? `名前が空のため保存していません。現在の名前は「${bs.name}」です。` : sameName ? bm.nameConflictMessage(conflict.name, bs.parent, 'name') : '');
        const meta = {};
        if (name && !sameName && name !== bs.name) meta.name = name;
        if (description !== (bs.description || '')) meta.description = description;
        if (Object.keys(meta).length) this._updateShelfMeta(key, meta); else this._renderShelfSaveState();
    }

    _setShelfNameError(text) {
        const p = document.getElementById('bookshelf-name-error'), f = document.getElementById('bookshelf-name');
        if (p) p.textContent = text;
        if (f) { if (text) f.setAttribute('aria-invalid', 'true'); else f.removeAttribute('aria-invalid'); }
    }

    // 名前・アイコン・説明を書いて保存し、ほかの画面 (左の列・ホーム・題・本の詳細) に出す
    _updateShelfMeta(key, meta) {
        const bm = this.bookshelfManager, bs = bm.getById(key), prev = { ...bs };
        try { bm.update(key, meta); } catch (e) { toast(`${e.message}`); return; }
        this._afterShelfChange([bs]);
        if (this.pluginAPI) this.pluginAPI._emit('bookshelf:updated', { meta: { ...bs }, prev });
    }

    _afterShelfChange(shelves) {
        this.saveUserData();
        this._repaintShelves(shelves);
    }

    // 本棚そのものが変わった後の描き直し (保存は呼び手がする)
    _repaintShelves(shelves) {
        this._shelfSavedAt = Date.now();
        this.updateBookshelfSelector();   // 左の列の木も描き直す
        this.renderBookshelfList();
        this.renderBookshelfOverview();
        this._updateBookshelfViewTitle();
        this._applyShelfChangeToDetail(shelves);
    }

    // ===== 追加 =====
    // 名前は「新しい本棚」(同じ親に在れば番号を付ける) で、その場で作る。名前の欄を選んだ状態にするので、そのまま打てば替わる
    _addShelfAndEdit(parentKey) {
        const bm = this.bookshelfManager;
        const parent = parentKey ? bm.getById(parentKey) : null;
        const parentRef = parent && !parent.isSpecial ? bm._keyOf(parent) : null;
        let name = '新しい本棚';
        for (let i = 2; bm.findSiblingNameConflict(name, parentRef); i++) name = `新しい本棚 ${i}`;
        this._closeShelfEditor({ render: false });
        const bs = bm.create({ name, slug: this._generateDefaultSlug(), parent: parentRef || undefined });
        const key = bm._keyOf(bs);
        this._afterShelfChange([bs]);
        if (this.pluginAPI) this.pluginAPI._emit('bookshelf:created', { meta: bs });
        this._openShelfEditor(key, { focus: true });
        this._shelfNewKey = key; // 欄を閉じるまでは「作っている途中」= 0冊のうちは、親を替えても確かめない
    }

    // ===== 移動・親の変更 =====
    async _changeShelfParent(value) {
        const bm = this.bookshelfManager, key = this._shelfEditKey, bs = bm.getById(key);
        if (!bs) return;
        window.PendingSave.flush('shelf-edit', 'parent');
        const parent = value || bm.getAllInternalId() || null;
        if (this._shelfNewKey === key && !(bs.books || []).length) {
            const conflict = bm.findSiblingNameConflict(bs.name, parent, key);
            if (conflict) { toast(bm.nameConflictMessage(conflict.name, parent, 'move')); this.renderBookshelfList(); return; }
            bm.restartUnder(key, parent);
            this._afterShelfChange([bs]);
        } else await this._moveShelf(key, { parent, before: null });
        this.renderBookshelfList(); // やめた時に、欄を元の親へ戻す
        // 同じ名前で保存を止めていた時は、新しい親で見直す (通れば保存し、赤い字を消す)
        const field = this._shelfEditor && this._shelfEditor.querySelector('#bookshelf-name');
        if (this._shelfEditKey === key && field && field.getAttribute('aria-invalid')) this._commitShelfText(key, 'parent');
    }

    _stepShelf(key, dir) {
        const bm = this.bookshelfManager, sib = bm.siblingsOf(key), i = sib.findIndex((b) => bm._keyOf(b) === key);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= sib.length) return;
        const before = dir < 0 ? sib[j] : sib[j + 1];
        this._moveShelf(key, { before: before ? bm._keyOf(before) : null });
    }

    // 動かす口は1つ (つまみ・上へ/下へ移動・親の本棚の欄・左の列の木)。動いたら知らせに［元に戻す］を付ける
    async _moveShelf(key, { parent, before = null }) {
        const bm = this.bookshelfManager, bs = bm.getById(key);
        const sameParent = parent === undefined || this._normalizeParentKey(parent) === bm.placeKeyOf(bs);
        const undo = bm.snapshotMove(key, sameParent ? undefined : parent);
        if (!sameParent && !(await this._applyReparentWithConfirm(key, parent))) return false;
        bm.reorderSibling(key, before);
        if (!undo.changed()) return false;
        this._afterShelfChange([bs, ...bm.getDescendants(key)]);
        const sib = bm.siblingsOf(key), i = sib.indexOf(bs), label = `「${bs.name}」を`;
        const up = bm.placeKeyOf(bs);
        const msg = !sameParent ? `${label}「${up ? bm.getShelfTextLabel(up) : (bm.getBySlug('all') || {}).name || 'すべての本'}」の子の本棚に移動しました`
            : i === 0 ? `${label}先頭へ移動しました` : i === sib.length - 1 ? `${label}末尾へ移動しました` : `${label}「${sib[i - 1].name}」の下へ移動しました`;
        this._shelfUndoToast?.remove();
        this._shelfUndoToast = window.UndoToast.show(msg, { onUndo: () => { if (undo.restore()) this._afterShelfChange([bs, ...bm.getDescendants(key)]); } });
        return true;
    }

    // ===== 行の操作 =====
    _onShelfListClick(e) {
        const btn = e.target.closest('[data-act]');
        if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
        const row = btn.closest('.shelf-row');
        const key = row ? row.dataset.internalId : this._shelfEditKey;
        const bm = this.bookshelfManager, bs = bm.getById(key);
        if (!bs) return;
        switch (btn.dataset.act) {
            case 'toggle-edit': {
                const open = this._shelfEditKey !== key;
                if (open) this._openShelfEditor(key); else this._closeShelfEditor();
                this._shelfRow(key)?.querySelector('.shelf-name')?.focus();
                if (open) this._revealShelfEditor(key, { keepRow: true }); // フォーカスで行まで送られた後に、欄まで送る
                break;
            }
            case 'fold': {
                const set = this._shelvesFolded || (this._shelvesFolded = new Set());
                if (set.has(key)) set.delete(key); else { set.add(key); if (this._shelfEditKey && bm.getAncestors(this._shelfEditKey).concat(bm.getBySlug('all') || []).some((a) => bm._keyOf(a) === key)) this._closeShelfEditor({ render: false }); }
                this.renderBookshelfList(); this._shelfRow(key)?.querySelector('.shelf-fold')?.focus(); break;
            }
            case 'menu': this._openTreeNodeMenu(bs, btn, { page: true }); break;
            case 'icon': this._pickShelfIcon(key); break;
            case 'up': case 'down': this._stepShelf(key, btn.dataset.act === 'up' ? -1 : 1); break;
            case 'add-child': this._addShelfAndEdit(key); break;
            case 'delete': this._deleteShelfRow(bs); break;
        }
    }

    // 消した後は、すぐ上の親の行へフォーカスを移す (押したボタンが行ごと無くなるため)
    async _deleteShelfRow(bs) {
        const bm = this.bookshelfManager, key = bm._keyOf(bs), up = bm.placeKeyOf(bs) || bm.getAllInternalId();
        await this.deleteBookshelf(bs.id);
        if (!bm.getBookshelves().includes(bs) && key !== up) this._shelfRow(up)?.querySelector('.shelf-name')?.focus();
    }

    async _pickShelfIcon(key) {
        const bs = this.bookshelfManager.getById(key);
        const picked = await this.openIconPicker({ title: '本棚のアイコンを選択', current: bs.iconName || 'library' });
        if (picked === null) return;
        if ((picked || 'library') !== (bs.iconName || 'library')) this._updateShelfMeta(key, { iconName: picked || 'library' });
    }

    // ===== 頭の保存状態 =====
    // 何が起きているかは _syncStateView (js/screens/settings.js) の1か所で決める。ここは字を選んで描くだけ
    _renderShelfSaveState() {
        const el = document.getElementById('shelves-save-state');
        if (!el) return;
        const v = this._syncStateView();
        const synced = this._isSyncReady();
        const busy = this._shelfTyping || (synced && (this._pendingSync || this._syncInProgress || this._syncDebounceTimer));
        const hm = (ms) => { const d = new Date(ms); return ` ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
        const at = synced ? this._syncSavedAt : this._shelfSavedAt; // 保存先が無い時は、この端末に書いた時刻
        const state = v && v.error ? 'error' : busy ? 'saving' : v && !v.ok ? 'saving' : 'saved';
        const html = state === 'error'
            ? `${v.short}${v.action ? `<button type="button" class="shelf-retry" data-status-action="${v.action.id}">${v.action.label}</button>` : ''}`
            : state === 'saving' ? (busy || !v ? '保存中…' : v.short) : `${window.renderIcon('check', { size: 14 })}保存済み${at ? hm(at) : ''}`;
        if (el._html === html) return;
        el._html = html; el.innerHTML = html; el.className = `shelf-save is-${state}`;
    }
}

const _shelvesPageDescriptors = Object.getOwnPropertyDescriptors(_ShelvesPageMethods.prototype);
delete _shelvesPageDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _shelvesPageDescriptors);
