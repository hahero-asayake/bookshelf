// イシュー#1175: 「除外した本」に居る本と同じ番号を、蔵書の側へ入れない。
// 直す前は、本を手動で追加・本の詳細の番号の付け替えの2つの道が、除外を引いた後の蔵書だけで重なりを見ていた。除外した本の
// 番号を通すと「書籍を追加しました」「本の情報を更新しました。」と出るのに、読み直すと (蔵書 − 除外) で組むので本棚から消え、
// 保存先の library.json では除外した本の元の題・著者も上書きされて残らなかった。
// 操作は全部画面から行い、冊数は左の列の「すべての本」、保存した中身は模擬のハブのファイルと端末の控え (localStorage) で読む。
import { readFileSync } from 'node:fs';
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { setAllShelfBooksForTest } from './helpers/all-shelf.js';
import { openDrawer } from './helpers/nav.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, hubStoreForTest } from './helpers/gate-hub.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf-8'));

const A = { asin: 'B000000001', title: 'フィクスチャの本 1', authors: '著者A' }; // 除外する本
const B = { asin: 'B000000002', title: 'フィクスチャの本 2', authors: '著者A' }; // 番号を付け替える本
const C = { asin: 'B000000003', title: 'フィクスチャの本 3', authors: '著者B' };
const TYPED = { title: '手で打った別の題', authors: '手で打った別の著者' };

const REFUSED = 'この本は「除外した本」にあります。';
const ADDED = 'を追加しました。';
const RESTORED = `「${A.title}」を元に戻しました。`; // 知らせ (イシュー#1181 で、緑の箱から替えた)
const UPDATED = '本の情報を更新しました。';
// 保存は操作の800ms後にまとめて出る。「書かれない」を見る時は、それより長く待ってから読む
const AFTER_SAVE_MS = 2000;

const PC = { name: 'パソコン1280', use: { viewport: { width: 1280, height: 800 } } };
const PHONE = { name: 'スマホ390', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };

const allShelf = (page) => page.locator('#sidebar-bookshelf-tree [data-bookshelf-id="all"]');
const card = (page, asin) => page.locator(`#bookshelf > .book-item[data-asin="${asin}"]`);
const results = (page) => page.locator('#add-book-results');
const restoreButton = (page) => page.locator('#add-excluded-restore');
const detail = (page) => page.locator('.bd').filter({ visible: true });
const toastOf = (page, text) => page.locator('.toast', { hasText: text });
const expectCount = (page, n) => expect(allShelf(page).locator('.bsr-count'), '「すべての本」の冊数').toHaveText(String(n));

// ---- 起動

/** 模擬のハブに本を3冊置いて起動する */
async function bootHub(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (path, change) => {
        const entry = hub.files.get(path);
        const data = JSON.parse(entry.content);
        change(data);
        entry.content = JSON.stringify(data);
    };
    put('private/library.json', (d) => { d.books = d.books.slice(0, 3); d.metadata.totalBooks = 3; });
    put('private/bookshelves/all.json', (d) => { d.books = d.books.slice(0, 3); });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await expectCount(page, 3);
    return hubStoreForTest(hub);
}

/** 保存先を選ばずに、端末の控えに本を3冊置いて起動する (再読込では入れ直さない) */
async function bootLocal(page) {
    const library = fixture('fixture-library.json');
    library.books = library.books.slice(0, 3);
    library.metadata.totalBooks = 3;
    const userData = setAllShelfBooksForTest(fixture('fixture-userdata.json'), library.books.map((b) => b.asin));
    await page.addInitScript(([u, l]) => {
        if (localStorage.getItem('e2e1175-seeded')) return;
        localStorage.setItem('e2e1175-seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(userData), JSON.stringify(library)]);
    await bootAppForTest(page);
    await waitForAppLoaded(page, { books: 3 });
    await expectCount(page, 3);
}

// ---- 画面の操作

/** 左の列 (スマホは下の「本棚」で開く引き出し) から「すべての本」の一覧を開く */
async function openAllShelf(page) {
    if (page.viewportSize().width <= 900) await openDrawer(page);
    await allShelf(page).locator('.bsr-label').click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
}

/** 一覧から本の詳細を開き、鉛筆で編集の状態にする */
async function openEdit(page, asin) {
    await card(page, asin).click();
    await page.locator('#app-detail .edit-mode-btn').click();
    await expect(page.locator('#app-detail .cancel-edit-btn')).toBeVisible();
}

/** 本の詳細の［除外］で1冊除外し、冊数が減るのを待つ */
async function exclude(page, book, left) {
    await openAllShelf(page);
    await openEdit(page, book.asin);
    await detail(page).locator('.exclude-btn').click();
    await page.locator('.cfm-overlay').getByRole('button', { name: '除外する', exact: true }).click();
    await expect(toastOf(page, `「${book.title}」を除外しました。`)).toBeVisible();
    await expectCount(page, left);
}

async function openManualAdd(page) {
    await openSettingsByClick(page, 'library-section');
    await page.locator('#add-book-manually').click();
    await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
}

async function addByHand(page, asin, { title, authors } = TYPED) {
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#manual-authors').fill(authors);
    await page.locator('#add-manually').click();
}

/** discard: 打った字が残っている時は、破棄の確かめ (イシュー#1181) に答えて閉じる */
async function closeManualAdd(page, { discard = false } = {}) {
    await page.locator('#add-book-modal-close').click();
    if (discard) await page.locator('.cfm-overlay').getByRole('button', { name: '破棄する' }).click();
    await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
}

/** 設定の「除外した本」を開く */
async function openExclusions(page) {
    await openSettingsByClick(page, 'library-section');
    await page.locator('#show-exclusions').click();
    await expect(page.locator('#exclusions-list')).toBeVisible();
}
const exclusionRow = (page, asin) => page.locator('#exclusions-list .exclusion-item', { has: page.locator(`.unexclude-btn[data-asin="${asin}"]`) });

/** 断りの箱が出て、足した知らせは出ていない。soft＝直す前に、後ろの保存の確かめまで1回で読めるようにする */
async function expectRefused(page) {
    const soft = expect.soft;
    await soft(results(page), '断りの箱').toContainText(REFUSED);
    await soft(results(page), '断りの箱の、除外した本の題').toContainText(A.title);
    await soft(restoreButton(page), '断りの箱の［元に戻す］').toBeVisible();
    await soft(toastOf(page, ADDED), '足した知らせ').toHaveCount(0);
}

/** ［元に戻す］を押すと、断りの箱が消え、知らせが1つ出て、欄が空になる */
async function restoreFromBox(page) {
    await restoreButton(page).click({ timeout: 10_000 });
    await expect(toastOf(page, RESTORED)).toBeVisible();
    await expect(toastOf(page, RESTORED), '二重に出ない').toHaveCount(1);
    await expect(results(page)).toBeHidden();
    await expect(restoreButton(page)).toHaveCount(0);
    for (const id of ['#manual-asin', '#manual-title', '#manual-authors']) await expect(page.locator(id)).toHaveValue('');
    await expect(page.locator('#manual-asin')).toBeFocused();
}

// ---- 保存した中身

const pick = (books, asin) => (books || []).filter((b) => b.asin === asin).map(({ title, authors }) => ({ asin, title, authors }));

/** ハブのファイルに在る、A・B の書誌と除外の一覧と「すべての本」の並び */
const savedOnHub = (store) => {
    const library = store.readJSON('private/library.json') || {};
    return {
        A: pick(library.books, A.asin),
        B: pick(library.books, B.asin),
        excluded: (store.readJSON('private/exclusions.json') || {}).excludedASINs || [],
        all: [...((store.readJSON('private/bookshelves/all.json') || {}).books || [])].sort()
    };
};
const HUB_EXCLUDED = { A: [A], B: [B], excluded: [A.asin], all: [B.asin, C.asin] };
const HUB_BACK = { A: [A], B: [B], excluded: [], all: [A.asin, B.asin, C.asin] };

/** 端末の控えの、蔵書に在る番号・A の書誌・除外の一覧 */
const savedOnDevice = async (page) => {
    const { books, excluded } = await page.evaluate(() => {
        const read = (key) => JSON.parse(localStorage.getItem(key) || 'null') || {};
        return {
            books: read('virtualBookshelf_library').books || [],
            excluded: (read('virtualBookshelf_userData')._storage || {}).exclusions || []
        };
    });
    return { library: books.map((b) => b.asin).sort(), A: pick(books, A.asin), excluded };
};
const DEVICE_EXCLUDED = { library: [B.asin, C.asin], A: [], excluded: [A.asin] };
const DEVICE_BACK = { library: [A.asin, B.asin, C.asin], A: [A], excluded: [] };

/** ハブへの書き込みが止んでから読み直す (途中で読み直すと、読み込みの時に「どちらの内容を残すか」の箱が出る) */
async function reloadHub(page, store) {
    await expect.poll(async () => {
        const before = store.writes.length;
        await page.waitForTimeout(AFTER_SAVE_MS);
        return store.writes.length - before;
    }, { message: 'ハブへの書き込みが止む', timeout: 20_000 }).toBe(0);
    await page.reload();
    await waitForHubStartupForTest(page);
}
async function reloadLocal(page) {
    await page.reload();
    await waitForAppLoaded(page, { minBooks: 1 });
}

for (const { name, use } of [PC, PHONE]) {
    test.describe(name, () => {
        test.use(use);

        test('1175-T1 除外した本の番号を手動で足すと、足さずに断り、［元に戻す］で元の題のまま戻る（ハブ）', async ({ page }) => {
            test.setTimeout(120_000);
            const store = await bootHub(page);
            await exclude(page, A, 2);
            await expect.poll(() => savedOnHub(store), { message: '除外した後の保存先' }).toEqual(HUB_EXCLUDED);

            await openManualAdd(page);
            await addByHand(page, A.asin);
            await expectRefused(page);
            await expect.soft(allShelf(page).locator('.bsr-count'), '断った後の「すべての本」の冊数').toHaveText('2');
            await expect.soft(card(page, A.asin), '断った後の一覧の札').toHaveCount(0);
            await page.waitForTimeout(AFTER_SAVE_MS);
            expect.soft(savedOnHub(store), '断った後の保存先').toEqual(HUB_EXCLUDED);

            await restoreFromBox(page);
            await expectCount(page, 3);
            await expect.poll(() => savedOnHub(store), { message: '元に戻した後の保存先' }).toEqual(HUB_BACK);
            await closeManualAdd(page);
            await expect(card(page, A.asin).locator('.book-title')).toHaveText(A.title);

            await reloadHub(page, store);
            await expectCount(page, 3);
            await openAllShelf(page);
            await expect(card(page, A.asin)).toBeVisible();
            await expect(card(page, A.asin).locator('.book-title')).toHaveText(A.title);
            await openExclusions(page);
            await expect(exclusionRow(page, A.asin)).toHaveCount(0);
            await expect(page.locator('#exclusions-list')).toContainText('除外した本はありません。');
        });

        test('1175-T2 本の番号を除外した本の番号へ変えると、変えずに断り、読み直しても両方の本が元のまま（ハブ）', async ({ page }) => {
            test.setTimeout(120_000);
            const store = await bootHub(page);
            await exclude(page, A, 2);
            await expect.poll(() => savedOnHub(store), { message: '除外した後の保存先' }).toEqual(HUB_EXCLUDED);

            await openAllShelf(page);
            await openEdit(page, B.asin);
            const number = detail(page).locator(`.edit-original-asin[data-asin="${B.asin}"]`);
            await number.fill(A.asin);
            await page.locator('#app-detail .cancel-edit-btn').click();
            // 知らせは数秒で消えるので、どちらかが出た所で両方を読む
            const refused = toastOf(page, '「除外した本」').filter({ hasText: A.title });
            await expect(refused.or(toastOf(page, UPDATED)).first(), '番号を変えた時の知らせ').toBeVisible();
            expect.soft(await refused.count(), '断りの知らせの数').toBe(1);
            expect.soft(await toastOf(page, UPDATED).count(), '変えた知らせの数').toBe(0);
            await expect.soft(number, '編集の状態のまま').toHaveValue(A.asin);
            await expect.soft(page.locator('#app-detail .cancel-edit-btn'), '編集の状態のまま').toBeVisible();
            await page.waitForTimeout(AFTER_SAVE_MS);
            expect.soft(savedOnHub(store), '断った後の保存先').toEqual(HUB_EXCLUDED);

            await reloadHub(page, store);
            await page.goto('index.html#/');
            await expectCount(page, 2);
            await openAllShelf(page);
            await expect(card(page, B.asin)).toBeVisible();
            await expect(card(page, B.asin).locator('.book-title')).toHaveText(B.title);
            await expect(card(page, A.asin)).toHaveCount(0);
            await openExclusions(page);
            await expect(exclusionRow(page, A.asin).locator('.exclusion-title')).toHaveText(A.title);
        });

        test('1175-T3 保存先なし：除外した本の番号を手動で足しても、蔵書と除外の両方に居る状態にならない', async ({ page }) => {
            test.setTimeout(120_000);
            await bootLocal(page);
            await exclude(page, A, 2);
            expect(await savedOnDevice(page), '除外した後の端末の控え').toEqual(DEVICE_EXCLUDED);

            await openManualAdd(page);
            await addByHand(page, A.asin);
            await expectRefused(page);
            await page.waitForTimeout(AFTER_SAVE_MS);
            expect.soft(await savedOnDevice(page), '断った後の端末の控え').toEqual(DEVICE_EXCLUDED);

            await closeManualAdd(page, { discard: true });
            await reloadLocal(page);
            await expect.soft(allShelf(page).locator('.bsr-count'), '読み直した後の「すべての本」の冊数').toHaveText('2');
            expect.soft(await savedOnDevice(page), '読み直した後の端末の控え').toEqual(DEVICE_EXCLUDED);

            await openManualAdd(page);
            await addByHand(page, A.asin);
            await restoreFromBox(page);
            await expectCount(page, 3);
            await expect.poll(() => savedOnDevice(page), { message: '元に戻した後の端末の控え' }).toEqual(DEVICE_BACK);

            await closeManualAdd(page);
            await reloadLocal(page);
            await expectCount(page, 3);
            await openAllShelf(page);
            await expect(card(page, A.asin).locator('.book-title')).toHaveText(A.title);
            expect(await savedOnDevice(page), '戻して読み直した後の端末の控え').toEqual(DEVICE_BACK);
        });
    });
}

test.describe('今までどおり', () => {
    test.use(PC.use);

    test('1175-T4a 除外していない新しい番号は足せて、読み直しても残る。除外した本は除外のまま', async ({ page }) => {
        const NEW = { asin: 'B0NEW11751', title: '新しく足す本', authors: '新しい著者' };
        const store = await bootHub(page);
        await exclude(page, A, 2);
        await openManualAdd(page);
        await addByHand(page, NEW.asin, NEW);
        await expect(toastOf(page, `「${NEW.title}」を追加しました。`)).toBeVisible();
        await expect(restoreButton(page)).toHaveCount(0);
        await expectCount(page, 3);
        await closeManualAdd(page);
        await expect.poll(() => savedOnHub(store)).toEqual({ ...HUB_EXCLUDED, all: [B.asin, C.asin, NEW.asin].sort() });
        await reloadHub(page, store);
        await expectCount(page, 3);
        await openAllShelf(page);
        await expect(card(page, NEW.asin).locator('.book-title')).toHaveText(NEW.title);
    });

    test('1175-T5 断りの後に新しい番号へ打ち替えると、断りの箱が消えて足せる。除外した本は除外のまま', async ({ page }) => {
        const NEW = { asin: 'B0NEW11752', title: '打ち替えて足す本', authors: '新しい著者' };
        const store = await bootHub(page);
        await exclude(page, A, 2);
        await openManualAdd(page);
        await addByHand(page, A.asin);
        await expectRefused(page);
        // 番号の形が違う時も、前の断りの箱を残さない
        await page.locator('#manual-asin').fill('B0NEW');
        await page.locator('#add-manually').click();
        await expect(page.locator('#asin-status')).toBeVisible();
        await expect(results(page)).toBeHidden();

        await addByHand(page, NEW.asin, NEW);
        await expect(toastOf(page, `「${NEW.title}」を追加しました。`)).toBeVisible();
        await expect(results(page)).toBeHidden();
        await expect(restoreButton(page)).toHaveCount(0);
        await expectCount(page, 3);
        await expect.poll(() => savedOnHub(store)).toEqual({ ...HUB_EXCLUDED, all: [B.asin, C.asin, NEW.asin].sort() });
        await closeManualAdd(page);
        await openExclusions(page);
        await expect(exclusionRow(page, A.asin).locator('.exclusion-title')).toHaveText(A.title);
    });

    test('1175-T4b 蔵書に在る番号を手動で足すと、番号の欄の下に理由が出て、断りの箱は出ない', async ({ page }) => {
        await bootHub(page);
        await exclude(page, A, 2);
        await openManualAdd(page);
        await addByHand(page, B.asin);
        await expect(page.locator('#asin-status')).toHaveText('この本はすでに蔵書にあります。');
        await expect(page.locator('#asin-status')).toBeVisible();
        await expect(results(page)).not.toContainText(REFUSED);
        await expect(restoreButton(page)).toHaveCount(0);
        await expectCount(page, 2);
    });

    test('1175-T4c 蔵書に在る番号へ付け替えると、今の知らせが出て、変わらない', async ({ page }) => {
        const store = await bootHub(page);
        await exclude(page, A, 2);
        await openAllShelf(page);
        await openEdit(page, B.asin);
        await detail(page).locator(`.edit-original-asin[data-asin="${B.asin}"]`).fill(C.asin);
        await page.locator('#app-detail .cancel-edit-btn').click();
        await expect(toastOf(page, 'このオリジナルASINはほかの本が使っています。')).toBeVisible();
        await expect(toastOf(page, UPDATED)).toHaveCount(0);
        await page.waitForTimeout(AFTER_SAVE_MS);
        expect(savedOnHub(store)).toEqual(HUB_EXCLUDED);
    });

    test('1175-T4d ふつうに除外した本は、「除外した本」の［元に戻す］で戻り、読み直しても残る', async ({ page }) => {
        const store = await bootHub(page);
        await exclude(page, A, 2);
        await expect.poll(() => savedOnHub(store), { message: '除外した後の保存先' }).toEqual(HUB_EXCLUDED);
        await openExclusions(page);
        await expect(exclusionRow(page, A.asin).locator('.exclusion-title')).toHaveText(A.title);
        await exclusionRow(page, A.asin).locator('.unexclude-btn').click();
        await expect(toastOf(page, RESTORED)).toHaveCount(1);
        await expect(exclusionRow(page, A.asin)).toHaveCount(0);
        await expectCount(page, 3);
        await expect.poll(() => savedOnHub(store)).toEqual(HUB_BACK);
        await page.locator('#exclusions-modal-close').click();
        await escapeOutOfSettings(page);
        await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        await reloadHub(page, store);
        await expectCount(page, 3);
        await openAllShelf(page);
        await expect(card(page, A.asin).locator('.book-title')).toHaveText(A.title);
    });
});
