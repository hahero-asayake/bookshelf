// イシュー#966 step4: push の道では、公開の設定の名前・プロフィール・配色・反映と未反映の印を出さず、
// 管理画面への1行を出す。タグの欄は残す。送る中身は記事の頁 (v2 の印の形) と og.png だけ。
// push の道かどうかはハブの模擬 (gate-hub.js) の state.pushSplit (GET /publish/articles の 200/404) で決まる。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, plusStateForTest, HUB_BASE } from './helpers/gate-hub.js';

async function setup(page, { pushSplit, plus = false }) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    // タグの欄 (#publish-affiliate) は Plus か GitHub の時に出る＝欄が残る事は Plus で見る
    if (plus) Object.assign(hub, plusStateForTest('monthly'));
    hub.pushSplit = pushSplit;
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

async function openSettings(page) {
    await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
}

async function createArticle(page, title) {
    return page.evaluate(async (title) => {
        const a = await window.bookshelf.publishArticleStore.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: '本文' }] });
        return a.id;
    }, title);
}

// 人の操作で送る: 一覧のカードの ⋯ → 公開 (push)。確かめの箱が出たら押し、送った回数が増えるのを待つ
async function sendFromRow(page, hub, id) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
    const before = (hub.publishes || []).length;
    await page.locator(`#art-list .pp-card[data-id="${id}"] [data-act="more"]`).click();
    await page.locator('#art-row-menu [data-row-act="publish"]').click();
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
    return hub.publishes[hub.publishes.length - 1];
}

const HIDDEN_IN_PUSH = ['#setting-public-name', '#pub-profile', '#pub-reflect-bar', '#pub-profile-pending', '#art-site-theme'];

test.describe('公開の設定と送る中身 (push の道・イシュー#966)', () => {
    test('① push の道: 名前・プロフィール・配色・反映・未反映の印は出ず、管理画面への1行とタグの欄が出る', async ({ page }) => {
        await setup(page, { pushSplit: true, plus: true });
        await openSettings(page);
        const row = page.locator('#pub-push-admin');
        await expect(row).toBeVisible();
        await expect(page.locator('#pub-push-admin-link')).toHaveAttribute('href', `${new URL(HUB_BASE).origin}/me?tab=settings`);
        for (const sel of HIDDEN_IN_PUSH) await expect(page.locator(sel), sel).toBeHidden();
        await expect(page.locator('#setting-affiliate-id')).toBeVisible();
    });

    test('② push の道で push: 送るのは記事の頁 (v2 の印) と og.png だけ＝一覧 index.html・profile.json・アイコンは送らない', async ({ page }) => {
        const hub = await setup(page, { pushSplit: true });
        const id = await createArticle(page, '記事V2');
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-art-push'))).toBe(true);
        const sent = await sendFromRow(page, hub, id);
        expect(sent.files.filter((p) => p === 'index.html')).toHaveLength(0);
        expect(sent.files.filter((p) => p === 'profile.json')).toHaveLength(0);
        expect(sent.files.filter((p) => /^avatar-.*\.png$/.test(p))).toHaveLength(0);
        expect(sent.hasProfile).toBe(false);
        const pages = sent.files.filter((p) => /^[A-Za-z0-9_-]+\/index\.html$/.test(p));
        expect(pages).toHaveLength(1);
        const html = hub.site.get(pages[0]).body.toString('utf-8');
        expect(html).toContain('<!--pp:v2-->');
        expect(html).toContain('<!--pp:name--><!--/pp:name-->');
    });

    test('②b push の道は公開名義が空でも止めない (名前はハブの管理画面が正本・門はハブが見る・step6)', async ({ page }) => {
        const hub = await setup(page, { pushSplit: true });
        await page.evaluate(() => { delete window.bookshelf.userData.settings.publicDisplayName; });
        expect(await page.evaluate(() => PublicProfile.publishName(window.bookshelf.userData.settings))).toBe('');
        const id = await createArticle(page, '記事名なし');
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-art-push'))).toBe(true);
        const sent = await sendFromRow(page, hub, id);
        expect(sent.files.some((p) => /^[A-Za-z0-9_-]+\/index\.html$/.test(p))).toBe(true);
        await expect(page.locator('.cfm-title', { hasText: '公開名義を入れてください' })).toHaveCount(0);
    });

    test('③ 今の道 (404): 名前の欄が出て、管理画面への1行は出ない。送る中身に一覧 index.html が在る (v1)', async ({ page }) => {
        const hub = await setup(page, { pushSplit: false, plus: true });
        await openSettings(page);
        await expect(page.locator('#setting-public-name')).toBeVisible();
        await expect(page.locator('#pub-push-admin')).toBeHidden();
        await expect(page.locator('#setting-affiliate-id')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/show/);
        const id = await createArticle(page, '記事V1');
        const sent = await sendFromRow(page, hub, id);
        expect(sent.files).toContain('index.html');
        const pages = sent.files.filter((p) => /^[A-Za-z0-9_-]+\/index\.html$/.test(p));
        expect(hub.site.get(pages[0]).body.toString('utf-8')).not.toContain('<!--pp:v2-->');
    });
});
