// イシュー#979: 読む側の通し。記事のページの枠 (/reader-actions) で押すと移らずにスキ・ブックマークが切り替わる
// (鍵なし→枠の中でログイン→押した操作を続ける)・「スキした人」→ /like?a= の一覧 → その人のページ (記事0本) の「スキした記事」
// → 管理画面で外すと記事のページの状態と /like?a= の一覧から消える・/bookmarks は /me へ移る・script が動かない時は字のリンク。
// 型は hub-like-925.spec.js と同じ: 配信は bookshelf-cdn の fetch、口は asayake-hub の fetch (D1 は実 SQLite) を偽ホストの route で返す。外へは出さない。
// 細かい形 (CSP・差し込みの当たり・口の形) は tests/unit/reader-actions-979.test.js・reads-lists-979.test.js・hub-likers-979.test.js。
import { test, expect } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

const HOST = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const ART = `${HOST}/alice/AAAAAAAAA1/`;
const TITLE = '読む側の通しを確かめるための記事九七九';
const ARTICLE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title></head>
<body><article class="article"><h1 id="art-h1">${TITLE}</h1><p>本文</p>
</article>
<footer class="pub-footer"><p class="pub-rights">©</p></footer></body></html>`;
const FAKE_GSI = `window.google={accounts:{id:{_cb:null,initialize:function(o){this._cb=o.callback;},renderButton:function(el){var b=document.createElement('button');b.type='button';b.id='fake-gsi';b.textContent='Google でログイン';var cb=this._cb;b.onclick=function(){cb({credential:'fake'});};el.appendChild(b);}}}};`;

function makeKV(initial) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}
function makeR2(files) {
    return {
        async get(k) { const b = files[k]; return b == null ? null : { body: b, httpEtag: '"e1"', size: b.length, async text() { return b; } }; },
        async head(k) { return files[k] == null ? null : { size: 1 }; },
        async list() { return { objects: [], truncated: false }; }
    };
}

function setup() {
    const DB = makeSqliteD1();
    const now = Date.now();
    DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?,?)')
        .run('i1', 'ualice', ART, TITLE, `${HOST}/alice/AAAAAAAAA1/og.png`, now, now, 'AAAAAAAAA1', 'active');
    const prof = DB._db.prepare('INSERT INTO profiles (uid, display_name, status, texts_at, created_at, updated_at) VALUES (?,?,?,?,?,?)');
    prof.run('ualice', 'アリス', 'active', 1, now, now);
    prof.run('ubob', 'ボブ', 'active', 1, now, now);
    const KV = makeKV({
        'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'site:sb': 'ubob', 'usage:ubob': '0',
        'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'site:sa': 'ualice'
    });
    const BUCKET = makeR2({ 'sites/sa/AAAAAAAAA1/index.html': ARTICLE });
    const cdnEnv = { KV, BUCKET, DB, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB, USER_PAGE_FROM_HUB: '1' };
    const hubEnv = { KV, BUCKET, DB, HUB_DOMAIN: 'hub.asayake.org', APP_ORIGIN: HOST, QUOTA_BYTES: '104857600' };
    return { DB, cdnEnv, hubEnv };
}

const ctx = { waitUntil() {} };
async function toFulfill(res) {
    const headers = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) };
}

async function wire(page, s, outside) {
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
    page.on('request', (r) => {
        const u = new URL(r.url());
        if (!['bookshelf.asayake.org', 'hub.asayake.org', 'localhost'].includes(u.hostname) && !(u.hostname === 'accounts.google.com' && u.pathname === '/gsi/client') && !u.protocol.startsWith('data')) outside.push(r.url());
    });
    await page.addInitScript(FAKE_GSI);
    await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_GSI }));
    await page.route(`${HOST}/**`, async (route) => {
        const req = route.request();
        if (new URL(req.url()).pathname.endsWith('.png')) {
            return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') });
        }
        return route.fulfill(await toFulfill(await cdn.fetch(new Request(req.url(), { method: req.method(), redirect: 'manual' }), s.cdnEnv, ctx)));
    });
    await page.route(`${HUB}/**`, async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.pathname === '/session') {
            return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': HOST }, body: JSON.stringify({ key: 'hk_bbbbbb' }) });
        }
        const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? undefined : req.postData();
        const res = await hub.fetch(new Request(req.url(), { method: req.method(), headers: { ...req.headers() }, body }), s.hubEnv, ctx);
        return route.fulfill(await toFulfill(res));
    });
}

// 前後の絵 (任意)。出力先は環境変数 READS_979_SHOTS_DIR で渡す (無ければ撮らない)
const SHOTS = process.env.READS_979_SHOTS_DIR || '';
async function shot(page, name, width, { full = false } = {}) {
    if (!SHOTS) return;
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: full });
}

const n = (s, table) => s.DB._db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const frameOf = (page) => page.frameLocator('iframe.pp-reader');

for (const width of [390, 1280]) {
    test(`枠で押すと移らずに切り替わる → スキした人 → その人のページ → 管理画面で外すと消える (幅${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        const s = setup();
        const outside = [];
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await wire(page, s, outside);

        // 記事のページ: 未ログインで開くと、札の段は無く、同じ場所にログインのボタン (スキ・ブックマークはログインした人だけ・#1005)
        await page.goto(ART);
        await page.locator('iframe.pp-reader').scrollIntoViewIfNeeded();
        const f = frameOf(page);
        await expect(f.locator('#ra-login')).toBeVisible();
        await expect(f.locator('#fake-gsi')).toBeVisible();
        await expect(f.locator('#ra-row')).toBeHidden();
        await expect(f.locator('#ra-like')).toBeHidden();
        await expect(f.locator('#ra-bm')).toBeHidden();
        await expect(f.locator('#ra-like-link')).toBeHidden();
        // 記事のページそのものに script は無い
        expect(await page.locator('script').count()).toBe(0);
        await shot(page, '01-article-frame', width);

        // 枠の中でログイン → 札の段が出る (字のリンクはボタンに替わっている)。ページは移らない
        await f.locator('#fake-gsi').click();
        await expect(f.locator('#ra-like')).toBeVisible();
        await expect(f.locator('#ra-bm')).toBeVisible();
        await expect(f.locator('#ra-login')).toBeHidden();
        await expect(f.locator('#ra-like-link')).toBeHidden();
        await expect(f.locator('#ra-likers')).toBeHidden();
        await shot(page, '02-frame-after-login', width);
        await f.locator('#ra-like').click();
        await expect(f.locator('#ra-status')).toHaveText('スキしました。');
        await expect(f.locator('#ra-like')).toHaveAttribute('aria-pressed', 'true');
        await expect(f.locator('#ra-likers')).toHaveText('スキした人（1人）');
        await expect(page).toHaveURL(ART);
        expect(n(s, 'stars')).toBe(1);
        await shot(page, '03-frame-liked', width);

        // 鍵ありで「ブックマーク」→ その場で付く → もう一度押すと外れ → また付ける
        await f.locator('#ra-bm').click();
        await expect(f.locator('#ra-status')).toHaveText('ブックマークしました。');
        await expect(f.locator('#ra-bm')).toHaveAttribute('aria-pressed', 'true');
        await f.locator('#ra-bm').click();
        await expect(f.locator('#ra-status')).toHaveText('ブックマークを外しました。');
        await expect.poll(() => n(s, 'bookmarks')).toBe(0);
        await f.locator('#ra-bm').click();
        await expect(f.locator('#ra-status')).toHaveText('ブックマークしました。');
        await expect(page).toHaveURL(ART);
        expect(n(s, 'bookmarks')).toBe(1);

        // 読み直しても状態が残る
        await page.reload();
        await page.locator('iframe.pp-reader').scrollIntoViewIfNeeded();
        await expect(frameOf(page).locator('#ra-like')).toHaveAttribute('aria-pressed', 'true');
        await expect(frameOf(page).locator('#ra-bm')).toHaveAttribute('aria-pressed', 'true');

        // 「スキした人」→ /like?a= の一覧 → その人 (記事0本) のページ
        await frameOf(page).locator('#ra-likers').click();
        await expect(page).toHaveURL(/\/like\?a=alice(%2F|\/)AAAAAAAAA1$/);
        const who = page.locator('#lk-users-list a', { hasText: 'ボブ' });
        await expect(who).toHaveCount(1);
        await shot(page, '04-like-a', width, { full: true });
        await who.first().click();
        await expect(page).toHaveURL(`${HOST}/bob/`);
        await expect(page.locator('h2.up-count', { hasText: '記事 0本' })).toBeVisible();
        await expect(page.locator('#liked')).toHaveText('スキした記事 1本');
        await expect(page.getByRole('link', { name: new RegExp(TITLE) }).first()).toBeVisible();
        await shot(page, '05-user-0', width, { full: true });
        if (SHOTS) {
            await page.goto(`${HOST}/alice/`);
            await expect(page.locator('#liked')).toBeVisible();
            await shot(page, '06-user-with', width, { full: true });
        }

        // /bookmarks は管理画面へ移る。route.fulfill の 302 を Chromium は route を通さずに本物へ取りに行く＝302 は配信の応答で確かめ、行き先は直に開く
        const moved = await cdn.fetch(new Request(`${HOST}/bookmarks`, { redirect: 'manual' }), s.cdnEnv, ctx);
        expect(moved.status).toBe(302);
        expect(new URL(moved.headers.get('Location'), HOST).href).toBe(`${HOST}/me?tab=bookmarks`);
        await page.goto(`${HOST}/me?tab=bookmarks`);
        // 管理画面で外す (ブックマーク)
        const bmOff = page.getByRole('button', { name: 'ブックマークを外す' });
        await expect(bmOff).toHaveCount(1);
        await shot(page, '07-me-bookmarks', width, { full: true });
        await bmOff.click();
        await expect(page.locator('#me-reads-list li')).toHaveCount(0);
        await expect.poll(() => n(s, 'bookmarks')).toBe(0);
        // 管理画面で外す (スキ)
        await page.goto(`${HOST}/me?tab=likes`);
        const likeOff = page.getByRole('button', { name: 'スキを外す' });
        await expect(likeOff).toHaveCount(1);
        await shot(page, '08-me-likes', width, { full: true });
        await likeOff.click();
        await expect(page.locator('#me-reads-list li')).toHaveCount(0);
        await expect.poll(() => n(s, 'stars')).toBe(0);

        // 記事のページの状態と /like?a= の一覧から消えている
        await page.goto(ART);
        await page.locator('iframe.pp-reader').scrollIntoViewIfNeeded();
        await expect(frameOf(page).locator('#ra-like')).toHaveAttribute('aria-pressed', 'false');
        await expect(frameOf(page).locator('#ra-bm')).toHaveAttribute('aria-pressed', 'false');
        await expect(frameOf(page).locator('#ra-likers')).toBeHidden();
        await page.goto(`${HOST}/like?a=alice/AAAAAAAAA1`);
        await expect(page.locator('#lk-count')).toHaveText('まだスキはありません。');
        await expect(page.locator('#lk-users-list a')).toHaveCount(0);
        // 本人のページの「スキした記事」も 0本
        await page.goto(`${HOST}/bob/`);
        await expect(page.locator('#liked')).toHaveText('スキした記事 0本');

        // 横のはみ出しが無い
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over).toBeLessThanOrEqual(0);
        expect(errors).toEqual([]);
        expect(outside).toEqual([]);
    });
}

// イシュー#1005: スキ・ブックマークはログインした人だけ。鍵が切れていた (401) 時は #979 の「ログイン→押した操作を続ける」
test('鍵が切れていた時：押すとその場所にログイン → ログインの後に押した操作を続ける', async ({ page }) => {
    const s = setup();
    const outside = [];
    await wire(page, s, outside);
    await page.addInitScript(() => { try { if (!sessionStorage.getItem('t1005')) { sessionStorage.setItem('t1005', '1'); localStorage.setItem('bookshelf.hub.bookmarksKey', 'hk_gone00'); } } catch (_) {} });
    await page.goto(ART);
    await page.locator('iframe.pp-reader').scrollIntoViewIfNeeded();
    const f = frameOf(page);
    await expect(f.locator('#ra-like')).toBeVisible();
    await expect(f.locator('#ra-login')).toBeHidden();
    await f.locator('#ra-like').click();
    await expect(f.locator('#ra-login')).toBeVisible();
    await expect(f.locator('#ra-hint')).toHaveText('ログインが切れました。ログインし直すと、押した操作を続けます。');
    await expect(f.locator('#ra-row')).toBeHidden();
    await f.locator('#fake-gsi').click();
    await expect(f.locator('#ra-status')).toHaveText('スキしました。');
    await expect(f.locator('#ra-like')).toHaveAttribute('aria-pressed', 'true');
    expect(n(s, 'stars')).toBe(1);
    expect(outside).toEqual([]);
});

test('他のタブでログイン・ログアウトすると、札の段とログインのボタンが入れ替わる', async ({ context, page }) => {
    const s = setup();
    const outside = [];
    await wire(page, s, outside);
    await page.goto(ART);
    await page.locator('iframe.pp-reader').scrollIntoViewIfNeeded();
    const f = frameOf(page);
    await expect(f.locator('#ra-login')).toBeVisible();
    const other = await context.newPage();
    await wire(other, s, outside);
    await other.goto(`${HOST}/like?a=alice/AAAAAAAAA1`);
    await other.evaluate(() => localStorage.setItem('bookshelf.hub.bookmarksKey', 'hk_bbbbbb'));
    await expect(f.locator('#ra-like')).toBeVisible();
    await expect(f.locator('#ra-login')).toBeHidden();
    await other.evaluate(() => localStorage.removeItem('bookshelf.hub.bookmarksKey'));
    await expect(f.locator('#ra-login')).toBeVisible();
    await expect(f.locator('#ra-row')).toBeHidden();
    expect(outside).toEqual([]);
});

test.describe('script が動かない時', () => {
    test.use({ javaScriptEnabled: false });
    test('枠は字のリンクのまま (スキ→/like?add=・ブックマーク→管理画面)', async ({ page }) => {
        const s = setup();
        const outside = [];
        await wire(page, s, outside);
        await page.goto(ART);
        await page.locator('iframe.pp-reader').scrollIntoViewIfNeeded();
        const f = frameOf(page);
        await expect(f.locator('#ra-like-link')).toBeVisible();
        await expect(f.locator('#ra-like-link')).toHaveAttribute('href', '/like?add=alice/AAAAAAAAA1');
        await expect(f.locator('#ra-like-link')).toHaveAttribute('target', '_top');
        await expect(f.locator('#ra-bm-link')).toHaveAttribute('href', '/me?tab=bookmarks');
        await expect(f.locator('#ra-like')).toBeHidden();
        expect(outside).toEqual([]);
    });
});
