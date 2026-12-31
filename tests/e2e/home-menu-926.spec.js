// イシュー#926 Q2=案ア: ホームの見出し横の入口は「…」1つ。中に「ウィジェットを追加」「最初の並びに戻す」。
// 3つの幅で、人と同じ押し方 (押す・Esc・枠外) で開閉・フォーカスの戻り・1行に収まる事・戻る・戻す→確認→元に戻すを確かめる。
import { test, expect } from './helpers/test-base.js';
import { mockSyncRouteAndMobileCompat } from './helpers/app-misc.js';

const BOOKS = [['B0FIX00001', '見本の本', '著者A']];
const library = {
    books: BOOKS.map(([asin, title, authors], i) => ({ asin, title, authors, acquiredTime: 1727000000000 + i, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1727000000000 })),
    metadata: { lastImportDate: 1727000000000, totalBooks: 1 },
};
const userData = {
    bookshelves: [
        { id: 'all', name: 'すべての本', books: [BOOKS[0][0]], isSpecial: true, internalId: 'all' },
        { id: 'novel', name: '小説', books: [BOOKS[0][0]], isSpecial: false, internalId: 'novel', parent: null },
    ],
    notes: {}, settings: {}, bookOrder: {}, stats: {}, version: 2,
};

const WIDTHS = [
    { name: '1280', width: 1280, height: 900 },
    { name: '820', width: 820, height: 1000, touch: true },
    { name: '390', width: 390, height: 844, touch: true },
];

async function bootApp(page) {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        if (/\[pluginLoader\] .+ 読み込み失敗/.test(msg.text())) return;
        errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('hm926-booted')) return;
        sessionStorage.setItem('hm926-booted', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        if (!('showDirectoryPicker' in window)) window.showDirectoryPicker = () => {};
    }, [JSON.stringify(userData), JSON.stringify(library)]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await mockSyncRouteAndMobileCompat(page);
    await page.waitForSelector('#dashboard-grid .dashboard-widget');
    const vw = page.viewportSize().width;
    if (vw <= 900 && await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(vw - 8, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
        await expect(page.locator('#app-sidebar')).not.toBeInViewport({ ratio: 0.01 }); // 滑って消える間は画面の左に重なる
    }
    return errors;
}

const btn = (page) => page.locator('#dashboard-home-menu-btn');
const menu = (page) => page.locator('#dashboard-home-menu');
// 種類の並び (uid の末尾 #N は並び直しで付け直されるので外す)
const ids = (page) => page.locator('#dashboard-grid .dashboard-widget').evaluateAll(els => els.map(e => e.dataset.widgetId.replace(/#\d+$/, '')));
const uids = (page) => page.locator('#dashboard-grid .dashboard-widget').evaluateAll(els => els.map(e => e.dataset.widgetId));

for (const W of WIDTHS) {
    test.describe(`ホームの見出し横の「…」 ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, ...(W.touch ? { hasTouch: true } : {}) });

        test(`${W.name}: 入口は「…」1つで、見出しと同じ1行・右端はカードの並びの右端`, async ({ page }) => {
            const errors = await bootApp(page);
            await expect(page.locator('.dashboard-toolbar-actions button')).toHaveCount(1);
            await expect(btn(page)).toHaveAttribute('aria-haspopup', 'menu');
            await expect(btn(page)).toHaveAttribute('aria-expanded', 'false');
            const r = await page.evaluate(() => {
                const t = document.querySelector('.dashboard-title').getBoundingClientRect();
                const b = document.getElementById('dashboard-home-menu-btn').getBoundingClientRect();
                const g = document.getElementById('dashboard-grid').getBoundingClientRect();
                return { tTop: t.top, tBottom: t.bottom, bTop: b.top, bBottom: b.bottom, bRight: b.right, gRight: g.right, bH: b.height };
            });
            // 1行 = ボタンと見出しの縦の範囲が重なる
            expect(r.bTop).toBeLessThan(r.tBottom);
            expect(r.bBottom).toBeGreaterThan(r.tTop);
            expect(Math.abs(r.bRight - r.gRight)).toBeLessThanOrEqual(1);
            if (W.width <= 900) expect(r.bH).toBeGreaterThanOrEqual(44);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 押すと開き、Esc で閉じてフォーカスが「…」へ戻る`, async ({ page }) => {
            const errors = await bootApp(page);
            await btn(page).click();
            await expect(menu(page)).toBeVisible();
            await expect(menu(page)).toHaveAttribute('role', 'menu');
            await expect(menu(page).getByRole('menuitem')).toHaveText(['ウィジェットを追加', '最初の並びに戻す']);
            await expect(btn(page)).toHaveAttribute('aria-expanded', 'true');
            await expect(page.locator('#dashboard-menu-add')).toBeFocused();
            if (W.width <= 900) {
                const h = await page.locator('#dashboard-menu-add').evaluate(e => e.getBoundingClientRect().height);
                expect(h).toBeGreaterThanOrEqual(44);
            }
            // メニューは画面からはみ出さない
            const m = await menu(page).evaluate(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, vw: innerWidth }; });
            expect(m.l).toBeGreaterThanOrEqual(0);
            expect(m.r).toBeLessThanOrEqual(m.vw);
            await page.keyboard.press('Escape');
            await expect(menu(page)).toHaveCount(0);
            await expect(btn(page)).toBeFocused();
            await expect(btn(page)).toHaveAttribute('aria-expanded', 'false');
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 枠の外を押すと閉じ、もう一度「…」を押しても閉じる`, async ({ page }) => {
            const errors = await bootApp(page);
            await btn(page).click();
            await expect(menu(page)).toBeVisible();
            const g = await page.locator('#dashboard-grid').boundingBox();
            await page.mouse.click(g.x + 4, g.y + g.height - 4);
            await expect(menu(page)).toHaveCount(0);
            await btn(page).click();
            await expect(menu(page)).toBeVisible();
            await btn(page).click();
            await expect(menu(page)).toHaveCount(0);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 「ウィジェットを追加」はメニューを閉じてから追加の面を開く`, async ({ page }) => {
            const errors = await bootApp(page);
            await btn(page).click();
            await page.locator('#dashboard-menu-add').click();
            await expect(menu(page)).toHaveCount(0);
            await expect(page.getByRole('dialog', { name: 'ウィジェットを追加' })).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.getByRole('dialog', { name: 'ウィジェットを追加' })).toBeHidden();
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 「最初の並びに戻す」は確認を1回出し、戻した後に「元に戻す」で1段戻せる`, async ({ page }) => {
            const errors = await bootApp(page);
            const before = await ids(page);
            // 1つ外して並びを変える (カードの「…」→ 外す)
            const first = (await uids(page))[0];
            await page.locator(`#dashboard-grid .dashboard-widget[data-widget-id="${first}"] .widget-menu-btn`).click();
            await page.locator('#widget-op-menu .widget-remove-btn').click();
            await expect.poll(() => ids(page)).toEqual(before.slice(1));
            // 取り消すと何も変わらない
            await btn(page).click();
            await page.locator('#dashboard-menu-reset').click();
            await expect(page.locator('.cfm-title')).toHaveText('ホームを最初の並びに戻しますか？');
            await page.locator('.cfm-cancel').click();
            expect(await ids(page)).toEqual(before.slice(1));
            // 戻す → 元に戻す
            await btn(page).click();
            await page.locator('#dashboard-menu-reset').click();
            await page.locator('.cfm-ok').click();
            await expect.poll(async () => (await ids(page)).length).toBe(before.length);
            await page.locator('.toast-action', { hasText: '元に戻す' }).last().click();
            await expect.poll(() => ids(page)).toEqual(before.slice(1));
            expect(errors).toEqual([]);
        });
    });
}

test.describe('ホームの見出し横の「…」 戻る (390)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('「…」から開いた「ウィジェットを追加」の面は、戻ると面だけが閉じ、URL はホームのまま', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => { location.hash = '#/bookshelf/novel'; });
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/bookshelf/novel');
        await page.evaluate(() => { location.hash = '#'; });
        await expect(page.locator('#dashboard')).toBeVisible();
        const url = page.url();
        await btn(page).click();
        await page.locator('#dashboard-menu-add').click();
        await expect(page.getByRole('dialog', { name: 'ウィジェットを追加' })).toBeVisible();
        await page.goBack();
        await expect(page.getByRole('dialog', { name: 'ウィジェットを追加' })).toBeHidden();
        await expect(page.locator('#dashboard')).toBeVisible();
        expect(page.url()).toBe(url);
        expect(errors).toEqual([]);
    });
});
