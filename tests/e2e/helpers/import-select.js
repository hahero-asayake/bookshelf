// 本を取り込むページの「取り込む本を選ぶ」を試験する道具 (イシュー#1211)。
// 見本の蔵書・起動 (保存先なし / 模擬のハブ)・取り込みデータの渡し方・蔵書を丸ごと写して比べる関数。
// 操作は画面から行い、アプリの内部の関数は呼ばない (読むのは window.bookshelf の中身と localStorage と模擬のハブのファイルだけ)。
import { readFileSync } from 'node:fs';
import { devices } from '@playwright/test';
import { expect } from './test-base.js';
import { waitForAppLoaded } from './app-misc.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './gate-hub.js';

const DAY = 86400000;
const T0 = Date.UTC(2026, 0, 31);
export const LIB = 'virtualBookshelf_library', USER = 'virtualBookshelf_userData', PENDING = 'virtualBookshelf_pendingSync';
export const PC_USE = { userAgent: devices['Desktop Chrome'].userAgent, isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } };
export const PHONE_USE = { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, viewport: { width: 390, height: 844 } };

/** 届く本の1行 (取り込み用のブックマークが作る形) */
export const row = (n, o = {}) => ({ title: `届いた本${n}`, authors: `著者${n}`, acquiredTime: T0 + n * DAY, readStatus: 'UNKNOWN', asin: `B0NEW${String(n).padStart(5, '0')}`, productImage: '', originType: 'Purchase', statusFromPlatformSearch: 'Active', ...o });
export const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => row(from + i));

// 見本の蔵書。題を直した本・★・メモ・読了・自分の本棚・手で替えた並び・手で足した本・除外した本が入っている
const old = (n, o = {}) => ({ asin: `B0OLD${String(n).padStart(5, '0')}`, title: `在る本${n}`, authors: `在る著者${n}`, acquiredTime: T0 - n * DAY, readStatus: 'UNKNOWN', productImage: '', source: 'kindle_import', addedDate: T0 - n * DAY, originType: 'Purchase', statusFromPlatformSearch: 'Active', ...o });
export const OLD = [
    old(1, { title: '自分で直した題', originType: 'Ku', lendingType: 'KU', lendingStatus: 'OnLoan' }),
    old(2, { readStatus: 'READ' }), old(3),
    old(4, { title: '手で足した本', source: 'manual_add', originType: undefined, statusFromPlatformSearch: undefined }), old(5),
].map((b) => JSON.parse(JSON.stringify(b)));
export const EXCLUDED = old(9, { title: '外した本' });
const ORDER = [3, 1, 5, 2, 4].map((n) => `B0OLD0000${n}`);
const MINE = ['B0OLD00002', 'B0OLD00001'];
const NOTES = { B0OLD00001: { memo: '打ったひとこと', rating: 4 }, B0OLD00002: { memo: '', rating: 5, readState: 'read', readDate: '2026-03-01' } };
/** 在る本が、Amazon から同じ値でもう1度届いた行。o で状態の値を替える */
export const again = (n, o = {}) => { const { source, addedDate, ...b } = OLD[n - 1]; return { ...b, title: `在る本${n}`, ...o }; };
export const excludedRow = () => { const { source, addedDate, ...b } = EXCLUDED; return b; };
/** 1番の本の、読み放題が終わった後の行 (4つの値のうち3つが変わる) */
export const ENDED = { originType: 'Ku', statusFromPlatformSearch: 'Revoked', lendingType: 'KU', lendingStatus: '' };

const device = () => ({
    [LIB]: { books: OLD, metadata: { totalBooks: OLD.length, manuallyAdded: 1, importedFromKindle: 4, lastImportDate: T0 } },
    [USER]: {
        bookshelves: [
            { id: 'all', internalId: 'sel0all', name: 'すべての本', iconName: 'library', isSpecial: true, books: ORDER, notes: {} },
            { id: 'mine', internalId: 'sel0mine', name: '自分の本棚', iconName: 'book', isSpecial: false, books: MINE, notes: {} },
        ],
        notes: NOTES, settings: { sortOrder: 'custom', sortDirection: 'asc', _updatedAt: { 'bookOrder:all': T0 } },
        bookOrder: { all: ORDER, mine: MINE }, _storage: { exclusions: [EXCLUDED.asin], excludedBooks: [EXCLUDED] }, stats: {}, version: '2.0',
    },
});

/**
 * 見本の蔵書で開く。hub: true で保存先＝模擬のハブ、false で保存先なし (端末だけ)。
 * failKeys に入れた localStorage の鍵は、前より長い字の書き込みだけが失敗する (空き容量が足りない時と同じ)
 */
export async function bootSelect(page, { hub = false, hash = '#/home' } = {}) {
    await page.addInitScript(() => {
        window.failKeys = {};
        const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
            const name = window.failKeys[k];
            if (name && this === localStorage && String(v).length > (localStorage.getItem(k) || '').length) throw new DOMException('The quota has been exceeded.', name);
            return real.call(this, k, v);
        };
    });
    let state = null;
    if (hub) {
        state = createHubStateForTest();
        seedHubDataForTest(state);
        const put = (p, d) => { state.seq = (state.seq || 0) + 1; state.files.set(`private/${p}.json`, { content: JSON.stringify(d), etag: `"s${state.seq}"` }); };
        put('library', { exportDate: '2026-02-01T00:00:00.000Z', books: [...OLD, EXCLUDED] });
        put('exclusions', { excludedASINs: [EXCLUDED.asin] });
        put('notes', { notes: NOTES });
        put('bookshelves', { bookshelves: [{ internalId: 'sel0all', slug: 'all', name: 'すべての本', iconName: 'library', isSpecial: true }, { internalId: 'sel0mine', slug: 'mine', name: '自分の本棚', iconName: 'book', isSpecial: false }] });
        put('bookshelves/all', { books: ORDER });
        put('bookshelves/mine', { books: MINE });
        await seedHubLoginForTest(page, state, { method: 'hub', library: false });
        await mockHubForTest(page, state);
    } else {
        await page.addInitScript((d) => {
            if (localStorage.getItem('sel1211')) return;
            localStorage.setItem('sel1211', '1');
            for (const [k, v] of Object.entries(d)) localStorage.setItem(k, JSON.stringify(v));
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        }, device());
    }
    await page.goto(`index.html${hash}`);
    await opened(page, hub);
    // 見本に無い欄 (設定の初めの値など) は、最初の保存で1度だけ足される。取り込みの前に済ませておく＝比べる時に混ざらない
    await page.evaluate(() => window.bookshelf.saveUserData());
    if (hub) { await expect.poll(() => stored(state)['bookshelves/all'].internalId, { timeout: 20_000 }).toBe('sel0all'); await quiet(page, state); }
    return state;
}
/** 保存先への送信が終わるまで待つ (1.5秒のあいだ、中身が変わらない) */
export async function quiet(page, state) {
    let last = '', same = 0;
    await expect.poll(async () => { const now = JSON.stringify(stored(state)); same = now === last ? same + 1 : 0; last = now; return same >= 5; }, { timeout: 20_000, intervals: [300] }).toBe(true);
}
async function opened(page, hub) {
    await waitForAppLoaded(page, { minBooks: 1 });
    if (hub) await waitForHubStartupForTest(page);
}
export async function reopen(page, { hub = false } = {}) { await page.reload(); await opened(page, hub); await page.waitForTimeout(600); }

// ---- 画面の操作
const phone = (page) => page.viewportSize().width <= 900;
export const settle = (page) => page.waitForTimeout(450); // 段の戻りと着地の後の動きが終わるまで
async function column(page) {
    if (phone(page) && !(await page.evaluate(() => document.body.classList.contains('drawer-open')))) await page.locator('[data-mobile-nav="shelves"]').click();
}
/** 左の列の「＋」→［本を取り込む］ (スマホの「＋」には無いので、設定の「蔵書」から)。act='manual' で［本を手動で追加］ */
export async function openImport(page, act = 'import') {
    if (act === 'import' && phone(page)) {
        await openLibrarySettings(page);
        await page.locator('#import-kindle').click();
        await expect(page.locator('#import-modal')).toBeVisible();
        return settle(page);
    }
    await column(page);
    await page.locator('#sidebar-add-bookshelf').click();
    await page.locator(`#sidebar-add-menu [data-act="${act}"]`).click();
    if (act === 'import') await expect(page.locator('#import-modal')).toBeVisible();
    await settle(page);
}
export async function goHome(page) {
    await (phone(page) ? page.locator('[data-mobile-nav="home"]') : page.locator('.sidebar-brand')).click();
    await expect(page.locator('#import-modal')).toBeHidden();
    await settle(page);
}
/** 設定の「蔵書」を開く (取り込みのページの上にも開ける。設定から来たページの上では、ページが閉じて「蔵書」に戻る) */
export async function openLibrarySettings(page) {
    // 引き出しの「＋」から開いた小窓を閉じた後は、引き出しが残っている。外を押して閉じる
    if (phone(page) && await page.evaluate(() => document.body.classList.contains('drawer-open'))) { await page.mouse.click(page.viewportSize().width - 8, 300); await settle(page); }
    await (phone(page) ? page.locator('[data-mobile-nav="settings"]') : page.locator('#sidebar-settings')).click();
    await expect(page.locator('#settings-modal')).toBeVisible();
    await settle(page);
    if (!(await page.locator('#import-modal').isVisible()) && await page.locator('#import-kindle').isVisible()) return;
    await page.locator('#settings-master .settings-cat[data-cat="library-section"]').click();
    await expect(page.locator('#import-kindle')).toBeVisible();
}
/** 取り込みのページから開いた設定を閉じて、そのページへ戻る (スマホは設定から来ているので、もう1度開く) */
export async function backToImport(page) {
    await closeSettings(page);
    if (!(await page.locator('#import-modal').isVisible())) await openImport(page);
}
/** 設定を「戻る」で閉じる (節の段が在る時は2回)。下に在ったページへ戻る */
export async function closeSettings(page) {
    const open = page.locator('#settings-modal');
    for (let i = 0; i < 3 && await open.isVisible(); i++) { await page.goBack(); await settle(page); }
    await expect(open).toBeHidden();
}
/** 開いている「本を手動で追加」の小窓で1冊足して閉じる */
export async function addByHand(page, asin, title) {
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
    await expect(page.locator('.toast-success').getByText(`「${title}」を追加しました。`, { exact: true })).toBeVisible();
    await page.locator('#add-book-modal-close').click();
    await expect(page.locator('#add-book-modal')).toBeHidden();
    await settle(page);
}
/** 取り込みデータを渡す (貼り付け・ファイル)。data が文字ならそのまま渡す */
export async function hand(page, data, via = 'paste') {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    const fold = page.locator('#import-method-data');
    await expect(fold).toBeVisible();
    if (!(await fold.evaluate((d) => d.open))) await fold.locator(':scope > summary').click();
    if (via === 'paste') {
        await page.locator('#kindle-paste-input').fill(text);
        await page.locator('#import-from-paste').click();
    } else {
        await page.locator('#kindle-file-input').setInputFiles({ name: 'kindle.json', mimeType: 'application/json', buffer: Buffer.from(text) });
        await page.locator('#import-from-file').click();
    }
}
export const items = (page) => page.locator('#book-list .book-selection-item');
export const item = (page, title) => items(page).filter({ hasText: title });
export const box = (page, title) => item(page, title).getByRole('checkbox');
export const blue = (page) => page.locator('#import-selected-books');
export const side = (page) => page.locator('#book-selection .import-actions');
export const picker = (page) => page.locator('#book-selection');
export const done = (page) => page.locator('#import-results');
export const toastOf = (page, text) => page.locator('.toast').filter({ hasText: text });
export const redToast = (page, text) => page.locator('.toast-error').filter({ hasText: text });
/** 選ぶ所まで進み、新しい本の全部に印を付けた形にする (届いた時に付いていれば何も押さない) */
export async function toPicked(page, data, via) {
    await openImport(page);
    await hand(page, data, via);
    await expect(picker(page)).toBeVisible();
    if (await page.locator('#book-list input[type="checkbox"]:not(:disabled):not(:checked)').count()) await page.getByRole('button', { name: 'すべて選択', exact: true }).click();
}
/** 印の付き方 (題 → 印)。並んでいる行だけ */
export const marks = (page) => items(page).evaluateAll((els) => Object.fromEntries(els.map((e) => [e.querySelector('.book-selection-title').textContent.trim().split(/\s/)[0], e.querySelector('input[type="checkbox"]').checked])));

// ---- 蔵書を丸ごと写す・比べる
/** メモリ・端末の控え・模擬のハブ (private/ の全部のファイル) の写し */
export async function snapshot(page, state) {
    const s = await page.evaluate(([l, u, p]) => JSON.parse(JSON.stringify({
        画面の中: { 蔵書: window.bookshelf.bookManager.library, 利用者: window.bookshelf.userData },
        端末: { 蔵書: JSON.parse(localStorage.getItem(l)), 利用者: JSON.parse(localStorage.getItem(u)), 未反映: localStorage.getItem(p) },
    })), [LIB, USER, PENDING]);
    if (state) s.保存先 = stored(state);
    return s;
}
export const stored = (state) => Object.fromEntries([...state.files].filter(([p]) => p.startsWith('private/') && p.endsWith('.json')).map(([p, f]) => [p.slice(8, -5), JSON.parse(f.content)]));
export const storedAsins = (state) => stored(state).library.books.map((b) => b.asin);

/** 2つの写しで違う所の名前と値を全部出す */
export function changes(a, b, path = '') {
    if (a === b) return [];
    const obj = (v) => v && typeof v === 'object';
    if (!obj(a) || !obj(b) || Array.isArray(a) !== Array.isArray(b)) return [`${path}: ${short(a)} → ${short(b)}`];
    if (Array.isArray(a) && [...a, ...b].every((v) => !obj(v))) return JSON.stringify(a) === JSON.stringify(b) ? [] : [`${path}: ${short(a)} → ${short(b)}`];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => changes(a[k], b[k], path ? `${path}.${k}` : k));
}
const short = (v) => (v === undefined ? '無し' : JSON.stringify(v).slice(0, 160));

// 取り込みで変わってよい、時刻と数の欄。ほかは全部、下の wanted で作った「こうなるはず」と同じでなければ赤
const MAY = [/\.metadata\.(totalBooks|manuallyAdded|importedFromKindle|lastImportDate)$/, /\.addedDate$/, /exportDate$/, /_updatedAt\.bookOrder:all$/, /^端末\.未反映/, /^保存先\.(sync-stamp|settings\._updatedAt|main)/];

/**
 * 前の写しに、足した本 (add＝取り込む順の行) と替わった値 (change＝{番号: {鍵: 値}}・値が無い物は鍵ごと消える) だけを当てた「こうなるはず」を作る。
 * 本は蔵書の終わりに付き、並び (bookOrder.all) では取り込んだ順の逆で頭に付く (今の決まりのまま)
 */
export function wanted(before, { add = [], change = {} } = {}) {
    const w = JSON.parse(JSON.stringify(before));
    const books = (list) => { for (const b of list) for (const [k, v] of Object.entries(change[b.asin] || {})) { if (v) b[k] = v; else delete b[k]; } };
    const added = () => add.map((b) => ({ ...JSON.parse(JSON.stringify(b)), source: 'kindle_import', addedDate: 0 }));
    const order = (a) => [...add.map((b) => b.asin).reverse(), ...a];
    for (const lib of [w.画面の中.蔵書, w.端末.蔵書]) { books(lib.books); lib.books.push(...added()); }
    for (const u of [w.画面の中.利用者, w.端末.利用者]) {
        u.bookOrder.all = order(u.bookOrder.all);
        u.bookshelves.find((s) => s.isSpecial).books = u.bookOrder.all;
    }
    if (w.保存先) {
        // 保存先の library.json と、その写し (_storage.libraryBooks) は「見える本 → 除外した本」の順
        const out = new Set(w.保存先.exclusions.excludedASINs);
        const all = (list) => { books(list); return [...list.filter((b) => !out.has(b.asin)), ...added(), ...list.filter((b) => out.has(b.asin))]; };
        w.保存先.library.books = all(w.保存先.library.books);
        const st = w.画面の中.利用者._storage;
        if (st.libraryBooks) st.libraryBooks = all(st.libraryBooks);
        w.保存先['bookshelves/all'].books = order(w.保存先['bookshelves/all'].books);
    }
    return w;
}
/** 「こうなるはず」と違う所の名前 (許す欄を除く) */
export const unexpected = (want, after) => changes(want, after).filter((line) => !MAY.some((re) => re.test(line.slice(0, line.indexOf(': ')))));

/** 標準プラグインの暗い配色の CSS をそのまま当てる */
export async function goDark(page) {
    const src = readFileSync(new URL('../../../plugins-sample/dark-theme/index.js', import.meta.url), 'utf8');
    await page.addStyleTag({ content: src.match(/CSS\s*=\s*`([\s\S]*?)`/)[1].replace(/\$\{BODY_CLASS\}/g, 'plugin-dark') });
    await page.evaluate(() => document.body.classList.add('plugin-dark'));
    await page.waitForTimeout(400);
}
/** 字の色・地の色・明暗の比。pseudo に '::placeholder' を渡すと、薄い案内の字を見る */
export const contrast = (loc, pseudo = null) => loc.evaluate((e, ps) => {
    const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
    const L = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    let bg = [255, 255, 255];
    for (let n = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] > 0.5) { bg = c; break; } }
    const s = getComputedStyle(e, ps), o = ps ? Number(s.opacity || 1) : 1;
    const fg = rgb(s.color).slice(0, 3).map((v, i) => v * o + bg[i] * (1 - o));
    const a = L(fg), b = L(bg);
    return { 字: fg.map(Math.round).join(','), 地: bg.slice(0, 3).join(','), 比: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100 };
}, pseudo);
