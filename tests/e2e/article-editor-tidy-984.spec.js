// イシュー#984: 記事エディタの整理 (機能に影響する所だけ・ハヘロ決裁 2026-12-20 06:32)。
// 1) 書く画面の頭の押す所と下の帯の字も「push」(押すと開く公開パネルの題・ボタンと同じ)。
// 2) 公開パネルは「送り先」「push前チェック」の字。名前の行は管理画面へ送る。
// 3) GitHub の公開先のリポジトリが未設定の時の確かめの箱は、欄の在る公開パネルの「送り先」を開く (アプリの設定へ送らない・#1022)。
// ハブの模擬 (gate-hub.js) に、人の操作 (カードの［編集］・頭の押す所) で通す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, READS_ADMIN_URL } from './helpers/gate-hub.js';

async function setup(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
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

test('書く画面の押す所と公開パネルの字が push にそろう', async ({ page }) => {
    await setup(page);
    await openEditorOfNewArticle(page);
    await expect(page.locator('#art-publish-header .art-hd-lbl')).toHaveText('push');
    await expect(page.locator('#art-bar-publish .art-bar-lbl')).toHaveText('push');
    await expect(page.locator('#art-publish-header')).toHaveAttribute('aria-label', 'push');
    await openPanel(page);
    await expect(page.locator('#art-pub-target .art-pub-line')).toContainText('送り先：Asayake Reads');
    await expect(page.locator('#art-pub-check-sum')).toContainText('push前チェック');
    // 名前は管理画面が正本＝管理画面へのリンク
    const nameLine = page.locator('#art-pub-target .art-pub-name-line');
    await expect(nameLine.locator('a.art-pub-admin-link')).toHaveAttribute('href', READS_ADMIN_URL);
    await expect(nameLine.locator('a.art-pub-admin-link')).toHaveAttribute('target', '_blank');
});

test('GitHub の公開先のリポジトリが未設定の時、確かめの箱からその記事の公開パネルの「送り先」(リポジトリの欄の在る所) を開く', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const cfg = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
        cfg.publish = { ...(cfg.publish || {}), target: 'github', repo: '' };
        cfg.github = { ...(cfg.github || {}), token: 'dummy-token-for-test' };
        localStorage.setItem('bookshelf_sync', JSON.stringify(cfg));
    });
    // 一覧のカードの ⋯ →「公開」で push へ入る。出た確かめの箱は人の操作で押す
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
    await expect(box).toContainText('送り先の欄で選びます');
    await box.locator('.cfm-ok').click();
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-title')).toHaveValue('リポジトリ未設定');
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#publish-target-select')).toBeVisible();
    await expect(page.locator('#publish-repo-select')).toBeFocused();
});
