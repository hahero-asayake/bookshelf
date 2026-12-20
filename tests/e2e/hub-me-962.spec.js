// イシュー#962: ハブの管理画面 /me (記事・数字・設定の3タブ) の各操作を、本物のコードで通す。
// /me・/me.js・/top は bookshelf-cdn の fetch が返した応答、hub の口は asayake-hub の fetch (D1 は実 SQLite・R2/KV は模擬) を
// 偽ホストの route で返す。外へは出さない。Google のログインだけは模擬 (hub-top-954 と同じ作り)。
// 細かい形 (字・札・off の分岐・401) は tests/unit/me-page-962.test.js、口は hub-me-962-api / hub-me-962-settings の単体。
import { test, expect } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

const HOST = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const KEY = 'bookshelf.hub.bookmarksKey';
const AK = 'hk_aaaaaa', UID = 'ualice', SITE = 'sa';
const P1 = 'AAAAAAAAA1';   // 公開中・閲覧が多い・古い
const P2 = 'AAAAAAAAA2';   // 非公開
const P3 = 'AAAAAAAAA3';   // 公開中・新しい・タグ「料理」
const P4 = 'AAAAAAAAA4';   // 非公開
const FAKE_GSI = `window.google={accounts:{id:{_cb:null,initialize:function(o){this._cb=o.callback;},renderButton:function(el){var b=document.createElement('button');b.type='button';b.id='fake-gsi';b.textContent='Google でログイン';var cb=this._cb;b.onclick=function(){cb({credential:'fake'});};el.appendChild(b);},disableAutoSelect:function(){}}}};`;

function makeKV(initial) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}
function makeR2() {
    const store = new Map();
    const bytes = (v) => (typeof v === 'string' ? new TextEncoder().encode(v) : new Uint8Array(v));
    return {
        store,
        async get(k) { const v = store.get(k); if (v == null) return null; const b = bytes(v); return { body: b, size: b.length, httpEtag: '"e"', text: async () => new TextDecoder().decode(b), arrayBuffer: async () => b.slice().buffer }; },
        async head(k) { const v = store.get(k); return v == null ? null : { size: bytes(v).length }; },
        async put(k, v) { const b = v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? new Uint8Array(v.buffer ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v) : v; store.set(k, b); return { size: bytes(b).length }; },
        async delete(k) { (Array.isArray(k) ? k : [k]).forEach((x) => store.delete(x)); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: 1 })), truncated: false }; }
    };
}
const html = (t) => `<!doctype html><html><head><title>${t}</title><meta property="og:title" content="${t}"></head><body></body></html>`;
const jstDay = (offset) => new Date(Date.now() + 9 * 3600e3 - offset * 86400e3).toISOString().slice(0, 10);

// split=false は切り替え off の人。named=false は名前が無い (公開の門で公開待ちになる) 人
function setup({ split = true, named = true } = {}) {
    const DB = makeSqliteD1();
    const db = DB._db;
    const R2 = makeR2();
    const now = Date.now();
    const site = (id, pid, title, tags, at) => {
        db.prepare(`INSERT INTO sites (id, uid, url, title, tags, created_at, updated_at, public_id, published_at, modified_at, status)
            VALUES (?,?,?,?,?,?,?,?,?,?, 'active')`).run(id, UID, `${HOST}/alice/${pid}/`, title, tags, at, at, pid, at, at);
        R2.store.set(`sites/${SITE}/${pid}/index.html`, html(title));
        R2.store.set(`pushed/${SITE}/${pid}/index.html`, html(title));
    };
    site('s1', P1, '春の読書', '小説', now - 30 * 86400e3);
    site('s3', P3, '冬の献立', '料理', now - 86400e3);
    for (const [pid, t] of [[P2, '下書きの話'], [P4, 'まだ途中']]) {
        R2.store.set(`pushed/${SITE}/${pid}/index.html`, html(t));
        db.prepare(`INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?, ?, 'private', 1)`).run(UID, pid);
    }
    R2.store.set(`sites/${SITE}/index.html`, '<html>top</html>');
    const views = (p, n) => db.prepare(`INSERT INTO article_views (site_id, public_id, views, first_at, last_at) VALUES (?, ?, ?, 1, 1)`).run(SITE, p, n);
    views(P1, 120); views(P3, 8);
    const daily = (p, off, n) => db.prepare(`INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES (?, ?, ?, ?)`).run(SITE, p, jstDay(off), n);
    daily(P1, 20, 100);   // 28日の内・7日の外
    daily(P1, 1, 20); daily(P3, 0, 8);
    db.prepare(`INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', ?, 'u9', ?)`).run(`${SITE}/${P3}`, now - 3600e3);
    db.prepare(`INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', ?, 1)`).run(`${SITE}/${P3}`);
    if (named) db.prepare(`INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES (?, 'アリス', 1, 1)`).run(UID);
    const KV = makeKV({
        [`key:${AK}`]: { uid: UID, siteId: SITE, created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: SITE, createdAt: 0, username: 'alice' },
        'usage:ualice': '0'
    });
    const cdnEnv = { KV, DB, BUCKET: R2, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB };
    const hubEnv = { KV, DB, BUCKET: R2, HUB_DOMAIN: 'hub.asayake.org', APP_ORIGIN: HOST, GOOGLE_CLIENT_ID: 'cid', QUOTA_BYTES: '104857600', TOMBSTONE_SALT: 'salt-e2e',
        ...(split ? { PUSH_SPLIT_UIDS: UID } : {}) };
    return { cdnEnv, hubEnv, KV, DB, R2, sent: [], split };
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
        if (!['bookshelf.asayake.org', 'hub.asayake.org', 'localhost'].includes(u.hostname) && !(u.hostname === 'accounts.google.com' && u.pathname === '/gsi/client') && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) outside.push(r.url());
    });
    await page.addInitScript(() => { try { delete window.google; } catch (_) { window.google = undefined; } });
    await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_GSI }));
    await page.route(`${HOST}/**`, async (route) => {
        const req = route.request();
        return route.fulfill(await toFulfill(await cdn.fetch(new Request(req.url(), { method: req.method() }), s.cdnEnv, ctx)));
    });
    await page.route(`${HUB}/**`, async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        s.sent.push(`${req.method()} ${u.pathname}`);
        if (u.pathname === '/session') {
            // ログインし直すと鍵を出し直す (ログアウトは POST /session/logout でハブの鍵も消す・#1005)
            await s.KV.put(`key:${AK}`, JSON.stringify({ uid: UID, siteId: SITE, created: 1 }));
            return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': HOST },
                body: JSON.stringify({ key: AK, username: 'alice', bookshelfBase: `${HOST}/alice/`, pushSplit: s.split }) });
        }
        const body = ['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? undefined : req.postDataBuffer();
        const res = await hub.fetch(new Request(req.url(), { method: req.method(), headers: { ...req.headers() }, body }), s.hubEnv, ctx);
        return route.fulfill(await toFulfill(res));
    });
}
async function loggedIn(page) {
    // 最初の1回だけ鍵を置く (ログアウト・退会で消えた鍵を、次の読み込みで置き直さない)
    await page.addInitScript(([k, v]) => { if (!localStorage.getItem('__seeded')) { localStorage.setItem('__seeded', '1'); localStorage.setItem(k, v); } }, [KEY, AK]);
}
const rowTitles = (page) => page.locator('#me-list .row-title').allTextContents();
const row = (page, title) => page.locator('#me-list .row', { has: page.locator('.row-title', { hasText: title }) });
async function menu(page, title, item) {
    const r = row(page, title);
    await r.locator('summary').click();
    return r.locator('.row-menu-box').getByText(item, { exact: true });
}
const stateOf = (s, pid) => s.DB._db.prepare('SELECT state FROM article_pub WHERE uid = ? AND public_id = ?').get(UID, pid)?.state;

test('ログイン→記事タブ→3タブを URL で開き直す', async ({ page }) => {
    const s = setup();
    const outside = [], errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await wire(page, s, outside);
    await page.goto(`${HOST}/me`);
    await expect(page.locator('#me-login')).toBeVisible();
    await page.locator('#me-login-btn').click();
    await page.locator('#me-gsi #fake-gsi').click();
    await expect(page.locator('#me-posts')).toBeVisible();
    await expect(page.locator('#me-list .row')).toHaveCount(4);
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(AK);
    for (const [name, tab, sec] of [['数字', 'stats', '#me-stats'], ['設定', 'settings', '#me-settings'], ['記事', 'posts', '#me-posts']]) {
        await page.locator('.me-tabs').getByRole('link', { name, exact: true }).click();   // 「記事」は「スキした記事」等にも当たる (#979)
        await expect(page).toHaveURL(`${HOST}/me?tab=${tab}`);
        await expect(page.locator(sec)).toBeVisible();
        await expect(page.locator('.me-tabs').getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    }
    await page.reload();
    await expect(page.locator('#me-posts')).toBeVisible();
    await expect(page.locator('#me-login')).toBeHidden();
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
});

test('行の …：非公開にする・公開する・アプリで編集の形・記事を開く・URL をコピー', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: HOST });
    const s = setup();
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me`);
    await expect(row(page, '冬の献立')).toBeVisible();
    // 公開中の行: 4つ (非公開にする・アプリで編集・記事を開く・URL をコピー)
    await row(page, '冬の献立').locator('summary').click();
    await expect(row(page, '冬の献立').locator('.row-menu-box li')).toHaveText(['非公開にする', 'アプリで編集', '記事を開く', 'URL をコピー']);
    await expect(row(page, '冬の献立').getByRole('link', { name: 'アプリで編集' })).toHaveAttribute('href', new RegExp(`#/publish\\?pid=${P3}$`));
    await expect(row(page, '冬の献立').getByRole('link', { name: '記事を開く' })).toHaveAttribute('href', `${HOST}/alice/${P3}/`);
    await row(page, '冬の献立').getByRole('button', { name: 'URL をコピー' }).click();
    await expect(page.locator('#me-status')).toHaveText('URL をコピーしました。');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${HOST}/alice/${P3}/`);
    // 非公開にする
    await (await menu(page, '冬の献立', '非公開にする')).click();
    await expect(page.locator('#me-status')).toHaveText('1件を非公開にしました。');
    await expect(row(page, '冬の献立').locator('.badge')).toHaveText('非公開');
    expect(stateOf(s, P3)).toBe('private');
    // 非公開の行は「記事を開く」を出さない
    await row(page, '冬の献立').locator('summary').click();
    await expect(row(page, '冬の献立').getByText('記事を開く')).toHaveCount(0);
    // 公開する
    await row(page, '冬の献立').getByRole('button', { name: '公開する' }).click();
    await expect(page.locator('#me-status')).toHaveText('1件を公開しました。');
    await expect(row(page, '冬の献立').locator('.badge')).toHaveText('公開中');
    expect(stateOf(s, P3)).toBe('published');
});

test('選んでまとめて公開 (名前が無い＝公開待ちになる)・まとめて非公開', async ({ page }) => {
    const s = setup({ named: false });
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me`);
    await expect(row(page, '下書きの話')).toBeVisible();
    await page.locator('#me-select').click();
    await expect(page.locator('#me-bulk')).toBeVisible();
    await expect(page.locator('#me-bulk-pub')).toBeDisabled();
    await page.getByRole('checkbox', { name: '選ぶ：下書きの話' }).check();
    await page.getByRole('checkbox', { name: '選ぶ：まだ途中' }).check();
    await expect(page.locator('#me-bulk-count')).toHaveText('2件を選択中');
    await page.locator('#me-bulk-pub').click();
    await expect(page.locator('#me-status')).toHaveText('2件を公開待ちにしました。');
    await expect(row(page, '下書きの話').locator('.badge')).toHaveText('公開待ち');
    await expect(row(page, '下書きの話').locator('.row-note')).toContainText('公開するには名前の設定が要ります。');
    await expect(row(page, '下書きの話').getByRole('link', { name: '設定を開く' })).toHaveAttribute('href', '/me?tab=settings');
    expect([stateOf(s, P2), stateOf(s, P4)]).toEqual(['pending', 'pending']);
    // まとめて非公開 (公開待ちと公開中が混ざる)
    await page.getByRole('checkbox', { name: '選ぶ：下書きの話' }).check();
    await page.getByRole('checkbox', { name: '選ぶ：春の読書' }).check();
    await page.locator('#me-bulk-priv').click();
    await expect(page.locator('#me-status')).toHaveText('2件を非公開にしました。');
    expect([stateOf(s, P2), stateOf(s, P1)]).toEqual(['private', 'private']);
    await expect(page.locator('#me-bulk-count')).toHaveText('0件を選択中');
});

test('検索・状態の絞り込み・並べ替え', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me`);
    await expect(page.locator('#me-list .row')).toHaveCount(4);
    await page.locator('#me-q').fill('料理');
    expect(await rowTitles(page)).toEqual(['冬の献立']);
    await page.locator('#me-q').fill('ない言葉');
    await expect(page.locator('#me-empty')).toHaveText('条件に合う記事はありません。');
    await page.locator('#me-q').fill('');
    await page.locator('#me-filter').getByRole('button', { name: /^非公開/ }).click();
    expect((await rowTitles(page)).sort()).toEqual(['まだ途中', '下書きの話'].sort());
    await page.locator('#me-filter').getByRole('button', { name: /^公開中/ }).click();
    expect(await rowTitles(page)).toEqual(['冬の献立', '春の読書']);
    await page.locator('#me-sort').selectOption('old');
    expect(await rowTitles(page)).toEqual(['春の読書', '冬の献立']);
    await page.locator('#me-sort').selectOption('views');
    expect(await rowTitles(page)).toEqual(['春の読書', '冬の献立']);
    await page.locator('#me-sort').selectOption('likes');
    expect(await rowTitles(page)).toEqual(['冬の献立', '春の読書']);
});

test('数字：期間を替えると合計と表が変わる', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me?tab=stats`);
    const tile = (k) => page.locator('#me-totals .tile', { has: page.locator('.tile-k', { hasText: k }) }).locator('.tile-v');
    await expect(tile('閲覧')).toHaveText('128');   // 28日: 100 + 20 + 8
    await expect(tile('公開中の記事')).toHaveText('2');
    await expect(page.locator('#me-stats-rows tr').first().locator('td').first()).toHaveText('春の読書');
    await page.locator('#me-period').getByRole('button', { name: '過去7日' }).click();
    await expect(tile('閲覧')).toHaveText('28');
    await expect(page.locator('#me-period').getByRole('button', { name: '過去7日' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#me-stats-rows tr').first().locator('td')).toHaveText(['春の読書', '20', '0', '0']);
    await expect(page.locator('#me-graph span')).toHaveCount(7);
    await page.locator('#me-period').getByRole('button', { name: 'すべて' }).click();
    await expect(tile('閲覧')).toHaveText('128');
    await expect(tile('スキ')).toHaveText('1');
});

test('設定：自動で公開・名前・自己紹介の字数・リンクの追加・URL の名前の変更', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me?tab=settings`);
    await expect(page.locator('#me-name')).toHaveValue('アリス');
    await expect(page.locator('#me-tag')).toHaveText('未設定');
    // 自動で公開
    const auto = page.locator('#me-auto');
    const was = await auto.isChecked();
    await auto.click();
    await expect(page.locator('#me-status')).toHaveText(was ? 'push 時の自動の公開を止めました。' : 'push 時に自動で公開にしました。');
    // 名前・自己紹介 (字数)・リンク
    await page.locator('#me-name').fill('アリス2');
    await page.locator('#me-bio').fill('本を読みます');
    await expect(page.locator('#me-bio-count')).toHaveText('6／160');
    await page.locator('#me-link-add').click();
    await page.locator('#me-links input').last().fill('https://example.com/alice');
    await page.locator('#me-uname').fill('alice-new');
    await page.locator('#me-save').click();
    await expect(page.locator('#me-status')).toHaveText('保存しました。');
    const p = s.DB._db.prepare('SELECT display_name, bio, links FROM profiles WHERE uid = ?').get(UID);
    expect([p.display_name, p.bio, JSON.parse(p.links).map((l) => l.url)]).toEqual(['アリス2', '本を読みます', ['https://example.com/alice']]);
    expect((await s.KV.get(`uid:${UID}`, 'json')).username).toBe('alice-new');
    expect(s.sent.filter((x) => x === 'POST /username')).toHaveLength(1);
    await expect(page.locator('#me-open-page')).toHaveAttribute('href', `${HOST}/alice-new/`);
    // 保存の後は変わっていない＝押せない (送らない)。戻すと押せなくなる
    await expect(page.locator('#me-save')).toBeDisabled();
    await page.locator('#me-bio').fill('本を読みますか');
    await expect(page.locator('#me-save')).toBeEnabled();
    await page.locator('#me-bio').fill('本を読みます');
    await expect(page.locator('#me-save')).toBeDisabled();
    const puts = s.sent.filter((x) => x === 'PUT /profile').length;
    expect(puts).toBe(1);
    // 使われている名前は 409 の2文
    await s.KV.put('uname:taken', JSON.stringify({ uid: 'uother', siteId: 'so' }));
    await page.locator('#me-uname').fill('taken');
    await page.locator('#me-save').click();
    await expect(page.locator('#me-error')).toHaveText('この URL の名前は使われています。別の名前を入れてください。');
    // URL の名前だけを変えた保存は PUT /profile を送らない
    expect(s.sent.filter((x) => x === 'PUT /profile')).toHaveLength(puts);
});

test('設定：アイコンを替えると 256×256 の PNG が届き、絵が替わる', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me?tab=settings`);
    // アイコンが無い時は名前の頭の1字 (/top の頭のアイコンと同じ)。名前を消すと URL の名前の頭の1字
    await expect(page.locator('#me-avatar-empty')).toHaveText('ア');
    await page.locator('#me-name').fill('');
    await expect(page.locator('#me-avatar-empty')).toHaveText('A');
    // 300×200 の PNG を作って選ぶ (中央を切って 256×256 にする)
    const png = await page.evaluate(async () => {
        const c = document.createElement('canvas'); c.width = 300; c.height = 200;
        const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 300, 200);
        const b = await new Promise((ok) => c.toBlob(ok, 'image/png'));
        return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    await page.locator('#me-avatar-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png) });
    await expect(page.locator('#me-status')).toHaveText('アイコンを替えました。');
    await expect(page.locator('#me-avatar')).toBeVisible();
    const v = s.DB._db.prepare('SELECT avatar_v FROM profiles WHERE uid = ?').get(UID).avatar_v;
    expect(v).toMatch(/^[0-9a-f]{8}$/);
    const put = s.R2.store.get(`sites/${SITE}/avatar-${v}.png`);
    const b = Buffer.from(put);
    expect(b.subarray(1, 4).toString()).toBe('PNG');
    expect([b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual([256, 256]);
});

test('退会：取り消しで何も起きない・実行で消えて /top へ。ログアウトは鍵を消して /top へ', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me?tab=settings`);
    await page.locator('#me-leave').click();
    await expect(page.locator('#me-leave-box')).toBeVisible();
    await expect(page.locator('#me-leave-cancel')).toBeFocused();
    await page.locator('#me-leave-cancel').click();
    await expect(page.locator('#me-leave-box')).toBeHidden();
    await expect(page.locator('#me-leave')).toBeFocused();
    expect(s.sent.filter((x) => x.startsWith('DELETE'))).toEqual([]);
    expect(await s.KV.get(`uid:${UID}`, 'json')).not.toBe(null);
    // ログアウト
    await page.locator('#me-logout').click();
    await expect(page).toHaveURL(`${HOST}/top`);
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(null);
    // ログアウトはハブの鍵も消す (#1005)
    await expect.poll(() => s.KV.get(`key:${AK}`)).toBe(null);
    expect(s.sent).toContain('POST /session/logout');
    // もう一度ログインして退会を実行 (鍵を出し直した形)
    await s.KV.put(`key:${AK}`, JSON.stringify({ uid: UID, siteId: SITE, created: 1 }));
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, AK]);
    await page.goto(`${HOST}/me?tab=settings`);
    await page.locator('#me-leave').click();
    await page.locator('#me-leave-go').click();
    await expect(page).toHaveURL(`${HOST}/top`);
    expect(s.sent).toContain('DELETE /account');
    expect(await s.KV.get(`key:${AK}`)).toBe(null);
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(null);
});

test('切り替え off の人は2文の知らせだけ・/top の「管理画面」の行も出ない', async ({ page }) => {
    const s = setup({ split: false });
    await wire(page, s, []);
    await loggedIn(page);
    for (const tab of ['posts', 'stats', 'settings']) {
        await page.goto(`${HOST}/me?tab=${tab}`);
        await expect(page.locator('#me-off')).toBeVisible();
        for (const id of ['#me-posts', '#me-stats', '#me-settings']) await expect(page.locator(id)).toBeHidden();
    }
    expect((await page.locator('#me-off').textContent()).match(/。/g)).toHaveLength(2);
    await page.evaluate((k) => localStorage.removeItem(k), KEY);
    await page.goto(`${HOST}/top`);
    await page.locator('#hub-login').click();
    await page.locator('#hub-menu #fake-gsi').click();
    await page.getByRole('button', { name: '自分のメニュー' }).click();
    await expect(page.locator('#hub-menu li > a, #hub-menu li > button')).toHaveText(['管理画面', '自分のページ', 'ログアウト']);   // 管理画面は切り替え off の人にも出す (#979)
});

test('切り替え on の人は /top のメニューの先頭に「管理画面」→ /me', async ({ page }) => {
    const s = setup();
    await wire(page, s, []);
    await page.goto(`${HOST}/top`);
    await page.locator('#hub-login').click();
    await page.locator('#hub-menu #fake-gsi').click();
    await page.getByRole('button', { name: '自分のメニュー' }).click();
    await expect(page.locator('#hub-menu li > a, #hub-menu li > button')).toHaveText(['管理画面', '自分のページ', 'ログアウト']);
    await page.locator('#hub-menu').getByRole('link', { name: '管理画面' }).click();
    await expect(page).toHaveURL(`${HOST}/me`);
    await expect(page.locator('#me-posts')).toBeVisible();
});

test('開いた時に公開待ちの行が在れば、門の1文と「設定を開く」を出す (GET /publish/articles の gate の形)', async ({ page }) => {
    const s = setup({ named: false });
    s.DB._db.prepare(`UPDATE article_pub SET state = 'pending' WHERE public_id = ?`).run(P2);
    await wire(page, s, []);
    await loggedIn(page);
    await page.goto(`${HOST}/me`);
    await expect(row(page, '下書きの話').locator('.badge')).toHaveText('公開待ち');
    await expect(row(page, '下書きの話').locator('.row-note')).toContainText('公開するには名前の設定が要ります。');
    await expect(row(page, '下書きの話').getByRole('link', { name: '設定を開く' })).toHaveAttribute('href', '/me?tab=settings');
});

test('/me の頭に /top と同じアイコンとメニュー。頭でログアウトするとページもログインの前に戻る。ページの中でログインすると頭もアイコンになる', async ({ page }) => {
    const s = setup();
    const outside = [], errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await wire(page, s, outside);
    await loggedIn(page);
    await page.goto(`${HOST}/me`);
    await expect(page.locator('#me-posts')).toBeVisible();
    const av = page.getByRole('button', { name: '自分のメニュー' });
    await expect(av).toHaveText('ア');   // 名前 (アリス) の頭の1字＝設定の丸と同じ hubInitial (②承認 2026-12-17)
    await av.click();
    await expect(page.locator('#hub-menu li > a, #hub-menu li > button')).toHaveText(['管理画面', '自分のページ', 'ログアウト']);
    await page.locator('#hub-menu').getByRole('button', { name: 'ログアウト' }).click();
    await expect(page.locator('#me-login')).toBeVisible();
    await expect(page.locator('#me-posts')).toBeHidden();
    await expect(page.locator('#hub-login')).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(null);
    // ページの中の「ログイン」で入る→頭もアイコンになる
    await page.locator('#me-login-btn').click();
    await page.locator('#me-gsi #fake-gsi').click();
    await expect(page.locator('#me-posts')).toBeVisible();
    await expect(page.getByRole('button', { name: '自分のメニュー' })).toBeVisible();
    await expect(page.locator('#hub-login')).toHaveCount(0);
    // 頭の「ログイン」で入る道も、ページの中身を読む
    await page.getByRole('button', { name: '自分のメニュー' }).click();
    await page.locator('#hub-menu').getByRole('button', { name: 'ログアウト' }).click();
    await expect(page.locator('#me-login')).toBeVisible();
    await page.locator('#hub-login').click();
    await page.locator('#hub-menu #fake-gsi').click();
    await expect(page.locator('#me-posts')).toBeVisible();
    await expect(page.locator('#me-login')).toBeHidden();
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
});
