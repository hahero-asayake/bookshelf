// @vitest-environment node
// 記事の書き方 /about/writing の中身 (イシュー#924)。経路を通す形: bookshelf-cdn の default export の fetch に Request を投げる。
// 画面の字の検査: 本文が「」で引くアプリの字が index.html か js/ に在ること・タグの上限が TAG_LIMITS と同じこと。
// アプリの字や上限が変わるとここが赤になる＝ページ (cf-worker/about-page.js の WRITING_PAGE) を直す合図。
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { WRITING_APP_WORDS } from '../../cf-worker/about-page.js';
import { OG_IMAGE_URL } from '../../cf-worker/top-page.js';
await import('../../js/publish-ogp-image.js');
const PublishOgpImage = globalThis.PublishOgpImage;

const ROOT = path.resolve(__dirname, '../..');
const ctx = { waitUntil() {} };
const get = async (p, init, env = {}) => {
    const res = await worker.fetch(new Request('https://bookshelf.asayake.org' + p, init), env, ctx);
    return { res, html: await res.text() };
};
const attr = (html, re) => (html.match(re) || [])[1];
// 本文の字 (タグと属性を除いた字・script と style は除く)
const bodyText = (html) => html
    .replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
const appSources = () => {
    const out = [fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')];
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) walk(f); else if (e.name.endsWith('.js')) out.push(fs.readFileSync(f, 'utf8'));
        }
    };
    walk(path.join(ROOT, 'js'));
    return out.join('\n');
};

describe('/about/writing (記事の書き方・#924)', () => {
    it('200・text/html・index してよい (noindex を外す)・/about/writing/ も同じ', async () => {
        const { res, html } = await get('/about/writing');
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
        expect(res.headers.get('X-Robots-Tag')).toBeNull();
        expect(html).not.toContain('name="robots"');
        expect((await get('/about/writing/')).html).toBe(html);
    });

    it('見出しは題1つと節4つ (記事に入れられる物／書き始める場所／題・書き出し・タグ／公開と、公開の取り消し)', async () => {
        const { html } = await get('/about/writing');
        expect([...html.matchAll(/<h1>([^<]+)<\/h1>/g)].map(m => m[1])).toEqual(['記事の書き方']);
        expect([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map(m => m[1])).toEqual([
            '記事に入れられる物', '書き始める場所', '題・書き出し・タグ', '公開と、公開の取り消し'
        ]);
        expect(html).not.toContain('準備中');
    });

    it('画像は asayake.org/bookshelf/assets/writing-*.png で、width・height・alt・loading=lazy が付き、repo の assets/ に実物が在る', async () => {
        const { html } = await get('/about/writing');
        const imgs = [...html.matchAll(/<img ([^>]+)>/g)].map(m => m[1]);
        expect(imgs.length).toBe(4);
        for (const a of imgs) {
            const src = attr(a, /src="([^"]+)"/);
            expect(src).toMatch(/^https:\/\/asayake\.org\/bookshelf\/assets\/writing-[a-z-]+\.png$/);
            expect(a).toMatch(/width="\d+"/);
            expect(a).toMatch(/height="\d+"/);
            expect(attr(a, /alt="([^"]+)"/)).toBeTruthy();
            expect(a).toContain('loading="lazy"');
            const file = path.join(ROOT, 'assets', src.split('/assets/')[1]);
            expect(fs.existsSync(file)).toBe(true);
            expect(fs.statSync(file).size).toBeLessThanOrEqual(300 * 1024);
        }
    });

    it('script を足していない (JSON-LD だけ)・クエリを描かない', async () => {
        const { html } = await get('/about/writing');
        const scripts = [...html.matchAll(/<script([^>]*)>/g)].map(m => m[1]);
        expect(scripts).toEqual([' type="application/ld+json"']);
        expect(html).not.toMatch(/\son[a-z]+=/i);
        expect((await get('/about/writing?x=<b>zzz</b>')).html).toBe(html);
    });

    it('title・description・canonical・OGP が中身と合う', async () => {
        const { html } = await get('/about/writing');
        const canonical = 'https://bookshelf.asayake.org/about/writing';
        expect(attr(html, /<title>([^<]+)<\/title>/)).toMatch(/^記事の書き方 \| /);
        const desc = attr(html, /<meta name="description" content="([^"]+)">/);
        expect(desc).toBeTruthy();
        for (const w of ['記事に入れられる物', '書き始める場所', '題・書き出し・タグ', '公開']) expect(desc).toContain(w);
        expect(attr(html, /<link rel="canonical" href="([^"]+)">/)).toBe(canonical);
        expect(attr(html, /<meta property="og:url" content="([^"]+)">/)).toBe(canonical);
        expect(attr(html, /<meta property="og:title" content="([^"]+)">/)).toBe(attr(html, /<title>([^<]+)<\/title>/));
        expect(attr(html, /<meta property="og:description" content="([^"]+)">/)).toBe(desc);
        expect(attr(html, /<meta property="og:image" content="([^"]+)">/)).toBe(OG_IMAGE_URL);
        expect(attr(html, /<meta name="twitter:card" content="([^"]+)">/)).toBe('summary_large_image');
    });
});

describe('/about/writing の画面の字の検査 (アプリと食い違ったら赤)', () => {
    it('本文が「」で引く字は全部 WRITING_APP_WORDS に在り、一覧の字は全部 index.html か js/ に在る', async () => {
        const { html } = await get('/about/writing');
        const quoted = [...new Set([...bodyText(html).matchAll(/「([^」]+)」/g)].map(m => m[1]))];
        expect(quoted.length).toBeGreaterThan(0);
        expect(quoted.filter(w => !WRITING_APP_WORDS.includes(w))).toEqual([]);
        expect(WRITING_APP_WORDS.filter(w => !quoted.includes(w))).toEqual([]);
        const src = appSources();
        expect(WRITING_APP_WORDS.filter(w => !src.includes(w))).toEqual([]);
    });

    it('本文のタグの数は TAG_LIMITS (個数・1個の字数・合計の字数) と同じ', async () => {
        const { html } = await get('/about/writing');
        const t = bodyText(html);
        const L = PublishOgpImage.TAG_LIMITS;
        expect(t).toContain(`タグ：${L.count}個まで付けられます。`);
        expect(t).toContain(`1個は${L.each}字まで、合計は${L.total}字までです。`);
        expect(t).toContain(`1個が${L.each}字を超えると`);
    });
});

describe('/sitemap.xml に /about/writing を載せる (#924)', () => {
    beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });
    it('<loc> に在る', async () => {
        const KV = { list: async () => ({ keys: [], list_complete: true }), get: async () => null };
        const { html } = await get('/sitemap.xml', undefined, { KV });
        expect(html).toContain('<loc>https://bookshelf.asayake.org/about/writing</loc>');
    });
});
