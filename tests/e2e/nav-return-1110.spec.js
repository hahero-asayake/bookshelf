// イシュー#1110 (ADR-268 決定5・設計書24 の I): 戻り先と URL のずれ5件。どれもアプリの前に外のページを1枚置いて、
// 「アプリの外へ出ない」と「ブラウザの戻るは今どおり外へ出る (17表 D08)」の両方を URL で見分ける。支払いは模擬 (本物では未確認)。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { createHubStateForTest, resetHubStateForTest, plusStateForTest, seedHubLoginForTest, mockHubForTest, mockBillingPagesForTest, seedHubDataForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const OUT = 'https://outside.test/';
const BOOK = '#book/B000000001';
const hub = createHubStateForTest();

async function start(page, hash = '', st = {}, method = 'local') {
    await page.route(`${OUT}**`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>外</title><h1>外のページ</h1>' }));
    resetHubStateForTest(hub, st);
    if (method === 'hub') seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method });
    await mockHubForTest(page, hub);
    await mockBillingPagesForTest(page, hub);
    await page.goto(OUT);
    await page.goto(`index.html${hash}`);
    await waitForAppLoaded(page);
    if (method === 'hub') await waitForHubStartupForTest(page);
}

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        const closeBook = (page) => page.locator(phone ? '#mobile-detail-back' : '#book-detail-pc-close').click();
        const openSettings = (page) => page.locator(phone ? '[data-mobile-nav="settings"]' : '#sidebar-settings').click();
        const urlIs = (page, re) => expect.poll(() => page.url(), { timeout: 8000 }).toMatch(re);
        async function openAccount(page) {
            await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            if (phone) await page.locator('#settings-master .settings-cat[data-cat="account-section"]').click();
            await expect(page.locator('#account-section')).toHaveClass(/pane-active/);
        }
        async function expectAccount(page) {
            await urlIs(page, /index\.html#\/settings$/);
            await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            await expect(page.locator('#account-section')).toHaveClass(/pane-active/);
        }

        for (const [name, hash, shelf] of [['直に開いた本', BOOK, 'all'], ['本棚の名前つきの URL で直に開いた本', `${BOOK}?from=fixshelf01`, 'fixshelf'], ['もう無い本棚の名前つきの URL で直に開いた本', `${BOOK}?from=gone999`, 'all']]) {
            test(`足3 ${name}を閉じると本棚が見え、ブラウザの戻るはアプリの外へ出る`, async ({ page }) => {
                await start(page, hash);
                await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
                await closeBook(page);
                await urlIs(page, new RegExp(`#/bookshelf/${shelf}$`));
                await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
                await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
                await page.goBack();
                await urlIs(page, /^https:\/\/outside\.test\//);
            });
        }
        test('足3 直に開いた本を編集にしてから・読み直してからでも、1回で閉じて本棚が見える', async ({ page }) => {
            await start(page, BOOK);
            await page.reload();
            await waitForAppLoaded(page);
            await page.locator('#book-detail-pane .bd-edit-toggle').first().click();
            await expect(page.locator('#book-detail-pane .bd-edit-toggle.is-active')).toBeVisible();
            await closeBook(page);
            await urlIs(page, /#\/bookshelf\/all$/);
            await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
        });

        if (!phone) test('足3 直に開いた本を Esc で閉じると、本棚が見える', async ({ page }) => {
            await start(page, BOOK);
            await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
            await page.keyboard.press('Escape');
            await urlIs(page, /#\/bookshelf\/all$/);
            await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
        });

        test('外100 直に開いた設定でログアウトしても、設定のアカウントに残って知らせが出る', async ({ page }) => {
            await start(page, '#/settings');
            await openAccount(page);
            await page.locator('#account-logout-btn').click();
            await page.locator('.cfm-overlay').getByRole('button', { name: 'ログアウトする' }).click();
            await expect(page.locator('.toast', { hasText: 'ログアウトしました。' })).toBeVisible({ timeout: 10000 });
            await expectAccount(page);
            await expect(page.locator('#account-logout-btn')).toBeHidden();
        });
        test('外100 保存先がハブの時、同期の欄の「ログイン中のアカウント」からアカウントへ移ってログアウトしても、設定のアカウントに残って知らせが出る', async ({ page }) => {
            await start(page, '#/settings', {}, 'hub');
            await page.locator('#settings-master .settings-cat[data-cat="sync-section"]').click();
            // ログアウトはアカウントの節の1か所 (イシュー#1113)。同期の行を押すと、そこへ移る
            await page.locator('#hub-account-row').click();
            await expect(page.locator('#account-section')).toHaveClass(/pane-active/);
            await page.locator('#account-logout-btn').click();
            await page.locator('.cfm-overlay').getByRole('button', { name: 'ログアウトする' }).click();
            await expect(page.locator('.toast', { hasText: 'ログアウトしました。' })).toBeVisible({ timeout: 10000 });
            await expectAccount(page);
            await expect(page.locator('#account-logout-btn')).toBeHidden();
        });
        test('外100 直に開いた記事の一覧で記事を開いてから読み直しても、アプリの外へ出ない', async ({ page }) => {
            await start(page, '#/publish', {}, 'hub');
            await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
            await page.locator('#art-new').click();
            await urlIs(page, /#\/publish\/.+/);
            await page.reload();
            await waitForAppLoaded(page);
            await waitForHubStartupForTest(page);
            await urlIs(page, /index\.html#\/publish/);
            await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        });
        for (const [hash, id] of [['#/settings', 'settings-modal'], ['#/plugins', 'plugins-page'], ['#/publish', 'publish-pages-modal']]) {
            test(`外100 直に開いた ${hash} を読み直しても、アプリの外へ出ず同じ画面が開く`, async ({ page }) => {
                await start(page, hash);
                await expect(page.locator(`#${id}`)).toHaveClass(/show/, { timeout: 10000 });
                await page.reload();
                await waitForAppLoaded(page);
                await expect(page.locator(`#${id}`)).toHaveClass(/show/, { timeout: 10000 });
                await urlIs(page, new RegExp(`${hash}$`));
            });
        }

        test('外101 支払いから戻ると、設定のアカウントに新しいプランが見える (模擬)', async ({ page }) => {
            await start(page, '', { plan: 'free' });
            await openSettings(page);
            await openAccount(page);
            await page.locator('#account-upgrade-monthly').click();
            await page.getByRole('link', { name: '支払う' }).click();
            await expect(page.locator('.toast-success', { hasText: 'お支払いが完了しました' })).toBeVisible({ timeout: 10000 });
            await expectAccount(page);
            await expect(page.locator('#account-plan-badge')).toHaveText('Plus・月額', { timeout: 15000 });
            await expect(page.locator('#account-manage-billing')).toBeVisible();
            await expect(page.locator('#account-upgrade-monthly')).toBeHidden();
        });
        test('外101 支払い管理から戻ると、設定のアカウントに解約予約済が見える (模擬)', async ({ page }) => {
            await start(page, '', plusStateForTest('monthly'));
            await openSettings(page);
            await openAccount(page);
            await page.locator('#account-manage-billing').click();
            await page.getByRole('link', { name: '解約する' }).click();
            await page.getByRole('link', { name: 'アプリへ戻る' }).click();
            await expectAccount(page);
            await expect(page.locator('#account-plan-cancel')).toBeVisible({ timeout: 15000 });
            await expect(page.locator('#account-plan-cancel')).toContainText('解約予約済');
        });

        test('既139・足2 URL を替えて入ったプラグインが、戻る・← 設定・ホームで必ず閉じる', async ({ page }) => {
            await start(page, '#/bookshelf/all');
            const plugins = page.locator('#plugins-page');
            const settings = page.locator('#settings-modal');
            const enter = async () => { await page.evaluate(() => { location.hash = '#/plugins'; }); await expect(plugins).toHaveClass(/show/); };
            await enter();
            await page.goBack();
            await expect(plugins).not.toHaveClass(/show/);
            await expect(settings).toHaveClass(/show/);
            await urlIs(page, /#\/settings$/);
            await page.goBack();
            await expect(settings).not.toHaveClass(/show/);
            await urlIs(page, /#\/bookshelf\/all$/);
            await enter();
            await page.locator('#plugins-page-back').click();
            await expect(plugins).not.toHaveClass(/show/);
            await expect(settings).toHaveClass(/show/);
            if (phone) await page.locator('[data-mobile-nav="home"]').click(); else await page.locator('.sidebar-brand').click();
            await expect(settings).not.toHaveClass(/show/);
            await expect(plugins).not.toHaveClass(/show/);
        });

        test('外99 設定とプラグインを開いている間は「設定」だけに色が付き、閉じると本棚へ戻る', async ({ page }) => {
            await start(page, '#/bookshelf/all');
            const set = page.locator('#sidebar-settings');
            const shelf = page.locator('#sidebar-bookshelf-tree .tree-node.is-active');
            const expectPlace = async (onSettings) => {
                if (onSettings) await expect(set).toHaveClass(/is-active/); else await expect(set).not.toHaveClass(/is-active/);
                await expect(shelf).toHaveCount(onSettings ? 0 : 1);
                await expect(page.locator('#mobile-bottom-nav .is-active')).toHaveAttribute('data-mobile-nav', onSettings ? 'settings' : 'shelves');
            };
            await expectPlace(false);
            await openSettings(page);
            await expectPlace(true);
            await page.locator('#settings-master .settings-cat[data-cat="plugins-section"]').click();
            await expect(page.locator('#plugins-page')).toHaveClass(/show/);
            await expectPlace(true);
            await page.goBack();
            await page.goBack();
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
            await expectPlace(false);
        });
    });
}
