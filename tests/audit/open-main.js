// ホーム・本棚の画面まわり (空の状態・ポップオーバー・メニュー・バナー) の開き方 (書き方は open.js の冒頭を参照)。
import { expect } from '@playwright/test';
import { openDrawer } from '../e2e/helpers/nav.js';

// ヘッダーのポップオーバー: 本棚の画面で、開くボタンを押す
const headerPopover = (btnId, popId) => ({
    after: 'shelf',
    root: `#${popId}`,
    open: async (page) => {
        await page.locator(`#${btnId}`).click();
        await expect(page.locator(`#${popId}`)).toBeVisible();
    },
});

// 左ナビが畳まれている幅 (下部ナビに「本棚」が出る幅) は、先にドロワーを開く
async function showSidebar(page) {
    if (!(await page.locator('[data-mobile-nav="shelves"]').isVisible())) return;
    await openDrawer(page);
    await expect(page.locator('body')).toHaveClass(/drawer-open/);
}

export const OPENERS_MAIN = {
    'home-empty': {
        boot: { data: 'empty' },
        root: '#dashboard-welcome',
        open: async (page) => { await expect(page.locator('#dashboard-welcome')).toBeVisible(); },
    },
    // イシュー#1154: 箱の字とボタンは端末で変わり、「ホーム画面に追加」の1行は iPhone のブラウザだけに出る。起動の時に UA で決まるので、
    // iPhone の UA で起動する (boot の ua)。タッチの端末でだけ回す
    'home-empty-phone': {
        boot: { data: 'empty', ua: 'ios' },
        root: '#dashboard-welcome .dw-a2hs',
        applies: (page) => page.evaluate(() => navigator.maxTouchPoints > 0),
        open: async (page) => { await expect(page.locator('#dashboard-welcome .dw-a2hs')).toBeVisible(); },
    },
    'shelf-empty': {
        boot: { data: 'empty' },
        root: '.bookshelf-empty',
        open: async (page) => {
            await showSidebar(page);
            // 本が0冊のデータにある本棚は1つだけ
            await page.locator('#sidebar-bookshelf-tree .tree-node').first().click();
        },
    },
    'shelf-own-empty': { // イシュー#1129: 蔵書は在って、この本棚だけ0冊。頭のボタンが押せない形で、理由の字が出る
        root: '#view-bookshelf',
        open: async (page) => {
            await page.evaluate(() => {
                const bs = window.bookshelf;
                bs.switchBookshelf(bs.bookshelfManager.create({ slug: 'audit-empty', name: '監査の0冊の本棚' }).id);
            });
            await expect(page.locator('#bookshelf .bookshelf-empty')).toBeVisible();
            await expect(page.locator('#shelf-empty-note')).toBeVisible();
        },
    },
    'shelf-more-menu': { // イシュー#1129: 自分で作った本棚の「…」(中身が一番多い形)
        after: 'shelf',
        root: '#shelf-more-menu',
        open: async (page) => { await page.locator('#shelf-more').click(); },
    },
    'bd-section-menu': { // イシュー#1212: 本の情報を編集している間だけ、節のつまみから開く
        after: 'book-detail',
        root: '#bd-section-menu',
        open: async (page) => {
            await page.locator('#app-detail .edit-mode-btn').click();
            await page.locator('#bd-sections .bd-grip').first().click();
        },
    },
    'shelf-tree-menu': {
        root: '#tree-node-menu',
        open: async (page, ctx) => {
            await showSidebar(page);
            const tree = page.locator('#sidebar-bookshelf-tree');
            const node = tree.locator(`.tree-node[data-bookshelf-id="${ctx.anchors.shelfId}"]`);
            // 親の段が畳まれていて見えない時は、閉じている段を上から順に開く
            for (let k = 0; k < 4 && !(await node.isVisible()); k++) {
                await tree.locator('.tree-node[aria-expanded="false"] .tree-toggle').first().click();
            }
            await node.locator('.tree-more').click();
        },
    },
    // イシュー#1111: 左の列の「＋」(本棚を追加／本を取り込む／本を手動で追加)
    'sidebar-add-menu': {
        root: '#sidebar-add-menu',
        open: async (page) => {
            await showSidebar(page);
            await page.locator('#sidebar-add-bookshelf').click();
        },
    },
    'popover-filter': headerPopover('toggle-filter', 'filter-popover'),
    'popover-display': headerPopover('toggle-display', 'display-popover'),
    'popover-search': headerPopover('toggle-search', 'search-popover'),
    // イシュー#926 Q2=案ア: ホームの見出し横の「…」(中に「ウィジェットを追加」「最初の並びに戻す」)
    'home-menu': {
        root: '#dashboard-home-menu',
        open: async (page) => { await page.locator('#dashboard-home-menu-btn').click(); },
    },
    // イシュー#926 Q3=案Y: カードの「…」(設定／後ろに追加／外す)
    'widget-op-menu': {
        root: '#widget-op-menu',
        open: async (page) => { await page.locator('#dashboard-grid .dashboard-widget .widget-menu-btn').first().click(); },
    },
    'widget-picker': {
        after: 'home-edit',
        root: '#widget-picker-overlay',
        open: async (page) => { await page.locator('#dashboard-add-widget').click(); },
    },
    'shelf-cond': { // イシュー#1127: 検索と絞り込みを効かせて、頭の下に条件の帯が出ている状態
        after: 'shelf',
        root: '#shelf-cond',
        open: async (page) => {
            await page.locator('#toggle-search').click();
            await page.locator('#search-input').fill('の');
            await page.keyboard.press('Escape');
            await page.locator('#toggle-filter').click();
            await page.locator('#rating-seg .rseg[data-rating="0"]').click();
            await page.locator('#rating-seg .rseg[data-rating="4"]').click();
            await page.keyboard.press('Escape');
            await expect(page.locator('#filter-popover')).toBeHidden();
            await expect(page.locator('#shelf-cond .sc-tag').first()).toBeVisible();
        },
    },
    'bulk-bar': { // イシュー#1125: 本を選択している状態
        after: 'shelf',
        root: '#bulk-bar',
        open: async (page) => { await page.locator('#toggle-select-mode').click(); },
    },
    'bulk-shelf-popover': {
        after: 'shelf',
        root: '#bulk-shelf-popover',
        open: async (page, ctx) => {
            await page.locator('#toggle-select-mode').click();
            await expect(page.locator('body')).toHaveClass(/select-mode/);
            await page.locator(`#bookshelf .book-item[data-asin="${ctx.anchors.asin}"]`).first().click();
            await expect(page.locator('#bulk-bar')).toBeVisible();
            await page.locator('#bulk-add-shelf').click();
        },
    },
};
