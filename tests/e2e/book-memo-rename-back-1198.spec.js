// イシュー#1198: 本の題を変えて読書ノートを書き、まとめ保存の前に題を元へ戻すと、古い中身が見えていた (新しい字は、変えた題のファイルに残ったまま見えない)。
// 画面の操作だけで通し、本を開いた時と読み直した後に新しい字が見える事 (空にした時は空のままな事) を、3つの保存先で見る。
// 題の変え方・ほかの端末が書いた場合の組は tests/unit/book-memo-rename-back-1198.test.js。
// 題を変えた後のまとめ保存 (0.8秒後) が先に走ると古いファイルが消えて起きないので、題を変える前から戻すまで page.clock を止める。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { seedLocalLibraryOnceForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './helpers/gate-local.js';
import { installFakeLocalFolder } from './helpers/storage-fakes.js';
import { waitForBookMemoEditor, setBookMemoValue, getBookMemoValue, closeBookMemo } from './helpers/book-memo.js';

test.use({ viewport: { width: 1280, height: 800 } });

const ASIN = 'B000000001';
const TITLE = 'フィクスチャの本 1';
const NEW_TITLE = '変えた題の本';
const PATH = `private/books/${ASIN}__フィクスチャの本_1.md`;
const NEW_PATH = `private/books/${ASIN}__${NEW_TITLE}.md`;
const NOTES = 'private/notes.json';
const OLD = '古い中身の行';
const withMark = (text) => { const n = JSON.parse(text); n.notes[ASIN] = { ...n.notes[ASIN], hasDetailMemo: true }; return JSON.stringify(n); };

// 保存先ごとの用意。古い中身の読書ノートが在る保存先でアプリを開き、ファイルの中身を読む口 (無ければ null) を返す
const STORES = {
    async 'ハブ'(page) {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const put = (path, content) => { hub.seq += 1; hub.files.set(path, { content, etag: `"v${hub.seq}"` }); };
        put(NOTES, withMark(hub.files.get(NOTES).content));
        put(PATH, OLD);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        await page.clock.install();
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
        return async (path) => (hub.files.has(path) ? hub.files.get(path).content : null);
    },
    async 'GitHub'(page) {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        putGitHubFilesForTest(gh, { [NOTES]: withMark(readGitHubFileForTest(gh, NOTES)), [PATH]: OLD });
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        await page.clock.install();
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
        return async (path) => readGitHubFileForTest(gh, path) ?? null;
    },
    async '端末のフォルダ'(page) {
        const local = await installFakeLocalFolder(page, { dirName: 'gate-local' });
        await seedLocalLibraryOnceForTest(page);
        await page.clock.install();
        await bootAppForTest(page);
        await seedLocalFolderForTest(page);
        await local.writeText(NOTES, withMark(await local.readText(NOTES)));
        await page.evaluate(async () => {
            const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('gate-local');
            await (await root.getDirectoryHandle('private')).getDirectoryHandle('books', { create: true });
        });
        await local.writeText(PATH, OLD);
        await connectLocalFolderForTest(page);
        return local.readText;
    }
};

const pane = (page) => page.locator('#book-detail-pane');
const topBar = (page) => page.locator('#app-detail'); // 鉛筆と ✓ は、本の詳細の上の1行に在る (イシュー#1204)
const pendingSync = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'));
const pendingMoves = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes') || '[]');

async function openDetail(page) {
    if (!await topBar(page).locator(`.edit-mode-btn[data-asin="${ASIN}"]`).isVisible()) await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN);
    await expect(topBar(page).locator(`.edit-mode-btn[data-asin="${ASIN}"]`)).toBeVisible();
}
/** 詳細の編集で題を変えて保存する */
async function rename(page, title) {
    await openDetail(page);
    await topBar(page).locator(`.edit-mode-btn[data-asin="${ASIN}"]`).click();
    await pane(page).locator(`.edit-title[data-asin="${ASIN}"]`).fill(title);
    await topBar(page).locator(`.cancel-edit-btn[data-asin="${ASIN}"]`).click();
    await expect(pane(page).locator(`.edit-title[data-asin="${ASIN}"]`)).toHaveCount(0);
    await expect(pane(page)).toContainText(title);
}
async function openMemo(page) {
    await openDetail(page);
    await pane(page).locator(`.memo-file-btn[data-asin="${ASIN}"]`).click();
    await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
    await waitForBookMemoEditor(page);
}

for (const [store, boot] of Object.entries(STORES)) {
    test.describe(`題を変えて読書ノートを書き、まとめ保存の前に題を戻す: ${store} (イシュー#1198)`, () => {
        test.skip(({ browserName }) => store === '端末のフォルダ' && browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');

        for (const [what, text] of [['新しい字を書いた時、本を開くと新しい字が見える', '題を変えた後に書いた新しい字'], ['空にした時、空のまま。古い中身が戻らない', '']]) {
            test(`${what}。読み直した後も同じ`, async ({ page }) => {
                test.slow(); // 起動を2回通す
                const read = await boot(page);
                await expect.poll(() => pendingSync(page), { timeout: 15_000, message: '起動の後の保存が済む' }).toBeNull();
                await openDetail(page);

                await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000)); // 先の時刻でないと止められない (間に積まれた予定はここで流れる)
                await rename(page, NEW_TITLE);
                await openMemo(page);
                expect(await getBookMemoValue(page), '題を変えても元の中身から書き始める').toBe(OLD);
                await setBookMemoValue(page, text);
                await closeBookMemo(page);
                await expect.poll(() => read(NEW_PATH), { message: '変えた題のファイルに届く' }).toBe(text);
                expect(await read(PATH), 'まとめ保存はまだ走っていない').toBe(OLD);
                await rename(page, TITLE);

                await page.clock.resume();
                await expect.poll(() => pendingSync(page), { timeout: 15_000, message: 'まとめ保存が済む' }).toBeNull();
                expect(JSON.parse(await pendingMoves(page)), '移動待ちの記録が残らない').toEqual([]);

                for (const when of ['そのまま開く', '読み直して開く']) {
                    if (when === '読み直して開く') {
                        await page.reload();
                        await waitForHubStartupForTest(page); // 読み直しの後の読み込みが済むまで (どの保存先でも同じ2つの表示で見る)。途中で押すと描き直しで閉じる
                    }
                    await openMemo(page);
                    const shown = await getBookMemoValue(page);
                    expect.soft(shown, `${when}: 古い中身が見えない`).not.toContain(OLD);
                    if (text) expect.soft(shown, `${when}: 新しい字が見える`).toBe(text);
                    await closeBookMemo(page);
                }
                expect.soft(await read(PATH), '元の題のファイルに、書いた中身が在る').toBe(text);
                expect.soft(await read(NEW_PATH), '変えた題のファイルが残らない').toBeNull();
                await expect(page.locator('#memo-conflict-dialog, #sync-conflict-dialog, #load-conflict-dialog')).toHaveCount(0);
            });
        }
    });
}
