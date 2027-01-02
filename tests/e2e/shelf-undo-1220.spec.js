// 本棚を消す・まとめて外す・まとめて除外、の3つに［元に戻す］が出て、操作の前の姿の全部が戻る。読み直した後も同じ (イシュー#1220)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { pressAddShelf } from './helpers/add-shelf.js';
import { addByDetailPicker } from './helpers/shelf-picker.js';
import { leaveShelves } from './helpers/shelves-page.js';
import { undo, star, openDetail, keepToastForTest, shelfOps } from './helpers/undo-stores.js';

const USERDATA = JSON.parse(readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8'));
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const [B1, B2, B3, B4, B5] = [1, 2, 3, 4, 5].map((n) => `B00000000${n}`);
const shelf = (id, name, parent, books, more = {}) => ({ id, internalId: `id-${id}`, name, iconName: 'library', description: '', parent, appliedPlugins: [], isPublic: false, books, notes: {}, createdAt: '2026-06-12T00:00:00.000Z', ...more });
// 消す本棚 (kesu) は一覧の真ん中。親 (ue) が在り、子と孫が在る。並び (bookOrder) は books と違う順
USERDATA.bookshelves = [
    USERDATA.bookshelves[0],
    shelf('mae', '前の本棚', 'fixall001', [B1]),
    shelf('ue', '上の本棚', 'fixall001', [B1, B2, B3, B4]),
    shelf('kesu', '消す本棚', 'id-ue', [B1, B2, B3], { iconName: 'star', description: '本棚の説明', isPublic: true, appliedPlugins: ['plugin-x'], notes: { [B1]: { memo: '本棚のメモ' } }, lastUpdated: '2026-07-01T00:00:00.000Z', unknownKey: { x: 1 } }),
    shelf('ko', '子の本棚', 'id-kesu', [B3, B2, B1], { iconName: 'heart' }),
    shelf('mago', '孫の本棚', 'id-ko', [B2]),
    shelf('ato', '後の本棚', 'fixall001', [B5]),
];
USERDATA.bookOrder = { all: [B5, B1, B4, B2, B3], ue: [B4, B3, B2, B1], kesu: [B3, B1, B2], ko: [B2, B3, B1], mago: [B2] };
USERDATA.notes[B2] = { memo: '元のひとこと', rating: 5, ratedAt: '2026-05-05T03:00:00.000Z' };
const OPS = shelfOps('kesu', [B1, B2]);

async function boot(page) {
    await keepToastForTest(page);
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(USERDATA), LIBRARY]);
    await page.goto('index.html');
    await ready(page);
}
async function ready(page) {
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    // 保存先につながない起動では、本→本棚の逆引きが作られない (この仕事の前から)。前と後を比べるために作っておく
    await page.evaluate(() => { window.__keepToast = true; window.bookshelf.bookshelfManager.rebuildReverseIndex(); });
}
/** 3つの操作で変わり得る物の全部。本棚は、持っている欄の全部と、一覧の順 */
const shape = (page) => page.evaluate(() => {
    const { userData: u, bookManager, bookshelfManager: m, books } = window.bookshelf;
    return structuredClone({
        shelves: u.bookshelves, order: u.bookOrder, notes: u.notes, exclusions: u._storage?.exclusions || [],
        library: bookManager.library.books.map((b) => b.asin), shown: books.map((b) => b.asin),
        links: Object.fromEntries(bookManager.library.books.map((b) => [b.asin, m.getBookshelvesForBook(b.asin).map((s) => s.id).sort()])),
    });
});
const ids = (s) => s.shelves.map((x) => x.id);
const booksOf = (s, id) => s.shelves.find((x) => x.id === id)?.books;
const changed = (page, before) => expect.poll(async () => JSON.stringify(await shape(page))).not.toBe(JSON.stringify(before));

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test.describe(`幅${width}`, () => {
        test.use({ viewport: { width, height }, hasTouch: width === 390, actionTimeout: 8_000 });

        for (const [name, run] of Object.entries(OPS)) {
            test(`${name}: ［元に戻す］で前の姿の全部が戻り、読み直した後も同じ`, async ({ page }) => {
                await boot(page);
                const before = await shape(page);
                await run(page);
                await changed(page, before);
                await undo(page).click();
                await expect.poll(() => shape(page)).toEqual(before);
                await page.reload();
                await ready(page);
                expect(await shape(page)).toEqual(before);
            });
        }

        test('消した後に付けた★・足した本・作った本棚が残る', async ({ page }) => {
            await boot(page);
            const before = await shape(page);
            await OPS.本棚を消す(page);
            await openDetail(page, B5);
            await star(page, 2);
            await page.locator('#app-detail .edit-mode-btn').click();
            await addByDetailPicker(page, 'ue');
            await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
            await expect(page.locator('#book-detail-pane .bd-title')).toBeHidden();
            if (width === 390) await page.locator('[data-mobile-nav="shelves"]').click();
            await pressAddShelf(page);
            await leaveShelves(page);
            const made = (await shape(page)).shelves.at(-1);
            expect(made.name).toBe('新しい本棚');
            await undo(page).click();
            await expect.poll(async () => ids(await shape(page))).toEqual([...ids(before), made.id]);
            const now = await shape(page);
            expect(now.notes[B5].rating).toBe(2);
            expect(booksOf(now, 'ue')).toEqual([...booksOf(before, 'ue'), B5]);
            expect(now.shelves.slice(0, -1).map((s) => (s.id === 'ue' ? 0 : s))).toEqual(before.shelves.map((s) => (s.id === 'ue' ? 0 : s)));
            expect(now.shelves.at(-1)).toEqual(made);
        });

        test('消した後に、別の端末で親の本棚から外した本は、戻した本棚に入らない', async ({ page }) => {
            await boot(page);
            await OPS.本棚を消す(page);
            await expect.poll(async () => ids(await shape(page))).not.toContain('kesu');
            // 別の端末の直しが届いた形 (この画面で外すと、［元に戻す］の知らせがそちらに替わる)
            await page.evaluate((a) => { const b = window.bookshelf; b.bookshelfManager.removeBookFromBookshelf('id-ue', a); b.saveUserData(); }, B1);
            await undo(page).click();
            await expect.poll(async () => ids(await shape(page))).toContain('kesu');
            const now = await shape(page);
            expect(['ue', 'kesu', 'ko', 'mago', 'mae'].map((id) => booksOf(now, id))).toEqual([[B2, B3, B4], [B2, B3], [B3, B2], [B2], [B1]]);
        });

        for (const name of ['まとめて外す', 'まとめて除外']) {
            test(`${name}: 後に足した本と、直した★が残る`, async ({ page }) => {
                await boot(page);
                const before = await shape(page);
                await OPS[name](page);
                await changed(page, before);
                await page.locator('#bulk-end').click();
                await openDetail(page, B4);
                await star(page, 2);
                await page.locator('#app-detail .edit-mode-btn').click();
                await addByDetailPicker(page, 'kesu');
                await undo(page).click();
                await expect.poll(async () => { const s = await shape(page); return [booksOf(s, 'kesu'), s.exclusions]; }).toEqual([[...booksOf(before, 'kesu'), B4], []]);
                const now = await shape(page);
                expect([now.notes[B4].rating, now.notes[B2], now.library]).toEqual([2, before.notes[B2], before.library]);
                expect(booksOf(now, 'ko')).toEqual(booksOf(before, 'ko'));
            });
        }
    });
}
