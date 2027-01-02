// イシュー#657: 設定の同期欄 (「保存状態」の行 #sync-state-row) に、ハブ・GitHub でも保存の状態の文が見えること。
// 決め (scripts/verify/657-results.md §6・②承認 2026-11-14):
//   - 状態の行は保存先セレクトのすぐ下の、3つの保存先に共通の1行 (案A・id は据え置き)
//   - 文は状態バーと同じ源 (js/sync-failure.js) から描き、状態バーの「再試行」「選ぶ」と同じ動きのボタンを同期欄に出す (文とボタンを組で)
//   - イシュー#1113: 行は題 (何が起きたか)＋理由＋ボタン。食い違いの理由は行のボタンの名前「使用するデータを選択」に合わせた字、正常は「保存済 時:分」
//   - ローカルの保存失敗も、状態バーと同じ文にそろえる
// 判定は見えている要素の文で行う (toBeVisible と toContainText。隠れた要素の文では通さない)。操作は画面からだけ行う。
import { test, expect } from './helpers/test-base.js';
import { chooseFolderForTest } from './helpers/gate-local.js';
import { expectManualAdded } from './helpers/manual-add.js';
import {
    createHubStateForTest, seedHubLoginForTest, mockHubForTest, hubStoreForTest,
    seedHubDataForTest, waitForHubStartupForTest, waitForHubFileContainsForTest, HUB_BASE
} from './helpers/gate-hub.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './helpers/gate-device.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, waitForGitHubFileContainsForTest } from './helpers/gate-github.js';
import { installFakeGitHub, FAKE_GITHUB, installFakeLocalFolder, installLocalWriteFailures, installReloadPermissionPrompt } from './helpers/storage-fakes.js';
import { openSettingsByClick } from './helpers/settings.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { pinnedMemoLanded } from './helpers/plugin-store.js';

test.use({ actionTimeout: 10_000 });

const ASIN_A = 'B065700001';
const ASIN_B = 'B065700002';
const ASIN_C = 'B065700003';
// 食い違いの時の字: 状態バー (BAR) と、同期欄の行 (ROW＝理由の文)。行の題は HOLD_TITLE
const LOAD_HOLD_BAR = '保存先とこの端末の両方が変わり、保存を止めました。';
const SYNC_HOLD_BAR = '別の端末で保存先が更新され、保存を止めました。';
const LOAD_HOLD_ROW = '保存先とこの端末の両方が変わったため、保存を停止しています。';
const SYNC_HOLD_ROW = '別の端末で保存先が更新されたため、保存を停止しています。';
const HOLD_TITLE = 'この端末のデータと保存先のデータが一致していません';

const shelfFile = (slug) => `private/bookshelves/${slug}.json`;
const remoteAsins = async (remote) => {
    const lib = await remote.readJSON('private/library.json');
    return lib && Array.isArray(lib.books) ? lib.books.map((b) => b.asin) : [];
};
const confirmOk = async (page) => {
    const cfm = page.locator('.cfm-overlay');
    await cfm.waitFor({ state: 'visible' });
    await cfm.locator('.cfm-ok').click();
    await cfm.waitFor({ state: 'hidden' });
};
const retryDelays = (page, delays) => page.addInitScript((d) => {
    localStorage.setItem('bookshelf.flag.syncRetryDelaysMs', d);
}, JSON.stringify(delays));

const syncLine = (page) => page.locator('#sync-state-row');
const syncButton = (page, action) => page.locator(`#sync-section [data-status-action="${action}"]`);
const warnRow = (page) => page.locator('#app-status-bar .status-warn[data-sync-failure]');
// ハブを保存先として使っている事 (イシュー#1113 で「この保存先を使用中です。」の帯は無くなり、保存先の選択・ログイン中のアカウントの行・
// 保存状態の行の3つで分かる)。「変更を適用」の行は、使っていない時だけ出る
async function expectHubInUse(page) {
    await expect(page.locator('#sync-method-select')).toHaveValue('hub');
    await expect(page.locator('#hub-account-row'), 'ログイン中のアカウントの行が見える').toBeVisible();
    await expect(page.locator('#hub-use-row'), '使っている間は「変更を適用」の行を出さない').toBeHidden();
}
// 食い違いの間の行: 題と理由が見え、正常の字 (保存済) は出ない
async function expectHoldRow(page, reason) {
    await expect(syncLine(page), '同期欄の状態の行が見える').toBeVisible();
    await expect(syncLine(page)).toContainText(HOLD_TITLE);
    await expect(syncLine(page), '状態バーと同じ理由').toContainText(reason);
    await expect(syncLine(page), '未保存の間は「保存済」を出さない').not.toContainText('保存済');
}

async function openSync(page) {
    await openSettingsByClick(page, 'sync-section');
    await expect(page.locator('#sync-section')).toBeVisible();
}
async function closeSettings(page) {
    const modal = page.locator('#settings-modal');
    await page.keyboard.press('Escape');
    if (await modal.isVisible()) await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
}

async function bootWithHub(page) {
    const state = createHubStateForTest({ usedBytes: 0, email: 'sync-section@example.com' });
    await seedHubLoginForTest(page, state, { method: 'hub', library: false });
    await mockHubForTest(page, state);
    const hub = hubStoreForTest(state);
    await page.goto('index.html');
    // 端末にもアカウントにも何も無い時は、聞かずに始まる (イシュー#1166)
    await expect.poll(() => hub.has(shelfFile('all'))).toBe(true);
    // 起動の後に1回、widget-pack がピン留めメモの初めの本文を自分の data へ書く。届くまで待ってから返す (path を問わない失敗の注入を遅れた1回が食わないように・イシュー#997)
    await expect.poll(() => pinnedMemoLanded((p) => hub.has(p)), { timeout: 15_000 }).toBe(true);
    return { remote: hub, inject: hub };
}
async function bootWithGitHub(page) {
    const gh = await installFakeGitHub(page);
    await page.addInitScript((cfg) => {
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'github', methodChosen: true,
            github: { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, basePath: '', token: 'ght_test' }
        }));
    }, FAKE_GITHUB);
    await page.goto('index.html');
    await confirmOk(page);
    await expect.poll(() => gh.has(shelfFile('all'))).toBe(true);
    // 起動の後に1回、widget-pack がピン留めメモの初めの本文を自分の data へ書く。届くまで待ってから返す (path を問わない失敗の注入を遅れた1回が食わないように・イシュー#997)
    await expect.poll(() => pinnedMemoLanded((p) => gh.has(p)), { timeout: 15_000 }).toBe(true);
    return { remote: gh, inject: gh };
}
async function bootWithLocalFolder(page) {
    const inject = await installLocalWriteFailures(page);
    const local = await installFakeLocalFolder(page);
    await page.addInitScript(() => {
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
    });
    await page.goto('index.html');
    await waitForAppLoaded(page);
    await openSync(page);
    await chooseFolderForTest(page);
    await expect.poll(() => local.has(shelfFile('all'))).toBe(true);
    await closeSettings(page);
    // ローカルは起動の後にフォルダを選ぶ＝この時点で標準機能が無く、ピン留めメモの初めの本文は書かれない (ADR-239)。待たない (イシュー#997)
    return { remote: local, inject };
}

async function addBook(page, asin, title) {
    await openSettingsByClick(page, 'library-section');
    await page.locator('#add-book-manually').click();
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
    await expectManualAdded(page, asin, title);
    await page.locator('#add-book-modal-close').click();
    await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
    if (await page.locator('#settings-modal').isVisible()) await closeSettings(page);
    await page.waitForFunction((a) => {
        const lib = JSON.parse(localStorage.getItem('virtualBookshelf_library') || '{}');
        return (lib.books || []).some((b) => b.asin === a);
    }, asin);
}

const CLOUD = [
    { name: 'Asayake アカウント', boot: bootWithHub,
        message: 'Asayake アカウントに保存できません。通信が戻ったら再試行してください。' },
    { name: 'GitHub', boot: bootWithGitHub,
        message: 'GitHub に保存できません。通信が戻ったら「再試行」を押してください。' }
];

for (const { name, boot, message } of CLOUD) {
    test.describe(`同期欄に保存の状態が見える: ${name} (イシュー#657)`, () => {
        test('正常: 保存の後、同期欄に「保存済」が見える', async ({ page }) => {
            const { remote } = await boot(page);
            await addBook(page, ASIN_A, '保存できる間に足した本');
            await expect.poll(() => remoteAsins(remote), { timeout: 15_000 }).toContain(ASIN_A);
            await openSync(page);
            await expect(syncLine(page), '同期欄の状態の行が見える').toBeVisible();
            await expect(syncLine(page)).toContainText('保存済');
            await expect(syncButton(page, 'retry-sync'), '正常の時は「再試行」を出さない').toHaveCount(0);
            if (name === 'Asayake アカウント') await expectHubInUse(page);
        });

        test('保存失敗: 再試行が尽きた後、同期欄に状態バーと同じ文と「再試行」が見え、押すと保存されて正常に戻る', async ({ page }) => {
            await retryDelays(page, [300, 300, 300]);
            const { remote, inject } = await boot(page);
            await addBook(page, ASIN_A, '保存できる間に足した本');
            await expect.poll(() => remoteAsins(remote), { timeout: 15_000 }).toContain(ASIN_A);
            // 最初の1回＋自動の再試行3回が全部失敗する
            await inject.failNextWrites(4);
            await addBook(page, ASIN_B, '保存できない間に足した本');
            await expect(warnRow(page)).toBeVisible({ timeout: 15_000 });
            await expect(warnRow(page)).toContainText(message);

            await openSync(page);
            await expect(syncLine(page), '同期欄の状態の行が見える').toBeVisible();
            await expect(syncLine(page), '状態バーと同じ文').toContainText(message);
            await expect(syncLine(page)).not.toContainText('保存済');
            const retry = syncButton(page, 'retry-sync');
            await expect(retry, '同期欄に「再試行」が見える').toBeVisible();
            await retry.click();
            // 状態バーの「再試行」と同じ結果: 保存されて、失敗の表示が消え、同期欄は正常の文に戻る
            await expect.poll(() => remoteAsins(remote), { timeout: 15_000 }).toContain(ASIN_B);
            await expect(syncLine(page)).toContainText('保存済');
            await expect(syncButton(page, 'retry-sync')).toHaveCount(0);
            await expect(page.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
            if (name === 'Asayake アカウント') await expectHubInUse(page);
        });
    });
}

// ===== 未保存 (読込時の3択・load-conflict) =====
const failWrites = async (route) => {
    const m = route.request().method();
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return route.fallback();
    return route.fulfill({ status: 503, body: 'offline (e2e)' });
};
function otherDeviceUpdateHub(state) {
    const lib = JSON.parse(state.files.get('private/library.json').content);
    lib.books.push({ asin: ASIN_C, title: '他の端末で足した本', authors: '', acquiredTime: Date.now(), readStatus: 'UNKNOWN', productImage: '', source: 'manual_add', addedDate: Date.now() });
    lib.exportDate = new Date(Date.now() + 1000).toISOString();
    state.seq += 1;
    state.files.set('private/library.json', { content: JSON.stringify(lib), etag: `"v${state.seq}"` });
}

test.describe('同期欄に保存の状態が見える: Asayake アカウントの未保存 (イシュー#657)', () => {
    test('読込時の3択を選ばずに閉じた後、同期欄に状態バーと同じ理由と「使用するデータを選択」が見え、選ぶと正常に戻る', async ({ page }) => {
        const state = createHubStateForTest({ usedBytes: 0, email: 'sync-section-load@example.com' });
        await mockHubForTest(page, state);
        const store = hubStoreForTest(state);
        const cfg = {
            method: 'hub', methodChosen: true,
            hub: { apiBase: HUB_BASE, key: state.key, uid: state.uid, siteId: state.siteId, email: state.email, plan: state.plan }
        };
        // 入れるのはこのタブで最初の1回だけ (再読込のたびに入れ直すとアプリが書いた設定を上書きする・#639 と同じ)
        await page.addInitScript((c) => {
            if (sessionStorage.getItem('sssSeeded')) return;
            sessionStorage.setItem('sssSeeded', '1');
            localStorage.setItem('bookshelf_sync', JSON.stringify(c));
        }, cfg);
        await page.goto('index.html');
        // 端末にもアカウントにも何も無い時は、聞かずに始まる (イシュー#1166)
        await expect.poll(() => store.has(shelfFile('all'))).toBe(true);
        await addBook(page, ASIN_A, '書ける間に足した本');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'))).toBeNull();

        // 書き込みだけ失敗させて編集し (未反映の印が立つ)、他の端末の更新を入れてから読み直す
        await page.route(`${HUB_BASE}/**`, failWrites);
        await addBook(page, ASIN_B, '書けない間に足した本');
        await page.waitForTimeout(2000);
        otherDeviceUpdateHub(state);
        await page.unroute(`${HUB_BASE}/**`, failWrites);
        await page.reload();
        const dlg = page.locator('#load-conflict-dialog');
        await expect(dlg).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press('Escape');
        await expect(dlg).toBeHidden();
        await expect(page.locator('#app-status-bar [data-sync-failure="load-conflict"]')).toContainText(LOAD_HOLD_BAR);

        await openSync(page);
        await expectHoldRow(page, LOAD_HOLD_ROW);
        const choose = syncButton(page, 'resolve-hold');
        await expect(choose, '同期欄に選ぶボタンが見える').toBeVisible();
        await expect(choose).toHaveText('使用するデータを選択');
        // 状態バーの「選ぶ」と同じ結果: 3択が開き直る
        await choose.click();
        await expect(dlg).toBeVisible();
        await dlg.locator('.cfm-remote').click();
        await expect(dlg).toBeHidden();
        await expect(page.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
        if (!(await page.locator('#settings-modal').isVisible())) await openSync(page);
        await expect(syncLine(page)).toBeVisible();
        await expect(syncLine(page), '選んだ後は正常の文に戻る').toContainText('保存済');
        await expect(syncButton(page, 'resolve-hold')).toHaveCount(0);
        await expectHubInUse(page);
    });

    test('書き込み時の3択を選ばずに閉じた後、同期欄に状態バーと同じ理由と「使用するデータを選択」が見え、選ぶと正常に戻る', async ({ page }) => {
        const BOOK = 'フィクスチャの本 1';
        const bookButton = (p) => p.getByRole('button', { name: BOOK, exact: true }).first();
        const memoBox = (p) => p.locator('.note-textarea[data-scope="all"]:visible').first();
        const savedNote = (p) => p.locator('.save-note-status:visible').first();
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
        const other = await prepareOtherDeviceForTest(page, hub);
        try {
            await other.goto('index.html');
            await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
            await expect(bookButton(other)).toBeVisible();
            await bookButton(page).click();
            await memoBox(page).fill('端末Aが先に書いたメモ');
            await expect(savedNote(page)).toContainText('保存済み');
            await waitForHubFileContainsForTest(hub, 'private/notes.json', '端末Aが先に書いたメモ');
            await bookButton(other).click();
            await memoBox(other).fill('端末Bが古い版のまま書いたメモ');
            await expect(savedNote(other)).toContainText('保存できませんでした。', { timeout: 20000 });
            const dlg = other.locator('#sync-conflict-dialog');
            await expect(dlg).toBeVisible({ timeout: 20000 });
            await other.keyboard.press('Escape');
            await expect(dlg).toBeHidden();
            await expect(other.locator('#app-status-bar [data-sync-failure="sync-conflict"]')).toContainText(SYNC_HOLD_BAR);
            // スマホ幅では本の詳細が前に残るので、詳細の「戻る」で閉じてから設定を開く
            const detailBack = other.locator('#mobile-detail-back');
            if (await detailBack.isVisible()) { await detailBack.click(); await other.waitForTimeout(800); }

            await openSync(other);
            await expectHoldRow(other, SYNC_HOLD_ROW);
            const choose = syncButton(other, 'resolve-hold');
            await expect(choose, '同期欄に選ぶボタンが見える').toBeVisible();
            await expect(choose).toHaveText('使用するデータを選択');
            await choose.click();
            await expect(dlg).toBeVisible();
            await dlg.locator('.cfm-remote').click();
            // 「保存先の内容を読み込む」は読み直す (再読込)。読み直した後は正常の文
            await other.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
            await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
            await expect(other.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
            await openSync(other);
            await expect(syncLine(other)).toBeVisible();
            await expect(syncLine(other), '選んだ後は正常の文に戻る').toContainText('保存済');
            await expectHubInUse(other);
        } finally {
            await closeOtherDeviceForTest(other);
        }
    });
});

// ===== ローカル: 同じ状態で同じ文・同じ種類になる (依頼の「ローカルと食い違わないこと」) =====
test.describe('同期欄に保存の状態が見える: ローカルフォルダ (イシュー#657)', () => {
    // ローカルフォルダは PC の Chrome/Edge だけで選べる (ADR-046)。iPhone 相当 (webkit) では流さない
    test.skip(({ browserName }) => browserName === 'webkit', 'ローカルフォルダは PC の Chrome/Edge だけ (ADR-046)');

    test('正常: 保存の後、同期欄に「保存済」が見える', async ({ page }) => {
        const { remote } = await bootWithLocalFolder(page);
        await addBook(page, ASIN_A, '保存できる間に足した本');
        await expect.poll(() => remoteAsins(remote), { timeout: 15_000 }).toContain(ASIN_A);
        await openSync(page);
        await expect(syncLine(page)).toBeVisible();
        await expect(syncLine(page)).toContainText('保存済');
        await expect(syncButton(page, 'retry-sync')).toHaveCount(0);
    });

    test('保存失敗: 再試行が尽きた後、同期欄に状態バーと同じ文と「再試行」が見え、押すと保存されて正常に戻る', async ({ page }) => {
        await retryDelays(page, [300, 300, 300]);
        const { remote, inject } = await bootWithLocalFolder(page);
        await addBook(page, ASIN_A, '保存できる間に足した本');
        await expect.poll(() => remoteAsins(remote), { timeout: 15_000 }).toContain(ASIN_A);
        const message = 'フォルダに保存できませんでした。続くときは設定からフォルダを選び直してください。';
        await inject.failNextWrites(4);
        await addBook(page, ASIN_B, '保存できない間に足した本');
        await expect(warnRow(page)).toBeVisible({ timeout: 15_000 });
        await expect(warnRow(page)).toContainText(message);

        await openSync(page);
        await expect(syncLine(page)).toBeVisible();
        await expect(syncLine(page), '状態バーと同じ文 (ローカルもそろえる)').toContainText(message);
        const retry = syncButton(page, 'retry-sync');
        await expect(retry, '同期欄に「再試行」が見える').toBeVisible();
        await retry.click();
        await expect.poll(() => remoteAsins(remote), { timeout: 15_000 }).toContain(ASIN_B);
        await expect(syncLine(page)).toContainText('保存済');
        await expect(page.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
    });
});

// ===== GitHub の未保存 (読込時の3択・load-conflict と 書き込み時の3択・sync-conflict) =====
test.describe('同期欄に保存の状態が見える: GitHub の未保存 (イシュー#657)', () => {
    test('読込時の3択を選ばずに閉じた後、同期欄に状態バーと同じ理由と「使用するデータを選択」が見え、選ぶと正常に戻る', async ({ page }) => {
        const gh = await installFakeGitHub(page);
        // 入れるのはこのタブで最初の1回だけ (再読込のたびに入れ直すとアプリが書いた設定を上書きする)
        await page.addInitScript((cfg) => {
            if (sessionStorage.getItem('sssGhSeeded')) return;
            sessionStorage.setItem('sssGhSeeded', '1');
            localStorage.setItem('bookshelf_sync', JSON.stringify({
                method: 'github', methodChosen: true,
                github: { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, basePath: '', token: 'ght_test' }
            }));
        }, FAKE_GITHUB);
        await page.goto('index.html');
        await confirmOk(page);
        await expect.poll(() => gh.has(shelfFile('all'))).toBe(true);
        await addBook(page, ASIN_A, '書ける間に足した本');
        await expect.poll(() => remoteAsins(gh), { timeout: 15_000 }).toContain(ASIN_A);
        await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'))).toBeNull();

        // 書き込みだけ失敗させて編集し (未反映の印が立つ)、他の端末の更新を入れてから読み直す
        gh.failNextWrites(1000);
        await addBook(page, ASIN_B, '書けない間に足した本');
        await page.waitForTimeout(2000);
        const cur = gh.files.get('private/library.json');
        const lib = JSON.parse(cur.content);
        lib.books.push({ asin: ASIN_C, title: '他の端末で足した本', authors: '', acquiredTime: Date.now(), readStatus: 'UNKNOWN', productImage: '', source: 'manual_add', addedDate: Date.now() });
        lib.exportDate = new Date(Date.now() + 1000).toISOString();
        gh.files.set('private/library.json', { sha: 'b657other'.padEnd(40, '0'), content: JSON.stringify(lib) });
        gh.failNextWrites(0);
        await page.reload();
        const dlg = page.locator('#load-conflict-dialog');
        await expect(dlg).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press('Escape');
        await expect(dlg).toBeHidden();
        await expect(page.locator('#app-status-bar [data-sync-failure="load-conflict"]')).toContainText(LOAD_HOLD_BAR);

        await openSync(page);
        await expectHoldRow(page, LOAD_HOLD_ROW);
        const choose = syncButton(page, 'resolve-hold');
        await expect(choose, '同期欄に選ぶボタンが見える').toBeVisible();
        await expect(choose).toHaveText('使用するデータを選択');
        await choose.click();
        await expect(dlg).toBeVisible();
        await dlg.locator('.cfm-remote').click();
        await expect(dlg).toBeHidden();
        await expect(page.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
        if (!(await page.locator('#settings-modal').isVisible())) await openSync(page);
        await expect(syncLine(page)).toBeVisible();
        await expect(syncLine(page), '選んだ後は正常の文に戻る').toContainText('保存済');
        await expect(syncButton(page, 'resolve-hold')).toHaveCount(0);
    });

    // 書き込み時の3択 (sync-conflict・イシュー#668)。installFakeGitHub では起こせないので、gate-github.js の同じリポジトリを
    // gate-device.js の別の端末と共有する2台で起こす (#645 の sync-conflict-overwrite.spec.js と同じ起こし方)。
    // 端末Aが先に書いて保存先の main を進め、端末Bが古い版のまま書くと、Bのまとめ保存が早送りにならず衝突になる。模擬の中身は書き換えない
    test('書き込み時の3択を選ばずに閉じた後、同期欄に状態バーと同じ理由と「使用するデータを選択」が見え、上書きを選ぶと正常に戻る', async ({ page }) => {
        const BOOK = 'フィクスチャの本 1';
        const MEMO_A = '#668 端末Aが先に書いた短文メモ';
        const MEMO_B = '#668 端末Bが古い版のまま書いた短文メモ';
        const bookButton = (p) => p.getByRole('button', { name: BOOK, exact: true }).first();
        const memoBox = (p) => p.locator('.note-textarea[data-scope="all"]:visible').first();
        const savedNote = (p) => p.locator('.save-note-status:visible').first();
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        // 保存先の main が指す notes.json の中身 (読むだけ)
        const repoNotes = () => {
            const sha = gh.trees.get(gh.commits.get(gh.head).tree).get('private/notes.json');
            return sha ? String(gh.blobs.get(sha)) : '';
        };
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
        const other = await prepareOtherDeviceForTest(page, gh);
        try {
            await other.goto('index.html');
            await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
            await expect(bookButton(other)).toBeVisible();
            await bookButton(page).click();
            await memoBox(page).fill(MEMO_A);
            await expect(savedNote(page)).toContainText('保存済み');
            await waitForGitHubFileContainsForTest(gh, 'private/notes.json', MEMO_A);
            await bookButton(other).click();
            await memoBox(other).fill(MEMO_B);
            await expect(savedNote(other)).toContainText('保存できませんでした。', { timeout: 20000 });
            const dlg = other.locator('#sync-conflict-dialog');
            await expect(dlg).toBeVisible({ timeout: 20000 });
            // 3択が出る (書き込み時の「この端末の内容で保存先を上書き」= .cfm-local はイシュー#645 から)
            await expect(dlg.getByRole('button')).toHaveCount(3);
            await expect(dlg.locator('.cfm-local'), '上書きが選べる').toBeVisible();
            await other.keyboard.press('Escape');
            await expect(dlg).toBeHidden();
            const failure = other.locator('#app-status-bar [data-sync-failure="sync-conflict"]');
            await expect(failure).toBeVisible();
            await expect(failure).toContainText(SYNC_HOLD_BAR);
            // スマホ幅では本の詳細が前に残るので、詳細の「戻る」で閉じてから設定を開く
            const detailBack = other.locator('#mobile-detail-back');
            if (await detailBack.isVisible()) { await detailBack.click(); await other.waitForTimeout(800); }

            await openSync(other);
            await expectHoldRow(other, SYNC_HOLD_ROW);
            const choose = syncButton(other, 'resolve-hold');
            await expect(choose, '同期欄に選ぶボタンが見える').toBeVisible();
            await expect(choose).toHaveText('使用するデータを選択');
            await choose.click();
            await expect(dlg, '「選ぶ」で3択が開き直る').toBeVisible();
            await expect(dlg.getByRole('button')).toHaveCount(3);
            await dlg.locator('.cfm-local').click();
            await expect(dlg).toBeHidden();
            // 上書き: 保存先が端末Bの内容になり、端末Aの短文メモは残らない
            await waitForGitHubFileContainsForTest(gh, 'private/notes.json', MEMO_B);
            expect(repoNotes()).not.toContain(MEMO_A);
            await expect(other.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
            if (!(await other.locator('#settings-modal').isVisible())) await openSync(other);
            await expect(syncLine(other)).toBeVisible();
            await expect(syncLine(other), '上書きの後は正常の文に戻る').toContainText('保存済');
            await expect(syncButton(other, 'resolve-hold')).toHaveCount(0);
        } finally {
            await closeOtherDeviceForTest(other);
        }
    });
});

// 他の端末での更新を模擬: フォルダの library.json に本C (exportDate も他の端末の保存と同じく変わる・#639 と同じ)
async function otherDeviceUpdateLocal(page, dirName) {
    await page.evaluate(async ([dir, c]) => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir);
        const priv = await root.getDirectoryHandle('private');
        const readJ = async (name) => JSON.parse(await (await (await priv.getFileHandle(name)).getFile()).text());
        const writeJ = async (name, data) => {
            const w = await (await priv.getFileHandle(name, { create: true })).createWritable();
            await w.write(JSON.stringify(data, null, 2));
            await w.close();
        };
        const lib = await readJ('library.json');
        lib.books.push({ asin: c, title: '他の端末で足した本', authors: '', acquiredTime: Date.now(), readStatus: 'UNKNOWN', productImage: '', source: 'manual_add', addedDate: Date.now() });
        lib.exportDate = new Date(Date.now() + 1000).toISOString();
        await writeJ('library.json', lib);
    }, [dirName, ASIN_C]);
}

test.describe('同期欄に保存の状態が見える: ローカルフォルダの未保存 (イシュー#657)', () => {
    test.skip(({ browserName }) => browserName === 'webkit', 'ローカルフォルダは PC の Chrome/Edge だけ (ADR-046)');
    test('読込時の3択を選ばずに閉じた後、同期欄に状態バーと同じ理由と「使用するデータを選択」が見え、押すと3択が開く', async ({ page }) => {
        const local = await installFakeLocalFolder(page);
        const perm = await installReloadPermissionPrompt(page);
        await page.addInitScript(() => {
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
        });
        await page.goto('index.html');
        await waitForAppLoaded(page);
        await openSync(page);
        await chooseFolderForTest(page);
        await expect(syncLine(page)).toContainText('保存済');
        await closeSettings(page);
        await expect.poll(() => local.has(shelfFile('all'))).toBe(true);
        await addBook(page, ASIN_A, '繋いでいる間に足した本');
        await expect.poll(() => remoteAsins(local)).toContain(ASIN_A);
        await perm.promptOnNextReload();
        await page.reload();
        await expect(page.locator('#app-status-bar')).toContainText('保存先が未設定');
        await otherDeviceUpdateLocal(page, local.dirName);
        await addBook(page, ASIN_B, '未接続中に足した本');

        await openSync(page);
        await chooseFolderForTest(page);
        const dlg = page.locator('#load-conflict-dialog');
        await expect(dlg).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dlg).toBeHidden();
        if (!(await page.locator('#settings-modal').isVisible())) await openSync(page);
        await expectHoldRow(page, LOAD_HOLD_ROW);
        const choose = syncButton(page, 'resolve-hold');
        await expect(choose, '同期欄に選ぶボタンが見える').toBeVisible();
        await expect(choose).toHaveText('使用するデータを選択');
        // 状態バーの「選ぶ」と同じ結果: 3択が開き直る
        await choose.click();
        await expect(dlg).toBeVisible();
    });
});
