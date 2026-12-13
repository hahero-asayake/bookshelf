// @vitest-environment node
// イシュー#914: 記事の閲覧数。配信 Worker (bookshelf-cdn) の fetch を通して数えるかを見る (経路を通す)。
// D1 は community-schema.sql から作る実 SQLite。KV・R2・caches.default は模擬。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { DAILY_VIEW_CAP, jstDay, countView } from '../../cf-worker/view-count.js';
import { makeSqliteD1, readRepoFile } from './helpers/sqlite-d1.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const PID = 'Abc123XyZ9';
const SITE = 'site-aaa';
const UA = {
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    pc: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
    line: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.20.0'
};
const BOT_UAS = [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    'curl/8.5.0', 'Wget/1.21.4', 'python-requests/2.32.3', 'node-fetch/1.0 (+https://github.com/bitinn/node-fetch)',
    'axios/1.7.9', 'Go-http-client/2.0', 'facebookexternalhit/1.1', 'Twitterbot/1.0', 'Slackbot-LinkExpanding 1.0',
    'WhatsApp/2.23.20.0', 'Mozilla/5.0 (Linux; Android 11) Chrome-Lighthouse'
];

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
    const reads = [];
    return {
        store, reads,
        async get(k, type) { reads.push(k); const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; }
    };
}
function makeBucket(files = {}) {
    const reads = [];
    return {
        reads,
        async get(key) { reads.push(key); const body = files[key]; return body == null ? null : { body, httpEtag: '"e1"' }; },
        async head(key) { return files[key] == null ? null : { key }; }
    };
}
function makeCache() {
    const store = new Map();
    return { store, default: { async match(req) { const r = store.get(req.url); return r ? r.clone() : null; }, async put(req, res) { store.set(req.url, res); } } };
}
function makeCtx() {
    const pending = [];
    return { waitUntil(p) { pending.push(p); }, flush: () => Promise.all(pending) };
}
const ARTICLE_HTML = '<!doctype html><html><body><article><h1>t</h1></article></body></html>';
function setup({ kv, files, db } = {}) {
    const KV = makeKV(kv || { 'uname:alice': { uid: 'u1', siteId: SITE } });
    const BUCKET = makeBucket(files || { [`sites/${SITE}/${PID}/index.html`]: ARTICLE_HTML, [`sites/${SITE}/index.html`]: '<html>p</html>', [`sites/${SITE}/og.png`]: 'png', [`sites/${SITE}/${PID}/og.png`]: 'png' });
    const DB = db === null ? undefined : (db || makeSqliteD1());
    return { KV, BUCKET, DB, env: { KV, BUCKET, ...(DB ? { DB } : {}) } };
}
async function get(env, path, { ua = UA.iphone, method = 'GET', headers = {}, cf } = {}) {
    const ctx = makeCtx();
    const h = { ...headers };
    if (ua) h['User-Agent'] = ua;
    const req = new Request(ORIGIN + path, { method, headers: h });
    if (cf) Object.defineProperty(req, 'cf', { value: cf });
    const res = await worker.fetch(req, env, ctx);
    await ctx.flush();
    return res;
}
const total = (DB, site = SITE, pid = PID) => (DB.rows('SELECT views FROM article_views WHERE site_id = ? AND public_id = ?', site, pid)[0] || { views: 0 }).views;
const daily = (DB) => DB.rows("SELECT site_id, public_id, day, views FROM article_views_daily ORDER BY site_id, day");

let cache;
beforeEach(() => { cache = makeCache(); globalThis.caches = cache; });

describe('閲覧数を数える (配信 Worker の道)', () => {
    it('MISS の道：普通のブラウザで記事を開くと 通算1・その日1・全体1。KV の uname: は1回だけ読む', async () => {
        const s = setup();
        const res = await get(s.env, `/alice/${PID}/`);
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('<h1>t</h1>');
        expect(total(s.DB)).toBe(1);
        const d = daily(s.DB);
        expect(d.find(r => r.site_id === SITE)).toMatchObject({ public_id: PID, views: 1, day: jstDay(Date.now()) });
        expect(d.find(r => r.site_id === '*')).toMatchObject({ public_id: '*', views: 1 });
        expect(s.KV.reads.filter(k => k === 'uname:alice').length).toBe(1);
    });

    it('HIT の道：写しから返っても +1。R2 は読まない・本文は同じ', async () => {
        const s = setup();
        await get(s.env, `/alice/${PID}/`);
        const r2Before = s.BUCKET.reads.length;
        const res = await get(s.env, `/alice/${PID}/`, { ua: UA.pc });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('<h1>t</h1>');
        expect(s.BUCKET.reads.length).toBe(r2Before);
        expect(total(s.DB)).toBe(2);
    });

    it('/index.html の形でも数える。数える UA（iPhone・Android・PC・Firefox・LINE）', async () => {
        const s = setup();
        await get(s.env, `/alice/${PID}/index.html`);
        for (const ua of Object.values(UA)) await get(s.env, `/alice/${PID}/`, { ua });
        expect(total(s.DB)).toBe(1 + Object.keys(UA).length);
    });

    it('日ごとの表は JST の日で入る（UTC 15:00 で日が替わる）', () => {
        expect(jstDay(Date.UTC(2026, 11, 14, 14, 59))).toBe('2026-12-14');
        expect(jstDay(Date.UTC(2026, 11, 14, 15, 0))).toBe('2026-12-15');
    });

    it('日をまたぐと日ごとの行は別にでき、通算は続く', async () => {
        const s = setup();
        const t0 = Date.UTC(2026, 11, 14, 14, 0);
        expect(await countView(s.env, { username: 'alice', publicId: PID, now: t0 })).toBe('counted');
        expect(await countView(s.env, { username: 'alice', publicId: PID, siteId: SITE, now: t0 + 2 * 3600e3 })).toBe('counted');
        expect(total(s.DB)).toBe(2);
        expect(daily(s.DB).filter(r => r.site_id === SITE).map(r => [r.day, r.views])).toEqual([['2026-12-14', 1], ['2026-12-15', 1]]);
    });

    it('数えない（要求）：HEAD・UA 無し・bot の UA・先読み・cf の bot の欄', async () => {
        const s = setup();
        await get(s.env, `/alice/${PID}/`, { method: 'HEAD' });
        await get(s.env, `/alice/${PID}/`, { ua: null });
        for (const ua of BOT_UAS) await get(s.env, `/alice/${PID}/`, { ua });
        await get(s.env, `/alice/${PID}/`, { headers: { 'Sec-Purpose': 'prefetch;prerender' } });
        await get(s.env, `/alice/${PID}/`, { headers: { 'Purpose': 'prefetch' } });
        await get(s.env, `/alice/${PID}/`, { cf: { botManagement: { verifiedBot: true } } });
        await get(s.env, `/alice/${PID}/`, { cf: { verifiedBotCategory: 'Search Engine Crawler' } });
        expect(total(s.DB)).toBe(0);
        expect(daily(s.DB)).toEqual([]);
    });

    it('数えない（道）：プロフィール・絵・記事の絵・/top・publicId の形でない段', async () => {
        const s = setup();
        for (const p of ['/alice/', '/alice/og.png', `/alice/${PID}/og.png`, '/top', '/alice/short/', '/alice/Abc123XyZ9extra/']) await get(s.env, p);
        expect(s.DB.rows('SELECT COUNT(*) AS n FROM article_views')[0].n).toBe(0);
        expect(daily(s.DB)).toEqual([]);
    });

    it('数えない（状態）：記事が無い 404・墓標・改名 301・siteId 無し・停止中 451', async () => {
        const db = makeSqliteD1();
        const miss = setup({ db, files: {} });
        expect((await get(miss.env, `/alice/${PID}/`)).status).toBe(404);
        const tomb = setup({ db, kv: { 'uname:alice': { tombstone: true } } });
        expect((await get(tomb.env, `/alice/${PID}/`)).status).toBe(404);
        const moved = setup({ db, kv: { 'uname:alice': { movedTo: 'bob' } } });
        expect((await get(moved.env, `/alice/${PID}/`)).status).toBe(301);
        const noSite = setup({ db, kv: { 'uname:alice': { uid: 'u1' } } });
        expect((await get(noSite.env, `/alice/${PID}/`)).status).toBe(404);
        const susp = setup({ db, kv: { 'uname:alice': { uid: 'u1', siteId: SITE }, [`report:${SITE}`]: { status: 'suspended' } } });
        expect((await get(susp.env, `/alice/${PID}/`)).status).toBe(451);
        expect(daily(db)).toEqual([]);
    });

    it('HIT の道で uname: が墓標・改名・無しなら数えない', async () => {
        const s = setup();
        await get(s.env, `/alice/${PID}/`);
        expect(total(s.DB)).toBe(1);
        for (const rec of [{ tombstone: true }, { movedTo: 'bob' }, null]) {
            if (rec) s.KV.store.set('uname:alice', JSON.stringify(rec)); else s.KV.store.delete('uname:alice');
            const res = await get(s.env, `/alice/${PID}/`);
            expect(res.status).toBe(200); // 写しが返る (60秒の控え)
        }
        expect(total(s.DB)).toBe(1);
    });

    it('1日の上限：全体の行が上限なら何も書かない・1つ手前なら書く', async () => {
        const s = setup();
        const day = jstDay(Date.now());
        s.DB._db.prepare("INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES ('*','*',?,?)").run(day, DAILY_VIEW_CAP - 1);
        await get(s.env, `/alice/${PID}/`);
        expect(total(s.DB)).toBe(1);
        await get(s.env, `/alice/${PID}/`);
        expect(total(s.DB)).toBe(1);
        expect(daily(s.DB).find(r => r.site_id === '*').views).toBe(DAILY_VIEW_CAP);
    });

    it('落ちても配る：DB 無し・prepare が投げる・batch が投げる・HIT で KV.get が投げる → 応答は同じ', async () => {
        const noDb = setup({ db: null });
        const r0 = await get(noDb.env, `/alice/${PID}/`);
        expect(r0.status).toBe(200);
        expect(await r0.text()).toContain('<h1>t</h1>');

        const throwsPrepare = setup({ db: { prepare() { throw new Error('boom'); }, async batch() { throw new Error('boom'); } } });
        cache = makeCache(); globalThis.caches = cache;
        const r1 = await get(throwsPrepare.env, `/alice/${PID}/`);
        expect(r1.status).toBe(200);
        expect(await r1.text()).toContain('<h1>t</h1>');

        const real = makeSqliteD1();
        const throwsBatch = setup({ db: { prepare: real.prepare, async batch() { throw new Error('boom'); } } });
        cache = makeCache(); globalThis.caches = cache;
        const r2 = await get(throwsBatch.env, `/alice/${PID}/`);
        expect(r2.status).toBe(200);

        const s = setup();
        cache = makeCache(); globalThis.caches = cache;
        await get(s.env, `/alice/${PID}/`);
        s.KV.get = async () => { throw new Error('kv down'); };
        const r3 = await get(s.env, `/alice/${PID}/`);
        expect(r3.status).toBe(200);
        expect(await r3.text()).toContain('<h1>t</h1>');
        expect(total(s.DB)).toBe(1);
    });
});

describe('配信 Worker の書き込みは view-count.js の2表だけ（ADR-076 の例外を1つに縛る）', () => {
    const CF = resolve(dirname(fileURLToPath(import.meta.url)), '../../cf-worker');
    function walk(file, seen = new Set()) {
        if (seen.has(file)) return seen;
        seen.add(file);
        const src = readFileSync(resolve(CF, file), 'utf8');
        for (const m of src.matchAll(/^\s*import\s[^'"]*['"]\.\/([^'"]+)['"]/gm)) walk(m[1], seen);
        return seen;
    }
    const files = [...walk('bookshelf-cdn.js')];
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    it('辿ったファイルは0でない（空振りしない）', () => {
        expect(files.length).toBeGreaterThan(5);
        expect(files).toContain('view-count.js');
    });

    it('D1 の書き込みの語・KV/R2 の put・delete を持つのは view-count.js だけ', () => {
        const hits = [];
        for (const f of files) {
            const src = strip(readFileSync(resolve(CF, f), 'utf8'));
            const sqlWrite = /['"`][^'"`]*\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\s/i.test(src);
            const kvWrite = /\b(KV|BUCKET)\s*\.\s*(put|delete)\s*\(/.test(src);
            if (sqlWrite || kvWrite) hits.push(f);
        }
        expect(hits).toEqual(['view-count.js']);
    });

    it('view-count.js の書き込み先は article_views と article_views_daily だけ', () => {
        const src = strip(readFileSync(resolve(CF, 'view-count.js'), 'utf8'));
        const targets = [...src.matchAll(/\b(?:INSERT\s+INTO|(?<!DO\s)UPDATE|DELETE\s+FROM)\s+([a-z_]+)/gi)].map(m => m[1]);
        expect(targets.length).toBeGreaterThan(0);
        expect([...new Set(targets)].sort()).toEqual(['article_views', 'article_views_daily']);
    });
});

describe('migrations/0006 と community-schema.sql', () => {
    it('0006 の CREATE TABLE の2文が community-schema.sql に同じ字で在る', () => {
        const mig = readRepoFile('cf-worker/migrations/0006_article_views.sql');
        const schema = readRepoFile('cf-worker/community-schema.sql');
        const creates = mig.match(/CREATE TABLE IF NOT EXISTS[\s\S]*?\n\);/g);
        expect(creates.length).toBe(2);
        for (const c of creates) expect(schema).toContain(c);
    });
});
