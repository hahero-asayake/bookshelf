// イシュー#984: 記事エディタの整理 (機能に影響する所だけ・ハヘロ決裁 2026-12-20 06:32)。
// 1) push の道では、書く画面の頭の押す所と下の帯の字も「push」(押すと開く公開パネルの題・ボタンと同じ)。
//    今の道では「公開する」「公開」のまま。
// 2) push の道の公開パネルは「送り先」「push 前チェック」の字。名前の行は「設定で変更」の行き止まりにせず管理画面へ送る。
// 3) GitHub の公開先のリポジトリが未設定の時の確かめの箱は、欄の在る「公開の設定」を開く (アプリの設定へ送らない)。
// push の道かどうかはハブの模擬 (gate-hub.js) の state.pushSplit で切り替え、人の操作 (カードの［編集］・頭の押す所) で通す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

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

async function openEditorOfNewArticle(page) {
    const id = await page.evaluate(async () => {
        const a = await window.bookshelf.publishArticleStore.create({ title: '整理の確かめ', sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: '本文' }] });
        return a.id;
    });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await page.locator(`#art-list [data-id="${id}"] [data-act="edit"]`).click();
    // 開いた直後は閲覧の状態＝頭の押す所は編集の状態だけに出る (#268)
    await page.locator('#art-mode-edit').click();
    await expect(page.locator('#art-publish-header')).toBeVisible();
    return id;
}

async function openPanel(page) {
    const edit = page.locator('#art-mode-edit');
    if (await edit.isVisible()) await edit.click();
    await page.click('#art-publish-header');
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
}

for (const [pushSplit, act, dest, check] of [[true, 'push', '送り先', 'push 前チェック'], [false, '公開', '公開先', '公開前チェック']]) {
    test(`書く画面の押す所と公開パネルの字が道に合う (${pushSplit ? 'push の道' : '今の道'})`, async ({ page }) => {
        await setup(page, { pushSplit });
        await openEditorOfNewArticle(page);
        await expect(page.locator('#art-publish-header .art-hd-lbl')).toHaveText(pushSplit ? 'push' : '公開する');
        await expect(page.locator('#art-bar-publish .art-bar-lbl')).toHaveText(act);
        await expect(page.locator('#art-publish-header')).toHaveAttribute('aria-label', act);
        await openPanel(page);
        await expect(page.locator('#art-pub-target .art-pub-line')).toContainText(`${dest}：Asayake Reads`);
        await expect(page.locator('#art-pub-check-sum')).toContainText(check);
        const nameLine = page.locator('#art-pub-target .art-pub-name-line');
        if (pushSplit) {
            // 名前は管理画面が正本＝管理画面へのリンク (行き止まりの「設定で変更」は出さない)
            await expect(nameLine).not.toContainText('設定で変更');
            await expect(nameLine.locator('a.art-pub-admin-link')).toHaveAttribute('href', /\/me/);
            await expect(nameLine.locator('a.art-pub-admin-link')).toHaveAttribute('target', '_blank');
        } else {
            await expect(nameLine.locator('a.art-pub-admin-link')).toHaveCount(0);
        }
    });
}

test('GitHub の公開先のリポジトリが未設定の時、確かめの箱から公開の設定 (リポジトリの欄の在る所) を開く', async ({ page }) => {
    await setup(page, { pushSplit: false });
    await page.evaluate(() => {
        const cfg = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
        cfg.publish = { ...(cfg.publish || {}), target: 'github', repo: '' };
        cfg.github = { ...(cfg.github || {}), token: 'dummy-token-for-test' };
        localStorage.setItem('bookshelf_sync', JSON.stringify(cfg));
    });
    // 一覧のカードの ⋯ →「公開」で公開の道へ入る (今の道)。出た確かめの箱は人の操作で押す
    const id = await page.evaluate(async () => {
        const a = await window.bookshelf.publishArticleStore.create({ title: 'リポジトリ未設定', sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: '本文' }] });
        return a.id;
    });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await page.locator(`#art-list .pp-card[data-id="${id}"] [data-act="more"]`).click();
    await page.locator('#art-row-menu [data-row-act="publish"]').click();
    const box = page.locator('.cfm-box', { hasText: 'リポジトリが未設定' });
    await expect(box).toBeVisible();
    await expect(box).toContainText('公開の設定で選びます');
    await box.locator('.cfm-ok').click();
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#publish-target-select')).toBeVisible();
});
