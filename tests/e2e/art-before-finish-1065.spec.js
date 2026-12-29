// イシュー#1065: 記事エディタの前の形 (切り替え bookshelf.flag.artFinish='0') が、戻し先として生きている事だけを見る。
// 見るのは「開く・書ける・push できる」の3つ。前の形の細かい姿は見ない (新しい形が既定＝ほかの spec は新しい形を見る)。
// 前の形のコードを片付ける時は、この spec ごと外す。
import { test, expect } from './helpers/test-base.js';
import { addBlock, canvas, getArtBlocks, getArtDraft } from './helpers/art-editor.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`記事エディタの前の形 (artFinish='0'・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('開いて、書いて、push できる', async ({ page }) => {
            const hub = createHubStateForTest();
            seedHubDataForTest(hub);
            await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
            await mockHubForTest(page, hub);
            await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artFinish', '0'));
            await bootAppForTest(page);
            await waitForHubStartupForTest(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.locator('#art-new').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'view');
            await expect(page.locator('#art-edit-view')).not.toHaveClass(/is-finish/);
            await page.locator('#art-title').fill('前の形で書く記事');
            await addBlock(page, 'book'); // 閲覧の状態なら［編集］を押してから足す
            await page.locator('#art-drawer-list .art-drawer-item').first().click();
            await expect.poll(async () => (await getArtBlocks(page)).some((b) => b.asin)).toBe(true);
            const done = page.locator('#art-fs-done');
            if (await done.isVisible()) await done.click();
            expect((await getArtDraft(page)).title).toBe('前の形で書く記事');
            await expect(canvas(page).locator('h1').first()).toHaveText('前の形で書く記事');
            await page.locator('#art-publish-header:visible, #art-bar-publish:visible').first().click();
            await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
            await expect(page.locator('#art-publish-modal')).not.toHaveClass(/is-finish/);
            await page.locator('#art-pub-go').click();
            await page.getByRole('button', { name: '同意してpush' }).click();
            await expect(page.locator('#art-pub-done')).toBeVisible({ timeout: 15000 });
            await expect(page.locator('#art-pub-url')).toHaveText(/^https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/$/);
            expect((hub.publishes || []).length).toBe(1);
        });
    });
}
