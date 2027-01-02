// イシュー#1157: 読書ノートを2台で直した時、選ばない限り相手の分もこの端末の分も消えない。
// イシュー#1173: 読書ノートは自動で保存する。食い違いに当たる3つの時機 (自動の保存の時・端末に残した書きかけを開いた時・閉じた時) を、
// ハブ・GitHub・この端末のフォルダの3つの保存先で見る (下の「3つの時機」)。打っている間は箱を自動で出さず、上の帯の字とボタンだけにする。
// 止めた時に出る箱 (#memo-conflict-dialog) は蔵書の食い違いと同じ定義 (js/bookshelf.js CONFLICT_DIALOG) で、字もそこから読む。
// 保存先は模擬のハブと模擬の GitHub と、ブラウザの中の本物のフォルダ (OPFS・chromium だけ)。相手の端末は、3つの時機のハブと GitHub では
// 2つ目のコンテキスト (gate-device.js) で本物のアプリを動かし、ほかは保存先の中身を直に書き換えて作る。時間は page.clock で進める
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest, removeGitHubPathsForTest } from './helpers/gate-github.js';
import { stubFolderPickerForTest, seedLocalLibraryOnceForTest, seedLocalFolderForTest, connectLocalFolderForTest, touchLocalFileForTest } from './helpers/gate-local.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './helpers/gate-device.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, setBookMemoValue, getBookMemoValue, hasBookMemoEditor, pressBookMemoBack, closeBookMemo, bookMemoStatus, bookMemoActButton } from './helpers/book-memo.js';

const ASIN = 'B000000001';
const FILE = `${ASIN}__フィクスチャの本_1.md`;
const PATH = `private/books/${FILE}`;
const BASE = '前の行';
const MINE = '前の行\nAの行';
const THEIRS = '前の行\nBの行';
const STOPPED = '未保存'; // 止まっている間、上の帯に出たままの字。横に［どちらを残すか選ぶ］
const NOTES = 'private/notes.json';
const AUTOSAVE_MS = 10_000; // js/bookshelf.js の ART_REMOTE_FLUSH_DEBOUNCE_MS

// 箱の字は本体の定義から読む (ここに写しを置かない)
const src = readFileSync(new URL('../../js/bookshelf.js', import.meta.url), 'utf-8');
const DEF = new Function(`${src.slice(src.indexOf('const CONFLICT_DIALOG'), src.indexOf('\n});', src.indexOf('const CONFLICT_DIALOG')) + 4)}; return CONFLICT_DIALOG;`)();
const labelOf = (v) => DEF.choices.find((c) => c.value === v).label;

// 読書ノートが在る本には印が付いている (印が無いと、初めの保存で印のまとめ保存が足される)
const withMark = (text) => { const n = JSON.parse(text); n.notes[ASIN] = { ...n.notes[ASIN], hasDetailMemo: true }; return JSON.stringify(n); };

// フォルダの中を直に触る。op: 'read' (無ければ null) | 'write'
const folder = touchLocalFileForTest;

// 2つ目の端末で本物のアプリを開き、同じ読書ノートを text に書き換えて閉じる
async function writeOnOtherDevice(page, state, text, read) {
    const other = await prepareOtherDeviceForTest(page, state);
    await bootAppForTest(other);
    await waitForHubStartupForTest(other);
    await openBookMemoInAppEditor(other, ASIN);
    await waitForBookMemoEditor(other);
    await setBookMemoValue(other, text);
    await closeBookMemo(other);
    await expect.poll(async () => bodyOf(await read())).toBe(text);
    await closeOtherDeviceForTest(other);
}

// 保存先ごとの用意。boot = 読書ノートの中身を base にしてアプリを開く・otherDevice = 別の端末が書く
const STORES = {
    async hub(page) {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        const put = (path, text) => { hub.seq += 1; hub.files.set(path, { content: text, etag: `"v${hub.seq}"` }); };
        put(NOTES, withMark(hub.files.get(NOTES).content));
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        const read = () => (hub.files.has(PATH) ? hub.files.get(PATH).content : null);
        return {
            read,
            write: (text) => put(PATH, text),
            remove: () => { hub.files.delete(PATH); },
            boot: async (base) => { put(PATH, base); await bootAppForTest(page); await waitForHubStartupForTest(page); },
            otherDevice: (text) => writeOnOtherDevice(page, hub, text, read),
        };
    },
    async github(page) {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        putGitHubFilesForTest(gh, { [NOTES]: withMark(readGitHubFileForTest(gh, NOTES)) });
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        const read = () => readGitHubFileForTest(gh, PATH);
        return {
            read,
            write: (text) => putGitHubFilesForTest(gh, { [PATH]: text }),
            remove: () => { removeGitHubPathsForTest(gh, PATH); },
            boot: async (base) => { putGitHubFilesForTest(gh, { [PATH]: base }); await bootAppForTest(page); await waitForHubStartupForTest(page); },
            otherDevice: (text) => writeOnOtherDevice(page, gh, text, read),
        };
    },
    // この端末のフォルダ (PC の Chrome/Edge だけ)。相手 (外のエディタ・別の端末の同期) は、ファイルを直に書き換える
    async folder(page) {
        await stubFolderPickerForTest(page);
        await seedLocalLibraryOnceForTest(page);
        return {
            read: () => folder(page, 'read', PATH),
            boot: async (base) => {
                await bootAppForTest(page);
                await seedLocalFolderForTest(page);
                await folder(page, 'write', NOTES, withMark(await folder(page, 'read', NOTES)));
                await folder(page, 'write', PATH, base);
                await connectLocalFolderForTest(page);
                await expect.poll(() => page.evaluate(() => window.bookshelf.books.length)).toBe(5);
                await page.evaluate(() => sessionStorage.removeItem('boxes1173')); // つなぐ時の選ぶ窓 (load-conflict-dialog) は、食い違いの箱に数えない (イシュー#1208)
            },
            otherDevice: (text) => folder(page, 'write', PATH, text),
        };
    },
};

const box = (page) => page.locator('#memo-conflict-dialog');
const pick = (page, v) => box(page).getByRole('button', { name: labelOf(v), exact: true }).click();
const back = pressBookMemoBack;
const choose = (page) => bookMemoActButton(page).click(); // 上の帯の［どちらを残すか選ぶ］
const status = bookMemoStatus;
const bodyOf = (text) => (text == null ? null : text.replace(/^---\n[\s\S]*?\n---\n+/, '').trim());
const toastOf = (page, text) => page.locator('.toast', { hasText: text });

const memoClosed = (page) => expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
// この端末に残っている書きかけの本文 (無ければ null)
const draftOf = (page) => page.evaluate((a) => {
    const k = Object.keys(localStorage).find((x) => x.startsWith(`bookshelf_memo_draft_${a}@`));
    return k ? JSON.parse(localStorage.getItem(k)).body : null;
}, ASIN);
async function expectStopped(page) {
    await expect(status(page)).toHaveText(STOPPED, { timeout: 20_000 });
    await expect(bookMemoActButton(page)).toBeVisible();
    await expect(bookMemoActButton(page)).toHaveText('どちらを残すか選ぶ');
}
async function openMemo(page, text) {
    await openBookMemoInAppEditor(page, ASIN);
    await waitForBookMemoEditor(page);
    if (text != null) await expect.poll(() => getBookMemoValue(page)).toBe(text);
}

// 読書ノートを開いて書き、その間に別の端末が同じ読書ノートを変えた所まで (まだ送っていない)
async function startWriting(page, kind, other = (store) => store.write(THEIRS)) {
    const store = await STORES[kind](page);
    await page.clock.install();
    await store.boot(BASE);
    await openMemo(page, BASE);
    await other(store);
    await setBookMemoValue(page, MINE);
    return store;
}
// 自動の保存 (最後の入力から10秒) が相手の変更に当たって止まった所まで
async function startConflict(page, kind, other) {
    const store = await startWriting(page, kind, other);
    await page.clock.fastForward(AUTOSAVE_MS + 500);
    await expectStopped(page);
    return store;
}

// この読書ノートへの通信だけを数える・止める・落とす
async function watchMemoTraffic(page) {
    const t = { puts: 0, failReads: false, hold: null, holdPut: null, failPut: false };
    await page.route((url) => decodeURIComponent(url.href).includes(FILE), async (route) => {
        const m = route.request().method();
        if (m === 'PUT') {
            t.puts += 1;
            if (t.holdPut) await t.holdPut;
            if (t.failPut) return route.abort();
        }
        if (m === 'GET') {
            if (t.hold) await t.hold;
            if (t.failReads) return route.abort();
        }
        return route.fallback();
    });
    return t;
}

const expectOpenWith = async (page, text) => {
    expect(await hasBookMemoEditor(page)).toBe(true);
    expect(await getBookMemoValue(page)).toBe(text);
};

// 出た箱の数 (読み直しをまたぐ)
const countBoxes = (page) => page.addInitScript(() => {
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((el) => {
        if (el.nodeType === 1 && (el.matches('.conflict-dialog') || el.querySelector('.conflict-dialog'))) sessionStorage.setItem('boxes1173', String(Number(sessionStorage.getItem('boxes1173') || 0) + 1));
    }))).observe(document, { childList: true, subtree: true });
});
const boxes = (page) => page.evaluate(() => Number(sessionStorage.getItem('boxes1173') || 0));

// 食い違いに当たる3つの時機。どれも、箱が1回出た所 (選ぶ前) まで進める
const MOMENTS = {
    // 打っている間に自動の保存が当たる: 箱は自動で出ず、帯の字とボタンが出たまま打ち続けられる。ボタンを押すと箱
    async '自動の保存の時'(page, kind) {
        const store = await startConflict(page, kind, (s) => s.otherDevice(THEIRS));
        await setBookMemoValue(page, `${MINE}と続き`);
        await page.clock.fastForward(30_000);
        await expectStopped(page);
        await setBookMemoValue(page, MINE);
        expect(await boxes(page), '打っている間は箱が出ない').toBe(0);
        await choose(page);
        return store;
    },
    // 読み直すと書きかけが端末に残る。次に開いた時に、書きかけが本文に入って箱が1回
    async '端末に残した書きかけを開いた時'(page, kind) {
        const store = await startWriting(page, kind, (s) => s.otherDevice(THEIRS));
        await page.reload();
        await waitForHubStartupForTest(page);
        await expect.poll(() => page.evaluate(() => window.bookshelf?.books?.length)).toBe(5);
        expect(await draftOf(page)).toBe(MINE);
        expect(bodyOf(await store.read())).toBe(THEIRS);
        expect(await boxes(page), '開くまで箱は出ない').toBe(0);
        await openMemo(page, MINE);
        return store;
    },
    // 10秒たつ前に閉じる: すぐ閉じて送り、当たったら閉じるまで残す知らせ。知らせのボタンで開き直すと箱が1回
    async '閉じた時'(page, kind) {
        const store = await startWriting(page, kind, (s) => s.otherDevice(THEIRS));
        await closeBookMemo(page);
        const note = toastOf(page, DEF.title);
        await expect(note).toBeVisible({ timeout: 20_000 });
        expect(await boxes(page), '閉じた後に箱は自動で出ない').toBe(0);
        expect(await draftOf(page)).toBe(MINE);
        await note.getByRole('button', { name: 'どちらを残すか選ぶ', exact: true }).click();
        await waitForBookMemoEditor(page);
        await expect.poll(() => getBookMemoValue(page)).toBe(MINE);
        return store;
    },
};

for (const kind of Object.keys(STORES)) {
    for (const [width, height] of [[390, 844], [1280, 900]]) {
        test.describe(`読書ノートの食い違いの3つの時機 ${kind}・幅${width}`, () => {
            test.use({ viewport: { width, height } });
            test.skip(({ browserName }) => kind === 'folder' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');

            for (const [moment, reach] of Object.entries(MOMENTS)) {
                // 箱が1回出て、まだ何も変わっていない
                const arrive = async (page) => {
                    await countBoxes(page);
                    const store = await reach(page, kind);
                    await expect(box(page)).toBeVisible();
                    expect(await boxes(page)).toBe(1);
                    expect(bodyOf(await store.read())).toBe(THEIRS);
                    expect(await draftOf(page)).toBe(MINE);
                    return store;
                };

                test(`${moment}: 書き出しても、選ばずに箱と画面を閉じても、両方の字が残る`, async ({ page }) => {
                    const store = await arrive(page);
                    const [download] = await Promise.all([page.waitForEvent('download'), pick(page, 'export')]);
                    expect(bodyOf(readFileSync(await download.path(), 'utf-8'))).toBe(MINE);
                    await expect(box(page)).toBeVisible();
                    await page.keyboard.press('Escape');
                    await expect(box(page)).toHaveCount(0);
                    await expectOpenWith(page, MINE);
                    await expectStopped(page);
                    const n = await boxes(page);
                    await page.clock.fastForward(30_000);
                    expect(await boxes(page), '待っても箱は出直さない').toBe(n);
                    // 閉じる時に1回だけ。選ばなければ、そのまま閉じる
                    await back(page);
                    await expect(box(page)).toBeVisible();
                    await page.keyboard.press('Escape');
                    await memoClosed(page);
                    await expect(box(page)).toHaveCount(0);
                    expect(await boxes(page)).toBe(n + 1);
                    await page.clock.fastForward(60_000); // 送り直しの見直し (20秒後) が来ても送らない
                    expect(bodyOf(await store.read())).toBe(THEIRS);
                    expect(await draftOf(page)).toBe(MINE);
                });

                test(`${moment}: 「保存先の内容を読み込む」で相手の字になり、続けて書ける`, async ({ page }) => {
                    const store = await arrive(page);
                    await pick(page, 'remote');
                    await expect.poll(() => getBookMemoValue(page)).toBe(THEIRS);
                    await expect(status(page)).toHaveText('保存済み');
                    await expect(bookMemoActButton(page)).toBeHidden();
                    expect(await draftOf(page)).toBe(null);
                    expect(bodyOf(await store.read())).toBe(THEIRS);
                    await setBookMemoValue(page, `${THEIRS}\n続き`);
                    await closeBookMemo(page);
                    await expect.poll(async () => bodyOf(await store.read())).toBe(`${THEIRS}\n続き`);
                    await expect.poll(() => draftOf(page)).toBe(null);
                    expect(await boxes(page)).toBe(1);
                });

                test(`${moment}: 「この端末の内容で保存先を上書き」でこの端末の字になり、開いたまま続けて書ける`, async ({ page }) => {
                    const store = await arrive(page);
                    await pick(page, 'local');
                    await expect(status(page)).toHaveText('保存済み');
                    await expectOpenWith(page, MINE);
                    expect(bodyOf(await store.read())).toBe(MINE);
                    expect(await draftOf(page)).toBe(null);
                    await setBookMemoValue(page, `${MINE}\n続き`);
                    await closeBookMemo(page);
                    await expect.poll(async () => bodyOf(await store.read())).toBe(`${MINE}\n続き`);
                    expect(await boxes(page)).toBe(1);
                });
            }
        });
    }
}

for (const kind of ['hub', 'github']) { // この端末のフォルダの分は local-two-writers-1162.spec.js
    for (const [width, height] of [[390, 844], [1280, 900]]) {
        test.describe(`読書ノートの2台の食い違い ${kind}・幅${width}`, () => {
            test.use({ viewport: { width, height } });

            test('止まった後に閉じ、開き直してまた閉じても、相手の行が保存先に残る', async ({ page }) => {
                const store = await startConflict(page, kind);
                await back(page);
                await expect(box(page)).toBeVisible();
                await page.keyboard.press('Escape');
                await memoClosed(page);
                await openMemo(page, MINE);
                await expect(box(page)).toBeVisible();
                await page.keyboard.press('Escape');
                await expectStopped(page);
                await back(page);
                await expect(box(page)).toBeVisible();
                await page.keyboard.press('Escape');
                await memoClosed(page);
                expect(bodyOf(store.read())).toBe(THEIRS);
                expect(await draftOf(page)).toBe(MINE);
            });

            test('［どちらを残すか選ぶ］で箱が出る。Esc では箱だけ閉じ、もう一度押すと同じ箱が1つ出る', async ({ page }) => {
                const store = await startConflict(page, kind);
                await choose(page);
                await expect(box(page)).toBeVisible();
                await expect(box(page).locator('.cfm-title')).toHaveText(DEF.title);
                await expect(box(page).locator('.cfm-message')).toHaveText(DEF.message());
                await expect(box(page).getByRole('button')).toHaveText(DEF.choices.map((c) => c.label));
                await expect(box(page).getByRole('button', { name: labelOf(DEF.first) })).toBeFocused();
                // 箱も3つのボタンも画面の中に在る
                const vw = page.viewportSize();
                for (const el of [box(page), ...(await box(page).getByRole('button').all())]) {
                    const r = await el.boundingBox();
                    expect(r.x).toBeGreaterThanOrEqual(0);
                    expect(r.y).toBeGreaterThanOrEqual(0);
                    expect(r.x + r.width).toBeLessThanOrEqual(vw.width);
                    expect(r.y + r.height).toBeLessThanOrEqual(vw.height);
                }
                await page.keyboard.press('Escape');
                await expect(box(page)).toHaveCount(0);
                await expectOpenWith(page, MINE);
                await expectStopped(page);
                expect(bodyOf(store.read())).toBe(THEIRS);
                await choose(page);
                await expect(box(page)).toHaveCount(1);
                await expect(box(page)).toBeVisible();
                expect(bodyOf(store.read())).toBe(THEIRS);
            });

            test('閉じる時の箱で「この端末の内容で保存先を上書き」を選ぶと、この端末の本文が保存されて閉じる', async ({ page }) => {
                const store = await startConflict(page, kind);
                await back(page);
                await pick(page, 'local');
                await memoClosed(page);
                await expect(box(page)).toHaveCount(0);
                await expect.poll(() => bodyOf(store.read())).toBe(MINE);
            });

            test('［この端末の内容を書き出す］で .md が落ち、何も変わらず箱が出直す', async ({ page }) => {
                const store = await startConflict(page, kind);
                await choose(page);
                const [download] = await Promise.all([page.waitForEvent('download'), pick(page, 'export')]);
                expect(download.suggestedFilename()).toBe(FILE);
                expect(bodyOf(readFileSync(await download.path(), 'utf-8'))).toBe(MINE);
                await expect(toastOf(page, DEF.exported)).toBeVisible();
                await expect(box(page)).toBeVisible();
                await expectOpenWith(page, MINE);
                expect(bodyOf(store.read())).toBe(THEIRS);
            });

            test('戻るで閉じる道でも箱が1回出る。箱が出ている間の戻るは、選ばずに両方を残して閉じる', async ({ page }) => {
                const store = await startConflict(page, kind);
                const at = page.url();
                await page.goBack();
                await expect(box(page)).toBeVisible();
                await expectOpenWith(page, MINE);
                await page.goBack();
                await expect(box(page)).toHaveCount(0);
                await memoClosed(page);
                expect(bodyOf(store.read())).toBe(THEIRS);
                expect(await draftOf(page)).toBe(MINE);
                expect(new URL(page.url()).pathname).toBe(new URL(at).pathname); // アプリの外へ出ていない
                // 開き直すと箱がもう1回出る。選んだ後は、戻るでそのまま閉じる
                await openMemo(page, MINE);
                await expect(box(page)).toBeVisible();
                await pick(page, 'local');
                await expect(status(page)).toHaveText('保存済み');
                expect(bodyOf(store.read())).toBe(MINE);
                await page.goBack();
                await memoClosed(page);
                await expect(box(page)).toHaveCount(0);
            });
        });
    }
}

// 通信の途中・失敗・相手が消した時 (幅では変わらないので、保存先ごとに1つの幅で見る)
for (const [kind, width, height] of [['hub', 390, 844], ['github', 1280, 900]]) {
    test.describe(`読書ノートの2台の食い違いの端 ${kind}・幅${width}`, () => {
        test.use({ viewport: { width, height } });

        test('選んだ後の通信の間に「←」を重ねて押しても、箱は増えず1回だけ書く', async ({ page }) => {
            const store = await startConflict(page, kind);
            await choose(page);
            await expect(box(page)).toBeVisible();
            // 箱が出ている間: 箱の下の「←」を直に押す
            await page.locator('#book-memo-fs-back').dispatchEvent('click');
            await expect(box(page)).toHaveCount(1);
            const t = await watchMemoTraffic(page);
            let release;
            t.hold = new Promise((r) => { release = r; });
            await pick(page, 'local');
            await expect(status(page)).toHaveText('保存中');
            await back(page);
            await back(page);
            await expect(box(page)).toHaveCount(0);
            expect(t.puts).toBe(0);
            release();
            await expect(status(page)).toHaveText('保存済み');
            expect(t.puts).toBe(1);
            await expect(box(page)).toHaveCount(0);
            expect(bodyOf(store.read())).toBe(MINE);
        });

        for (const [v, text] of [['remote', '読み込めませんでした。'], ['local', DEF.overwriteFailed]]) {
            test(`「${labelOf(v)}」の読み直しに失敗したら、何も変えずに知らせて選び直せる`, async ({ page }) => {
                const store = await startConflict(page, kind);
                await choose(page);
                await expect(box(page)).toBeVisible();
                const t = await watchMemoTraffic(page);
                t.failReads = true;
                await pick(page, v);
                await expect(toastOf(page, text)).toBeVisible({ timeout: 30_000 });
                await expect(box(page)).toBeVisible();
                await expectOpenWith(page, MINE);
                await expectStopped(page);
                expect(t.puts).toBe(0);
                expect(bodyOf(store.read())).toBe(THEIRS);
                t.failReads = false;
                await pick(page, v);
                if (v === 'remote') await expect.poll(() => getBookMemoValue(page)).toBe(THEIRS);
                else await expect.poll(() => store.read() && bodyOf(store.read())).toBe(MINE);
            });
        }

        test('相手が消していた時の「読み込む」は、開いた時と同じくテンプレートから', async ({ page }) => {
            const store = await startConflict(page, kind, (s) => s.remove());
            await choose(page);
            await pick(page, 'remote');
            await expect(box(page)).toHaveCount(0);
            await expect.poll(() => getBookMemoValue(page)).not.toContain('Aの行');
            await expect(status(page)).toHaveText('');
            expect(await hasBookMemoEditor(page)).toBe(true);
            expect(store.read()).toBe(null);
        });

        test('相手が消していた時の「上書き」は、この端末の本文で作り直す', async ({ page }) => {
            const store = await startConflict(page, kind, (s) => s.remove());
            await back(page);
            await pick(page, 'local');
            await memoClosed(page);
            await expect.poll(() => bodyOf(store.read())).toBe(MINE);
        });
    });
}

// 保存の通信の間に閉じて別の本の読書ノートを開いた時、前の保存の終わりが後から開いた方に触らない
const ASIN2 = 'B000000002';
const SECOND = '2冊目に書いた字';
const OWN = /^(保存中|保存済み)$/; // 2冊目の自分の状態の字。1冊目の「保存できませんでした」「未保存」は出ない
for (const [kind, width, height] of [['hub', 390, 844], ['github', 1280, 900]]) {
    test.describe(`読書ノートの保存の途中に別の本を開く ${kind}・幅${width}`, () => {
        test.use({ viewport: { width, height } });

        // 1冊目の保存を通信の途中で止めたまま閉じ、2冊目を開いて書いた所まで。続きは release で流す
        async function openSecondWhileSaving(page, other) {
            const store = await startWriting(page, kind, other);
            const t = await watchMemoTraffic(page);
            let release;
            t.holdPut = new Promise((r) => { release = r; });
            await closeBookMemo(page); // 送信の終わりは待たされない
            await expect.poll(() => t.puts).toBe(1);
            await openBookMemoInAppEditor(page, ASIN2);
            await waitForBookMemoEditor(page);
            await setBookMemoValue(page, SECOND);
            await expect(status(page)).toHaveText(OWN);
            return { store, t, release };
        }
        const expectSecondUntouched = async (page) => {
            await expectOpenWith(page, SECOND);
            await expect(page.locator('#book-memo-modal')).toBeVisible();
            await expect(status(page)).toHaveText(OWN);
            await expect(box(page)).toHaveCount(0);
            // 2冊目は「←」でふつうに保存して閉じる
            const sent = page.waitForResponse((r) => decodeURIComponent(r.url()).includes(`books/${ASIN2}__`) && r.request().method() === 'PUT' && r.ok());
            await closeBookMemo(page);
            await sent;
        };

        test('前の保存が通っても、後から開いた方は閉じず、書いた字も残る', async ({ page }) => {
            const { store, release } = await openSecondWhileSaving(page, () => {});
            release();
            await expect.poll(() => bodyOf(store.read())).toBe(MINE);
            await expect.poll(() => page.evaluate((a) => !!window.bookshelf.userData.notes[a]?.hasDetailMemo, ASIN)).toBe(true);
            await page.waitForTimeout(1000); // 「何も起きない」を見るための間
            await expectSecondUntouched(page);
        });

        for (const [name, other, failPut, note] of [['失敗して', () => {}, true, '保存できませんでした。通信を確かめてください。'], ['別の端末の変更で止まって', (s) => s.write(THEIRS), false, DEF.title]]) {
            test(`前の保存が${name}も、後から開いた方の帯に字を出さず、箱も出さない。知らせは出て、書きかけも残る`, async ({ page }) => {
                const { t, release } = await openSecondWhileSaving(page, other);
                t.failPut = failPut;
                release();
                await expect(toastOf(page, note)).toBeVisible({ timeout: 40_000 });
                expect(await draftOf(page)).toBe(MINE);
                await page.waitForTimeout(500); // 「何も起きない」を見るための間
                await expectSecondUntouched(page);
            });
        }
    });
}

// イシュー#1204: 本の詳細に読書ノートの中身が出る。読むだけで照合の版が進み、送れていない字が相手の字を上書きしないか、
// 逆に、読んだだけで余計な箱が出ないかを、3つの保存先で見る。
// 詳細の読みは、中身を見るだけで版の控えを動かさない読み (peek)。届く前の字が在る間は、そもそも保存先を読まない
{
    const body = (page) => page.locator('#book-detail-pane [data-note-body]');
    const row = (page) => page.locator('#book-detail-pane [data-note-state]');
    const noteBtn = (page) => page.locator('#book-detail-pane .memo-file-btn');
    const showDetail = async (page) => { await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN); await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible(); };
    const leaveDetail = async (page) => {
        await page.locator('#mobile-detail-back:visible, #book-detail-pc-close:visible').click();
        await expect(page.locator('#book-detail-pane .bd-title')).toHaveCount(0);
    };
    /** 読書ノートのファイルへの読み・書きを失敗させるつまみ。フォルダは、ブラウザの読み書きの口で失敗させる */
    async function breaker(page, kind) {
        if (kind !== 'folder') { const t = await watchMemoTraffic(page); return { writes: async (on) => { t.failPut = on; }, reads: async (on) => { t.failReads = on; } }; }
        await page.evaluate((head) => {
            const own = (h) => h.name.startsWith(head);
            const [w, g] = [FileSystemFileHandle.prototype.createWritable, FileSystemFileHandle.prototype.getFile];
            FileSystemFileHandle.prototype.createWritable = function (...a) { if (window.__failMemoWrite && own(this)) throw new Error('書けない'); return w.apply(this, a); };
            FileSystemFileHandle.prototype.getFile = function (...a) { if (window.__failMemoRead && own(this)) throw new Error('読めない'); return g.apply(this, a); };
        }, `${ASIN}__`);
        return { writes: (on) => page.evaluate((v) => { window.__failMemoWrite = v; }, on), reads: (on) => page.evaluate((v) => { window.__failMemoRead = v; }, on) };
    }

    for (const kind of Object.keys(STORES)) {
        for (const [width, height] of [[390, 844], [1280, 900]]) {
            test.describe(`本の詳細で読む時の2台の食い違い ${kind}・幅${width}`, () => {
                test.use({ viewport: { width, height } });
                test.skip(({ browserName }) => kind === 'folder' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
                test.beforeEach(() => { test.setTimeout(120_000); }); // 2台目の起動と送信の失敗の待ちが入る。機械が混むと、iPhone 相当の幅1280 は描くのが遅い

                // 書いて閉じたが届かず、その間に別の端末が同じ読書ノートを書いた所まで
                async function unsentThenOther(page) {
                    await countBoxes(page);
                    const store = await STORES[kind](page);
                    await store.boot(BASE);
                    const cut = await breaker(page, kind);
                    await showDetail(page);
                    await expect(body(page)).toContainText(BASE);
                    await noteBtn(page).click();
                    await waitForBookMemoEditor(page);
                    await setBookMemoValue(page, MINE);
                    await cut.writes(true);
                    await closeBookMemo(page);
                    await expect(row(page)).toContainText('保存できませんでした。', { timeout: 30_000 });
                    await expect(body(page)).toContainText('Aの行');
                    await leaveDetail(page);
                    if (kind === 'folder') await cut.writes(false); // 相手の書き込みも同じ口を通る
                    await store.otherDevice(THEIRS);
                    return { store, cut };
                }
                async function expectBothKept(page, store) {
                    await expect(row(page)).not.toHaveText(/^(保存中|未保存)$/, { timeout: 30_000 }); // 送り終わるか、止まる
                    expect(bodyOf(await store.read()), '相手の字を上書きしない').toBe(THEIRS);
                    await expect(row(page)).toContainText(DEF.title, { timeout: 30_000 });
                    await expect(row(page).getByRole('button')).toHaveText('どちらを残すか選ぶ');
                    await expect(body(page)).toContainText('Aの行');
                    expect(bodyOf(await store.read()), '相手の字が保存先に残る').toBe(THEIRS);
                    expect(await draftOf(page), 'この端末の字も残る').toBe(MINE);
                    expect(await boxes(page), '箱は自動で出ない').toBe(0);
                    await row(page).getByRole('button').click();
                    await expect(box(page)).toBeVisible();
                    await expect.poll(() => getBookMemoValue(page)).toBe(MINE);
                    expect(await boxes(page)).toBe(1);
                }

                test('送れていない字が在る間に別の端末が書き、詳細を開き直して［もう一度保存］を押すと、止まって相手の字が残る', async ({ page }) => {
                    const { store, cut } = await unsentThenOther(page);
                    await showDetail(page);
                    await expect(body(page), '届く前の字が出る').toContainText('Aの行');
                    await cut.writes(false);
                    const again = row(page).getByRole('button', { name: 'もう一度保存' });
                    // 書けない間に始まっていた送信が、後から失敗で終わる事がある。利用者と同じく、ボタンが出ている間は押す
                    await expect(async () => {
                        if (await again.isVisible()) await again.click({ timeout: 10_000 });
                        await expect(row(page)).toContainText(DEF.title, { timeout: 3000 });
                    }).toPass({ timeout: 60_000 });
                    await expectBothKept(page, store);
                });

                test('送れていない字が在る間に別の端末が書き、通信が戻って自動で送り直しても、止まって相手の字が残る', async ({ page, context }) => {
                    const { store, cut } = await unsentThenOther(page);
                    await showDetail(page);
                    await context.setOffline(true);
                    await cut.writes(false);
                    await context.setOffline(false);
                    await expectBothKept(page, store);
                });

                test('書く画面を開いた後に、後ろの詳細が相手の新しい中身を読んでも、古い元から書いた字は止まる', async ({ page, context }) => {
                    await countBoxes(page);
                    const store = await STORES[kind](page);
                    await store.boot(BASE);
                    const cut = await breaker(page, kind);
                    await cut.reads(true);
                    await showDetail(page);
                    await expect(row(page)).toContainText('読書ノートを読み込めませんでした。', { timeout: 30_000 });
                    await cut.reads(false);
                    await openMemo(page, BASE); // 読めなかった本でも、⌘K から書く画面は開ける
                    await store.otherDevice(THEIRS);
                    await context.setOffline(true); await context.setOffline(false); // 通信が戻ると、読めなかった詳細が自分で読み直す
                    await expect(row(page)).toHaveText('', { timeout: 30_000 });
                    await expect(body(page)).toContainText('前の行');
                    await setBookMemoValue(page, MINE);
                    await closeBookMemo(page);
                    await expectBothKept(page, store);
                });

                test('詳細で相手の新しい中身を読んでから、書く画面を開いて書くと、箱が出ずに続きとして届く', async ({ page }) => {
                    await countBoxes(page);
                    const store = await STORES[kind](page);
                    await store.boot(BASE);
                    await showDetail(page);
                    await expect(body(page)).toContainText(BASE);
                    await leaveDetail(page);
                    await store.otherDevice(THEIRS);
                    await showDetail(page);
                    await expect(body(page)).toContainText('Bの行');
                    await noteBtn(page).click();
                    await waitForBookMemoEditor(page);
                    await expect.poll(() => getBookMemoValue(page)).toBe(THEIRS);
                    await setBookMemoValue(page, `${THEIRS}\n続き`);
                    await closeBookMemo(page);
                    await expect.poll(async () => bodyOf(await store.read())).toBe(`${THEIRS}\n続き`);
                    await expect(row(page)).toHaveText('');
                    await expect(body(page)).toContainText('続き');
                    expect(await draftOf(page)).toBe(null);
                    expect(await boxes(page)).toBe(0);
                });
            });
        }
    }
}
