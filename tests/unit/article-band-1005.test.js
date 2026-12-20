// @vitest-environment node
// イシュー#1005: 記事のページの上の「Asayake Reads」の帯。配信 Worker (bookshelf-cdn) の fetch を通す (経路を通す)。
// 帯は「読む場が記事として配る応答」なら出す＝記事の下の置き場 (今のブックマーク・スキのリンク／#979 の枠) の有無に依らない。
// (a) 今の形 (リンクの段落を当てる記事)・(b) #979 の形を模した記事 (枠の iframe だけが在る)・(c) 古い記事 (どちらも無い)
// のどれでも body の直後に1回だけ出し、(d) 2回は入れない。ETag は R2 の版の直後に .rb1 (置き場の印はその後ろに続く)。
// KV・R2・caches.default は模擬。D1 は「読んだら数える」だけの模擬 (古い記事で D1 を読まない事も見る)。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { READS_BAND_HEAD, READS_BAND_HTML } from '../../cf-worker/article-band.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const PID = 'AAAAAAAAA1';
const SITE = 's1';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const FOOT = '<footer class="pub-footer"><p class="pub-rights">©</p></footer>';
// (a) 今の main の形＝記事の終わりと足が並ぶ (ブックマーク・スキのリンクの段落を当てる所が在る)
const ARTICLE = `<html><body class="t-light"><article class="article"><h1>題</h1><p>本文</p>\n</article>\n${FOOT}</body></html>`;
// (b) #979 の形を模した記事＝リンクの段落が無く、枠の iframe だけが在る (足は記事と並ばない＝リンクを当てる所が無い)
const FRAMED = `<html><body><article class="article"><h1>題</h1><p>本文</p>\n<iframe class="pp-reader" src="/reader-actions?a=alice/${PID}" title="スキとブックマーク"></iframe>\n</article>\n<div class="x"></div>${FOOT}</body></html>`;
// (c) 古い記事＝置き場の無い HTML
const OLD_ARTICLE = '<html><body><article><h1>古い記事</h1></article></body></html>';

function makeKV() {
    const store = new Map([['uname:alice', JSON.stringify({ uid: 'u1', siteId: SITE })]]);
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
    return { default: { async match(req) { const r = store.get(req.url); return r ? r.clone() : null; }, async put(req, res) { store.set(req.url, res); } } };
}
function makeDB() {
    const seen = [];
    return { seen, prepare(sql) { seen.push(sql); return { bind() { return { first: async () => null, all: async () => ({ results: [] }), run: async () => ({}) }; } }; }, async batch() { return []; } };
}
function setup(html) {
    const DB = makeDB();
    const BUCKET = makeBucket({ [`sites/${SITE}/${PID}/index.html`]: html, [`sites/${SITE}/index.html`]: ARTICLE });
    return { DB, env: { KV: makeKV(), BUCKET, DB } };
}
async function get(env, path = `/alice/${PID}/`) {
    const pending = [];
    const res = await worker.fetch(new Request(ORIGIN + path, { headers: { 'User-Agent': UA } }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
}
const bands = (html) => html.split(READS_BAND_HEAD).length - 1;
// 帯は <body ...> の直後に在る
const bandRightAfterBody = (html) => {
    const m = html.match(/<body\b[^>]*>/i);
    return !!m && html.slice(html.indexOf(m[0]) + m[0].length).startsWith(READS_BAND_HTML);
};

beforeEach(() => { globalThis.caches = makeCache(); });

describe('記事のページの上の「Asayake Reads」の帯 (イシュー#1005・cdn の fetch を通す)', () => {
    it('(a) 今の形 (リンクの段落を当てる記事): 帯は body の直後に1回・ETag は R2 の版の直後に .rb1', async () => {
        const s = setup(ARTICLE);
        const res = await get(s.env);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(bands(html)).toBe(1);
        expect(bandRightAfterBody(html)).toBe(true);
        expect(html).toContain('<a class="pp-band-brand" href="/top"');
        expect(res.headers.get('ETag')).toMatch(/^"e1\.rb1[."]/);
        expect(res.headers.get('Content-Security-Policy') || '').not.toContain('script-src');
    });

    it('(b) #979 の形を模した記事 (リンクの段落が無く枠の iframe だけ): 帯が出る・枠はそのまま', async () => {
        const s = setup(FRAMED);
        const res = await get(s.env);
        const html = await res.text();
        expect(html).not.toContain('class="pp-bookmark"');
        expect(html.match(/class="pp-reader"/g)).toHaveLength(1);
        expect(bands(html)).toBe(1);
        expect(bandRightAfterBody(html)).toBe(true);
        expect(res.headers.get('ETag')).toBe('"e1.rb1"');
    });

    it('(c) 古い記事 (置き場の無い HTML): 帯だけを足し、リンクは足さず D1 を読まない・ETag は "e1.rb1"', async () => {
        const s = setup(OLD_ARTICLE);
        const res = await get(s.env);
        const html = await res.text();
        expect(html).toBe(OLD_ARTICLE.replace('<body>', `<body>${READS_BAND_HTML}`));
        expect(html).not.toMatch(/pp-bookmark|pp-like/);
        expect(res.headers.get('ETag')).toBe('"e1.rb1"');
        expect(s.DB.seen.filter(q => /FROM stats/.test(q))).toHaveLength(0);
    });

    it('(d) 帯は2回入らない: 既に帯の在る記事は素通し (ETag に .rb1 を足さない)・写し (HIT) も1回のまま', async () => {
        const already = OLD_ARTICLE.replace('<body>', `<body>${READS_BAND_HTML}`);
        const s = setup(already);
        const res = await get(s.env);
        expect(bands(await res.text())).toBe(1);
        expect(res.headers.get('ETag')).toBe('"e1"');

        globalThis.caches = makeCache();
        const t = setup(ARTICLE);
        const first = await (await get(t.env)).text();
        const second = await (await get(t.env)).text();
        expect(second).toBe(first);
        expect(bands(second)).toBe(1);
    });

    it('body の開きが2つの HTML には入れない (素通し)・記事でない応答 (人のページ) にも入れない', async () => {
        const two = '<html><body><article><h1>x</h1></article></body><body></body></html>';
        const s = setup(two);
        const res = await get(s.env);
        expect(bands(await res.text())).toBe(0);
        expect(res.headers.get('ETag')).toBe('"e1"');

        globalThis.caches = makeCache();
        const u = setup(ARTICLE);
        expect(bands(await (await get(u.env, '/alice/')).text())).toBe(0);
    });
});
