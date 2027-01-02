// 保存先の変更を、Asayake アカウント・GitHub・この端末のフォルダの3つとも［変更を適用］で決める (イシュー#1208・設計書24 の M-4)。
// 押す前は何も変わらない・前の保存先の中身は変わらない・読み直した後に「保存先を〈名前〉に変更しました。」と出る。
// GitHub の空のリポジトリの確認を、Asayake アカウントと同じ箱の字にする (画面に「初期化」を出さない)。
import { test, expect } from './helpers/test-base.js';
import { asinOf, destination, toastsOf, boxesOf, settle, openSection, filesOf, contentsOf, logout, star, box, fillAccount, typeBook, addBook, ADDED } from './helpers/login-destination.js';
import { bootAccount, recordNotices, stubPicker, pickFolder, applyFolder, folderFiles, fillFolder, booksIn, keptHandles } from './helpers/relogin.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createMockGitHubForTest, seedGitHubDataForTest, mockGitHubForTest, mockGitHubConnectForTest, readGitHubFileForTest } from './helpers/gate-github.js';

test.setTimeout(90_000);
const WAIT = { timeout: 15_000 };
const CHANGED = { hub: '保存先を Asayake アカウントに変更しました。', github: '保存先を GitHub に変更しました。', local: '保存先をこの端末のフォルダに変更しました。' };
const WIDTHS = [[390, 844], [1280, 800]];
const conflict = (page) => page.locator('#load-conflict-dialog');
const shown = async (page, text) => { await expect.poll(async () => (await toastsOf(page)).some((t) => t.startsWith(text)), { ...WAIT, message: `知らせ「${text}」` }).toBe(true); await expect(page.locator('.toast', { hasText: text }).first()).toBeVisible(); };
const sentGitHub = (gh) => gh.requests.filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method) && !r.path.startsWith('oauth:')).length;
const device = (page) => page.evaluate(() => [localStorage.getItem('virtualBookshelf_library'), localStorage.getItem('virtualBookshelf_syncBase')]);
const flat = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();

/** 模擬の GitHub を用意する。アプリを開く前に呼び、bootAccount に connection(gh) を渡すと、つないだだけの端末になる */
const connection = (gh) => ({ owner: '', repo: '', branch: 'main', basePath: '', token: gh.token, login: gh.login });
async function connectGitHub(page, { data = false } = {}) {
    const gh = createMockGitHubForTest();
    if (data) seedGitHubDataForTest(gh);
    await mockGitHubForTest(page, gh);
    await mockGitHubConnectForTest(page, gh);
    return gh;
}
async function chooseGitHub(page, gh) {
    await openSection(page, 'sync-section');
    await page.locator('#sync-method-select').selectOption('github');
    await page.locator('#github-repo-select').selectOption(`${gh.owner}/${gh.repo}`, WAIT);
    await expect(page.locator('#github-branch-select')).toHaveValue('main');
}
/** どの保存先とも合わせた印も、未反映の印も無い端末にする (印ができる前から使っている人・端末に本3冊) */
const dropMarks = (page) => page.evaluate(() => { localStorage.removeItem('virtualBookshelf_syncBase'); localStorage.removeItem('virtualBookshelf_pendingSync'); });
const deviceBooks = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_library')).books.map((b) => b.asin).sort());
const A3 = [1, 2, 3].map((i) => asinOf('A', i));
const applyGitHub = (page) => page.locator('#github-save-repo-btn').click();

for (const [width, height] of WIDTHS) test.describe(`幅${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 900 });

    test(`アカウント ${width}: 選んだだけでは何も変わらず、［変更を適用］の後に「変更しました」と出る`, async ({ page }) => {
        await recordNotices(page);
        const { hub } = await bootAccount(page, { own: 3 });
        const before = JSON.stringify(filesOf(hub));
        // 未設定の端末: 接続は残し、決めた保存先だけを外す
        await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('bookshelf_sync')); c.method = 'local'; delete c.methodChosen; localStorage.setItem('bookshelf_sync', JSON.stringify(c)); });
        await page.reload();
        await settle(page);
        await openSection(page, 'sync-section');
        await page.locator('#sync-method-select').selectOption('hub');
        await page.waitForTimeout(1500);
        expect(await destination(page)).toBeNull();
        expect(JSON.stringify(filesOf(hub))).toBe(before);
        await page.locator('#hub-use-btn').click();
        await shown(page, CHANGED.hub);
        expect(await destination(page)).toBe('hub');
    });

    test(`GitHub ${width}: 中身の在るリポジトリへ変え、読み直した後に「変更しました」と出る。前のアカウントの中身は変わらない`, async ({ page }) => {
        await recordNotices(page);
        const gh = await connectGitHub(page, { data: true });
        const { hub } = await bootAccount(page, { own: 3, github: connection(gh) });
        const before = JSON.stringify(filesOf(hub));
        await chooseGitHub(page, gh);
        expect(await destination(page), '押す前').toBe('hub');
        expect(sentGitHub(gh), '押す前').toBe(0);
        await applyGitHub(page);
        await page.waitForTimeout(3000);
        if (await conflict(page).isVisible()) await conflict(page).locator('.cfm-remote').click();
        await shown(page, CHANGED.github);
        expect(await destination(page)).toBe('github');
        expect(JSON.stringify(filesOf(hub))).toBe(before);
    });

    test(`空の GitHub ${width}: 箱の字が Asayake アカウントと同じ形で、断ると何も送らず前の保存先に戻る`, async ({ page }) => {
        await recordNotices(page);
        const gh = await connectGitHub(page);
        const { hub } = await bootAccount(page, { own: 3, github: connection(gh) });
        const before = JSON.stringify(filesOf(hub));
        await chooseGitHub(page, gh);
        await applyGitHub(page);
        await expect(box(page)).toBeVisible(WAIT);
        await expect(box(page).locator('.cfm-title')).toHaveText(/^この端末の.+を、GitHub に保存しますか？$/);
        const text = await flat(box(page).locator('.cfm-message'));
        expect(text).toContain(`GitHub（${gh.owner}/${gh.repo}）に保存します。`);
        expect(text).toContain('本 3冊');
        expect(text).toContain('保存しない時は何も送らず、保存先は変わりません。');
        await expect(box(page).locator('.cfm-cancel')).toHaveText('保存しない');
        await expect(box(page).locator('.cfm-ok')).toHaveText('保存する');
        expect((await boxesOf(page)).join()).not.toContain('初期化');
        expect(sentGitHub(gh), '答える前').toBe(0);
        await box(page).locator('.cfm-cancel').click();
        await settle(page);
        expect(sentGitHub(gh), '断った後').toBe(0);
        expect(await destination(page)).toBe('hub');
        expect(JSON.stringify(filesOf(hub))).toBe(before);
    });
});

test.describe('幅1280', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('空の GitHub で「保存する」を選ぶと、端末の本が入り、「変更しました」と出る', async ({ page }) => {
        await recordNotices(page);
        const gh = await connectGitHub(page);
        await bootAccount(page, { own: 3, github: connection(gh) });
        await chooseGitHub(page, gh);
        await applyGitHub(page);
        await box(page).locator('.cfm-ok').click(WAIT);
        await shown(page, CHANGED.github);
        await expect.poll(() => (JSON.parse(readGitHubFileForTest(gh, 'private/library.json') || '{"books":[]}').books || []).map((b) => b.asin).sort(), WAIT).toEqual([1, 2, 3].map((i) => asinOf('A', i)));
    });

    test('端末に何も無い人が空の GitHub へ変える時は、聞かずに進む', async ({ page }) => {
        await recordNotices(page);
        const gh = await connectGitHub(page);
        await bootAccount(page, { own: 0, github: connection(gh) });
        await chooseGitHub(page, gh);
        await applyGitHub(page);
        await shown(page, CHANGED.github);
        expect(await boxesOf(page)).toEqual([]);
        expect(await destination(page)).toBe('github');
    });

    test('保存先が未設定の端末だけに在る本は、中身の在る GitHub へ変える時に黙って置き換えず、選ぶ窓を出す', async ({ page }) => {
        const gh = await connectGitHub(page, { data: true });
        await bootAccount(page, { own: 0, github: connection(gh) });
        await logout(page);
        await addBook(page);
        const before = await device(page);
        await chooseGitHub(page, gh);
        await applyGitHub(page);
        await expect(conflict(page)).toBeVisible(WAIT);
        expect((await device(page))[0], '選ぶ前の端末の本').toBe(before[0]);
        expect(sentGitHub(gh), '選ぶ前に送った数').toBe(0);
    });

    /** 印の無い端末 (本3冊) から、中身の在る GitHub へ変え、選ぶ窓が出た所まで */
    async function unmarkedToGitHub(page) {
        await recordNotices(page);
        const gh = await connectGitHub(page, { data: true });
        await bootAccount(page, { own: 3, github: connection(gh) });
        await logout(page);
        await dropMarks(page);
        await chooseGitHub(page, gh);
        await applyGitHub(page);
        await expect(conflict(page)).toBeVisible(WAIT);
        expect(sentGitHub(gh), '選ぶ前に送った数').toBe(0);
        expect(await deviceBooks(page), '選ぶ前の端末の本').toEqual(A3);
        return { gh };
    }
    const inGitHub = (gh) => JSON.parse(readGitHubFileForTest(gh, 'private/library.json')).books.map((b) => b.asin).sort();

    test('印の無い端末の本は、中身の在る GitHub へ変える時も選ぶ窓で聞く。書き出した後も窓が残り、閉じると何も送らず未設定に戻る', async ({ page }) => {
        const { gh } = await unmarkedToGitHub(page);
        const [file] = await Promise.all([page.waitForEvent('download'), conflict(page).locator('.cfm-export').click()]);
        expect(file.suggestedFilename()).toContain('.json');
        await expect(conflict(page)).toBeVisible(WAIT);
        await page.keyboard.press('Escape');
        await settle(page);
        expect(await destination(page)).toBeNull();
        expect(sentGitHub(gh)).toBe(0);
        expect(await deviceBooks(page)).toEqual(A3);
    });

    test('印の無い端末から GitHub へ変え、「読み込む」を選ぶと GitHub の中身になり、GitHub は変わらない', async ({ page }) => {
        const { gh } = await unmarkedToGitHub(page);
        const before = inGitHub(gh);
        await conflict(page).locator('.cfm-remote').click();
        await shown(page, CHANGED.github);
        await settle(page);
        expect(await destination(page)).toBe('github');
        expect(await deviceBooks(page)).toEqual(before);
        expect(inGitHub(gh)).toEqual(before);
    });

    test('印の無い端末から GitHub へ変え、「上書き」を選ぶと、端末の本が GitHub に入る', async ({ page }) => {
        const { gh } = await unmarkedToGitHub(page);
        await conflict(page).locator('.cfm-local').click();
        await shown(page, CHANGED.github);
        await expect.poll(() => inGitHub(gh), WAIT).toEqual(A3);
        expect(await deviceBooks(page)).toEqual(A3);
    });

    /** 前から GitHub を保存先にしていて、印の無い人。api は、リポジトリとブランチの一覧の答えを替える (道の終わり → 答え) */
    async function usingGitHub(page, api) {
        const gh = await connectGitHub(page, { data: true });
        if (api) for (const [path, json] of Object.entries(api(gh))) await page.context().route((url) => url.hostname === 'api.github.com' && url.pathname.endsWith(path), (r) => r.fulfill({ json }));
        await bootAccount(page, { own: 3, github: { ...connection(gh), owner: gh.owner, repo: gh.repo } });
        await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('bookshelf_sync')); c.method = 'github'; c.methodChosen = true; localStorage.setItem('bookshelf_sync', JSON.stringify(c)); localStorage.removeItem('virtualBookshelf_syncBase'); });
        await page.reload();
        await settle(page);
        return gh;
    }
    /** 設定「同期」を開き、今の保存先と同じ間は［変更を適用］を押せない事を見て、ボタンと説明の字を返す */
    async function currentGitHub(page) {
        await openSection(page, 'sync-section');
        const use = page.locator('#github-save-repo-btn');
        const row = page.locator('#github-status');
        await expect(page.locator('#github-branch-select')).toHaveValue('main');
        await expect(use).toHaveAttribute('aria-disabled', 'true');
        await expect(row).toHaveText('現在の保存先は「GitHub」です。');
        return { use, row };
    }
    const CAN_APPLY = '適用後、保存先が GitHub に変わります。';

    test('前から GitHub を使っていて印の無い人が開いただけでは、選ぶ窓は出ない。今の保存先と同じ間は［変更を適用］を押せず、替えると押せる', async ({ page }) => {
        const gh = await usingGitHub(page);
        await expect(conflict(page)).toBeHidden();
        expect(await boxesOf(page)).toEqual([]);
        expect(await deviceBooks(page)).toEqual(inGitHub(gh));
        const { use, row } = await currentGitHub(page);
        await use.click({ force: true }); // 押せない形のボタンでも、押した事は届く
        await page.waitForTimeout(1500);
        await expect(row).toHaveText('現在の保存先は「GitHub」です。');
        await page.locator('#github-basepath-browse-btn').click();
        await page.locator('#github-base-path').fill('my-books');
        await expect(use).toHaveAttribute('aria-disabled', 'false');
        await expect(row).toHaveText(CAN_APPLY);
        await page.locator('#github-base-path').fill('');
        await expect(use).toHaveAttribute('aria-disabled', 'true');
    });

    test('GitHub を使っている人が、ブランチだけを替えると［変更を適用］を押せ、戻すと押せない', async ({ page }) => {
        await usingGitHub(page, () => ({ '/branches': [{ name: 'main', protected: false }, { name: 'dev', protected: false }] }));
        const { use, row } = await currentGitHub(page);
        await page.locator('#github-branch-select').selectOption('dev');
        await expect(use).toHaveAttribute('aria-disabled', 'false');
        await expect(row).toHaveText(CAN_APPLY);
        await page.locator('#github-branch-select').selectOption('main');
        await expect(use).toHaveAttribute('aria-disabled', 'true');
    });

    test('GitHub を使っている人が、リポジトリだけを替えると［変更を適用］を押せ、戻すと押せない', async ({ page }) => {
        const repo = (gh, name) => ({ id: name.length, name, full_name: `${gh.owner}/${name}`, private: true, default_branch: 'main', updated_at: '2026-12-01T00:00:00Z', owner: { login: gh.owner } });
        const gh = await usingGitHub(page, (g) => ({ '/user/installations/1/repositories': { total_count: 2, repositories: [repo(g, g.repo), repo(g, 'other-books')] }, '/branches': [{ name: 'main', protected: false }] }));
        const { use, row } = await currentGitHub(page);
        await page.locator('#github-repo-select').selectOption(`${gh.owner}/other-books`);
        await expect(page.locator('#github-branch-select')).toHaveValue('main');
        await expect(use).toHaveAttribute('aria-disabled', 'false');
        await expect(row).toHaveText(CAN_APPLY);
        await page.locator('#github-repo-select').selectOption(`${gh.owner}/${gh.repo}`);
        await expect(page.locator('#github-branch-select')).toHaveValue('main');
        await expect(use).toHaveAttribute('aria-disabled', 'true');
        await expect(row).toHaveText('現在の保存先は「GitHub」です。');
    });

    test('GitHub の鍵が違う時は、理由が出て、保存先は変わらない', async ({ page }) => {
        const gh = await connectGitHub(page);
        await bootAccount(page, { own: 3, github: connection(gh) });
        await chooseGitHub(page, gh);
        await page.context().route('https://api.github.com/**', (r) => r.fulfill({ status: 401, json: { message: 'Bad credentials' } }));
        await applyGitHub(page);
        await expect(page.locator('#github-status')).toHaveText('GitHub のトークンが無効です。再接続してください。', WAIT);
        expect(await destination(page)).toBe('hub');
    });
});

test.describe('フォルダ', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test.skip(({ browserName }) => browserName === 'webkit', 'フォルダの保存先は WebKit では選べない');

    async function boot(page, own = 3) { await recordNotices(page); await stubPicker(page); return bootAccount(page, { own }); }
    /** フォルダ name につないだ人にする (今の版は選んだだけで決まり、直した後は［変更を適用］で決まる) */
    async function useFolder(page, name) {
        await pickFolder(page, name);
        if (await applyFolder(page).isVisible()) await applyFolder(page).click();
        await page.waitForTimeout(2500);
        await settle(page);
        if (await conflict(page).isVisible()) { await conflict(page).locator('.cfm-remote').click(); await settle(page); }
        expect(await destination(page)).toBe('local');
    }

    test('フォルダを選んだだけでは、保存先も、フォルダの中も、端末も変わらない。選んだだけで確認の箱も出ない', async ({ page }) => {
        const { hub } = await boot(page);
        const before = [JSON.stringify(filesOf(hub)), await device(page), await keptHandles(page)];
        await pickFolder(page, 'X');
        expect(await boxesOf(page)).toEqual([]);
        expect(await destination(page)).toBe('hub');
        expect(await folderFiles(page, 'X')).toEqual({});
        expect([JSON.stringify(filesOf(hub)), await device(page), await keptHandles(page)]).toEqual(before);
        await expect(applyFolder(page)).toBeVisible();
    });

    test('中身の在るフォルダへ変えると、読み直した後に「変更しました」と出て、前のアカウントの中身は変わらない', async ({ page }) => {
        const { hub } = await boot(page);
        await fillFolder(page, 'X', 'B', 3);
        const before = JSON.stringify(filesOf(hub));
        await pickFolder(page, 'X');
        await applyFolder(page).click({ timeout: 5000 });
        await page.waitForTimeout(3000);
        if (await conflict(page).isVisible()) await conflict(page).locator('.cfm-remote').click();
        await shown(page, CHANGED.local);
        expect(await destination(page)).toBe('local');
        expect(booksIn(await folderFiles(page, 'X'))).toEqual([1, 2, 3].map((i) => asinOf('B', i)));
        expect(JSON.stringify(filesOf(hub))).toBe(before);
    });

    test('保存先が未設定の端末だけに在る本は、中身の在るフォルダへ変える時に黙って置き換えず、選ぶ窓を出す', async ({ page }) => {
        await stubPicker(page);
        await bootAccount(page, { own: 0 });
        await logout(page);
        await addBook(page);
        await fillFolder(page, 'X', 'B', 3);
        const before = [await device(page), await folderFiles(page, 'X')];
        await pickFolder(page, 'X');
        await applyFolder(page).click();
        await expect(conflict(page)).toBeVisible(WAIT);
        expect((await device(page))[0], '選ぶ前の端末の本').toBe(before[0][0]);
        expect(await folderFiles(page, 'X'), '選ぶ前のフォルダ').toEqual(before[1]);
    });

    /** 印の無い端末 (本3冊) から、中身の在るフォルダへ変え、選ぶ窓が出た所まで */
    async function unmarkedToFolder(page) {
        await boot(page);
        await logout(page);
        await dropMarks(page);
        await fillFolder(page, 'X', 'B', 3);
        const before = await folderFiles(page, 'X');
        await pickFolder(page, 'X');
        await applyFolder(page).click();
        await expect(conflict(page)).toBeVisible(WAIT);
        expect(await folderFiles(page, 'X'), '選ぶ前のフォルダ').toEqual(before);
        expect(await deviceBooks(page), '選ぶ前の端末の本').toEqual(A3);
        return before;
    }
    const B3 = [1, 2, 3].map((i) => asinOf('B', i));

    test('印の無い端末の本は、中身の在るフォルダへ変える時も選ぶ窓で聞く。書き出した後も窓が残り、閉じると何も書かず未設定に戻る', async ({ page }) => {
        const before = await unmarkedToFolder(page);
        await Promise.all([page.waitForEvent('download'), conflict(page).locator('.cfm-export').click()]);
        await expect(conflict(page)).toBeVisible(WAIT);
        await page.keyboard.press('Escape');
        await settle(page);
        expect(await destination(page)).toBeNull();
        expect(await folderFiles(page, 'X')).toEqual(before);
        expect(await deviceBooks(page)).toEqual(A3);
    });

    test('印の無い端末からフォルダへ変え、「読み込む」を選ぶとフォルダの中身になり、その後に印の無いまま開いても窓は出ない', async ({ page }) => {
        await unmarkedToFolder(page);
        await conflict(page).locator('.cfm-remote').click();
        await shown(page, CHANGED.local);
        await settle(page);
        expect(await destination(page)).toBe('local');
        expect(await deviceBooks(page)).toEqual(B3);
        expect(booksIn(await folderFiles(page, 'X'))).toEqual(B3);
        await dropMarks(page); // 前からフォルダを使っていて、印の無い人
        await page.reload();
        await settle(page);
        await expect(conflict(page)).toBeHidden();
        expect(await deviceBooks(page)).toEqual(B3);
    });

    test('フォルダへ変えた時の読み直しは1回だけ。選ぶ窓に答えた後も、開いた本が消えない', async ({ page }) => {
        await boot(page);
        await logout(page);
        await dropMarks(page);
        await fillFolder(page, 'X', 'B', 3);
        await pickFolder(page, 'X');
        let loads = 0;
        page.on('load', () => { loads += 1; });
        await applyFolder(page).click();
        await conflict(page).locator('.cfm-remote').click(WAIT);
        await shown(page, CHANGED.local);
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, B3[0]);
        const edit = page.locator(`#app-detail .edit-mode-btn[data-asin="${B3[0]}"]`);
        await expect(edit).toBeVisible();
        await page.waitForTimeout(10_000); // 遅れて読み直さない事を見る
        expect(loads).toBe(1);
        await expect(edit).toBeVisible();
    });

    test('印の無い端末からフォルダへ変え、「上書き」を選ぶと、端末の本がフォルダに入る', async ({ page }) => {
        await unmarkedToFolder(page);
        await conflict(page).locator('.cfm-local').click();
        await shown(page, CHANGED.local);
        await expect.poll(async () => booksIn(await folderFiles(page, 'X')), WAIT).toEqual(A3);
        expect(await deviceBooks(page)).toEqual(A3);
    });

    // 番号が同じで題が違う2冊 (上巻・下巻・イシュー#1211) を持つ端末。選ぶ窓・空の保存先の箱のどちらで入れても、片方が消えない
    for (const [how, filled, answer] of [['中身の在るフォルダへ変えて「上書き」', true, '.cfm-local'], ['空のフォルダへ変えて「保存する」', false, '.cfm-ok']]) {
        test(`番号が同じで題が違う2冊は、${how}を選ぶと、フォルダに2冊とも入り、読み直しても2冊のまま`, async ({ page }) => {
            await recordNotices(page);
            await stubPicker(page);
            const PATH = 'private/library.json';
            await bootAccount(page, { own: 3, arrange: (hub) => {
                const file = hub.files.get(PATH);
                const lib = JSON.parse(file.content);
                lib.books.push({ ...lib.books[0], title: '下巻' });
                hub.files.set(PATH, { ...file, content: JSON.stringify(lib) });
            } });
            const pair = (books) => books.filter((b) => b.asin === A3[0]).map((b) => b.title).sort();
            const inApp = () => page.evaluate(() => (window.bookshelf.books || []).map(({ asin, title }) => ({ asin, title })));
            const two = pair(await inApp());
            expect(two, '変える前の端末').toHaveLength(2);
            await logout(page);
            await dropMarks(page);
            if (filled) await fillFolder(page, 'X', 'B', 3);
            await pickFolder(page, 'X');
            await applyFolder(page).click();
            await page.locator(`.cfm-overlay ${answer}`).click(WAIT);
            await shown(page, CHANGED.local);
            await expect.poll(async () => booksIn(await folderFiles(page, 'X')), WAIT).toEqual([A3[0], ...A3]);
            expect(pair(JSON.parse((await folderFiles(page, 'X'))[PATH]).books), 'フォルダ').toEqual(two);
            await page.reload();
            await settle(page);
            expect(pair(await inApp()), '読み直した後').toEqual(two);
            expect(await inApp()).toHaveLength(4);
        });
    }

    test('フォルダの窓を閉じた時は、何も変わらない', async ({ page }) => {
        const { hub } = await boot(page);
        const before = [JSON.stringify(filesOf(hub)), await device(page), await keptHandles(page)];
        await pickFolder(page, null);
        expect(await destination(page)).toBe('hub');
        await expect(page.locator('#obsidian-sync-path')).toHaveText('未選択'); // 今の保存先の名前 (Asayake アカウント) をフォルダの名前として出さない
        expect([JSON.stringify(filesOf(hub)), await device(page), await keptHandles(page)]).toEqual(before);
        expect(await boxesOf(page)).toEqual([]);
    });

    test('空のフォルダへ変える時は箱で聞き、断ると何も書かず、進むと端末の本が入る', async ({ page }) => {
        await boot(page);
        await pickFolder(page, 'X');
        await applyFolder(page).click({ timeout: 5000 });
        await expect(box(page)).toBeVisible(WAIT);
        const text = await flat(box(page));
        expect(text).toContain('フォルダ「X」');
        expect(text).toContain('本 3冊');
        expect(text).not.toContain('初期化');
        await box(page).locator('.cfm-cancel').click();
        await settle(page);
        expect(await folderFiles(page, 'X')).toEqual({});
        expect(await destination(page)).toBe('hub');
        await pickFolder(page, 'X');
        await applyFolder(page).click();
        await box(page).locator('.cfm-ok').click(WAIT);
        await shown(page, CHANGED.local);
        await expect.poll(async () => booksIn(await folderFiles(page, 'X')), WAIT).toEqual([1, 2, 3].map((i) => asinOf('A', i)));
    });

    /** フォルダ X の人が Y (別の人の本) を選び、両方が変わっていて選ぶ窓が出た所まで */
    async function toY(page) {
        await boot(page, 0);
        await logout(page);
        await fillFolder(page, 'X', 'A', 3);
        await fillFolder(page, 'Y', 'B', 3);
        await useFolder(page, 'X');
        const before = [await folderFiles(page, 'X'), await folderFiles(page, 'Y')];
        await page.evaluate(() => localStorage.setItem('virtualBookshelf_pendingSync', '1')); // 届いていない直しが在る人
        await pickFolder(page, 'Y');
        expect(await folderFiles(page, 'Y'), '選んだだけ').toEqual(before[1]);
        await applyFolder(page).click({ timeout: 5000 });
        return before;
    }

    test('フォルダX から Y へ変え、選ぶ窓を閉じると X に戻り、前の口の控えは残らない', async ({ page }) => {
        const before = await toY(page);
        await expect(conflict(page)).toBeVisible(WAIT);
        await page.keyboard.press('Escape');
        await settle(page);
        expect(await keptHandles(page)).toEqual(['obsidianDirHandle']);
        await star(page, asinOf('A', 2));
        await expect.poll(async () => JSON.parse((await folderFiles(page, 'X'))['private/notes.json']).notes[asinOf('A', 2)]?.rating, WAIT).toBe(4);
        expect(await folderFiles(page, 'Y')).toEqual(before[1]);
    });

    test('フォルダX から Y へ変え、読み込む方を選ぶと Y に決まり、X は変わらず、前の口の控えは残らない', async ({ page }) => {
        const before = await toY(page);
        await expect(conflict(page)).toBeVisible(WAIT);
        await conflict(page).locator('.cfm-remote').click();
        await shown(page, CHANGED.local);
        await settle(page);
        expect(await keptHandles(page)).toEqual(['obsidianDirHandle']);
        expect(await folderFiles(page, 'X')).toEqual(before[0]);
        await star(page, asinOf('B', 2));
        await expect.poll(async () => JSON.parse((await folderFiles(page, 'Y'))['private/notes.json']).notes[asinOf('B', 2)]?.rating, WAIT).toBe(4);
        expect(await folderFiles(page, 'X')).toEqual(before[0]);
    });

    test('フォルダX から Y へ変える途中 (選ぶ窓) でページを閉じて開き直しても、答えるまで X も Y も変わらない', async ({ page }) => {
        const before = await toY(page);
        await expect(conflict(page)).toBeVisible(WAIT);
        await page.reload();
        await settle(page);
        await expect(conflict(page)).toBeVisible(WAIT);
        expect([await folderFiles(page, 'X'), await folderFiles(page, 'Y')]).toEqual(before);
        await page.keyboard.press('Escape');
        await settle(page);
        expect(await keptHandles(page)).toEqual(['obsidianDirHandle']);
        await star(page, asinOf('A', 2));
        await expect.poll(async () => JSON.parse((await folderFiles(page, 'X'))['private/notes.json']).notes[asinOf('A', 2)]?.rating, WAIT).toBe(4);
        expect(await folderFiles(page, 'Y')).toEqual(before[1]);
    });

    test('読めないフォルダ (壊れた library.json) へ変えようとすると、理由が出て、保存先は変わらず、控えも残らない', async ({ page }) => {
        const { hub } = await boot(page);
        await page.evaluate(async () => { const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('X', { create: true })).getDirectoryHandle('private', { create: true }); const w = await (await d.getFileHandle('library.json', { create: true })).createWritable(); await w.write('{壊れた'); await w.close(); });
        const before = [JSON.stringify(filesOf(hub)), await keptHandles(page), await folderFiles(page, 'X')];
        await pickFolder(page, 'X');
        await applyFolder(page).click({ timeout: 5000 });
        await expect.poll(async () => (await toastsOf(page)).length, WAIT).toBeGreaterThan(0);
        await settle(page);
        expect(await destination(page)).toBe('hub');
        expect([JSON.stringify(filesOf(hub)), await keptHandles(page), await folderFiles(page, 'X')]).toEqual(before);
    });

    test('今と同じフォルダを選び直した時は、つなぎ直しなので、適用を待たずにつながる', async ({ page }) => {
        await boot(page, 0);
        await logout(page);
        await fillFolder(page, 'X', 'A', 3);
        await useFolder(page, 'X');
        await pickFolder(page, 'X');
        await settle(page);
        expect(await destination(page)).toBe('local');
        await star(page, asinOf('A', 2));
        await expect.poll(async () => JSON.parse((await folderFiles(page, 'X'))['private/notes.json']).notes[asinOf('A', 2)]?.rating, WAIT).toBe(4);
    });

    /** 同じ端末の2つ目のタブで、今の保存先のまま開いておく */
    async function oldTab(page) {
        const tab = await page.context().newPage();
        await recordNotices(tab);
        await stubPicker(tab);
        await bootAppForTest(tab);
        await settle(tab);
        return tab;
    }
    const MOVED = '別のタブで保存先が変わったため、保存を止めています。';
    const kept = (page) => page.evaluate(() => ['virtualBookshelf_library', 'virtualBookshelf_userData', 'virtualBookshelf_syncBase', 'virtualBookshelf_pendingSync'].map((k) => localStorage.getItem(k)));

    test('別のタブで X から Y へ変えた後、X のままのタブで足した本は、X にも Y にも端末にも入らず、そのタブに知らせが出る', async ({ page }) => {
        await boot(page, 0);
        await logout(page);
        await fillFolder(page, 'X', 'A', 3);
        await fillFolder(page, 'Y', 'B', 3);
        await useFolder(page, 'X');
        const tab = await oldTab(page);
        await useFolder(page, 'Y'); // 届いていない直しが無いので、選ぶ窓は出ずに Y に決まる
        expect((await toastsOf(page)).filter((t) => t.startsWith(CHANGED.local))).toHaveLength(2);
        const before = [await folderFiles(page, 'X'), await folderFiles(page, 'Y')];
        const device = await kept(page);
        await typeBook(tab);
        await tab.waitForTimeout(3000);
        await expect.soft(tab.locator('.toast', { hasText: MOVED })).toBeVisible();
        expect.soft(await kept(page), '端末の控え').toEqual(device);
        expect.soft(booksIn(await folderFiles(page, 'X')), 'X の本').toEqual(booksIn(before[0]));
        // Y のタブを開き直して星を付けても、X の本と足した本は Y に入らない
        await page.reload();
        await settle(page);
        await star(page, asinOf('B', 2));
        await expect.poll(async () => JSON.parse((await folderFiles(page, 'Y'))['private/notes.json']).notes[asinOf('B', 2)]?.rating, WAIT).toBe(4);
        expect.soft(booksIn(await folderFiles(page, 'Y')), 'Y の本').toEqual(booksIn(before[1]));
        expect(JSON.stringify(await folderFiles(page, 'Y'))).not.toContain(ADDED);
    });

    test('別のタブで同じフォルダを選び直した時と、Y へ変えるのをやめて X に戻した時は、X のままのタブの保存を止めない', async ({ page }) => {
        await boot(page, 0);
        await logout(page);
        await fillFolder(page, 'X', 'A', 3);
        await fillFolder(page, 'Y', 'B', 3);
        await useFolder(page, 'X');
        const tab = await oldTab(page);
        await pickFolder(page, 'X');
        await settle(page);
        const ratingInX = async (i) => JSON.parse((await folderFiles(page, 'X'))['private/notes.json']).notes[asinOf('A', i)]?.rating;
        await star(tab, asinOf('A', 2));
        await expect.poll(() => ratingInX(2), WAIT).toBe(4);
        const y = await folderFiles(page, 'Y');
        await page.evaluate(() => localStorage.setItem('virtualBookshelf_pendingSync', '1')); // 届いていない直しが在る人 (選ぶ窓が出る)
        await pickFolder(page, 'Y');
        await applyFolder(page).click({ timeout: 5000 });
        await expect(conflict(page)).toBeVisible(WAIT);
        await expect(tab.locator('.toast', { hasText: MOVED })).toBeVisible();
        await page.keyboard.press('Escape');
        await settle(page);
        await expect(tab.locator('.toast', { hasText: MOVED })).toHaveCount(0);
        // 戻したタブが届いていない直しを X へ送るので、X への保存は、いつもの食い違いの確認 (2つのタブで直した時) に入り得る。ここでは「保存を止めています」が解けて、直しが端末に残る事を見る
        await star(tab, asinOf('A', 3));
        expect(await tab.evaluate((a) => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).notes[a]?.rating, asinOf('A', 3))).toBe(4);
        expect(await folderFiles(page, 'Y')).toEqual(y);
    });

    test('フォルダからアカウントへ変えても、フォルダの中身は変わらない', async ({ page }) => {
        const { hub } = await boot(page, 0);
        await logout(page);
        await fillFolder(page, 'X', 'A', 3);
        await useFolder(page, 'X');
        const before = await folderFiles(page, 'X');
        fillAccount(hub, 'B', 3);
        await openSection(page, 'account-section');
        await page.locator('#account-consent-check').check();
        await page.locator('#account-gsi-button .gis-mock-button').click();
        await settle(page);
        await openSection(page, 'sync-section');
        await page.locator('#sync-method-select').selectOption('hub');
        await page.locator('#hub-use-btn').click();
        await page.waitForTimeout(4000);
        if (await conflict(page).isVisible()) await conflict(page).locator('.cfm-remote').click();
        await shown(page, CHANGED.hub);
        expect(await folderFiles(page, 'X')).toEqual(before);
        expect(contentsOf(hub).books).toHaveLength(3);
    });
});
