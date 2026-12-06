// widget-pack (ホームのウィジェット)
//
// ホームに置けるウィジェットを足す。今は4つ:
//   unshelved   本棚に入っていない本 (「すべての本」以外のどの本棚にも入っていない本)
//   memo-books  メモを書いた本 (短文メモが空でない本・メモを書いた時刻の新しい順)
//   year-goal   年間読書目標 (今年読み終えた本の数。目標はプラグインの設定で決める・既定は目標なし)
//   unread      まだ読んでいない本 (読み終えた本でない本)
// 読み終えたか・読み終えた日は api.getReadState(book) だけで決める (ここに式を書かない)。
// 読み終えた日の分からない本は今年の数に入れず、その数を注記で出す。
// 本は api.getBooks() = 除外した本を外した蔵書だけを数える。本棚の books も除外した本を外して数える。
//
// 件数が多い時の決まり (設計: 05 のウィジェットの節):
//   - 数の書き方: 9,999 までは 1,234 / 1万以上は 1.2万 (小数1桁・切り捨て) / 100万以上は 123万。正確な数は title。
//   - 一覧に出す件数はカードの大きさで決める: sm(3列) 数だけ / md(6) 5件 / lg(9) 8件 / xl(12) 10件。残りは「ほか N冊」。
//   - 集計は全件 (数千冊でも数 ms)、DOM は上限の件数だけ作る。
//   - 「すべて見る」は「すべての本」をそのウィジェットの条件で絞って開く (registerBookFilter + registerActiveFilter)。
//     絞り込み中はツールバーに「解除」のボタンを出す。別の本棚へ移る・解除で外れる。
// 並び: 本棚に入っていない本・まだ読んでいない本・今年読み終えた本は取得日 / 読み終えた日の新しい順。
// メモを書いた本はメモを書いた時刻 (notes[asin].memoAt) の新しい順。時刻の無い本は後ろ (その中は取得日の新しい順)。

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

// メモを書いた時刻の新しい順。時刻の無い本は後ろへ、その中は取得日の新しい順 (sort は安定)。
export function sortByMemoAt(books, notes) {
    const at = (b) => { const t = Date.parse((notes[b.asin] || {}).memoAt || ''); return Number.isFinite(t) ? t : null; };
    return books.slice().sort(byAcquiredDesc).map(b => ({ b, t: at(b) }))
        .sort((x, y) => (x.t === null) - (y.t === null) || (x.t !== null ? y.t - x.t : 0))
        .map(x => x.b);
}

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
        const list = sortByMemoAt(books.filter(b => { const n = notes[b.asin]; return n && typeof n.memo === 'string' && n.memo.trim(); }), notes);
        const dated = list.some(b => Number.isFinite(Date.parse((notes[b.asin] || {}).memoAt || '')));
        return { all: books.length, list, dated };
    };
    // 読み終えたかは api.getReadState の1か所で決める。年は見る端末の暦で区切る。
    const readSummary = () => {
        const year = new Date().getFullYear();
        const books = api.getBooks();
        const thisYear = [];
        const unread = [];
        let undated = 0;
        let readAll = 0;
        for (const b of books) {
            const st = api.getReadState(b);
            if (!st || !st.read) { unread.push(b); continue; }
            readAll++;
            if (!st.readAt) { undated++; continue; }
            const t = Date.parse(st.readAt);
            if (Number.isFinite(t) && new Date(t).getFullYear() === year) thisYear.push({ b, t });
        }
        thisYear.sort((x, y) => y.t - x.t);
        return { year, all: books.length, readAll, undated, thisYear: thisYear.map(x => x.b), unread: unread.sort(byAcquiredDesc) };
    };
    const getGoal = () => {
        const n = Number((api.getConfig() || {}).goal);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
    };
    const KINDS = {
        unshelved: { label: '本棚に入っていない本' },
        memo: { label: 'メモを書いた本' },
        'read-this-year': { label: '今年読み終えた本' },
        unread: { label: 'まだ読んでいない本' }
    };
    const listOf = (kind) => kind === 'unshelved' ? unshelvedBooks().list
        : kind === 'memo' ? memoBooks().list
            : kind === 'unread' ? readSummary().unread
                : readSummary().thisYear;

    // ===== 「すべて見る」の絞り込み =====
    let mode = null;       // null | KINDS のキー
    let pickSet = null;    // 絞り込み中の asin の集合 (開いた時に1回作る)
    const BTN_ID = 'widget-pack-filter-btn';
    const clearMode = () => {
        if (!mode) return;
        mode = null; pickSet = null;
        api.removeUIButton(BTN_ID);
    };
    // 本棚を開くとコアが絞り込みを解除する (registerActiveFilter の reset) ので、開いた後に絞り込みを入れる
    const openFiltered = async (kind) => {
        const src = listOf(kind);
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
    const noteText = (t) => `<div class="wp-note">${esc(t)}</div>`;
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
        // メモを書いた時刻が1冊も無い時だけ、並びが手に入れた順である事を書く
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', memoBooks().dated ? '' : '並び：手に入れた順')}${listHtml(list, limit)}${moreBtn('memo')}</div>`;
        wire(host);
    };
    const renderYearGoal = (host) => {
        hosts.set('year-goal', host);
        const { year, thisYear, undated } = readSummary();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        const goal = getGoal();
        const n = thisYear.length;
        const head = `<div class="wp-cap">${esc(year)}年に読み終えた本</div>`;
        const num = goal
            ? `<div class="wp-big" title="${esc(n.toLocaleString('ja-JP'))} / ${esc(goal.toLocaleString('ja-JP'))}冊">
                <strong class="wp-num">${esc(formatCount(n))}</strong><span class="wp-unit">/ ${esc(formatCount(goal))}冊</span></div>
               <div class="wp-track" role="progressbar" aria-valuemin="0" aria-valuemax="${esc(goal)}" aria-valuenow="${esc(n)}"><div class="wp-fill" style="width:${Math.min(100, (n / goal) * 100).toFixed(1)}%"></div></div>
               <div class="wp-sub">${n >= goal ? '目標に届きました' : `残り ${esc(formatCount(goal - n))}冊`}</div>`
            : bigNumber(n, '冊', '目標は設定で決められます');
        const note = undated > 0 ? noteText(`日付の分からない読了 ${formatCount(undated)}冊は数えていません（★を付けた日から数えます）`) : '';
        const list = n ? `${listHtml(thisYear, limit)}${moreBtn('read-this-year')}` : '';
        host.innerHTML = `<div class="wp-body">${head}${num}${note}${list}</div>`;
        wire(host);
    };
    const renderUnread = (host) => {
        hosts.set('unread', host);
        const { all, readAll, unread } = readSummary();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all) { host.innerHTML = emptyText('本を登録すると、まだ読んでいない本がここに出ます'); return; }
        if (!unread.length) { host.innerHTML = emptyText('すべての本を読み終えています'); return; }
        const note = readAll === 0 ? noteText('★を付けた本は、読み終えた本として外れます') : '';
        host.innerHTML = `<div class="wp-body">${bigNumber(unread.length, '冊', '並び：手に入れた順')}${note}${listHtml(unread, limit)}${moreBtn('unread')}</div>`;
        wire(host);
    };
    const RENDER = { unshelved: renderUnshelved, 'memo-books': renderMemo, 'year-goal': renderYearGoal, unread: renderUnread };

    api.registerWidget({ id: 'unshelved', label: '本棚に入っていない本', icon: 'inbox', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderUnshelved });
    api.registerWidget({ id: 'year-goal', label: '年間読書目標', icon: 'target', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderYearGoal });
    api.registerWidget({ id: 'unread', label: 'まだ読んでいない本', icon: 'book', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderUnread });
    api.registerWidget({ id: 'memo-books', label: 'メモを書いた本', icon: 'notebook-pen', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderMemo });

    // 年間読書目標の目標 (空なら目標なし)。プラグインの設定に入力1つ。
    api.registerSettings((host) => {
        const goal = getGoal();
        host.innerHTML = `
            <label class="wp-set-label">年間読書目標（冊・空なら目標なし）
                <input type="number" min="1" max="100000" class="wp-set-goal" value="${goal ? esc(goal) : ''}">
            </label>
            <button type="button" class="btn btn-small btn-primary wp-set-save">保存</button>
            <span class="wp-set-status" role="status"></span>`;
        const input = host.querySelector('.wp-set-goal');
        const status = host.querySelector('.wp-set-status');
        host.querySelector('.wp-set-save').addEventListener('click', async () => {
            const raw = String(input.value || '').trim();
            const v = Number(raw);
            if (raw && (!Number.isFinite(v) || v <= 0)) { status.textContent = '1以上の数を入れてください'; return; }
            await api.setConfig({ ...(api.getConfig() || {}), goal: raw ? Math.floor(v) : null });
            status.textContent = '保存しました';
            redraw();
        });
    });

    // 本・本棚・メモが変わったら、画面に残っているカードだけ描き直す (間引き 300ms)
    let timer = null;
    function redraw() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            for (const [id, host] of hosts) {
                if (!host.isConnected) { hosts.delete(id); continue; }
                RENDER[id](host);
            }
        }, 300);
    }
    const offs = ['books:changed', 'book:added', 'book:removed', 'note:updated', 'bookshelf:created', 'bookshelf:updated', 'bookshelf:removed', 'sync:completed']
        .map(ev => api.on(ev, redraw));

    api.injectCSS('widget-pack', `
        .wp-body { display: flex; flex-direction: column; gap: 0.4rem; min-width: 0; }
        .wp-big { display: flex; align-items: baseline; gap: 0.25rem; min-width: 0; white-space: nowrap; overflow: hidden; }
        .wp-num { font-size: clamp(1.2rem, 4vw, 1.6rem); line-height: 1.1; }
        .wp-unit { font-size: 0.85rem; color: var(--muted); }
        .wp-sub { font-size: 0.72rem; color: var(--muted); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
        .wp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
        .wp-book { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 0.2rem 0; font: inherit; font-size: 0.85rem; color: var(--fg); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .wp-book:hover, .wp-book:focus-visible { color: var(--accent); }
        .wp-rest { font-size: 0.75rem; color: var(--muted); }
        .wp-more { align-self: flex-start; display: inline-flex; align-items: center; gap: 0.3rem; }
        .wp-cap { font-size: 0.78rem; color: var(--muted); }
        .wp-note { font-size: 0.72rem; line-height: 1.4; color: var(--muted); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
        .wp-track { height: 6px; border-radius: 3px; background: var(--line); overflow: hidden; }
        .wp-fill { height: 100%; background: var(--accent); }
        .wp-set-label { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.85rem; margin-bottom: 0.5rem; }
        .wp-set-status { margin-left: 0.5rem; font-size: 0.8rem; color: var(--muted); }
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
