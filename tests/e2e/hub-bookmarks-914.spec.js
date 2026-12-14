// イシュー#914: ブックマークの経路を通す。記事のページの「ブックマークする」→ /bookmarks → Google でログイン → 付く → 一覧 → 外す。
// 本物のコードを通す: 記事のページと /bookmarks は bookshelf-cdn の fetch が返した応答、hub の口は asayake-hub の fetch
// (D1 は実 SQLite) を、偽ホストの route でそのまま返す。外へは出さない。Google のログインだけは模擬 (GIS の script を
// 押すとすぐ credential を返す小さな script に替え、hub の /session も鍵を返すだけにする)。
// 細かい形 (CSP・?add= の検査・差し込みの当たる/当たらない・口の 401/404/冪等) は tests/unit/bookmarks-page-914.test.js と hub-bookmarks-914.test.js。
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
        'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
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

async function wire(page, s, outside) {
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
        return route.fulfill(await toFulfill(await cdn.fetch(new Request(req.url(), { method: req.method() }), s.cdnEnv, ctx)));
    });
    await page.route(`${HUB}/**`, async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        const headers = { ...req.headers() };
        if (u.pathname === '/session') {
            return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': HOST }, body: JSON.stringify({ key: 'hk_bbbbbb' }) });
        }
        const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? undefined : req.postData();
        const res = await hub.fetch(new Request(req.url(), { method: req.method(), headers, body }), s.hubEnv, ctx);
        return route.fulfill(await toFulfill(res));
    });
}

for (const width of [390, 1280]) {
    test(`記事のボタン→ページ→付く→一覧→外す (幅${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        const s = setup();
        const outside = [];
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await wire(page, s, outside);

        await page.goto(ART);
        const link = page.getByRole('link', { name: 'ブックマークする' });
        await expect(link).toHaveCount(1);
        // Tab で届く
        let reached = false;
        for (let i = 0; i < 10 && !reached; i++) {
            await page.keyboard.press('Tab');
            reached = await page.evaluate(() => document.activeElement && document.activeElement.textContent === 'ブックマークする');
        }
        expect(reached).toBe(true);
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(`${HOST}/bookmarks?add=alice/AAAAAAAAA1`);

        await expect(page.getByRole('heading', { level: 1, name: 'ブックマーク' })).toBeVisible();
        await page.locator('#fake-gsi').click();
        await expect(page.locator('#bm-status')).toHaveText('ブックマークしました。');
        const item = page.locator('.bm-item');
        await expect(item).toHaveCount(1);
        await expect(item.locator('.bm-title')).toHaveText(LONG_TITLE);
        await expect(item.locator('.bm-title')).toHaveAttribute('href', ART);
        await expect(item.locator('.bm-meta')).toContainText('アリス');
        expect(s.DB._db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n).toBe(1);

        // 幅に収まる (横のはみ出しが無い・項目の箱が本体の幅の中)
        const fit = await page.evaluate(() => {
            const de = document.documentElement;
            const r = document.querySelector('.bm-item').getBoundingClientRect();
            const b = document.querySelector('.bm-remove').getBoundingClientRect();
            return { over: de.scrollWidth - de.clientWidth, right: r.right, btnRight: b.right, btnH: b.height, vw: de.clientWidth };
        });
        expect(fit.over).toBeLessThanOrEqual(0);
        expect(fit.right).toBeLessThanOrEqual(fit.vw);
        expect(fit.btnRight).toBeLessThanOrEqual(fit.vw);
        expect(fit.btnH).toBeGreaterThanOrEqual(44);

        // 読み直しても増えない (付けるだけ・切り替えにしない)
        await page.reload();
        await expect(page.locator('.bm-item')).toHaveCount(1);
        expect(s.DB._db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n).toBe(1);

        // 外す (Tab で届くボタン)
        const rm = page.getByRole('button', { name: /のブックマークを外す$/ });
        await rm.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#bm-status')).toHaveText('ブックマークを外しました。');
        await expect(page.locator('.bm-item')).toHaveCount(0);
        await expect(page.locator('#bm-empty')).toBeVisible();
        expect(s.DB._db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n).toBe(0);

        expect(errors).toEqual([]);
        expect(outside).toEqual([]);
    });
}
