// イシュー#966 step4: push の道では、名前・プロフィール・配色・反映と未反映の印を出さず、
// 管理画面への入口を出す。タグの欄は公開パネルに在る (#1022)。送る中身は記事の頁 (v2 の印の形) と og.png だけ。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openPublishPanelOfNewArticle } from './helpers/art-editor.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, plusStateForTest, HUB_BASE } from './helpers/gate-hub.js';

async function setup(page, { plus = false } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    // タグの欄 (#publish-affiliate) は Plus か GitHub の時に出る＝欄が残る事は Plus で見る
    if (plus) Object.assign(hub, plusStateForTest('monthly'));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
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

const REMOVED = ['#setting-public-name', '#pub-profile', '#pub-reflect-bar', '#pub-profile-pending', '#art-site-theme'];

test.describe('管理画面への入口と送る中身 (push の道・イシュー#966)', () => {
    test('① push の道: 名前・プロフィール・配色・反映・未反映の印は出ず、一覧の ⋯ に管理画面の入口・公開パネルにタグの欄が出る', async ({ page }) => {
        await setup(page, { plus: true });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-head-more').click();
        await expect(page.locator('#art-head-admin')).toBeVisible();
        await expect(page.locator('#art-head-admin')).toHaveAttribute('href', `${new URL(HUB_BASE).origin}/me?tab=posts`);
        await page.keyboard.press('Escape');
        await openPublishPanelOfNewArticle(page);
        for (const sel of REMOVED) await expect(page.locator(sel), sel).toHaveCount(0);
        await expect(page.locator('#setting-affiliate-id')).toBeVisible();
    });

    test('② push の道で push: 送るのは記事の頁 (v2 の印) と og.png だけ＝一覧 index.html・profile.json・アイコンは送らない', async ({ page }) => {
        const hub = await setup(page);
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
        const hub = await setup(page);
        await page.evaluate(() => { delete window.bookshelf.userData.settings.publicDisplayName; });
        expect(await page.evaluate(() => PublicProfile.publishName(window.bookshelf.userData.settings))).toBe('');
        const id = await createArticle(page, '記事名なし');
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-art-push'))).toBe(true);
        const sent = await sendFromRow(page, hub, id);
        expect(sent.files.some((p) => /^[A-Za-z0-9_-]+\/index\.html$/.test(p))).toBe(true);
        await expect(page.locator('.cfm-title', { hasText: '公開名義が空です' })).toHaveCount(0);
    });
});
