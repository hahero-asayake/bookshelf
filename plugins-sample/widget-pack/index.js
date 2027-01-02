// widget-pack (ホームのウィジェット)
//
// ホームに置けるウィジェットを足す。今は5つ:
//   pinned-memo ピン留めメモ (自由に書けるメモ。置いた1枚ごとに別の本文・端末をまたいで同じ本文にする。決まりは下の「ピン留めメモ」)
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

// ===== ピン留めメモ (イシュー#932・#986・設計: 05 のウィジェットの節 / ADR) =====
// 本文は置いた1枚ごとに別 (イシュー#986)。1枚を見分ける鍵 = 並びの行の config.memo (英小文字と数字の 1〜16 字)。
//   main      主のメモ (前からの本文を持つ1枚)。置き場の名前は前のまま
//   m2・m3…   鍵の無い行が2枚以上在った時に振る (並びの中のピン留めメモの何枚目か＝どの端末で振っても同じ並びなら同じ鍵)
//   x＋8字    後から足した行
// 置き場 (主 / ほか＝鍵 k)。名前は pinnedMemoNames(鍵) だけが決める:
//   保存先  plugins/widget-pack/data/pinned-memo.json / pinned-memo-<k>.json = { v: 1, text, at }  (at は書いた時刻。参考で、突き合わせには使わない)
//   端末    bookshelf_pinnedMemo_v1 / bookshelf_pinnedMemo_v1:<k>            本文 (素の文字列。主は本体に在った頃の鍵のまま＝前の本文をそのまま読む)
//           bookshelf_pinnedMemo_sync_v1 / bookshelf_pinnedMemo_sync_v1:<k>  印 { v: 1, base }  (base = この端末が最後に突き合わせた保存先の本文)
// 鍵を振る時は行に鍵を書くだけで、本文のファイルと端末の値は動かさない (今の本文は主＝並びの先頭の1枚に残り、ほかは空で始まる)。
// 0.5.0 以前の版は鍵を見ず、全部の行に主の本文を出す (読み書きするのは主のファイルだけ＝ほかのメモには触らない)。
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

// 初めの本文 (イシュー#978)。既定の並びから描いた主のメモの行 (config.starter) で、保存先にも端末にも本文が無い時だけ入れる。
// 入れる先は主のメモだけ (イシュー#986)。リンク先は読む場 (Asayake Reads) のトップ。ホストは公開した記事の置き場と同じ
export const PINNED_MEMO_STARTER_URL = 'https://bookshelf.asayake.org/top';
export const PINNED_MEMO_STARTER_TEXT = `Asayake Reads で、ほかの人の記事を読めます。\n\n[ほかの人が公開した記事を見る](${PINNED_MEMO_STARTER_URL})`;
// 入れる条件は4つ全部: 描いた行が starter / 保存先にファイルが無い / 端末の本文が空 / 端末の印が無い。
// 入れた後は普通の本文 (消せば保存先に空のファイルが残り、二度と入らない)
// 前の字の初めの本文 (イシュー#990・0.5.0〜0.6.0 が 12/20 に入れていた字)。行ごとに照らし、1字も違わない行だけ新しい字の同じ位置の行に替える。
// 本人が手を入れた行・足した行は1字も触らない (主だけ・保存先を読めて端末＝保存先の時だけ)
export const PINNED_MEMO_LEGACY_STARTER_TEXT = `Asayake ハブで、ほかの人の記事を読めます。\n\n[新着の記事を見る](${PINNED_MEMO_STARTER_URL})`;
const PM_LEGACY_LINE_MAP = (() => {
    const o = PINNED_MEMO_LEGACY_STARTER_TEXT.split("\n");
    const n = PINNED_MEMO_STARTER_TEXT.split("\n");
    const map = new Map();
    o.forEach((line, i) => { if (line !== "" && n[i] !== undefined && n[i] !== line) map.set(line, n[i]); });
    return map;
})();
export function replaceLegacyPinnedMemoStarter(text) {
    if (typeof text !== "string" || text === "") return text;
    let changed = false;
    const out = text.split("\n").map((line) => {
        const cr = line.endsWith("\r");
        const body = cr ? line.slice(0, -1) : line;
        const to = PM_LEGACY_LINE_MAP.get(body);
        if (to === undefined) return line;
        changed = true;
        return cr ? to + "\r" : to;
    });
    return changed ? out.join("\n") : text;
}
export function shouldPutPinnedMemoStarter({ starter, fileKind, local, base }) {
    return starter === true && fileKind === 'none' && (typeof local !== 'string' || local === '') && (base === null || base === undefined);
}

// ----- 置いた1枚の鍵 (イシュー#986) -----
export const PINNED_MEMO_MAIN = 'main';
// 鍵は保存先のファイル名に入る＝英小文字と数字の 1〜16 字だけ通す。外れる値は「鍵なし」として扱う
export function isPinnedMemoId(v) { return typeof v === 'string' && /^[a-z0-9]{1,16}$/.test(v); }
// 鍵 → 置き場の名前 (保存先のファイル・端末の本文の鍵・端末の印の鍵・保存の予約の名前2つ)。主は前の名前のまま。鍵でない値は null。
// 予約の名前は本体の検め (英数字と _ . - だけ) に合わせて . で区切る
export function pinnedMemoNames(memo) {
    if (memo === PINNED_MEMO_MAIN) {
        return { file: PINNED_MEMO_FILE, key: PINNED_MEMO_KEY, baseKey: PINNED_MEMO_BASE_KEY, saveLocal: 'pinned-memo-local', saveRemote: 'pinned-memo-remote' };
    }
    if (!isPinnedMemoId(memo)) return null;
    return {
        file: `pinned-memo-${memo}.json`,
        key: `${PINNED_MEMO_KEY}:${memo}`,
        baseKey: `${PINNED_MEMO_BASE_KEY}:${memo}`,
        saveLocal: `pinned-memo-local.${memo}`,
        saveRemote: `pinned-memo-remote.${memo}`,
    };
}
// 後から足した行の鍵 = x＋8字
export function randomPinnedMemoId() {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const buf = new Uint8Array(8);
    try { crypto.getRandomValues(buf); } catch (_) { for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256); }
    let s = 'x';
    for (const b of buf) s += chars[b % chars.length];
    return s;
}
// 鍵決め。rows = 並びの順の、ピン留めメモの各行の鍵 (鍵でない値・無い行は null)。戻り値 = 各行の { memo, write } (write = 行に鍵を書くか)。
//   鍵を持つ行           そのまま (書かない)。main の行が2枚在っても直さない (両方が主を出す＝消えない方を取る)
//   鍵の無い行 (順に)    main がまだ並びに無い → main
//                        鍵の無い行が2枚以上 (前の版からの移り) → m<何枚目か> (もう使われていれば後ろに a・b… を付ける)
//                        鍵の無い行が1枚だけ (後から足した行)   → x＋8字
export function assignPinnedMemoIds(rows, random = randomPinnedMemoId) {
    const ids = (Array.isArray(rows) ? rows : []).map(v => (isPinnedMemoId(v) ? v : null));
    const used = new Set(ids.filter(v => v !== null));
    const migrate = ids.filter(v => v === null).length >= 2;
    const fresh = () => {
        for (let t = 0; t < 20; t++) { const r = random(); if (isPinnedMemoId(r) && !used.has(r)) return r; }
        for (;;) { const r = randomPinnedMemoId(); if (!used.has(r)) return r; }
    };
    return ids.map((v, i) => {
        if (v !== null) return { memo: v, write: false };
        let memo = null;
        if (!used.has(PINNED_MEMO_MAIN)) {
            memo = PINNED_MEMO_MAIN;
        } else if (migrate) {
            memo = `m${i + 1}`;
            for (let c = 0; used.has(memo) && c < 26; c++) memo = `m${i + 1}${String.fromCharCode(97 + c)}`;
            if (used.has(memo)) memo = null;
        }
        if (memo === null) memo = fresh();
        used.add(memo);
        return { memo, write: true };
    });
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

// 外したメモ (イシュー#990): 保存先のファイルと端末の本文のうち、今の並びのどの行の鍵でもなく、本文が空でない物。主は出さない。
// fileNames = data/ の直下の名前・remote = 鍵 -> { text, at } (読めたファイル)・local = 鍵 -> 端末の本文・inUse = 今の並びの鍵。
// 戻り値 = [{ memo, text, at, file }] (書いた時刻の新しい順・時刻の無い物は後ろ)。本文が空の物は出さない (別の端末が打っているかもしれない)。
export const PINNED_MEMO_FILE_RE = /^pinned-memo-([a-z0-9]{1,16})\.json$/;
// 外したメモの一覧に出す本文の頭 (イシュー#990)。Markdown の記号を外した字 (見出しの#・箇条の- * +・番号・引用の>・太字や斜体の * _ ~ `・リンクと画像は字だけ) を1行にして n 字で切る
export function pinnedMemoPlainHead(text, n = 40) {
    const plain = String(text ?? '').split(/\r?\n/).map((line) => line
        .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
        .replace(/([*_])(\S(?:.*?\S)?)\1/g, '$2')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/^\s*(?:[-*_]\s*){3,}$/, '')).join(' ');
    const one = plain.replace(/\s+/g, ' ').trim();
    return one.length > n ? `${one.slice(0, n)}…` : one;
}
export function findRemovedPinnedMemos({ fileNames = [], remote = {}, local = {}, inUse = [] } = {}) {
    const used = new Set(inUse);
    const keys = new Set();
    for (const n of fileNames) { const mm = PINNED_MEMO_FILE_RE.exec(String(n)); if (mm) keys.add(mm[1]); }
    for (const k of Object.keys(local)) keys.add(k);
    const out = [];
    for (const k of keys) {
        if (k === PINNED_MEMO_MAIN || !isPinnedMemoId(k) || used.has(k)) continue;
        const r = remote[k];
        const rt = r && typeof r.text === 'string' ? r.text : '';
        const lt = typeof local[k] === 'string' ? local[k] : '';
        const text = rt.trim() ? rt : lt;
        if (!text.trim()) continue;
        out.push({ memo: k, text, at: rt.trim() && r && typeof r.at === 'string' ? r.at : null, file: rt.trim() ? `pinned-memo-${k}.json` : null });
    }
    const t = (x) => { const v = Date.parse(x.at || ''); return Number.isFinite(v) ? v : -Infinity; };
    return out.sort((a, b) => t(b) - t(a));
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
            title: `「${KINDS[kind].label}」を解除`,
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
    // label: 本棚の頭の下の「効いている条件」に、この名前の札が出る (label を知らない古い本体では無視される)
    api.registerActiveFilter({ isActive: () => !!mode, reset: () => clearMode(), label: () => (mode ? KINDS[mode].label : '') });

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
        const sub = userShelves ? '並び：購入日' : 'まだ本棚がありません';
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', sub)}${listHtml(list, limit)}${moreBtn('unshelved')}</div>`;
        wire(host);
    };
    const renderMemo = (host) => {
        hosts.set(host, { id: 'memo-books' });
        const { all, list } = memoBooks();
        const limit = listLimitFor(host.closest('.dashboard-widget'), isMobile());
        if (!all || !list.length) { host.innerHTML = emptyText('本の詳細でひとことを書くと、ここに出ます。'); return; }
        // メモを書いた時刻が1冊も無い時だけ、並びが購入日の順である事を書く
        host.innerHTML = `<div class="wp-body">${bigNumber(list.length, '冊', memoBooks().dated ? '' : '並び：購入日')}${listHtml(list, limit)}${moreBtn('memo')}</div>`;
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
        const note = undated > 0 ? noteText(`読み終えた本のうち、読了日が無い ${formatCount(undated)}冊は数えていません。`) : '';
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
        host.innerHTML = `<div class="wp-body">${bigNumber(unread.length, '冊', '並び：購入日')}${note}${listHtml(unread, limit)}${moreBtn('unread')}</div>`;
        wire(host);
    };
    const RENDER = { unshelved: renderUnshelved, 'memo-books': renderMemo, 'year-goal': renderYearGoal, unread: renderUnread };

    // ===== ピン留めメモ =====
    // 入力 → 400ms で端末へ (離れる時・止める時はその場で書き切る＝同期で終わる) → 少し間を空けて保存先へ。
    // 保存先へ送る前に必ず読んで突き合わせる (reconcilePinnedMemo)。入力中は欄を差し替えない。
    // 本文・印・予約・欄は、置いた1枚の鍵 (行の config.memo) ごとの入れ物で持つ (イシュー#986)。
    // 別の鍵の行は本文も突き合わせも混ざらない。同じ鍵の行が2枚在る時だけ同じ本文が出る。
    const ls = {
        get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
        set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* 容量・無効。画面の本文は残る */ } },
        remove(k) { try { localStorage.removeItem(k); } catch (_) { /* 無効 */ } },
        keys() { try { return Object.keys(localStorage); } catch (_) { return []; } }
    };
    const pmMemos = new Map(); // 鍵 -> そのメモの入れ物
    const pmOf = (memo) => {
        let m = pmMemos.get(memo);
        if (m) return m;
        m = {
            memo,
            names: pinnedMemoNames(memo),
            areas: new Set(),    // 画面に出した欄 (同じ鍵の行が2枚在る時は2つ)
            typed: null,         // 打った本文 (端末へ書くまでの間だけ持つ)
            started: false,      // 起動してから保存先と突き合わせ始めたか (置いていない人は読みも書きもしない)
            lastSync: 0,
            running: null,
            again: false,
            warned: false,
            facing: false,       // 本体の Markdown の面で打っている (開いている間は保存先の本文で差し替えない・イシュー#990)
            wantStarter: false,  // 既定の並びから描いた行がある＝次に保存先を読めた時に初めの本文の条件を見る (主だけ)
            starterSeen: false,  // 起動してから既定の並びの行を見たか (見るのは1回だけ・主だけ)
        };
        m.saveLocal = (arg) => pmSaveLocal(m, arg);
        m.sendLater = (arg) => pmSendLater(m, arg);
        pmMemos.set(memo, m);
        return m;
    };
    const pmReadLocal = (m) => ls.get(m.names.key) || '';
    const pmReadBase = (m) => parsePinnedMemoBase(ls.get(m.names.baseKey));
    const pmWriteBase = (m, base) => { if (typeof base === 'string' && base !== pmReadBase(m)) ls.set(m.names.baseKey, JSON.stringify({ v: 1, base })); };
    const pmViews = new WeakMap(); // 欄 -> 読む表示を直す関数 (読む表示の在る本体だけ)
    const pmTyping = (m) => m.facing || m.typed !== null || api.hasPendingSave(m.names.saveLocal);
    const pmPrune = (m) => { for (const ta of m.areas) if (!ta.isConnected) m.areas.delete(ta); };
    const pmPruneAll = () => { for (const m of pmMemos.values()) pmPrune(m); };
    const pmShow = (m, text) => {
        pmPrune(m);
        for (const ta of m.areas) {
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
    const pmSyncOnce = async (m) => {
        m.lastSync = Date.now();
        if (pmTyping(m)) return 'typing'; // 端末へ書いた後の予約でもう一度来る
        const local = pmReadLocal(m);
        let raw;
        try { raw = await api.readPluginFile(m.names.file); } catch (_) { return 'unreadable'; } // 読めない時は何も書かない
        const file = parsePinnedMemoFile(raw);
        if (file.kind === 'unknown') {
            if (!m.warned) { m.warned = true; console.warn(`[widget-pack] ${m.names.file} を読めない形なので、保存先とは合わせません`); }
            return 'unknown';
        }
        if (pmTyping(m) || pmReadLocal(m) !== local) return 'typing'; // 読んでいる間に打った＝欄を差し替えない
        let local2 = local;
        if (m.wantStarter) {
            m.wantStarter = false;
            // 入れ方: 端末の本文に置き、下の「保存先に無い → 端末の本文を送る」の道で送る
            if (shouldPutPinnedMemoStarter({ starter: true, fileKind: file.kind, local, base: pmReadBase(m) })) {
                local2 = PINNED_MEMO_STARTER_TEXT;
                ls.set(m.names.key, local2);
                pmShow(m, local2);
            }
        }
        const r = reconcilePinnedMemo({ local: local2, base: pmReadBase(m), remote: file.kind === 'ok' ? file.text : null });
        // 前の字の初めの本文を新しい字へ (イシュー#990)。主だけ・突き合わせた後に端末＝保存先 (送る物が無い) の時だけ。
        // 替えた本文は端末に置き、「保存先が base のまま → 端末の本文を送る」の道で送る (別の端末が先に書いていたら次の回で突き合わせる)
        if (m.memo === PINNED_MEMO_MAIN && file.kind === 'ok' && !r.send && r.local === file.text) {
            const next = replaceLegacyPinnedMemoStarter(r.local);
            if (next !== r.local) Object.assign(r, reconcilePinnedMemo({ local: next, base: file.text, remote: file.text }));
        }
        if (r.local !== local) { ls.set(m.names.key, r.local); pmShow(m, r.local); }
        pmWriteBase(m, r.base);
        if (!r.send) return r.action;
        try {
            await api.writePluginFile(m.names.file, buildPinnedMemoFile(r.local));
        } catch (_) {
            return 'retry'; // 別の端末が先に書いていた等。読み直して1回だけやり直す
        }
        pmWriteBase(m, r.local);
        return r.action;
    };
    // 同時に走るのはメモごとに1本。走っている間に頼まれたら、終わった後にもう1回だけ回す
    const pmSync = (m) => {
        if (m.running) { m.again = true; return m.running; }
        m.running = (async () => {
            try {
                let retry = 1;
                do {
                    m.again = false;
                    const result = await pmSyncOnce(m);
                    if (result === 'retry' && retry-- > 0) m.again = true;
                } while (m.again);
            } finally { m.running = null; }
        })();
        return m.running;
    };
    function pmSendLater(m, { reason } = {}) {
        // 離れる時・止める時は送らない (待たずに閉じられうる)。本文は端末に在り、次に開いた時に送る
        if (reason === 'leave' || reason === 'unload') return undefined;
        return pmSync(m);
    }
    function pmSaveLocal(m, { reason } = {}) {
        if (m.typed !== null) { ls.set(m.names.key, m.typed); m.typed = null; }
        if (reason === 'leave' || reason === 'unload') return;
        api.schedulePendingSave(m.names.saveRemote, m.sendLater, PINNED_MEMO_SEND_MS);
    }
    const PM_PLACEHOLDER = '自由メモ（ほかの端末にも同じ内容が出ます）';
    // 本体の Markdown の面 (長文メモと同じツールバー付き・イシュー#990) で書く。開けた時は true。
    // 口が無い本体・開けなかった時 (null) は false＝呼んだ側がカードの中の欄で書く (前と同じ姿)。
    const pmFaceAvailable = () => typeof api.openMarkdownEditor === 'function';
    const pmOpenFace = async (m) => {
        if (!pmFaceAvailable() || m.facing) return m.facing;
        const value = m.typed !== null ? m.typed : pmReadLocal(m);
        m.facing = true;
        const typed = (text) => {
            m.typed = text;
            pmShow(m, text);
            api.schedulePendingSave(m.names.saveLocal, m.saveLocal, 400);
        };
        // 閉じた (完了・Esc・戻る・キャンセル・止めた) 後: 端末へ書き切り、保存先と突き合わせる
        const finish = () => {
            if (!m.facing) return;
            m.facing = false;
            m.saveLocal();
            pmShow(m, pmReadLocal(m));
        };
        let h = null;
        try {
            h = await api.openMarkdownEditor({
                title: 'ピン留めメモ', value, placeholder: PM_PLACEHOLDER,
                onChange: (text) => typed(String(text == null ? '' : text)),
                onDone: (text) => {
                    typed(String(text == null ? '' : text));
                    return true;
                },
                onClose: finish,
            });
        } catch (_) { h = null; }
        if (!h) { m.facing = false; return false; }
        return true;
    };
    const pmCardMemo = new WeakMap(); // ホームのカード -> 描いた鍵 (鍵決めで並びを読む)
    const pmEditOf = new WeakMap(); // 描いた host -> その1枚の「編集を始める」(イシュー#1000)
    // ===== 外したメモ (イシュー#990) =====
    // 本文が空のカードに「外したメモが N 件あります」。押すと一覧 →「元に戻す」(行の鍵を付け替える) /「削除する」(確かめた後)。
    // 消すのは本人が「削除する」を押した時だけ。口 (一覧・消す・行の鍵を書く) が無い本体・未接続・読めない時は出さない。
    const pmRemovedAvailable = () => ['listPluginFiles', 'deletePluginFile', 'setWidgetConfig', 'readPluginFile'].every(k => typeof api[k] === 'function');
    const pmInUse = () => {
        const grid = document.getElementById('dashboard-grid');
        if (!grid) return [];
        return Array.from(grid.querySelectorAll('.dashboard-widget')).map(c => pmCardMemo.get(c)).filter(Boolean);
    };
    const pmLocalTexts = () => {
        const out = {};
        const pre = `${PINNED_MEMO_KEY}:`;
        for (const k of ls.keys()) if (k.startsWith(pre)) { const v = ls.get(k); if (v) out[k.slice(pre.length)] = v; }
        return out;
    };
    const pmFindRemoved = async () => {
        if (!pmRemovedAvailable()) return [];
        let names;
        try { names = await api.listPluginFiles(); } catch (_) { return []; } // 未接続・読めない
        const remote = {};
        for (const n of names || []) {
            const mm = PINNED_MEMO_FILE_RE.exec(String(n));
            if (!mm) continue;
            let raw;
            try { raw = await api.readPluginFile(n); } catch (_) { return []; } // 1つでも読めない時は出さない
            const f = parsePinnedMemoFile(raw);
            if (f.kind === 'ok') remote[mm[1]] = { text: f.text, at: f.at };
        }
        return findRemovedPinnedMemos({ fileNames: names || [], remote, local: pmLocalTexts(), inUse: pmInUse() });
    };
    const pmDate = (at) => { const d = new Date(at || ''); return Number.isFinite(d.getTime()) ? `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}` : ''; };
    const pmHead = (text, n = 40) => pinnedMemoPlainHead(text, n);
    // 外したメモの入口と一覧を、本文が空のカード (鍵 m) に描く
    const pmDrawRemoved = async (host, m, box) => {
        const list = await pmFindRemoved();
        if (!box.isConnected) return;
        const entry = box.querySelector('.wp-pm-removed');
        const ul = box.querySelector('.wp-pm-removed-list');
        // 探している間に本文が入った (保存先から取った・打った) カードには出さない
        const stillEmpty = !box.querySelector('.wp-pm-write').hidden;
        entry.hidden = list.length === 0 || !stillEmpty;
        if (entry.hidden) { ul.hidden = true; ul.innerHTML = ''; entry.setAttribute('aria-expanded', 'false'); return; }
        entry.querySelector('span').textContent = `外したメモが ${list.length} 件あります`;
        ul.innerHTML = list.map((r, i) => `<li class="wp-pm-removed-row" data-i="${i}"><div class="wp-pm-removed-text">${esc(pmHead(r.text))}</div>${r.at ? `<div class="wp-pm-removed-at">${esc(pmDate(r.at))}</div>` : ''}<div class="wp-pm-removed-ops"><button type="button" class="btn btn-small btn-secondary wp-pm-restore">元に戻す</button><button type="button" class="btn btn-small btn-danger wp-pm-delete">削除する</button></div></li>`).join('');
        ul.querySelectorAll('.wp-pm-removed-row').forEach((li) => {
            const r = list[Number(li.dataset.i)];
            li.querySelector('.wp-pm-restore').addEventListener('click', async (e) => {
                e.stopPropagation();
                // 空のカードの行の鍵を付け替える。空だった鍵の端末の値は消す (本文が空の時だけ)
                const ok = await Promise.resolve(api.setWidgetConfig(host, { memo: r.memo })).catch(() => false);
                if (ok === false) { window.toast?.('メモを戻せませんでした。', { type: 'error' }); return; }
                if (!pmReadLocal(m).trim() && m.typed === null) { ls.remove(m.names.key); ls.remove(m.names.baseKey); }
                const to = pmOf(r.memo);
                if (!pmReadLocal(to).trim() && r.text) ls.set(to.names.key, r.text);
                pmDraw(host, to, null);
            });
            li.querySelector('.wp-pm-delete').addEventListener('click', async (e) => {
                e.stopPropagation();
                const confirm = window.confirmDialog;
                if (typeof confirm !== 'function') return;
                const yes = await confirm({ title: 'このメモを削除しますか？', message: `「${pmHead(r.text, 60)}」\nほかの端末からも消えます。元には戻せません。`, okLabel: '削除する', danger: true });
                if (!yes) return;
                const names = pinnedMemoNames(r.memo);
                try { if (r.file) await api.deletePluginFile(names.file); } catch (_) { window.toast?.('メモを削除できませんでした。', { type: 'error' }); return; }
                ls.remove(names.key); ls.remove(names.baseKey);
                pmMemos.delete(r.memo);
                pmDrawRemoved(host, m, box);
            });
        });
    };
    // 1枚を鍵 m のメモとして描く。
    // 読む表示 (Markdown・イシュー#978) と編集 (今の欄) を「編集」「完了」で切り替える。
    // 本文が空の時は欄だけ (今と同じ姿)。Markdown を描く口が無い本体では欄だけで動かす。
    const pmDraw = (host, m, config) => {
        // イシュー#1000: この1枚の「…」に「編集」が出る本体なら、読む表示の「編集」のボタンを出さず中身の高さまで詰める。
        // 口の無い古い本体・「…」が出ない形 (編集モード中など)・カードの外は前と同じ姿 (ボタンと下限の高さ)
        const menu = typeof api.widgetMenuAvailable === 'function' && api.widgetMenuAvailable(host) === true;
        const card = typeof host.closest === 'function' ? host.closest('.dashboard-widget') : null;
        if (card) pmCardMemo.set(card, m.memo);
        const md = typeof api.renderMarkdown === 'function';
        host.innerHTML = md
            ? `<div class="wp-pm"><div class="wp-pm-view md-body" hidden></div><textarea class="widget-pinned-memo" placeholder="${esc(PM_PLACEHOLDER)}"></textarea><button type="button" class="wp-pm-write" hidden>${icon('pencil', 14)}<span>メモを書く</span></button><button type="button" class="wp-pm-removed" aria-expanded="false" hidden>${icon('rotate-ccw', 14)}<span></span></button><ul class="wp-pm-removed-list" hidden></ul><button type="button" class="btn btn-small btn-secondary wp-pm-toggle" hidden></button></div>`
            : `<textarea class="widget-pinned-memo" placeholder="${esc(PM_PLACEHOLDER)}"></textarea>`;
        const ta = host.querySelector('textarea');
        ta.value = m.typed !== null ? m.typed : pmReadLocal(m);
        m.areas.add(ta);
        ta.addEventListener('input', () => {
            m.typed = ta.value;
            api.schedulePendingSave(m.names.saveLocal, m.saveLocal, 400);
        });
        if (md) {
            const wrap = host.querySelector('.wp-pm');
            if (menu) wrap.classList.add('wp-pm--menu');
            const view = wrap.querySelector('.wp-pm-view');
            const btn = wrap.querySelector('.wp-pm-toggle');
            const write = wrap.querySelector('.wp-pm-write');
            const removed = wrap.querySelector('.wp-pm-removed');
            const removedList = wrap.querySelector('.wp-pm-removed-list');
            let removedLooked = false;
            removed.addEventListener('click', (e) => {
                e.stopPropagation();
                removedList.hidden = !removedList.hidden;
                removed.setAttribute('aria-expanded', String(!removedList.hidden));
            });
            let editing = false;
            let noFace = !pmFaceAvailable(); // 面を開けなかった＝この欄で書く (前と同じ姿)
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
                // 面で書ける時: 空なら「メモを書く」の1行だけ (欄は出さない＝書く入口は面の1つ)
                const writeLine = !noFace && empty && !editing;
                view.hidden = !reading;
                ta.hidden = reading || writeLine;
                write.hidden = !writeLine;
                // 外したメモの入口は本文が空のカードだけ (一度だけ探す)
                if (!writeLine) { removed.hidden = true; removedList.hidden = true; removedLooked = false; }
                else if (!removedLooked && pmRemovedAvailable()) { removedLooked = true; pmDrawRemoved(host, m, wrap); }
                // 「…」に「編集」が在る時は、カードの中の欄で書いている間 (面を開けなかった時) の「完了」だけ
                btn.hidden = empty || (menu && !editing);
                const mode = reading ? 'read' : 'edit';
                if (mode !== shownMode) {
                    shownMode = mode;
                    btn.innerHTML = reading ? `${icon('pencil', 14)}<span>編集</span>` : `${icon('check', 14)}<span>完了</span>`;
                }
            };
            pmViews.set(ta, apply);
            ta.addEventListener('focus', () => { editing = true; });
            ta.addEventListener('input', () => { if (btn.hidden !== (ta.value.trim() === '' || (menu && !editing))) apply(); });
            // ボタンを押しても欄から focus を外さない (外れると先に読む表示へ戻り、押した「完了」が「編集」になる)
            btn.addEventListener('mousedown', (e) => e.preventDefault());
            const editInCard = () => { editing = true; apply(); ta.focus(); };
            const openFace = async () => {
                if (noFace) { editInCard(); return; }
                const ok = await pmOpenFace(m);
                if (!ok) { noFace = true; editInCard(); }
            };
            pmEditOf.set(host, openFace); // 「…」の「編集」(menuItems) が描き直した後の host から引く
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (editing) { editing = false; apply(); return; }
                openFace();
            });
            write.addEventListener('click', (e) => { e.stopPropagation(); openFace(); });
            // focus が包みの外へ出たら読む表示へ戻る (空なら欄のまま)
            wrap.addEventListener('focusout', (e) => {
                if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
                editing = false; apply();
            });
            apply();
        }
        // 既定の並びから描いた行 (既定の並びへの申告の config)。次に保存先を読めた時に1回だけ条件を見る。初めの本文は主だけ
        if (m.memo === PINNED_MEMO_MAIN && config && config.starter === true && !m.starterSeen) {
            m.starterSeen = true;
            m.wantStarter = true;
            if (m.started) pmSync(m);
        }
        // 起動してから最初に出した時に1回、保存先と突き合わせる (前からの本文を送る・別の端末の本文を取る)
        if (!m.started) { m.started = true; pmSync(m); }
    };
    // 鍵の無い行: ホームの描画が一巡した後に1回、並びの順 (＝ホームのカードの順) で鍵を決め、行に書いてから描く。
    // 書くのは行の鍵だけ (本文のファイルと端末の値は動かさない)。決まるまで主の本文を出さない (一巡の後すぐ＝画面に出る前に決まる)。
    const pmWaiting = new Map(); // ホームのカード -> { host, config }
    let pmAssignQueued = false;
    const pmAssign = () => {
        pmAssignQueued = false;
        const waiting = new Map(pmWaiting);
        pmWaiting.clear();
        const grid = document.getElementById('dashboard-grid');
        const cards = grid
            ? Array.from(grid.querySelectorAll('.dashboard-widget')).filter(c => (c.dataset.widgetId || '').split('#')[0] === 'pinned-memo')
            : [];
        const decided = assignPinnedMemoIds(cards.map(c => (waiting.has(c) ? null : (pmCardMemo.get(c) ?? null))));
        // 行へ書くのは全部同じ一巡で済ませる (間に並びが変わらない＝別の行へ書かない)。保存の結果は待たずに描く
        cards.forEach((card, i) => {
            const w = waiting.get(card);
            if (!w) return;
            waiting.delete(card);
            const { memo } = decided[i];
            Promise.resolve(api.setWidgetConfig(w.host, { memo })).catch(() => false);
            pmDraw(w.host, pmOf(memo), w.config);
        });
        // ホームの並びの外に在る行 (鍵を書く先が無い) は主として描く
        for (const w of waiting.values()) if (w.host.isConnected) pmDraw(w.host, pmOf(PINNED_MEMO_MAIN), w.config);
    };
    const renderPinnedMemo = (host, app, config) => {
        const memo = config && config.memo;
        if (isPinnedMemoId(memo)) { pmDraw(host, pmOf(memo), config); return; }
        // 行の config を書く口が無い本体 (古い版)・カードの外で描かれた時は、鍵の無い行を全部 主として描く (前と同じ姿)
        const card = typeof host.closest === 'function' ? host.closest('.dashboard-widget') : null;
        if (typeof api.setWidgetConfig !== 'function' || !card) { pmDraw(host, pmOf(PINNED_MEMO_MAIN), config); return; }
        host.innerHTML = '';
        pmCardMemo.delete(card);
        pmWaiting.set(card, { host, config });
        if (!pmAssignQueued) { pmAssignQueued = true; queueMicrotask(pmAssign); }
    };
    // 画面に戻った時: 送っていない本文があれば送る。無ければ、間隔を空けて保存先を読み直す (メモごと)
    const pmOnVisible = () => {
        if (document.visibilityState !== 'visible') return;
        for (const m of pmMemos.values()) {
            if (!m.started) continue;
            pmPrune(m);
            if (!m.areas.size) continue;
            const unsent = pmReadLocal(m) !== (pmReadBase(m) ?? '');
            if (unsent || Date.now() - m.lastSync >= PINNED_MEMO_RECHECK_MS) pmSync(m);
        }
    };

    // 保存の予約の口が無い本体 (古い版) では足さない (本体が自分で持っている)
    if (typeof api.schedulePendingSave === 'function') {
        api.registerWidget({
            id: 'pinned-memo', label: 'ピン留めメモ', icon: 'pin', defaultSpan: 6, allowedSizes: ['md', 'lg', 'xl'], render: renderPinnedMemo,
            // 既定の並び (並びを一度も保存していない人のホーム) の「今日の一冊」の後ろに置く。年間読書目標 (後で登録する方が「今日の一冊」の直後に入る) の右に並ぶ半分の幅 (イシュー#1188)。
            // config = 初めの本文を入れる印 (イシュー#978) と、主のメモの鍵 (既定の並びの行は鍵を持って始まる＝行に書かない)
            defaultLayout: { after: 'today-pick', span: 6, spanMobile: 'full', config: { starter: true, memo: PINNED_MEMO_MAIN } },
            // カードの「…」の「編集」(イシュー#1000・口の無い本体は黙って捨てる＝カードの中の「編集」のボタンのまま)
            menuItems: [{ id: 'edit', label: '編集', icon: 'pencil', onSelect: ({ host }) => { const open = pmEditOf.get(host); if (open) open(); } }],
        });
        document.addEventListener('visibilitychange', pmOnVisible);
    }
    api.registerWidget({ id: 'unshelved', label: '本棚に入っていない本', icon: 'inbox', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderUnshelved });
    api.registerWidget({
        id: 'year-goal', label: '年間読書目標', icon: 'target', defaultSpan: 6, allowedSizes: ['sm', 'md', 'lg', 'xl'], render: renderYearGoal,
        defaultLayout: { after: 'today-pick', span: 6, spanMobile: 'full' },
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
            pmPruneAll();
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
        .wp-pm--menu .wp-pm-view { min-height: 0; }
        .wp-pm-toggle { align-self: flex-end; display: inline-flex; align-items: center; gap: 0.3rem; }
        .wp-pm-write { display: flex; align-items: center; gap: 0.4rem; width: 100%; min-height: 40px; padding: 0.5rem; background: none; border: 1px dashed var(--line); border-radius: 6px; font: inherit; font-size: 0.85rem; color: var(--muted); text-align: left; cursor: pointer; }
        .wp-pm-write:hover, .wp-pm-write:focus-visible { color: var(--accent); }
        .wp-pm-write[hidden] { display: none; }
        .wp-pm-removed { align-self: flex-start; display: inline-flex; align-items: center; gap: 0.3rem; background: none; border: 0; padding: 0.2rem 0; font: inherit; font-size: 0.8rem; color: var(--accent); cursor: pointer; }
        .wp-pm-removed[hidden], .wp-pm-removed-list[hidden] { display: none; }
        .wp-pm-removed-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; min-width: 0; }
        .wp-pm-removed-row { display: flex; flex-direction: column; gap: 0.25rem; padding: 0.5rem 0; border-top: 1px solid var(--line); min-width: 0; }
        .wp-pm-removed-text { font-size: 0.85rem; overflow-wrap: anywhere; }
        .wp-pm-removed-at { font-size: 0.72rem; color: var(--muted); }
        .wp-pm-removed-ops { display: flex; gap: 0.4rem; flex-wrap: wrap; }
    `);

    return {
        deactivate() {
            clearTimeout(timer);
            offs.forEach(off => { try { if (typeof off === 'function') off(); } catch (_) { /* 外し済み */ } });
            hosts.clear();
            document.removeEventListener('visibilitychange', pmOnVisible);
            for (const m of pmMemos.values()) m.areas.clear();
            pmWaiting.clear();
            clearMode();
        }
    };
}
