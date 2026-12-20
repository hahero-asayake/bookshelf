// イシュー#1006 (ADR-238): 読む場 (Asayake Reads) の全ページの頭が、読む場の名前 HUB_BRAND と新しい共有の絵を使う事を見る。
// 模擬の D1 で cdn の Worker の経路 (/top・/about・/like?a=・/me・/report) を通し、利用者のページと記事は配る時の組み立てを通す。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';
import { HUB_BRAND } from '../../cf-worker/hub-chrome.js';
import { OG_IMAGE_URL } from '../../cf-worker/top-page.js';
import { renderUserPage } from '../../cf-worker/user-page.js';
import { applyAuthorPart } from '../../cf-worker/author-part.js';

let env;
beforeEach(() => {
    env = { DB: makeSqliteD1() };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const get = async (path) => {
    const res = await worker.fetch(new Request('https://bookshelf.asayake.org' + path), env, { waitUntil() {} });
    return { status: res.status, html: await res.text() };
};
const titleOf = (html) => (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
const metaOf = (html, prop) => (html.match(new RegExp(`<meta property="${prop}" content="([^"]*)">`)) || [])[1];

describe('読む場の名前 HUB_BRAND (イシュー#1006)', () => {
    it('HUB_BRAND は Asayake Reads・共有の絵は og-reads.png', () => {
        expect(HUB_BRAND).toBe('Asayake Reads');
        expect(OG_IMAGE_URL).toMatch(/^https:\/\/asayake\.org\/bookshelf\/icons\/og-reads\.png\?v=\d+$/);
    });

    for (const path of ['/top', '/about']) {
        it(`${path}: 題の末尾・og:site_name・og:image:alt が HUB_BRAND、og:image が新しい絵`, async () => {
            const { status, html } = await get(path);
            expect(status).toBe(200);
            expect(titleOf(html).endsWith(` ${HUB_BRAND}`)).toBe(true);
            expect(metaOf(html, 'og:site_name')).toBe(HUB_BRAND);
            expect(metaOf(html, 'og:image')).toBe(OG_IMAGE_URL);
            expect(html).not.toContain('AsayakeBookshelf</title>');
        });
    }

    // /bookmarks とクエリ無しの /like は管理画面へ 302 (#979)＝ページの在る /like?a= を見る
    for (const path of ['/like?a=taro/abcdefghij', '/me', '/report?target=' + encodeURIComponent('https://bookshelf.asayake.org/taro/pub-test01/')]) {
        it(`${path.split('?')[0]}: 題の末尾が HUB_BRAND・頭のサービス名も HUB_BRAND`, async () => {
            const { status, html } = await get(path);
            expect(status).toBe(200);
            expect(titleOf(html)).toMatch(new RegExp(`— ${HUB_BRAND}$`));
            expect(html).toContain(`<a class="hub-brand" href="/top">${HUB_BRAND}</a>`);
        });
    }

    it('利用者のページ: og:site_name・og:image:alt が HUB_BRAND、og:image が新しい絵 (題の形「名前 の本棚」は変えない)', () => {
        const html = renderUserPage({ username: 'alice', origin: 'https://bookshelf.asayake.org', profile: { name: 'アリス', bio: '', v: '' }, articles: [] });
        expect(metaOf(html, 'og:site_name')).toBe(HUB_BRAND);
        expect(metaOf(html, 'og:image:alt')).toBe(HUB_BRAND);
        expect(metaOf(html, 'og:image')).toBe(OG_IMAGE_URL);
    });

    it('記事 (v1＝名前を焼いた形): 配る時に og:site_name が HUB_BRAND になり、題の名前は新しい名前', () => {
        const v1 = '<html><head><title>記事 — アリス</title><meta property="og:title" content="記事"><meta property="og:site_name" content="アリス の本棚"></head>'
            + '<body><!--pp:byline--><p class="pp-byline">アリス</p><!--/pp:byline--></body></html>';
        const out = applyAuthorPart(v1, { name: 'ボブ', parts: { byline: '<p class="pp-byline">ボブ</p>' } });
        expect(metaOf(out, 'og:site_name')).toBe(HUB_BRAND);
        expect(titleOf(out)).toBe('記事 — ボブ');
    });

    it('記事 (v2＝名前を焼かない形): 配る時に頭へ og:site_name = HUB_BRAND を入れる', () => {
        const v2 = '<!--pp:v2--><html><head><title>記事</title><!--pp:head--><!--/pp:head--></head><body>© 2026 <!--pp:name--><!--/pp:name--></body></html>';
        const out = applyAuthorPart(v2, { name: 'ボブ', parts: {} });
        expect(out).toContain(`<!--pp:head--><meta property="og:site_name" content="${HUB_BRAND}"><!--/pp:head-->`);
        expect(titleOf(out)).toBe('記事 — ボブ');
    });
});
