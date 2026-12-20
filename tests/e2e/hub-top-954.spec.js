// イシュー#954: /top の並び順 (新着・スキが多い順) とログインの入口・ログイン後のメニュー。
// 本物のコードを通す: /top と /top.js は bookshelf-cdn の fetch が返した応答、hub の /usage は asayake-hub の fetch
// (D1 は実 SQLite) を偽ホストの route で返す。外へは出さない。Google のログインだけは模擬 (hub-bookmarks-914 と同じ作り:
// GIS の script を押すとすぐ credential を返す小さな script に替え、hub の /session は鍵を返すだけにする)。
// 細かい形 (頭の字・CSP・env が空の時・他の頁の頭) は tests/unit/top-page.test.js。
import { test, expect } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

const HOST = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const KEY = 'bookshelf.hub.bookmarksKey';
const FAKE_GSI = `window.google={accounts:{id:{_cb:null,initialize:function(o){this._cb=o.callback;},renderButton:function(el){var b=document.createElement('button');b.type='button';b.id='fake-gsi';b.textContent='Google でログイン';var cb=this._cb;b.onclick=function(){cb({credential:'fake'});};el.appendChild(b);},disableAutoSelect:function(){window.__gsiOff=(window.__gsiOff||0)+1;}}}};`;

function makeKV(initial) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}

function setup({ login = true } = {}) {
    const DB = makeSqliteD1();
    const add = (id, pid, at) => DB._db.prepare('INSERT INTO sites (id, uid, url, title, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, 'ualice', `${HOST}/alice/${pid}/`, `記事${id}`, at, at, pid, 'active');
    add('i1', 'AAAAAAAAA1', 1);
    add('i2', 'AAAAAAAAA2', 2);
    add('i3', 'AAAAAAAAA3', 3);
    DB._db.prepare(`INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', 'sa/AAAAAAAAA1', 3)`).run();
    const KV = makeKV({
        'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
        'uid:ualice': { siteId: 'sa', username: 'alice' }
    });
    const cdnEnv = { KV, DB, ...(login ? { GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB } : {}) };
    const hubEnv = { KV, DB, HUB_DOMAIN: 'hub.asayake.org', APP_ORIGIN: HOST, QUOTA_BYTES: '104857600' };
    return { cdnEnv, hubEnv };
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
    // test-base は window.google を前もって置く (GIS を読ませない)。/top は押した時に GIS を読む形なので、それを外して
    // 押した時に route の偽の GIS が読まれる道を通す
    await page.addInitScript(() => { try { delete window.google; } catch (_) { window.google = undefined; } });
    await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_GSI }));
    await page.route(`${HOST}/**`, async (route) => {
        const req = route.request();
        return route.fulfill(await toFulfill(await cdn.fetch(new Request(req.url(), { method: req.method() }), s.cdnEnv, ctx)));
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

const titles = (page) => page.locator('.card h2 a').allTextContents();
const headBoxes = (page) => page.evaluate(() => {
    const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
    return { brand: r('.hub-brand'), action: r('.hub-action'), login: r('.hub-login') || r('.av-btn'), sw: document.documentElement.scrollWidth, vw: innerWidth };
});

test('並び順を押すと並びと aria-current が替わる', async ({ page }) => {
    const s = setup();
    const outside = [];
    await wire(page, s, outside);
    await page.goto(`${HOST}/top`);
    expect(await titles(page)).toEqual(['記事i3', '記事i2', '記事i1']);
    const nav = page.getByRole('navigation', { name: '並び順' });
    await expect(nav.getByRole('link', { name: '新着' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: 'スキが多い順' }).click();
    await expect(page).toHaveURL(`${HOST}/top?sort=likes#top-list`);
    await expect(page.getByRole('heading', { level: 1, name: 'スキが多い記事' })).toBeVisible();
    expect(await titles(page)).toEqual(['記事i1', '記事i3', '記事i2']);
    await expect(nav.getByRole('link', { name: 'スキが多い順' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: '新着' })).not.toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: '新着' }).click();
    await expect(page).toHaveURL(`${HOST}/top#top-list`);
    expect(await titles(page)).toEqual(['記事i3', '記事i2', '記事i1']);
    expect(outside).toEqual([]);
});

for (const width of [390, 1280]) {
    test(`ログイン→アイコン→メニュー3行→ログアウト (幅${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        const s = setup();
        const outside = [];
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await wire(page, s, outside);
        await page.goto(`${HOST}/top`);
        const login = page.locator('#hub-login');
        await expect(login).toHaveText('ログイン');
        await expect(login).toHaveAttribute('aria-expanded', 'false');
        // GIS の script は押すまで読まない
        expect(await page.evaluate(() => !!document.querySelector('script[src*="accounts.google.com"]'))).toBe(false);
        await login.click();
        await expect(login).toHaveAttribute('aria-expanded', 'true');
        const box = page.locator('#hub-menu');
        await expect(box.locator('#fake-gsi')).toBeVisible();
        expect(await page.evaluate(() => document.querySelectorAll('script[src="https://accounts.google.com/gsi/client"]').length)).toBe(1);
        await box.locator('#fake-gsi').click();
        const av = page.getByRole('button', { name: '自分のメニュー' });
        await expect(av).toBeVisible();
        await expect(box).toHaveCount(0);
        await expect(av).toBeFocused();
        await expect(av).toHaveText('B');   // /usage の username (bob) の頭の1字
        expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('hk_bbbbbb');
        // 頭は1行・横にはみ出さない
        const b = await headBoxes(page);
        expect(Math.abs((b.brand.y + b.brand.h / 2) - (b.action.y + b.action.h / 2))).toBeLessThan(2);
        expect(Math.abs((b.login.y + b.login.h / 2) - (b.action.y + b.action.h / 2))).toBeLessThan(2);
        expect(b.sw).toBeLessThanOrEqual(b.vw);

        await av.click();
        await expect(av).toHaveAttribute('aria-expanded', 'true');
        const items = box.locator('li > a, li > button');
        // 管理画面は誰にでも出す (スキ・ブックマークの一覧と取り消しの置き場)。/bookmarks の行は無くした (#979)
        await expect(items).toHaveText(['管理画面', '自分のページ', 'ログアウト']);
        await expect(box.getByRole('link', { name: '管理画面' })).toHaveAttribute('href', '/me');
        await expect(box.getByRole('link', { name: '自分のページ' })).toHaveAttribute('href', `${HOST}/bob/`);
        await expect(box.getByText('ブックマークした記事')).toHaveCount(0);
        await box.getByRole('button', { name: 'ログアウト' }).click();
        await expect(page.locator('#hub-login')).toBeFocused();
        await expect(page.getByRole('button', { name: '自分のメニュー' })).toHaveCount(0);
        expect(await page.evaluate((k) => [localStorage.getItem(k), localStorage.getItem('bookshelf.hub.me'), window.__gsiOff], KEY)).toEqual([null, null, 1]);
        expect(errors).toEqual([]);
        expect(outside).toEqual([]);
    });
}

test('/bookmarks でログインした鍵のまま /top を開くとアイコン。Esc・枠外で閉じてフォーカスはアイコンへ', async ({ page }) => {
    const s = setup();
    const outside = [];
    await wire(page, s, outside);
    await page.addInitScript((k) => { if (!localStorage.getItem(k)) localStorage.setItem(k, 'hk_bbbbbb'); }, KEY);
    await page.goto(`${HOST}/top`);
    const av = page.getByRole('button', { name: '自分のメニュー' });
    await expect(av).toHaveText('B');
    await expect(page.locator('#hub-login')).toHaveCount(0);
    const box = page.locator('#hub-menu');
    await av.click();
    await expect(box).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    await expect(av).toHaveAttribute('aria-expanded', 'false');
    await expect(av).toBeFocused();
    await av.click();
    await expect(box).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(box).toHaveCount(0);
    await expect(av).toBeFocused();
    // GIS は押していない＝読まない
    expect(await page.evaluate(() => !!document.querySelector('script[src*="accounts.google.com"]'))).toBe(false);
    expect(outside).toEqual([]);
});

test('鍵が古い (401) 時は鍵を捨てて「ログイン」を出す', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await page.addInitScript((k) => { if (!localStorage.getItem(k)) localStorage.setItem(k, 'hk_gone'); }, KEY);
    await page.goto(`${HOST}/top`);
    await expect(page.locator('#hub-login')).toBeVisible();
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(null);
});

// 頭に「ログイン」の字が入らない幅 (#954 step2 実測: 空きは 390=75px・360=50px・320=10px)。②判断で
// 390 未満は人の印 (36px)、359 以下は入口もアイコンも出さない。どの幅でもサービス名と「記事を書く」の矩形は入口が無い時と同じ
for (const width of [320, 360, 390, 1280]) {
    test(`頭が1行で、「記事を書く」の矩形はログインの入口が無い時と同じ (幅${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await wire(page, setup({ login: false }), []);
        await page.goto(`${HOST}/top`);
        const before = await headBoxes(page);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await wire(page, setup(), []);
        await page.goto(`${HOST}/top`);
        const after = await headBoxes(page);
        expect(after.action).toEqual(before.action);
        expect(after.brand).toEqual(before.brand);
        expect(after.sw).toBeLessThanOrEqual(after.vw);
        const login = page.locator('#hub-login');
        if (width < 360) {
            await expect(login).toBeHidden();
            return;
        }
        await expect(page.getByRole('button', { name: 'ログイン', exact: true })).toBeVisible();
        expect(Math.abs((after.login.y + after.login.h / 2) - (after.action.y + after.action.h / 2))).toBeLessThan(2);
        expect(after.login.x).toBeGreaterThanOrEqual(after.brand.x + after.brand.w);
        expect(after.login.x + after.login.w).toBeLessThanOrEqual(after.action.x);
        if (width < 390) {
            expect([after.login.w, after.login.h]).toEqual([36, 36]);
            await expect(page.locator('.hub-login-ic')).toBeVisible();
        } else {
            await expect(page.locator('.hub-login-ic')).toBeHidden();
        }
    });
}

test('幅360: 人の印の「ログイン」→ Google のボタン→アイコン。幅320: 鍵が在ってもアイコンを出さない', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const s = setup();
    const outside = [];
    await wire(page, s, outside);
    await page.goto(`${HOST}/top`);
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    await page.locator('#hub-menu #fake-gsi').click();
    const av = page.getByRole('button', { name: '自分のメニュー' });
    await expect(av).toHaveText('B');
    const b = await headBoxes(page);
    expect(Math.abs((b.login.y + b.login.h / 2) - (b.action.y + b.action.h / 2))).toBeLessThan(2);
    expect(b.sw).toBeLessThanOrEqual(b.vw);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.reload();
    await expect(page.locator('.av-btn')).toHaveCount(1);
    await expect(page.locator('.av-btn')).toBeHidden();
    expect(outside).toEqual([]);
});
