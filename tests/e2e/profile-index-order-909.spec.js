// イシュー#909: 自分のページ (一覧 index.html) の記事の並びを、ハブの /top (created_at DESC＝初めて公開した時が新しい順) と同じ決まりにする。
// 記事ごとの公開 (切り替え bookshelf.flag.pubPerArticle が入) の道を、ハブの模擬 (gate-hub.js) と人の操作 (公開の一覧の ⋯) で通す。
// 決まりの細部 (同じ時刻・0・全記事の出し直し) は tests/unit/index-order-909.test.js。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

async function setup(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '1'); } catch (_) { /* noop */ } });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

async function createArticle(page, title) {
    return page.evaluate(async (title) => {
        const a = await window.bookshelf.publishArticleStore.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: `本文 ${title}` }] });
        return a.id;
    }, title);
}

async function publish(page, hub, id) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
    const before = (hub.publishes || []).length;
    await page.locator(`#art-list [data-id="${id}"] [data-act="more"]`).click();
    const item = page.locator('#art-row-menu [data-row-act="publish"]');
    await expect(item).toBeVisible();
    await item.click();
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
    await expect(page.locator('.toast', { hasText: '公開しました' })).toBeVisible();
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
}

// 模擬の公開先の index.html の一覧の題の順
function indexTitles(hub) {
    const e = hub.site.get('index.html');
    const html = e ? e.body.toString('utf-8') : '';
    return [...html.matchAll(/<li><a href="\.\/[^/]+\/">([^<]*)<\/a><\/li>/g)].map((m) => m[1]);
}

test.describe('自分のページの記事の並び (イシュー#909)', () => {
    test('作った順に1本ずつ別の回で公開すると、一覧は初めて公開した時が新しい順 (作った順の逆)・書き直して公開し直しても動かない', async ({ page }) => {
        const hub = await setup(page);
        const x1 = await createArticle(page, '並び909の1');
        const x2 = await createArticle(page, '並び909の2');
        const x3 = await createArticle(page, '並び909の3');
        await publish(page, hub, x1);
        await publish(page, hub, x2);
        await publish(page, hub, x3);
        expect(indexTitles(hub)).toEqual(['並び909の3', '並び909の2', '並び909の1']);
        // 一番古い記事を書き直して公開し直す: 初めて公開した時刻は変わらない＝並びも変わらない (/top の created_at と同じ)
        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { blocks: [{ type: 'text', markdown: '書き直した本文' }] }), x1);
        await publish(page, hub, x1);
        expect(indexTitles(hub)).toEqual(['並び909の3', '並び909の2', '並び909の1']);
    });
});
