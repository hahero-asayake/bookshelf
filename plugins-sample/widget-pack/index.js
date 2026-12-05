// widget-pack (イシュー#830)
//
// ホームに置けるウィジェットを足す。今は2つ:
//   unshelved   本棚に入っていない本 (「すべての本」以外のどの本棚にも入っていない本)
//   memo-books  メモを書いた本 (短文メモが空でない本)
// 本は api.getBooks() = 除外した本を外した蔵書だけを数える。本棚の books も見える本だけ (#670)。
//
// 件数が多い時の決まり (設計: 05 のウィジェットの節):
//   - 数の書き方: 9,999 までは 1,234 / 1万以上は 1.2万 (小数1桁・切り捨て) / 100万以上は 123万。正確な数は title。
//   - 一覧に出す件数はカードの大きさで決める: sm(3列) 数だけ / md(6) 5件 / lg(9) 8件 / xl(12) 10件。残りは「ほか N冊」。
//   - 集計は全件 (数千冊でも数 ms)、DOM は上限の件数だけ作る。
//   - 「すべて見る」は「すべての本」をそのウィジェットの条件で絞って開く (registerBookFilter + registerActiveFilter)。
//     絞り込み中はツールバーに「解除」のボタンを出す。別の本棚へ移る・解除で外れる。
// 並びはどちらも取得日の新しい順 (メモに更新日が無いため・#830 の②判断 A2)。

const LIMIT_BY_SPAN = { 3: 0, 6: 5, 9: 8, 12: 10 };
const LIMIT_MOBILE = { half: 0, full: 5 };

export function formatCount(n) {
    const v = Math.max(0, Math.floor(Number(n) || 0));
    if (v < 10000) return v.toLocaleString('ja-JP');
    if (v < 1000000) return `${Math.floor(v / 1000) / 10}万`;
    return `${Math.floor(v / 10000)}万`;
}

export function listLimitFor(card, mobile) {
    if (!card) return 5;
    if (mobile) return card.classList.contains('m-half') ? LIMIT_MOBILE.half : LIMIT_MOBILE.full;
    const m = /(?:^|\s)span-(\d+)(?:\s|$)/.exec(card.className);
    const span = m ? Number(m[1]) : 6;
    if (span in LIMIT_BY_SPAN) return LIMIT_BY_SPAN[span];
    return span < 6 ? 0 : span < 9 ? 5 : span < 12 ? 8 : 10;
}

const byAcquiredDesc = (a, b) => (Number(b.acquiredTime) || 0) - (Number(a.acquiredTime) || 0);

export function activate(api) {
    const esc = (s) => (window.BookshelfEscape && window.BookshelfEscape.escapeHtml)
        ? window.BookshelfEscape.escapeHtml(String(s ?? ''))
        : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const icon = (name, size = 14) => (typeof window.renderIcon === 'function' ? window.renderIcon(name, { size }) : '');
    const isMobile = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 900px)').matches;

    // ===== 集計 =====
    const unshelvedBooks = () => {
        const inShelf = new Set();
        let userShelves = 0;
        for (const s of api.getBookshelves()) {
            if (s.isSpecial || s.id === 'all') continue;
            userShelves++;
            for (const a of (s.books || [])) inShelf.add(a);
        }
        const books = api.getBooks();
        return { all: books.length, userShelves, list: books.filter(b => !inShelf.has(b.asin)).sort(byAcquiredDesc) };
    };
    const memoBooks = () => {
        const notes = api.getNotes();
        const books = api.getBooks();
        return { all: books.length, list: books.filter(b => { const n = notes[b.asin]; return n && typeof n.memo === 'string' && n.memo.trim(); }).sort(byAcquiredDesc) };
    };
    const KINDS = {
        unshelved: { label: '本棚に入っていない本' },
        memo: { label: 'メモを書いた本' }
    };

    // ===== 「すべて見る」の絞り込み =====
    let mode = null;       // null | 'unshelved' | 'memo'
    let pickSet = null;    // 絞り込み中の asin の集合 (開いた時に1回作る)
    const BTN_ID = 'widget-pack-filter-btn';
    const clearMode = () => {
        if (!mode) return;
        mode = null; pickSet = null;
        api.removeUIButton(BTN_ID);
    };
    // 本棚を開くとコアが絞り込みを解除する (registerActiveFilter の reset) ので、開いた後に絞り込みを入れる
    const openFiltered = async (kind) => {
        const src = kind === 'unshelved' ? unshelvedBooks().list : memoBooks().list;
        clearMode();
        await api.openBookshelf('all');
        mode = kind;
        pickSet = new Set(src.map(b => b.asin));
        api.addUIButton({
            id: BTN_ID,
            label: `${KINDS[kind].label}で絞り込み中（解除）`,
            title: '絞り込みを解除',
            iconName: 'filter',
            onClick: () => { clearMode(); api.refreshUI(); }
        });
        api.setUIButtonActive(BTN_ID, true);
        await api.refreshUI();
    };
    api.registerBookFilter((books) => {
        if (!mode) return books;
        const cur = api.getCurrentBookshelf();
        // 「すべての本」以外の本棚へ移ったら外す (ホーム等で本棚が無い間は保つ)
        if (cur && !(cur.isSpecial || cur.slug === 'all')) { clearMode(); return books; }
        return books.filter(b => pickSet.has(b.asin || b.bookId));
    });
    api.registerActiveFilter({ isActive: () => !!mode, reset: () => clearMode() });

    // ===== 描画 =====
    const hosts = new Map(); // widget id -> 最後に描いた host (イベントで描き直す)
    const bigNumber = (n, unit, sub) => `
        <div class="wp-big" title="${esc(Number(n).toLocaleString('ja-JP'))}${esc(unit)}">
            <strong class="wp-num">${esc(formatCount(n))}</strong><span class="wp-unit">${esc(unit)}</span>
        </div>${sub ? `<div class="wp-sub">${esc(sub)}</div>` : ''}`;
    const emptyText = (t) => `<p class="wp-empty">${esc(t)}</p>`;
    const listHtml = (books, limit) => {
        if (limit <= 0 || !books.length) return '';
        const shown = books.slice(0, limit);
        const rest = books.length - shown.length;
        return `<ul class="wp-list">${shown.map(b => `
            <li><button type="button" class="wp-book" data-asin="${esc(b.asin)}" title="${esc(b.title)}">${esc(b.title || b.asin)}</button></li>`).join('')}</ul>
            ${rest > 0 ? `<div class="wp-rest" title="${esc(rest.toLocaleString('ja-JP'))}冊">ほか ${esc(formatCount(rest))}冊</div>` : ''}`;
    };
    const moreBtn = (kind) => `<button type="button" class="btn btn-small btn-secondary wp-more" data-kind="${kind}">${icon('list', 14)}<span>すべて見る</span></button>`;
    const wire = (host) => {
        host.querySelectorAll('.wp-book').forEach(el => el.addEventListener('click', () => api.openBook(el.dataset.asin)));
        host.querySelectorAll('.wp-more').forEach(el => el.addEventListener('click', () => openFiltered(el.dataset.kind)));
    };

    const renderUnshelved = (host) => {
        hosts.set('unshelved', host);
        const { all, userShelves, list } = unshelvedBooks();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all) { host.innerHTML = emptyText('本を登録すると、本棚に入れていない本がここに出ます'); return; }
        if (!list.length) { host.innerHTML = emptyText('すべての本が本棚に入っています'); return; }
        const sub = userShelves ? '並び：手に入れた順' : 'まだ本棚がありません';
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', sub)}${listHtml(list, limit)}${moreBtn('unshelved')}</div>`;
        wire(host);
    };
    const renderMemo = (host) => {
        hosts.set('memo-books', host);
        const { all, list } = memoBooks();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all || !list.length) { host.innerHTML = emptyText('本の詳細で短文メモを書くと、ここに出ます'); return; }
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', '並び：手に入れた順')}${listHtml(list, limit)}${moreBtn('memo')}</div>`;
        wire(host);
    };
    const RENDER = { unshelved: renderUnshelved, 'memo-books': renderMemo };

    api.registerWidget({ id: 'unshelved', label: '本棚に入っていない本', icon: 'inbox', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderUnshelved });
    api.registerWidget({ id: 'memo-books', label: 'メモを書いた本', icon: 'notebook-pen', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderMemo });

    // 本・本棚・メモが変わったら、画面に残っているカードだけ描き直す (間引き 300ms)
    let timer = null;
    const redraw = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            for (const [id, host] of hosts) {
                if (!host.isConnected) { hosts.delete(id); continue; }
                RENDER[id](host);
            }
        }, 300);
    };
    const offs = ['books:changed', 'book:added', 'book:removed', 'note:updated', 'bookshelf:created', 'bookshelf:updated', 'bookshelf:removed', 'sync:completed']
        .map(ev => api.on(ev, redraw));

    api.injectCSS('widget-pack', `
        .wp-body { display: flex; flex-direction: column; gap: 0.4rem; min-width: 0; }
        .wp-big { display: flex; align-items: baseline; gap: 0.25rem; min-width: 0; white-space: nowrap; overflow: hidden; }
        .wp-num { font-size: clamp(1.2rem, 4vw, 1.6rem); line-height: 1.1; }
        .wp-unit { font-size: 0.85rem; color: var(--muted); }
        .wp-sub { font-size: 0.72rem; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .wp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
        .wp-book { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 0.2rem 0; font: inherit; font-size: 0.85rem; color: var(--fg); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .wp-book:hover, .wp-book:focus-visible { color: var(--accent); }
        .wp-rest { font-size: 0.75rem; color: var(--muted); }
        .wp-more { align-self: flex-start; display: inline-flex; align-items: center; gap: 0.3rem; }
        .wp-empty { margin: 0; font-size: 0.85rem; line-height: 1.5; color: var(--muted); }
    `);

    return {
        deactivate() {
            clearTimeout(timer);
            offs.forEach(off => { try { if (typeof off === 'function') off(); } catch (_) { /* 外し済み */ } });
            hosts.clear();
            clearMode();
        }
    };
}
