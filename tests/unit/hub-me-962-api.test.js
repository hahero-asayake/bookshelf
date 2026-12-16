// @vitest-environment node
// 管理画面 (/me) の口 (イシュー#962 step1): GET /publish/articles に足した欄・GET /me/stats・POST /session の pushSplit を
// 本物の fetch ハンドラで叩く (関数の直呼びにしない)。R2/KV は模擬・D1 は sqlite (#958 の土台と同じ形)。
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

const KEY = 'hk_abc123', UID = 'u1', SITE = 'site1';
const KEY2 = 'hk_def456', UID2 = 'u2', SITE2 = 'site2';
const A1 = 'AbCdEfGhI1';   // 公開中・D1 に行が在る
const A2 = 'AbCdEfGhI2';   // 非公開・pushed/ だけ・D1 に行が無い (題は R2 の HTML から)
const A3 = 'AbCdEfGhI3';   // 公開中・D1 に行が無い (unlisted の人の形)・題の無い HTML
const B1 = 'ZyXwVuTsR1';   // 他人の記事
// JST 2026-12-17 00:30 (UTC では 12/16)＝日の境目の直後
const NOW = Date.parse('2026-12-16T15:30:00Z');
const jstMs = (day, hms = '00:00:00') => Date.parse(`${day}T${hms}+09:00`);

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, t) { const v = store.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}
function makeR2() {
    const store = new Map();
    return {
        store,
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: v.length, httpEtag: '"e"', text: async () => v, arrayBuffer: async () => new TextEncoder().encode(v).buffer }; },
        async head(k) { const v = store.get(k); return v == null ? null : { size: v.length }; },
        async put(k, v) { store.set(k, v); return { size: v.length }; },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: 1 })), truncated: false }; }
    };
}
const page = (title) => `<!doctype html><html><head><title>${title} — アリス</title><meta property="og:title" content="${title}"></head><body></body></html>`;

function setup({ split = true } = {}) {
    const R2 = makeR2();
    R2.store.set(`sites/${SITE}/index.html`, '<html>top</html>');
    R2.store.set(`sites/${SITE}/${A1}/index.html`, page('記事いち'));
    R2.store.set(`pushed/${SITE}/${A1}/index.html`, page('記事いち'));
    R2.store.set(`pushed/${SITE}/${A2}/index.html`, page('非公開 &amp; 下書き'));
    R2.store.set(`sites/${SITE}/${A3}/index.html`, '<html><head></head><body></body></html>');
    R2.store.set(`sites/${SITE2}/${B1}/index.html`, page('ボブの記事'));
    const KV = makeKV({
        [`key:${KEY}`]: { uid: UID, siteId: SITE, created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: SITE, createdAt: 0, username: 'alice' },
        [`key:${KEY2}`]: { uid: UID2, siteId: SITE2, created: 1 },
        [`uid:${UID2}`]: { uid: UID2, siteId: SITE2, createdAt: 0, username: 'bob' },
    });
    const env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test', ...(split ? { PUSH_SPLIT_UIDS: `other,${UID}` } : {}) };
    env.DB = makeSqliteD1();
    const db = env.DB._db;
    const site = (id, uid, pid, title, tags) => db.prepare(`INSERT INTO sites (id, uid, url, title, tags, created_at, updated_at, public_id, published_at, modified_at)
        VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`).run(id, uid, `https://bookshelf.asayake.org/old-name/${pid}/`, title, tags, pid, 1000, 2000);
    site('s-a1', UID, A1, '記事いち', '小説,SF');
    site('s-b1', UID2, B1, 'ボブの記事', '');
    db.prepare(`INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?, ?, 'private', 1)`).run(UID, A2);
    // 閲覧 (通算)
    const views = (s, p, n) => db.prepare(`INSERT INTO article_views (site_id, public_id, views, first_at, last_at) VALUES (?, ?, ?, 1, 1)`).run(s, p, n);
    views(SITE, A1, 100); views(SITE, A2, 50); views(SITE, A3, 7); views(SITE2, B1, 999);
    // 日ごと (JST の日)。12/10 は 7日の外・12/11 は 7日の内 (今日 12/17 を含む7日＝12/11〜)
    const daily = (s, p, d, n) => db.prepare(`INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES (?, ?, ?, ?)`).run(s, p, d, n);
    daily(SITE, A1, '2026-12-10', 30); daily(SITE, A1, '2026-12-11', 4); daily(SITE, A1, '2026-12-17', 2);
    daily(SITE, A2, '2026-12-17', 9);          // 非公開＝合計に入らない
    daily(SITE, A3, '2026-11-20', 1);          // 28日の外・all の最初の日
    daily(SITE2, B1, '2026-12-17', 500);       // 他人
    daily('*', '*', '2026-12-17', 10000);      // 予約の行
    // スキ ('<siteId>/<publicId>')
    const star = (t, uid, at) => db.prepare(`INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', ?, ?, ?)`).run(t, uid, at);
    star(`${SITE}/${A1}`, UID2, jstMs('2026-12-11'));                       // 7日の内 (境目ちょうど)
    star(`${SITE}/${A1}`, 'u3', jstMs('2026-12-11') - 1);                   // 7日の外 (1ms 前)
    star(`${SITE}/${A2}`, 'u3', jstMs('2026-12-12'));                       // 非公開
    star(`${SITE2}/${B1}`, UID, jstMs('2026-12-12'));                       // 他人の記事
    // ブックマーク (自分で付けた分は数えない)
    const bm = (uid, s, p, owner, at) => db.prepare(`INSERT INTO bookmarks (uid, site_id, public_id, owner_uid, url, created_at) VALUES (?, ?, ?, ?, 'u', ?)`).run(uid, s, p, owner, at);
    bm(UID2, SITE, A1, UID, jstMs('2026-12-17', '00:10:00'));
    bm('u3', SITE, A1, UID, jstMs('2026-12-01'));
    bm(UID, SITE, A1, UID, jstMs('2026-12-17', '00:20:00'));                // 自分
    bm(UID, SITE2, B1, UID2, jstMs('2026-12-17', '00:20:00'));              // 他人の記事
    return { env, R2, KV };
}
const call = (env, path, init = {}, key = KEY) => hub.fetch(new Request('https://hub.test' + path, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) } }), env, {});

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
});
afterEach(() => { vi.useRealTimers(); });

describe('GET /publish/articles に足した欄 (イシュー#962)', () => {
    it('切り替えが off の人は 404', async () => {
        const s = setup({ split: false });
        expect((await call(s.env, '/publish/articles')).status).toBe(404);
        expect((await call(s.env, '/publish/articles', {}, KEY2)).status).toBe(404);   // on は u1 だけ
    });

    it('今の欄 (autoPublish・gate・publicId/state/moderated) は変えずに、題・タグ・URL・日付・数を足す', async () => {
        const s = setup();
        const res = await call(s.env, '/publish/articles');
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(Object.keys(body).sort()).toEqual(['articles', 'autoPublish', 'gate']);
        expect(body.autoPublish).toBe(true);
        expect(body.articles.map(a => a.publicId)).toEqual([A1, A2, A3]);   // 他人の記事 B1 は混ざらない
        const [a1, a2, a3] = body.articles;
        expect(a1).toEqual({
            publicId: A1, state: 'published', moderated: false,
            title: '記事いち', tags: ['小説', 'SF'], url: `https://bookshelf.asayake.org/alice/${A1}/`,   // URL は今の名前で組む
            publishedAt: 1000, modifiedAt: 2000,
            views: 100, likes: 2, bookmarks: 2,    // スキは全部・ブックマークは自分の分を数えない
        });
        // D1 に行が無い記事は R2 の HTML の題 (og:title・実体参照を戻す)
        expect(a2).toMatchObject({ publicId: A2, state: 'private', title: '非公開 & 下書き', tags: [], publishedAt: null, modifiedAt: null, views: 50, likes: 1, bookmarks: 0 });
        // 題が読めなければ publicId
        expect(a3).toMatchObject({ publicId: A3, state: 'published', title: A3, views: 7, likes: 0, bookmarks: 0 });
    });
});

describe('GET /me/stats (イシュー#962)', () => {
    it('切り替えが off の人は 404・period が違えば 400', async () => {
        expect((await call(setup({ split: false }).env, '/me/stats')).status).toBe(404);
        expect((await call(setup().env, '/me/stats?period=30')).status).toBe(400);
    });

    it('7日: JST の日の境目で切り、合計は公開中の記事だけ (非公開・他人を数えない)', async () => {
        const s = setup();
        const res = await call(s.env, '/me/stats?period=7');
        expect(res.status).toBe(200);
        const b = await res.json();
        expect(b.period).toBe('7');
        expect(b.from).toBe('2026-12-11');
        expect(b.to).toBe('2026-12-17');   // UTC では 12/16 だが JST の今日
        expect(b.daily).toHaveLength(7);
        expect(b.daily[0]).toEqual({ day: '2026-12-11', views: 4 });
        expect(b.daily[6]).toEqual({ day: '2026-12-17', views: 2 });   // A2 (非公開) の 9・他人の 500・予約の行を足さない
        expect(b.daily.find(d => d.day === '2026-12-10')).toBeUndefined();
        // スキは境目ちょうど (12/11 00:00 JST) を数え、1ms 前を数えない。ブックマークは自分の分・期間の外を数えない
        expect(b.articles).toEqual([
            { publicId: A1, title: '記事いち', url: `https://bookshelf.asayake.org/alice/${A1}/`, views: 6, likes: 1, bookmarks: 1 },
            { publicId: A3, title: A3, url: `https://bookshelf.asayake.org/alice/${A3}/`, views: 0, likes: 0, bookmarks: 0 },
        ]);
        expect(b.totals).toEqual({ views: 6, likes: 1, bookmarks: 1, articles: 2 });
    });

    it('28日と all: all は記録の在る最初の日から・閲覧は通算', async () => {
        const s = setup();
        const b28 = await (await call(s.env, '/me/stats?period=28')).json();
        expect(b28.from).toBe('2026-11-20');
        expect(b28.daily).toHaveLength(28);
        expect(b28.totals).toEqual({ views: 37, likes: 2, bookmarks: 2, articles: 2 });
        const all = await (await call(s.env, '/me/stats?period=all')).json();
        expect(all.from).toBe('2026-11-20');   // 記録の在る最初の日 (他人・予約の行は見ない)
        expect(all.daily[0]).toEqual({ day: '2026-11-20', views: 1 });
        expect(all.daily.at(-1).day).toBe('2026-12-17');
        expect(all.totals).toEqual({ views: 107, likes: 2, bookmarks: 2, articles: 2 });   // 通算 100+7 (非公開の 50 は入らない)
    });

    it('all の日ごとは最大365日', async () => {
        const s = setup();
        s.env.DB._db.prepare(`INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES (?, ?, '2024-01-01', 3)`).run(SITE, A1);
        const all = await (await call(s.env, '/me/stats?period=all')).json();
        expect(all.daily).toHaveLength(365);
        expect(all.from).toBe('2025-12-18');
    });

    it('今の GET /community/me/article-stats (アプリが使う) の形は変わらない', async () => {
        const s = setup();
        const b = await (await call(s.env, '/community/me/article-stats')).json();
        const a1 = b.articles.find(a => a.publicId === A1);
        expect(Object.keys(a1).sort()).toEqual(['bookmarks', 'firstAt', 'last7', 'lastAt', 'publicId', 'today', 'views']);
        expect(a1).toMatchObject({ views: 100, today: 2, last7: 6, bookmarks: 2 });
    });
});

// POST /session は実際に RS256 で署名した ID トークンを渡す (Google JWKS の fetch だけ差し替え・hub-account-delete と同じ形)
describe('POST /session の pushSplit (イシュー#962)', () => {
    const CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
    const KID = 'test-kid';
    const b64u = (buf) => Buffer.from(buf).toString('base64url');
    let privateKey, publicJwk, realFetch;
    beforeAll(async () => {
        const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
        privateKey = kp.privateKey;
        publicJwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
    });
    beforeEach(() => {
        realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (input) => {
            if (String(input) === GOOGLE_CERTS) return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
            throw new Error(`unexpected fetch: ${input}`);
        });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });
    async function mint(sub) {
        const h = b64u(JSON.stringify({ alg: 'RS256', kid: KID }));
        const p = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, sub, email: `${sub}@example.invalid` }));
        const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${h}.${p}`));
        return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
    }
    const login = async (env, sub) => (await hub.fetch(new Request('https://hub.test/session', { method: 'POST', body: JSON.stringify({ idToken: await mint(sub) }) }), env, {})).json();

    it('切り替えの uid に在る人だけ true・PUSH_SPLIT=all は全員 true・既定は false。今の欄は残る', async () => {
        const env = { KV: makeKV(), BUCKET: makeR2(), GOOGLE_CLIENT_ID: CLIENT_ID, HUB_DOMAIN: 'hub.test', PUSH_SPLIT_UIDS: 'g-on' };
        const on = await login(env, 'g-on');
        expect(on.pushSplit).toBe(true);
        expect(on).toMatchObject({ uid: 'g-on', plan: 'free', username: null, bookshelfBase: null });
        expect(typeof on.key).toBe('string');
        expect((await login(env, 'g-off')).pushSplit).toBe(false);
        const plain = { KV: makeKV(), BUCKET: makeR2(), GOOGLE_CLIENT_ID: CLIENT_ID, HUB_DOMAIN: 'hub.test' };
        expect((await login(plain, 'g-on')).pushSplit).toBe(false);
        expect((await login({ ...plain, PUSH_SPLIT: 'all' }, 'g-x')).pushSplit).toBe(true);
    });
});
