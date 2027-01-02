// ログインした時の保存先 (イシュー#1166・設計書24 の N-3) の試験で使う、端末とアカウントの作り方と画面の操作。
// 端末の印 (最後に合わせた保存先) は値を書き込まず、本物の道で付ける: 前の人 (A) がハブを保存先にして開き、ログアウトする。
// そのため「印が別」「印が同じ」の端末は、どちらも A の物を読んで当てた後の姿になる。
// expect を使わない (試験の外の台本からも同じ操作を呼べるようにするため)。
import { createHubStateForTest, seedHubLoginForTest, mockHubForTest, mockHubSessionForTest, mockGoogleSignInForTest, waitForHubStartupForTest, HUB_BASE } from './gate-hub.js';
import { bootAppForTest } from './gate-setup.js';
import { openSettingsByClick, escapeOutOfSettings } from './settings.js';
import { expectManualAdded } from './manual-add.js';

const PERSON = {
    A: { uid: 'uid-a', siteId: 's-a', key: 'hk_a', email: 'a@example.com' },
    B: { uid: 'uid-b', siteId: 's-b', key: 'hk_b', email: 'b@example.com' }
};
export const EMAIL = { A: PERSON.A.email, B: PERSON.B.email };
/** 保存の待ち (0.8秒) と起動の後半が流れ切る時間。送られないことを数える前に待つ */
const SETTLE_MS = 2500;
/** 手で足す本 (本が1冊も無い端末で、星を付ける相手にする) */
export const ADDED = 'B0ADDED001';
const LIBRARY = 'private/library.json';
const NOTES = 'private/notes.json';

const booksOf = (who, n) => Array.from({ length: n }, (_, i) => ({ asin: `B0${who}BOOK0${i + 1}`.slice(0, 10), title: `${who}の本${i + 1}`, authors: `${who}の著者`, acquiredTime: 1700000000000 + i, readStatus: 'UNKNOWN', productImage: '' }));
/** who ('A'|'B'|'X') の i 番目の本の番号。X は、印の無い端末に在る本 */
export const asinOf = (who, i = 1) => booksOf(who, i)[i - 1].asin;

/** アカウントに中身を置く (本 n 冊・自分で作った本棚・評価と読書ノートは extras の時だけ)。n が 0 なら、中身の無いデータが在るアカウント */
export function fillAccount(hub, who, n, { extras = true, exportDate = '2026-12-01T00:00:00.000Z' } = {}) {
    const books = booksOf(who, n);
    const asins = books.map((b) => b.asin);
    const put = (path, data) => { hub.seq += 1; hub.files.set(path, { content: typeof data === 'string' ? data : JSON.stringify(data), etag: `"v${hub.seq}"` }); };
    put(LIBRARY, { exportDate, books });
    const own = extras ? [{ internalId: `own${who}00001`, slug: `own-${who.toLowerCase()}`, name: `${who}の本棚` }] : [];
    put('private/bookshelves.json', { bookshelves: [{ internalId: `all${who}00001`, slug: 'all', name: 'すべて', isSpecial: true }, ...own] });
    put('private/bookshelves/all.json', { books: asins });
    if (extras) {
        put(`private/bookshelves/own-${who.toLowerCase()}.json`, { books: asins.slice(0, 1) });
        put(`private/books/${asins[0]}__note.md`, `${who}の読書ノート`);
    }
    put(NOTES, { notes: extras ? { [asins[0]]: { memo: `${who}のひとこと` } } : {} });
}

/** 初期化だけ済んだアカウント (本・自分で作った本棚・ひとことと評価は無い)。本のほかのファイル (拡張のデータ) を1つ置く */
export const KEPT_FILE = 'plugins/kept-1166/data/kept.json';
export function fillBlankAccount(hub) {
    fillAccount(hub, 'B', 0, { extras: false });
    hub.seq += 1;
    hub.files.set(KEPT_FILE, { content: JSON.stringify({ kept: 'アカウントに在った物' }), etag: `"v${hub.seq}"` });
}
/** アカウントの側の全部のファイルの中身 (1字でも変われば違いが出る) */
export const filesOf = (hub) => [...hub.files].map(([p, v]) => [p, v.content]).sort((a, b) => (a[0] < b[0] ? -1 : 1));

const parsed = (hub, path) => { const f = hub.files.get(path); return f ? JSON.parse(f.content) : null; };
/** アカウントの側の、人が書いた物だけを取り出す (前と後で比べる)。端末の設定・版の印・標準の拡張は入れない */
export function contentsOf(hub) {
    const shelves = (parsed(hub, 'private/bookshelves.json') || { bookshelves: [] }).bookshelves;
    return {
        books: ((parsed(hub, LIBRARY) || {}).books || []).map((b) => `${b.asin} ${b.title}`).sort(),
        shelves: shelves.filter((s) => s.slug !== 'all').map((s) => `${s.name} ${JSON.stringify((parsed(hub, `private/bookshelves/${s.slug}.json`) || {}).books || [])}`),
        notes: Object.entries((parsed(hub, NOTES) || {}).notes || {}).map(([asin, n]) => [asin, Object.fromEntries(Object.entries(n).filter(([k, v]) => ['memo', 'rating'].includes(k) && v))]).filter(([, n]) => Object.keys(n).length).sort(),
        texts: [...hub.files].filter(([p]) => p.startsWith('private/books/')).map(([p, v]) => `${p} ${v.content}`).sort()
    };
}
export const ratingIn = (hub, asin) => (((parsed(hub, NOTES) || {}).notes || {})[asin] || {}).rating;
export const writesOf = (hub) => hub.requests.filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method) && !r.path.startsWith('login:')).length;
export const sentOf = (hub) => ({ writes: writesOf(hub), files: hub.files.size });

/** 除外した本 (端末の控えに、番号と書誌の両方が在る) */
export const EXCLUDED = { asin: 'B0EXCLUD01', title: '除外した本', authors: '除外の著者', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' };
/** 前の保存先の印。GitHub とフォルダの印は、ここで値を書き込む (A の印を本物の道で付ける形は prepare の other) */
export const MARK = { account: `hub|${HUB_BASE}|${PERSON.A.uid}`, github: 'github|prev-owner|prev-repo|main|', folder: 'local:prev-folder' };

/** 端末の中身 (アプリの控えの形) を、そのタブで最初の1回だけ入れる。settings は保存先にも送る設定・prefs は端末ごとの好み・
 *  markTarget は前の保存先の印 (無ければ、どこにも合わせた事の無い端末) */
async function seedDevice(page, { books = 0, shelves = 0, notes = 0, excluded = false, settings = {}, prefs = null, markTarget = null }) {
    const list = booksOf('X', books);
    const asins = list.map((b) => b.asin);
    const noteRows = Array.from({ length: notes }, (_, i) => [booksOf('X', i + 1)[i].asin, i % 2 ? { memo: 'Xのひとこと' } : { rating: 3 }]);
    const userData = {
        bookshelves: [{ id: 'all', internalId: 'allX00001', name: 'すべての本', iconName: 'library', description: '', isSpecial: true, books: asins },
            ...Array.from({ length: shelves }, (_, i) => ({ id: `own-x${i + 1}`, internalId: `ownX0000${i + 1}`, name: `Xの本棚${i + 1}`, iconName: 'library', description: '', books: [] }))],
        notes: Object.fromEntries(noteRows), settings: { version: '2.0', ...settings }, bookOrder: { all: asins }, version: '2.0',
        _storage: { allInternalId: 'allX00001', exclusions: excluded ? [EXCLUDED.asin] : [], ...(excluded ? { excludedBooks: [EXCLUDED] } : {}) }
    };
    await page.addInitScript(([u, l, p, b]) => {
        if (sessionStorage.getItem('device1166')) return;
        sessionStorage.setItem('device1166', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        if (p) localStorage.setItem('virtualBookshelf_deviceSettings', p);
        if (b) localStorage.setItem('virtualBookshelf_syncBase', b);
    }, [JSON.stringify(userData), JSON.stringify({ books: list, metadata: { totalBooks: list.length } }), prefs && JSON.stringify(prefs),
        markTarget && JSON.stringify({ target: markTarget, exportDate: '2026-12-01T00:00:00.000Z', stamp: null })]);
}

/** 出た知らせと箱の字を、読み直しをまたいで全部残す (短い間だけ出る物も落とさない) */
async function recordUi(page) {
    await page.addInitScript(() => {
        const KEY = 'ui1166', seen = new WeakSet();
        const add = (kind, el) => { const a = JSON.parse(sessionStorage.getItem(KEY) || '[]'); a.push([kind, (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()]); sessionStorage.setItem(KEY, JSON.stringify(a)); };
        new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
            if (n.nodeType !== 1) return;
            for (const [sel, kind] of [['.toast', 'toast'], ['.cfm-box', 'box']]) {
                const el = n.matches(sel) ? n : n.querySelector(sel);
                if (el && !seen.has(el)) { seen.add(el); queueMicrotask(() => add(kind, el)); }
            }
        }))).observe(document, { subtree: true, childList: true });
    });
}
// 読み直しの途中で読んだ時 (ページが入れ替わる間) は、まだ何も出ていない扱いにする。呼び手は待ち直す
const uiLog = (page, kind) => page.evaluate((k) => JSON.parse(sessionStorage.getItem('ui1166') || '[]').filter((r) => r[0] === k).map((r) => r[1]), kind)
    .catch((e) => { if (/Execution context was destroyed|navigation/i.test(String(e && e.message))) return []; throw e; });
export const toastsOf = (page) => uiLog(page, 'toast');
export const boxesOf = (page) => uiLog(page, 'box');

/** 端末が保存先に使っている方式。未設定なら null */
export const destination = (page) => page.evaluate(() => {
    const c = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
    return c.methodChosen || c.method === 'hub' || c.method === 'github' ? c.method : null;
});

/** 読み直しの途中でも落ちない settle */
export async function settle(page) {
    await waitForHubStartupForTest(page);
    await page.waitForTimeout(SETTLE_MS);
    await waitForHubStartupForTest(page);
}

/** 模擬のハブで次にログインする人を B に替える (中身も B の物に替わる) */
export function switchToB(hub, account) {
    Object.assign(hub, PERSON.B);
    hub.files = new Map();
    if (account === 'data') fillAccount(hub, 'B', 3);
    if (account === 'blank') fillBlankAccount(hub);
}

/** 模擬のハブで次にログインする人を who に替える (中身は files)。前の人の中身を返す */
export function switchAccount(hub, who, files) {
    const before = hub.files;
    Object.assign(hub, PERSON[who]);
    hub.files = files;
    return before;
}

/** 同じ端末の2つ目のタブを開く (端末の控えは1つ目のタブと共通) */
export async function openTab(page, hub) {
    const tab = await page.context().newPage();
    await recordUi(tab);
    await mockGoogleSignInForTest(tab);
    await mockHubForTest(tab, hub);
    await mockHubSessionForTest(tab, hub);
    await bootAppForTest(tab);
    await settle(tab);
    return tab;
}

/** 場合分けの頭 (ログインする前) まで進め、模擬のハブを返す。
 * @param {{ mark: 'none'|'same'|'other', device?: {books?:number,shelves?:number,notes?:number}, ownBooks?: number, extras?: boolean, account: 'empty'|'data'|'blank' }} row
 *   mark: 端末に残る印。none は device を端末に置く。same・other は前の人 A の本 ownBooks 冊を読んで当て、ログアウトする。
 *   account: これからログインするアカウント (same なら A・ほかは B) の中身。blank は、初期化だけ済んで中身の無いアカウント */
export async function prepare(page, { mark, device = {}, ownBooks = 5, extras = false, account }) {
    await recordUi(page);
    await mockGoogleSignInForTest(page);
    const first = mark === 'none' ? 'B' : 'A';
    const hub = createHubStateForTest({ ...PERSON[first] });
    await mockHubForTest(page, hub);
    await mockHubSessionForTest(page, hub);
    const gate = { failReads: false, failAll: false };
    await page.route(`${HUB_BASE}/data/**`, (route) => (gate.failAll || (gate.failReads && ['GET', 'HEAD'].includes(route.request().method())) ? route.abort('internetdisconnected') : route.fallback()));
    if (mark === 'none') {
        if (Object.keys(device).length) await seedDevice(page, device);
        if (account === 'data') fillAccount(hub, 'B', 3);
        if (account === 'blank') fillBlankAccount(hub);
        await bootAppForTest(page);
        await settle(page);
    } else {
        fillAccount(hub, 'A', ownBooks, { extras });
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await bootAppForTest(page);
        await settle(page);
        await logout(page);
        if (mark === 'other') switchToB(hub, account);
    }
    hub.requests.length = 0;
    return { hub, gate };
}

export async function openSection(page, cat) {
    if (!(await page.locator('#settings-modal').isVisible())) await openSettingsByClick(page);
    if (await page.locator('#settings-back').isVisible()) await page.locator('#settings-back').click();
    await page.locator(`#settings-master .settings-cat[data-cat="${cat}"]`).click();
}

/** 設定「アカウント」でログアウトする */
export async function logout(page) {
    await openSection(page, 'account-section');
    const loaded = page.waitForEvent('load');
    await page.locator('#account-logout-btn').click();
    await page.locator('.cfm-overlay .cfm-ok').click();
    await loaded;
    await settle(page);
}

export async function checkConsent(page) {
    await openSection(page, 'account-section');
    const consent = page.locator('#account-consent-check');
    if (!(await consent.isChecked())) await consent.check();
}
/** 設定「アカウント」で同意にチェックし、Google でログインする (ログインの後の動きは待たない) */
export async function login(page) {
    await checkConsent(page);
    await page.locator('#account-gsi-button .gis-mock-button').click();
}

/** 設定「同期」で Asayake アカウントを選び、［変更を適用］を押す (アプリは読み直す) */
export async function applyHub(page) {
    await openSection(page, 'sync-section');
    await page.locator('#sync-method-select').selectOption('hub');
    const loaded = page.waitForEvent('load');
    await page.locator('#hub-use-btn').click();
    await loaded;
}

export const box = (page) => page.locator('.cfm-overlay .cfm-box');

/** 設定を閉じ、閉じた時の「戻る」が着地するまで待つ。着く前に location.hash を直に書き換えると、アプリは台帳の行き先 (ホーム) を開く
 *  (利用者が押すボタンは着地を待つので、この待ちは hash を直に書く試験だけの物) */
export async function closeSettings(page) {
    if (await page.locator('#settings-modal').isVisible()) {
        await escapeOutOfSettings(page);
        await page.locator('#settings-modal').waitFor({ state: 'hidden' });
    }
    await page.waitForFunction(() => !window.bookshelf.nav.goPending());
}

/** 「本を手動で追加」を開き (開いていればそのまま)、本を1冊打って［追加する］を押す。結果は待たない */
export async function typeBook(page, asin = ADDED, title = '手で足した本') {
    if (!(await page.locator('#add-book-modal').isVisible())) {
        await openSection(page, 'library-section');
        await page.locator('#add-book-manually').click();
    }
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
}
/** 本を1冊、設定「蔵書」の［本を手動で追加］から足し、知らせと端末の蔵書の両方で見てから、小窓を閉じる */
export async function addBook(page) {
    await typeBook(page);
    await expectManualAdded(page, ADDED, '手で足した本');
    await page.locator('#add-book-modal-close').click();
    await page.locator('#add-book-modal').waitFor({ state: 'hidden' });
}

export const starRow = (page, asin) => page.locator(`#book-detail-pane .star-rating[data-asin="${asin}"]`).first();
/** 本棚「すべての本」から asin の本の詳細を開き、星を4つ付けて、保存の待ちが流れ切るまで待つ */
export async function star(page, asin) {
    await closeSettings(page);
    await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
    await page.locator(`#bookshelf .book-item[data-asin="${asin}"]`).click();
    await starRow(page, asin).locator('.star[data-rating="4"]').click();
    await page.locator(`#book-detail-pane .star-rating[data-asin="${asin}"][data-current-rating="4"]`).first().waitFor();
    await page.waitForTimeout(SETTLE_MS);
}
/** 本棚「すべての本」に並ぶ本の番号 */
export async function shownBooks(page) {
    await closeSettings(page);
    await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
    await page.waitForTimeout(800);
    return page.locator('#bookshelf .book-item').evaluateAll((els) => els.map((e) => e.dataset.asin).sort());
}
