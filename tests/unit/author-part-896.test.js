// 書いた人の部品の差し込み (cf-worker/author-part.js・イシュー#896)。
// 見本は生成器 (PublishArticleGenerator.build) の実出力: 名前 A で作った記事のページに、名前 B で作った部品を差し込むと、
// 名前 B で作った記事のページと同じ字になる (＝記事を出し直したのと同じ)。見本に合わないページは素通し。
import { describe, it, expect } from 'vitest';
import { applyAuthorPart, combinedEtag, isArticlePage } from '../../cf-worker/author-part.js';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator } = globalThis;

const V1 = '3fa9c1d2', V2 = '0a1b2c3d';
// 生成器は png の中身を検査する (normalizeAvatar)＝public-profile.test.js と同じ最小の 256×256 PNG を作る
import zlib from 'node:zlib';

// イシュー#1006: 配る時に og:site_name は読む場の名前 (HUB_BRAND) になる＝作り直したページの site_name を差し替えて比べる
const served = (h) => h.replace(/<meta property="og:site_name" content="[^"]*">/, '<meta property="og:site_name" content="Asayake Reads">');
function png() {
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32 ? zlib.crc32(td) : 0);
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(10))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

function makeApp(name) {
    return { storage: { loadAll: async () => ({
        library: { books: [] }, bookshelvesMeta: { bookshelves: [] }, allBookshelf: { books: [] }, bookshelfFiles: {},
        notes: {}, privateSettings: { publicDisplayName: name }, exclusions: { excludedASINs: [] }
    }) } };
}
const baseArticle = { id: 'a1', slug: 's', publicId: 'AbCdEfGhIj', tags: [], theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null };

async function page({ name, bio = '', v = null, title = '記事', blocks = [], authorBox = true }) {
    const gen = new PublishArticleGenerator(makeApp(name));
    const r = await gen.build([{ ...baseArticle, title, blocks }], {
        target: 'hub', siteBaseUrl: 'https://bookshelf.asayake.org/alice', siteId: 'sa',
        publicProfile: { bio }, publicAvatar: v ? { v, png: png() } : undefined, publicAuthorBox: authorBox
    });
    return r.files.find(f => f.path === 'AbCdEfGhIj/index.html').content;
}
const pick = (html, re) => (html.match(re) || [''])[0];
// 印の無い形 (#896 より前の生成器が出したページ) を作る: 今の生成器の出力から印 <!--pp:名--> を外す
const unmark = (html) => html.replace(/<!--\/?pp:(byline|authorBox)-->/g, '');
// 名前 B で作ったページから部品を取る (端末が js/public-profile.js で作る物と同じ)
function partsOf(html, name, extra = {}) {
    return {
        version: 1, name,
        parts: {
            byline: pick(html, /<p class="pp-byline">[\s\S]*?<\/p>/),
            authorBox: pick(html, /<aside class="pp-author"[\s\S]*?<\/aside>/)
        },
        ...extra
    };
}

describe('applyAuthorPart: #862 以後の生成器の出力 (印の在る今の形と印の無い前の形) に差し込む', () => {
    it('名前・アイコン・自己紹介を変えた部品を差し込むと、新しい名前で作り直したページと同じ字になる', async () => {
        const before = await page({ name: 'アリス', bio: '本が好き', v: V1 });
        const after = await page({ name: 'ボブ', bio: 'SFを読む', v: V2 });
        expect(before).not.toBe(served(after));
        const out = applyAuthorPart(before, partsOf(after, 'ボブ'));
        expect(out).toBe(served(after));
        expect(out).toContain('<title>記事 — ボブ</title>');
        expect(out).toContain('<meta property="og:site_name" content="Asayake Reads">');
        expect(out).toContain('"author":{"@type":"Person","name":"ボブ"}');
        expect(out).toContain(`../avatar-${V2}.png`);
        expect(out).not.toContain('アリス');
    });

    it('印の無い形 (#896 より前の生成器の出力) でも、作り直したページと同じ字になる', async () => {
        const before = unmark(await page({ name: 'アリス', bio: '本が好き', v: V1 }));
        const after = await page({ name: 'ボブ', bio: 'SFを読む', v: V2 });
        expect(before).not.toContain('<!--pp:');
        const out = applyAuthorPart(before, partsOf(after, 'ボブ'));
        expect(out).toBe(served(unmark(after)));
        const t = 'A&B <C> "D"';
        const b2 = unmark(await page({ name: 'x&y<z>', title: t }));
        const a2 = await page({ name: '"q" & \'r\'', title: t });
        expect(applyAuthorPart(b2, partsOf(a2, '"q" & \'r\''))).toBe(served(unmark(a2)));
    });

    it('題と名前にエスケープの要る字 (& < > " \') があっても、作り直したページと同じ字', async () => {
        const title = 'A&B <C> "D" \'E\' </script>';
        const before = await page({ name: 'x&y<z>', title });
        const after = await page({ name: '"q" & \'r\' </script>', title });
        const out = applyAuthorPart(before, partsOf(after, '"q" & \'r\' </script>'));
        expect(out).toBe(served(after));
        expect(out).not.toContain('</script>"');
    });

    it('説明の無い記事の og:description の既定 (「名前 の本棚」) も新しい名前になる。説明の在る記事は変えない', async () => {
        const before = await page({ name: 'アリス' });
        expect(before).toContain('<meta property="og:description" content="アリス の本棚">');
        const out = applyAuthorPart(before, partsOf(await page({ name: 'ボブ' }), 'ボブ'));
        expect(out).toContain('<meta property="og:description" content="ボブ の本棚">');
        expect(out).toContain('<meta name="twitter:description" content="ボブ の本棚">');

        const blocks = [{ id: 'b1', type: 'text', markdown: 'アリス の本棚 について書いた' }];
        const withText = await page({ name: 'アリス', blocks });
        const out2 = applyAuthorPart(withText, partsOf(await page({ name: 'ボブ', blocks }), 'ボブ'));
        expect(out2).toBe(served(await page({ name: 'ボブ', blocks })));
        expect(out2).toContain('アリス の本棚 について書いた');
    });
});

describe('applyAuthorPart: 隠された・無い・合わない時', () => {
    it('hidden: 自己紹介とアイコンの絵を出さない (名前と行き先は残す)', async () => {
        const before = await page({ name: 'アリス', bio: '本が好き', v: V1 });
        const after = await page({ name: 'アリス', bio: '本が好き', v: V1 });
        expect(before).toContain(`<img class="pp-author-av" src="../avatar-${V1}.png"`);
        const out = applyAuthorPart(before, partsOf(after, 'アリス', { hidden: true }));
        expect(out).not.toContain('<span class="pp-author-bio">');
        expect(out).not.toContain('本が好き');
        expect(out).not.toContain('avatar-');
        expect(out).toContain('<span class="pp-author-name">アリス</span>');
        expect(out).toContain('<span class="pp-byline-name">アリス</span>');
    });

    it('profile が無い・名前が無い・形が違う時はそのまま返す', async () => {
        const before = await page({ name: 'アリス' });
        for (const p of [null, undefined, {}, { name: '' }, 'x', { name: 1 }]) expect(applyAuthorPart(before, p)).toBe(before);
    });

    it('#862 より前の箱の無いページには足さない (素通し)', async () => {
        const old = unmark(await page({ name: 'アリス', authorBox: false }));
        expect(old).not.toContain('pp-author');
        expect(applyAuthorPart(old, partsOf(await page({ name: 'ボブ' }), 'ボブ'))).toBe(old);
    });

    it('手で変えたページ (箱が2つ・og:site_name が無い・記事のページでない) は素通し', async () => {
        const before = unmark(await page({ name: 'アリス' }));
        const parts = partsOf(await page({ name: 'ボブ' }), 'ボブ');
        const box = pick(before, /<aside class="pp-author"[\s\S]*?<\/aside>/);
        const twoBoxes = before.replace(box, box + '\n' + box);
        expect(applyAuthorPart(twoBoxes, parts)).toBe(twoBoxes);
        const noSite = before.replace(/<meta property="og:site_name"[^>]*>/, '');
        expect(applyAuthorPart(noSite, parts)).toBe(noSite);
        const plain = '<!doctype html><html><body>hello</body></html>';
        expect(applyAuthorPart(plain, parts)).toBe(plain);
        expect(applyAuthorPart('', parts)).toBe('');
    });
});

describe('applyAuthorPart: 印 <!--pp:名--> の在るページ', () => {
    it('印の中だけを部品で置き換える (印は残す)', async () => {
        const raw = await page({ name: 'アリス', bio: '本が好き' });
        const marked = raw
            .replace(/<p class="pp-byline">[\s\S]*?<\/p>/, (m) => `<!--pp:byline-->${m}<!--/pp:byline-->`)
            .replace(/<aside class="pp-author"[\s\S]*?<\/aside>/, (m) => `<!--pp:authorBox-->${m}<!--/pp:authorBox-->`);
        const after = await page({ name: 'ボブ', bio: 'SFを読む' });
        const out = applyAuthorPart(marked, partsOf(after, 'ボブ'));
        expect(out).toContain(`<!--pp:authorBox-->${pick(after, /<aside class="pp-author"[\s\S]*?<\/aside>/)}<!--/pp:authorBox-->`);
        expect(out).toContain(`<!--pp:byline-->${pick(after, /<p class="pp-byline">[\s\S]*?<\/p>/)}<!--/pp:byline-->`);
        expect(out).toContain('<meta property="og:site_name" content="Asayake Reads">');
        expect(out).not.toContain('アリス');
    });
});

describe('combinedEtag・isArticlePage', () => {
    it('ETag は記事の版と部品の版を . でつないだ弱い ETag', () => {
        expect(combinedEtag('"abc"', '"def"')).toBe('W/"abc.def"');
        expect(combinedEtag('W/"abc"', '')).toBe('W/"abc."');
    });
    it('記事のページ (<publicId>/index.html) だけが対象。一覧・og.png・アイコン・profile.json は対象外', () => {
        expect(isArticlePage('AbCdEfGhIj/index.html')).toBe(true);
        for (const s of ['index.html', 'AbCdEfGhIj/og.png', 'avatar-3fa9c1d2.png', 'profile.json', 'a/b/index.html']) expect(isArticlePage(s)).toBe(false);
    });
});
