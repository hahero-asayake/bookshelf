// ホームの並び (main.json の home) を、保存先3つ (模擬の Asayake アカウント・模擬の GitHub・端末のフォルダ) で同じ形で確かめるための前提。
// 並びは「人」で3通り: home を渡さない = まだ変えていない人 (欄が無い)・{ widgets: [...] } = 変えた人・{ widgets: [] } = 全部外した人。
// 読み口 home() は、保存したファイルの home をそのまま返す (欄が無ければ undefined)。画面の操作は下の関数だけで行う (アプリの内部は呼ばない)。
// 端末のフォルダは、ブラウザの中のフォルダ (OPFS) を使う = WebKit には無いので chromium だけ。
import { expectManualAddToast } from './manual-add.js';
import { expect } from './test-base.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './gate-github.js';
import { stubFolderPickerForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './gate-local.js';
import { installFakeLocalFolder } from './storage-fakes.js';
import { expectAllPicked } from './import.js';

export const STORES = ['hub', 'github', 'local'];
export const STORE_LABEL = { hub: 'Asayake アカウント', github: 'GitHub', local: '端末のフォルダ' };
const DIR = 'home-stores';
const MAIN = 'private/main.json';
const mainFile = (home) => ({ enabledPlugins: [], appliedPlugins: [], bookshelves: ['fixall001'], defaultSort: 'addedDate-desc', ...(home ? { home } : {}) });
const parse = (t) => (t ? JSON.parse(t) : null);

/** 保存先 kind に、蔵書と並びを置く。books を渡さなければ蔵書の見本 (「フィクスチャの本 1」ほか)。files は任意のファイル */
export function createHomeStore(kind, { home, books, files = {} } = {}) {
    const put = { [MAIN]: mainFile(home), ...files };
    if (books) {
        put['private/library.json'] = { books, exportDate: '2026-12-31T00:00:00.000Z' };
        put['private/bookshelves/all.json'] = { books: books.map((b) => b.asin) };
    }
    const texts = Object.fromEntries(Object.entries(put).map(([p, d]) => [p, JSON.stringify(d)]));
    if (kind === 'hub') {
        const state = createHubStateForTest();
        seedHubDataForTest(state);
        for (const [p, t] of Object.entries(texts)) { state.seq += 1; state.files.set(p, { content: t, etag: `"v${state.seq}"` }); }
        return { kind, state, read: async (p) => parse(state.files.get(p)?.content), login: (page) => seedHubLoginForTest(page, state, { method: 'hub', library: false }), mock: (page) => mockHubForTest(page, state) };
    }
    if (kind === 'github') {
        const state = createMockGitHubForTest();
        seedGitHubDataForTest(state);
        putGitHubFilesForTest(state, texts);
        return { kind, state, read: async (p) => parse(readGitHubFileForTest(state, p)), login: (page) => seedGitHubLoginForTest(page, state), mock: (page) => mockGitHubForTest(page, state) };
    }
    return { kind, texts, read: async (p, page) => (await installFakeLocalFolder(page, { dirName: DIR })).readJSON(p) };
}

/** 保存先をつないだ端末でアプリを開き、起動の終わり (標準機能まで読み終えた所) まで待つ。同じ store を2つ目の端末でも開ける (フォルダを除く) */
export async function openHome(page, store) {
    if (store.kind === 'local') {
        await stubFolderPickerForTest(page, DIR);
        await page.addInitScript(() => { if (!localStorage.getItem('bookshelf_sync')) localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true })); });
        await page.goto('index.html');
        await waitForHubStartupForTest(page);
        await seedLocalFolderForTest(page, DIR);
        const folder = await installFakeLocalFolder(page, { dirName: DIR });
        for (const [p, t] of Object.entries(store.texts)) await folder.writeText(p, t);
        store.folder = folder;
        store.read = (p) => folder.readJSON(p);
        await connectLocalFolderForTest(page);
        await page.reload();
    } else {
        await store.login(page);
        await store.mock(page);
        await page.goto('index.html');
    }
    await startupDone(page);
}
/** 起動の終わり = 保存先を読み終え、標準機能 (年間読書目標・ピン留めメモを足す物) まで読み終えた所 */
export async function startupDone(page) {
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
    await expect(page.locator('#dashboard')).toBeVisible();
}
export async function reopen(page) { await page.reload(); await startupDone(page); }

/** 保存したファイルの home (欄が無ければ undefined) */
export const savedHome = async (store) => (await store.read(MAIN))?.home;
export const savedBooks = async (store) => (await store.read('private/library.json'))?.books || [];

// ===== 画面 =====
export const cards = (page) => page.locator('#dashboard-grid .dashboard-widget');
export const shownIds = (page) => cards(page).evaluateAll((els) => els.map((e) => e.dataset.widgetId.split('#')[0]));
/** 1枚ずつの id と、格子の中で使う列の数 (パソコンは12列・スマホは2列のうち) */
export const shownSpans = (page) => page.evaluate(() => {
    const g = document.getElementById('dashboard-grid');
    const s = getComputedStyle(g);
    const tracks = s.gridTemplateColumns.split(' ').map(parseFloat);
    const gap = parseFloat(s.columnGap) || 0;
    return [...g.querySelectorAll('.dashboard-widget')].map((e) => [e.dataset.widgetId.split('#')[0], Math.round((e.getBoundingClientRect().width + gap) / (tracks[0] + gap))]);
});
export async function removeWidget(page, id) {
    await cards(page).and(page.locator(`[data-widget-id^="${id}#"]`)).first().locator('.widget-menu-btn').click();
    await page.locator('#widget-op-menu .widget-remove-btn').click();
}
export async function resetHome(page) {
    await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-reset').click();
    await page.locator('.cfm-ok').click();
}
export const pressUndo = (page) => page.locator('.toast-action', { hasText: '元に戻す' }).last().click();

/** 全部外した時の空の形 (設計書24 R-2): 1文と［ウィジェットを追加］1つ */
export const emptyText = (page) => page.locator('#dashboard').getByText('ウィジェットはありません。', { exact: true });
export const emptyAdd = (page) => page.locator('#dashboard').getByRole('button', { name: 'ウィジェットを追加', exact: true });

// 左の列 (狭い幅は引き出し) の「＋」のメニューから選ぶ
async function plus(page, act) {
    if (page.viewportSize().width <= 900 && !(await page.evaluate(() => document.body.classList.contains('drawer-open')))) await page.click('[data-mobile-nav="shelves"]');
    await page.locator('#sidebar-add-bookshelf').click();
    await page.locator(`#sidebar-add-menu [data-act="${act}"]`).click();
}
/** 取り込みの画面に貼り付けて、届いた時の印 (新しい本の全部) のまま取り込む。スマホの端末では「＋」に［本を取り込む］が無いので、設定の「蔵書」から入る (#1180) */
export async function importBooks(page, books) {
    const sp = await page.evaluate(() => /iPhone|iPad|Android/.test(navigator.userAgent));
    const wide = page.viewportSize().width > 900; // スマホの端末でも、幅が広い時は下のメニューが無い
    if (sp) {
        await page.locator(wide ? '#sidebar-settings' : '[data-mobile-nav="settings"]').click();
        await page.locator('#settings-master .settings-cat[data-cat="library-section"]').click();
        await page.locator('#import-kindle').click();
    } else await plus(page, 'import');
    await expect(page.locator('#import-modal')).toHaveClass(/show/);
    if (!(await page.evaluate(() => document.getElementById('import-method-data').open))) await page.locator('#import-method-data > summary').click();
    await page.locator('#kindle-paste-input').fill(JSON.stringify(books));
    await page.locator('#import-from-paste').click();
    await expectAllPicked(page);
    await page.locator('#import-selected-books').click();
    await expect(page.locator('#book-selection')).toBeHidden({ timeout: 30_000 });
    if (sp) { await page.locator(wide ? '.sidebar-brand' : '[data-mobile-nav="home"]').click(); await expect(page.locator('#settings-modal')).toBeHidden(); }
    await closeToHome(page, '#import-modal');
}
/** 「本を手動で追加」で1冊足す。readDate ('2020-05-01') を渡すと「読了日」に入れる = その本の購入日もその日になる */
export async function addByHand(page, asin, title, { readDate } = {}) {
    await plus(page, 'manual');
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    if (readDate) {
        await page.locator('#add-book-modal input[name="manual-read-kind"][value="date"]').check({ force: true });
        await page.locator('#manual-acquired-date').fill(readDate);
    }
    await page.locator('#add-manually').click();
    await expectManualAddToast(page, title);
    await page.locator('#add-book-modal-close').click();
    await expect(page.locator('#add-book-modal')).toBeHidden();
    await closeToHome(page, '#add-book-modal');
}
async function closeToHome(page, sel) {
    for (let i = 0; i < 4 && await page.locator(sel).isVisible(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }
    await expect(page.locator(sel)).toBeHidden();
    if (page.viewportSize().width <= 900) {
        // 引き出しが開いたまま残る。外 (暗い幕) を押して閉じる
        if (await page.evaluate(() => document.body.classList.contains('drawer-open'))) await page.mouse.click(page.viewportSize().width - 8, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
        await expect(page.locator('#app-sidebar')).not.toBeInViewport({ ratio: 0.01 });
    }
    await expect(page.locator('#dashboard')).toBeVisible();
}
/** 「最近追加した本」に左から並ぶ題 */
export const recentTitles = (page) => page.locator('#dashboard-grid .widget-book-row .widget-book-cell-title').allTextContents();
export const monthCount = (page) => page.locator('#dashboard-grid [data-widget-id^="counter-this-month#"] .widget-body').innerText();
