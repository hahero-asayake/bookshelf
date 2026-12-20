// イシュー#925: スキの経路を通す。/like?add= (記事の枠の、script が動かない時の行き先・#979) → Google でログイン → 付く → 数が出る → 外す → 読み直しても外れたまま。
// 型は hub-bookmarks-914.spec.js と同じ: 記事のページと /like は bookshelf-cdn の fetch、hub の口は asayake-hub の fetch (D1 は実 SQLite) を
// 偽ホストの route で返す。外へは出さない。Google のログインだけは模擬。
// 細かい形 (CSP・クエリの検査・口の 401/404/冪等・差し込みの当たる/当たらない) は tests/unit/like-page-925.test.js・hub-stars-925.test.js・like-count-925.test.js。
import { test, expect } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

const HOST = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const ART = `${HOST}/alice/AAAAAAAAA1/`;
const LONG_TITLE = 'とても長い題の記事でも枠からはみ出さずに折り返されることを確かめるための記事九一四'.repeat(2);
const ARTICLE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title></head>
<body><article class="article"><h1 id="art-h1">${LONG_TITLE}</h1><p>本文</p>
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
        async head(k) { return files[k] == null ? null : { size: 1 }; }
    };
}

function setup() {
    const DB = makeSqliteD1();
    const now = Date.now();
    DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?,?)')
        .run('i1', 'ualice', ART, LONG_TITLE, `${HOST}/alice/AAAAAAAAA1/og.png`, now, now, 'AAAAAAAAA1', 'active');
    DB._db.prepare('INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES (?,?,?,?)').run('ualice', 'アリス', now, now);
    const KV = makeKV({
        'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'key:hk_cccccc': { uid: 'ucarol', siteId: 'sc' }, 'uid:ucarol': { siteId: 'sc', username: 'carol' }, 'usage:ucarol': '0', 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
        'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'site:sa': 'ualice'
    });
    const BUCKET = makeR2({ 'sites/sa/AAAAAAAAA1/index.html': ARTICLE });
    const cdnEnv = { KV, BUCKET, DB, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB };
    const hubEnv = { KV, BUCKET, DB, HUB_DOMAIN: 'hub.asayake.org', APP_ORIGIN: HOST, QUOTA_BYTES: '104857600' };
    return { DB, cdnEnv, hubEnv };
}

const ctx = { waitUntil() {} };
async function toFulfill(res) {
    const headers = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) };
}

async function wire(page, s, outside, sessionKey = 'hk_bbbbbb') {
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
    page.on('request', (r) => {
        const u = new URL(r.url());
        if (!['bookshelf.asayake.org', 'hub.asayake.org', 'localhost'].includes(u.hostname) && !(u.hostname === 'accounts.google.com' && u.pathname === '/gsi/client') && !u.protocol.startsWith('data')) outside.push(r.url());
    });
    // test-base の GIS の模擬 (押しても何も起きない) を、押すと credential を返す形に置き換える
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
        const headers = { ...req.headers() };
        if (u.pathname === '/session') {
            return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': HOST }, body: JSON.stringify({ key: sessionKey }) });
        }
        const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? undefined : req.postData();
        const res = await hub.fetch(new Request(req.url(), { method: req.method(), headers, body }), s.hubEnv, ctx);
        return route.fulfill(await toFulfill(res));
    });
}

const starRows = (s) => s.DB._db.prepare("SELECT COUNT(*) AS n FROM stars WHERE target_type = 'article'").get().n;

for (const width of [390, 1280]) {
    test(`/like?add= → ログイン → 付く → 外す → 読み直しても外れたまま (幅${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        const s = setup();
        const outside = [];
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await wire(page, s, outside);

        // 記事のページの押す所は枠 (/reader-actions) になった (#979)＝枠の通しは reads-979.spec.js。ここは script が動かない時の行き先 /like?add= を通す
        await page.goto(`${HOST}/like?add=alice/AAAAAAAAA1`);

        // 未ログイン: 数とログインのボタン。付かない
        await expect(page.getByRole('heading', { level: 1, name: 'スキ' })).toBeVisible();
        await expect(page.locator('#lk-count')).toHaveText('まだスキはありません。');
        await expect(page.locator('#fake-gsi')).toBeVisible();
        expect(starRows(s)).toBe(0);

        // ログイン → 付く → 数 1 → URL は ?a= (見るだけ) に替わる
        await page.locator('#fake-gsi').click();
        await expect(page.locator('#lk-status')).toHaveText('スキしました。');
        await expect(page.locator('#lk-count')).toHaveText('この記事のスキ：1');
        await expect(page.locator('#lk-delay')).toBeVisible();
        await expect(page).toHaveURL(`${HOST}/like?a=alice%2FAAAAAAAAA1`);
        expect(starRows(s)).toBe(1);
        const btnH = await page.locator('#lk-off').evaluate((b) => b.getBoundingClientRect().height);
        expect(btnH).toBeGreaterThanOrEqual(44);

        // 読み直し: 付いたまま・数 1
        await page.reload();
        await expect(page.locator('#lk-status')).toHaveText('この記事にスキしています。');
        await expect(page.locator('#lk-count')).toHaveText('この記事のスキ：1');
        expect(starRows(s)).toBe(1);

        // 外す → 0 → 読み直しても付き直さない
        await page.locator('#lk-off').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#lk-status')).toHaveText('スキを外しました。');
        await expect(page.locator('#lk-count')).toHaveText('まだスキはありません。');
        await expect(page.locator('#lk-on')).toBeVisible();
        expect(starRows(s)).toBe(0);
        await page.reload();
        await expect(page.locator('#lk-on')).toBeVisible();
        await expect(page.locator('#lk-count')).toHaveText('まだスキはありません。');
        await expect.poll(() => starRows(s)).toBe(0);

        // 記事へ戻る
        await page.getByRole('link', { name: '記事へ戻る' }).click();
        await expect(page).toHaveURL(ART);

        expect(errors).toEqual([]);
        expect(outside).toEqual([]);
    });
}

test('2人目が付けると 2。読み直してもログイン済み', async ({ page }) => {
    const s = setup();
    const outside = [];
    s.DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', 'sa/AAAAAAAAA1', 'ucarol', 1)").run();
    s.DB._db.prepare("INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', 'sa/AAAAAAAAA1', 1)").run();
    await wire(page, s, outside);
    // ログインした鍵は同じタブの他のページ (管理画面・枠) と共有＝読み直してもログイン済み (#979 で /bookmarks は無くなった)
    await page.goto(`${HOST}/like?add=alice/AAAAAAAAA1`);
    await page.locator('#fake-gsi').click();
    await expect(page.locator('#lk-status')).toHaveText('スキしました。');
    await expect(page.locator('#lk-count')).toHaveText('この記事のスキ：2');
    await page.reload();
    await expect(page.locator('#lk-status')).toHaveText('この記事にスキしています。');
    await expect(page.locator('#lk-login')).toBeHidden();
    expect(outside).toEqual([]);
});

test('記事が無い URL・クエリ無し・鍵が切れた時の文', async ({ page }) => {
    const s = setup();
    const outside = [];
    await wire(page, s, outside);
    // 数を読む GET は R2 を見ないので、記事が無いと分かるのは付ける時 (ログインの後)
    await page.goto(`${HOST}/like?add=alice/ZZZZZZZZZ9`);
    await page.locator('#fake-gsi').click();
    await expect(page.locator('#lk-error')).toHaveText('この記事は見つかりませんでした。公開が取り消されたか、Asayake Reads の外の記事です。');
    // クエリの無い /like は管理画面の「スキした記事」へ移る (#979)
    // (route.fulfill の 302 は Chromium が route を通さずに追う＝配信の応答で確かめる)
    const moved = await cdn.fetch(new Request(`${HOST}/like`, { redirect: 'manual' }), s.cdnEnv, ctx);
    expect(moved.status).toBe(302);
    expect(new URL(moved.headers.get('Location'), HOST).href).toBe(`${HOST}/me?tab=likes`);
    expect(starRows(s)).toBe(0);
    // 切れた鍵 → 401 → ログインの欄に戻り、ログインし直すと付く
    await page.evaluate(() => localStorage.setItem('bookshelf.hub.bookmarksKey', 'hk_dead00'));
    await page.goto(`${HOST}/like?add=alice/AAAAAAAAA1`);
    await expect(page.locator('#lk-error')).toHaveText('ログインが切れています。もう一度ログインしてください。');
    await page.locator('#fake-gsi').click();
    await expect(page.locator('#lk-status')).toHaveText('スキしました。');
    expect(starRows(s)).toBe(1);
    expect(outside).toEqual([]);
});
