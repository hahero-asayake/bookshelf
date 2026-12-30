// イシュー#1022 (ハヘロ決裁 2026-12-28「２ウ」): 記事の見た目を Reads に合わせる。
// 模擬のハブ・push の道で:
//  (1) ［新規］で作った記事は、見た目のシートで「深緑・白地」(reads-white) が選ばれ、キャンバスの地と差し色が Reads と同じ。
//  (2) 本のある記事は、エディタのキャンバスとプレビューにも「広告」の1行が出る (公開した時と同じ条件)。
//  (3) 本の無い記事には出ない。今ある記事 (aqua-white) の色は変わらない。
//  (4) 題と見出しの書体は本文と同じ (イシュー#1093)。エディタと出る姿の両方で、実際に当たった書体を見る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { enterArtEdit, openArtLook, openArtPublishFace } from './helpers/art-editor.js';

async function boot(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

// キャンバスの中の記事の :root の変数 (generator の出力そのまま)
const canvasVars = (page) => page.frameLocator('#art-canvas-frame').locator('body').evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return { bg: cs.getPropertyValue('--bg').trim(), acc: cs.getPropertyValue('--acc').trim() };
});

// 保存先に記事を作り、一覧のカードから開く (閲覧の姿)
async function openStoredArticle(page, { withBook, color, markdown }) {
    const id = await page.evaluate(async ({ withBook, color, markdown }) => {
        const app = window.bookshelf;
        const books = app.bookManager.getAllBooks();
        const blocks = [{ type: 'text', markdown: markdown || '星屑の観測所に住みこむ少女の一年を描いた、架空の本の感想の見本。' }];
        if (withBook) blocks.push({ type: 'book', asin: books[0].asin, show: { shortMemo: false, rating: false, longMemo: false } });
        const a = await app.publishArticleStore.create({ title: withBook ? '本のある記事' : '本の無い記事', blocks, ...(color ? { theme: { layout: 'book-a-shelf-a', color } } : {}) });
        return a.id;
    }, { withBook, color, markdown });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await expect(page.frameLocator('#art-canvas-frame').locator('.article')).toBeVisible();
    return id;
}

// #1065: push した時の姿は「仕上げとpush」の面の出る姿 (前のプレビューの窓の代わり)
async function openPreview(page) {
    await openArtPublishFace(page);
    await expect(page.frameLocator('#art-fin-frame').locator('.article')).toBeVisible({ timeout: 15000 });
}

test.describe('記事の見た目を Reads に合わせる (#1022)', () => {
    test('［新規］の記事は「深緑・白地」が選ばれ、キャンバスの地と差し色が Reads と同じ', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await expect.poll(() => canvasVars(page)).toEqual({ bg: '#ffffff', acc: '#0b5c47' });
        await enterArtEdit(page);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await openArtLook(page);
        await expect(page.locator('#art-look-sheet')).toBeVisible();
        const cur = page.locator('#art-look-sheet [data-look-kind="color"][aria-checked="true"]');
        await expect(cur).toHaveCount(1);
        await expect(cur).toHaveAttribute('data-look-id', 'reads-white');
        await expect(cur).toContainText('深緑・白地');
        await expect(page.locator('#art-look-sheet [data-look-kind="color"]')).toHaveCount(13);
    });

    test('本のある記事は、キャンバスとプレビューにも「広告」の1行が出る', async ({ page }) => {
        await boot(page);
        await openStoredArticle(page, { withBook: true });
        const canvasAd = page.frameLocator('#art-canvas-frame').locator('.pub-ad-top');
        await expect(canvasAd).toBeVisible();
        await expect(canvasAd).toContainText('Amazon アソシエイトのリンクを含みます');
        await openPreview(page);
        await expect(page.frameLocator('#art-fin-frame').locator('.pub-ad-top')).toBeVisible();
    });

    test('本の無い記事には出ない・今ある記事 (aqua-white) の色は変わらない', async ({ page }) => {
        await boot(page);
        await openStoredArticle(page, { withBook: false, color: 'aqua-white' });
        await expect.poll(() => canvasVars(page)).toEqual({ bg: '#fafafa', acc: '#2177bb' });
        await expect(page.frameLocator('#art-canvas-frame').locator('.pub-ad-top')).toHaveCount(0);
        await openPreview(page);
        await expect(page.frameLocator('#art-fin-frame').locator('.pub-ad-top')).toHaveCount(0);
    });

    test('題と見出し2・3の書体が、エディタでも出る姿でも本文と同じ (#1093)', async ({ page }) => {
        const fonts = (frameId) => page.frameLocator(frameId).locator('body').evaluate((body) => {
            const of = (sel) => { const el = body.querySelector(sel); return el ? getComputedStyle(el).fontFamily : `${sel} が無い`; };
            return { h1: of('.article > h1'), h2: of('.blk-text h2'), h3: of('.blk-text h3'), p: of('.blk-text p'), body: getComputedStyle(body).fontFamily };
        });
        const expectSame = async (frameId) => {
            await expect(page.frameLocator(frameId).locator('.blk-text h3')).toBeVisible();
            const f = await fonts(frameId);
            expect(f.body).toContain('system-ui');
            expect(f).toEqual({ h1: f.body, h2: f.body, h3: f.body, p: f.body, body: f.body });
        };
        await boot(page);
        await openStoredArticle(page, { withBook: false, markdown: '## 見出し2の見本\n\n本文の見本。\n\n### 見出し3の見本\n\n続きの本文の見本。' });
        await expectSame('#art-canvas-frame');
        await openPreview(page);
        await expectSame('#art-fin-frame');
    });
});
