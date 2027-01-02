// イシュー#594: 長文メモのファイル (private/books/<ASIN>__<題名>.md) が、本の削除・題名の変更・
// ASIN の変更のあとも保存先に取り残されないこと、題名や ASIN を変えてもメモが新しい名前で読めること。
// 3つの保存先 (Asayake アカウント・GitHub・ローカルフォルダ) で同じ3操作を流す回帰テスト
// (門の E2E には数えない。確認の対象が画面ではなく保存先の中身のため)。
//
// 保存先の模擬は、ハブが tests/e2e/helpers/gate-hub.js、GitHub とローカルが storage-fakes.js (イシュー#587)。状態は Node 側にあり、
// ページを再読込しても残る。題名・ASIN の変更とメモの読み書きは画面の操作で行う。
// 本の追加 (前提づくり) も画面の操作 (設定の「蔵書」→ 本を手動で追加)。例外は本の削除で、アプリの処理 (deleteBook) を呼ぶ。
// 本の削除は、origin/main (66d9ac4) の画面に押せるボタンが無いため (js/screens/book-detail.js:393 の
// .delete-btn を描く箇所が無い)。deleteBook 自身の確認ダイアログ (confirm) は画面と同じく通す。
import { test, expect } from './helpers/test-base.js';
import { chooseFolderForTest } from './helpers/gate-local.js';
import { expectManualAdded } from './helpers/manual-add.js';
import { createHubStateForTest, seedHubLoginForTest, mockHubForTest, hubStoreForTest } from './helpers/gate-hub.js';
import { installFakeGitHub, FAKE_GITHUB, installFakeLocalFolder } from './helpers/storage-fakes.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';
import { waitForBookMemoEditor, setBookMemoValue, getBookMemoValue } from './helpers/book-memo.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { pinnedMemoLanded } from './helpers/plugin-store.js';

// 画面の操作が詰まった時に、テスト全体の制限時間 (60秒) まで待たずに落とす
test.use({ actionTimeout: 10_000 });

const ASIN = 'B0MEMO5941';
const NEW_ASIN = 'B0MEMO5942';
const BODY = 'MEMO-BODY-594 長文メモの本文';

// 長文メモのファイル名の作り方 (js/storage.js sanitizeFileName と同じ: 使えない文字と空白を _ にし、50字で切る)
const fileTitle = (t) => (t ? t.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_').slice(0, 50) : '') || 'untitled';
const memoPath = (asin, title) => `private/books/${asin}__${fileTitle(title)}.md`;

// 題名の2通り: ふつうの題名と、ファイル名に使えない文字・空白を含む題名
const TITLE_CASES = [
    { label: '', title: 'メモの本', newTitle: '題名を変えた本' },
    { label: '・使えない文字と空白を含む題名', title: 'メモ: 本/特殊?"<>|*\\ 題', newTitle: '題名 を/変えた:本?' }
];

const confirmOk = async (page) => {
    const cfm = page.locator('.cfm-overlay');
    await cfm.waitFor({ state: 'visible' });
    await cfm.locator('.cfm-ok').click();
    await cfm.waitFor({ state: 'hidden' });
};

/** 保存先の library.json にある本 (asin → title) */
const remoteBooks = async (remote) => {
    const lib = await remote.readJSON('private/library.json');
    const books = lib && Array.isArray(lib.books) ? lib.books : [];
    return Object.fromEntries(books.map((b) => [b.asin, b.title]));
};

/** 保存先の private/books/ にあるファイル名の一覧 */
const remoteMemoFiles = async (remote) => (await remote.list('private/books')) || [];

// 起動の手順は tests/e2e/shelf-file-delete.spec.js (イシュー#587) と同じ
async function bootWithHub(page) {
    const state = createHubStateForTest({ usedBytes: 0, email: 'memo-file@example.com' });
    await seedHubLoginForTest(page, state, { method: 'hub', library: false });
    await mockHubForTest(page, state);
    const hub = hubStoreForTest(state);
    await page.goto('index.html');
    // 端末にもアカウントにも何も無いので、聞かずに初期化される (イシュー#1166)
    await expect.poll(() => hub.has('private/bookshelves/all.json')).toBe(true);
    // 起動の後に1回、widget-pack がピン留めメモの初めの本文を自分の data へ書く。届くまで待ってから返す (path を問わない失敗の注入を遅れた1回が食わないように・イシュー#997)
    await expect.poll(() => pinnedMemoLanded((p) => hub.has(p)), { timeout: 15_000 }).toBe(true);
    return hub;
}

async function bootWithGitHub(page) {
    const gh = await installFakeGitHub(page);
    await page.addInitScript((cfg) => {
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'github',
            github: { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, basePath: '', token: 'ght_test' }
        }));
    }, FAKE_GITHUB);
    await page.goto('index.html');
    await confirmOk(page);
    await expect.poll(() => gh.has('private/bookshelves/all.json')).toBe(true);
    // 起動の後に1回、widget-pack がピン留めメモの初めの本文を自分の data へ書く。届くまで待ってから返す (path を問わない失敗の注入を遅れた1回が食わないように・イシュー#997)
    await expect.poll(() => pinnedMemoLanded((p) => gh.has(p)), { timeout: 15_000 }).toBe(true);
    return gh;
}

async function bootWithLocalFolder(page) {
    const local = await installFakeLocalFolder(page);
    await page.addInitScript(() => {
        // 保存先を「この端末のフォルダ」に決めた人 (決めた印つき・イシュー#596。印の無い local は設定がハブを見せる)
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
    });
    await page.goto('index.html');
    await waitForAppLoaded(page);
    await openSettingsByClick(page, 'sync-section');
    await chooseFolderForTest(page);
    await expect.poll(() => local.has('private/bookshelves/all.json'), { message: '選んだフォルダが初期化される' }).toBe(true);
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).toBeHidden();
    return local;
}

const BACKENDS = [
    { name: 'Asayake アカウント', boot: bootWithHub },
    { name: 'GitHub', boot: bootWithGitHub },
    { name: 'ローカルフォルダ', boot: bootWithLocalFolder }
];

// 落ちた時に原因を見るための記録 (本の一覧・未保存ありの印・画面に出ている確認や画面・console・保存先の library.json)。
// 8b6dab5 で定義だけが消え、呼び出しが ReferenceError になっていたので戻した (イシュー#614)
let consoleLines = [];
test.beforeEach(({ page }) => {
    consoleLines = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleLines.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
    page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message.slice(0, 300)}`));
});

async function attachDiag(page, remote, label) {
    const app = await page.evaluate(() => ({
        books: (window.bookshelf.books || []).map((b) => `${b.asin}:${b.title}`),
        pendingSync: localStorage.getItem('virtualBookshelf_pendingSync'),
        shown: Array.from(document.querySelectorAll('.cfm-overlay, .modal.show, [role="dialog"], [role="alertdialog"]'))
            .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
            .map((el) => `${el.id || el.className}: ${(el.innerText || '').replace(/\s+/g, ' ').slice(0, 160)}`),
        status: (document.getElementById('app-status-bar') || {}).innerText || ''
    })).catch((e) => ({ evaluateError: e.message }));
    const remoteLibrary = await remote.readJSON('private/library.json');
    const body = JSON.stringify({ label, app, remoteLibrary, console: consoleLines }, null, 2);
    console.log(`DIAG ${body}`);
    await test.info().attach(label, { body, contentType: 'application/json' });
}

/** 前提づくり: 画面の操作 (設定の「蔵書」→ 本を手動で追加) で本を1冊足し、保存先の library.json に届くまで待つ
 *  (#587 の E2E と同じく「画面の操作 → 保存先を poll」。手順は dashboard-stats-after-manual-add.spec.js と同じ)。
 *  addBookManually を直接呼ぶと、起動時の読み込みが終わる前に足した本が読み込みで上書きされて消えることがあった
 *  (step4 の e2e-diff の全体並列実行で1回・594-results.md) */
async function addBook(page, remote, asin, title) {
    await openSettingsByClick(page, 'library-section');
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.locator('#add-book-manually').click();
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
    await expectManualAdded(page, asin, title);
    await page.locator('#add-book-modal-close').click();
    await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
    if (await page.locator('#settings-modal').isVisible()) {
        await escapeOutOfSettings(page);
        await expect(page.locator('#settings-modal')).toBeHidden();
    }
    try {
        await expect.poll(async () => (await remoteBooks(remote))[asin], { message: `本 ${asin} が保存先に届く` }).toBe(title);
    } catch (e) {
        await attachDiag(page, remote, `本 ${asin} が保存先に届かなかった`);
        throw e;
    }
}

/** 「すべての本」の一覧から本をクリックして、右の詳細を開く */
async function openDetail(page, asin) {
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator(`#bookshelf .book-item[data-asin="${asin}"]`).click();
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
}

/** 詳細の「長文メモを書く/開く」からアプリ内エディタを開き、いまの本文を返す (閉じずに返す) */
async function openMemoFromDetail(page, asin) {
    await openDetail(page, asin);
    await page.locator(`#book-detail-pane .memo-file-btn[data-asin="${asin}"]`).click();
    await waitForBookMemoEditor(page);
    return getBookMemoValue(page);
}

/** 詳細から長文メモを書き、「←」で閉じて、保存先にファイルが届き詳細のボタンが「開く」に変わるまで待つ (送信は閉じた後も続く・イシュー#1173) */
async function writeMemo(page, remote, asin, title) {
    await openMemoFromDetail(page, asin);
    await setBookMemoValue(page, BODY);
    // 利用者の操作に合わせて「←」を押す (スマホでは Esc を押せない)。画面が閉じたのを確かめてから進む
    await page.locator('#book-memo-fs-back').click();
    await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
    await expect.poll(() => remote.has(memoPath(asin, title)), { message: `${memoPath(asin, title)} が保存先に書かれる` }).toBe(true);
    await expect(page.locator(`#book-detail-pane .memo-file-btn[data-asin="${asin}"]`)).toHaveText('編集');
    await expect(page.locator('#book-detail-pane [data-note-state]')).toHaveText(''); // 送り終わった (届くまで「保存中」・イシュー#1204)
}

/** 詳細の編集モードで題名・ASIN を書き換え (ASIN は［変更］を押す)、［編集を終える］を押す */
async function editBook(page, asin, { title, newAsin }) {
    await openDetail(page, asin);
    await page.locator(`#app-detail .edit-mode-btn[data-asin="${asin}"]`).click();
    if (title !== undefined) await page.locator(`#book-detail-pane .edit-title[data-asin="${asin}"]`).fill(title);
    if (newAsin !== undefined) {
        await page.locator(`#book-detail-pane .edit-original-asin[data-asin="${asin}"]`).fill(newAsin);
        await page.locator('#book-detail-pane [data-info-field="asin"] .bd-number-btn').click();
        await expect(page.locator('#book-detail-pane .edit-original-asin')).toHaveValue(newAsin); // 新しい番号の本として開き直した (イシュー#1212)
    }
    await page.locator(`#app-detail .cancel-edit-btn[data-asin="${newAsin ?? asin}"]`).click();
}

/** 保存先の観測を、期待の値になるか timeout まで待って最後の値を返す (落とさずに全観測点を記録するため) */
async function settle(fn, want, timeout = 8000) {
    const end = Date.now() + timeout;
    let v = await fn();
    while (v !== want && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 250));
        v = await fn();
    }
    return v;
}

/** 保存先の様子を結果に添付する (落ちた時に、どのファイルが残ったか・どんな削除要求が来たかを見る) */
async function attachRemoteState(remote) {
    await test.info().attach('保存先の private/books', {
        body: JSON.stringify({ files: await remoteMemoFiles(remote), deleteRequests: remote.deleteRequests || null }, null, 2),
        contentType: 'application/json'
    });
}

for (const { name, boot } of BACKENDS) for (const { label, title: TITLE, newTitle: NEW_TITLE } of TITLE_CASES) {
    test.describe(`長文メモのファイルが取り残されない: ${name}${label} (イシュー#594)`, () => {
        test('本を削除すると、保存先からその本の長文メモのファイルが消える', async ({ page }) => {
            const remote = await boot(page);
            await addBook(page, remote, ASIN, TITLE);
            await writeMemo(page, remote, ASIN, TITLE);

            // deleteBook の確認はアプリ独自の確認画面 (.cfm-overlay「…を完全削除しますか？」)。native の confirm ではない
            // (step3 の実測: dialog イベントは0件・確認画面が出たまま deleteBook が待っていた)。
            // 画面に削除ボタンは無い (js/screens/book-detail.js:393) ので deleteBook を呼び、確認画面で OK を押す
            await page.evaluate((asin) => {
                window.__e2eDelete = 'running';
                window.bookshelf.deleteBook(asin).then(() => { window.__e2eDelete = 'done'; }, (e) => { window.__e2eDelete = `error: ${e.message}`; });
            }, ASIN);
            await expect(page.locator('.cfm-overlay')).toContainText('完全削除しますか');
            await confirmOk(page);
            try {
                await expect.poll(() => page.evaluate(() => window.__e2eDelete), { message: 'deleteBook が終わる' }).toBe('done');
                await expect.poll(async () => Object.keys(await remoteBooks(remote)), { message: '削除後の library.json が保存先に届く' }).not.toContain(ASIN);
            } catch (e) {
                await attachDiag(page, remote, 'deleteBook が終わらない／削除が届かない');
                throw e;
            }
            try {
                await expect.poll(() => remote.has(memoPath(ASIN, TITLE)), {
                    timeout: 8000,
                    message: `削除した本の長文メモ ${memoPath(ASIN, TITLE)} が保存先に残っていない`
                }).toBe(false);
            } finally {
                await attachRemoteState(remote);
            }
        });

        test('題名を変えると、長文メモが新しい名前で読め、古いファイルが残らない', async ({ page }) => {
            const remote = await boot(page);
            await addBook(page, remote, ASIN, TITLE);
            await writeMemo(page, remote, ASIN, TITLE);

            await editBook(page, ASIN, { title: NEW_TITLE });
            await expect.poll(async () => (await remoteBooks(remote))[ASIN], { message: '新しい題名が保存先に届く' }).toBe(NEW_TITLE);

            try {
                // 3つの観測点を全部記録する (1つ目で止めない)
                expect.soft(await settle(() => remote.has(memoPath(ASIN, NEW_TITLE)), true), `新しい名前 ${memoPath(ASIN, NEW_TITLE)} が保存先にある`).toBe(true);
                expect.soft(await settle(() => remote.has(memoPath(ASIN, TITLE)), false), `古い名前 ${memoPath(ASIN, TITLE)} が保存先に残っていない`).toBe(false);
                const shown = await openMemoFromDetail(page, ASIN);
                expect.soft(shown, '題名を変えた後に詳細から長文メモを開くと、書いた本文が出る').toContain(BODY);
            } finally {
                await attachRemoteState(remote);
            }
        });

        test('ASIN を変えると、長文メモが新しい名前で読め、古いファイルが残らない', async ({ page }) => {
            const remote = await boot(page);
            await addBook(page, remote, ASIN, TITLE);
            await writeMemo(page, remote, ASIN, TITLE);

            await editBook(page, ASIN, { newAsin: NEW_ASIN });
            await expect.poll(async () => Object.keys(await remoteBooks(remote)), { message: '新しい ASIN が保存先に届く' }).toEqual([NEW_ASIN]);

            try {
                expect.soft(await settle(() => remote.has(memoPath(NEW_ASIN, TITLE)), true), `新しい名前 ${memoPath(NEW_ASIN, TITLE)} が保存先にある`).toBe(true);
                expect.soft(await settle(() => remote.has(memoPath(ASIN, TITLE)), false), `古い名前 ${memoPath(ASIN, TITLE)} が保存先に残っていない`).toBe(false);
                const shown = await openMemoFromDetail(page, NEW_ASIN);
                expect.soft(shown, 'ASIN を変えた後に詳細から長文メモを開くと、書いた本文が出る').toContain(BODY);
            } finally {
                await attachRemoteState(remote);
            }
        });
    });
}

const FAILABLE = BACKENDS.filter((b) => b.name !== 'ローカルフォルダ');
const TITLE = 'メモの本';
const NEW_TITLE = '題名を変えた本';

for (const { name, boot } of BACKENDS) {
    test.describe(`長文メモ: 変更してすぐ再読込 ${name} (イシュー#594)`, () => {
        // 長文メモを移す記録が再読込をまたいで効くことを見る。#602 (未反映の印がある時は手元を採る) の後に fixme を外した。
        // ただしこの3本は、直前の長文メモの保存の印が残っている間に題名を変えるので、その印への相乗りで緑だった
        // (題名の編集そのものが印を立てるかは見ていない・614-results.md step1)。題名の編集が戻らないことの回帰は
        // 下の「本の編集: 前の保存が終わってから題名を変える」(イシュー#614) が本来のもの
        test('題名を変えてすぐ再読込しても、新しい名前で読め、次の保存で古いファイルが消える', async ({ page }) => {
            const remote = await boot(page);
            await addBook(page, remote, ASIN, TITLE);
            await writeMemo(page, remote, ASIN, TITLE);

            await editBook(page, ASIN, { title: NEW_TITLE });
            // アプリに新しい題名が入り、移す記録が端末に残った所で、保存先への保存が終わるのを待たずに再読込する
            await expect.poll(() => page.evaluate((a) => (window.bookshelf.books.find((b) => b.asin === a) || {}).title, ASIN), { message: 'アプリに新しい題名が入る' }).toBe(NEW_TITLE);
            await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes') || ''), { message: '移す記録が端末に残る' }).toContain('memo-move');
            // 端末に「未保存あり」の印 (saveUserData が立て、保存の成功で外す) が立っている間に再読込する
            await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), { message: '未保存ありの印が立つ' }).toBe('1');
            await page.reload();

            try {
                await expect.poll(async () => (await remoteBooks(remote))[ASIN], { message: '再読込の後の保存で新しい題名が届く' }).toBe(NEW_TITLE);
            } catch (e) {
                await attachDiag(page, remote, '再読込の後に新しい題名が届かない');
                console.log(`DIAG pending ${await page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes'))} pendingSync=${await page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'))} appTitle=${await page.evaluate((a) => (window.bookshelf.books.find((b) => b.asin === a) || {}).title, ASIN)}`);
                throw e;
            }
            try {
                expect.soft(await settle(() => remote.has(memoPath(ASIN, NEW_TITLE)), true), '新しい名前が保存先にある').toBe(true);
                expect.soft(await settle(() => remote.has(memoPath(ASIN, TITLE)), false), '古い名前が保存先に残っていない').toBe(false);
                expect.soft(await openMemoFromDetail(page, ASIN), '再読込の後も新しい題名で本文が出る').toContain(BODY);
            } finally {
                await attachRemoteState(remote);
            }
        });
    });
}

// 題名の編集そのものが未反映の印を立て、保存先へ送られること (イシュー#614)。前の保存が終わって印が消えてから
// 編集する (直前の保存の印に相乗りしない)。修正前は3保存先とも、再読込しないと保存先へ送られず、すぐ再読込すると
// アプリも保存先も古い題名に戻った (614-results.md step1 の実測2)
for (const { name, boot } of BACKENDS) {
    test.describe(`本の編集: 前の保存が終わってから題名を変える ${name} (イシュー#614)`, () => {
        async function editAfterSaved(page, remote) {
            await addBook(page, remote, ASIN, TITLE);
            await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), {
                timeout: 15_000, message: '前の保存が終わり、未反映の印が消える'
            }).toBeNull();
            await editBook(page, ASIN, { title: NEW_TITLE });
        }

        test('再読込しなくても、題名の変更が保存先に届く', async ({ page }) => {
            const remote = await boot(page);
            await editAfterSaved(page, remote);
            try {
                await expect.poll(async () => (await remoteBooks(remote))[ASIN], { timeout: 15_000, message: '新しい題名が保存先に届く' }).toBe(NEW_TITLE);
            } catch (e) {
                await attachDiag(page, remote, '題名の変更が保存先に届かない');
                throw e;
            }
        });

        test('編集を終えてすぐ再読込しても、題名が戻らず保存先にも届く', async ({ page }) => {
            const remote = await boot(page);
            await editAfterSaved(page, remote);
            // 「編集を終える」の直後に、印も保存も待たずに再読込する
            await page.reload();
            try {
                await expect.poll(async () => (await remoteBooks(remote))[ASIN], { timeout: 15_000, message: '再読込の後に新しい題名が保存先に届く' }).toBe(NEW_TITLE);
                await expect.poll(() => page.evaluate((a) => ((window.bookshelf && window.bookshelf.books) || []).find((b) => b.asin === a)?.title, ASIN), {
                    timeout: 15_000, message: '再読込の後のアプリの題名が新しい題名'
                }).toBe(NEW_TITLE);
            } catch (e) {
                await attachDiag(page, remote, '再読込の後に題名が戻った');
                throw e;
            }
        });
    });
}

// ローカルの保存は1ファイルずつ書き、library.json が先・版の印 (sync-stamp.json) が最後 (js/storage.js syncBatch)。
// 保存が library.json の後で切れたまま再読込すると、読込の決め方が自分の書きかけを「他の端末の更新」と見誤り、
// 読込時の3択が出て保存が止まっていた (イシュー#656。上の「変更してすぐ再読込 ローカルフォルダ」が負荷のある時に落ちた原因)。
// 決まった形で起こす: 印が立っている間、library.json 以外のファイルの書き込み・削除を返さない (保存が library.json の後で
// 止まる)。印は window に置く＝再読込で外れる
// もう1つの印 __e2eStopAtMemoFile は .md だけで止める＝新しい名前のファイルは作られ、中身が入る前に切れる (イシュー#1176)
async function installLocalWriteStopAfterLibrary(page) {
    await page.addInitScript(() => {
        const never = () => new Promise(() => {});
        const stop = (name) => (window.__e2eStopAfterLibrary === true && name !== 'library.json')
            || (window.__e2eStopAtMemoFile === true && name.endsWith('.md'));
        const cw = FileSystemFileHandle.prototype.createWritable;
        FileSystemFileHandle.prototype.createWritable = function (...a) {
            if (stop(this.name)) { window.__e2eStopped = (window.__e2eStopped || 0) + 1; return never(); }
            return cw.apply(this, a);
        };
        const re = FileSystemDirectoryHandle.prototype.removeEntry;
        FileSystemDirectoryHandle.prototype.removeEntry = function (name, ...a) {
            if (stop(name)) { window.__e2eStopped = (window.__e2eStopped || 0) + 1; return never(); }
            return re.call(this, name, ...a);
        };
    });
}

test.describe('ローカルの保存が library.json の後で切れたまま再読込 (イシュー#656)', () => {
    /** 前の保存が終わってから印を立てて題名を変え、保存が library.json を書いて止まった所で再読込する。止める前の版の印を返す */
    async function editAndCutAfterLibrary(page, local) {
        await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), {
            timeout: 15_000, message: '前の保存が終わり、未反映の印が消える'
        }).toBeNull();
        const stampBefore = await local.readJSON('private/sync-stamp.json');
        await page.evaluate(() => { window.__e2eStopAfterLibrary = true; });
        await editBook(page, ASIN, { title: NEW_TITLE });
        await expect.poll(async () => (await remoteBooks(local))[ASIN], { timeout: 15_000, message: '保存が library.json (新しい題名) を書く' }).toBe(NEW_TITLE);
        await expect.poll(() => page.evaluate(() => window.__e2eStopped || 0), { message: '次のファイルで保存が止まる' }).toBeGreaterThan(0);
        expect(await local.readJSON('private/sync-stamp.json'), '止めた時点では版の印は前のまま').toEqual(stampBefore);
        await page.reload();
        return stampBefore;
    }

    test('長文メモ: 3択が出ず、再読込の後の保存で新しい名前へ移って古いファイルが消える', async ({ page }) => {
        await installLocalWriteStopAfterLibrary(page);
        const local = await bootWithLocalFolder(page);
        await addBook(page, local, ASIN, TITLE);
        await writeMemo(page, local, ASIN, TITLE);
        await editAndCutAfterLibrary(page, local);
        try {
            await expect.poll(() => local.has(memoPath(ASIN, NEW_TITLE)), { timeout: 15_000, message: '再読込の後の保存で新しい名前へ移る' }).toBe(true);
            await expect.poll(() => local.has(memoPath(ASIN, TITLE)), { message: '古い名前が残らない' }).toBe(false);
            await expect(page.locator('#load-conflict-dialog'), '自分の書きかけで読込時の3択が出ない').toHaveCount(0);
        } catch (e) {
            await attachDiag(page, local, '切れた保存の後の再読込で長文メモが移らない');
            throw e;
        } finally {
            await attachRemoteState(local);
        }
    });

    test('長文メモ以外 (題名だけ): 3択が出ず、再読込の後の保存で版の印まで届く', async ({ page }) => {
        await installLocalWriteStopAfterLibrary(page);
        const local = await bootWithLocalFolder(page);
        await addBook(page, local, ASIN, TITLE);
        const stampBefore = await editAndCutAfterLibrary(page, local);
        try {
            await expect.poll(async () => JSON.stringify(await local.readJSON('private/sync-stamp.json')), {
                timeout: 15_000, message: '再読込の後の保存が最後 (版の印) まで書ける'
            }).not.toBe(JSON.stringify(stampBefore));
            await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), {
                timeout: 15_000, message: '未反映の印が消える'
            }).toBeNull();
            await expect(page.locator('#load-conflict-dialog'), '自分の書きかけで読込時の3択が出ない').toHaveCount(0);
            expect((await remoteBooks(local))[ASIN], '保存先の題名は新しい題名').toBe(NEW_TITLE);
            await expect.poll(() => page.evaluate((a) => (window.bookshelf.books.find((b) => b.asin === a) || {}).title, ASIN), {
                message: 'アプリの題名も新しい題名'
            }).toBe(NEW_TITLE);
        } catch (e) {
            await attachDiag(page, local, '切れた保存の後の再読込で最後まで届かない');
            throw e;
        }
    });
});

// 移動が「新しい名前のファイルを作った直後・中身を書く前」で切れると、0文字のファイルが残る。次の保存がそれを
// 「移動先が既にある」と見て移動をやめると、元の中身が新しい題名から読めなくなっていた (イシュー#1176)
test.describe('ローカルの保存が長文メモのファイルを作った直後に切れたまま再読込 (イシュー#1176)', () => {
    const OLD_PATH = memoPath(ASIN, TITLE);
    const NEW_PATH = memoPath(ASIN, NEW_TITLE);
    const pendingSync = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'));
    const moveRecords = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes') || '');

    /** 読書ノートのある本の題名を変え、新しい名前のファイルが0文字で出来た所で保存を止める。元の中身を返す */
    async function cutAtNewMemoFile(page, local) {
        await addBook(page, local, ASIN, TITLE);
        await writeMemo(page, local, ASIN, TITLE);
        await expect.poll(() => pendingSync(page), { timeout: 15_000, message: '前の保存が終わり、未反映の印が消える' }).toBeNull();
        const original = await local.readText(OLD_PATH);
        expect(original, '元の中身が保存先にある').toContain(BODY);
        await page.evaluate(() => { window.__e2eStopAtMemoFile = true; });
        await editBook(page, ASIN, { title: NEW_TITLE });
        await expect.poll(() => page.evaluate(() => window.__e2eStopped || 0), { timeout: 15_000, message: '長文メモのファイルで保存が止まる' }).toBeGreaterThan(0);
        expect(await local.readText(NEW_PATH), '新しい名前のファイルが0文字で出来ている').toBe('');
        expect(await local.readText(OLD_PATH), '古い名前に元の中身がある').toBe(original);
        return original;
    }

    async function expectNoConflictDialog(page) {
        for (const id of ['load-conflict-dialog', 'sync-conflict-dialog', 'memo-conflict-dialog']) {
            await expect.soft(page.locator(`#${id}`), `${id} が出ない`).toHaveCount(0);
        }
    }

    test('次の保存で移り、新しい題名で元の中身が読め、古いファイルが消える', async ({ page }) => {
        await installLocalWriteStopAfterLibrary(page);
        const local = await bootWithLocalFolder(page);
        const original = await cutAtNewMemoFile(page, local);
        await page.reload();
        await waitForAppLoaded(page);
        try {
            expect.soft(await settle(() => local.readText(NEW_PATH), original), '新しい名前に元の中身がある').toBe(original);
            expect.soft(await settle(() => local.has(OLD_PATH), false), '古い名前が残らない').toBe(false);
            await expect.poll(() => pendingSync(page), { timeout: 15_000, message: '再読込の後の保存が終わる' }).toBeNull();
            await expectNoConflictDialog(page);
            const shown = await openMemoFromDetail(page, ASIN);
            await test.info().attach('保存の後に新しい題名で開いた読書ノートの欄の中身', {
                body: JSON.stringify({ shown, pendingShelfDeletes: await moveRecords(page) }, null, 2), contentType: 'application/json'
            });
            expect.soft(shown, '新しい題名で元の中身が読める').toContain(BODY);
        } catch (e) {
            await attachDiag(page, local, '作った直後に切れた保存の後の再読込で長文メモが移らない');
            throw e;
        } finally {
            await attachRemoteState(local);
        }
    });

    test('切れた後、新しい名前のファイルに外で字が書かれていたら、移さずに両方残る', async ({ page }) => {
        const OUTSIDE = 'アプリの外で書いた字';
        await installLocalWriteStopAfterLibrary(page);
        const local = await bootWithLocalFolder(page);
        const original = await cutAtNewMemoFile(page, local);
        // 印を下ろしてから書く (印は外からの書き込みも止めるため)。止まった保存は返らないまま＝動き出さない
        await page.evaluate(() => { window.__e2eStopAtMemoFile = false; });
        await local.writeText(NEW_PATH, OUTSIDE);
        expect(await pendingSync(page), '切れた保存の印が残っている').not.toBeNull();
        await page.reload();
        await waitForAppLoaded(page);
        try {
            await expect.poll(() => pendingSync(page), { timeout: 15_000, message: '再読込の後の保存が終わる' }).toBeNull();
            expect(await moveRecords(page), '移動待ちの記録が外れる').not.toContain('memo-move');
            expect(await local.readText(NEW_PATH), '外で書いた字が残る').toBe(OUTSIDE);
            expect(await local.readText(OLD_PATH), '古い名前に元の中身が残る').toBe(original);
            await expectNoConflictDialog(page);
        } catch (e) {
            await attachDiag(page, local, '外で書いた字のある移動先で保存が終わらない');
            throw e;
        } finally {
            await attachRemoteState(local);
        }
    });
});

for (const { name, boot } of FAILABLE) {
    test.describe(`長文メモ: 保存先に書けない間の変更 ${name} (イシュー#594)`, () => {
        test('書けない間に題名を変えても、記録が残り、次の保存で新しい名前へ移って古いファイルが消える', async ({ page }) => {
            const remote = await boot(page);
            await addBook(page, remote, ASIN, TITLE);
            await writeMemo(page, remote, ASIN, TITLE);

            remote.failNextWrites(1); // 次の保存を失敗させる (#587 の E2E と同じ模擬の手段)
            await editBook(page, ASIN, { title: NEW_TITLE });
            await expect.poll(() => remote.failuresLeft(), { message: '題名を変えた後の保存が失敗する' }).toBe(0);
            expect(await page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes') || ''), '移す記録が残っている').toContain('memo-move');
            expect(await remote.has(memoPath(ASIN, TITLE)), '失敗した時点では古い名前のまま').toBe(true);

            // 次の保存 (別の本を足す) で移る
            await addBook(page, remote, NEW_ASIN, '2冊目の本');
            try {
                expect.soft(await settle(() => remote.has(memoPath(ASIN, NEW_TITLE)), true), '新しい名前が保存先にある').toBe(true);
                expect.soft(await settle(() => remote.has(memoPath(ASIN, TITLE)), false), '古い名前が保存先に残っていない').toBe(false);
                expect.soft(await openMemoFromDetail(page, ASIN), '新しい題名で本文が出る').toContain(BODY);
            } finally {
                await attachRemoteState(remote);
            }
        });
    });
}

test.describe('長文メモ: フォルダ未接続の間の変更 ローカルフォルダ (イシュー#594)', () => {
    // 以前は fixme だった (#594 の時は、繋ぎ直すと未接続の間に変えた題名が保存先の古い題名に戻った)。
    // #602 の読込の決め方 (未反映の印があれば手元を採る・029bf88) で直ったので、#656 で fixme を外した
    test('フォルダ未接続の間に題名を変え、繋ぎ直した後の保存で新しい名前へ移って古いファイルが消える', async ({ page }) => {
        // #587 の E2E と同じ形: 印が立っている間だけ queryPermission が 'prompt' を返す＝再読込後に「要再接続」になる
        await page.addInitScript(() => {
            const orig = FileSystemHandle.prototype.queryPermission;
            FileSystemHandle.prototype.queryPermission = function (...args) {
                return localStorage.getItem('__e2e_perm_prompt') === '1' ? Promise.resolve('prompt') : orig.apply(this, args);
            };
        });
        const local = await bootWithLocalFolder(page);
        await addBook(page, local, ASIN, TITLE);
        await writeMemo(page, local, ASIN, TITLE);

        await page.evaluate(() => localStorage.setItem('__e2e_perm_prompt', '1'));
        await page.reload();
        await expect(page.locator('#app-status-bar')).toContainText('保存先が未設定');
        await editBook(page, ASIN, { title: NEW_TITLE });
        await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingShelfDeletes') || ''), { message: '移す記録が端末に残る' }).toContain('memo-move');
        expect(await local.has(memoPath(ASIN, TITLE)), '未接続の間は保存先は古い名前のまま').toBe(true);

        await page.evaluate(() => localStorage.removeItem('__e2e_perm_prompt'));
        await openSettingsByClick(page, 'sync-section');
        await chooseFolderForTest(page);
        await expect(page.locator('#obsidian-sync-status')).toContainText('保存済');
        await page.keyboard.press('Escape');

        try {
            await expect.poll(async () => (await remoteBooks(local))[ASIN], { message: '繋ぎ直した後の保存で新しい題名が届く' }).toBe(NEW_TITLE);
            expect.soft(await settle(() => local.has(memoPath(ASIN, NEW_TITLE)), true), '新しい名前が保存先にある').toBe(true);
            expect.soft(await settle(() => local.has(memoPath(ASIN, TITLE)), false), '古い名前が保存先に残っていない').toBe(false);
            expect.soft(await openMemoFromDetail(page, ASIN), '新しい題名で本文が出る').toContain(BODY);
        } catch (e) {
            await attachDiag(page, local, '繋ぎ直した後に新しい題名が届かない');
            throw e;
        } finally {
            await attachRemoteState(local);
        }
    });
});
