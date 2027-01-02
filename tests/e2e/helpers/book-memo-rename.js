// 本の題を変えた時の読書ノートのファイルを見る E2E の用意 (イシュー#1198 の spec から移した・#1207)。
// 3つの保存先の模擬に、古い中身の読書ノートが在る本を1冊置いてアプリを開き、画面の操作で題を変える・読書ノートを開く。
import { expect } from './test-base.js';
import { bootAppForTest } from './gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './gate-github.js';
import { seedLocalLibraryOnceForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './gate-local.js';
import { installFakeLocalFolder } from './storage-fakes.js';
import { waitForBookMemoEditor } from './book-memo.js';

export const ASIN = 'B000000001';
export const TITLE = 'フィクスチャの本 1';
export const NEW_TITLE = '変えた題の本';
export const PATH = `private/books/${ASIN}__フィクスチャの本_1.md`;
export const NEW_PATH = `private/books/${ASIN}__${NEW_TITLE}.md`;
const NOTES = 'private/notes.json';
export const OLD = '古い中身の行';
const withMark = (text) => { const n = JSON.parse(text); n.notes[ASIN] = { ...n.notes[ASIN], hasDetailMemo: true }; return JSON.stringify(n); };

// 保存先ごとの用意 (page.clock を入れてある)。古い中身の読書ノートが在る保存先でアプリを開き、ファイルの中身を読む口 (無ければ null) を返す
export const STORES = {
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
const topBar = (page) => page.locator('#app-detail'); // ［本の情報を編集］と［編集を終える］は、本の詳細の上の1行に在る (イシュー#1204)
export const pendingSync = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'));
export const pendingMoves = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes') || '[]');

const endEdit = (page) => topBar(page).locator(`.cancel-edit-btn[data-asin="${ASIN}"]`);
export async function openDetail(page) {
    if (await endEdit(page).isVisible()) await endEdit(page).click(); // 題を直した後は、編集の形のまま
    if (!await topBar(page).locator(`.edit-mode-btn[data-asin="${ASIN}"]`).isVisible()) await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN);
    await expect(topBar(page).locator(`.edit-mode-btn[data-asin="${ASIN}"]`)).toBeVisible();
}
/** 詳細が読書ノートを読み終わってから、時計を10秒先で止める (先の時刻でないと止められない。間に積まれた予定はここで流れる)。
 *  読んでいる途中に飛ばすと、読みの10秒の時間切れがその場で来て「読み込めませんでした」になり、読書ノートのボタンが出ない */
export async function stopClock(page) {
    await expect(pane(page).locator(`.memo-file-btn[data-asin="${ASIN}"]`)).toBeVisible();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000));
}
/** 詳細の編集で題の欄を直し、欄を離れて保存する (編集の形のまま・イシュー#1212) */
export async function rename(page, title) {
    if (!await endEdit(page).isVisible()) {
        await openDetail(page);
        await topBar(page).locator(`.edit-mode-btn[data-asin="${ASIN}"]`).click();
    }
    const input = pane(page).locator(`.edit-title[data-asin="${ASIN}"]`);
    await input.fill(title);
    await input.press('Tab');
    await expect(pane(page).locator('.bd-title')).toHaveText(title);
}
export async function openMemo(page) {
    await openDetail(page);
    await pane(page).locator(`.memo-file-btn[data-asin="${ASIN}"]`).click();
    await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
    await waitForBookMemoEditor(page);
}

/** 変えた題 (NEW_PATH) のファイルへの1回目の書き込みを、end(how) まで止める。how: 'ok' = 届く・'fail' = 届かない。ほかのファイルを止める時は path */
export async function holdNewTitleWrite(page, store, path = NEW_PATH) {
    const fileName = path.split('/').pop();
    if (store === '端末のフォルダ') {
        await page.evaluate((name) => {
            const proto = FileSystemFileHandle.prototype; const real = proto.createWritable;
            const hold = window.__memoHold = { held: false };
            const gate = new Promise((r) => { hold.end = r; });
            proto.createWritable = async function (...args) {
                if (this.name === name && !hold.held) {
                    hold.held = true;
                    if (await gate === 'fail') throw new DOMException('書けない', 'NoModificationAllowedError');
                }
                return real.apply(this, args);
            };
        }, fileName);
        return { held: () => page.evaluate(() => window.__memoHold.held), end: (how) => page.evaluate((h) => window.__memoHold.end(h), how) };
    }
    let held = false; let end;
    const gate = new Promise((r) => { end = r; });
    await page.route((u) => decodeURIComponent(u.href).includes(fileName), async (route) => {
        if (route.request().method() !== 'PUT' || held) return route.fallback();
        held = true;
        return (await gate) === 'fail' ? route.abort('failed') : route.fallback();
    });
    return { held: async () => held, end: async (how) => end(how) };
}

/** 変えた題 (NEW_TITLE) のファイルを載せたまとめ保存を、end() まで1回だけ止める。
 *  when: 'before' = 保存先に届く前・'after' = 届いた後、アプリが応答を受け取る前 (フォルダは、移し終わって最後の1つを書く前)。読み直すと止めた物は消える */
export async function holdMoveBatch(page, when) {
    await page.evaluate(([title, after, fileName]) => {
        const hold = window.__batchHold = { held: false };
        const gate = new Promise((r) => { hold.end = r; });
        const stop = () => { hold.held = true; return gate; };
        const real = window.fetch; let tree = false;
        window.fetch = async function (...args) {
            const method = String((args[1] && args[1].method) || 'GET').toUpperCase(); const body = String((args[1] && args[1].body) || '');
            const url = decodeURIComponent(String(args[0] && args[0].url ? args[0].url : args[0]));
            if (/\/git\/trees$/.test(url) && method === 'POST' && body.includes(title)) tree = true;
            const mine = !hold.held && ((/\/data\/batch$/.test(url) && body.includes(title)) || (tree && /\/git\/refs\//.test(url) && method === 'PATCH'));
            if (mine && !after) await stop();
            const res = await real.apply(this, args);
            if (mine && after) await stop();
            return res;
        };
        const proto = FileSystemFileHandle.prototype; const write = proto.createWritable; let moved = false;
        if (write) proto.createWritable = async function (...args) {
            if (this.name === fileName) moved = true;
            if (!hold.held && moved && this.name === (after ? 'sync-stamp.json' : fileName)) await stop();
            return write.apply(this, args);
        };
    }, [NEW_TITLE, when === 'after', NEW_PATH.split('/').pop()]);
    return { held: () => page.evaluate(() => window.__batchHold.held), end: () => page.evaluate(() => window.__batchHold.end()) };
}
