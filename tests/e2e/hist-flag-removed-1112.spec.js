// イシュー#1112: 設定の「PC・タブレットでも戻るを1段ずつにする」(#513 の期限付きの切り替え) を外した。
// 前に切り替えを外していた端末には localStorage の印 '0' が残る。その端末でも、戻るは1段ずつで、アプリの外へ出ない。
// アプリの前に外のページを1枚置き、「外へ出た」を URL で見分ける。PC 1280 とタブレット 1024 (タッチ) で見る。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { createHubStateForTest, resetHubStateForTest, seedHubLoginForTest, seedHubDataForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const OUT = 'https://outside.test/';
const OLD_MARK = 'bookshelf.flag.histAllWidths';
const hub = createHubStateForTest();

// method 'hub': 記事を書くには保存先が要る (無いと「新しい記事」を押せない)
async function start(page, method = 'local') {
    await page.route(`${OUT}**`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>外</title><h1>外のページ</h1>' }));
    resetHubStateForTest(hub, {});
    if (method === 'hub') seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method });
    await mockHubForTest(page, hub);
    await page.addInitScript((k) => { try { localStorage.setItem(k, '0'); } catch (_) { /* 外のページでは書けないことがある */ } }, OLD_MARK);
    await page.goto(OUT);
    await page.goto('index.html');
    await waitForAppLoaded(page);
    if (method === 'hub') await waitForHubStartupForTest(page);
    expect(await page.evaluate((k) => localStorage.getItem(k), OLD_MARK)).toBe('0'); // 印は残ったまま
}

const SIZES = [
    ['PC 1280', { viewport: { width: 1280, height: 800 } }],
    ['タブレット 1024', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true }],
];

for (const [name, use] of SIZES) {
    test.describe(`旧い印が '0' の端末・${name}`, () => {
        test.use(use);
        const inApp = (page, hash) => expect.poll(() => page.url(), { timeout: 8000 }).toMatch(new RegExp(`index\\.html${hash}$`));

        test('設定を開いて戻ると、設定だけが閉じる。もう1回でアプリの外へ出る', async ({ page }) => {
            await start(page);
            await page.locator('#sidebar-settings').click();
            await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            await inApp(page, '#/settings');
            await page.goBack();
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
            await inApp(page, '');
            await page.goBack();
            await expect.poll(() => page.url()).toBe(OUT); // 段が余っていない
        });

        test('記事の一覧→書く画面と進み、戻るで一覧→開く前の画面と1段ずつ戻る', async ({ page }) => {
            await start(page, 'hub');
            await page.locator('#sidebar-publish').click();
            await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
            await inApp(page, '#/publish');
            await page.locator('#art-new').click();
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await page.goBack();
            await expect(page.locator('#art-edit-view')).toBeHidden();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await inApp(page, '#/publish');
            await page.goBack();
            await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
            await inApp(page, '');
        });

        test('本の詳細を開いて戻ると、詳細だけが閉じる', async ({ page }) => {
            await start(page);
            await page.locator('#dashboard .widget-book-cell').first().click();
            await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
            await page.goBack();
            await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
            await inApp(page, '');
        });

        test('手動の追加に字を入れて戻ると、破棄の確認が出る', async ({ page }) => {
            await start(page);
            await page.locator('#sidebar-search').click();
            await page.locator('#command-palette input').fill('本を手動追加');
            await expect(page.locator('#command-palette .cmdk-item').first()).toContainText('手動');
            await page.keyboard.press('Enter');
            await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
            await page.locator('#manual-title').fill('未保存のタイトル');
            await page.goBack();
            await expect(page.locator('.cfm-overlay')).toHaveCount(1);
            await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
        });

        test('設定の「このアプリについて」に、戻るの切り替えが無い', async ({ page }) => {
            await start(page);
            await page.locator('#sidebar-settings').click();
            await page.locator('.settings-cat[data-cat="about-section"]').click();
            await expect(page.locator('#about-section')).toHaveClass(/pane-active/);
            await expect(page.locator('#setting-err-report-off')).toBeAttached(); // 隣の項目は残っている
            await expect(page.locator('#hist-flag-row')).toHaveCount(0);
            await expect(page.locator('#about-section')).not.toContainText('戻るを1段ずつ');
        });
    });
}
