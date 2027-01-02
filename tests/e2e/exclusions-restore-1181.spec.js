// イシュー#1181: 除外した本の小窓の字と、1冊を足す → 除外する → 元に戻す の通し。検索の窓の行の名前と、空の状態のボタンの形も見る。
// 直す前は、空の時の字が画面に無い場所 (本の詳細メニュー) を指し、検索の窓だけが「除外一覧」と呼んでいた。
// 操作は全部画面から行う。角と字の大きさは、同じ実行で出したホームの手順の箱のボタンと比べる。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';
import { openDrawer, openCommandPalette } from './helpers/nav.js';
import { bootWithPluginStore, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const BOOK = { asin: 'B0EXC11811', title: '足して外して戻す本' };
const TOTAL = PLUGIN_STORE_BOOKS.length;
const ABOUT = 'Kindle の本を取り込んでも、ここに在る本は本棚に入りません。';
const NONE = '除外した本はありません。本の詳細の鉛筆を押し、「除外」を選ぶと、ここに入ります。';
const SHELF_FILES = {
    'private/bookshelves.json': JSON.stringify({ bookshelves: [
        { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
        { internalId: 'ex1181a', slug: 'novel', name: '小説', parent: 'psall001' },
    ] }),
    'private/bookshelves/novel.json': JSON.stringify({ books: [] }),
};

// 取り込みのボタンを出すかは端末の名乗りで決まる (イシュー#1154)。webkit の project は iPhone を名乗るので、どちらの幅でも自分で名乗る
const PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const PC = { name: 'パソコン1280', use: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, userAgent: PC_UA } };
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const PHONE = { name: 'スマホ390', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE_UA } };

const toastOf = (page, text) => page.locator('.toast').getByText(text, { exact: true });
const allCount = (page) => page.locator('#sidebar-bookshelf-tree [data-bookshelf-id="all"] .bsr-count');
const card = (page) => page.locator(`#bookshelf > .book-item[data-asin="${BOOK.asin}"]`);
const detail = (page) => page.locator('.bd').filter({ visible: true });
const exclusions = (page) => page.locator('#exclusions-modal');
const row = (page) => exclusions(page).locator('.exclusion-item').filter({ hasText: BOOK.title });
const emptyButtons = (page) => page.locator('#bookshelf .bookshelf-empty .btn');
const narrow = (page) => page.viewportSize().width <= 900;

async function openShelf(page, id) {
    if (narrow(page)) await openDrawer(page);
    await page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${id}"] .bsr-label`).click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    if (narrow(page)) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
}

async function openExclusions(page) {
    await openSettingsByClick(page, 'library-section');
    await page.locator('#show-exclusions').click();
    await expect(exclusions(page)).toHaveClass(/show/);
}

async function leaveSettings(page) {
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
}

/** ボタンの形。色は種類ごとに違うので入れない */
const formsOf = (buttons) => buttons.evaluateAll((els) => els.map((el) => {
    const s = getComputedStyle(el);
    return { 高さ: el.getBoundingClientRect().height, 角: s.borderRadius, 字: s.fontSize, 太さ: s.fontWeight, 左右: [s.paddingLeft, s.paddingRight].join() };
}));

for (const { name, use } of [PC, PHONE]) {
    test.describe(name, () => {
        test.use(use);

        test('1181-E1 1冊を手で足し、除外して、設定から元に戻す。知らせが出て、読み直しても本棚に在る', async ({ page }) => {
            const { store } = await bootWithPluginStore(page);
            const read = (path) => JSON.parse(store.get(path) || '{}');
            const saved = () => ({
                除外: (read('private/exclusions.json').excludedASINs || []).includes(BOOK.asin),
                本棚: (read('private/bookshelves/all.json').books || []).includes(BOOK.asin),
            });
            await expect(allCount(page)).toHaveText(String(TOTAL));

            await openSettingsByClick(page, 'library-section');
            await page.getByRole('button', { name: /^本を手動で追加/ }).filter({ visible: true }).click();
            await expect(page.locator('#add-book-modal').getByRole('heading', { name: '本を手動で追加' })).toBeVisible();
            await page.locator('#manual-asin').fill(BOOK.asin);
            await page.locator('#manual-title').fill(BOOK.title);
            await page.locator('#add-manually').click();
            await expect(toastOf(page, `「${BOOK.title}」を追加しました。`)).toBeVisible();
            await page.locator('#add-book-modal-close').click();
            await leaveSettings(page);

            await openShelf(page, 'all');
            await card(page).click();
            await page.locator('#app-detail .edit-mode-btn').click();
            await detail(page).locator('.exclude-btn').click();
            await page.locator('.cfm-overlay').getByRole('button', { name: '除外する', exact: true }).click();
            await expect(toastOf(page, `「${BOOK.title}」を除外しました。`)).toBeVisible();
            await expect(allCount(page)).toHaveText(String(TOTAL));
            await expect.poll(saved, { timeout: 15_000 }).toEqual({ 除外: true, 本棚: false });

            await openExclusions(page);
            await row(page).getByRole('button', { name: '元に戻す' }).click();
            await expect(toastOf(page, `「${BOOK.title}」を元に戻しました。`)).toBeVisible();
            await expect(toastOf(page, `「${BOOK.title}」を元に戻しました。`), '知らせは1つ').toHaveCount(1);
            await expect(exclusions(page), '小窓は開いたまま').toHaveClass(/show/);
            await expect(exclusions(page).getByText(NONE, { exact: true })).toBeVisible();
            await expect.poll(saved, { timeout: 15_000 }).toEqual({ 除外: false, 本棚: true });

            await page.waitForTimeout(2000); // 保存が止んでから読み直す
            await page.goto('index.html');
            await waitForHubStartupForTest(page);
            await expect(allCount(page)).toHaveText(String(TOTAL + 1));
            await openShelf(page, 'all');
            await expect(card(page)).toBeVisible();
            await openExclusions(page);
            await expect(exclusions(page).getByText(NONE, { exact: true })).toBeVisible();
            await expect(row(page)).toHaveCount(0);
        });

        test('1181-E2 除外した本の説明と空の時の字が、今在る場所の名前で出る', async ({ page }) => {
            await bootWithPluginStore(page);
            await openSettingsByClick(page, 'library-section');
            await expect(page.locator('#show-exclusions')).toContainText('除外した本を確かめて、元に戻せます。');
            await page.locator('#show-exclusions').click();
            await expect(exclusions(page).getByText(ABOUT, { exact: true })).toBeVisible();
            await expect(exclusions(page).getByText(NONE, { exact: true })).toBeVisible();
            expect(await exclusions(page).locator('.modal-body').evaluate((el) => getComputedStyle(el).padding)).toBe('16px');
        });

        test('1181-E3 検索の窓で「除外した本」「除外一覧」のどちらを打っても「除外した本を開く」が出て、開ける', async ({ page }) => {
            await bootWithPluginStore(page);
            for (const word of ['除外した本', '除外一覧']) {
                await openCommandPalette(page);
                await page.locator('#cmdk-input').fill(word);
                const item = page.locator('#cmdk-results .cmdk-item', { hasText: '除外した本を開く' });
                await expect(item, word).toHaveCount(1);
                await expect(page.locator('#cmdk-results')).not.toContainText('除外一覧を開く');
                await item.click();
                await expect(exclusions(page), word).toHaveClass(/show/);
                await page.keyboard.press('Escape');
                await expect(exclusions(page)).not.toHaveClass(/show/);
            }
        });

        test('1181-E4 0冊の本棚のボタンは、ホームの手順の箱のボタンと同じ角・字・高さ', async ({ page }) => {
            await bootWithPluginStore(page, { books: [] });
            const steps = page.locator('.dashboard-welcome .dw-actions').filter({ visible: true }).getByRole('button', { name: /本を(取り込む|手動で追加)/ });
            await expect(steps).toHaveCount(narrow(page) ? 1 : 2);
            const [want] = await formsOf(steps);
            await openShelf(page, 'all');
            await expect(emptyButtons(page)).toHaveText(narrow(page) ? ['本を手動で追加'] : ['本を取り込む', '本を手動で追加']);
            for (const form of await formsOf(emptyButtons(page))) expect(form).toEqual(want);
        });

        test('1181-E5 自分の本棚が空の時と、絞り込みで0件の時のボタンも同じ形', async ({ page }) => {
            await bootWithPluginStore(page, { files: SHELF_FILES });
            await openShelf(page, 'novel');
            await expect(emptyButtons(page)).toHaveText(['すべての本を見る', '本を手動で追加']);
            const own = await formsOf(emptyButtons(page));
            await openShelf(page, 'all');
            await page.locator('#toggle-search').click();
            await page.locator('#search-input').fill('どこにも無い題');
            await expect(emptyButtons(page)).toHaveText(['すべて解除']);
            for (const form of [...own, ...await formsOf(emptyButtons(page))]) expect(form).toMatchObject({ 高さ: 36, 角: '8px', 字: '14px' });
        });
    });
}
