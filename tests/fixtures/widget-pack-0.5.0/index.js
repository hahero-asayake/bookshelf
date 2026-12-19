// widget-pack (ホームのウィジェット)
//
// ホームに置けるウィジェットを足す。今は5つ:
//   pinned-memo ピン留めメモ (自由に書けるメモ。端末をまたいで同じ本文にする。決まりは下の「ピン留めメモ」)
//   unshelved   本棚に入っていない本 (「すべての本」以外のどの本棚にも入っていない本)
//   memo-books  メモを書いた本 (短文メモが空でない本・メモを書いた時刻の新しい順)
//   year-goal   年間読書目標 (今年読み終えた本の数。目標は置いたウィジェットごとの設定 (「…」→「設定」) で決める・既定は目標なし)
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

// ===== ピン留めメモ (イシュー#932・設計: 05 のウィジェットの節 / ADR) =====
// 置き場:
//   保存先  plugins/widget-pack/data/pinned-memo.json = { v: 1, text, at }  (at は書いた時刻。参考で、突き合わせには使わない)
//   端末    bookshelf_pinnedMemo_v1      本文 (素の文字列。本体に在った頃の鍵のまま＝前の本文をそのまま読む)
//           bookshelf_pinnedMemo_sync_v1 印 { v: 1, base }  (base = この端末が最後に突き合わせた保存先の本文)
// 「端末に送っていない本文があるか」は 本文 !== base で決める (別の印を持たない＝2つの値が食い違わない)。
// 突き合わせは本文そのものを比べる (時刻を比べない＝端末の時計のずれに左右されない)。
export const PINNED_MEMO_FILE = 'pinned-memo.json';
export const PINNED_MEMO_KEY = 'bookshelf_pinnedMemo_v1';
export const PINNED_MEMO_BASE_KEY = 'bookshelf_pinnedMemo_sync_v1';
export const PINNED_MEMO_SEPARATOR = '---- 別の端末で書いた分 ----';
// 保存先へ送るまでの間 (最後の入力から)。GitHub は1回の保存が1 commit になるので、打つたびには送らない
export const PINNED_MEMO_SEND_MS = 5000;
// 画面に戻った時に保存先を読み直す間隔の下限 (送っていない本文がある時は間隔に関わらず送る)
export const PINNED_MEMO_RECHECK_MS = 60000;

// 初めの本文 (イシュー#978)。既定の並びから描いた行 (config.starter) で、保存先にも端末にも本文が無い時だけ入れる。
// 公開ハブのトップ (新着の記事)。ホストは cf-worker/wrangler.bookshelf.toml の routes と同じ
export const PINNED_MEMO_STARTER_URL = 'https://bookshelf.asayake.org/top';
export const PINNED_MEMO_STARTER_TEXT = `Asayake ハブで、ほかの人の記事を読めます。\n\n[新着の記事を見る](${PINNED_MEMO_STARTER_URL})`;
// 入れる条件は4つ全部: 描いた行が starter / 保存先にファイルが無い / 端末の本文が空 / 端末の印が無い。
// 入れた後は普通の本文 (消せば保存先に空のファイルが残り、二度と入らない)
export function shouldPutPinnedMemoStarter({ starter, fileKind, local, base }) {
    return starter === true && fileKind === 'none' && (typeof local !== 'string' || local === '') && (base === null || base === undefined);
}

// 保存先のファイルの中身を読む。無い・空 = none / 読める = ok / 知らない形 (壊れている・新しい版) = unknown。
// unknown の時は書かない (読めない物を上書きして消さない)。
export function parsePinnedMemoFile(raw) {
    if (raw == null || String(raw).trim() === '') return { kind: 'none' };
    let j;
    try { j = JSON.parse(raw); } catch (_) { return { kind: 'unknown' }; }
    if (!j || typeof j !== 'object' || j.v !== 1 || typeof j.text !== 'string') return { kind: 'unknown' };
    return { kind: 'ok', text: j.text, at: typeof j.at === 'string' ? j.at : null };
}

export function buildPinnedMemoFile(text, now = new Date()) {
    return JSON.stringify({ v: 1, text: String(text ?? ''), at: now.toISOString() }, null, 2);
}

// 端末の印を読む。無い・壊れている = null (まだ保存先と突き合わせていない端末)
export function parsePinnedMemoBase(raw) {
    if (raw == null) return null;
    try {
        const j = JSON.parse(raw);
        return j && j.v === 1 && typeof j.base === 'string' ? j.base : null;
    } catch (_) { return null; }
}

// 端末の本文 (local)・端末の印 (base)・保存先の本文 (remote・ファイルが無ければ null) を突き合わせる。
// 戻り値 { action, local, base, send }: local = 端末に置く本文 / base = 今すぐ端末に控える印 / send = local を保存先へ送るか。
// 送れたら、呼ぶ側が base を local にする。
//   保存先に無い          端末の本文を送る (空なら何もしない)                       push / none
//   端末 = 保存先         何もしない (印だけそろえる)                               none
//   端末が base のまま    保存先の本文を取る                                        pull
//   保存先が base のまま  端末の本文を送る                                          push
//   両方変わった          両方残す = 端末の本文・区切りの行・保存先の本文 を送る    merge
//     (印が無い端末で本文が違う時も同じ。片方が空なら、もう片方だけにする)
// merge の後の base は保存先の本文 = 送る前に落ちても、次は「保存先が base のまま」になり同じ本文を2回足さない。
export function reconcilePinnedMemo({ local, base, remote }) {
    const L = typeof local === 'string' ? local : '';
    const B = typeof base === 'string' ? base : null;
    const R = typeof remote === 'string' ? remote : null;
    if (R === null) {
        return L === '' ? { action: 'none', local: L, base: B, send: false } : { action: 'push', local: L, base: B, send: true };
    }
    if (L === R) return { action: 'none', local: L, base: R, send: false };
    if (B !== null && L === B) return { action: 'pull', local: R, base: R, send: false };
    if (B !== null && R === B) return { action: 'push', local: L, base: B, send: true };
    if (L === '') return { action: 'pull', local: R, base: R, send: false };
    if (R === '') return { action: 'push', local: L, base: R, send: true };
    const tail = `\n\n${PINNED_MEMO_SEPARATOR}\n${R}`;
    if (L.endsWith(tail)) return { action: 'push', local: L, base: R, send: true }; // もう足してある
    return { action: 'merge', local: L + tail, base: R, send: true };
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
    // 目標は置いたウィジェットごとの config.goal (イシュー#911・ハヘロの決裁 Q2=案ア)。空・無い＝目標なし
    const getGoal = (config) => {
        const n = Number((config || {}).goal);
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
    const hosts = new Map(); // 描いた host -> { id, config } (イベントで描き直す。同じウィジェットを2つ置いても別々に持つ)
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
        hosts.set(host, { id: 'unshelved' });
        const { all, userShelves, list } = unshelvedBooks();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all) { host.innerHTML = emptyText('本を登録すると、本棚に入れていない本がここに出ます。'); return; }
        if (!list.length) { host.innerHTML = emptyText('すべての本が本棚に入っています。'); return; }
        const sub = userShelves ? '並び：手に入れた順' : 'まだ本棚がありません';
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', sub)}${listHtml(list, limit)}${moreBtn('unshelved')}</div>`;
        wire(host);
    };
    const renderMemo = (host) => {
        hosts.set(host, { id: 'memo-books' });
        const { all, list } = memoBooks();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all || !list.length) { host.innerHTML = emptyText('本の詳細で短文メモを書くと、ここに出ます。'); return; }
        // メモを書いた時刻が1冊も無い時だけ、並びが手に入れた順である事を書く
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', memoBooks().dated ? '' : '並び：手に入れた順')}${listHtml(list, limit)}${moreBtn('memo')}</div>`;
        wire(host);
    };
    const renderYearGoal = (host, app, config) => {
        hosts.set(host, { id: 'year-goal', config });
        const { year, thisYear, undated } = readSummary();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        const goal = getGoal(config);
        const n = thisYear.length;
        const head = `<div class="wp-cap">${esc(year)}年に読み終えた本</div>`;
        const num = goal
            ? `<div class="wp-big" title="${esc(n.toLocaleString('ja-JP'))} / ${esc(goal.toLocaleString('ja-JP'))}冊">
                <strong class="wp-num">${esc(formatCount(n))}</strong><span class="wp-unit">/ ${esc(formatCount(goal))}冊</span></div>
               <div class="wp-track" role="progressbar" aria-valuemin="0" aria-valuemax="${esc(goal)}" aria-valuenow="${esc(n)}"><div class="wp-fill" style="width:${Math.min(100, (n / goal) * 100).toFixed(1)}%"></div></div>
               <div class="wp-sub">${n >= goal ? '目標に届きました' : `残り ${esc(formatCount(goal - n))}冊`}</div>`
            : bigNumber(n, '冊', '') + (api.openWidgetSettings ? `<button type="button" class="btn btn-small btn-secondary wp-set-goal-btn">目標を決める</button>` : '');
        const note = undated > 0 ? noteText(`読了日か★の日が無い ${formatCount(undated)}冊は数えていません。`) : '';
        const list = n ? `${listHtml(thisYear, limit)}${moreBtn('read-this-year')}` : '';
        host.innerHTML = `<div class="wp-body">${head}${num}${note}${list}</div>`;
        host.querySelector('.wp-set-goal-btn')?.addEventListener('click', (e) => { e.stopPropagation(); api.openWidgetSettings(host); });
        wire(host);
    };
    const renderUnread = (host) => {
        hosts.set(host, { id: 'unread' });
        const { all, readAll, unread } = readSummary();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all) { host.innerHTML = emptyText('本を登録すると、まだ読んでいない本がここに出ます。'); return; }
        if (!unread.length) { host.innerHTML = emptyText('すべての本を読み終えています。'); return; }
        const note = readAll === 0 ? noteText('読了日を入れた本・★を付けた本は、読み終えた本として外れます。') : '';
        host.innerHTML = `<div class="wp-body">${bigNumber(unread.length, '冊', '並び：手に入れた順')}${note}${listHtml(unread, limit)}${moreBtn('unread')}</div>`;
        wire(host);
    };
    const RENDER = { unshelved: renderUnshelved, 'memo-books': renderMemo, 'year-goal': renderYearGoal, unread: renderUnread };

    // ===== ピン留めメモ =====
    // 入力 → 400ms で端末へ (離れる時・止める時はその場で書き切る＝同期で終わる) → 少し間を空けて保存先へ。
    // 保存先へ送る前に必ず読んで突き合わせる (reconcilePinnedMemo)。入力中は欄を差し替えない。
    const PM_LOCAL = 'pinned-memo-local';
    const PM_REMOTE = 'pinned-memo-remote';
    const ls = {
        get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
        set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* 容量・無効。画面の本文は残る */ } }
    };
    const pmReadLocal = () => ls.get(PINNED_MEMO_KEY) || '';
    const pmReadBase = () => parsePinnedMemoBase(ls.get(PINNED_MEMO_BASE_KEY));
    const pmWriteBase = (base) => { if (typeof base === 'string' && base !== pmReadBase()) ls.set(PINNED_MEMO_BASE_KEY, JSON.stringify({ v: 1, base })); };
    const pmAreas = new Set(); // 画面に出した欄 (同じウィジェットを2つ置いた時は2つ)
    const pmViews = new WeakMap(); // 欄 -> 読む表示を直す関数 (読む表示の在る本体だけ)
    let pmWantStarter = false; // 既定の並びから描いた行がある＝次に保存先を読めた時に初めの本文の条件を見る
    let pmStarterSeen = false; // 起動してから既定の並びの行を見たか (見るのは1回だけ)
    let pmTyped = null;        // 打った本文 (端末へ書くまでの間だけ持つ)
    let pmStarted = false;     // 起動してから保存先と突き合わせ始めたか (置いていない人は読みも書きもしない)
    let pmLastSync = 0;
    let pmRunning = null;
    let pmAgain = false;
    let pmWarned = false;
    const pmTyping = () => pmTyped !== null || api.hasPendingSave(PM_LOCAL);
    const pmPrune = () => { for (const ta of pmAreas) if (!ta.isConnected) pmAreas.delete(ta); };
    const pmShow = (text) => {
        pmPrune();
        for (const ta of pmAreas) {
            if (ta.value === text) continue;
            const focused = document.activeElement === ta;
            const s = ta.selectionStart;
            const e = ta.selectionEnd;
            ta.value = text;
            // 打っている場所を保つ (両方残す時は端末の本文が頭に残るので、同じ位置に戻る)
            if (focused) { try { ta.setSelectionRange(Math.min(s, text.length), Math.min(e, text.length)); } catch (_) { /* 選べない状態 */ } }
            // 読む表示も直す (打っている間は読む表示へ切り替えない＝編集中の姿はそのまま)
            const view = pmViews.get(ta);
            if (view) view();
        }
    };
    // 1回分: 読む → 突き合わせる → (要れば) 端末を直す・保存先へ送る
    const pmSyncOnce = async () => {
        pmLastSync = Date.now();
        if (pmTyping()) return 'typing'; // 端末へ書いた後の予約でもう一度来る
        const local = pmReadLocal();
        let raw;
        try { raw = await api.readPluginFile(PINNED_MEMO_FILE); } catch (_) { return 'unreadable'; } // 読めない時は何も書かない
        const file = parsePinnedMemoFile(raw);
        if (file.kind === 'unknown') {
            if (!pmWarned) { pmWarned = true; console.warn('[widget-pack] pinned-memo.json を読めない形なので、保存先とは合わせません'); }
            return 'unknown';
        }
        if (pmTyping() || pmReadLocal() !== local) return 'typing'; // 読んでいる間に打った＝欄を差し替えない
        let local2 = local;
        if (pmWantStarter) {
            pmWantStarter = false;
            // 入れ方: 端末の本文に置き、下の「保存先に無い → 端末の本文を送る」の道で送る
            if (shouldPutPinnedMemoStarter({ starter: true, fileKind: file.kind, local, base: pmReadBase() })) {
                local2 = PINNED_MEMO_STARTER_TEXT;
                ls.set(PINNED_MEMO_KEY, local2);
                pmShow(local2);
            }
        }
        const r = reconcilePinnedMemo({ local: local2, base: pmReadBase(), remote: file.kind === 'ok' ? file.text : null });
        if (r.local !== local) { ls.set(PINNED_MEMO_KEY, r.local); pmShow(r.local); }
        pmWriteBase(r.base);
        if (!r.send) return r.action;
        try {
            await api.writePluginFile(PINNED_MEMO_FILE, buildPinnedMemoFile(r.local));
        } catch (_) {
            return 'retry'; // 別の端末が先に書いていた等。読み直して1回だけやり直す
        }
        pmWriteBase(r.local);
        return r.action;
    };
    // 同時に走るのは1本。走っている間に頼まれたら、終わった後にもう1回だけ回す
    const pmSync = () => {
        if (pmRunning) { pmAgain = true; return pmRunning; }
        pmRunning = (async () => {
            try {
                let retry = 1;
                do {
                    pmAgain = false;
                    const result = await pmSyncOnce();
                    if (result === 'retry' && retry-- > 0) pmAgain = true;
                } while (pmAgain);
            } finally { pmRunning = null; }
        })();
        return pmRunning;
    };
    const pmSendLater = ({ reason } = {}) => {
        // 離れる時・止める時は送らない (待たずに閉じられうる)。本文は端末に在り、次に開いた時に送る
        if (reason === 'leave' || reason === 'unload') return undefined;
        return pmSync();
    };
    const pmSaveLocal = ({ reason } = {}) => {
        if (pmTyped !== null) { ls.set(PINNED_MEMO_KEY, pmTyped); pmTyped = null; }
        if (reason === 'leave' || reason === 'unload') return;
        api.schedulePendingSave(PM_REMOTE, pmSendLater, PINNED_MEMO_SEND_MS);
    };
    const PM_PLACEHOLDER = '自由メモ（ほかの端末にも同じ内容が出ます）';
    // 読む表示 (Markdown・イシュー#978) と編集 (今の欄) を「編集」「完了」で切り替える。
    // 本文が空の時は欄だけ (今と同じ姿)。Markdown を描く口が無い本体では欄だけで動かす。
    const renderPinnedMemo = (host, app, config) => {
        const md = typeof api.renderMarkdown === 'function';
        host.innerHTML = md
            ? `<div class="wp-pm"><div class="wp-pm-view md-body" hidden></div><textarea class="widget-pinned-memo" placeholder="${esc(PM_PLACEHOLDER)}"></textarea><button type="button" class="btn btn-small btn-secondary wp-pm-toggle" hidden></button></div>`
            : `<textarea class="widget-pinned-memo" placeholder="${esc(PM_PLACEHOLDER)}"></textarea>`;
        const ta = host.querySelector('textarea');
        ta.value = pmTyped !== null ? pmTyped : pmReadLocal();
        pmAreas.add(ta);
        ta.addEventListener('input', () => {
            pmTyped = ta.value;
            api.schedulePendingSave(PM_LOCAL, pmSaveLocal, 400);
        });
        if (md) {
            const wrap = host.querySelector('.wp-pm');
            const view = wrap.querySelector('.wp-pm-view');
            const btn = wrap.querySelector('.wp-pm-toggle');
            let editing = false;
            let shownText = null;
            let shownMode = null;
            const apply = () => {
                const empty = ta.value.trim() === '';
                const reading = !editing && !empty;
                if (reading && shownText !== ta.value) {
                    let html;
                    try { html = api.renderMarkdown(ta.value); } catch (_) { html = null; } // 描けない時は字のまま出す
                    view.innerHTML = typeof html === 'string' && html ? html : `<p>${esc(ta.value).replace(/\n/g, '<br>')}</p>`;
                    shownText = ta.value;
                }
                view.hidden = !reading;
                ta.hidden = reading;
                btn.hidden = empty;
                const mode = reading ? 'read' : 'edit';
                if (mode !== shownMode) {
                    shownMode = mode;
                    btn.innerHTML = reading ? `${icon('pencil', 14)}<span>編集</span>` : `${icon('check', 14)}<span>完了</span>`;
                }
            };
            pmViews.set(ta, apply);
            ta.addEventListener('focus', () => { editing = true; });
            ta.addEventListener('input', () => { if (btn.hidden !== (ta.value.trim() === '')) apply(); });
            // ボタンを押しても欄から focus を外さない (外れると先に読む表示へ戻り、押した「完了」が「編集」になる)
            btn.addEventListener('mousedown', (e) => e.preventDefault());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (editing) { editing = false; apply(); return; }
                editing = true; apply(); ta.focus();
            });
            // focus が包みの外へ出たら読む表示へ戻る (空なら欄のまま)
            wrap.addEventListener('focusout', (e) => {
                if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
                editing = false; apply();
            });
            apply();
        }
        // 既定の並びから描いた行 (既定の並びへの申告の config)。次に保存先を読めた時に1回だけ条件を見る
        if (config && config.starter === true && !pmStarterSeen) {
            pmStarterSeen = true;
            pmWantStarter = true;
            if (pmStarted) pmSync();
        }
        // 起動してから最初に出した時に1回、保存先と突き合わせる (前からの本文を送る・別の端末の本文を取る)
        if (!pmStarted) { pmStarted = true; pmSync(); }
    };
    // 画面に戻った時: 送っていない本文があれば送る。無ければ、間隔を空けて保存先を読み直す
    const pmOnVisible = () => {
        if (!pmStarted || document.visibilityState !== 'visible') return;
        pmPrune();
        if (!pmAreas.size) return;
        const unsent = pmReadLocal() !== (pmReadBase() ?? '');
        if (unsent || Date.now() - pmLastSync >= PINNED_MEMO_RECHECK_MS) pmSync();
    };

    // 保存の予約の口が無い本体 (古い版) では足さない (本体が自分で持っている)
    if (typeof api.schedulePendingSave === 'function') {
        api.registerWidget({
            id: 'pinned-memo', label: 'ピン留めメモ', icon: 'pin', defaultSpan: 6, allowedSizes: ['md', 'lg', 'xl'], render: renderPinnedMemo,
            // 既定の並び (並びを一度も保存していない人のホーム) の「今日の一冊」の後ろに置く・初めの本文を入れる印 (イシュー#978)
            defaultLayout: { after: 'today-pick', config: { starter: true } },
        });
        document.addEventListener('visibilitychange', pmOnVisible);
    }
    api.registerWidget({ id: 'unshelved', label: '本棚に入っていない本', icon: 'inbox', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderUnshelved });
    api.registerWidget({
        id: 'year-goal', label: '年間読書目標', icon: 'target', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderYearGoal,
        // 「…」→「設定」で出す欄 (面・検め・保存は本体が持つ)。空＝目標なし
        settings: { fields: [{ key: 'goal', type: 'number', label: '目標の冊数', min: 1, max: 100000, allowEmpty: true, unit: '冊', help: '空にすると目標なしになります。' }] },
    });
    api.registerWidget({ id: 'unread', label: 'まだ読んでいない本', icon: 'book', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderUnread });
    api.registerWidget({ id: 'memo-books', label: 'メモを書いた本', icon: 'notebook-pen', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderMemo });

    // 年間読書目標の目標はプラグインの設定のページには出さない (イシュー#911・Q3=案3＝ウィジェットの「設定」だけ)

    // 本・本棚・メモが変わったら、画面に残っているカードだけ描き直す (間引き 300ms)
    let timer = null;
    function redraw() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            pmPrune();
            for (const [host, h] of hosts) {
                if (!host.isConnected) { hosts.delete(host); continue; }
                RENDER[h.id](host, null, h.config);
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
        .wp-set-goal-btn { align-self: flex-start; }
        .wp-empty { margin: 0; font-size: 0.85rem; line-height: 1.5; color: var(--muted); }
        .widget-pinned-memo { width: 100%; height: 100%; min-height: 80px; border: 1px solid var(--line); border-radius: 6px; padding: 0.5rem; font-family: inherit; font-size: 0.85rem; resize: vertical; }
        .widget-pinned-memo:focus { outline: 2px solid var(--accent); outline-offset: -2px; }
        .wp-pm { display: flex; flex-direction: column; gap: 0.4rem; height: 100%; min-width: 0; }
        .wp-pm-view { flex: 1 1 auto; min-height: 80px; max-height: 18rem; overflow-y: auto; font-size: 0.85rem; line-height: 1.6; }
        .wp-pm-toggle { align-self: flex-end; display: inline-flex; align-items: center; gap: 0.3rem; }
    `);

    return {
        deactivate() {
            clearTimeout(timer);
            offs.forEach(off => { try { if (typeof off === 'function') off(); } catch (_) { /* 外し済み */ } });
            hosts.clear();
            document.removeEventListener('visibilitychange', pmOnVisible);
            pmAreas.clear();
            clearMode();
        }
    };
}
