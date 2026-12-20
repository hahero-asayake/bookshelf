// イシュー#966: 記事一覧と記事エディタの push の道 (GitHub型の分担・ADR-230)。
// push の道かどうかは js/publish-mode.js の1か所が決める＝ハブの GET /publish/articles が 200 なら push の道・404 なら今の道。
// ハブの模擬 (gate-hub.js) の state.pushSplit で 200/404 を切り替え、人の操作 (カードの ⋯・まとめ操作) で通す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { runArtRenderList } from './helpers/art-editor.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, HUB_BASE } from './helpers/gate-hub.js';

async function setup(page, { pushSplit }) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    hub.pushSplit = pushSplit;
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

async function createArticle(page, title, text) {
    return page.evaluate(async ([title, text]) => {
        const a = await window.bookshelf.publishArticleStore.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: text }] });
        return a.id;
    }, [title, text]);
}

async function openList(page) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
}

const card = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"]`);
const badge = (page, id) => card(page, id).locator('.pp-card-status .pp-status').first();

async function openRowMenu(page, id) {
    await openList(page);
    await card(page, id).locator('[data-act="more"]').click();
    await expect(page.locator('#art-row-menu')).toBeVisible();
}

// 確かめの箱 (無料プランの同意・push の確認) が出たら押して、送った回数が増えるのを待つ
async function okUntilSent(page, hub, before) {
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
}

async function pushFromRow(page, hub, id) {
    const before = (hub.publishes || []).length;
    await openRowMenu(page, id);
    const item = page.locator('#art-row-menu [data-row-act="publish"]');
    await expect(item).toHaveText('push');
    await item.click();
    await okUntilSent(page, hub, before);
    await expect(page.locator('.toast', { hasText: 'pushしました' })).toBeVisible();
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
}

test.describe('push の道 (イシュー#966)', () => {
    test('① push の道: 札は 未push→push済→push後に変更あり→push済。取り消しは出ず、⋯ に管理画面で開く・送り先：ハブ', async ({ page }) => {
        const hub = await setup(page, { pushSplit: true });
        const a = await createArticle(page, '記事A966', '本文A');
        await openList(page);
        await expect(badge(page, a)).toHaveText('未push');
        await expect(page.locator('#art-push-dest')).toHaveText('送り先：Asayake Reads');
        await expect(page.locator('.art-ls-item[data-filter="unpublished"] .art-ls-name')).toHaveText('未push', { useInnerText: false });

        await expect(page.locator('#publish-pages-modal .modal-header h2')).toHaveText('記事エディタ');
        await openRowMenu(page, a);
        await expect(page.locator('#art-row-menu [data-row-act="unpublish"]')).toBeHidden();
        await expect(page.locator('#art-row-menu [data-row-act="dup"]')).toBeHidden();
        await expect(page.locator('#art-row-menu [data-row-act="del"]')).toBeVisible();
        const admin = page.locator('#art-row-menu [data-row-act="admin"]');
        await expect(admin).toBeVisible();
        await expect(admin).toHaveAttribute('href', `${new URL(HUB_BASE).origin}/me?tab=posts`);
        await page.keyboard.press('Escape');

        await pushFromRow(page, hub, a);
        await expect(badge(page, a)).toHaveText('push済');
        // 記事がある時も送り先の行は見える (説明の行と一緒に消さない)
        await expect(page.locator('#art-push-dest')).toBeVisible();
        // push しても取り消しは出ない (公開中の記事でも)
        await openRowMenu(page, a);
        await expect(page.locator('#art-row-menu [data-row-act="unpublish"]')).toBeHidden();
        await page.keyboard.press('Escape');

        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { blocks: [{ type: 'text', markdown: '本文A改' }] }), a);
        await runArtRenderList(page);
        await expect(badge(page, a)).toHaveText('push後に変更あり');
        await pushFromRow(page, hub, a);
        await expect(badge(page, a)).toHaveText('push済');
        // 記事を開いた時の ⋯ にも取り消し (#art-unpublish) は出ない
        await card(page, a).locator('.pp-card-art').click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await page.click('#art-more-btn');
        await expect(page.locator('#art-more-menu')).toBeVisible();
        await expect(page.locator('#art-del')).toBeVisible();
        await expect(page.locator('#art-unpublish')).toBeHidden();
    });

    test('② まとめて push: 未push と変更ありの混在を1回の確認で送り、両方 push済。まとめての取消は出ない', async ({ page }) => {
        const hub = await setup(page, { pushSplit: true });
        const a = await createArticle(page, '記事B966', '本文B');
        const b = await createArticle(page, '記事C966', '本文C');
        await pushFromRow(page, hub, b);
        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { blocks: [{ type: 'text', markdown: '本文C改' }] }), b);
        await runArtRenderList(page);
        await expect(badge(page, b)).toHaveText('push後に変更あり');

        await page.click('#art-list-select');
        await expect(page.locator('#art-bulk-bar')).toBeVisible();
        await expect(page.locator('#art-bulk-unpublish')).toBeHidden();
        await expect(page.locator('#art-bulk-publish')).toContainText('push');
        for (const id of [a, b]) await card(page, id).locator('.pp-card-art').click();
        const before = hub.publishes.length;
        await page.click('#art-bulk-publish');
        const dlg = page.locator('.cfm-overlay');
        await expect(dlg).toContainText('選んだ2本をpushします。');
        await okUntilSent(page, hub, before);
        await expect(page.locator('.toast', { hasText: '2本をpushしました。' })).toBeVisible();
        await expect(badge(page, a)).toHaveText('push済');
        await expect(badge(page, b)).toHaveText('push済');
        // #795 の決まり: 未push は1件ずつ (1回)・変更ありの分は1回の /publish にまとめる＝計2回
        expect(hub.publishes.length - before).toBe(2);
    });

    test('③ ハブが 404 (切り替えが切) なら今の道: 札は未公開・公開中、取り消しが出る・管理画面で開くは出ない', async ({ page }) => {
        const hub = await setup(page, { pushSplit: false });
        const a = await createArticle(page, '記事D966', '本文D');
        await openList(page);
        await expect(badge(page, a)).toHaveText('未公開');
        await expect(page.locator('#publish-pages-modal .modal-header h2')).toHaveText('記事エディタ');
        await expect(page.locator('#art-push-dest')).toBeHidden();
        const before = (hub.publishes || []).length;
        await openRowMenu(page, a);
        await expect(page.locator('#art-row-menu [data-row-act="publish"]')).toHaveText('公開');
        await page.locator('#art-row-menu [data-row-act="publish"]').click();
        await okUntilSent(page, hub, before);
        await expect(page.locator('.toast', { hasText: '公開しました' })).toBeVisible();
        await expect(badge(page, a)).toHaveText('公開中');
        await openRowMenu(page, a);
        await expect(page.locator('#art-row-menu [data-row-act="unpublish"]')).toBeVisible();
        await expect(page.locator('#art-row-menu [data-row-act="admin"]')).toBeHidden();
        await page.keyboard.press('Escape');
        await card(page, a).locator('.pp-card-art').click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await page.click('#art-more-btn');
        await expect(page.locator('#art-unpublish')).toBeVisible();
    });
});
