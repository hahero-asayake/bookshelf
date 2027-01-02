// 1冊を本棚から外す・除外する・読了日を消す・キーで★を外す、の4つに［元に戻す］が出て、操作の前の姿の全部が戻る (イシュー#1215)。
// 編集中に外しても詳細と打った字が残る事と、ASIN を打ったまま除外した時に確かめの箱が先に出る事も見る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';

const USERDATA = JSON.parse(readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8'));
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const ASIN = 'B000000002';
const TITLE = 'フィクスチャの本 2';
USERDATA.notes[ASIN] = { memo: '元のひとこと', rating: 5, ratedAt: '2026-05-05T03:00:00.000Z', hasDetailMemo: true };
// 子の本棚にも、並びの真ん中に入れておく
USERDATA.bookshelves.push({ id: 'child', internalId: 'child01', name: '子の本棚', iconName: 'library', description: '', parent: 'fixshelf01', isPublic: false, books: ['B000000003', ASIN, 'B000000001'], notes: {}, createdAt: '2026-06-12T00:00:00.000Z' });
USERDATA.bookOrder.child = ['B000000003', ASIN, 'B000000001'];
const withReadDate = structuredClone(USERDATA);
withReadDate.notes[ASIN].readDate = '2026-05-01';

const pane = (page) => page.locator('#book-detail-pane');
const undo = (page) => page.locator('.toast').getByRole('button', { name: '元に戻す' });
const ok = (page) => page.locator('.cfm-ok').last();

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
}
const edit = (page) => page.locator('#app-detail .edit-mode-btn').click();
// 操作で変わり得る物の全部: 本の記録・本棚ごとの本と並び・除外・蔵書の順
const shape = (page) => page.evaluate((asin) => {
    const { userData: u, bookManager } = window.bookshelf;
    return {
        note: u.notes[asin],
        shelves: u.bookshelves.map((s) => [s.id, [...s.books]]),
        order: Object.fromEntries(Object.entries(u.bookOrder).map(([k, v]) => [k, [...v]])),
        exclusions: [...((u._storage || {}).exclusions || [])],
        library: bookManager.library.books.map((b) => b.asin),
    };
}, ASIN);

const OPS = {
    外す: async (page) => { await edit(page); await pane(page).locator('.remove-from-bookshelf').first().click(); await ok(page).click(); },
    除外: async (page) => { await edit(page); await pane(page).locator('.exclude-btn').click(); await ok(page).click(); },
    読了日を消す: async (page) => {
        await pane(page).locator('.bd-readdate-edit').click();
        await pane(page).locator('.bd-readdate-clear').click();
    },
    'キーで★を外す': async (page) => {
        await pane(page).locator('.star-rating').focus();
        for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
    },
};

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test.describe(`幅${width}`, () => {
        test.use({ viewport: { width, height }, hasTouch: width === 390 });

        for (const [name, run] of Object.entries(OPS)) {
            test(`${name}: ［元に戻す］で前の姿の全部が戻る`, async ({ page }) => {
                await boot(page, name === '読了日を消す' ? withReadDate : USERDATA);
                const before = await shape(page);
                await run(page);
                await expect.poll(async () => JSON.stringify(await shape(page))).not.toBe(JSON.stringify(before));
                await expect(undo(page)).toBeVisible();
                await undo(page).click();
                await expect.poll(() => shape(page)).toEqual(before);
            });
        }

        test('編集中に外しても、詳細と打った字が残る', async ({ page }) => {
            await boot(page);
            await edit(page);
            await pane(page).locator('.edit-original-asin').fill('B0NEW12345');
            await pane(page).locator('.remove-from-bookshelf').first().click();
            await ok(page).click();
            await expect.poll(async () => (await shape(page)).shelves.find(([id]) => id === 'fixshelf')[1]).not.toContain(ASIN);
            await expect(page.locator('.toast').filter({ hasText: TITLE })).toBeVisible();
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expect(pane(page).locator('.edit-original-asin')).toHaveValue('B0NEW12345');
        });

        test('ASIN を打ったまま除外すると、先に ASIN の確かめの箱が出る', async ({ page }) => {
            await boot(page);
            await edit(page);
            await pane(page).locator('.edit-original-asin').fill('B0NEW12345');
            await pane(page).locator('.exclude-btn').click();
            await expect(page.locator('.cfm-overlay').last()).toContainText('ASIN の変更を保存しますか？');
            expect((await shape(page)).exclusions).toEqual([]);
        });
    });
}
