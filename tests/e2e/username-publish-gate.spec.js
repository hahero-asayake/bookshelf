// 公開ボタンの username ゲート (S6・ADR-076・イシュー#126 B2-b)
//  - _artPublishArticle (js/bookshelf.js) は、公開先がハブかつ cfg.hub.username 未設定なら
//    公開処理をブロックし、設定画面 (アカウント節) への導線を出す (ゲートはハブ公開時のみ)。
//  - イシュー#1065 (仕上げとpush): 押す前に「足りない物」に出て［pushする］が押せない。行を押すと設定のアカウントへ行く。
//    一覧の ⋯ の「push」からは、今も押した後の箱で止まる (両方の道を (1) で見る)
//  - username 表示・設定フォーム自体の単体的な検証は tests/e2e/account-username.spec.js が持つ。
//    ここでは「公開ボタン→ブロック→設定→再公開が通る」までの一連の導線を経路で検証する。
import { test, expect } from './helpers/test-base.js';
import { clickArtRowAct } from './helpers/art-list.js';
import { canvas, addBlock, flushArtSaveAndRemote, getArtEditingId, waitForArtTextFsEditor, setArtTextFsEditorValue, openArtPreview as openPreview, openArtSheet, closeArtSheet, enterArtEdit, fillArtTitle } from './helpers/art-editor.js';
import { mockSyncReady, stubRunPendingSync } from './helpers/sync.js';
import { mockRunPublishExport } from './helpers/app-misc.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { escapeOutOfSettings } from './helpers/settings.js';

// イシュー#268: 見たまま編集UI。ブロック追加はキャンバス(iframe)の＋→#art-add-sheet (publish-article-editor.spec.js の手本と同じ)。
// 文章ブロックの全画面(EasyMDE)へmarkdownを書き込み、完了で編集状態へ戻す (イシュー#276 step3)
async function fillTextBlock(page, markdown) {
    await waitForArtTextFsEditor(page);
    await setArtTextFsEditorValue(page, markdown);
    await leaveForm(page);
}
// 全画面編集(form)中ならヘッダー操作の前に「完了」で編集状態へ戻す
async function leaveForm(page) {
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
}
// 公開パネルは編集状態のヘッダー #art-publish-header から開く
async function openPublishPanel(page) {
    await leaveForm(page);
    await enterArtEdit(page);
    await page.click('#art-publish-header');
}
// プレビューは記事メニュー ⋯ →「表示幅を切り替えて見る」(保存前の新規記事は⋯が出ないので直接呼ぶ)
// openPreview本体はU9 G3-3(イシュー#553)でtests/e2e/helpers/art-editor.jsのopenArtPreviewへ集約した(ロジック不変)。

// イシュー#230: 「push」は公開パネルを開くだけ。送るのはパネルの「pushする」(#art-pub-go)。
// 公開前チェックの必須 (本1冊以上) を満たさない記事は、パネルを閉じて本ブロックを1つ実操作で置いてから公開する。
async function publishViaPanel(page) {
    if (await page.locator('#art-publish-modal.show').count()) await page.click('#art-pub-close');
    await openPublishPanel(page);
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    if (await page.locator('#art-pub-go').isDisabled()) {
        await page.click('#art-pub-close');
        await addBlock(page, 'shelf', 'last'); // X3(イシュー#528): 「本」単体ブロックの新規追加入口は無い
        await openArtSheet(page);
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        await closeArtSheet(page);
        await openPublishPanel(page);
        await expect(page.locator('#art-pub-go')).toBeEnabled();
    }
    await page.click('#art-pub-go');
}


const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';

// publish-article-editor.spec.js の bootAppForPublish と同型 (dirHandle 未接続対策の adapter 差替え含む)。
// username だけ差し替え可能にし、/username エンドポイントは呼び出し側が page.route で任意に足す。
async function bootAppForPublish(page, { username = null } = {}) {
    const errors = [];
    page.on('console', (msg) => {
        // 初めての push は、公開したファイルを読む口 (GET /publish/file) がまだ無い物に 404 を返す＝本物の hub と同じ応答なので不具合に数えない
        if (msg.type() === 'error' && !/\/publish\/file\?/.test(msg.location().url || '')) errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));

    const hubCaptured = { files: null, deleteMissing: null };
    await page.route(`${HUB}/**`, async (route) => {
        const url = route.request().url();
        if (url.includes('/publish') && route.request().method() === 'POST') {
            const body = route.request().postDataJSON();
            hubCaptured.files = body.files;
            hubCaptured.deleteMissing = body.deleteMissing;
            const base = username ? `https://bookshelf.asayake.org/${username}/` : `${HUB}/public/sid/`;
            return route.fulfill({ json: { ok: true, siteUrl: base } });
        }
        if (url.includes('/usage')) {
            return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576, username, bookshelfBase: username ? `https://bookshelf.asayake.org/${username}/` : null } });
        }
        // 公開の状態の口 (GET /publish/articles)。本物の hub には在る＝空の一覧を返す
        if (url.includes('/publish/articles')) return route.fulfill({ json: { autoPublish: true, gate: { username: true, name: true, missing: [] }, articles: [] } });
        // 管理画面の設定の口 (送り先の名前に使う)
        if (url.includes('/me/settings')) return route.fulfill({ json: { name: 'テスト太郎' } });
        // /username は各テストが必要に応じて上書きする (未指定なら 404)
        return route.fulfill({ status: 404, json: {} });
    });

    await page.addInitScript(([userData, library, hub, uname]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: {
                key: 'hk_test', apiBase: hub, email: 'test@example.com', plan: 'free',
                publicBase: `${hub}/public/sid/`, siteId: 'sid',
                username: uname, bookshelfBase: uname ? `https://bookshelf.asayake.org/${uname}/` : null
            },
            publish: { target: 'hub' }
        }));
    }, [fixtureUserData, fixtureLibrary, HUB, username]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate((library) => {
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
        mem.set('private/bookshelves/all.json', { books: library.books.map(b => b.asin) });
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        window.bookshelf.flushSync = async () => {};
    }, JSON.parse(fixtureLibrary));
    // この経路は dirHandle 無しの LocalFS のため、保存で予約される保留同期 (800ms デバウンス) が走ると
    // 「dirHandle not set」を console.error に出す。公開が 600ms 以上かかるだけで expect.poll の1回の間隔に
    // 収まらず露出する (HEAD に 600ms の遅延を足しただけで再現＝OGP画像生成 S5・ADR-098 で公開が遅くなって顕在化)。
    // このテストの関心は username ゲートなので、同期の実行は止めておく。
    await stubRunPendingSync(page);
    await mockSyncReady(page, true);
    return { errors, hubCaptured };
}

// 記事編集画面で最小構成の記事 (タイトル+文章ブロック) を作り保存する
async function createArticle(page, title) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await fillArtTitle(page, title);
    await addBlock(page, 'text', 'first');
    await fillTextBlock(page, '本文サンプル。');
    await flushArtSaveAndRemote(page);
    await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
}

// 本1冊の在る記事で「仕上げとpush」を開く＝残る足りない物はユーザー名だけ。その行を押して設定のアカウントへ行く
async function goToAccountFromNeeds(page) {
    await addBlock(page, 'shelf', 'last');
    await openArtSheet(page);
    await page.locator('#art-drawer-list .art-drawer-item').first().click();
    await closeArtSheet(page);
    await openPublishPanel(page);
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-pub-go')).toBeDisabled();
    await expect(page.locator('#art-pub-check-sum')).toContainText('送信できません。あと1つ：ユーザー名');
    const row = page.locator('.art-pub-check-row[data-check="username"]');
    await expect(row).toContainText('ユーザー名');
    await row.click();
    await expect(page.locator('#account-section')).toBeVisible();
}

test('(1) username 未設定でハブ公開しようとするとブロックされ、設定を促すダイアログが出る', async ({ page }) => {
    const { errors, hubCaptured } = await bootAppForPublish(page, { username: null });
    await createArticle(page, 'ゲート確認記事');
    const id = await getArtEditingId(page);

    // 記事の中から: 足りない物に出て push は押せず、行から設定のアカウントへ行ける
    await goToAccountFromNeeds(page);
    await expect(page.locator('#account-username-current')).toContainText('未設定');
    await page.goBack();
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);

    // 一覧の ⋯ の「push」から: 押した後の箱で止まる
    await page.locator('#art-back').click(); // 設定を閉じると、開いていた記事に戻っている
    await clickArtRowAct(page.locator('#art-list .pp-row').first(), 'publish');
    // 初回公開は無料プランのアフィリエイト同意ダイアログが先に出る (username ゲートより前段)
    await expect(page.locator('.cfm-box')).toBeVisible();
    await page.click('.cfm-ok');

    // 同意後、username 未設定によるブロックダイアログが出る
    await expect(page.locator('.cfm-box')).toBeVisible();
    await expect(page.locator('.cfm-message')).toContainText('ユーザー名');
    await expect(page.locator('.cfm-message')).toContainText('アカウント');

    // OK (「設定を開く」) を押すと account-section へ遷移する
    await page.click('.cfm-ok');
    await expect(page.locator('#account-section')).toBeVisible();
    await expect(page.locator('#account-username-current')).toContainText('未設定');

    // 公開は実行されていない (published のまま false・push もされていない)
    const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
    expect(article.published).toBe(false);
    expect(hubCaptured.files).toBeNull();
    expect(errors).toEqual([]);
});

test('(2)(3) 設定画面から username 設定 (fetch スタブ) →成功表示・保存→再度公開すると通る', async ({ page }) => {
    const { errors, hubCaptured } = await bootAppForPublish(page, { username: null });
    await page.route(`${HUB}/username`, async (route) => {
        const body = route.request().postDataJSON();
        await route.fulfill({ json: { username: body.username, bookshelfBase: `https://bookshelf.asayake.org/${body.username}/` } });
    });
    await createArticle(page, 'ゲート確認記事2');

    // 1回目の公開: username 未設定で押せない → 足りない物の行から設定へ
    await goToAccountFromNeeds(page);

    // (2) 設定画面から username を設定する
    await expect(page.locator('#account-section')).toBeVisible();
    await page.click('#account-username-edit');
    await page.fill('#account-username-input', 'taro-books');
    await page.click('#account-username-save');
    await expect(page.locator('#account-username-current')).toContainText('taro-books');
    await expect(page.locator('#account-username-current')).not.toContainText('未設定');
    const savedUsername = await page.evaluate(() => SyncConfigManager.load().hub.username);
    expect(savedUsername).toBe('taro-books'); // 保存されている

    // 設定モーダルを閉じ、記事一覧から再度公開する
    // イシュー#435: 全画面ページ化でPC/詳細の×は廃止。ESCで閉じる(戻る/左ナビ相当)
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#\/publish\/./); // 設定を閉じると、開いていた記事の URL に戻る
    await page.locator('#art-back').click(); // ← で一覧へ
    await expect(page.locator('#art-list-view')).toBeVisible();
    await clickArtRowAct(page.locator('#art-list .pp-row').first(), 'publish'); // #785: 格子では公開は ⋯ の中
    // 1 回目は押す前に止まる＝無料プランの同意はここで初めて出る。ユーザー名の箱はもう出ない
    await expect(page.locator('.cfm-box')).toBeVisible();
    await expect(page.locator('.cfm-message')).not.toContainText('ユーザー名が要ります');
    await page.click('.cfm-ok');

    // (3) 公開が通る
    await expect.poll(() => hubCaptured.files).not.toBeNull();
    expect(hubCaptured.files.some(f => f.path.endsWith('/index.html'))).toBe(true);
    expect(errors).toEqual([]);
});

test('(4) Worker のバリデーションエラー (予約語等) は設定画面のフォーム脇に表示される', async ({ page }) => {
    const errors = (await bootAppForPublish(page, { username: null })).errors;
    await page.route(`${HUB}/username`, async (route) => {
        await route.fulfill({ status: 400, json: { error: 'invalid or reserved username' } });
    });
    await createArticle(page, 'ゲート確認記事3');

    await goToAccountFromNeeds(page);

    await page.click('#account-username-edit');
    await page.fill('#account-username-input', 'top'); // 予約語のつもり (Worker がエラーを返す想定)
    await page.click('#account-username-save');

    await expect(page.locator('#account-username-error')).toBeVisible();
    await expect(page.locator('#account-username-error')).toContainText('使えません');
    // 失敗時は未設定のまま=公開は依然ブロックされる状態
    await expect(page.locator('#account-username-current')).toContainText('未設定');
    // 400 レスポンス自体の「Failed to load resource」はこのテストの意図した失敗なので除外
    expect(errors.filter((e) => !e.includes('Failed to load resource'))).toEqual([]);
});

test('username 設定済みならブロックされず公開が通る (ゲート非対象の正常系)', async ({ page }) => {
    const { errors, hubCaptured } = await bootAppForPublish(page, { username: 'hahero' });
    await createArticle(page, 'ゲート確認記事4');

    await publishViaPanel(page);
    // 設定済みなのでブロックダイアログではなく、無料プラン同意ダイアログが最初に出る
    await expect(page.locator('.cfm-box')).toBeVisible();
    await expect(page.locator('.cfm-message')).not.toContainText('ユーザー名が要ります');
    await page.click('.cfm-ok');

    await expect.poll(() => hubCaptured.files).not.toBeNull();
    expect(errors).toEqual([]);
});

test('公開先が GitHub (自前 repo) のときは username ゲートを適用しない', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    // GitHub 接続済み (token あり) だとページ起動時に api.github.com/user/installations を実際に叩く
    // 既存の初期化動作がある (このテストの関心=ゲート判定とは無関係) ため、ダミー応答でモックしておく。
    await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 200, json: { installations: [] } }));
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            github: { token: 'ghu_x', login: 'hahero-asayake' },
            hub: { key: '', apiBase: '', username: null },
            publish: { target: 'github', owner: 'hahero-asayake', repo: 'bookshelf-public', branch: 'main' }
        }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate((library) => {
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
        mem.set('private/bookshelves/all.json', { books: library.books.map(b => b.asin) });
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        window.bookshelf.flushSync = async () => {};
    }, JSON.parse(fixtureLibrary));
    await mockSyncReady(page, true);
    // GitHubAdapter の実 API 呼び出しは踏ませない (このテストの関心はゲートの有無だけ)
    await mockRunPublishExport(page);

    await createArticle(page, 'GitHub公開はゲート対象外');
    await publishViaPanel(page);
    // username 未設定でもブロックされず、そのまま公開成功トーストが出る (同意ダイアログも出ない=target=github)
    await expect(page.locator('.toast-success')).toBeVisible();
    const id = await getArtEditingId(page);
    const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
    expect(article.published).toBe(true);
    expect(errors).toEqual([]);
});
