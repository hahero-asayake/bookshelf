// イシュー#973 (GitHub型の分担の8本目・決め1): push の道で、ハブの門が「公開待ち」に留めた時の知らせと、
// 切り替え bookshelf.flag.pubPerArticle='0' でも push の道は記事ごとに送る (deleteMissing を送らない) こと。
// ハブの模擬 (gate-hub.js) の state.pushSplit で push の道に、state.pushGate で門の欠け (応答の gate) を決め、人の操作 (カードの ⋯) で通す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const PENDING_NAME = '名前が未設定のため公開待ちです（管理画面で名前を入れると公開されます）。';

async function setup(page, { pushGate = [], perArticleOff = false } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    hub.pushSplit = true;
    hub.pushGate = pushGate;
    if (perArticleOff) await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '0'); } catch (_) {} });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

async function createArticle(page, title) {
    return page.evaluate(async (title) => {
        const a = await window.bookshelf.publishArticleStore.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: `${title}の本文` }] });
        return a.id;
    }, title);
}

async function pushFromRow(page, hub, id) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
    const before = (hub.publishes || []).length;
    await page.locator(`#art-list .pp-card[data-id="${id}"] [data-act="more"]`).click();
    const item = page.locator('#art-row-menu [data-row-act="publish"]');
    await expect(item).toHaveText('push');
    await item.click();
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
    await expect(page.locator('.toast', { hasText: 'pushしました' })).toBeVisible();
}

test.describe('push の道の公開待ちの知らせ (イシュー#973)', () => {
    test('① ハブの門が名前の欠けで公開待ちに留めたら、知らせを1回出す', async ({ page }) => {
        const hub = await setup(page, { pushGate: ['name'] });
        const a = await createArticle(page, '記事P973');
        await pushFromRow(page, hub, a);
        await expect(page.locator('.toast', { hasText: PENDING_NAME })).toBeVisible();
        await expect(page.locator('.toast', { hasText: '公開待ち' })).toHaveCount(1);
    });

    test('② 門を通れば (名前が在る) 公開待ちの知らせは出ない', async ({ page }) => {
        const hub = await setup(page, { pushGate: [] });
        const a = await createArticle(page, '記事Q973');
        await pushFromRow(page, hub, a);
        await expect(page.locator('.toast', { hasText: '公開待ち' })).toHaveCount(0);
    });

    test('④ まとめて push (2本) で公開待ちになっても、知らせは終わりに1回だけ', async ({ page }) => {
        const hub = await setup(page, { pushGate: ['name'] });
        const a = await createArticle(page, '記事S973');
        const b = await createArticle(page, '記事T973');
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await page.click('#art-list-select');
        for (const id of [a, b]) await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
        const before = (hub.publishes || []).length;
        await page.click('#art-bulk-publish');
        await expect.poll(async () => {
            if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
            return (hub.publishes || []).length - before;
        }).toBe(2);
        await expect(page.locator('.toast', { hasText: '2本をpushしました。' })).toBeVisible();
        await expect(page.locator('.toast', { hasText: PENDING_NAME })).toBeVisible();
        await expect(page.locator('.toast', { hasText: '公開待ち' })).toHaveCount(1);
    });

    test('③ pubPerArticle が "0" でも push の道は記事ごとに送る＝deleteMissing を送らず、一覧・profile.json・アイコンを消さない', async ({ page }) => {
        const hub = await setup(page, { perArticleOff: true });
        const keep = ['index.html', 'profile.json', 'avatar-0123abcd.png'];
        for (const p of keep) hub.site.set(p, { body: Buffer.from('x'), contentType: 'text/plain' });
        const a = await createArticle(page, '記事R973');
        await pushFromRow(page, hub, a);
        const last = hub.publishes[hub.publishes.length - 1];
        expect(last.deleteMissing).toBe(false);
        for (const p of keep) expect(hub.site.has(p), `${p} が残る`).toBe(true);
    });
});
