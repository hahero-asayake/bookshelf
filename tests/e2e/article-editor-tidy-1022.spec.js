// イシュー#1022: 「公開の設定」の画面を無くし、中身を使う所へ移した (ハヘロ決裁 1ア)。
// 送り先の切り替えと自分のアソシエイトのタグは公開パネル (push) の中、管理画面への入口は一覧の頭の ⋯、
// 公開 URL は一覧の「送り先：Asayake Reads」のリンク。前の直リンク #/publish/settings は一覧に着く。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openPublishPanelOfNewArticle, openPublishTargetEdit, openArtAdChoice } from './helpers/art-editor.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, plusStateForTest, READS_ADMIN_URL } from './helpers/gate-hub.js';

async function setup(page, { plus = false } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    if (plus) Object.assign(hub, plusStateForTest('monthly'));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}
const readPublish = (page) => page.evaluate(() => (JSON.parse(localStorage.getItem('bookshelf_sync')) || {}).publish || {});

test('公開の設定の画面と入口が無い・一覧の送り先を押すと、管理画面と自分のページへのリンクが在る', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#publish-settings-modal')).toHaveCount(0);
    await expect(page.locator('#publish-pages-modal')).not.toContainText('公開の設定');
    await expect(page.locator('#art-push-dest')).toHaveText('送り先：Asayake Reads');
    await page.locator('#art-dest-open').click();
    await expect(page.locator('#art-target-sheet')).toBeVisible();
    const items = page.locator('#art-target-links a.art-more-item:visible');
    await expect(items).toHaveText(['自分のページを開く', '管理画面を開く']);
    await expect(items.nth(0)).toHaveAttribute('href', /^https?:\/\//);
    await expect(items.nth(1)).toHaveAttribute('href', READS_ADMIN_URL);
    for (const i of [0, 1]) await expect(items.nth(i)).toHaveAttribute('target', '_blank');
});

test('前の直リンク #/publish/settings は記事の一覧に着き、URL は #/publish になる', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page);
    await page.evaluate(() => { location.hash = '#/publish/settings'; });
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-list-view')).toBeVisible();
    await expect(page.locator('#art-edit-view')).toBeHidden();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/publish');
    // 閉じて戻っても、無くした画面の URL へは戻らない
    await page.click('#publish-pages-close');
    await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
});

test('公開パネルの「送り先」の行から送り先を変えられ、一覧の行と入口も合う・戻るとエディタに戻る', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page);
    await openPublishPanelOfNewArticle(page);
    await expect(page.locator('#art-publish-modal').getByText(/設定で(変更|登録|連携)/).filter({ visible: true })).toHaveCount(0);
    await expect(page.locator('#art-pub-target-edit')).toBeHidden();
    await openPublishTargetEdit(page);
    await page.selectOption('#publish-target-select', 'github');
    await expect(page.locator('#art-pub-target')).toContainText('自分の GitHub');
    // GitHub の連携の案内は、GitHub を選んだ時だけ出る
    await expect(page.locator('#art-pub-github-link')).toHaveText('GitHub が未連携です。設定で連携');
    expect((await readPublish(page)).target).toBe('github');
    await page.goBack(); // 上に重なる「送り先の設定」だけ閉じる
    await expect(page.locator('#art-target-sheet')).toBeHidden();
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    await page.goBack();
    await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await expect(page.locator('#art-push-dest')).toHaveText('送り先：GitHub');
    // 自前 GitHub には管理画面が無い＝入口も出さない
    await expect(page.locator('#art-head-admin')).not.toHaveAttribute('href', /./);
});

test('Plus: 広告の1枚から自分の ID を入れると、その記事で選べて保存される', async ({ page }) => {
    await setup(page, { plus: true });
    await openPublishPanelOfNewArticle(page);
    const own = page.locator('#art-pub-ad input[value="own"]');
    await openArtAdChoice(page);
    await expect(own).toHaveCount(0); // ID が未登録の間は「ID：未登録」と登録の口だけ (イシュー#1210)
    await page.locator('#art-fin-own-set').click();
    await page.fill('#setting-affiliate-id', 'mytag-22');
    await page.locator('#setting-affiliate-id').blur();
    await expect(own).toBeEnabled();
    await expect(page.locator('#art-pub-ad')).toContainText('自分の Amazon アソシエイト ID（mytag-22）');
    await expect.poll(() => page.evaluate(() => (window.bookshelf.userData.settings || {}).affiliateId)).toBe('mytag-22');
});

test('無料プラン: 自分のタグの欄は出ない (運営のタグが付く1行だけ)', async ({ page }) => {
    await setup(page);
    await openPublishPanelOfNewArticle(page);
    await expect(page.locator('#art-pub-ad')).toContainText('商品リンクに運営の広告が付きます');
    await expect(page.locator('#publish-affiliate')).toBeHidden();
});

test('Plus の背の低い PC で［pushする］が画面の中に在り、「送り先の設定」は［完了］が画面の中に在って下の欄まで届く', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await setup(page, { plus: true });
    await openPublishPanelOfNewArticle(page);
    await expect(page.locator('#art-pub-go')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#art-pub-close')).toBeInViewport({ ratio: 1 });
    await openPublishTargetEdit(page);
    await expect(page.locator('#art-target-sheet-done')).toBeInViewport({ ratio: 1 });
    // 中身は送れて、いちばん下の欄まで届く
    await page.locator('#affiliate-hint').scrollIntoViewIfNeeded();
    await expect(page.locator('#affiliate-hint')).toBeInViewport({ ratio: 1 });
    await page.locator('#art-target-sheet-done').click();
    await expect(page.locator('#art-pub-go')).toBeInViewport({ ratio: 1 });
});
