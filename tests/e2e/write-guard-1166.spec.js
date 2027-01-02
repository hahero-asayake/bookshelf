// 読めていない・保存先が替わったページは、保存先にも端末にも書かない (イシュー#1166)。
//   読めていない = 今の保存先からの読込が1回も通っていない (起動の読込が通信で失敗した) ページ。書くと、見ていない中身を上書きする。
//   替わった = 開いた後に、別のタブで保存先 (方式・アカウント) が替わったページ。書くと、別のアカウントに前の人の物が入る。
//   箱の間 = 「保存しますか」の箱が出ている間に、ほかの端末がそのアカウントへ本を入れた時。進んでも空から作り直さない。
// どの試験も、アカウントの側のファイルの中身を前と後で比べる。画面の操作だけで通す。
import { test, expect } from './helpers/test-base.js';
import { chooseFolderForTest } from './helpers/gate-local.js';
import {
    ADDED, asinOf, prepare, login, checkConsent, applyHub, box, star, addBook, typeBook, shownBooks, settle, destination,
    toastsOf, contentsOf, filesOf, ratingIn, sentOf, fillAccount, switchToB, switchAccount, openSection, openTab
} from './helpers/login-destination.js';
import { createHubStateForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, mockGitHubForTest } from './helpers/gate-github.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { expectManualAdded } from './helpers/manual-add.js';
import { installFakeLocalFolder } from './helpers/storage-fakes.js';
import { shortenSyncRetryForTest } from './helpers/gate-sync-retry.js';

test.setTimeout(180_000);
const WAIT = { timeout: 30_000 };
const MOVED = '別のタブで保存先が変わったため、保存を止めています。';
const FIXTURE_ASIN = 'B000000004'; // 見本の本のうち、星の付いていない本
const B_BOOKS = [1, 2, 3].map((i) => asinOf('B', i));

/** ログインして、保存先がアカウントに決まり、読み直しが済むまで待つ (読み直しの途中で読めない間は待ち直す) */
async function decided(page) {
    await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
    await settle(page);
}
const conflict = (page) => page.locator('#load-conflict-dialog');
const moved = (page) => page.locator('.toast', { hasText: MOVED });
const deviceCopy = (page) => page.evaluate(() => ['virtualBookshelf_userData', 'virtualBookshelf_library', 'virtualBookshelf_syncBase'].map((k) => localStorage.getItem(k)));
/** リポジトリの全部のファイルの版。窓が出ている間に起動の後半が足す標準の拡張 (plugins/) は、人の物ではないので数えない */
const githubContents = (gh) => [...gh.trees.get(gh.commits.get(gh.head).tree)].filter(([p]) => !p.startsWith('plugins/')).sort((x, y) => (x[0] < y[0] ? -1 : 1));

/** 保存先が GitHub で、端末に見本の本が在る人として開く */
async function bootGitHub(page, gh) {
    const github = { owner: gh.owner, repo: gh.repo, branch: 'main', basePath: '', token: gh.token, login: gh.login };
    await seedHubLoginForTest(page, createHubStateForTest(), { method: 'local' }); // 端末の見本の本を入れる
    await page.addInitScript((g) => {
        if (sessionStorage.getItem('github1166')) return;
        sessionStorage.setItem('github1166', '1');
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'github', methodChosen: true, github: g }));
    }, github);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
}

for (const vp of [{ name: 'スマホ 390', viewport: { width: 390, height: 844 }, hasTouch: true }, { name: 'パソコン 1280', viewport: { width: 1280, height: 800 }, hasTouch: false }]) {
    test.describe(vp.name, () => {
        test.describe.configure({ mode: 'parallel' });
        test.use({ viewport: vp.viewport, hasTouch: vp.hasTouch });

        test('読めていない・ハブ: 起動の読込が失敗した後に足した本は端末に残り、通信が戻るとアカウントを上書きせずに選ぶ窓が出る', async ({ page }) => {
            await shortenSyncRetryForTest(page, [1000, 1000, 1000]);
            const { hub, gate } = await prepare(page, { mark: 'none', account: 'data' });
            const before = contentsOf(hub);
            page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame() && !gate.cut) { gate.cut = true; gate.failReads = true; } });
            await login(page);
            await decided(page);
            await addBook(page);
            await star(page, ADDED);
            gate.failReads = false;
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await expect(conflict(page)).toBeVisible(WAIT);
            await page.waitForTimeout(3000);
            expect(contentsOf(hub), 'アカウントの中身').toEqual(before);
            await conflict(page).locator('.cfm-remote').click();
            await settle(page);
            expect(await shownBooks(page)).toEqual(B_BOOKS);
        });

        test('読めていない・ハブ: 通信が戻った事に気づけない時も、自動の保存し直しは上書きせず、読込をやり直して選ぶ窓を出す', async ({ page }) => {
            await shortenSyncRetryForTest(page, [4000, 4000, 4000]);
            const { hub, gate } = await prepare(page, { mark: 'none', account: 'data' });
            const before = contentsOf(hub);
            page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame() && !gate.cut) { gate.cut = true; gate.failReads = true; } });
            await login(page);
            await decided(page);
            await addBook(page);
            gate.failReads = false;
            await expect(conflict(page)).toBeVisible({ timeout: 40_000 });
            expect(contentsOf(hub), 'アカウントの中身').toEqual(before);
        });

        test('読めていない・ハブ: 小窓を開いたまま続けて足した2冊は、どちらも端末に残り、選ぶ窓で「この端末」を選ぶとアカウントに届く', async ({ page }) => {
            await shortenSyncRetryForTest(page, [1000, 1000, 1000]);
            const { hub, gate } = await prepare(page, { mark: 'none', account: 'data' });
            const before = contentsOf(hub);
            page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame() && !gate.cut) { gate.cut = true; gate.failReads = true; } });
            await login(page);
            await decided(page);
            const added = [[ADDED, '手で足した本'], ['B0ADDED002', '続けて足した本']];
            for (const [asin, title] of added) { await typeBook(page, asin, title); await expectManualAdded(page, asin, title); }
            await expect(page.locator('#add-book-modal'), '小窓は開いたまま').toBeVisible();
            expect(contentsOf(hub), '切れている間').toEqual(before);
            gate.failReads = false;
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await expect(conflict(page)).toBeVisible(WAIT);
            expect(contentsOf(hub), '選ぶ前').toEqual(before);
            await conflict(page).locator('.cfm-local').click();
            const inAccount = () => JSON.parse(hub.files.get('private/library.json').content).books.filter((b) => b.asin.startsWith('B0ADDED')).map((b) => [b.asin, b.title]).sort();
            await expect.poll(inAccount, WAIT).toEqual(added);
            await page.reload();
            await settle(page);
            expect((await shownBooks(page)).filter((a) => a.startsWith('B0ADDED')), '開き直した後').toEqual(added.map(([a]) => a));
        });

        test('読めていない・GitHub: 起動の読込が失敗した後の星で、リポジトリの中身を上書きしない', async ({ page }) => {
            await shortenSyncRetryForTest(page, [1000, 1000, 1000]);
            const gh = createMockGitHubForTest();
            seedGitHubDataForTest(gh);
            const before = githubContents(gh);
            let cut = true;
            await page.route('https://api.github.com/**', (route) => (cut ? route.abort('internetdisconnected') : route.fallback()));
            await bootGitHub(page, gh);
            await settle(page);
            await star(page, FIXTURE_ASIN);
            cut = false;
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await expect(conflict(page)).toBeVisible({ timeout: 40_000 });
            await page.waitForTimeout(2000);
            expect(before.length, '比べる中身が在る').toBeGreaterThan(3);
            expect(githubContents(gh), 'リポジトリの中身').toEqual(before);
        });

        test('読込が1回通ったページ: 通信が切れて戻ると、何も押さなくても星がアカウントに届く', async ({ page }) => {
            await shortenSyncRetryForTest(page, Array(40).fill(1000)); // 切れている間に尽きない回数にする
            const { hub, gate } = await prepare(page, { mark: 'same', account: 'data', extras: true });
            await login(page);
            await decided(page);
            const before = contentsOf(hub);
            gate.failAll = true;
            await star(page, asinOf('A', 4));
            expect(contentsOf(hub), '切れている間').toEqual(before);
            gate.failAll = false;
            await expect.poll(() => ratingIn(hub, asinOf('A', 4)), { ...WAIT, message: '星が届く' }).toBe(4);
            expect(contentsOf(hub).books).toEqual(before.books);
            await expect(moved(page)).toHaveCount(0);
        });

        test('替わった: 別のタブで別のアカウントに入り直すと、先のタブは端末にもアカウントにも書かず、知らせと［読み直す］が残る', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'same', account: 'data', extras: true });
            const old = await openTab(page, hub);
            await checkConsent(old);
            await login(page);
            await decided(page);
            switchToB(hub, 'data');
            await old.locator('#account-gsi-button .gis-mock-button').click();
            await settle(old);
            const before = contentsOf(hub), device = await deviceCopy(page);
            await star(page, asinOf('A', 2));
            await star(page, asinOf('A', 3));
            await expect(moved(page), '知らせは1つだけ').toHaveCount(1);
            await page.locator('#book-detail-pane .memo-file-btn').first().click();
            await page.waitForTimeout(5000);
            await expect(moved(page), '閉じるまで残る').toBeVisible();
            await expect(page.locator('#book-memo-modal'), '読書ノートは開かない (別のアカウントの本文を読み書きしない)').toBeHidden();
            expect(contentsOf(hub), 'B のアカウントの中身').toEqual(before);
            expect(await deviceCopy(page), '端末の控え').toEqual(device);
            const loaded = page.waitForEvent('load');
            await moved(page).getByRole('button', { name: '読み直す' }).click();
            await loaded;
            await settle(page);
            expect(contentsOf(hub), '読み直した後の B のアカウント').toEqual(before);
            await expect(moved(page)).toHaveCount(0);
        });

        test('替わった: 先のタブで保存先が決まった後、未設定のままの古いタブで本を足しても、アカウントの中身は変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', account: 'data' });
            const before = contentsOf(hub);
            const old = await openTab(page, hub);
            await login(page);
            await decided(page);
            await expect(moved(old), '打つ前に気づける').toBeVisible(WAIT);
            await expect(moved(page), '決めた方のタブには出ない').toHaveCount(0);
            const device = await deviceCopy(page);
            // 閉じるまで残る知らせは、スマホの幅では小窓の［追加する］に重なる。利用者と同じく × で閉じてから押す
            await moved(old).locator('.toast-close').click();
            await expect(moved(old)).toHaveCount(0);
            await typeBook(old);
            await expect(moved(old), '押すと、もう1度知らせる').toBeVisible();
            await settle(old);
            await expect(old.locator('.toast-success'), '保存されないのに「追加しました」と言わない').toHaveCount(0);
            await expect(old.locator('#manual-title'), '打った字は残る').toHaveValue('手で足した本');
            expect(await deviceCopy(old), '端末の控え').toEqual(device);
            await page.reload();
            await settle(page);
            await expect(conflict(page)).toHaveCount(0);
            expect(await shownBooks(page)).toEqual(B_BOOKS);
            await star(page, asinOf('B', 2));
            await expect.poll(() => ratingIn(hub, asinOf('B', 2)), WAIT).toBe(4);
            expect(contentsOf(hub).books, 'アカウントの本').toEqual(before.books);
        });

        test('替わった: 別のタブで別のアカウントに入り直した後、除外した本の［元に戻す］を押しても、戻したと言わず、どちらのアカウントにも端末にも書かない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'same', account: 'data', extras: true });
            const out = asinOf('A', 5);
            hub.files.set('private/exclusions.json', { content: JSON.stringify({ excludedASINs: [out] }), etag: '"ex-a"' });
            const old = await openTab(page, hub);
            await checkConsent(old);
            await login(page);
            await decided(page);
            const filesA = switchAccount(hub, 'B', new Map());
            fillAccount(hub, 'B', 3);
            const inA = () => [...filesA].map(([p, f]) => [p, f.content]);
            const beforeA = inA();
            await old.locator('#account-gsi-button .gis-mock-button').click();
            await settle(old);
            const before = filesOf(hub), device = await deviceCopy(page);
            await openSection(page, 'library-section');
            await page.locator('#show-exclusions').click();
            const restore = page.locator(`#exclusions-modal .unexclude-btn[data-asin="${out}"]`);
            await restore.click();
            await expect(moved(page), '保存を止めている知らせ').toBeVisible(WAIT);
            await page.waitForTimeout(3000);
            await expect(restore, '除外した本の一覧に残る').toBeVisible();
            expect((await toastsOf(page)).filter((t) => t.includes('元に戻しました')), '「元に戻しました」と言わない').toEqual([]);
            expect(filesOf(hub), '入り直したアカウントの全部のファイル').toEqual(before);
            expect(inA(), '前のアカウントの全部のファイル').toEqual(beforeA);
            expect(await deviceCopy(page), '端末の控え').toEqual(device);
        });

        test('タブ2つで同じアカウント: 知らせは出ず、どちらの星も届く', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'same', account: 'data', extras: true });
            await login(page);
            await decided(page);
            const second = await openTab(page, hub);
            await star(page, asinOf('A', 2));
            await expect.poll(() => ratingIn(hub, asinOf('A', 2)), WAIT).toBe(4);
            await second.reload();
            await settle(second);
            await star(second, asinOf('A', 3));
            await expect.poll(() => ratingIn(hub, asinOf('A', 3)), WAIT).toBe(4);
            for (const p of [page, second]) expect((await toastsOf(p)).filter((t) => t.startsWith(MOVED))).toEqual([]);
        });

        test('箱の間 (印が無い): 「同期」の箱が出ている間に3冊入ったら、進んでも消えず、選ぶ窓になる', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 2 }, account: 'empty' });
            await login(page);
            await box(page).locator('.cfm-cancel').click();
            await applyHub(page);
            await expect(box(page)).toBeVisible(WAIT);
            fillAccount(hub, 'B', 3);
            const before = contentsOf(hub), sent = sentOf(hub);
            await box(page).locator('.cfm-ok').click();
            await expect(conflict(page)).toBeVisible(WAIT);
            await page.waitForTimeout(3000);
            expect(sentOf(hub), '窓が出ている間').toEqual(sent);
            await page.keyboard.press('Escape');
            await settle(page);
            expect(await destination(page), '閉じた後の保存先').toBe(null);
            expect(contentsOf(hub), 'アカウントの中身').toEqual(before);
        });

        for (const account of ['empty', 'blank']) {
            test(`箱の間 (印が別・${account === 'empty' ? '空' : '中身の無い'}アカウント): 箱が出ている間に3冊入ったら、進んでも前の人の本で置き換わらない`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'other', account });
                await login(page);
                await settle(page);
                await applyHub(page);
                await expect(box(page)).toBeVisible(WAIT);
                fillAccount(hub, 'B', 3);
                const before = contentsOf(hub);
                await box(page).locator('.cfm-ok').click();
                await settle(page);
                expect(contentsOf(hub), 'アカウントの中身').toEqual(before);
                expect(await shownBooks(page)).toEqual(B_BOOKS);
            });
        }

        test('箱の間 (GitHub): 確認が出ている間に本が入ったら、進んでもリポジトリを作り直さず、選ぶ窓になる', async ({ page }) => {
            const gh = createMockGitHubForTest();
            await bootGitHub(page, gh);
            await expect(box(page)).toBeVisible(WAIT);
            await page.evaluate(() => localStorage.setItem('virtualBookshelf_pendingSync', '1')); // 端末に、まだ届いていない変更が在る
            seedGitHubDataForTest(gh);
            const before = githubContents(gh);
            await box(page).locator('.cfm-ok').click();
            await expect(conflict(page)).toBeVisible(WAIT);
            await page.waitForTimeout(2000);
            expect(before.length, '比べる中身が在る').toBeGreaterThan(3);
            expect(githubContents(gh), 'リポジトリの中身').toEqual(before);
        });
    });
}

test('同じページの中でフォルダに決めた時: 知らせは出ず、次の星がフォルダに届く', async ({ page, browserName }) => {
    // フォルダの保存先はパソコンの Chrome・Edge だけで選べる (iPhone・Safari には選ぶ口が無い) ので、WebKit では流さない (イシュー#1166)
    test.skip(browserName === 'webkit', 'フォルダの保存先は WebKit では選べない');
    await page.setViewportSize({ width: 1280, height: 800 });
    const folder = await installFakeLocalFolder(page, { dirName: 'write-guard-1166' });
    const hub = createHubStateForTest();
    await seedHubLoginForTest(page, hub, { method: 'local' });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await page.evaluate(() => { location.hash = '#/settings'; });
    await page.locator('#settings-master .settings-cat[data-cat="sync-section"]').click();
    await page.locator('#sync-method-select').selectOption('local');
    await chooseFolderForTest(page);
    await expect.poll(async () => ((await folder.readJSON('private/library.json')) || { books: [] }).books.length, WAIT).toBe(5);
    await settle(page);
    await star(page, FIXTURE_ASIN);
    await expect.poll(async () => (((await folder.readJSON('private/notes.json')) || { notes: {} }).notes[FIXTURE_ASIN] || {}).rating, WAIT).toBe(4);
    await expect(moved(page)).toHaveCount(0);
});
