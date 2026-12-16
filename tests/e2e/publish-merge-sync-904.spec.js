// イシュー#904 (#901 の取りこぼし): 書き込み時の衝突の項目ごとの合わせ (ADR-163・_applyMergedRemote) で届いた settings を、
// 開いている公開の設定の欄と状態の1行へ入れる。読み直し (books:changed) の道は #901・#900 で済み。この道は books:changed を出さない。
// 2つの端末 (browser.newContext() の A・B) が同じ模擬のハブ (gate-hub.js の state 1つ) を保存先として共有する
// (作りは publish-profile-sync-901.spec.js・publish-page-state-900.spec.js と同じ)。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, waitForHubFileContainsForTest } from './helpers/gate-hub.js';

const SETTINGS = 'private/settings.json';
const NAME_A = 'A名904';
const NAME_B = 'B名904';
const AFF = 'aff904-22';
const PENDING = 'まだ出ていない変更があります';

test.use({ viewport: { width: 1280, height: 800 } });

async function device(browser, hub) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalForTest(context);   // browser.newContext() には fixture の遮断が掛からない (#637)
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { context, page, errors };
}

async function openSettings(page) {
    await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
    await expect(page.locator('#pub-reflect-state')).toBeVisible();
}

const flush = (page) => page.evaluate(() => window.bookshelf.flushSync && window.bookshelf.flushSync());

async function saveName(page, hub, text) {
    await page.fill('#setting-public-name', text);
    await page.locator('#setting-public-name').blur();
    await flush(page);
    await waitForHubFileContainsForTest(hub, SETTINGS, text);
}

test.describe('[今の道] 衝突の合わせで届いた settings を開いている公開の設定へ入れる (イシュー#904)', () => {
    test.setTimeout(150_000);

    test('A が読み直さずに別の項目を保存→項目ごとの合わせ→名前の欄が B の値・状態の1行が「まだ出ていない」・3択は出ない', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveName(A.page, hub, NAME_A);
        await expect(A.page.locator('#pub-reflect-btn')).toBeVisible();
        await A.page.click('#pub-reflect-btn');
        await expect(A.page.locator('#pub-reflect-state')).toHaveText('反映しました');

        const B = await device(browser, hub);
        await openSettings(B.page);
        await expect(B.page.locator('#setting-public-name')).toHaveValue(NAME_A);
        await saveName(B.page, hub, NAME_B);

        // A は読み直さず、公開の設定を開いたまま、状態の1行の指紋に入らない項目 (アソシエイトのタグ) を保存する。
        // 欄 (#setting-public-name 以外の公開の設定の欄) は公開先が github / Plus の時だけ出る＝同じ保存の口 (saveUserData) を直に通す
        await A.page.evaluate((aff) => {
            const app = window.bookshelf;
            app.userData.settings.affiliateId = aff;
            app.saveUserData();
        }, AFF);
        await flush(A.page);
        await waitForHubFileContainsForTest(hub, SETTINGS, AFF);
        // 合わせた結果の保存先には両方が入る (B の名前を A の古い値で消さない)
        const s = JSON.parse(String(hub.files.get(SETTINGS).content));
        expect(s.publicDisplayName).toBe(NAME_B);
        expect(s.affiliateId).toBe(AFF);

        await expect(A.page.locator('#setting-public-name')).toHaveValue(NAME_B);
        await expect(A.page.locator('#pub-reflect-state')).toContainText(PENDING);
        expect(await A.page.locator('#sync-conflict-dialog.show').count()).toBe(0);
        expect(A.errors).toEqual([]);

        // 閉じて開き直した時と同じ文
        const opened = await A.page.locator('#pub-reflect-state').textContent();
        await A.page.keyboard.press('Escape');
        await expect(A.page.locator('#publish-settings-modal')).not.toHaveClass(/show/);
        await openSettings(A.page);
        await expect(A.page.locator('#pub-reflect-state')).toHaveText(opened || '');
        await A.context.close();
        await B.context.close();
    });
});
