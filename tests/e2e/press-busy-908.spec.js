// 押下を黙って捨てる残り2か所を #906 と同じ決まり (ADR-210・案A＋C) で直す (イシュー#908)
//  (a)(b) 記事を書く入口 (本の詳細「この本で記事を書く」・本棚の画面の「…」の「この本棚の記事を作成」):
//      記事を開く途中は押せない見た目 (aria-disabled＋字/title「記事を開いています…」)。それでも届いた押下は
//      warn の知らせ「記事を開いています。」。新しい記事は1本だけ。終わると (失敗でも) 元に戻る。
//  (c)(d) まとめ操作 (公開・削除) の途中のカード: aria-disabled＋title「前の操作が終わるまで押せません」。
//      届いた押下は「まとめての{push|削除}が終わっていません。終わってから、もう一度押してください。」・選択は変わらない。
//  - 模擬は art-op-busy-906.spec.js の mockHubData・bootApp を写し、読み (GET) を止める口 holdGetPath と見本の seed を足した。
//  - 人の操作の経路 (実クリック) で押す。固定の sleep で待たない。内部名 (bookshelf._*) は読まない。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';
// holdPath: その道への書き込みを release() まで止める。holdGetPath: その道の読みを release() まで止める。
// failGet: 止めた読みを 500 で返す。holdPublish: POST /publish を release() まで止める。
const M = { log: [], slow: false, delay: 0, holdPath: null, holdGetPath: null, failGet: false, holdPublish: false, held: false, release: null };

// hub の /data/<path> エンドポイントを模した簡易ストア (ETag 楽観ロック実装・R2+Workerの実挙動を近似)。
// conflictOnce: その path への次の PUT だけ 412 を返す Set (412→本文比較リトライの発火に使う・1回だけ)。
function mockHubData(page, { conflictOnce = new Set(), onPut = () => {}, seed = {} } = {}) {
    const store = new Map();
    let seq = 0;
    for (const [p, data] of Object.entries(seed)) { seq += 1; store.set(p, { content: JSON.stringify(data), etag: `"v${seq}"` }); }
    // POST /data/batch を受信順に直列処理する (実際の Worker が1リクエストずつ処理するのを近似・下の
    // handleBatchSim で本物のハブの handleBatch の段階1検証を再現する・イシュー#376)。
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
        // #908: holdGetPath＝その道の読み (GET) を release() まで止める。failGet＝止めた読みを 500 で返す (読みのエラー)
        if (method === 'GET' && M.holdGetPath === path) {
            await new Promise((r) => { M.held = true; M.release = r; });
            if (M.failGet) return route.fulfill({ status: 500, body: 'boom' });
        }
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

async function bootApp(page, { conflictOnce, onPut, onPublish, seed } = {}) {
    const errors = [];
    // "Failed to load resource" は 404 (私的データ初回読込・未作成で正常) 等のネットワーク応答に対する
    // Chromium 自身の自動ログで、StorageAdapter 契約上のエラーではない (adapter 側は 404 を例外にせず
    // null として処理する)。実際の JS エラーのみを拾う。
    page.on('console', (msg) => {
        if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));

    await mockHubData(page, { conflictOnce, onPut, seed });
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
    // イシュー#519: mockHubData の store は空から始まるため、起動時にハブが「空」と判定され
    // 「新規データで初期化しますか？」confirmDialog が必ず出る。このテストの関心は公開衝突の
    // 挙動であって初期化の有無ではないため「初期化する」を押して、ハブにつないだ状態で始める
    // (「キャンセル」を押すと、保存先は未設定に戻る・イシュー#1150)。
    const cfmOverlay = page.locator('.cfm-overlay');
    await cfmOverlay.waitFor({ state: 'visible' });
    await cfmOverlay.locator('.cfm-ok').click();
    await cfmOverlay.waitFor({ state: 'hidden' });
    // イシュー#1033: 起動の後段が済むまで待つ。済むと上の状態の帯の「最新のデータを確認中」の行が消えて、本棚が 36px 上へ詰まる。
    // その前に押すと、本のカードの中心を狙った押下が星の評価に当たって詳細が開かない。
    await expect(page.locator('#app-status-bar .status-checking')).toHaveCount(0, { timeout: 30000 });
    // 無料プランのアフィリエイト同意ダイアログ (_ensureFreeAffiliateConsent) は本テストの関心外
    // (username-publish-gate.spec.js が別途検証済み) なので、同意済みにしてスキップする
    // (初期化の後の読込で設定が入れ替わるので、起動が済んでから入れる)。
    await page.evaluate(() => {
        window.bookshelf.userData.settings = window.bookshelf.userData.settings || {};
        window.bookshelf.userData.settings.ackFreeAffiliate = true;
    });
    return { errors, getPublishCount: () => publishCount };
}

const ARTICLES_PATH = 'private/publish/articles.json';
const SHELF_NAME = 'テスト本棚';
const OPENING = '記事を開いています…';
const OPENING_MSG = '記事を開いています。';
const BUSY_TITLE = '前の操作が終わるまで押せません';
const bulkMsg = (op) => `まとめての${op}が終わっていません。終わってから、もう一度押してください。`;
const articleCount = (page) => page.evaluate(() => window.bookshelf.publishArticleStore.articles().length);

// 左ナビ (スマホは引き出し) の木から本棚を開く (write-article-entry.spec.js と同じ)
async function openShelf(page, name) {
    const narrow = await page.evaluate(() => window.matchMedia('(max-width: 900px)').matches);
    if (narrow) {
        await page.locator('[data-mobile-nav="shelves"]').click();
        await expect(page.locator('body')).toHaveClass(/drawer-open/);
    }
    const node = page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: name }).first();
    if (!(await node.isVisible())) await page.locator('#sidebar-bookshelf-tree .tree-node.lv0 .tree-toggle').first().click();
    await node.click();
    await expect(page.locator('#current-bookshelf-title')).toContainText(name);
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
}
async function openBookDetail(page, asin) {
    await page.locator(`#bookshelf .book-item[data-asin="${asin}"]`).first().click();
    const link = page.locator('.bd-actions .bd-write-article:visible');
    await expect(link).toHaveText('この本で記事を書く');
    return link;
}
async function expectEditorOpen(page) {
    await expect(page.locator('#art-edit-view')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
}
const warnToast = (page, text) => page.locator('.toast', { hasText: text });

test.beforeEach(() => { Object.assign(M, { log: [], slow: false, delay: 0, holdPath: null, holdGetPath: null, failGet: false, holdPublish: false, held: false, release: null }); });

test('(a) 本の詳細「この本で記事を書く」: 開く途中は押せない見た目・2回目は知らせ・記事は1本→終わると元に戻る', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page);
    await openShelf(page, SHELF_NAME);
    M.holdGetPath = ARTICLES_PATH;
    const link = await openBookDetail(page, 'B000000001');
    await link.click();
    await expect.poll(() => M.held, { timeout: 30000 }).toBe(true);
    await expect(link).toHaveAttribute('aria-disabled', 'true');
    await expect(link).toHaveText(OPENING);
    // Playwright は aria-disabled の要素を「押せない」と見て click を待つ＝force で押す (人の押下は届く・実の mouse の押下)
    await link.click({ force: true });
    await expect(warnToast(page, OPENING_MSG)).toBeVisible();
    M.holdGetPath = null; M.release();
    await expectEditorOpen(page);
    await expect.poll(() => articleCount(page), { timeout: 15000 }).toBe(1);
    // 本の詳細を開き直すと元の字・押せる見た目
    await page.goBack();
    await expect(page.locator('#art-edit-view')).toBeHidden({ timeout: 15000 });
    // スマホ (390) は戻ると本の詳細に着く・PC は本の詳細を閉じていれば本棚から開き直す
    let again = page.locator('.bd-actions .bd-write-article:visible');
    if (!(await again.count())) { await openShelf(page, SHELF_NAME); again = await openBookDetail(page, 'B000000002'); }
    await expect(again).toHaveText('この本で記事を書く');
    await expect(again).not.toHaveAttribute('aria-disabled', /.*/);
    await expect(again).not.toHaveAttribute('aria-busy', 'true');
    expect(await articleCount(page)).toBe(1);
    expect(errors).toEqual([]);
});

test('(a-失敗) 本の詳細「この本で記事を書く」: 読みが失敗しても押せない見た目が解けて元の字に戻る', async ({ page }) => {
    test.setTimeout(120000);
    await bootApp(page);
    await openShelf(page, SHELF_NAME);
    M.holdGetPath = ARTICLES_PATH;
    const link = await openBookDetail(page, 'B000000001');
    await link.click();
    await expect.poll(() => M.held, { timeout: 30000 }).toBe(true);
    await expect(link).toHaveAttribute('aria-disabled', 'true');
    M.failGet = true; M.holdGetPath = null; M.release();
    // 読みの失敗は openPublishPagesModal の中で受け止められ、編集は開く (直す前の木の実測・chromium と webkit)。
    // その後も本の詳細のリンク (下に残っている) は元の字・押せる見た目に戻る
    await expectEditorOpen(page);
    const after = page.locator('.bd-actions .bd-write-article:visible');
    await expect(after).toHaveText('この本で記事を書く');
    await expect(after).not.toHaveAttribute('aria-disabled', /.*/);
    await expect(after).not.toHaveAttribute('aria-busy', 'true');
});

test('(b) 本棚の「…」の「この本棚の記事を作成」: 開く途中は押せない見た目と理由・2回目は知らせ・記事は1本→終わると戻る', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page);
    await openShelf(page, SHELF_NAME);
    M.holdGetPath = ARTICLES_PATH;
    const more = page.locator('#shelf-more');
    const btn = page.locator('#shelf-more-menu [data-act="write"]');
    await more.click();
    await btn.click();
    await expect.poll(() => M.held, { timeout: 30000 }).toBe(true);
    await more.click(); // 開いている途中に「…」を開き直す
    await expect(btn).toHaveAttribute('aria-disabled', 'true');
    await expect(btn).toHaveText(OPENING);
    await btn.click({ force: true }); // aria-disabled の間は force で押す ((a) と同じ)
    await expect(btn).toHaveCount(0);
    await expect(warnToast(page, OPENING_MSG)).toBeVisible();
    await more.click(); // もう一度開いたまま記事が開いても、メニューは上に残らない
    await expect(btn).toBeVisible();
    M.holdGetPath = null; M.release();
    await expectEditorOpen(page);
    await expect(btn).toHaveCount(0);
    await expect.poll(() => articleCount(page), { timeout: 15000 }).toBe(1);
    // 本棚へ戻って「…」を開き直すと、元の字・押せる見た目に戻っている
    await page.goBack();
    await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
    await more.click();
    await expect(btn).toHaveText('この本棚の記事を作成');
    await expect(btn).not.toHaveAttribute('aria-disabled', /.*/);
    expect(errors).toEqual([]);
});

// 未公開の記事3本 (題＋文＋本1冊＝公開の前の確認を満たす) の見本
function seedArticles() {
    const now = Date.UTC(2026, 11, 1);
    const articles = ['1', '2', '3'].map((n, i) => ({
        id: 'b908a' + n, slug: 'b908a' + n, publicId: null, title: 'まとめ908-' + n, tags: [],
        blocks: [{ id: 'bt' + n, type: 'text', markdown: '本文サンプル。' }, { id: 'bb' + n, type: 'book', asin: 'B00000000' + (i + 1), show: { shortMemo: false, longMemo: false, rating: false } }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: now + i * 60000, updatedAt: now + i * 60000, lastBuiltAt: null,
    }));
    return { [ARTICLES_PATH]: { articles } };
}
const cardArt = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`);

async function startBulk(page, op) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(cardArt(page, 'b908a1')).toBeVisible({ timeout: 15000 });
    await page.click('#art-list-select');
    await expect(page.locator('#art-bulk-bar')).toBeVisible();
    await cardArt(page, 'b908a1').click();
    await expect(cardArt(page, 'b908a1')).toHaveAttribute('aria-pressed', 'true');
    await page.click(op === '公開' ? '#art-bulk-publish' : '#art-bulk-delete');
    await page.click('.cfm-ok');
    await expect.poll(() => M.held, { timeout: 30000 }).toBe(true);
}

test('(c) まとめての公開の途中に別のカードを押す: 押せない見た目と理由・知らせ・選択は変わらない→終わると選べる', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page, {
        seed: seedArticles(),
        onPublish: async () => { if (M.holdPublish) await new Promise((r) => { M.held = true; M.release = r; }); },
    });
    M.holdPublish = true;
    await startBulk(page, '公開');
    const other = cardArt(page, 'b908a2');
    await expect(other).toHaveAttribute('aria-disabled', 'true');
    // force は重なりの確かめを飛ばす＝下の帯 (スマホ) に隠れない真ん中へ寄せてから押す
    await other.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await other.click({ force: true }); // aria-disabled の間は force で押す ((a) と同じ)
    await expect(warnToast(page, bulkMsg('push'))).toBeVisible();
    await expect(other).toHaveAttribute('aria-pressed', 'false');
    await expect(other).toHaveAttribute('aria-disabled', 'true');
    await expect(other).toHaveAttribute('title', BUSY_TITLE);
    M.holdPublish = false; M.release();
    await expect(page.locator('#art-bulk-publish')).not.toContainText('公開しています…', { timeout: 30000 });
    await expect.poll(() => page.evaluate(() => (window.bookshelf.publishArticleStore.get('b908a1') || {}).published), { timeout: 15000 }).toBe(true);
    // 戻しは途中の印 (data-bulk-busy) の付いた物だけ＝終わった後に印は1つも残らない
    await expect(page.locator('#art-list .pp-card-art[data-bulk-busy]')).toHaveCount(0);
    if (await page.locator('#art-bulk-bar').isVisible()) {
        await expect(other).not.toHaveAttribute('aria-disabled', /.*/);
        await other.click();
        await expect(other).toHaveAttribute('aria-pressed', 'true');
    }
    expect(errors).toEqual([]);
});

test('(d) まとめての削除の途中に別のカードを押す: 押せない見た目と理由・知らせ・選択は変わらない→終わると戻る', async ({ page }) => {
    test.setTimeout(120000);
    const { errors } = await bootApp(page, { seed: seedArticles() });
    M.holdPath = ARTICLES_PATH;
    await startBulk(page, '削除');
    const other = cardArt(page, 'b908a2');
    await expect(other).toHaveAttribute('aria-disabled', 'true');
    // force は重なりの確かめを飛ばす＝下の帯 (スマホ) に隠れない真ん中へ寄せてから押す
    await other.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await other.click({ force: true }); // aria-disabled の間は force で押す ((a) と同じ)
    await expect(warnToast(page, bulkMsg('削除'))).toBeVisible();
    await expect(other).toHaveAttribute('aria-pressed', 'false');
    await expect(other).toHaveAttribute('aria-disabled', 'true');
    await expect(other).toHaveAttribute('title', BUSY_TITLE);
    M.holdPath = null; M.release();
    await expect(page.locator('#art-list .pp-card[data-id="b908a1"]')).toHaveCount(0, { timeout: 15000 });
    await expect(other).not.toHaveAttribute('aria-disabled', /.*/);
    expect(errors).toEqual([]);
});
