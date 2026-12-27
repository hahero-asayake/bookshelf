// 記事の操作 (公開・取り消し・削除) の途中に押した同じ記事の操作を黙って捨てない (イシュー#906・案A＋C)
//  - 案A: 確認OKの後は ⋯ の項目が押せない見た目 (disabled＋理由の title) になり、状態の行に進行が出る。
//    終わったら (失敗でも) 押せる見た目に戻り、状態の行は保存の状態 (保存済みの時刻／未反映の印) へ戻る。
//  - 案C: それでも届いた押下は「〜が終わっていません」の知らせ (publish-conflict-hub.spec.js (c) が見る)。
//  - 模擬は publish-conflict-hub.spec.js と同じ (mockHubData・bootApp) に、書き込みを遅らせる口と止める口を足した。
//  - 人の操作の経路 (編集の ⋯・一覧の ⋯ の実クリック) で押す。固定の sleep で待たない。
import { test, expect } from './helpers/test-base.js';
import { clickArtRowAct } from './helpers/art-list.js';
import { addBlock, flushArtSaveAndRemote, getArtEditingId, waitForArtTextFsEditor, setArtTextFsEditorValue, showArtList, openArtSheet, closeArtSheet, openArtEditor } from './helpers/art-editor.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';
// slow: 書き込みを delay ms 遅らせる (常時テストの模擬 delay4 と同じ形)。holdPath: その道への書き込みを release() まで止める。
// failPublish: POST /publish を 500 で落とす (操作の失敗の時も押せる見た目と状態の行が戻るかを見る)。
const M = { slow: false, delay: 4000, log: [], holdPath: null, held: false, release: null, failPublish: false };

// イシュー#268: 見たまま編集UI (username-publish-gate.spec.js の addBlock/fillTextBlock/leaveForm と同型)
async function fillTextBlock(page, markdown) {
    await waitForArtTextFsEditor(page);
    await setArtTextFsEditorValue(page, markdown);
    await leaveForm(page);
}
async function leaveForm(page) {
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
}

// hub の /data/<path> エンドポイントを模した簡易ストア (ETag 楽観ロック実装・R2+Workerの実挙動を近似)。
// conflictOnce: その path への次の PUT だけ 412 を返す Set (412→本文比較リトライの発火に使う・1回だけ)。
function mockHubData(page, { conflictOnce = new Set(), onPut = () => {} } = {}) {
    const store = new Map();
    let seq = 0;
    // POST /data/batch を受信順に直列処理する (実際の Worker が1リクエストずつ処理するのを近似・下の
    // handleBatchSim で cf-worker/asayake-hub.js handleBatch の段階1検証を再現する・イシュー#376)。
    let batchQueue = Promise.resolve();
    function handleBatchSim(entries) {
        if (!Array.isArray(entries)) return { status: 400 };
        const hasConditional = entries.some((e) => e.ifMatch || e.ifNoneMatch);
        if (!hasConditional) {
            for (const e of entries) {
                if (e.op === 'delete') store.delete(e.path);
                else { seq += 1; store.set(e.path, { content: e.content || '', etag: `"v${seq}"` }); }
            }
            return { status: 200 };
        }
        // 段階1 (事前検証): 1件でも不一致なら全体412 (TOCTOU/補償ロールバックの実測は本番 step4)
        const conflicts = [];
        for (const e of entries) {
            const entry = store.get(e.path);
            if (e.ifNoneMatch === '*') { if (entry) conflicts.push({ path: e.path, etag: entry.etag }); }
            else if (e.ifMatch) { if (!entry || entry.etag !== e.ifMatch) conflicts.push({ path: e.path, etag: entry ? entry.etag : null }); }
        }
        if (conflicts.length) return { status: 412, body: { error: 'etag mismatch', conflicts } };
        for (const e of entries) {
            if (e.op === 'delete') store.delete(e.path);
            else { seq += 1; store.set(e.path, { content: e.content || '', etag: `"v${seq}"` }); }
        }
        return { status: 200 };
    }
    return page.route(`${HUB}/data/**`, async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.searchParams.get('list') === '1') return route.fulfill({ json: { files: [], dirs: [] } });
        const path = decodeURIComponent(url.pathname.replace(/^\/data\//, ''));
        const method = req.method();
        const isWrite = method === 'PUT' || method === 'DELETE' || (method === 'POST' && path === 'batch');
        if (isWrite) {
            let paths = [path];
            if (path === 'batch') { try { paths = (JSON.parse(req.postData() || '{}').entries || []).map((e) => `${e.op || 'put'}:${e.path}`); } catch (_) {} }
            M.log.push({ t: Date.now(), method, path, paths });
            if (M.slow) await new Promise((r) => setTimeout(r, M.delay));
            if (M.holdPath && paths.some((p) => p === M.holdPath || p.endsWith(':' + M.holdPath))) {
                await new Promise((r) => { M.held = true; M.release = r; });
            }
        }
        // Access-Control-Expose-Headers が無いと、クロスオリジン応答の ETag はブラウザの fetch から
        // 読めない (CORS-safelisted response header に ETag は入っていない)。既存の (a)〜(c) は
        // If-Match 無しでも無条件成功するモックの PUT 実装のため表面化していなかったが、
        // batch の期待ETag判定 (イシュー#376) は ETag が読めることに依存する。
        if (method === 'GET' || method === 'HEAD') {
            const entry = store.get(path);
            if (!entry) return route.fulfill({ status: 404 });
            return route.fulfill({ status: 200, headers: { ETag: entry.etag, 'Access-Control-Expose-Headers': 'ETag' }, body: method === 'HEAD' ? '' : entry.content, contentType: 'text/plain' });
        }
        if (method === 'PUT') {
            onPut(path);
            if (conflictOnce.has(path)) {
                conflictOnce.delete(path);
                return route.fulfill({ status: 412, body: 'conflict' });
            }
            const ifMatch = req.headers()['if-match'];
            const entry = store.get(path);
            if (ifMatch && (!entry || entry.etag !== ifMatch)) return route.fulfill({ status: 412, body: 'conflict' });
            seq += 1;
            const etag = `"v${seq}"`;
            store.set(path, { content: req.postData() || '', etag });
            return route.fulfill({ status: 200, headers: { ETag: etag, 'Access-Control-Expose-Headers': 'ETag' } });
        }
        if (method === 'DELETE') { store.delete(path); return route.fulfill({ status: 204 }); }
        if (method === 'POST' && path === 'batch') {
            const { entries } = JSON.parse(req.postData() || '{}');
            const run = batchQueue.then(() => handleBatchSim(entries));
            batchQueue = run.catch(() => {});
            const r = await run;
            if (r.body) return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
            return route.fulfill({ status: r.status });
        }
        if (method === 'POST') return route.fulfill({ status: 200 });
        return route.fulfill({ status: 405 });
    });
}

async function bootApp(page, { conflictOnce, onPut, onPublish } = {}) {
    const errors = [];
    // "Failed to load resource" は 404 (私的データ初回読込・未作成で正常) 等のネットワーク応答に対する
    // Chromium 自身の自動ログで、StorageAdapter 契約上のエラーではない (adapter 側は 404 を例外にせず
    // null として処理する)。実際の JS エラーのみを拾う。
    page.on('console', (msg) => {
        if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));

    await mockHubData(page, { conflictOnce, onPut });
    let publishCount = 0;
    await page.route(`${HUB}/publish`, async (route) => {
        publishCount += 1;
        M.log.push({ t: Date.now(), method: 'POST', path: '/publish' });
        if (onPublish) await onPublish(publishCount);
        if (M.failPublish) return route.fulfill({ status: 500, json: { error: 'boom' } });
        return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/` } });
    });
    await page.route(`${HUB}/usage`, (route) => route.fulfill({
        json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576, username: 'taro', bookshelfBase: 'https://bookshelf.asayake.org/taro/' }
    }));

    await page.addInitScript(([userData, library, hub]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'hub',
            hub: {
                key: 'hk_test', apiBase: hub, email: 'test@example.com', plan: 'free',
                publicBase: `${hub}/public/sid/`, siteId: 'sid',
                username: 'taro', bookshelfBase: 'https://bookshelf.asayake.org/taro/'
            },
            publish: { target: 'hub' }
        }));
    }, [fixtureUserData, fixtureLibrary, HUB]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    // 無料プランのアフィリエイト同意ダイアログ (_ensureFreeAffiliateConsent) は本テストの関心外
    // (username-publish-gate.spec.js が別途検証済み) なので、事前に同意済みにしてスキップする。
    await page.evaluate(() => {
        window.bookshelf.userData.settings = window.bookshelf.userData.settings || {};
        window.bookshelf.userData.settings.ackFreeAffiliate = true;
    });
    // イシュー#519: mockHubData の store は空から始まるため、起動時にハブが「空」と判定され
    // 「新規データで初期化しますか？」confirmDialog が必ず出る。このテストの関心は公開衝突の
    // 挙動であって初期化の有無ではないため「キャンセル」を押して流す (旧 confirm() が
    // Playwright の未処理dialog既定で自動キャンセルされていた経路と同じにする)。
    const cfmOverlay = page.locator('.cfm-overlay');
    await cfmOverlay.waitFor({ state: 'visible' });
    await cfmOverlay.locator('.cfm-cancel').click();
    await cfmOverlay.waitFor({ state: 'hidden' });
    // イシュー#1033: 起動の後段が済むまで待つ。済むと上の状態の帯の「最新のデータを確認中」の行が消えて、本棚が 36px 上へ詰まる。
    // 詰まる途中で押すと別の所に当たりうる (press-busy-908 はこれで赤になった。同じ起動の形なので予防で待つ)。
    await expect(page.locator('#app-status-bar .status-checking')).toHaveCount(0, { timeout: 30000 });
    return { errors, getPublishCount: () => publishCount };
}

// タイトル+文章ブロック+本1冊 (公開前チェックを満たす最小構成) の記事を作って保存する
async function createArticleWithBook(page, title) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await page.fill('#art-title', title);
    await addBlock(page, 'text', 'first');
    await fillTextBlock(page, '本文サンプル。');
    await addBlock(page, 'shelf', 'last'); // X3(イシュー#528): 「本」単体ブロックの新規追加入口は無い
    await openArtSheet(page);
    await page.locator('#art-drawer-list .art-drawer-item').first().click();
    await closeArtSheet(page);
    await leaveForm(page);
    await flushArtSaveAndRemote(page);
    await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 15000 });
    const id = await getArtEditingId(page);
    await showArtList(page);
    return id;
}

const PUBLISHED_PATH = 'private/publish/published.json';
const BUSY_TITLE = '前の操作が終わるまで押せません';
const STATUS_RESTORED = /^(✓ 保存済み \d{1,2}:\d{2}|保存しました|● 公開後に変更あり)$/;

async function publishFromList(page, id) {
    await clickArtRowAct(page.locator(`#art-list [data-id="${id}"]`), 'publish');
    // 成功の知らせは操作の最後 (finally の直前) に出る＝これを合図に終わりを待つ (内部の in-flight は読まない)
    await expect(page.locator('.toast-success', { hasText: '公開しました' })).toBeVisible({ timeout: 15000 });
}
async function openEditMore(page) {
    await page.click('#art-more-btn');
    await expect(page.locator('#art-more-menu')).toBeVisible();
}
async function openRowMore(page, id) {
    await page.locator(`#art-list [data-id="${id}"] .pp-row-more`).click();
    await expect(page.locator('#art-row-menu')).toBeVisible();
}
const articleOf = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.get(id) || null, id);

test.beforeEach(() => { Object.assign(M, { slow: false, log: [], holdPath: null, held: false, release: null, failPublish: false }); });

test('[今の道] ① 編集の⋯: 取り消しの途中は［削除］が押せない見た目と理由・状態の行に進行→終わると戻り、削除できる', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page);
    const id = await createArticleWithBook(page, '途中の削除906');
    await publishFromList(page, id);
    await openArtEditor(page, id);
    await expect(page.locator('#art-save-status')).toHaveText(STATUS_RESTORED);

    M.holdPath = PUBLISHED_PATH;
    await openEditMore(page);
    await page.click('#art-unpublish');
    await page.click('.cfm-ok');
    await expect.poll(() => M.held, { timeout: 30000 }).toBe(true);
    await expect(page.locator('#art-save-status')).toHaveText('公開を取り消しています…');
    await openEditMore(page);
    await expect(page.locator('#art-del')).toBeDisabled();
    await expect(page.locator('#art-del')).toHaveAttribute('title', BUSY_TITLE);
    await page.keyboard.press('Escape');

    M.holdPath = null; M.release();
    await expect(page.locator('.toast-success', { hasText: '公開を取り消しました' })).toBeVisible({ timeout: 15000 });
    // 状態の行は空でなく、保存の状態へ戻る
    await expect(page.locator('#art-save-status')).toHaveText(STATUS_RESTORED);
    await openEditMore(page);
    await expect(page.locator('#art-del')).toBeEnabled();
    await page.click('#art-del');
    await page.click('.cfm-ok');
    await expect.poll(() => articleOf(page, id), { timeout: 15000 }).toBeNull();
    expect(errors).toEqual([]);
});

test('[今の道] ② 一覧の⋯・書込4秒: 取り消しの /publish の直後に⋯を開くと［削除］が押せない見た目と理由で見える→終わると削除できる', async ({ page }) => {
    test.setTimeout(120000);
    const { errors, getPublishCount } = await bootApp(page);
    const id = await createArticleWithBook(page, '一覧の途中の削除906');
    await publishFromList(page, id);
    const before = getPublishCount();
    M.slow = true;
    await openRowMore(page, id);
    await page.locator('#art-row-menu [data-row-act="unpublish"]').click();
    await page.click('.cfm-ok');
    await expect.poll(() => getPublishCount(), { timeout: 30000, intervals: [50] }).toBe(before + 1);
    // まだ途中 (この後に書き込みが2本残る・step1 の実測) の間に ⋯ を開く
    await openRowMore(page, id);
    const del = page.locator('#art-row-menu [data-row-act="del"]');
    await expect(del).toBeDisabled({ timeout: 10000 });
    await expect(del).toHaveAttribute('title', BUSY_TITLE);
    await page.keyboard.press('Escape');
    await expect(page.locator('.toast-success', { hasText: '公開を取り消しました' })).toBeVisible({ timeout: 60000 });
    M.slow = false;
    await openRowMore(page, id);
    await expect(del).toBeEnabled();
    await del.click();
    await page.click('.cfm-ok');
    await expect.poll(() => articleOf(page, id), { timeout: 15000 }).toBeNull();
    expect(errors.filter((e) => !/公開/.test(e))).toEqual([]);
});

test('[今の道] ③ 取り消しが失敗しても、押せない見た目が解けて状態の行が戻る', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page);
    const id = await createArticleWithBook(page, '失敗の後906');
    await publishFromList(page, id);
    await openArtEditor(page, id);
    M.failPublish = true;
    await openEditMore(page);
    await page.click('#art-unpublish');
    await page.click('.cfm-ok');
    await expect(page.locator('.toast-error')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#art-save-status')).not.toHaveText('公開を取り消しています…');
    await expect(page.locator('#art-save-status')).toHaveText(STATUS_RESTORED);
    await expect(page.locator('#art-save-status')).not.toHaveClass(/is-busy/);
    await openEditMore(page);
    await expect(page.locator('#art-del')).toBeEnabled();
    void errors; // 失敗の console.error は意図どおり
});

test('④ 公開の途中に記事を開くと「公開しています…」と押せない見た目→終わると保存の状態へ戻る', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page);
    const id = await createArticleWithBook(page, '公開の途中906');
    M.holdPath = PUBLISHED_PATH;
    await clickArtRowAct(page.locator(`#art-list [data-id="${id}"]`), 'publish');
    await expect.poll(() => M.held, { timeout: 30000 }).toBe(true);
    await openArtEditor(page, id);
    await expect(page.locator('#art-save-status')).toHaveText('公開しています…');
    await openEditMore(page);
    await expect(page.locator('#art-del')).toBeDisabled();
    await expect(page.locator('#art-del')).toHaveAttribute('title', BUSY_TITLE);
    await page.keyboard.press('Escape');
    M.holdPath = null; M.release();
    await expect(page.locator('.toast-success', { hasText: '公開しました' })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#art-save-status')).toHaveText(STATUS_RESTORED);
    await openEditMore(page);
    await expect(page.locator('#art-del')).toBeEnabled();
    expect(errors).toEqual([]);
});
