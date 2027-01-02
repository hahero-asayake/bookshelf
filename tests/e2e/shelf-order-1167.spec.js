// イシュー#1167: 本棚に入れた本の並びは、入れた順のまま本棚の終わりに付く (設計書24 P-6・ADR-278)。
// 並びは3つで見て、3つとも同じ事を確かめる。
//   直後           … 入れた後に、その本棚を「カスタム順」で開いた画面
//   読み直した後   … ページを読み直した後の、同じ本棚の画面
//   保存したファイル … 保存先 (模擬のハブ) の private/bookshelves/<slug>.json の books
// 入れる道は、選択でまとめて・手動で追加・本の詳細から1冊ずつ。相手は、作ったばかりの本棚・前から在る本棚・作ったばかりの子の本棚。
// どれも画面の操作で通す。
// (8)(9) は、子の本棚が0冊で始まる事と、親を替えても本が消えない事 (設計書24 P-6・ADR-278・ADR-008)。
import { test, expect } from './helpers/test-base.js';
import { addByDetailPicker } from './helpers/shelf-picker.js';
import { expectManualAddToast } from './helpers/manual-add.js';
import { HUB_BASE, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openDrawer } from './helpers/nav.js';
import { pressAddShelf } from './helpers/add-shelf.js';
import { leaveShelves, shelfEditor, shelvesPage } from './helpers/shelves-page.js';

const ALL = 'so1167all';
// 「すべての本」の並び。選ぶ本の番号は、選ぶ順。一覧での並びとは違えておく (一覧の順で入ったのか、選んだ順で入ったのかを見分ける)
const TITLES = ['元の本 1', '選ぶ本 4', '元の本 2', '選ぶ本 1', '選ぶ本 3', '元の本 3', '選ぶ本 5', '元の本 4', '選ぶ本 2', '元の本 5'];
const asinOf = (title) => `B0SO${title.startsWith('選ぶ') ? 'P' : 'K'}${title.slice(-1).padStart(5, '0')}`;
const BOOKS = TITLES.map((title, i) => ({
    asin: asinOf(title), title, authors: '見本の著者', acquiredTime: 1700000000000 + ((i * 7) % 10) * 1000,
    readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000 + i * 1000,
}));
const PICKS = [1, 2, 3, 4, 5].map((n) => `選ぶ本 ${n}`);
const TYPED = [1, 2, 3].map((n) => `手で足す本 ${n}`);
// 前から在る本棚。並びは「すべての本」の順とも番号の順とも違う
const KEPT = ['元の本 3', '元の本 1', '元の本 4'];
const PARENT = ['元の本 5', '元の本 2'];
const SHELVES = [
    { internalId: 'so1167kept', slug: 'kept', name: '前からの本棚', parent: ALL, titles: KEPT },
    { internalId: 'so1167par', slug: 'oya', name: '親の本棚', parent: ALL, titles: PARENT },
];
const titleOf = new Map([...BOOKS.map((b) => [b.asin, b.title]), ...TYPED.map((t, i) => [typedAsin(i), t])]);
function typedAsin(i) { return `B0SOT0000${i + 1}`; }

async function boot(page, width) {
    await page.setViewportSize({ width, height: 844 });
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (path, data) => { hub.seq += 1; hub.files.set(path, { content: JSON.stringify(data), etag: `"v${hub.seq}"` }); };
    put('private/library.json', { books: BOOKS, exportDate: '2026-12-31T00:00:00.000Z' });
    put('private/bookshelves.json', { bookshelves: [{ internalId: ALL, slug: 'all', name: 'すべての本', isSpecial: true }, ...SHELVES.map(({ titles, ...m }) => m)] });
    put('private/bookshelves/all.json', { books: BOOKS.map((b) => b.asin) });
    for (const s of SHELVES) put(`private/bookshelves/${s.slug}.json`, { books: s.titles.map(asinOf) });
    put('private/notes.json', { notes: {} });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await page.goto('index.html');
    await loaded(page);
    return hub;
}
async function loaded(page) {
    await waitForAppLoaded(page, { minBooks: BOOKS.length });
    await waitForHubStartupForTest(page);
}

const narrow = (page) => page.viewportSize().width <= 900;
const node = (page, name) => page.locator('#sidebar-bookshelf-tree .tree-node').filter({ has: page.locator(`.bsr-label:text-is("${name}")`) });
const card = (page, title) => page.locator('#bookshelf .book-item').filter({ hasText: title });
const toast = (page, text) => page.locator('.toast', { hasText: text });

// 左の列 (狭い幅は引き出し) の木に、その本棚の行を出す
async function showNode(page, name) {
    if (narrow(page)) await openDrawer(page);
    for (const up of ['すべての本', '親の本棚', '前からの本棚']) {
        if (await node(page, name).isVisible()) break;
        const closed = node(page, up).locator('.tree-toggle[title="展開"]');
        if (await closed.count()) await closed.click();
    }
    await expect(node(page, name)).toBeVisible();
}
async function drawerGone(page) {
    if (!narrow(page)) return;
    await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
}
async function openShelf(page, name) {
    await showNode(page, name);
    await node(page, name).locator('.bsr-label').click();
    await expect(page.locator('#current-bookshelf-title')).toHaveText(name);
    await drawerGone(page);
}
async function nameNewShelf(page, name) {
    await expect(page.locator('#bookshelf-name')).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await leaveShelves(page);
}
async function makeShelf(page, name) {
    if (narrow(page)) await openDrawer(page);
    await pressAddShelf(page);
    await nameNewShelf(page, name);
}
async function makeChild(page, parent, name) {
    await showNode(page, parent);
    await node(page, parent).locator('.tree-more').first().click();
    await page.locator('#tree-node-menu [role="menuitem"]', { hasText: '子の本棚を追加' }).click();
    await expect(shelvesPage(page)).toBeVisible();
    await nameNewShelf(page, name);
}

// ===== 入れる道 =====
// 「すべての本」で選択して、［本棚に追加］の小窓からまとめて入れる
async function addBySelect(page, shelf, titles) {
    await openShelf(page, 'すべての本');
    await page.locator('#toggle-select-mode').click();
    for (const [i, t] of titles.entries()) {
        await card(page, t).click({ position: { x: 40, y: 60 } });
        await expect(page.locator('#bulk-count')).toHaveText(`${i + 1}冊を選択中`);
    }
    await page.locator('#bulk-add-shelf').click();
    await page.locator('#bulk-shelf-list .bookshelf-popover-item').filter({ hasText: shelf }).click();
    await expect(toast(page, `${titles.length}冊を「`)).toBeVisible();
    await page.locator('#bulk-end').click();
    await expect(page.locator('#bulk-bar')).toBeHidden();
}
// 本棚の画面の「…」→「本を手動で追加」で、1冊ずつ入れる
async function addByHand(page, shelf, titles) {
    await openShelf(page, shelf);
    for (const [i, t] of titles.entries()) {
        await page.locator('#shelf-more').click();
        await page.locator('#shelf-more-menu [data-act="manual-here"]').click();
        await page.locator('#manual-asin').fill(typedAsin(i));
        await page.locator('#manual-title').fill(t);
        await page.locator('#add-manually').click();
        await expectManualAddToast(page, t, { shelf });
        await page.locator('#add-book-modal-close').click();
        await expect(page.locator('#add-book-modal')).toBeHidden();
    }
}
// 本の詳細の編集から、［本棚に追加］で1冊ずつ入れる
async function addByDetail(page, shelf, titles) {
    await openShelf(page, 'すべての本');
    const pane = page.locator('#book-detail-pane');
    for (const t of titles) {
        await card(page, t).click();
        await expect(pane.locator('.bd-title')).toContainText(t);
        const add = pane.locator(`.bd-shelf-add[data-asin="${asinOf(t)}"]`);
        if (!(await add.isVisible())) await page.locator('#app-detail .edit-mode-btn').click();
        await expect(add).toBeVisible();
        await addByDetailPicker(page, shelf);
        await expect(pane.locator('.bd-tree-row').filter({ hasText: shelf })).toBeVisible();
        if (narrow(page)) { await page.goBack(); await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/); }
    }
}

// 本棚管理の一覧の、その本棚の冊数
const count = (page, name) => page.locator('#shelves-page .shelf-row').filter({ has: page.locator(`.shelf-name b:text-is("${name}")`) }).locator('.shelf-count');

// ===== 並びを3つで読む =====
const shown = async (page) => (await page.locator('#bookshelf .book-item').evaluateAll((els) => els.map((e) => e.dataset.asin))).map((a) => titleOf.get(a) || a);
const shelfMeta = (hub, name) => JSON.parse(hub.files.get('private/bookshelves.json').content).bookshelves.find((s) => s.name === name);
function saved(hub, name) {
    const meta = shelfMeta(hub, name);
    const file = meta && hub.files.get(`private/bookshelves/${meta.slug}.json`);
    return file ? (JSON.parse(file.content).books || []).map((a) => titleOf.get(a) || a) : [];
}
// 1つの本棚の並びを、直後・保存したファイル・読み直した後の順に読み、want と比べる。落ちた時は3つとも出す
async function expectOrder(page, hub, wants) {
    const got = {}, want = {};
    for (const [shelf, titles] of Object.entries(wants)) {
        want[shelf] = { 直後: titles, 読み直した後: titles, 保存したファイル: titles };
        // 足した本が全部出るまで待ってから読む (冊数の食い違いは、下の比べで出す)
        await openShelf(page, shelf);
        await expect(page.locator('#sort-order')).toHaveValue('custom');
        const last = titles.at(-1);
        await expect(card(page, last)).toHaveCount(1);
        got[shelf] = { 直後: await shown(page) };
        await expect.poll(() => titles.filter((t) => !saved(hub, shelf).includes(t)), { timeout: 20_000 }).toEqual([]);
        got[shelf].保存したファイル = saved(hub, shelf);
    }
    await page.reload();
    await loaded(page);
    for (const [shelf, titles] of Object.entries(wants)) {
        await openShelf(page, shelf);
        await expect(page.locator('#sort-order')).toHaveValue('custom');
        await expect(card(page, titles.at(-1))).toHaveCount(1);
        got[shelf].読み直した後 = await shown(page);
    }
    if (process.env.ORDER_LOG) console.log(`ORDER ${test.info().title} @${page.viewportSize().width} ${JSON.stringify(got)}`);
    expect(got).toEqual(want);
}

for (const width of [390, 1280]) {
    test.describe(`本棚に入れた本の並び 幅${width}`, () => {
        test.use({ hasTouch: width === 390 });

        test('(1) 作ったばかりの本棚に、選択でまとめて5冊', async ({ page }) => {
            const hub = await boot(page, width);
            await makeShelf(page, '冬に読む本');
            await addBySelect(page, '冬に読む本', PICKS);
            await expectOrder(page, hub, { 冬に読む本: PICKS });
        });

        test('(2) 前から在る本棚に、選択でまとめて5冊', async ({ page }) => {
            const hub = await boot(page, width);
            await addBySelect(page, '前からの本棚', PICKS);
            await expectOrder(page, hub, { 前からの本棚: [...KEPT, ...PICKS] });
        });

        test('(3) 作ったばかりの子の本棚に、選択でまとめて5冊。親の本棚にも同じ順で入る', async ({ page }) => {
            const hub = await boot(page, width);
            await makeChild(page, '親の本棚', '子の本棚');
            await addBySelect(page, '子の本棚', PICKS);
            await expectOrder(page, hub, { 子の本棚: PICKS, 親の本棚: [...PARENT, ...PICKS] });
        });

        test('(4a) 作ったばかりの本棚の画面から、手動で3冊', async ({ page }) => {
            const hub = await boot(page, width);
            await makeShelf(page, '冬に読む本');
            await addByHand(page, '冬に読む本', TYPED);
            await expectOrder(page, hub, { 冬に読む本: TYPED });
        });

        test('(4b) 前から在る本棚の画面から、手動で3冊', async ({ page }) => {
            const hub = await boot(page, width);
            await addByHand(page, '前からの本棚', TYPED);
            await expectOrder(page, hub, { 前からの本棚: [...KEPT, ...TYPED] });
        });

        test('(5a) 本の詳細から、作ったばかりの本棚に1冊ずつ3冊', async ({ page }) => {
            const hub = await boot(page, width);
            await makeShelf(page, '冬に読む本');
            await addByDetail(page, '冬に読む本', PICKS.slice(0, 3));
            await expectOrder(page, hub, { 冬に読む本: PICKS.slice(0, 3) });
        });

        test('(5b) 本の詳細から、前から在る本棚に1冊ずつ3冊', async ({ page }) => {
            const hub = await boot(page, width);
            await addByDetail(page, '前からの本棚', PICKS.slice(0, 3));
            await expectOrder(page, hub, { 前からの本棚: [...KEPT, ...PICKS.slice(0, 3)] });
        });

        test('(6) 前から在る本棚で［先頭へ移動］を1回した後に、選択でまとめて3冊', async ({ page }) => {
            const hub = await boot(page, width);
            await openShelf(page, '前からの本棚');
            await page.locator('#toggle-select-mode').click();
            await card(page, KEPT[2]).click({ position: { x: 40, y: 60 } });
            await page.locator('#bulk-move-front').click();
            await expect(toast(page, '1冊を先頭へ移動しました')).toBeVisible();
            await page.locator('#bulk-end').click();
            await addBySelect(page, '前からの本棚', PICKS.slice(0, 3));
            await expectOrder(page, hub, { 前からの本棚: [KEPT[2], KEPT[0], KEPT[1], ...PICKS.slice(0, 3)] });
        });

        test('(7) 並べ替えた後、保存先へ送れないうちに3冊足し、つながってから読み直す', async ({ page }) => {
            const hub = await boot(page, width);
            const moved = [KEPT[2], KEPT[0], KEPT[1]], want = [...moved, ...PICKS.slice(0, 3)];
            await openShelf(page, '前からの本棚');
            await page.locator('#toggle-select-mode').click();
            await card(page, KEPT[2]).click({ position: { x: 40, y: 60 } });
            await page.locator('#bulk-move-front').click();
            await page.locator('#bulk-end').click();
            await expect.poll(() => saved(hub, '前からの本棚'), { timeout: 20_000 }).toEqual(moved);
            let cut = true;
            await page.route((u) => u.origin === HUB_BASE, (r) => (cut && r.request().method() !== 'GET' ? r.abort() : r.fallback()));
            await addBySelect(page, '前からの本棚', PICKS.slice(0, 3));
            await openShelf(page, '前からの本棚');
            await expect(card(page, PICKS[2])).toHaveCount(1);
            const got = { 直後: await shown(page), 送る前のファイル: saved(hub, '前からの本棚') };
            cut = false;
            await page.reload();
            await loaded(page);
            await openShelf(page, '前からの本棚');
            await expect(card(page, PICKS[2])).toHaveCount(1);
            got.読み直した後 = await shown(page);
            await expect.poll(() => saved(hub, '前からの本棚').length, { timeout: 20_000 }).toBe(want.length);
            got.保存したファイル = saved(hub, '前からの本棚');
            expect(got).toEqual({ 直後: want, 送る前のファイル: moved, 読み直した後: want, 保存したファイル: want });
        });

        test('(8) 子の本棚は0冊で始まり、親の冊数は変わらない。説明の字は、親が自分の本棚の時だけ出る', async ({ page }) => {
            const hub = await boot(page, width);
            const hint = shelfEditor(page).getByText('この本棚に追加した本は、親の本棚にも入ります。');
            const parentSelect = page.locator('#bookshelf-parent');
            await showNode(page, '親の本棚');
            await node(page, '親の本棚').locator('.tree-more').first().click();
            await page.locator('#tree-node-menu [role="menuitem"]', { hasText: '子の本棚を追加' }).click();
            await expect(page.locator('#bookshelf-name')).toBeFocused();
            await page.keyboard.type('子の本棚');
            await page.keyboard.press('Enter');
            await expect(count(page, '子の本棚')).toHaveText('0冊');
            await expect(count(page, '親の本棚')).toHaveText('2冊');
            await expect(hint).toBeVisible();
            // 作っている途中に親を替える。0冊のままで、確かめの箱は出ず、字は選びに合わせて替わる
            await parentSelect.selectOption({ index: 0 });
            await expect(hint).toBeHidden();
            await parentSelect.selectOption({ label: '前からの本棚' });
            await expect(hint).toBeVisible();
            await expect(page.locator('.cfm-box')).toHaveCount(0);
            await expect(count(page, '子の本棚')).toHaveText('0冊');
            await expect(count(page, '前からの本棚')).toHaveText('3冊');
            await leaveShelves(page);
            await expect.poll(() => shelfMeta(hub, '子の本棚')?.parent, { timeout: 20_000 }).toBe('so1167kept');
            expect({ 子: saved(hub, '子の本棚'), 親: saved(hub, '親の本棚'), 前から: saved(hub, '前からの本棚') }).toEqual({ 子: [], 親: PARENT, 前から: KEPT });
        });

        test('(9) 本を入れた子の本棚の親を替えても、本は1冊も消えず、前の親の冊数は変わらない', async ({ page }) => {
            const hub = await boot(page, width);
            const three = PICKS.slice(0, 3);
            await makeChild(page, '親の本棚', '子の本棚');
            await addBySelect(page, '子の本棚', three);
            await showNode(page, '子の本棚');
            await node(page, '子の本棚').locator('.tree-more').first().click();
            await page.locator('#tree-node-menu [role="menuitem"]', { hasText: '編集' }).click();
            await page.locator('#bookshelf-parent').selectOption({ label: '前からの本棚' });
            await page.locator('.cfm-ok').click();
            await expect(toast(page, '「子の本棚」を「前からの本棚」の子の本棚に移動しました')).toBeVisible();
            await expect(count(page, '子の本棚')).toHaveText('3冊');
            await expect(count(page, '親の本棚')).toHaveText('5冊');
            await expect(count(page, '前からの本棚')).toHaveText('6冊');
            await leaveShelves(page);
            await expectOrder(page, hub, { 親の本棚: [...PARENT, ...three], 前からの本棚: [...KEPT, ...three], 子の本棚: three });
        });
    });
}
