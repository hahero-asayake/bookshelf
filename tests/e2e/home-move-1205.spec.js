// イシュー#1205: ホームのウィジェットを動かす時の案内と［やめる］・端で止めた時の送り・表紙と本棚の並びの Tab と矢印 (設計書24 R-3・R-7 の順2)。
import { test, expect } from './helpers/test-base.js';
import { createHomeStore, openHome, savedHome, shownIds } from './helpers/home-stores.js';
import { cardOf, pick, grab } from './helpers/home-ops.js';

test.use({ actionTimeout: 10_000 });
const WIDTHS = [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const BOOKS = Array.from({ length: 60 }, (_, i) => ({ asin: `B0MV${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: '著者', acquiredTime: 1727000000000 + i * 86400000, addedDate: 1727000000000 + i * 86400000, readStatus: 'READ', productImage: '', source: 'fixture' }));
// 本棚は「すべての本」のほかに7つ
const SHELVES = Array.from({ length: 7 }, (_, i) => ({ internalId: `mvshelf0${i + 1}`, slug: `mv-shelf-${i + 1}`, name: `見本の棚 ${i + 1}`, isSpecial: false }));
const SAMPLE = { books: BOOKS, files: {
    'private/bookshelves.json': { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべての本', isSpecial: true }, ...SHELVES] },
    ...Object.fromEntries(SHELVES.map((b, i) => [`private/bookshelves/${b.slug}.json`, { books: BOOKS.slice(i * 5, i * 5 + 5).map((x) => x.asin) }])),
} };
const GUIDE = '移動先を押してください。';
const guide = (page) => page.locator('.toast:not(.toast-out)', { hasText: GUIDE });
const noGuide = (page) => expect(guide(page)).toHaveCount(0, { timeout: 2000 });
const scroller = (page) => page.locator('#view-main');
const top = (page) => scroller(page).evaluate((e) => Math.round(e.scrollTop));
const gripPoint = async (page, id) => { const b = await cardOf(page, id).locator('.widget-grip').boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

for (const W of WIDTHS) {
    test.describe(`ホームの動かし方 ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, hasTouch: W.width <= 900 });

        // ===== 移動先の案内 =====
        const ENDS = {
            '［やめる］': (page) => guide(page).getByRole('button', { name: 'やめる', exact: true }).click(),
            'Esc': (page) => page.keyboard.press('Escape'),
            '置く': (page, ids) => cardOf(page, ids[0]).click({ position: { x: 20, y: 60 } }),
            '同じつまみ': (page, ids) => cardOf(page, ids[1]).locator('.widget-grip').click(),
            'ウィジェットの「…」': (page, ids) => cardOf(page, ids[0]).locator('.widget-menu-btn').click(),
            'ほかの画面へ移る': (page) => (W.width <= 900 ? page.locator('[data-mobile-nav="search"]').click() : page.locator('#sidebar-bookshelf-tree .tree-node').first().click()),
        };
        for (const [how, end] of Object.entries(ENDS)) {
            test(`(1) つまみを押すと案内と［やめる］が出て、${how}で消える`, async ({ page }) => {
                const store = createHomeStore('hub');
                await openHome(page, store);
                const ids = await shownIds(page);
                await pick(page, ids[1]);
                await expect.soft(guide(page), '案内が1つ出る').toHaveCount(1, { timeout: 2000 });
                if (!(await guide(page).count())) return;   // 案内が無い版では、消える道を見る物が無い (上の行で赤になる)
                await expect(guide(page).locator('.toast-message')).toHaveText(GUIDE);
                await expect(guide(page).getByRole('button')).toHaveText(['やめる']);   // × は付けない
                await expect(page.locator('#dashboard-live')).toHaveText(GUIDE);
                await page.waitForTimeout(6500);   // ふつうの知らせの6秒では消えない
                await expect(guide(page)).toHaveCount(1);
                await end(page, ids);
                await noGuide(page);
                if (how !== 'ほかの画面へ移る') await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-picking/);
                if (how !== '置く') { await page.waitForTimeout(1200); expect(await savedHome(store), '並びは変わらない').toBeUndefined(); }
            });
        }
        test('(2) 選んでいる間に、末尾の空きの枠が案内と下のメニューに隠れずに押せる', async ({ page }) => {
            // 末尾の蔵書数の右が空く
            const store = createHomeStore('hub', { home: { widgets: [{ id: 'bookshelf-highlights', span: 12, spanMobile: 'full' }, { id: 'counter-shelves', span: 3, spanMobile: 'half' }, { id: 'reading-stats', span: 12, spanMobile: 'full' }, { id: 'counter-total', span: 3, spanMobile: 'half' }] } });
            await openHome(page, store);
            await pick(page, 'counter-shelves');
            await expect.soft(guide(page)).toHaveCount(1, { timeout: 2000 });
            const hole = page.locator('.widget-hole').last();
            await scroller(page).evaluate((e) => e.scrollTo(0, e.scrollHeight));
            const hit = await hole.evaluate((e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e.contains(t); });
            expect(hit).toBe(true);
        });

        // ===== 端で送る (送りは描く速さで進む。混んだ機械の webkit では1秒に十数px まで落ちるので、待つ上限を長く取る) =====
        test('(3) 引いたまま上の端で止めるとホームが送られ、末尾の物を1回で先頭へ運べる', async ({ page }) => {
            const store = createHomeStore('hub', SAMPLE);
            await openHome(page, store);
            const ids = await shownIds(page), last = ids.at(-1);
            await cardOf(page, last).locator('.widget-grip').evaluate((e) => e.scrollIntoView({ block: 'center' }));
            expect(await top(page)).toBeGreaterThan(200);
            const g = await gripPoint(page, last);
            const edge = (await scroller(page).boundingBox()).y + 30;
            await grab(page, g);
            await page.mouse.move(g.x, edge, { steps: 10 });
            await expect.poll(() => top(page), { timeout: 40_000, message: '先頭まで送られる' }).toBe(0);
            await page.waitForTimeout(150);
            await page.mouse.up();   // 止めたまま離す
            await expect.poll(async () => (await shownIds(page))[0]).toBe(last);
        });
        test('(4) 引いたまま下の端で止めるとホームが送られ、止めたまま離すと見えている所に落ちる', async ({ page }) => {
            const store = createHomeStore('hub', SAMPLE);
            await openHome(page, store);
            const ids = await shownIds(page), first = ids[0];
            const g = await gripPoint(page, first);
            const bottom = W.width <= 900 ? (await page.locator('.mobile-bottom-nav').boundingBox()).y : W.height;
            await grab(page, g);
            await page.mouse.move(g.x, bottom - 30, { steps: 10 });
            const max = () => scroller(page).evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop));
            await expect.poll(max, { timeout: 40_000, message: '終わりまで送られる' }).toBeLessThanOrEqual(1);
            await page.waitForTimeout(150);
            await page.mouse.up();
            await expect.poll(async () => (await shownIds(page)).indexOf(first)).toBeGreaterThanOrEqual(ids.length - 2);
        });

        // ===== Tab と矢印 =====
        test('(5) 表紙の並びと本棚の並びは Tab で1回ずつ止まる (ホームを抜けるまでの数を書く)', async ({ page }) => {
            const store = createHomeStore('hub', SAMPLE);
            await openHome(page, store);
            const n = { all: 0, cover: 0, shelf: 0 };
            await page.locator('#dashboard-home-menu-btn').focus();
            for (let i = 0; i < 130; i++) {
                const at = await page.evaluate(() => { const a = document.activeElement; return { in: !!a?.closest('#dashboard'), cover: !!a?.closest('.widget-book-row'), shelf: !!a?.closest('#widget-bookshelves-grid-host') }; });
                if (!at.in) break;
                n.all++; if (at.cover) n.cover++; if (at.shelf) n.shelf++;
                await page.keyboard.press(test.info().project.name.includes('webkit') ? 'Alt+Tab' : 'Tab');
            }
            test.info().annotations.push({ type: 'Tab の数', description: JSON.stringify(n) });
            console.log(`TAB1205 ${W.name} ${test.info().project.name} ${JSON.stringify(n)}`);
            expect(n.cover).toBe(1);
            expect(n.shelf).toBe(1);
        });
        test('(6) 表紙の並びは左右の矢印で動き、端で止まり、Enter で前と同じ本の詳細が開く', async ({ page }) => {
            const store = createHomeStore('hub', SAMPLE);
            await openHome(page, store);
            const cells = page.locator('.widget-book-row .widget-book-cell');
            await expect(cells).toHaveCount(60);
            await cells.first().focus();
            await page.keyboard.press('ArrowLeft');
            await expect(cells.first()).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await expect(cells.nth(1)).toBeFocused();
            await page.keyboard.press('End');
            await expect(cells.last()).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await expect(cells.last()).toBeFocused();
            await page.keyboard.press('Home');
            await page.keyboard.press('ArrowRight');
            const title = await cells.nth(1).locator('.widget-book-cell-title').textContent();
            await page.keyboard.press('Enter');
            await expect(page.locator('#book-detail-pane')).toContainText(title);
        });
        test('(7) 本棚の並びは矢印で動き、端で止まり、Enter でその本棚が開く', async ({ page }) => {
            const store = createHomeStore('hub', SAMPLE);
            await openHome(page, store);
            const shelves = page.locator('#widget-bookshelves-grid-host .bookshelf-preview');
            const n = await shelves.count();
            expect(n).toBe(8);
            await shelves.first().focus();
            const [fwd, back] = W.width <= 900 ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft'];
            await page.keyboard.press(back);
            await expect(shelves.first()).toBeFocused();
            for (let i = 1; i < n; i++) { await page.keyboard.press(fwd); await expect(shelves.nth(i)).toBeFocused(); }
            await page.keyboard.press(fwd);
            await expect(shelves.last()).toBeFocused();
            const id = await shelves.last().getAttribute('data-bookshelf-id');
            await page.keyboard.press('Enter');
            await expect(page.locator('#dashboard')).toBeHidden();
            await expect(page).toHaveURL(new RegExp(id));
        });
        test('(8) 矢印で動いた後に描き直しても、Tab で同じ本に戻る', async ({ page }) => {
            const store = createHomeStore('hub', SAMPLE);
            await openHome(page, store);
            const cells = page.locator('.widget-book-row .widget-book-cell');
            await cells.first().focus();
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('ArrowRight');
            const asin = await cells.nth(2).getAttribute('data-asin');
            await cardOf(page, 'reading-stats').locator('.widget-grip').focus();
            await page.keyboard.press('ArrowUp');   // 並べ替え = ホームを描き直す
            await expect.poll(async () => (await savedHome(store))?.widgets?.length || 0).toBeGreaterThan(0);
            await expect(page.locator('.widget-book-row .widget-book-cell[tabindex="0"]')).toHaveAttribute('data-asin', asin, { timeout: 3000 });
        });
    });
}
