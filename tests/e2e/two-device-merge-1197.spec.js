// イシュー#1197: 2台が同じ本の別々の項目を直した時は、止めずに両方を残す。同じ項目を違う値に直した時だけ箱を出す。
// 読書ノートの食い違いの箱 (#memo-conflict-dialog) を選んだ後に、まとめ保存の箱 (#sync-conflict-dialog) が続けて出ない事も見る。
// 保存先は模擬のハブ・模擬の GitHub・ブラウザの中の本物のフォルダ (OPFS・chromium だけ)。相手の端末は、ハブと GitHub では
// 2つ目のコンテキスト (gate-device.js) で本物のアプリを画面から動かし、フォルダではファイルを直に書き換える (外の同期の代わり)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { stubFolderPickerForTest, seedLocalLibraryOnceForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './helpers/gate-local.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './helpers/gate-device.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, setBookMemoValue, closeBookMemo, bookMemoStatus, bookMemoActButton } from './helpers/book-memo.js';

const ASIN = 'B000000001';   // 2台が直す本 (見本では★5・ひとこと無し・読書ノート無し)
const TITLE = 'フィクスチャの本 1';
const OTHER = 'B000000003';  // 次の保存を起こす別の本 (見本では★3)
const SPARE = 'B000000005';  // 保存先の形をそろえる時だけ触る本
const PATH = `private/books/${ASIN}__フィクスチャの本_1.md`;
const NOTES = 'private/notes.json';
const LIBRARY = 'private/library.json';
const MINE = 'Aの読書ノート';
const THEIRS = 'Bの読書ノート';
const AUTOSAVE_MS = 10_000; // js/bookshelf.js の ART_REMOTE_FLUSH_DEBOUNCE_MS
const SLOW = { timeout: 20_000 };
const DATE = '2025-06-15';

// 箱の字は本体の定義から読む (ここに写しを置かない)
const src = readFileSync(new URL('../../js/bookshelf.js', import.meta.url), 'utf-8');
const DEF = new Function(`${src.slice(src.indexOf('const CONFLICT_DIALOG'), src.indexOf('\n});', src.indexOf('const CONFLICT_DIALOG')) + 4)}; return CONFLICT_DIALOG;`)();
const OVERWRITE = DEF.choices.find((c) => c.value === 'local').label;

// 出た箱と失敗の知らせを、出た順に控える (読み込み直しをまたぐ)
const recordAlarms = (page) => page.addInitScript(() => {
    const note = (x) => sessionStorage.setItem('alarms1197', JSON.stringify([...JSON.parse(sessionStorage.getItem('alarms1197') || '[]'), x]));
    const look = (el) => {
        if (el.nodeType !== 1) return;
        for (const e of [el, ...el.querySelectorAll('.conflict-dialog, .toast-error, [data-sync-failure]')]) {
            if (e.matches('.conflict-dialog')) note(e.id);
            else if (e.matches('.toast-error, [data-sync-failure]')) note(e.textContent.trim());
        }
    };
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(look))).observe(document, { childList: true, subtree: true });
});
const alarms = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('alarms1197') || '[]'));

// ===== 画面から直す・画面から読む (どちらの端末でも同じ) =====
const detail = (page) => page.locator('#book-detail-pane');
const shortBox = (page) => detail(page).locator('.note-textarea[data-scope="all"]');
const stars = (page, asin) => detail(page).locator(`.star-rating[data-asin="${asin}"]`).first();
const readDate = (page) => detail(page).locator('.bd-readdate');
async function openDetail(page, asin) {
    await page.evaluate((a) => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === a)); }, asin);
    await expect(stars(page, asin)).toBeVisible();
    await expect(shortBox(page)).toBeVisible();
}
const rate = (page, asin, n) => stars(page, asin).locator(`.star[data-rating="${n}"]`).click();
async function pickReadDate(page, ymd) {
    await readDate(page).getByRole('button', { name: '直す' }).click();
    await readDate(page).locator('input[type="date"]').fill(ymd);
    await readDate(page).getByRole('button', { name: '決定' }).click();
}
async function writeLongMemo(page, text) {
    await openBookMemoInAppEditor(page, ASIN);
    await waitForBookMemoEditor(page);
    await setBookMemoValue(page, text);
    await closeBookMemo(page);
}

// フォルダの中を直に触る (相手の端末・外の同期の代わり)。op: 'read' (無ければ null) | 'write'
const folder = (page, op, path, text) => page.evaluate(async ([op, path, text]) => {
    const parts = path.split('/');
    try {
        let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('gate-local', { create: true });
        for (const d of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(d, { create: op === 'write' });
        const fh = await dir.getFileHandle(parts.at(-1), { create: op === 'write' });
        if (op === 'write') { const w = await fh.createWritable(); await w.write(text); await w.close(); return null; }
        return await (await fh.getFile()).text();
    } catch (e) {
        if (op === 'read' && e.name === 'NotFoundError') return null;
        throw e;
    }
}, [op, path, text ?? null]);

// 相手が、読書ノート・ひとこと・評価・読了日を直す。change = { longMemo, memo, rating, readDate } の在る物だけ
async function changeOnOtherDevice(page, state, change) {
    const other = await prepareOtherDeviceForTest(page, state);
    await bootAppForTest(other);
    await waitForHubStartupForTest(other);
    await waitForAppLoaded(other, { books: 5 });
    if (change.longMemo) await writeLongMemo(other, change.longMemo);
    await openDetail(other, ASIN);
    if (change.memo) await shortBox(other).fill(change.memo);
    if (change.rating) await rate(other, ASIN, change.rating);
    if (change.readDate) await pickReadDate(other, change.readDate);
    return () => closeOtherDeviceForTest(other);
}
async function changeInFolder(page, { longMemo, ...fields }) {
    if (longMemo) await folder(page, 'write', PATH, longMemo);
    const n = JSON.parse(await folder(page, 'read', NOTES));
    n.notes[ASIN] = { ...n.notes[ASIN], ...(longMemo ? { hasDetailMemo: true } : {}), ...fields };
    await folder(page, 'write', NOTES, JSON.stringify(n, null, 2));
    return () => {};
}

// 保存先ごとの用意。boot = 見本の入った保存先でアプリを開く・read = 保存先のファイルの中身・change = 相手が直す
const STORES = {
    async hub(page) {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        return {
            boot: () => bootAppForTest(page),
            read: (p) => (hub.files.has(p) ? hub.files.get(p).content : null),
            change: (c) => changeOnOtherDevice(page, hub, c),
        };
    },
    async github(page) {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        return {
            boot: () => bootAppForTest(page),
            read: (p) => readGitHubFileForTest(gh, p),
            change: (c) => changeOnOtherDevice(page, gh, c),
        };
    },
    async folder(page) {
        await stubFolderPickerForTest(page);
        await seedLocalLibraryOnceForTest(page);
        return {
            boot: async () => {
                await bootAppForTest(page);
                await seedLocalFolderForTest(page);
                await connectLocalFolderForTest(page);
            },
            read: (p) => folder(page, 'read', p),
            change: (c) => changeInFolder(page, c),
        };
    },
};

const memoBox = (page) => page.locator('#memo-conflict-dialog');
const syncBox = (page) => page.locator('#sync-conflict-dialog');
const ready = async (page) => { await waitForHubStartupForTest(page); await waitForAppLoaded(page, { books: 5 }); };

/** 保存先を、アプリが書いた形にそろえてから読み直した所まで。見本の library.json には、アプリが必ず入れる日時 (exportDate) が無く、
 * そのままだと2台がそれぞれ別の日時を足して、見たい所 (notes.json) の手前で食い違う */
async function start(page, kind) {
    await recordAlarms(page);
    const store = await STORES[kind](page);
    store.note = async (asin = ASIN) => (JSON.parse(await store.read(NOTES)).notes || {})[asin] || {};
    store.body = async () => { const t = await store.read(PATH); return t == null ? null : t.replace(/^---\n[\s\S]*?\n---\n+/, '').trim(); };
    await page.clock.install(); // 時計は普通に進む。自動の保存の10秒だけを早送りする
    await store.boot();
    await ready(page);
    await openDetail(page, SPARE);
    await shortBox(page).fill('形をそろえる');
    await expect.poll(async () => (await store.note(SPARE)).memo, SLOW).toBe('形をそろえる');
    await expect.poll(async () => JSON.parse(await store.read(LIBRARY)).exportDate, SLOW).toBeTruthy();
    await page.waitForTimeout(1500); // フォルダは1つずつ書く。残りのファイルが書き終わるまで
    await page.reload();
    await ready(page);
    expect(await store.note()).toEqual({ rating: 5 });
    expect(await store.read(PATH)).toBe(null);
    expect(await alarms(page)).toEqual([]);
    return store;
}

/** 2台とも、読書ノートの無い本に初めて書く。この端末は、出た箱で［この端末の内容で保存先を上書き］を選び「保存済み」になった所まで */
async function bothWriteLongMemo(page, store, change = {}) {
    await openBookMemoInAppEditor(page, ASIN);
    await waitForBookMemoEditor(page);
    const closeOther = await store.change({ longMemo: THEIRS, ...change });
    await expect.poll(() => store.body(), SLOW).toBe(THEIRS);
    await expect.poll(() => store.note(), SLOW).toMatchObject({ hasDetailMemo: true, ...change });
    await closeOther();
    await setBookMemoValue(page, MINE);
    await page.clock.fastForward(AUTOSAVE_MS + 500);
    await expect(bookMemoStatus(page)).toHaveText('未保存', SLOW);
    await bookMemoActButton(page).click();
    await expect(memoBox(page)).toBeVisible();
    await expect(memoBox(page).locator('.cfm-place')).toHaveText(DEF.place(`「${TITLE}」の読書ノート`));
    await memoBox(page).getByRole('button', { name: OVERWRITE, exact: true }).click();
    await expect(bookMemoStatus(page)).toHaveText('保存済み', SLOW);
    expect(await store.body()).toBe(MINE);
}
const expectOnlyMemoBox = async (page) => {
    await page.waitForTimeout(10_000); // 「2つ目の箱が出ない」を見るための間
    expect(await alarms(page)).toEqual(['memo-conflict-dialog']);
    await expect(page.locator('.conflict-dialog')).toHaveCount(0);
};
/** この端末で別の本の評価を変えて保存し、届いたのを見る */
async function saveAnotherBook(page, store) {
    await openDetail(page, OTHER);
    await rate(page, OTHER, 1);
    await expect.poll(async () => (await store.note(OTHER)).rating, SLOW).toBe(1);
}

for (const kind of Object.keys(STORES)) {
    for (const [width, height] of [[390, 844], [1280, 900]]) {
        test.describe(`2台が同じ本の項目を直す ${kind}・幅${width}`, () => {
            test.use({ viewport: { width, height }, timezoneId: 'Asia/Tokyo' });
            test.skip(({ browserName }) => kind === 'folder' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
            test.setTimeout(120_000); // 2台ぶんの起動と、箱が出ない事を見る10秒

            test('A 読書ノートだけ: 箱は読書ノートの1回だけで、続けて出ない', async ({ page }) => {
                const store = await start(page, kind);
                await bothWriteLongMemo(page, store);
                await expectOnlyMemoBox(page);
                expect(await store.note()).toEqual({ rating: 5, hasDetailMemo: true });
                expect(await store.body()).toBe(MINE);
            });

            test('B 相手がひとことも書いた: 箱は1回だけ。相手のひとことが保存先にもこの端末にも在り、次の保存の後も残る', async ({ page }) => {
                const store = await start(page, kind);
                await bothWriteLongMemo(page, store, { memo: 'Bのひとこと' });
                await expectOnlyMemoBox(page);
                expect(await store.note()).toMatchObject({ rating: 5, memo: 'Bのひとこと', hasDetailMemo: true });
                await closeBookMemo(page);
                await openDetail(page, ASIN);
                await expect(shortBox(page)).toHaveValue('Bのひとこと');
                await saveAnotherBook(page, store);
                expect(await store.note()).toMatchObject({ rating: 5, memo: 'Bのひとこと', hasDetailMemo: true });
                expect(await alarms(page)).toEqual(['memo-conflict-dialog']);
            });

            test('C 相手が評価と読了日も変えた: 箱は1回だけ。相手の評価と読了日が保存先にもこの端末にも在り、次の保存の後も残る', async ({ page }) => {
                const store = await start(page, kind);
                await bothWriteLongMemo(page, store, { rating: 2, readDate: DATE });
                await expectOnlyMemoBox(page);
                expect(await store.note()).toMatchObject({ rating: 2, readDate: DATE, hasDetailMemo: true });
                await closeBookMemo(page);
                await openDetail(page, ASIN);
                await expect(stars(page, ASIN)).toHaveAttribute('data-current-rating', '2');
                await expect(readDate(page).locator('.bd-readdate-v')).toHaveText('2025年6月15日');
                await saveAnotherBook(page, store);
                expect(await store.note()).toMatchObject({ rating: 2, readDate: DATE, hasDetailMemo: true });
                expect(await alarms(page)).toEqual(['memo-conflict-dialog']);
            });

            test('D 同じ本のひとことを違う字にした: 箱に書名と「ひとこと」が出て、選ぶまで保存先は相手の字・この端末はこの端末の字のまま', async ({ page }) => {
                const store = await start(page, kind);
                await openDetail(page, ASIN);
                const closeOther = await store.change({ memo: 'Bのひとこと' });
                await expect.poll(async () => (await store.note()).memo, SLOW).toBe('Bのひとこと');
                await closeOther();
                await shortBox(page).fill('Aのひとこと');
                await expect(syncBox(page)).toBeVisible(SLOW);
                await expect(syncBox(page).locator('.cfm-place')).toHaveText(DEF.place(`「${TITLE}」のひとこと`)); // 何の事かが字で分かる
                await page.waitForTimeout(3000); // 「選ぶまで何も変わらない・箱が増えない」を見るための間
                expect((await store.note()).memo).toBe('Bのひとこと');
                await expect(shortBox(page)).toHaveValue('Aのひとこと');
                expect(await alarms(page)).toEqual(['sync-conflict-dialog']);
            });
        });
    }
}
