// 設定の細かい直し (イシュー#1216・設計書24 の M-6 の外80・外53・候51・候56・候64・外28・外91・言4)。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, pressOnPluginPage } from './helpers/settings.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { HUB_BASE, createHubStateForTest, plusStateForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { mockGitHubDeviceFlowForTest } from './helpers/gate-github.js';
import { bootFaces, openArticle, openSheet } from './helpers/art-finish-faces.js';
import { bootWithPluginStore, samplePlugin, loadedPluginIds } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as IDS } from './helpers/standard-plugins.js';
import { bootAccount, pickFolder, applyFolder, stubPicker } from './helpers/relogin.js';
import { createHomeStore, openHome } from './helpers/home-stores.js';
import { installLocalWriteFailures } from './helpers/storage-fakes.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, setBookMemoValue, pickBookMemoMore } from './helpers/book-memo.js';

test.setTimeout(90_000);
test.use({ viewport: { width: 1280, height: 800 } });
const WIDTHS = [[390, 844], [1280, 800]];
const box = (page) => page.locator('.cfm-overlay .cfm-box');
const okBtn = (page) => page.locator('.cfm-overlay .cfm-ok');
/** 失敗の知らせは赤 (設計書24 の H) */
const expectRed = (page, text, ex = expect) => ex(page.locator('.toast', { hasText: text }).first(), text).toHaveClass(/toast-error/, { timeout: 15_000 });

async function openHub(page, over = {}, { cat = 'account-section', url } = {}) {
    const hub = createHubStateForTest(over);
    await seedHubLoginForTest(page, hub);
    await mockHubForTest(page, hub);
    if (url) await page.goto(url); else await bootAppForTest(page);
    if (cat) await openSettingsByClick(page, cat);
    return hub;
}

// ===== 外80・言4・候51 =====
const STOP = 'Plus プランの支払いは停止します。';
for (const [who, over, shown] of [
    ['支払いの在る Plus の人', () => plusStateForTest('monthly'), true],
    ['管理者が付けた Plus の人', () => ({ plan: 'plus', billingManaged: false, planSource: 'admin' }), false],
    ['無料の人', () => ({ plan: 'free' }), false]
]) test(`外80・アカウントの削除の確認: ${who}には「支払いは停止します」を${shown ? '出す' : '出さない'}`, async ({ page }) => {
    await openHub(page, over());
    await page.locator('#account-delete-btn').click();
    await expect(box(page)).toContainText('アカウントを削除しますか？');
    if (shown) await expect(box(page)).toContainText(STOP); else await expect(box(page)).not.toContainText('支払い');
    await expect(box(page)).toContainText('取り消せません。');
    await expect(okBtn(page)).toHaveClass(/btn-danger/);
});

test('言4: ログアウトとアカウントの削除の確認は「ページを読み直します。」と書く', async ({ page }) => {
    await openHub(page);
    for (const id of ['#account-logout-btn', '#account-delete-btn']) {
        await page.locator(id).click();
        await expect.soft(box(page), id).toContainText('ページを読み直します。');
        await expect.soft(box(page), id).not.toContainText('再読み込み');
        await page.locator('.cfm-overlay .cfm-cancel').click();
        await expect(box(page)).toHaveCount(0);
    }
});

test('候51: ログアウトの確認のボタンは青', async ({ page }) => {
    await openHub(page);
    await page.locator('#account-logout-btn').click();
    await expect(okBtn(page)).toHaveText('ログアウトする');
    await expect(okBtn(page)).toHaveClass(/btn-primary/);
});

test('候51: 自分で書き換えた所が消えるプラグインの更新は赤', async ({ page }) => {
    const d = samplePlugin('dark-theme');
    await bootWithPluginStore(page, { plugins: { 'dark-theme': { ...d, 'index.js': `${d['index.js']}\n// 前の版\n` } } });
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    await openSettingsByClick(page, 'plugins-section');
    await pressOnPluginPage(page, 'dark-theme', 'update');
    await expect(box(page)).toContainText('自分で書き換えた所は消えます。');
    await expect(okBtn(page)).toHaveClass(/btn-danger/);
});

// ===== 候56 =====
test.describe('候56: 失敗の知らせは赤', () => {
    test('使用量を読めない', async ({ page }) => {
        await openHub(page);
        await page.route(`${HUB_BASE}/usage`, (r) => r.fulfill({ status: 500, body: '' }));
        await page.locator('#account-usage-refresh').click();
        await expectRed(page, '使用量を読めませんでした');
    });

    test('Plus の反映を確かめられない', async ({ page }) => {
        await page.clock.install();
        await openHub(page, {}, { cat: null, url: 'index.html?billing=success' });
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        const failed = page.locator('.toast', { hasText: 'Plus の反映を確かめられませんでした' });
        for (let i = 0; i < 40 && !(await failed.count()); i++) { await page.clock.runFor(3000); await page.evaluate(() => fetch('index.html').then(() => 0)); }
        await expectRed(page, 'Plus の反映を確かめられませんでした');
    });

    test('プラグインの一覧を読み直せない', async ({ page }) => {
        const own = { 'manifest.json': JSON.stringify({ id: 'own-1216', name: '自作1216', version: '0.1.0', description: '見本' }), 'index.js': 'export function activate() {}\n' };
        await bootWithPluginStore(page, { plugins: { 'own-1216': own } });
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...IDS, 'own-1216'].sort());
        await openSettingsByClick(page, 'plugins-section');
        await page.locator('#plugin-list-section .plugin-row[data-plugin-id="own-1216"] .plugin-row-open').click();
        await page.evaluate(() => document.getElementById('plugin-list-note').remove()); // 一覧の描き直しだけを失敗させる (本物の道では起こせない)
        await page.locator('#plugin-page-body [data-act="delete"]').click();
        await okBtn(page).click();
        await expectRed(page, '一覧を読み直せませんでした');
    });

    test('フォルダを選べない・読めない (変更を適用)', async ({ page, browserName }) => {
        test.skip(browserName === 'webkit', 'WebKit にはフォルダを選ぶ口が無い');
        await stubPicker(page);
        await bootAccount(page, { own: 3 });
        await page.evaluate(async () => {
            const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('broken-1216', { create: true });
            const w = await (await dir.getFileHandle('library.json', { create: true })).createWritable(); await w.write('{壊れている'); await w.close();
            const sub = await dir.getDirectoryHandle('private', { create: true });
            const w2 = await (await sub.getFileHandle('library.json', { create: true })).createWritable(); await w2.write('{壊れている'); await w2.close();
        });
        await pickFolder(page, 'broken-1216');
        await applyFolder(page).click();
        await expectRed(page, '「broken-1216」に library.json が無いか、読めませんでした。', expect.soft);
        await page.evaluate(() => { window.showDirectoryPicker = async () => { throw new Error('boom'); }; });
        await page.locator('#obsidian-sync-btn').click();
        await expectRed(page, 'フォルダを選べませんでした');
    });

    test('今と同じフォルダを選び直した時に読めない', async ({ page, browserName }) => {
        test.skip(browserName === 'webkit', 'WebKit にはフォルダを選ぶ口が無い');
        const store = createHomeStore('local');
        await openHome(page, store);
        for (const p of ['private/library.json', 'private/bookshelves.json', 'private/bookshelves/all.json']) await store.folder.writeText(p, '{壊れている');
        await openSettingsByClick(page, 'sync-section');
        await page.locator('#obsidian-sync-btn').click();
        await expectRed(page, 'に library.json が無いか、読めませんでした。');
    });

    test('読書ノートを作れない (外部エディタ)', async ({ page, browserName }) => {
        test.skip(browserName === 'webkit', 'WebKit にはフォルダを選ぶ口が無い');
        const fails = await installLocalWriteFailures(page);
        await page.addInitScript(() => localStorage.setItem('virtualBookshelf_deviceSettings', JSON.stringify({ bookMemoOpenWith: 'system' })));
        await openHome(page, createHomeStore('local'));
        await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
        await page.locator('#bookshelf .book-item').first().click();
        await fails.failNextWrites(20);
        await page.locator('#book-detail-pane .memo-file-btn').first().click();
        await expectRed(page, '読書ノートを作れませんでした');
    });

    test('読書ノートの書きかけを端末に残せない', async ({ page }) => {
        await page.addInitScript(() => {
            const put = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, v) { if (String(key).startsWith('bookshelf_memo_draft_')) throw new DOMException('full', 'QuotaExceededError'); return put.call(this, key, v); };
        });
        await bootAccount(page, { own: 3 });
        const asin = await page.evaluate(() => window.bookshelf.books[1].asin);
        await openBookMemoInAppEditor(page, asin);
        await waitForBookMemoEditor(page, { timeout: 15_000 });
        await setBookMemoValue(page, '残せない字');
        await expectRed(page, '書きかけをこの端末に残せませんでした。');
    });
});

// ===== 候64・外53 =====
const pendingFlow = async (page) => {
    await mockGitHubDeviceFlowForTest(page);
    const wait = (route) => (new URL(route.request().url()).pathname.endsWith('/access_token')
        ? route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { error: 'authorization_pending' } }) : route.fallback());
    await page.route('https://bookshelf-oauth-proxy.asayake-hahero.workers.dev/**', wait);
    await page.route('https://github.com/login/**', wait);
};
for (const [ok, text, kind] of [[true, 'コードをコピーしました。', 'success'], [false, 'コピーできませんでした。表示中のコードを入力してください。', 'error']]) {
    test(`候64: 接続コードのコピーに${ok ? '成功' : '失敗'}すると、画面の下の知らせで伝える。ボタンの字と絵は変わらない`, async ({ page }) => {
        await pendingFlow(page);
        await page.addInitScript((ok) => {
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { if (!ok) throw new DOMException('denied', 'NotAllowedError'); window.__copied = t; } } });
        }, ok);
        await openHub(page, {}, { cat: 'sync-section' });
        await page.locator('#sync-method-select').selectOption('github');
        await page.locator('#github-connect-btn').click();
        await expect(page.locator('#github-user-code')).toHaveText('GATE-0001');
        const copy = page.locator('#github-copy-code-btn');
        const before = await copy.innerHTML();
        await copy.click();
        await expect(page.locator(`.toast-${kind} .toast-message`, { hasText: text })).toBeVisible();
        if (ok) expect(await page.evaluate(() => window.__copied)).toBe('GATE-0001');
        expect(await copy.innerHTML()).toBe(before);
    });
}

const KEEP = '接続しても、本のデータの保存先は変わりません。';
for (const [width, height] of WIDTHS) test.describe(`外53・幅${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 900 });
    test(`記事の「設定で連携」から来ると GitHub の接続の行が出て、つないでも保存先は変わらない ${width}`, async ({ page }) => {
        const github = page.locator('#sync-config-github');
        const method = () => page.evaluate(() => JSON.parse(localStorage.getItem('bookshelf_sync')).method);
        await bootFaces(page, { target: 'github' });
        await mockGitHubDeviceFlowForTest(page);
        await openArticle(page);
        const s = await openSheet(page, 'target');
        await s.locator('#art-pub-github-link [data-settings]').click();
        await expect(page.locator('#sync-section')).toBeVisible();
        const onlyConnect = async (when) => {
            await expect(github, when).toBeVisible();
            await expect(github, when).toContainText(KEEP);
            await expect(page.locator('#sync-method-select'), when).toHaveValue('hub');
            for (const id of ['#github-repo-select', '#github-branch-select', '#github-basepath-browse-btn', '#github-save-repo-btn']) await expect(page.locator(id), `${when} ${id}`).toBeHidden();
        };
        await onlyConnect('来た時');
        await expect(page.locator('#github-connect-btn')).toBeInViewport();
        await page.reload();
        await waitForHubStartupForTest(page);
        await onlyConnect('読み直した後');
        await page.locator('#github-connect-btn').click();
        await expect(page.locator('#github-connected-login')).toHaveText('gate-user', { timeout: 20_000 });
        await expect(page.locator('.toast', { hasText: 'GitHub に接続しました' })).toContainText('リポジトリは、記事の「送り先の設定」で選びます。');
        await onlyConnect('つないだ後');
        expect(await method(), '保存先').toBe('hub');
        // 保存先の欄で GitHub を選ぶと、普通の形
        await page.locator('#sync-method-select').selectOption('github');
        await expect(page.locator('#github-repo-select')).toBeVisible();
        await expect(page.locator('#github-link-note')).toBeHidden();
        await page.locator('#sync-method-select').selectOption('hub');
        await expect(github).toBeHidden();
        expect(await method(), '保存先').toBe('hub');
    });
});

test('外53: 読み直した後の「戻る」で、元の記事に着く', async ({ page }) => {
    await bootFaces(page, { target: 'github' });
    await openArticle(page);
    const s = await openSheet(page, 'target');
    await s.locator('#art-pub-github-link [data-settings]').click();
    await expect(page.locator('#sync-config-github')).toBeVisible();
    await page.reload();
    await waitForHubStartupForTest(page);
    await expect(page.locator('#sync-config-github')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/publish\/artA$/);
    await expect(page.locator('#art-publish-modal')).toBeVisible();
    await expect(page.locator('#settings-modal')).toBeHidden();
});

test('外53: 設定から普通に「同期」を開くと、GitHub の接続の行は出ない', async ({ page }) => {
    await openHub(page, {}, { cat: 'sync-section' });
    await expect(page.locator('#sync-config-github')).toBeHidden();
});

// ===== 外28 =====
test('外28: ユーザー名は31字目も入力でき、欄の下に理由が出る。直すと消える。3〜30字の外は送らない', async ({ page }) => {
    await openHub(page, { username: null });
    const sent = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/username')) sent.push(r.postData()); });
    await page.locator('#account-username-edit').click();
    const input = page.locator('#account-username-input');
    const why = page.locator('#account-username-error');
    const REASON = '3〜30字で入力してください。';
    await input.pressSequentially('a'.repeat(31));
    await expect(input).toHaveValue('a'.repeat(31));
    await expect(why).toBeVisible();
    await expect(why).toHaveText(REASON);
    await page.locator('#account-username-save').click();
    await expect(why).toHaveText(REASON);
    await input.press('End'); // 欄の外から press すると、カーソルが先頭に置かれる
    await input.press('Backspace');
    await expect(why).toBeHidden();
    await input.fill('ab');
    await expect(why, '打っている間の短い字には出さない').toBeHidden();
    await page.locator('#account-username-save').click();
    await expect(why).toHaveText(REASON);
    expect(sent, '送っていない').toEqual([]);
    // 変換の途中は出さない
    await input.fill('');
    await input.evaluate((el) => { el.value = 'あ'.repeat(31); el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); });
    await expect(why).toBeHidden();
    await input.evaluate((el) => { el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    await expect(why).toHaveText(REASON);
});

// ===== 外91 =====
const editorState = (page) => page.locator('#book-memo-open-with').evaluate((el) => ({ value: el.value, off: [...el.options].filter((o) => o.disabled).map((o) => o.value) }));
const savedEditor = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_deviceSettings') || '{}').bookMemoOpenWith);
const seedEditor = (page) => page.addInitScript(() => { if (!localStorage.getItem('virtualBookshelf_deviceSettings')) localStorage.setItem('virtualBookshelf_deviceSettings', JSON.stringify({ bookMemoOpenWith: 'obsidian' })); });
test('外91: 保存先がフォルダでない間は、選べないエディタが灰色で、欄には効いている「アプリ内エディタ」が出る。保存した値は変えない', async ({ page }) => {
    await seedEditor(page);
    await openHome(page, createHomeStore('hub'));
    await openSettingsByClick(page, 'longmemo-section');
    expect(await editorState(page)).toEqual({ value: 'app-editor', off: ['obsidian', 'system'] });
    await expect(page.locator('#longmemo-section')).toContainText('保存先が「この端末のフォルダ」の場合に選択可能です。');
    expect(await savedEditor(page)).toBe('obsidian');
});
test('外91: 保存先がフォルダの時は、3つとも選べて、保存した値が出る', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit にはフォルダを選ぶ口が無い');
    await seedEditor(page);
    await openHome(page, createHomeStore('local'));
    await openSettingsByClick(page, 'longmemo-section');
    expect(await editorState(page)).toEqual({ value: 'obsidian', off: [] });
    await page.locator('#book-memo-open-with').selectOption('system');
    await expect.poll(() => savedEditor(page)).toBe('system');
});

// ===== 読書ノートのシートの字 =====
test('「テンプレートを挿入」のシートの ★ は「新しい読書ノートに入る」と書く', async ({ page }) => {
    await bootWithPluginStore(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...IDS].sort());
    await openBookMemoInAppEditor(page, 'B0PS000001');
    await waitForBookMemoEditor(page, { timeout: 15_000 });
    await pickBookMemoMore(page, 'tpl');
    await expect(page.locator('#book-memo-tpl-list .book-memo-tpl-def')).toHaveText('★ 新しい読書ノートに入る');
});
