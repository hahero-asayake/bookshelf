// 空の保存先の確認「新規データで初期化しますか？」で「キャンセル」を選んだら、その保存先へ何も送らず、
// 切り替える前の保存先 (無ければ未設定) に戻ること (イシュー#1150)。
//
// 直す前は、キャンセルしても保存先がその空のアカウントのまま残り、①起動の後半が標準機能のファイルを書き
// (ハブ25個・GitHub 31件)、②次の保存 (星1つ) が確認なしで端末の本を全部書いた。
// 画面の操作だけで通す (アプリの内部は読まない)。送った数は、模擬のハブ・GitHub に届いた要求で数える。
// 「送られない」を数える前に、操作が済んだこと (読み直しても星が残る) を確かめる。
import { test, expect } from './helpers/test-base.js';
import { chooseFolderForTest } from './helpers/gate-local.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, waitForHubFileContainsForTest, HUB_BASE } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, mockGitHubForTest, mockGitHubConnectForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { installFakeLocalFolder } from './helpers/storage-fakes.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';

test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(120_000);

const ASIN = 'B000000004'; // 見本の本のうち、星の付いていない本
const BOOKS = 5;
const LIBRARY = 'private/library.json';
const NOTES = 'private/notes.json';
const SETTLE_MS = 3000;    // 保存の待ち (0.8秒) と起動の後半が流れ切る時間。送られないことを数える前に待つ

// ハブの箱の字は、端末に在る物で変わる (イシュー#1166)。GitHub は「初期化しますか」のまま
const initDialog = (page) => page.locator('.cfm-overlay', { hasText: /初期化しますか|に保存しますか|に入れますか/ });
const methodSelect = (page) => page.locator('#sync-method-select');
const sent = (state) => state.requests.filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method)).length;

const hubSent = (hub) => ({ writes: sent(hub), files: hub.files.size, library: hub.files.has(LIBRARY) });
const githubSent = (gh) => ({ writes: sent(gh), library: readGitHubFileForTest(gh, LIBRARY) !== null });
const HUB_NOTHING = { writes: 0, files: 0, library: false };
const GITHUB_NOTHING = { writes: 0, library: false };

async function settle(page) {
    await waitForHubStartupForTest(page);
    await page.waitForTimeout(SETTLE_MS);
}

async function openSync(page) {
    if (!(await page.locator('#settings-modal').isVisible())) await openSettingsByClick(page);
    if (await page.locator('#settings-back').isVisible()) await page.locator('#settings-back').click(); // 読み直した後は項目のページが開いている。一覧から入り直す (イシュー#1147)
    await page.locator('#settings-master .settings-cat[data-cat="sync-section"]').click();
    await expect(methodSelect(page)).toBeVisible();
}

/** 設定「同期」で Asayake アカウントを選び、「変更を適用」を押す (アプリは読み直し、空なら確認が出る) */
async function applyHub(page) {
    await openSync(page);
    await methodSelect(page).selectOption('hub');
    await page.locator('#hub-use-btn').click();
    await expect(initDialog(page)).toBeVisible({ timeout: 15_000 });
}

async function cancel(page) {
    await initDialog(page).locator('.cfm-cancel').click();
    await expect(initDialog(page)).toBeHidden();
    await settle(page);
}

const starRow = (page) => page.locator(`#book-detail-pane .star-rating[data-asin="${ASIN}"]`).first();

/** 本棚「すべての本」を開き、本の数を確かめてから、星を見る本の詳細を開く */
async function openBook(page) {
    await page.locator('#sidebar-bookshelf-tree [data-bookshelf-id="all"]').first().click();
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(BOOKS);
    await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).click();
    await expect(starRow(page)).toBeVisible();
}

async function closeSettings(page) {
    if (!(await page.locator('#settings-modal').isVisible())) return;
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).toBeHidden();
}

/** 星を4つ付ける */
async function star(page) {
    await closeSettings(page);
    await openBook(page);
    await starRow(page).locator('.star[data-rating="4"]').click();
    await expect(starRow(page)).toHaveAttribute('data-current-rating', '4');
    await page.waitForTimeout(SETTLE_MS);
}

/** 読み直しても確認は出ず、本の数と星はそのまま */
async function reloadKeepsStar(page) {
    await page.reload();
    await settle(page);
    await expect(initDialog(page)).toHaveCount(0);
    await closeSettings(page);
    await openBook(page);
    await expect(starRow(page)).toHaveAttribute('data-current-rating', '4');
}

async function expectUnset(page) {
    await openSync(page);
    await methodSelect(page).selectOption('hub');
    await expect.soft(page.locator('#hub-use-desc')).toHaveText('現在、保存先は未設定です。');
}

/** 端末の保存先の設定に GitHub の接続を足す (そのタブで最初の1回だけ)。seedHubLoginForTest の後に呼ぶ */
async function seedGitHubConnection(page, gh, { method, chosen = true }) {
    await page.addInitScript(([github, method, chosen]) => {
        if (sessionStorage.getItem('github1150Seeded')) return;
        sessionStorage.setItem('github1150Seeded', '1');
        const cfg = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
        localStorage.setItem('bookshelf_sync', JSON.stringify({ ...cfg, method, ...(chosen ? { methodChosen: true } : {}), github }));
    }, [{ owner: chosen ? gh.owner : '', repo: chosen ? gh.repo : '', branch: 'main', basePath: '', token: gh.token, login: gh.login }, method, chosen]);
}

async function bootHub(page, opts) {
    const hub = createHubStateForTest();
    await seedHubLoginForTest(page, hub, opts);
    await mockHubForTest(page, hub);
    return hub;
}

test('A ハブ・「変更を適用」から: キャンセルすると何も送らず未設定に戻り、その後に星を付けても読み直しても送らない', async ({ page }) => {
    const hub = await bootHub(page, { method: 'local' });
    await bootAppForTest(page);
    await applyHub(page);
    await cancel(page);
    expect.soft(hubSent(hub), 'キャンセルの後').toEqual(HUB_NOTHING);
    await expectUnset(page);
    await star(page);
    expect.soft(hubSent(hub), '星を付けた後').toEqual(HUB_NOTHING);
    await reloadKeepsStar(page);
    expect(hubSent(hub), '読み直した後').toEqual(HUB_NOTHING);
});

test('B ハブ・起動の時: 前の保存先が分からない人がキャンセルすると、未設定に戻り、何も送らない', async ({ page }) => {
    const hub = await bootHub(page, { method: 'hub' });
    await bootAppForTest(page);
    await expect(initDialog(page)).toBeVisible({ timeout: 15_000 });
    await cancel(page);
    expect.soft(hubSent(hub), 'キャンセルの後').toEqual(HUB_NOTHING);
    await expectUnset(page);
    await star(page);
    expect.soft(hubSent(hub), '星を付けた後').toEqual(HUB_NOTHING);
    await reloadKeepsStar(page);
    expect(hubSent(hub), '読み直した後').toEqual(HUB_NOTHING);
});

test('C1 GitHub・起動の時: キャンセルすると未設定に戻り、その後に星を付けても読み直しても送らない', async ({ page }) => {
    const gh = createMockGitHubForTest();
    await bootHub(page, { method: 'local' });
    await seedGitHubConnection(page, gh, { method: 'github' });
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await expect(initDialog(page)).toBeVisible({ timeout: 15_000 });
    await cancel(page);
    expect.soft(githubSent(gh), 'キャンセルの後').toEqual(GITHUB_NOTHING);
    await expectUnset(page);
    await star(page);
    expect.soft(githubSent(gh), '星を付けた後').toEqual(GITHUB_NOTHING);
    await reloadKeepsStar(page);
    expect(githubSent(gh), '読み直した後').toEqual(GITHUB_NOTHING);
});

test('C2 GitHub・「変更を適用」から: キャンセルすると何も送らず未設定に戻り、その後に星を付けても送らない', async ({ page }) => {
    const gh = createMockGitHubForTest();
    await bootHub(page, { method: 'local' });
    await seedGitHubConnection(page, gh, { method: 'local', chosen: false });
    await mockGitHubForTest(page, gh);
    await mockGitHubConnectForTest(page, gh); // リポジトリとブランチの一覧に答える
    await bootAppForTest(page);
    await openSync(page);
    await methodSelect(page).selectOption('github');
    await page.locator('#github-repo-select').selectOption(`${gh.owner}/${gh.repo}`);
    await expect(page.locator('#github-branch-select')).toHaveValue('main');
    await page.locator('#github-save-repo-btn').click();
    await expect(initDialog(page)).toBeVisible({ timeout: 15_000 });
    await cancel(page);
    expect.soft(githubSent(gh), 'キャンセルの後').toEqual(GITHUB_NOTHING);
    await expectUnset(page);
    await star(page);
    expect.soft(githubSent(gh), '星を付けた後').toEqual(GITHUB_NOTHING);
    await reloadKeepsStar(page);
    expect(githubSent(gh), '読み直した後').toEqual(GITHUB_NOTHING);
});

test('D1 前の保存先が GitHub の人がハブの確認でキャンセルすると、GitHub に戻り、次の編集は GitHub へ保存される', async ({ page }) => {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    const hub = await bootHub(page, { method: 'local' });
    await seedGitHubConnection(page, gh, { method: 'github' });
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await settle(page);
    await applyHub(page);
    await cancel(page);
    expect.soft(hubSent(hub), 'キャンセルの後').toEqual(HUB_NOTHING);
    await openSync(page);
    await expect.soft(methodSelect(page)).toHaveValue('github');
    await star(page);
    expect.soft(hubSent(hub), '星を付けた後').toEqual(HUB_NOTHING);
    await expect.poll(() => (JSON.parse(readGitHubFileForTest(gh, NOTES)).notes[ASIN] || {}).rating, { timeout: 15_000, message: '星が GitHub に届く' }).toBe(4);
});

test('D2 前の保存先がこの端末のフォルダの人がハブの確認でキャンセルすると、フォルダに戻り、次の編集はフォルダへ保存される', async ({ page, browserName }) => {
    // フォルダの保存先はパソコンの Chrome・Edge だけで選べる (iPhone・Safari には選ぶ口が無い) ので、WebKit では流さない (イシュー#1166)
    test.skip(browserName === 'webkit', 'フォルダの保存先は WebKit では選べない');
    const folder = await installFakeLocalFolder(page, { dirName: 'sync-empty-cancel-1150' });
    const hub = await bootHub(page, { method: 'local' });
    await bootAppForTest(page);
    await openSync(page);
    await methodSelect(page).selectOption('local');
    await chooseFolderForTest(page);
    await expect.poll(async () => ((await folder.readJSON(LIBRARY)) || { books: [] }).books.length, { timeout: 15_000, message: '端末の本がフォルダに入る' }).toBe(BOOKS);
    await settle(page);
    await applyHub(page);
    await cancel(page);
    expect.soft(hubSent(hub), 'キャンセルの後').toEqual(HUB_NOTHING);
    await openSync(page);
    await expect.soft(methodSelect(page)).toHaveValue('local');
    await star(page);
    expect.soft(hubSent(hub), '星を付けた後').toEqual(HUB_NOTHING);
    await expect.poll(async () => (((await folder.readJSON(NOTES)) || { notes: {} }).notes[ASIN] || {}).rating, { timeout: 15_000, message: '星がフォルダに届く' }).toBe(4);
});

// 番人: 直す前も0件だった (プラグインのファイルが入るのはキャンセルの後)。待つ間に送る道ができたら赤になる
test('E 確認が出ている間は、ハブへ何も送らない', async ({ page }) => {
    const hub = await bootHub(page, { method: 'local' });
    await bootAppForTest(page);
    await applyHub(page);
    await page.waitForTimeout(SETTLE_MS);
    await expect(initDialog(page)).toBeVisible();
    expect(hubSent(hub)).toEqual(HUB_NOTHING);
});

test('F 「初期化する」を選ぶと、今までどおり端末の本がアカウントに入り、次の編集も送られる', async ({ page }) => {
    const hub = await bootHub(page, { method: 'local' });
    await bootAppForTest(page);
    await applyHub(page);
    await initDialog(page).locator('.cfm-ok').click();
    await expect(initDialog(page)).toBeHidden();
    await settle(page);
    await star(page);
    await waitForHubFileContainsForTest(hub, LIBRARY, ASIN);
    expect(JSON.parse(hub.files.get(LIBRARY).content).books).toHaveLength(BOOKS);
    await expect.poll(() => (JSON.parse(hub.files.get(NOTES).content).notes[ASIN] || {}).rating).toBe(4);
    await reloadKeepsStar(page);
    await openSync(page);
    await expect(methodSelect(page)).toHaveValue('hub');
});

// 端末に本が在り、どの保存先とも合わせた事が無い人は、選ぶ窓が出る (黙ってアカウントの中身に置き換えない・イシュー#1166)
test('G 中身の在るアカウントへの切り替えは、空の確認は出ず、選ぶ窓で「読み込む」を選ぶと通り、次の編集も送られる', async ({ page }) => {
    const hub = await bootHub(page, { method: 'local' });
    seedHubDataForTest(hub);
    await bootAppForTest(page);
    await openSync(page);
    await page.locator('#hub-use-btn').click();
    await expect(page.locator('#load-conflict-dialog')).toBeVisible({ timeout: 15_000 });
    await expect(initDialog(page)).toHaveCount(0);
    expect(sent(hub), '窓が出ている間').toBe(0);
    await page.locator('#load-conflict-dialog .cfm-remote').click();
    await settle(page);
    await openSync(page);
    await expect(methodSelect(page)).toHaveValue('hub');
    await star(page);
    await expect.poll(() => (JSON.parse(hub.files.get(NOTES).content).notes[ASIN] || {}).rating, { timeout: 15_000 }).toBe(4);
});

// 返事の前に例外で抜けた時は、書き込みの止めを下ろさない。下ろすと、次の保存が空の保存先を確認なしで初期化する
test('H 確認の返事の前に例外で抜けた後に星を付けても、ハブへ何も送らない', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(window, 'confirmDialog', { configurable: true, get: () => async () => { throw new Error('e2e: 確認の途中の例外'); }, set() {} });
    });
    const hub = await bootHub(page, { method: 'hub' });
    await bootAppForTest(page);
    await settle(page);
    await star(page);
    expect(hubSent(hub)).toEqual(HUB_NOTHING);
});

// 保存の口は、空の保存先を確認なしで初期化しない (イシュー#1166)。起動の読込が通信で失敗した後は、空かどうかをまだ見ていない。
// 通信が戻った後の保存で空と分かったら、書かずに止め、起動の読込をやり直して確認を出す
test('I 読込が通信で失敗した後に星を付けても何も送らず、通信が戻った後の保存では、初期化せずに確認が出る', async ({ page }) => {
    const hub = await bootHub(page, { method: 'hub' });
    let failReads = true;
    await page.route(`${HUB_BASE}/data/**`, (route) => (failReads && ['GET', 'HEAD'].includes(route.request().method()) ? route.abort('internetdisconnected') : route.fallback()));
    await bootAppForTest(page);
    await settle(page);
    await expect(initDialog(page)).toHaveCount(0);
    await star(page);
    expect.soft(hubSent(hub), '通信が無い間に星を付けた後').toEqual(HUB_NOTHING);
    failReads = false;
    await starRow(page).locator('.star[data-rating="5"]').click();
    await expect(initDialog(page)).toBeVisible({ timeout: 30_000 });
    expect.soft(hubSent(hub), '確認が出ている間').toEqual(HUB_NOTHING);
    await cancel(page);
    expect(hubSent(hub), 'キャンセルの後').toEqual(HUB_NOTHING);
    await expectUnset(page);
});
