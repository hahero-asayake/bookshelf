// @vitest-environment node
// イシュー#925: 記事のページの「スキ」と数。配信 Worker (bookshelf-cdn) の fetch を通す (経路を通す)。
// 数は MISS の道で stats を1回読んで差し込む。HIT は写しのまま (D1 を読まない)。D1 が落ちても配る。
// D1 は community-schema.sql から作る実 SQLite。KV・R2・caches.default は模擬。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { withLikeLink, likeEtag, readLikeCount } from '../../cf-worker/like-page.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const PID = 'AAAAAAAAA1';
const SITE = 's1';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const BOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const ARTICLE = '<html><body><article class="article"><h1>題</h1><p>本文</p>\n</article>\n<footer class="pub-footer"><p class="pub-rights">©</p></footer></body></html>';
const OLD_ARTICLE = '<html><body><article><h1>古い記事</h1></article></body></html>';

function makeKV(initial = { 'uname:alice': { uid: 'u1', siteId: SITE } }) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
    return { async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; } };
}
function makeBucket(files) {
    return {
        async get(key) { const b = files[key]; return b == null ? null : { body: b, httpEtag: '"e1"', async text() { return b; } }; },
        async head(key) { return files[key] == null ? null : { key }; }
    };
}
function makeCache() {
    const store = new Map();
    return { store, default: { async match(req) { const r = store.get(req.url); return r ? r.clone() : null; }, async put(req, res) { store.set(req.url, res); } } };
}
// D1 を読んだ回数を数える包み
function spyDB(DB) {
    const seen = [];
    return { seen, db: { ...DB, prepare(sql) { seen.push(sql); return DB.prepare(sql); } } };
}
function setup({ html = ARTICLE, db } = {}) {
    const DB = db === undefined ? makeSqliteD1() : db;
    const BUCKET = makeBucket({ [`sites/${SITE}/${PID}/index.html`]: html, [`sites/${SITE}/index.html`]: ARTICLE });
    return { DB, env: { KV: makeKV(), BUCKET, ...(DB ? { DB } : {}) } };
}
async function get(env, path = `/alice/${PID}/`, { ua = IPHONE, method = 'GET' } = {}) {
    const pending = [];
    const res = await worker.fetch(new Request(ORIGIN + path, { method, headers: { 'User-Agent': ua } }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
}
const addStars = (DB, n) => {
    for (let i = 0; i < n; i++) DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', ?, ?, 1)").run(`${SITE}/${PID}`, `u${i}`);
    DB._db.prepare("INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', ?, ?)").run(`${SITE}/${PID}`, n);
};
const likeLinks = (html) => html.match(/class="pp-like"/g) || [];

let cache;
beforeEach(() => { cache = makeCache(); globalThis.caches = cache; });

describe('記事のページの「スキ」(MISS の道)', () => {
    it('数 3 なら「スキ」と「3」。リンクは /like?add=<名前>/<publicId>。ブックマークと同じ段落の先頭に1つだけ', async () => {
        const s = setup(); addStars(s.DB, 3);
        const res = await get(s.env);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(likeLinks(html)).toHaveLength(1);
        expect(html).toContain(`<a class="pp-like" href="/like?add=alice/${PID}" rel="nofollow"`);
        expect(html).toContain('スキ<span class="pp-like-n" style="margin-left:8px">3</span></a>');
        expect(html.match(/class="pp-bookmark"/g)).toHaveLength(1);
        expect(html.indexOf('pp-like')).toBeGreaterThan(html.indexOf('pp-bookmark'));
        expect(html.indexOf('pp-like')).toBeLessThan(html.indexOf('ブックマークする'));
        expect(res.headers.get('Content-Security-Policy')).not.toContain('script-src');
        expect(res.headers.get('ETag')).toMatch(/\.bm1\.lk1-3"$/);
    });

    it('0 (行が無い) は数字なし (字は「スキ」だけ)', async () => {
        const s = setup();
        const html = await (await get(s.env)).text();
        expect(likeLinks(html)).toHaveLength(1);
        expect(html).toContain('>スキ</a>');
        expect(html).not.toContain('pp-like-n');
    });

    it('ETag が数で変わる (0・1・2 で別。304 で古い数が残らない)', async () => {
        const tags = [];
        for (const n of [0, 1, 2]) {
            globalThis.caches = makeCache();
            const s = setup(); if (n) addStars(s.DB, n);
            tags.push((await get(s.env)).headers.get('ETag'));
        }
        expect(new Set(tags).size).toBe(3);
    });

    it('HIT の道は D1 を読まない (写しのまま・数も写しの時のまま)', async () => {
        const s = setup(); addStars(s.DB, 2);
        const spy = spyDB(s.DB);
        const env = { ...s.env, DB: spy.db };
        const first = await (await get(env)).text();
        const readsAfterMiss = spy.seen.filter(q => /FROM stats/.test(q)).length;
        expect(readsAfterMiss).toBe(1);
        s.DB._db.prepare("UPDATE stats SET star_count = 9 WHERE target_type = 'article'").run();
        const second = await (await get(env)).text();
        expect(second).toBe(first);
        expect(spy.seen.filter(q => /FROM stats/.test(q)).length).toBe(readsAfterMiss);
    });

    it('D1 が無い・prepare が投げる・遅い (800ms 越え) は数なしで 200', async () => {
        const noDb = setup({ db: null });
        const r1 = await get(noDb.env);
        expect(r1.status).toBe(200);
        expect(await r1.text()).toContain('>スキ</a>');

        globalThis.caches = makeCache();
        const throws = setup(); throws.env.DB = { prepare() { throw new Error('d1 down'); } };
        const r2 = await get(throws.env);
        expect(r2.status).toBe(200);
        expect(await r2.text()).toContain('>スキ</a>');
        expect(r2.headers.get('ETag')).toMatch(/\.lk1"$/);

        const slow = { prepare() { return { bind() { return { first: () => new Promise(r => setTimeout(() => r({ star_count: 5 }), 200)) }; } }; } };
        expect(await readLikeCount({ DB: slow }, SITE, PID, 50)).toBeNull();
        expect(await readLikeCount({ DB: slow }, SITE, PID, 1000)).toBe(5);
    });

    it('古い記事 (置き場の無い HTML) は前と同じバイトで配り、D1 を読まない', async () => {
        const s = setup({ html: OLD_ARTICLE });
        const spy = spyDB(s.DB);
        const res = await get({ ...s.env, DB: spy.db });
        expect(await res.text()).toBe(OLD_ARTICLE);
        expect(res.headers.get('ETag')).toBe('"e1"');
        expect(spy.seen.filter(q => /FROM stats/.test(q))).toHaveLength(0);
    });

    it('プロフィールのページには足さない', async () => {
        const s = setup();
        const html = await (await get(s.env, '/alice/')).text();
        expect(likeLinks(html)).toHaveLength(0);
    });

    it('HEAD と bot の UA で読んでも stars・stats は変わらない', async () => {
        const s = setup(); addStars(s.DB, 1);
        const before = JSON.stringify([s.DB.rows('SELECT * FROM stars'), s.DB.rows('SELECT * FROM stats')]);
        for (const opt of [{ method: 'HEAD' }, { ua: BOT }, { ua: BOT, method: 'HEAD' }]) {
            globalThis.caches = makeCache();
            const r = await get(s.env, undefined, opt);
            expect(r.status).toBe(200);
        }
        expect(JSON.stringify([s.DB.rows('SELECT * FROM stars'), s.DB.rows('SELECT * FROM stats')])).toBe(before);
    });
});

describe('withLikeLink・likeEtag', () => {
    const withBm = '<p class="pp-bookmark" style="margin:28px 0 0"><a href="/bookmarks?add=alice/AAAAAAAAA1">ブックマークする</a></p>';
    it('当てる所が無い・2か所・既に在る・形の違う名前や publicId は素通し', () => {
        expect(withLikeLink(OLD_ARTICLE, 'alice', PID, 1)).toBe(OLD_ARTICLE);
        expect(withLikeLink(withBm + withBm, 'alice', PID, 1)).toBe(withBm + withBm);
        const once = withLikeLink(withBm, 'alice', PID, 1);
        expect(withLikeLink(once, 'alice', PID, 2)).toBe(once);
        expect(withLikeLink(withBm, 'Al"ice', PID, 1)).toBe(withBm);
        expect(withLikeLink(withBm, 'alice', 'bad', 1)).toBe(withBm);
    });
    it('数は 0 以上の整数だけ出す', () => {
        for (const n of [null, undefined, -1, 1.5, NaN, '3', 0]) expect(withLikeLink(withBm, 'alice', PID, n)).not.toContain('pp-like-n');
        expect(withLikeLink(withBm, 'alice', PID, 12)).toContain('>12</span>');
    });
    it('likeEtag：数なしは .lk1・数ありは .lk1-<数>。引用符で終わらない値は触らない', () => {
        expect(likeEtag('"e1.bm1"', null)).toBe('"e1.bm1.lk1"');
        expect(likeEtag('"e1.bm1"', 0)).toBe('"e1.bm1.lk1-0"');
        expect(likeEtag('"e1.bm1"', 7)).toBe('"e1.bm1.lk1-7"');
        expect(likeEtag('W/x', 7)).toBe('W/x');
    });
});
