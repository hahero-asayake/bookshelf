// 本棚を消す・まとめて外す・まとめて除外、の3つに［元に戻す］が出て、操作の前の姿の全部が戻る。読み直した後も同じ (イシュー#1220)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { pressAddShelf } from './helpers/add-shelf.js';
import { addByDetailPicker } from './helpers/shelf-picker.js';
import { leaveShelves, shelfRow, shelvesPage } from './helpers/shelves-page.js';
import { undo, star, openDetail, openShelf, keepToastForTest, shelfOps } from './helpers/undo-stores.js';
import { openDrawer, openCommandPalette } from './helpers/nav.js';
import { canvas, mockArticleStorage, createArticlesAndRenderList, editArtBlockForSetup, getArtBlocks, getArtDraft, openArtSheet } from './helpers/art-editor.js';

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

async function boot(page, { tree = ['fixall001', 'id-ue', 'id-kesu', 'id-ko'], main = {} } = {}) {
    await keepToastForTest(page);
    await page.addInitScript(([u, l, t]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_treeExpanded_v1', t); // 左の列の木の、開いている行
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify({ ...USERDATA, _storage: { ...USERDATA._storage, main } }), LIBRARY, JSON.stringify(tree)]);
    await page.goto('index.html');
    await ready(page);
}
async function ready(page) {
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await expect(page.locator('body')).toHaveClass(/app-view-/); // 起動の行き先が決まってから (先に hash を替えると、起動の側が上書きする事が在る)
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

const cfm = (page) => page.locator('.cfm-overlay');
const title = (page) => page.locator('#current-bookshelf-title');
const node = (page, slug) => page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${slug}"]`);
const ok = async (page) => { await cfm(page).locator('.cfm-ok').click(); await expect(cfm(page)).toHaveCount(0); };
const hash = (page) => page.evaluate(() => location.hash);
async function openManage(page, phone) {
    if (phone) await openDrawer(page);
    await page.locator('#sidebar-manage-bookshelves').click();
    await expect(shelvesPage(page)).toBeVisible();
}
/** 本棚を消す3つの口。確かめの箱が出る所まで */
const DOORS = {
    本棚管理: async (page, slug, phone) => {
        await openManage(page, phone);
        await shelfRow(page, `id-${slug}`).locator('.shelf-more').click();
        await page.locator('#tree-node-menu [data-act="delete"]').click();
    },
    左の列: async (page, slug, phone) => {
        if (phone) await openDrawer(page); else await node(page, slug).hover();
        await node(page, slug).locator('.tree-more').click();
        await page.locator('#tree-node-menu [data-act="delete"]').click();
    },
    '右上の「…」': async (page, slug) => {
        await openShelf(page, slug);
        await page.locator('#shelf-more').click();
        await page.locator('#shelf-more-menu [data-act="shelf-delete"]').click();
    },
};
const BOX = {
    kesu: '本棚「上の本棚 / 消す本棚」を削除しますか？\n\n中の本は削除されません。「すべての本」に残ります。\n\n子の本棚も削除されます：\n・上の本棚 / 消す本棚 / 子の本棚\n・… / 消す本棚 / 子の本棚 / 孫の本棚',
    mae: '本棚「前の本棚」を削除しますか？\n\n中の本は削除されません。「すべての本」に残ります。',
};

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

        for (const [door, press] of Object.entries(DOORS)) {
            test(`消す箱と知らせの字: ${door}`, async ({ page }) => {
                await boot(page);
                for (const [slug, name] of [['kesu', '上の本棚 / 消す本棚'], ['mae', '前の本棚']]) {
                    await press(page, slug, width === 390);
                    await expect(cfm(page).locator('.cfm-title')).toHaveText('本棚を削除');
                    expect(await cfm(page).locator('.cfm-message').textContent()).toBe(BOX[slug]);
                    await expect(cfm(page).getByRole('button')).toHaveText(['キャンセル', '削除する']);
                    await ok(page);
                    await expect(page.locator('.toast')).toHaveCount(1);
                    await expect(page.locator('.toast .toast-message')).toHaveText(`本棚「${name}」を削除しました。`);
                    await expect(undo(page)).toBeVisible();
                    await expect(page.locator('body')).not.toContainText('取り消せません');
                    if (door === '本棚管理') await leaveShelves(page);
                }
            });
        }

        test('まとめて外す・まとめて除外の箱と知らせの字と、知らせのボタンの形', async ({ page }) => {
            await boot(page);
            const BULK = {
                まとめて外す: ['本棚から外す', '選択した2冊を「上の本棚 / 消す本棚」から外しますか？\n\n本自体は削除されません（子の本棚に入っている場合はそこからも外れます）。', '外す', '2冊を「上の本棚 / 消す本棚」から外しました。'],
                まとめて除外: ['すべての本から除外', '選択した2冊を『すべての本』から除外しますか？\n\n取り込み直しても戻りません。\n「除外した本」の画面で元に戻せます。', '除外する', '2冊を除外しました。'],
            };
            for (const [name, [boxTitle, message, label, done]] of Object.entries(BULK)) {
                await OPS[name](page, async () => {
                    await expect(cfm(page).locator('.cfm-title')).toHaveText(boxTitle);
                    expect(await cfm(page).locator('.cfm-message').textContent()).toBe(message);
                    await expect(cfm(page).locator('.cfm-ok')).toHaveText(label);
                });
                await expect(page.locator('.toast .toast-message')).toHaveText(done);
                await expect(page.locator('#bulk-count')).toHaveText(/^0冊/);
                const look = await undo(page).evaluate((b) => { const c = getComputedStyle(b); return [c.borderTopColor, c.fontSize, c.paddingLeft, c.paddingRight, c.borderTopLeftRadius, b.offsetWidth, b.offsetHeight]; });
                expect(look).toEqual(['rgb(125, 133, 148)', '14px', '14px', '14px', '8px', expect.any(Number), 36]);
                expect(Math.abs(look[5] - 86), `ボタンの幅 ${look[5]}`).toBeLessThanOrEqual(1);
                await undo(page).click();
                await page.locator('#bulk-end').click();
            }
        });

        test('開いていた本棚を消して戻すと、その本棚の画面へ戻る。「戻る」で着く所は前と同じ', async ({ page }) => {
            await boot(page);
            await openShelf(page, 'ko');
            await openShelf(page, 'kesu');
            const was = [await title(page).textContent(), await page.evaluate(() => history.length)];
            await page.locator('#shelf-more').click();
            await page.locator('#shelf-more-menu [data-act="shelf-delete"]').click();
            await ok(page);
            await expect.poll(() => hash(page)).toBe('#/bookshelf/all');
            await undo(page).click();
            await expect.poll(() => hash(page)).toBe('#/bookshelf/kesu');
            expect([await title(page).textContent(), await page.evaluate(() => history.length)]).toEqual(was);
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
            await expect(node(page, 'kesu')).toHaveClass(/is-active/);
            await page.goBack();
            await expect.poll(() => hash(page)).toBe('#/bookshelf/ko');
            await expect(title(page)).toContainText('子の本棚');
        });

        test('消した後にホームへ移っていたら、戻しても画面は動かない', async ({ page }) => {
            await boot(page);
            await OPS.本棚を消す(page);
            await page.evaluate(() => { location.hash = ''; });
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await undo(page).click();
            await expect.poll(async () => ids(await shape(page))).toContain('kesu');
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            expect(await hash(page)).toBe('');
        });

        test('本棚管理で消して戻すと、行が元の所に出て、「←」で元の本棚に着く', async ({ page }) => {
            await boot(page);
            await openShelf(page, 'kesu');
            const was = await title(page).textContent();
            await openManage(page, width === 390);
            const rows = () => page.locator('#shelves-page .shelf-row').evaluateAll((els) => els.map((e) => e.dataset.internalId));
            const before = await rows();
            await shelfRow(page, 'id-kesu').locator('.shelf-more').click();
            await page.locator('#tree-node-menu [data-act="delete"]').click();
            await ok(page);
            await expect.poll(rows).not.toEqual(before);
            await undo(page).click();
            await expect.poll(rows).toEqual(before);
            await expect(shelvesPage(page)).toBeVisible();
            await leaveShelves(page);
            await expect.poll(() => hash(page)).toBe('#/bookshelf/kesu');
            await expect(title(page)).toHaveText(was);
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
        });

        test('戻した後に別の本棚を消すと、知らせは1つだけで、後の方だけが戻る', async ({ page }) => {
            await boot(page);
            const before = await shape(page);
            await OPS.本棚を消す(page);
            await undo(page).click();
            await expect.poll(() => shape(page)).toEqual(before);
            const other = shelfOps('ato', []).本棚を消す;
            await other(page);
            await expect(page.locator('.toast:not(.toast-out)')).toHaveText([/^本棚「後の本棚」を削除しました。/]);
            await undo(page).click();
            await expect.poll(() => shape(page)).toEqual(before);
            // 戻さずに続けて消した時
            await OPS.本棚を消す(page);
            await other(page);
            await expect(page.locator('.toast:not(.toast-out)')).toHaveText([/^本棚「後の本棚」を削除しました。/]);
            await undo(page).click();
            await expect.poll(async () => ids(await shape(page))).toEqual(ids(before).filter((id) => !['kesu', 'ko', 'mago'].includes(id)));
        });

        test('左の列の木の開閉・本の詳細の所属本棚・⌘K の最近・ホームのウィジェットが、戻した後に元どおり。プラグインにも知らせる', async ({ page }) => {
            const widget = { id: 'bookshelf-highlights', span: 12, config: { shelves: ['id-kesu', 'id-ko'] } };
            await boot(page, { tree: ['fixall001', 'id-ue', 'id-kesu'], main: { home: { widgets: [widget] } } });
            const phone = width === 390;
            const cards = () => page.locator('#dashboard-grid .bookshelf-preview').evaluateAll((els) => els.map((e) => e.innerText));
            const opened = () => page.locator('#sidebar-bookshelf-tree .tree-node').evaluateAll((els) => els.map((e) => [e.dataset.bookshelfId, e.getAttribute('aria-expanded')]));
            const chips = () => page.locator('#book-detail-pane .bd-section[data-section="bookshelves"]').innerText();
            const recents = async () => { await openCommandPalette(page); const t = await page.locator('#command-palette .cmdk-item').allInnerTexts(); await page.keyboard.press('Escape'); await expect(page.locator('#command-palette')).toBeHidden(); return t.filter((x) => x.includes('消す本棚')).length; };
            await page.evaluate(() => { window.__created = []; window.bookshelfAPI.forPlugin('t1220').on('bookshelf:created', (e) => window.__created.push(e.meta.internalId)); localStorage.setItem('bookshelf.palette.recent', JSON.stringify({ v: 1, items: [{ k: 'shelf', id: 'kesu', at: 1 }] })); });
            await expect.poll(async () => (await cards()).length).toBe(2);
            const was = { cards: await cards(), opened: await opened(), recents: await recents() };
            await openDetail(page, B1);
            const wasChips = await chips();
            if (phone) await page.goBack();
            await page.evaluate(() => { location.hash = ''; });
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await DOORS.左の列(page, 'kesu', phone);
            await ok(page);
            if (phone) { await page.goBack(); await expect(page.locator('body')).not.toHaveClass(/drawer-open/); }
            await expect(page.locator('#dashboard-grid')).toContainText('選んだ本棚が見つかりません。');
            expect(await recents()).toBe(0);
            await undo(page).click();
            await expect.poll(cards).toEqual(was.cards);
            expect(await opened()).toEqual(was.opened);
            expect(await recents()).toBe(was.recents);
            await openDetail(page, B1);
            expect(await chips()).toBe(wasChips);
            expect(await page.evaluate(() => window.__created)).toEqual(['id-kesu', 'id-ko', 'id-mago']);
        });

        test('記事の本棚ブロックと、本の引き出しの本棚は、戻した後も元の本棚を指す', async ({ page }) => {
            await boot(page);
            await mockArticleStorage(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await createArticlesAndRenderList(page, [{ title: '記事', sourceShelfId: 'id-kesu', blocks: [{ id: 'sh', type: 'shelf', shelfId: 'id-kesu', items: [{ id: 'i1', asin: B1, order: 0 }] }] }]);
            const id = await page.locator('#art-list [data-id]').first().getAttribute('data-id');
            const leave = async () => { await page.evaluate(() => { location.hash = '#/bookshelf/all'; }); await expect(page.locator('#publish-pages-modal')).toBeHidden(); };
            const points = async () => {
                await page.evaluate((i) => { location.hash = `#/publish/${i}`; }, id);
                await expect.poll(async () => (await getArtDraft(page))?.id).toBe(id);
                await expect(canvas(page).locator('.article > h1').first()).toBeVisible();
                await editArtBlockForSetup(page, 'sh');
                await openArtSheet(page);
                const seen = [(await getArtBlocks(page))[0].shelfId, await page.locator('#art-drawer-shelf-label').textContent(), await page.locator('#art-drawer-list .art-drawer-item').count()];
                await leave();
                return seen;
            };
            await leave();
            const before = await points();
            expect(before).toEqual(['id-kesu', expect.stringContaining('消す本棚'), 3]);
            await OPS.本棚を消す(page);
            await undo(page).click();
            await expect.poll(async () => ids(await shape(page))).toContain('kesu');
            expect(await points()).toEqual(before);
        });

        test('別のタブで保存先が替わったページでは、3つとも箱が出ず、何も変わらない。出ていた［元に戻す］も書かない', async ({ page }) => {
            await boot(page);
            await OPS.まとめて外す(page);
            await expect(undo(page)).toBeVisible();
            const before = await shape(page);
            await page.evaluate(() => localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'github', methodChosen: true, github: { owner: 'o', repo: 'r', branch: 'main', basePath: '', token: 't', login: 'o' } })));
            await undo(page).click();
            const stopped = page.locator('.toast').filter({ hasText: '保存を止めています' });
            await expect(stopped).toBeVisible();
            await page.locator(`#bookshelf .book-item[data-asin="${B3}"]`).click({ position: { x: 40, y: 60 } });
            await expect(page.locator('#bulk-count')).toHaveText('1冊を選択中');
            await page.locator('#bulk-remove-shelf').click();
            const more = page.locator('#bulk-more');
            if (await more.isVisible()) { await more.click(); await page.locator('#bulk-more-menu [data-act="bulk-exclude"]').click(); } else await page.locator('#bulk-exclude').click();
            await page.locator('#bulk-end').click();
            await page.locator('#shelf-more').click();
            await page.locator('#shelf-more-menu [data-act="shelf-delete"]').click();
            await page.waitForTimeout(300);
            await expect(cfm(page)).toHaveCount(0);
            await expect(stopped).toHaveCount(1);
            expect(await shape(page)).toEqual(before);
        });
    });
}
