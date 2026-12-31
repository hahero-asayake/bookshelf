// イシュー#1129: 右の列の開閉 (設計書24 K-4「右の列を閉じている時」・ADR-270)。
// 本を押すと開く・閉じると利用者の選びに戻る・読み直すと本を開いていた時だけ開く。覚えるのは、つまみとキーで開閉した時だけ。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const KEY = 'virtualBookshelf_userData';
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).settings.paneState ?? null, KEY);
const body = (page) => page.locator('body');
const closed = (page) => expect(body(page)).toHaveClass(/right-collapsed/);
const opened = (page) => expect(body(page)).not.toHaveClass(/right-collapsed/);
const colWidth = (page) => page.locator('#app-detail').evaluate((e) => Math.round(e.getBoundingClientRect().width));
const card = (page, i) => page.locator('#bookshelf .book-item').nth(i);
const heading = (page) => page.locator('#book-detail-pane .bd-title');
const tab = (page) => page.locator('#detail-toggle-btn');
const closeBook = (page) => page.locator('#book-detail-pc-close').click();
const press = async (page, key) => page.keyboard.press(`${await page.evaluate(() => (window.Shortcuts.isMac() ? 'Meta' : 'Control'))}+${key}`);
const reload = async (page) => { await page.reload(); await waitForHubStartupForTest(page); };

// 保存値を pane (null = 無し) にして、「すべての本」を開いた所から始める
async function start(page, pane, size = { width: 1280, height: 800 }) {
    await page.setViewportSize(size);
    await bootWithPluginStore(page);
    await expect.poll(() => page.evaluate((k) => !!localStorage.getItem(k), KEY)).toBe(true);
    await page.goto('index.html#/bookshelf/all');
    await page.evaluate(([k, p]) => {
        const u = JSON.parse(localStorage.getItem(k));
        u.settings = u.settings || {};
        if (p) u.settings.paneState = p; else delete u.settings.paneState;
        localStorage.setItem(k, JSON.stringify(u));
    }, [KEY, pane]);
    await reload(page);
    await expect(body(page)).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
    expect(await saved(page)).toEqual(pane);
}

for (const [label, pane] of [['畳む', { left: false, right: true }], ['開く', { left: false, right: false }], ['無し', null]]) {
    const rest = pane?.right ? closed : opened; // 本を開いていない時の姿
    test(`保存値が「${label}」：本を押す・閉じる・読み直す`, async ({ page }) => {
        await start(page, pane);
        await rest(page);
        await card(page, 0).click();
        await expect(heading(page)).toBeVisible();
        await opened(page);
        await expect.poll(() => colWidth(page)).toBeGreaterThan(300);
        expect(await saved(page)).toEqual(pane);

        await reload(page); // 本を開いたまま読み直す
        await expect(heading(page)).toBeVisible();
        await opened(page);
        expect(await saved(page)).toEqual(pane);

        await closeBook(page);
        await expect(heading(page)).toHaveCount(0);
        await rest(page);
        if (pane?.right) await expect.poll(() => colWidth(page)).toBe(0);
        else await expect.poll(() => colWidth(page)).toBeGreaterThan(300);
        expect(await saved(page)).toEqual(pane);

        await reload(page); // 閉じてから読み直す
        await expect(body(page)).toHaveClass(/app-view-bookshelf/);
        await rest(page);
        expect(await saved(page)).toEqual(pane);
    });
}

test('保存値が「畳む」：Esc・戻る・ホームへ移るのどれで本を閉じても、列も閉じる', async ({ page }) => {
    await start(page, { left: false, right: true });
    const ways = {
        Esc: () => page.keyboard.press('Escape'),
        戻る: () => page.goBack(),
        ホーム: () => page.locator('.sidebar-brand').click(),
    };
    for (const [name, go] of Object.entries(ways)) {
        await card(page, 1).click();
        await expect(heading(page), name).toBeVisible();
        await opened(page);
        await go();
        await expect(body(page), name).not.toHaveClass(/book-detail-pinned/);
        await closed(page);
        if (name === 'ホーム') await expect(body(page)).toHaveClass(/app-view-main/);
    }
    expect(await saved(page)).toEqual({ left: false, right: true });
});

test('つまみとキーで開いた時だけ「開く」と覚える。左の列の保存値は変わらない', async ({ page }) => {
    await start(page, { left: true, right: true });
    const L = /left-collapsed/;
    await expect(body(page)).toHaveClass(L);
    for (const [name, go] of [['つまみ', () => tab(page).click()], ['キー', () => press(page, ']')]]) {
        await go();
        await opened(page);
        await expect.poll(() => saved(page), name).toEqual({ left: true, right: false });
        await card(page, 0).click(); // 選びが「開く」になったので、本を閉じても列は残る
        await expect(heading(page)).toBeVisible();
        await closeBook(page);
        await expect(heading(page)).toHaveCount(0);
        await opened(page);
        await go();
        await closed(page);
        await expect.poll(() => saved(page), name).toEqual({ left: true, right: true });
    }
    // 右の列を本で開いている間に左の列だけを開閉しても、右の選びは「畳む」のまま
    await card(page, 0).click();
    await opened(page);
    await press(page, '[');
    await expect(body(page)).not.toHaveClass(L);
    await expect.poll(() => saved(page)).toEqual({ left: false, right: true });
    await closeBook(page);
    await closed(page);
    // 左右をまとめて開閉するキーは、両方を覚える
    await press(page, '\\');
    await expect.poll(() => saved(page)).toEqual({ left: false, right: false });
    await press(page, '\\');
    await expect.poll(() => saved(page)).toEqual({ left: true, right: true });
});

test('詳細を開いたまま畳んで、同じ本を押すと開く。設定から戻っただけでは開かない', async ({ page }) => {
    await start(page, { left: false, right: false });
    await card(page, 2).click();
    await expect(heading(page)).toBeVisible();
    await tab(page).click();
    await closed(page);
    await expect.poll(() => saved(page)).toEqual({ left: false, right: true });
    await page.locator('#sidebar-settings').click();
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.goBack();
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await closed(page);
    await card(page, 2).click();
    await opened(page);
    await expect(heading(page)).toBeVisible();
    expect(await saved(page)).toEqual({ left: false, right: true });
});

test('スマホの幅で本を開いて閉じても、パソコンの列の選びは変わらない', async ({ page }) => {
    await start(page, { left: false, right: true }, { width: 390, height: 844 });
    await card(page, 0).click();
    await expect(heading(page)).toBeVisible();
    await page.locator('#mobile-detail-back').click();
    await expect(body(page)).not.toHaveClass(/book-detail-pinned/);
    await closed(page);
    expect(await saved(page)).toEqual({ left: false, right: true });
});
