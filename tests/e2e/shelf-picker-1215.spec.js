// 本の詳細の編集の［本棚に追加］(イシュー#1215): 選択の帯と同じ小窓が開き、押すとすぐ入る (親にも)。子の本棚の窓は開かない。
// Esc・外側・別の本・詳細を閉じる、で小窓が残らない事と、小窓から本棚管理へ移っても打ちかけの ASIN が黙って消えない事も見る。
import { test, expect } from './helpers/test-base.js';
import { detailAdd, shelfPicker } from './helpers/shelf-picker.js';
import { readFileSync } from 'node:fs';

const USERDATA = JSON.parse(readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8'));
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const ASIN = 'B000000002';
const shelf = (id, name, parent = null, books = []) => ({ id, internalId: `${id}-i`, name, iconName: 'library', description: '', parent, isPublic: false, books, notes: {}, createdAt: '2026-06-12T00:00:00.000Z' });
USERDATA.bookshelves.push(shelf('oya', '親の棚'), shelf('naka', '中の棚', 'oya-i'), shelf('ko', '子の棚', 'naka-i'), shelf('have', '入っている棚', null, [ASIN]));
const NO_SHELF = structuredClone(USERDATA);
NO_SHELF.bookshelves = NO_SHELF.bookshelves.filter((b) => b.isSpecial);

const pane = (page) => page.locator('#book-detail-pane');
const item = (page, id) => shelfPicker(page).locator(`[data-bs-internal="${id}-i"]`);
const toast = (page, text) => page.locator('.toast', { hasText: text });
const has = (page, id) => page.evaluate(([s, a]) => window.bookshelf.userData.bookshelves.find((b) => b.id === s).books.includes(a), [id, ASIN]);

async function boot(page, userData = USERDATA) {
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(userData), LIBRARY]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).first().click();
    await expect(pane(page).locator('.bd-title')).toBeVisible();
    await page.locator('#app-detail .edit-mode-btn').click();
    await expect(detailAdd(page)).toBeVisible();
}

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test.describe(`幅${width}`, () => {
        test.use({ viewport: { width, height }, hasTouch: width === 390 });

        test('押すとその本棚と親に入り、子の本棚の窓は開かず、打った字は残る', async ({ page }) => {
            await boot(page);
            expect((await detailAdd(page).boundingBox()).height).toBe(36);
            await expect(pane(page).locator('select')).toHaveCount(await pane(page).locator('.bd-readdate-row select').count());
            await pane(page).locator('input.edit-title').fill('打ちかけの題');
            await detailAdd(page).click();
            // 開いたら中の最初へ。画面の内側に出る
            await expect(shelfPicker(page).locator('button').first()).toBeFocused();
            const box = await shelfPicker(page).boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(8);
            expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
            expect(box.x).toBeGreaterThanOrEqual((await page.locator('#app-detail').boundingBox()).x); // 詳細の列からはみ出さない
            await item(page, 'naka').click();
            await expect(toast(page, '「親の棚 / 中の棚」と親の本棚（親の棚）に追加しました。')).toBeVisible();
            await expect(shelfPicker(page)).toBeHidden();
            await expect(page.locator('#descendants-pick-modal')).toBeHidden();
            expect([await has(page, 'oya'), await has(page, 'naka'), await has(page, 'ko')]).toEqual([true, true, false]);
            await expect(pane(page).locator('.bd-tree-row[data-bookshelf-id="naka"]')).toBeVisible();
            await expect(pane(page).locator('input.edit-title')).toHaveValue('打ちかけの題');
            await expect(detailAdd(page)).toBeFocused();
        });

        test('もう入っている本棚を押すと、字だけが出て何も変わらない', async ({ page }) => {
            await boot(page);
            const before = await page.evaluate(() => JSON.stringify(window.bookshelf.userData.bookshelves));
            await detailAdd(page).click();
            await item(page, 'have').click();
            await expect(toast(page, 'この本は「入っている棚」に入っています。')).toBeVisible();
            expect(await page.evaluate(() => JSON.stringify(window.bookshelf.userData.bookshelves))).toBe(before);
        });

        test('Esc・外側・もう一度押す、は小窓だけを閉じる。別の本へ移る・詳細を閉じると小窓も閉じる', async ({ page }) => {
            await boot(page);
            const open = async () => { await detailAdd(page).click(); await expect(shelfPicker(page)).toBeVisible(); await expect(detailAdd(page)).toHaveAttribute('aria-expanded', 'true'); };
            const kept = async () => {
                await expect(shelfPicker(page)).toBeHidden();
                await expect(detailAdd(page)).toHaveAttribute('aria-expanded', 'false');
                await expect(pane(page).locator('input.edit-title')).toBeVisible();
            };
            await open();
            await page.keyboard.press('Escape');
            await kept();
            await expect(detailAdd(page)).toBeFocused();
            await open();
            await pane(page).locator('.bd-section[data-section="bookshelves"] h3, .bd-section[data-section="bookshelves"] .bd-section-title').first().click();
            await kept();
            await open();
            await detailAdd(page).click();
            await kept();
            await open();
            await page.evaluate(() => window.bookshelf.showBookDetail(window.bookshelf.books.find((b) => b.asin === 'B000000003')));
            await expect(shelfPicker(page)).toBeHidden();
            await page.locator('#app-detail .edit-mode-btn').click();
            await open();
            await page.evaluate(() => window.bookshelf.closeModal());
            await expect(shelfPicker(page)).toBeHidden();
            expect(await page.evaluate(() => window.overlays.stack.length)).toBe(0);
        });

        test('本棚が1つも無い時も［本棚に追加］が出て、小窓の［本棚を追加］から作れる', async ({ page }) => {
            await boot(page, NO_SHELF);
            await detailAdd(page).click();
            await expect(shelfPicker(page)).toContainText('本棚がありません。');
            await page.locator('#bulk-shelf-new').click();
            await expect(shelfPicker(page)).toBeHidden();
            await expect(page.locator('#bookshelf-name')).toBeVisible();
        });

        test('ASIN を打ったまま［本棚を追加］で本棚管理へ移っても、戻ると打った字が残り、詳細を離れる時に確かめの箱が出る', async ({ page }) => {
            await boot(page);
            const asin = pane(page).locator('input.edit-original-asin');
            await asin.fill('B0NEW00001');
            await detailAdd(page).click();
            await page.locator('#bulk-shelf-new').click();
            await page.locator('#bookshelf-name').fill('足した棚');
            await page.locator('#bookshelf-name').press('Enter');
            await page.goBack();
            await expect(page.locator('#shelves-page')).toBeHidden();
            await expect(asin).toHaveValue('B0NEW00001');
            await detailAdd(page).click();
            await shelfPicker(page).locator('[data-bs-internal]', { hasText: '足した棚' }).click();
            await expect(pane(page).locator('.bd-tree-row', { hasText: '足した棚' })).toBeVisible();
            await expect(asin).toHaveValue('B0NEW00001');
            await page.goBack();
            await expect(page.locator('.cfm-overlay')).toContainText('ASIN の変更を保存しますか？');
            await page.locator('.cfm-ok').last().click();
            await expect.poll(() => page.evaluate(() => window.bookshelf.books.map((b) => b.asin))).toContain('B0NEW00001');
        });
    });
}
