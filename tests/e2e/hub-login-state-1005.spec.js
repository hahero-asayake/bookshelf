// 読む場のログインの状態 (イシュー#1005)。読む場の全ページ × (同じタブ・新しいタブ・開き直し) で、ログイン済みなら
// 「ログイン」の表示が出ない事を押さえる。script を持つページ (ハブが組むページ) は頭にアイコンが見える・script 無しのページ
// (書いた人の物を配る応答・停止・404) は「ログイン」の字が無い。
// ほかに: 片方のタブでログアウトすると他のタブも「ログイン」に戻る／sessionStorage に前の鍵だけが在る状態で開くとログイン済みで始まる／
// ログアウトの後はその鍵がハブで 401。
// cdn と hub の本物のコードを context.route で返す (新しいタブ・開き直しの context にも同じ道)。GIS は模擬 (hub-top-954 と同じ)。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

const HOST = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const KEY = 'bookshelf.hub.bookmarksKey';
const BOB = 'hk_bbbbbb';
const PID = 'AAAAAAAAA1';
const FAKE_GSI = `window.google={accounts:{id:{_cb:null,initialize:function(o){this._cb=o.callback;},renderButton:function(el){var b=document.createElement('button');b.type='button';b.id='fake-gsi';b.textContent='Google でログイン';var cb=this._cb;b.onclick=function(){cb({credential:'fake'});};el.appendChild(b);},disableAutoSelect:function(){window.__gsiOff=(window.__gsiOff||0)+1;}}}};`;
const ARTICLE = `<!doctype html><html><head><meta charset="utf-8"></head><body><main class="article"><h1>記事</h1>
<!--pp:authorBox--><!--/pp:authorBox--></main></body></html>`;

// script＝ハブが組むページ (頭に /top と同じ部品)。none＝書いた人の物を配る応答・停止・404 (script 無し・頭にログインの表示を出さない)
const PAGES = [
    { id: '/top', path: '/top', script: true },
    { id: '/about', path: '/about', script: true },
    { id: '/about/writing', path: '/about/writing', script: true },
    { id: '/bookmarks', path: '/bookmarks', script: true },
    { id: '/like', path: '/like', script: true },
    { id: '/report', path: '/report', script: true },
    { id: '/me', path: '/me', script: true },
    { id: '利用者のページ (ハブが組む形)', path: '/alice/', script: true },
    { id: '利用者のページ (端末の index.html)', path: '/dave/', script: false },
    { id: '記事', path: `/alice/${PID}/`, script: false },
    { id: '停止のページ', path: '/carol/', script: false },
    { id: '404', path: '/nobody-zz/', script: false }
];
const CASES = ['同じタブ', '新しいタブ', '開き直し'];

function makeKV(initial) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
    };
}
function makeBucket(files) {
    const etagOf = (s) => `"${Buffer.from(String(s)).toString('base64').slice(-12)}"`;
    return {
        async get(key) { const body = files[key]; return body == null ? null : { body, httpEtag: etagOf(body), async text() { return body; } }; },
        async head(key) { return files[key] == null ? null : { key }; },
        async list({ prefix } = {}) { return { objects: Object.keys(files).filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false }; }
    };
}
function setup() {
    const DB = makeSqliteD1();
    DB._db.prepare('INSERT INTO sites (id, uid, url, title, created_at, updated_at, public_id, status, published_at, modified_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run('i1', 'ualice', `${HOST}/alice/${PID}/`, '記事i1', 1, 1, PID, 'active', 1000, 1000);
    DB._db.prepare('INSERT INTO profiles (uid, display_name, avatar_v, status, bio, links, texts_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?)')
        .run('ualice', 'アリス', '', 'active', 'こんにちは', '[]', 5, 1000);
    const KV = makeKV({
        [`key:${BOB}`]: { uid: 'ubob', siteId: 'sb' }, [`ukey:ubob:${BOB}`]: '1', 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
        'uid:ualice': { siteId: 'sa', username: 'alice' }, 'uname:alice': { uid: 'ualice', siteId: 'sa' },
        'uname:dave': { siteId: 'sd' }, 'uname:carol': { uid: 'ucarol', siteId: 'sc' }, 'report:sc': { status: 'suspended' }
    });
    const BUCKET = makeBucket({
        'sites/sa/index.html': '<!doctype html><html><body>端末の一覧</body></html>',
        [`sites/sa/${PID}/index.html`]: ARTICLE,
        // 端末が書いた index.html (頭は無い・step1 の表の /dave/ の行の作り直し)
        'sites/sd/index.html': '<!doctype html><html><head><meta charset="utf-8"></head><body><main><h1>dave の本棚</h1><p>端末の一覧</p></main></body></html>'
    });
    const cdnEnv = { KV, DB, BUCKET, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB, USER_PAGE_FROM_HUB: '1', PROFILE_FROM_D1: '1' };
    const hubEnv = { KV, DB, HUB_DOMAIN: 'hub.asayake.org', APP_ORIGIN: HOST, QUOTA_BYTES: '104857600' };
    return { KV, cdnEnv, hubEnv };
}
const ctxW = { waitUntil() {} };
async function toFulfill(res) {
    const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) };
}
async function wire(context, s) {
    // 呼ぶ前に blockExternalForTest(context) を掛けておく (browser.newContext() には fixture の遮断が掛からない・#637)。
    // 遮断の GIS の模擬の後に、押せる模擬 (FAKE_GSI) を被せる
    await context.addInitScript({ content: FAKE_GSI });
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
    await context.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_GSI }));
    await context.route(`${HOST}/**`, async (route) => {
        const req = route.request();
        return route.fulfill(await toFulfill(await cdn.fetch(new Request(req.url(), { method: req.method() }), s.cdnEnv, ctxW)));
    });
    await context.route(`${HUB}/**`, async (route) => {
        const req = route.request(); const u = new URL(req.url());
        if (u.pathname === '/session') {
            // ログインし直すと鍵を出し直す (ログアウトは POST /session/logout でハブの鍵も消すため)
            await s.KV.put(`key:${BOB}`, JSON.stringify({ uid: 'ubob', siteId: 'sb' }));
            await s.KV.put(`ukey:ubob:${BOB}`, '1');
            return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': HOST }, body: JSON.stringify({ key: BOB, username: 'bob', displayName: 'ボブ', bookshelfBase: `${HOST}/bob/`, pushSplit: false }) });
        }
        const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? undefined : req.postData();
        return route.fulfill(await toFulfill(await hub.fetch(new Request(req.url(), { method: req.method(), headers: { ...req.headers() }, body }), s.hubEnv, ctxW)));
    });
}
async function loginOnTop(page) {
    await page.goto(`${HOST}/top`);
    await page.locator('#hub-login').click();
    await page.locator('#hub-menu #fake-gsi').click();
    await expect(page.getByRole('button', { name: '自分のメニュー' })).toBeVisible();
}
// ログイン済みの時の頭: script を持つページはアイコンが見え「ログイン」が無い。script 無しのページは「ログイン」の字が無い
async function expectLoggedInHead(page, p) {
    await page.goto(HOST + p.path);
    if (p.script) {
        await expect(page.locator('.hub-head .av-btn'), p.id).toBeVisible();
    }
    await expect(page.locator('.hub-head #hub-login'), p.id).toHaveCount(0);
    await expect(page.locator('.hub-login:visible'), p.id).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'ログイン', exact: true }), p.id).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'ログイン', exact: true }), p.id).toHaveCount(0);
}

for (const c of CASES) {
    test(`ログイン済みなら全ページで「ログイン」が出ない (${c}・${PAGES.length}ページ)`, async ({ browser }) => {
        test.setTimeout(120000);
        const s = setup();
        const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        await blockExternalForTest(ctx1);
        await wire(ctx1, s);
        const page = await ctx1.newPage();
        await loginOnTop(page);
        for (const p of PAGES) {
            await test.step(p.id, async () => {
                if (c === '同じタブ') { await expectLoggedInHead(page, p); return; }
                if (c === '新しいタブ') { const np = await ctx1.newPage(); await expectLoggedInHead(np, p); await np.close(); return; }
                // 開き直し＝localStorage を引き継いだ新しい context (sessionStorage は引き継がれない)
                const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: await ctx1.storageState() });
                await blockExternalForTest(ctx2);
                await wire(ctx2, s);
                await expectLoggedInHead(await ctx2.newPage(), p);
                await ctx2.close();
            });
        }
        await ctx1.close();
    });
}

test('ログアウトしていれば script を持つページの頭は「ログイン」', async ({ browser }) => {
    const s = setup();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalForTest(ctx);
    await wire(ctx, s);
    const page = await ctx.newPage();
    for (const p of PAGES.filter((x) => x.script)) {
        await page.goto(HOST + p.path);
        await expect(page.locator('.hub-head #hub-login'), p.id).toBeVisible();
        await expect(page.locator('.hub-head .av-btn'), p.id).toHaveCount(0);
    }
    await ctx.close();
});

test('片方のタブでログアウトすると他のタブも「ログイン」に戻り、他のタブでログインするとアイコンになる', async ({ browser }) => {
    const s = setup();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalForTest(ctx);
    await wire(ctx, s);
    const a = await ctx.newPage();
    await loginOnTop(a);
    const b = await ctx.newPage();
    await b.goto(`${HOST}/about`);
    await expect(b.getByRole('button', { name: '自分のメニュー' })).toBeVisible();
    await a.getByRole('button', { name: '自分のメニュー' }).click();
    await a.locator('#hub-menu').getByRole('button', { name: 'ログアウト' }).click();
    await expect(a.locator('#hub-login')).toBeVisible();
    await expect(b.locator('#hub-login')).toBeVisible();
    await expect(b.getByRole('button', { name: '自分のメニュー' })).toHaveCount(0);
    // もう一度 a でログインすると b もアイコンになる
    await a.locator('#hub-login').click();
    await a.locator('#hub-menu #fake-gsi').click();
    await expect(b.getByRole('button', { name: '自分のメニュー' })).toBeVisible();
    await ctx.close();
});

test('sessionStorage に前の鍵だけが在る状態で開くとログイン済みで始まり、鍵は localStorage へ移る', async ({ browser }) => {
    const s = setup();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalForTest(ctx);
    await wire(ctx, s);
    await ctx.addInitScript(([k, v]) => { if (!localStorage.getItem('__seeded')) { localStorage.setItem('__seeded', '1'); sessionStorage.setItem(k, v); } }, [KEY, BOB]);
    const page = await ctx.newPage();
    await page.goto(`${HOST}/top`);
    await expect(page.getByRole('button', { name: '自分のメニュー' })).toBeVisible();
    await expect(page.locator('#hub-login')).toHaveCount(0);
    expect(await page.evaluate((k) => [localStorage.getItem(k), sessionStorage.getItem(k)], KEY)).toEqual([BOB, null]);
    // 新しいタブでも続く
    const np = await ctx.newPage();
    await np.goto(`${HOST}/bookmarks`);
    await expect(np.locator('.hub-head .av-btn')).toBeVisible();
    await ctx.close();
});

test('ログアウトの後は、その鍵がハブで 401 (POST /session/logout で消える)', async ({ browser }) => {
    const s = setup();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockExternalForTest(ctx);
    await wire(ctx, s);
    const page = await ctx.newPage();
    await loginOnTop(page);
    const usage = () => page.evaluate(async ([hubOrigin, k]) => (await fetch(hubOrigin + '/usage', { headers: { Authorization: 'Bearer ' + k } })).status, [HUB, BOB]);
    expect(await usage()).toBe(200);
    await page.getByRole('button', { name: '自分のメニュー' }).click();
    await page.locator('#hub-menu').getByRole('button', { name: 'ログアウト' }).click();
    await expect(page.locator('#hub-login')).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(null);
    await expect.poll(() => s.KV.store.has(`key:${BOB}`)).toBe(false);
    expect(await usage()).toBe(401);
    await ctx.close();
});
