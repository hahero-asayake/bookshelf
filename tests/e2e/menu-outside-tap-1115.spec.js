// イシュー#1115: 浮くメニューを開いた後、外の「押す物でない所」(見出しの字・余白) をタップすると閉じる。
// iPhone の Safari は、押す物でない所のタップでは document へ click を送らない (pointerup までは届く)。外の押しは
// js/ui/surface.js の Surface.onOutside の1か所で受け、click が来なかったタップもそこで拾う。
// webkit (iPhone 相当) は playwright.config.js の gate-webkit が流す。chromium は同じ操作で今までどおり閉じる事を見る。
import { test, expect } from './helpers/test-base.js';
import { seedLibraryForTest, bootAppForTest, stubStorageForTest } from './helpers/gate-setup.js';
import { mockSyncReady } from './helpers/sync.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { canvas, enterArtEdit, setArtBlocks, createArticlesAndRenderList, editArtBlockForSetup, waitForArtTextFsEditor, openArtSheetInternal, waitForArtSheetSettled } from './helpers/art-editor.js';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const NAV_TITLE = '#sidebar-section-app .sidebar-section-title';

async function boot(page) {
    await seedLibraryForTest(page);
    await bootAppForTest(page);
    await stubStorageForTest(page);
    await mockSyncReady(page, true);
}
async function bootShelf(page) {
    await boot(page);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await waitForAppLoaded(page);
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
}
async function bootLeft(page) {
    await bootShelf(page);
    await page.locator('[data-mobile-nav="shelves"]').tap();
    await expect(page.locator(NAV_TITLE)).toBeInViewport({ ratio: 1 });
    // 引き出しが滑り終わる＝同じ位置が2回続くまで待つ
    let prev = null;
    await expect.poll(async () => { const b = await page.locator(NAV_TITLE).boundingBox(); const same = !!prev && prev.x === b.x; prev = b; return same; }).toBe(true);
}
async function bootBulk(page) {
    await bootShelf(page);
    await page.locator('#toggle-select-mode').tap();
    await page.locator('#bookshelf .book-item').first().tap();
    await expect(page.locator('#bulk-bar')).toBeVisible();
}
async function bootList(page) {
    await boot(page);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await createArticlesAndRenderList(page, [{ title: '見本の記事', blocks: [{ id: 'b1', type: 'text', markdown: '本文' }] }]);
    await expect(page.locator('#art-list .pp-row').first()).toBeVisible();
}
async function bootEditor(page) {
    await bootList(page);
    await page.locator('#art-new').tap();
    await enterArtEdit(page);
    await setArtBlocks(page, [{ id: 'blk_T', type: 'text', markdown: '## 見出し\n\n本文' }]);
    await expect(canvas(page).locator('.art-cv-more').first()).toBeVisible();
}
async function bootText(page) {
    await bootEditor(page);
    await editArtBlockForSetup(page, 'blk_T');
    await waitForArtTextFsEditor(page);
    await expect(page.locator('#art-blocks .editor-toolbar')).toBeVisible();
}
async function bootDrawer(page) {
    await bootEditor(page);
    await openArtSheetInternal(page);
    await waitForArtSheetSettled(page);
}

// 名前・開くまで・開くボタン ('IFRAME ' は記事の絵の中)・メニュー・外の押す物でない所・もう一度押すと開き直すか (この2つは #1115 の前から、どのブラウザでも閉じて開き直す)
const MENUS = [
    ['左の列の木の ⋯', bootLeft, '#sidebar-bookshelf-tree .tree-more', '#tree-node-menu', NAV_TITLE, true],
    ['左の列の ＋', bootLeft, '#sidebar-add-bookshelf', '#sidebar-add-menu', NAV_TITLE],
    ['ホームの …', boot, '#dashboard-home-menu-btn', '#dashboard-home-menu', '.dashboard-title'],
    ['ウィジェットの …', boot, '#dashboard-grid .widget-menu-btn', '#widget-op-menu', '.dashboard-title'],
    ['本棚の検索', bootShelf, '#toggle-search', '#search-popover', '#current-bookshelf-title'],
    ['本棚のしぼり込み', bootShelf, '#toggle-filter', '#filter-popover', '#current-bookshelf-title'],
    ['本棚の表示', bootShelf, '#toggle-display', '#display-popover', '#current-bookshelf-title'],
    ['本を選択している時の「本棚に追加」', bootBulk, '#bulk-add-shelf', '#bulk-shelf-popover', '#current-bookshelf-title'],
    ['記事の行の ⋯', bootList, '#art-list .pp-row-more', '#art-row-menu', '#publish-pages-modal .modal-header h2'],
    ['記事の ⋯', bootEditor, '#art-more-btn', '#art-more-menu', '#art-needs'],
    ['記事のブロックの ⋯', bootEditor, 'IFRAME .art-cv-more', '#art-blk-menu', '#art-needs', true],
    ['本の引き出しの本棚の選び', bootDrawer, '#art-drawer-shelf-btn', '#art-drawer-shelf-popover', '#art-drawer h3'],
    ['文章の道具の列の「見出し」', bootText, '#art-blocks button.mde-heading-btn', '.mde-heading-menu', '#art-fs-title'],
    ['文章の道具の列の「表」', bootText, '#art-blocks button.mde-table-btn', '.mde-table-menu', '#art-fs-title'],
];
const opener = (page, sel) => (sel.startsWith('IFRAME ') ? canvas(page).locator(sel.slice(7)).first() : page.locator(sel).filter({ visible: true }).first());

for (const [name, setup, openSel, menuSel, spotSel, reopens] of MENUS) {
    test(`${name}：外の押す物でない所をタップすると閉じる`, async ({ page }) => {
        await setup(page);
        const menu = page.locator(menuSel);
        await opener(page, openSel).tap();
        await expect(menu).toBeVisible();
        await page.locator(spotSel).filter({ visible: true }).first().tap();
        await expect(menu).toBeHidden();
    });
    test(`${name}：開くボタンをもう一度押すと、${reopens ? '閉じて開き直す' : '閉じて、開き直さない'}`, async ({ page }) => {
        await setup(page);
        const menu = page.locator(menuSel), btn = opener(page, openSel);
        await btn.tap();
        await expect(menu).toBeVisible();
        await btn.tap({ force: true });
        if (!reopens) await expect(menu).toBeHidden();
        await page.waitForTimeout(500); // 遅れて開き直す・遅れて閉じる事が起きないのを見る
        if (reopens) await expect(menu).toBeVisible(); else await expect(menu).toBeHidden();
    });
}

for (const [name, setup, openSel, menuSel, itemSel, opened] of [
    ['左の列の ＋ の「本棚を追加」', bootLeft, '#sidebar-add-bookshelf', '#sidebar-add-menu', '[data-act="shelf"]', (page) => page.locator('#shelves-page .shelf-editor')],
    ['ホームの … の「ウィジェットを追加」', boot, '#dashboard-home-menu-btn', '#dashboard-home-menu', '#dashboard-menu-add', (page) => page.getByRole('dialog', { name: 'ウィジェットを追加' })],
    ['記事の ⋯ の「削除」', bootEditor, '#art-more-btn', '#art-more-menu', '#art-del', (page) => page.locator('.cfm-box')],
]) {
    test(`${name}を押すと、メニューが閉じて、その面が開く`, async ({ page }) => {
        await setup(page);
        await opener(page, openSel).tap();
        const menu = page.locator(menuSel);
        await expect(menu).toBeVisible();
        await menu.locator(itemSel).tap();
        await expect(menu).toBeHidden();
        await expect(opened(page)).toBeVisible();
    });
}

test('記事のブロックの ⋯：記事の絵の余白をタップしても閉じる', async ({ page }) => {
    await bootEditor(page);
    const menu = page.locator('#art-blk-menu');
    await opener(page, 'IFRAME .art-cv-more').tap();
    await expect(menu).toBeVisible();
    await canvas(page).locator('.art-cv-ins').first().tap({ position: { x: 4, y: 4 } });
    await expect(menu).toBeHidden();
});

test('指を動かした時・長く押した時・スクロールになった時は閉じない／メニューの中の余白では閉じない', async ({ page }) => {
    await bootLeft(page);
    await page.locator('#sidebar-add-bookshelf').tap();
    const menu = page.locator('#sidebar-add-menu');
    await expect(menu).toBeVisible();
    const send = (sel, list) => page.evaluate(async ([s, evs]) => {
        const el = document.querySelector(s), r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        for (const [type, dy, wait] of evs) {
            if (wait) await new Promise((ok) => setTimeout(ok, wait));
            el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y + dy }));
        }
    }, [sel, list]);
    await send(NAV_TITLE, [['pointerdown', 0], ['pointermove', 40], ['pointerup', 40]]);          // 動かした
    await send(NAV_TITLE, [['pointerdown', 0], ['pointerup', 0, 650]]);                             // 長く押した
    await send(NAV_TITLE, [['pointerdown', 0], ['pointercancel', 0]]);                              // スクロールになった
    await send('#sidebar-add-menu', [['pointerdown', 0], ['pointerup', 0]]);                        // メニューの中の余白
    await page.waitForTimeout(500);
    await expect(menu).toBeVisible();
    await send(NAV_TITLE, [['pointerdown', 0], ['pointerup', 0]]);                                  // 同じ送り方のタップなら閉じる (上の4つが空振りでない事)
    await expect(menu).toHaveCount(0);
});

test('外の行を押すと、メニューが閉じて、行の動きは1回だけ', async ({ page }) => {
    await bootLeft(page);
    await page.locator('#sidebar-add-bookshelf').tap();
    await expect(page.locator('#sidebar-add-menu')).toBeVisible();
    await page.evaluate(() => { window.n1115 = 0; document.querySelector('#sidebar-section-app .sidebar-nav-item').addEventListener('click', () => { window.n1115++; }); });
    await page.locator('#sidebar-section-app .sidebar-nav-item').first().tap();
    await expect(page.locator('#sidebar-add-menu')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.n1115)).toBe(1);
});
