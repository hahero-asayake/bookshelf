// @vitest-environment node
// イシュー#979: 記事のページのスキ・ブックマークの枠 (/reader-actions・計画の決め2 §2 案B)。配信 Worker (bookshelf-cdn) の fetch を通す。
// 記事のページは script 無しのまま・CSP に frame-src の道1本だけ。枠は1か所の時だけ差し込む。数は枠が読む＝配信は D1 を読まない。
// (#925 の like-count-925.test.js の下ごしらえを引き継いだ。数を記事に差し込む形は #979 で無くした)
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { withReaderActionsFrame, renderReaderActions, renderReaderActionsScript, readerActionsEtag, READER_ACTIONS_SCRIPT_VERSION } from '../../cf-worker/reader-actions.js';
import { isReservedTopLevel, isValidUsername } from '../../cf-worker/reserved-usernames.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';
import { withReadsBand } from '../../cf-worker/article-band.js';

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
const frames = (html) => html.match(/class="pp-reader"/g) || [];

let cache;
beforeEach(() => { cache = makeCache(); globalThis.caches = cache; });

describe('記事のページの枠 (MISS の道)', () => {
    it('</article> の直前に枠を1つ・src は /reader-actions?a=<名前>/<publicId>・ETag に印・D1 を読まない', async () => {
        const s = setup(); addStars(s.DB, 3);
        const spy = spyDB(s.DB);
        const res = await get({ ...s.env, DB: spy.db });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(frames(html)).toHaveLength(1);
        expect(html).toContain(`<iframe class="pp-reader" src="/reader-actions?a=alice/${PID}"`);
        expect(html.indexOf('pp-reader')).toBeLessThan(html.indexOf('</article>'));
        expect(html).not.toContain('pp-like');
        expect(html).not.toContain('pp-bookmark');
        expect(res.headers.get('ETag')).toBe(`"e1.rb2.ra${READER_ACTIONS_SCRIPT_VERSION}.ae1"`); // .rb2＝上の「Asayake Reads」の帯 (#1005・右の「記事を書く」#1009)・.ae1＝記事の下のアプリへの入口の行 (#1009)
        expect(spy.seen.filter(q => /FROM stats|FROM stars/.test(q))).toHaveLength(0);
    });

    it('記事のページの CSP は script-src 無し・frame-src は /reader-actions の道1本だけ。他の配信 (一覧) は今のまま', async () => {
        const s = setup();
        const csp = (await get(s.env)).headers.get('Content-Security-Policy');
        expect(csp).not.toContain('script-src');
        expect(csp).toContain("default-src 'none'");
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp.match(/frame-src [^;]*/g)).toEqual([`frame-src ${ORIGIN}/reader-actions`]);
        globalThis.caches = makeCache();
        const top = await get(s.env, '/alice/');
        expect(top.headers.get('Content-Security-Policy')).not.toContain('frame-src');
        expect(frames(await top.text())).toHaveLength(0);
    });

    it('HIT の道は写しのまま (D1 を読まない)', async () => {
        const s = setup();
        await get(s.env);
        const spy = spyDB(s.DB);
        const res = await get({ ...s.env, DB: spy.db });
        expect(frames(await res.text())).toHaveLength(1);
        expect(spy.seen.filter(q => /FROM stats|FROM stars/.test(q))).toHaveLength(0);   // 閲覧数の書き込み (#914) は別
    });

    it('古い記事 (当てる所の無い HTML) には枠を足さない (上の「Asayake Reads」の帯だけ・#1005)', async () => {
        const s = setup({ html: OLD_ARTICLE });
        const res = await get(s.env);
        expect(await res.text()).toBe(withReadsBand(OLD_ARTICLE));
        expect(res.headers.get('ETag')).toBe('"e1.rb2"');
    });

    it('HEAD と bot の UA で読んでも stars・stats は変わらない', async () => {
        const s = setup(); addStars(s.DB, 1);
        const before = JSON.stringify([s.DB.rows('SELECT * FROM stars'), s.DB.rows('SELECT * FROM stats')]);
        for (const opt of [{ method: 'HEAD' }, { ua: BOT }, { ua: BOT, method: 'HEAD' }]) {
            globalThis.caches = makeCache();
            expect((await get(s.env, undefined, opt)).status).toBe(200);
        }
        expect(JSON.stringify([s.DB.rows('SELECT * FROM stars'), s.DB.rows('SELECT * FROM stats')])).toBe(before);
    });
});

// 端末が組む記事の HTML の頭 (js/publish-article-generator.js の meta の CSP・#979 step5 の本番で枠が塞がれた形)
const META = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; base-uri 'none'; form-action 'none'">`;
const META_ARTICLE = ARTICLE.replace('<html><body>', `<html><head>${META}</head><body>`);
const metaCsp = (html) => (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/) || [])[1];

describe('記事の HTML が meta の CSP を持つ時 (#979 step5)', () => {
    it('配信の道で、meta にも frame-src の道1本だけが足され、script-src は無いまま', async () => {
        const s = setup({ html: META_ARTICLE });
        const res = await get(s.env);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(frames(html)).toHaveLength(1);
        const csp = metaCsp(html);
        expect(csp).toContain(`frame-src ${ORIGIN}/reader-actions`);
        expect(csp.match(/frame-src/g)).toHaveLength(1);
        expect(csp).not.toMatch(/script-src/);
        expect(csp.startsWith("default-src 'none'")).toBe(true);
        expect(res.headers.get('Content-Security-Policy')).toContain(`frame-src ${ORIGIN}/reader-actions`);
    });
    it('meta が2つ・既に frame-src を持つ・origin の形が違う時は差し込まない', () => {
        const two = META_ARTICLE.replace('</head>', `${META}</head>`);
        expect(withReaderActionsFrame(two, 'alice', PID, ORIGIN)).toBe(two);
        const own = META_ARTICLE.replace("form-action 'none'", "form-action 'none'; frame-src 'none'");
        expect(withReaderActionsFrame(own, 'alice', PID, ORIGIN)).toBe(own);
        expect(withReaderActionsFrame(META_ARTICLE, 'alice', PID)).toBe(META_ARTICLE);
        expect(withReaderActionsFrame(META_ARTICLE, 'alice', PID, 'https://x" onload="y')).toBe(META_ARTICLE);
    });
});

describe('withReaderActionsFrame・readerActionsEtag', () => {
    it('当てる所が無い・2か所以上・既に在る・形の違う名前や publicId は素通し', () => {
        expect(withReaderActionsFrame('<html>article</html>', 'alice', PID)).toBe('<html>article</html>');
        const two = ARTICLE + ARTICLE;
        expect(withReaderActionsFrame(two, 'alice', PID)).toBe(two);
        const once = withReaderActionsFrame(ARTICLE, 'alice', PID);
        expect(frames(once)).toHaveLength(1);
        expect(withReaderActionsFrame(once, 'alice', PID)).toBe(once);
        expect(withReaderActionsFrame(ARTICLE, 'alice', 'bad')).toBe(ARTICLE);
        expect(withReaderActionsFrame(ARTICLE, 'Al"ice', PID)).toBe(ARTICLE);
        expect(withReaderActionsFrame(ARTICLE, 'alice', `${PID}" onload="x`)).toBe(ARTICLE);
    });
    it('引用符で終わらない ETag は触らない', () => {
        expect(readerActionsEtag('"x"')).toBe(`"x.ra${READER_ACTIONS_SCRIPT_VERSION}"`);
        expect(readerActionsEtag('W/x')).toBe('W/x');
    });
});

describe('/reader-actions (枠のページ)', () => {
    const env = () => ({ KV: makeKV(), BUCKET: makeBucket({}), GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.asayake.org' });
    it('200・/like と同じ CSP の組みに frame-ancestors \'self\'・noindex・インラインの script 無し・外ファイル1本', async () => {
        const res = await get(env(), `/reader-actions?a=alice/${PID}`);
        expect(res.status).toBe(200);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client");
        expect(csp).toContain("connect-src 'self' https://accounts.google.com https://hub.asayake.org");
        expect(csp).toContain("frame-ancestors 'self'");
        expect(csp).toContain("form-action 'none'");
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        const html = await res.text();
        expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
        expect(html.match(/<script[^>]*>/g)).toEqual([`<script src="/reader-actions.js?v=${READER_ACTIONS_SCRIPT_VERSION}" defer>`]);
        expect(html).not.toMatch(/\son[a-z]+=/i);
        // script が動かない時の字のリンク (枠を出て今の受け口へ)
        expect(html).toContain(`href="/like?add=alice/${PID}" target="_top"`);
        expect(html).toContain('href="/me?tab=bookmarks" target="_top"');   // /bookmarks は無くした＝管理画面の一覧へ
        expect(html).toContain(`href="/like?a=alice/${PID}" target="_top"`);
        expect(html).toContain('data-google-client-id="cid"');
        expect(html).not.toContain('ハブ');
    });
    it('枠の HTML に uid・siteId・数が入らない (誰が開いても同じ)', async () => {
        const html = await (await get(env(), `/reader-actions?a=alice/${PID}`)).text();
        expect(html).not.toContain('u1');
        expect(html).not.toContain(SITE + '/');
        expect(html).toBe(renderReaderActions({ a: `alice/${PID}`, googleClientId: 'cid' }));
    });
    it('?a= の形が違えば 404', async () => {
        for (const q of ['', '?a=', '?a=alice', `?a=alice/${PID}/x`, `?a=Al"ice/${PID}`]) {
            expect((await get(env(), `/reader-actions${q}`)).status).toBe(404);
        }
    });
    it('/reader-actions.js は JS・nosniff・記事を ?a= だけで決める・ページを移らない (location に代入しない)', async () => {
        const res = await get(env(), '/reader-actions.js');
        expect(res.headers.get('Content-Type')).toContain('application/javascript');
        expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
        const js = await res.text();
        expect(js).toBe(renderReaderActionsScript('https://hub.asayake.org'));
        expect(js).toContain("new URLSearchParams(location.search).get('a')");
        expect(js).not.toMatch(/location\.(href|assign|replace)\s*[=(]/);
        expect(js).not.toMatch(/\b(parent|top)\./);
        expect(js).not.toContain('ハブ');
        expect(() => new Function(js)).not.toThrow();
    });
    it('予約語 (reader-actions は名前に取れない・reader-actions.js も配信の予約)', () => {
        expect(isReservedTopLevel('reader-actions')).toBe(true);
        expect(isReservedTopLevel('reader-actions.js')).toBe(true);
        expect(isValidUsername('reader-actions')).toBe(false);
    });
});
