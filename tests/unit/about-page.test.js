// @vitest-environment node
// 紹介ページ /about (イシュー#913 step3)。経路を通す形: bookshelf-cdn の default export の fetch に Request を投げる。
// D1 も KV も読まない頁なので、env は空でも描ける事を見る。
import { describe, it, expect } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { OG_IMAGE_URL } from '../../cf-worker/top-page.js';
import { OPERATOR_EMAIL } from '../../cf-worker/suspended-page.js';

const ctx = { waitUntil() {} };
const get = async (path, init) => {
    const res = await worker.fetch(new Request('https://bookshelf.asayake.org' + path, init), {}, ctx);
    return { res, html: await res.text() };
};
const attr = (html, re) => (html.match(re) || [])[1];

describe('/about (紹介ページ)', () => {
    it('200 で text/html を返し、頭は /top と同じ (Content-Type・Cache-Control)', async () => {
        const { res } = await get('/about');
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
        expect(res.headers.get('Cache-Control')).toBe('public, max-age=30');
    });

    it('SEO の頭 (title・description・canonical・OGP・twitter:card) を持つ', async () => {
        const { html } = await get('/about');
        expect(attr(html, /<title>([^<]+)<\/title>/)).toBeTruthy();
        expect(attr(html, /<meta name="description" content="([^"]+)">/)).toBeTruthy();
        expect(attr(html, /<link rel="canonical" href="([^"]+)">/)).toBe('https://bookshelf.asayake.org/about');
        expect(attr(html, /<meta property="og:title" content="([^"]+)">/)).toBeTruthy();
        expect(attr(html, /<meta property="og:description" content="([^"]+)">/)).toBeTruthy();
        expect(attr(html, /<meta property="og:url" content="([^"]+)">/)).toBe('https://bookshelf.asayake.org/about');
        expect(attr(html, /<meta property="og:image" content="([^"]+)">/)).toBe(OG_IMAGE_URL);
        expect(attr(html, /<meta name="twitter:card" content="([^"]+)">/)).toBe('summary_large_image');
    });

    it('script は JSON-LD の1本だけ', async () => {
        const { html } = await get('/about');
        const scripts = [...html.matchAll(/<script([^>]*)>/g)].map(m => m[1]);
        expect(scripts).toEqual([' type="application/ld+json"']);
        expect(html).not.toMatch(/\son[a-z]+=/i);
    });

    it('href は固定の値だけ (/top・アプリ・legal・mailto)', async () => {
        const { html } = await get('/about');
        const hrefs = [...new Set([...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]))];
        const allowed = new Set([
            'https://bookshelf.asayake.org/about', // canonical
            '/top',
            'https://asayake.org/bookshelf/',
            'https://asayake.org/bookshelf/legal/terms.html',
            'https://asayake.org/bookshelf/legal/privacy.html',
            `mailto:${OPERATOR_EMAIL}`
        ]);
        expect(hrefs.filter(h => !allowed.has(h))).toEqual([]);
        expect(hrefs).toContain('/top');
        expect(hrefs).toContain('https://asayake.org/bookshelf/');
    });

    it('画面写しは assets の絶対 URL で、width・height・alt・loading=lazy を持つ', async () => {
        const { html } = await get('/about');
        const imgs = [...html.matchAll(/<img\s[^>]*>/g)].map(m => m[0]);
        expect(imgs.length).toBeGreaterThan(0);
        for (const img of imgs) {
            expect(img).toMatch(/src="https:\/\/asayake\.org\/bookshelf\/assets\/[^"]+\.png"/);
            expect(img).toMatch(/width="\d+"/);
            expect(img).toMatch(/height="\d+"/);
            expect(img).toMatch(/alt="[^"]+"/);
            expect(img).toMatch(/loading="lazy"/);
        }
    });

    it('クエリを描かない (/about?x=<script> でも出力が同じ)', async () => {
        const a = await get('/about');
        const b = await get('/about?x=%3Cscript%3Ealert(1)%3C%2Fscript%3E&q=%22%3E');
        expect(b.res.status).toBe(200);
        expect(b.html).toBe(a.html);
    });

    it('/about/ は同じページ・/about/x は 404', async () => {
        const a = await get('/about');
        const slash = await get('/about/');
        expect(slash.res.status).toBe(200);
        expect(slash.html).toBe(a.html);
        const x = await get('/about/x');
        expect(x.res.status).toBe(404);
    });

    it('HEAD は 200', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/about', { method: 'HEAD' }), {}, ctx);
        expect(res.status).toBe(200);
    });
});

describe('/about/writing (記事の書き方・枠だけ・#913。中身は #924)', () => {
    it('200・noindex (頭と meta)・canonical。/about/writing/ も同じ', async () => {
        const { res, html } = await get('/about/writing');
        expect(res.status).toBe(200);
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        expect(html).toContain('<meta name="robots" content="noindex">');
        expect(html).toContain('<link rel="canonical" href="https://bookshelf.asayake.org/about/writing">');
        expect((await get('/about/writing/')).html).toBe(html);
        expect((await get('/about/writing/x')).res.status).toBe(404);
    });
});
