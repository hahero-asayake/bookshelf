// イシュー#900: 公開の設定の状態の1行 (#pub-reflect-state) を、端末の中の印ではなく保存先の内容で決める。
// 2つの端末 (browser.newContext() の A・B) が同じ模擬のハブ (gate-hub.js の state 1つ) を保存先として共有し、
// 片方で反映・保存した後にもう片方で開いた時の文を、人の操作 (欄に打つ・［自分のページに反映］を押す・開き直す) で見る。
// 端末の印＝localStorage の bookshelf.pubProfile.lastPublishedAt と bookshelf.pubPage.changedAt.name / .theme。
// 切り替え bookshelf.flag.pubPageKey='0' で今の時刻の判定に戻る。指紋の正規化は tests/unit/public-page-key-900.test.js。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, waitForHubFileContainsForTest } from './helpers/gate-hub.js';

const LATEST = '自分のページは最新です';
const PENDING = 'まだ出ていない変更があります';
const PAGE_KEY_PATH = 'private/publish/page.json';
const MARKS = ['bookshelf.pubProfile.lastPublishedAt', 'bookshelf.pubPage.changedAt.name', 'bookshelf.pubPage.changedAt.theme'];

test.use({ viewport: { width: 1280, height: 800 } });

// 端末を1台作る (ハブにログイン済み・保存先はハブ)。flags は localStorage に入れる切り替え
async function device(browser, hub, flags = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalForTest(context);   // browser.newContext() には fixture の遮断が掛からない (#637)
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await page.addInitScript((flags) => {
        try { for (const [k, v] of Object.entries(flags)) localStorage.setItem(k, v); } catch (_) { /* noop */ }
    }, flags);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { context, page, errors };
}

async function openSettings(page) {
    await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
    await expect(page.locator('#pub-reflect-state')).toBeVisible();
}

// 開き直す＝再読込してハブから読み直し、公開の設定を開く
async function reopen(page) {
    await page.reload();
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await waitForHubStartupForTest(page);
    await openSettings(page);
}

async function saveBio(page, hub, text) {
    await page.fill('#pub-profile-bio', text);
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await page.evaluate(() => window.bookshelf.flushSync && window.bookshelf.flushSync());
    if (text) await waitForHubFileContainsForTest(hub, 'private/settings.json', text);
}

async function reflect(page) {
    await expect(page.locator('#pub-reflect-btn')).toBeVisible();
    await page.click('#pub-reflect-btn');
    await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
}

const clearMarks = (page) => page.evaluate((keys) => { for (const k of keys) localStorage.removeItem(k); }, MARKS);

test.describe('[今の道] 公開の設定の状態の1行は保存先の内容で決まる (イシュー#900)', () => {
    test.setTimeout(150_000);

    test('① A で自己紹介を保存して反映 → 端末の印の無い B で開くと「最新」', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '①の自己紹介900');
        await reflect(A.page);
        const B = await device(browser, hub);
        await openSettings(B.page);
        await expect(B.page.locator('#pub-reflect-state')).toHaveText(LATEST);
        expect([...A.errors, ...B.errors]).toEqual([]);
        await A.context.close(); await B.context.close();
    });

    test('② B で自己紹介を保存だけ → A で開き直すと「まだ出ていない」', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '②の前900');
        await reflect(A.page);
        const B = await device(browser, hub);
        await openSettings(B.page);
        await saveBio(B.page, hub, '②のBで書いた900');
        await reopen(A.page);
        await expect(A.page.locator('#pub-reflect-state')).toContainText(PENDING);
        expect([...A.errors, ...B.errors]).toEqual([]);
        await A.context.close(); await B.context.close();
    });

    test("②' 起動の読み直しの前に開いた A でも、届いた後に「まだ出ていない」に変わる (開いている間に判定を取り直す)", async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, "②'の前900");
        await reflect(A.page);
        const B = await device(browser, hub);
        await openSettings(B.page);
        await saveBio(B.page, hub, "②'のBで書いた900");
        // A の起動の読み直しの settings.json だけを止め、端末の控えのまま公開の設定を開かせる
        let release;
        const gate = new Promise((r) => { release = r; });
        await A.page.route('https://mockhub.test/**', async (route) => {
            const req = route.request();
            if (req.method() === 'GET' && decodeURIComponent(new URL(req.url()).pathname).includes('private/settings.json')) await gate;
            return route.fallback();
        });
        await A.page.reload();
        await A.page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await openSettings(A.page);
        await expect(A.page.locator('#pub-reflect-state')).toHaveText(LATEST);
        release();
        await waitForHubStartupForTest(A.page);
        await expect(A.page.locator('#pub-reflect-state')).toContainText(PENDING, { timeout: 15_000 });
        expect([...A.errors, ...B.errors]).toEqual([]);
        await A.context.close(); await B.context.close();
    });

    test('③ A で名義と配色を変えて保存だけ → B で開き直すと「まだ出ていない」', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '③の前900');
        await reflect(A.page);
        const B = await device(browser, hub);
        await openSettings(B.page);
        // A で名義と配色を変えて保存だけ (反映しない)
        await A.page.fill('#setting-public-name', 'ハヘロ900');
        await A.page.locator('#setting-public-name').blur();
        await A.page.evaluate(() => window.bookshelf.flushSync && window.bookshelf.flushSync());
        await waitForHubFileContainsForTest(hub, 'private/settings.json', 'ハヘロ900');
        await A.page.click('#art-site-theme-toggle');
        const other = A.page.locator('#art-site-theme-list [data-site-theme-color]:not([aria-checked="true"]):not([disabled])').first();
        const picked = await other.getAttribute('data-site-theme-color');
        await other.click();
        await waitForHubFileContainsForTest(hub, 'private/publish/site.json', picked);
        await reopen(B.page);
        await expect(B.page.locator('#pub-reflect-state')).toContainText(PENDING);
        expect([...A.errors, ...B.errors]).toEqual([]);
        await A.context.close(); await B.context.close();
    });

    test('④ 同じ端末で反映の後に端末の印を消して開き直すと「最新」', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '④の自己紹介900');
        await reflect(A.page);
        await clearMarks(A.page);
        await reopen(A.page);
        await expect(A.page.locator('#pub-reflect-state')).toHaveText(LATEST);
        expect(A.errors).toEqual([]);
        await A.context.close();
    });

    test('⑤ 反映の後に自己紹介を変えて保存 → 元の文に戻して保存すると「最新」', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '⑤の元の文900');
        await reflect(A.page);
        await saveBio(A.page, hub, '⑤の変えた文900');
        await expect(A.page.locator('#pub-reflect-state')).toContainText(PENDING);
        await saveBio(A.page, hub, '⑤の元の文900');
        await expect(A.page.locator('#pub-reflect-state')).toHaveText(LATEST);
        expect(A.errors).toEqual([]);
        await A.context.close();
    });

    test('⑥ 切り替え bookshelf.flag.pubPageKey=0 の B は今の時刻の判定 (①の B が「まだ出ていない」)', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '⑥の自己紹介900');
        await reflect(A.page);
        const B = await device(browser, hub, { 'bookshelf.flag.pubPageKey': '0' });
        await openSettings(B.page);
        await expect(B.page.locator('#pub-reflect-state')).toContainText(PENDING);
        expect([...A.errors, ...B.errors]).toEqual([]);
        await A.context.close(); await B.context.close();
    });

    test('⑦ page.json が無い (この直しより前に反映した人): A は「最新」・B は「まだ出ていない」(時刻の判定に落ちる)', async ({ browser }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const A = await device(browser, hub);
        await openSettings(A.page);
        await saveBio(A.page, hub, '⑦の自己紹介900');
        await reflect(A.page);
        hub.files.delete(PAGE_KEY_PATH);
        await reopen(A.page);
        await expect(A.page.locator('#pub-reflect-state')).toHaveText(LATEST);
        const B = await device(browser, hub);
        await openSettings(B.page);
        await expect(B.page.locator('#pub-reflect-state')).toContainText(PENDING);
        expect([...A.errors, ...B.errors]).toEqual([]);
        await A.context.close(); await B.context.close();
    });
});
