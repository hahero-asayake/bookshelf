// イシュー#1186 (設計書24 の P-4): 本棚管理で行を押して編集の欄を開いた時、欄の全体が見える所まで送る。欄が入らない高さの時は、
// 押した行の上端が入れ物の一番上に来る所で止める。頭の保存の状態の字は「保存済み」。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { waitForAppLoaded } from './helpers/app-misc.js';

const read = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const B = [1, 2, 3, 4, 5].map((i) => `B00000000${i}`);
const COUNT = 30; // どの幅でも、一覧が画面より長くなる数
const LAST = `棚${COUNT}`;

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`本棚管理の行を押した時の送り 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        const row = (page, name) => page.locator('#shelves-page .shelf-row').filter({ has: page.locator(`.shelf-name b:text-is("${name}")`) });
        const editor = (page) => page.locator('#shelves-page .shelf-editor');
        // 入れ物の上端・下端から見た、押した行と編集の欄の位置 (px)
        const place = async (page, name) => {
            const [view, r, e] = await Promise.all([page.locator('#shelves-page-body'), row(page, name), editor(page)].map((l) => l.boundingBox()));
            return { rowTop: r.y - view.y, rest: view.y + view.height - (e.y + e.height), room: view.height - r.height - e.height };
        };
        const trail = (page) => page.evaluate(() => ({ length: history.length, faces: (history.state?.nav?.faces || []).map((f) => f.id), hash: location.hash }));
        const scrollTop = (page) => page.locator('#shelves-page-body').evaluate((el) => el.scrollTop);

        async function openPage(page) {
            const ud = JSON.parse(read('fixture-userdata.json'));
            ud.bookshelves = [ud.bookshelves[0], ...Array.from({ length: COUNT }, (_, i) => ({ id: `s${i + 1}`, internalId: `s${i + 1}iid`, name: `棚${i + 1}`, iconName: 'library', description: '', parent: 'fixall001', books: [B[0]], notes: {}, isSpecial: false }))];
            ud.bookOrder = { all: B };
            await page.addInitScript(([u, l]) => {
                if (sessionStorage.getItem('s1186r')) return;
                sessionStorage.setItem('s1186r', '1');
                localStorage.setItem('virtualBookshelf_userData', u);
                localStorage.setItem('virtualBookshelf_library', l);
                localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
            }, [JSON.stringify(ud), read('fixture-library.json')]);
            await page.goto('index.html#/home');
            await waitForAppLoaded(page);
            if (phone) await page.locator('[data-mobile-nav="shelves"]').click();
            await page.locator('#sidebar-manage-bookshelves').click();
            await expect(row(page, LAST)).toBeAttached();
        }
        async function press(page, name) {
            await row(page, name).locator('.shelf-name').click();
            await expect(row(page, name).locator('.shelf-name')).toHaveAttribute('aria-expanded', 'true');
            await expect(editor(page)).toBeVisible();
        }

        test('一番下の行を押すと、編集の欄の下の端まで見える。押した行も見えたまま', async ({ page }) => {
            await openPage(page);
            await press(page, LAST);
            const p = await place(page, LAST);
            expect(p.room, '見本の前提: 行と欄が入れ物に収まる高さ').toBeGreaterThan(0);
            expect(p.rest, '編集の欄の下端').toBeGreaterThanOrEqual(-1);
            expect(p.rowTop, '押した行の上端').toBeGreaterThanOrEqual(-1);
            await expect(row(page, LAST).locator('.shelf-name')).toBeFocused();
        });

        test('欄が入らない高さの時は、押した行の上端が一番上に来る所で止まる', async ({ page }) => {
            await openPage(page);
            await page.setViewportSize({ width, height: phone ? 500 : 320 });
            await press(page, LAST);
            const p = await place(page, LAST);
            expect(p.room, '見本の前提: 行と欄が入れ物に収まらない高さ').toBeLessThan(0);
            expect(Math.abs(p.rowTop), '押した行の上端と、入れ物の上端の差').toBeLessThanOrEqual(1);
        });

        test('一番上の行を押した時は、送らない (もう全体が見えている)', async ({ page }) => {
            await openPage(page);
            await press(page, 'すべての本');
            expect(await scrollTop(page)).toBe(0);
        });

        test('もう一度押して閉じると、行は見えたまま・履歴の段は増えない。「戻る」1回で前の画面へ', async ({ page }) => {
            await openPage(page);
            await expect.poll(async () => (await trail(page)).hash).toBe('#/shelves');
            const before = await trail(page);
            await press(page, LAST);
            expect(await trail(page)).toEqual(before);
            await row(page, LAST).locator('.shelf-name').click();
            await expect(editor(page)).toHaveCount(0);
            expect(await trail(page)).toEqual(before);
            await expect(row(page, LAST)).toBeInViewport({ ratio: 1 });
            await expect(row(page, LAST).locator('.shelf-name')).toBeFocused();
            await page.goBack();
            await expect(page.locator('#shelves-page')).toBeHidden();
        });

        test('頭の保存の状態の字は「保存済み」', async ({ page }) => {
            await openPage(page);
            await expect(page.locator('#shelves-save-state')).toHaveText(/^保存済み( \d{1,2}:\d{2})?$/);
        });
    });
}
