// 記事の頁の v2 の印の形 (イシュー#966・#959 の契約＝cf-worker/author-part.js)。
// 生成器 (PublishArticleGenerator.build の実出力) → ハブの差し込み (applyAuthorPart) の経路で確かめる。
import { describe, it, expect } from 'vitest';
import { applyAuthorPart, isV2Page } from '../../cf-worker/author-part.js';

// イシュー#1006: 配る時に og:site_name は読む場の名前 (HUB_BRAND) になる＝作り直したページの site_name を差し替えて比べる
const served = (h) => h.replace(/<meta property="og:site_name" content="[^"]*">/, '<meta property="og:site_name" content="Asayake Reads">');

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator } = globalThis;

function makeApp(name) {
    return { storage: { loadAll: async () => ({
        library: { books: [] }, bookshelvesMeta: { bookshelves: [] }, allBookshelf: { books: [] }, bookshelfFiles: {},
        notes: {}, privateSettings: { publicDisplayName: name }, exclusions: { excludedASINs: [] }
    }) } };
}
const baseArticle = { id: 'a1', slug: 's', publicId: 'AbCdEfGhIj', tags: [], theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null };
const text = (md) => ({ type: 'text', markdown: md });

async function build({ v2, name = 'アリス', title = '記事<1>', blocks = [], pluginFooter } = {}) {
    const gen = new PublishArticleGenerator(makeApp(name));
    return gen.build([{ ...baseArticle, title, blocks }], {
        target: 'hub', siteBaseUrl: 'https://bookshelf.asayake.org/alice', siteId: 'sa',
        publicProfile: { bio: '自己紹介' }, profilePart: true, ...(v2 ? { v2: true } : {}), ...(pluginFooter ? { publishData: [{ footerNote: pluginFooter }] } : {})
    });
}
const pageOf = (r) => r.files.find(f => f.path === 'AbCdEfGhIj/index.html').content;
const ldOf = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const part = (name) => ({
    version: 1, name,
    parts: {
        byline: `<p class="pp-byline"><a href="../">${name}</a></p>`,
        authorBox: `<aside class="pp-author" aria-label="この記事を書いた人"><span class="pp-author-bio">紹介</span></aside>`
    }
});

describe('v2 の印の形 (push の道)', () => {
    it('名前を焼かない: 印・題だけの title・pp:head・JSON-LD に author 無し・©は pp:name・書き手の行と箱は空の印', async () => {
        const r = await build({ v2: true, blocks: [text('本文です')] });
        const html = pageOf(r);
        expect(isV2Page(html)).toBe(true);
        expect(html).not.toContain('アリス');
        expect(html.match(/<title>[^<]*<\/title>/g)).toEqual(['<title>記事&lt;1&gt;</title>']);
        expect(html).toContain('<!--pp:head--><!--/pp:head-->');
        expect(html).not.toContain('og:site_name');
        expect(ldOf(html)['@type']).toBe('Article');
        expect(ldOf(html).author).toBeUndefined();
        expect(html).toMatch(/<p class="pub-rights">© \d{4} <!--pp:name--><!--\/pp:name-->　｜/);
        expect(html).toContain('<!--pp:byline--><!--/pp:byline-->');
        expect(html).toContain('<!--pp:authorBox--><!--/pp:authorBox-->');
        // 部品の CSS はアプリが置く
        expect(html).toContain(PublicProfile.BYLINE_CSS);
        expect(html).toContain(PublicProfile.AUTHOR_BOX_CSS);
    });

    it('送る中身は記事の頁 (と og.png) だけ: 一覧 index.html・profile.json・アイコンを出さない', async () => {
        const r = await build({ v2: true });
        const paths = r.files.map(f => f.path);
        expect(paths).toEqual(['AbCdEfGhIj/index.html']);
        expect(r.articles.length).toBe(1);
    });

    it('説明の無い記事は description を出さない (名前に依る既定を持たない)', async () => {
        const html = pageOf(await build({ v2: true }));
        expect(html).not.toMatch(/name="description"/);
        expect(html).not.toMatch(/og:description/);
        expect(html).not.toMatch(/twitter:description/);
        expect(ldOf(html).description).toBeUndefined();
    });

    it('ADR-042 の footerNote の枠は v2 でも残る', async () => {
        const html = pageOf(await build({ v2: true, pluginFooter: '注記' }));
        expect(html).toContain('<p class="pub-plugin-note">注記</p>');
    });

    it('生成 → applyAuthorPart: 名前・title・og:site_name・JSON-LD の author・byline・authorBox が入る', async () => {
        const html = pageOf(await build({ v2: true, blocks: [text('本文です')] }));
        const out = applyAuthorPart(html, part('ボブ'), { userUrl: 'https://bookshelf.asayake.org/bob/' });
        expect(out).toContain('<title>記事&lt;1&gt; — ボブ</title>');
        expect(out).toContain('<!--pp:head--><meta property="og:site_name" content="Asayake Reads"><!--/pp:head-->');
        expect(out).toMatch(/© \d{4} <!--pp:name-->ボブ<!--\/pp:name-->/);
        expect(ldOf(out).author).toEqual({ '@type': 'Person', name: 'ボブ', url: 'https://bookshelf.asayake.org/bob/' });
        expect(out).toContain('<!--pp:byline--><p class="pp-byline"><a href="../">ボブ</a></p><!--/pp:byline-->');
        expect(out).toContain('<!--pp:authorBox--><aside class="pp-author"');
        expect(out.match(/<title>/g).length).toBe(1);
    });

    it('部品が無い (名前が空・null) 時は崩れない＝そのまま配る', async () => {
        const html = pageOf(await build({ v2: true }));
        expect(applyAuthorPart(html, null)).toBe(html);
        expect(applyAuthorPart(html, { name: '', parts: {} })).toBe(html);
        // 名前だけ (部品なし) でも title・©・head は入り、印は空のまま
        const out = applyAuthorPart(html, { name: 'ボブ' });
        expect(out).toContain('<title>記事&lt;1&gt; — ボブ</title>');
        expect(out).toContain('<!--pp:byline--><!--/pp:byline-->');
    });
});

describe('今の道 (v1) の出力は変わらない', () => {
    it('v2 を渡さない時は名前を焼き、一覧・profile.json を出す', async () => {
        const r = await build({ v2: false });
        const html = pageOf(r);
        expect(isV2Page(html)).toBe(false);
        expect(html).toContain('<title>記事&lt;1&gt; — アリス</title>');
        expect(html).toContain('<meta property="og:site_name" content="アリス の本棚">');
        expect(html).toContain('<meta name="description" content="アリス の本棚">');
        expect(ldOf(html).author).toEqual({ '@type': 'Person', name: 'アリス' });
        expect(html).toMatch(/© \d{4} アリス　｜/);
        expect(html).not.toContain('<!--pp:head-->');
        expect(html).not.toContain('<!--pp:name-->');
        const paths = r.files.map(f => f.path);
        expect(paths).toContain('index.html');
        expect(paths).toContain('profile.json');
    });
});
