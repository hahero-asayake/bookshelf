// ハブが D1 の行から書いた人の部品を組む (cf-worker/profile-part.js buildProfilePart・イシュー#959 step3) と、
// 名前を焼かない記事 (v2・cf-worker/author-part.js) の印への差し込み。
// 見本は生成器 (PublishArticleGenerator) の実出力: 端末が作る部品とハブが組む部品が同じ字になること、
// v1 (印あり・名前が焼かれた)・印なし・v2 のどれでも、名前 B で作り直したページと同じ字になることを確かめる。
import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { applyAuthorPart, normalizeProfilePart, isV2Page } from '../../cf-worker/author-part.js';
import { buildProfilePart, HUB_TOP_TEXT } from '../../cf-worker/profile-part.js';

// イシュー#1006: 配る時に og:site_name は読む場の名前 (HUB_BRAND) になる＝作り直したページの site_name を差し替えて比べる
const served = (h) => h.replace(/<meta property="og:site_name" content="[^"]*">/, '<meta property="og:site_name" content="Asayake Reads">');

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublicProfile } = globalThis;

const V1 = '3fa9c1d2', V2 = '0a1b2c3d';
const HUB_TOP = 'https://bookshelf.asayake.org/top';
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
const baseArticle = { id: 'a1', slug: 's', publicId: 'AbCdEfGhIj', tags: ['読書'], theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null };
async function page({ name, bio = '', v = null, title = '記事' }) {
    const gen = new PublishArticleGenerator(makeApp(name));
    const r = await gen.build([{ ...baseArticle, title, blocks: [] }], {
        target: 'hub', siteBaseUrl: 'https://bookshelf.asayake.org/alice', siteId: 'sa',
        publicProfile: { bio }, publicAvatar: v ? { v, png: png() } : undefined
    });
    return r.files.find(f => f.path === 'AbCdEfGhIj/index.html').content;
}
const countIn = (html) => Number((html.match(/（記事 (\d+)件）/) || [])[1]);
// 端末の部品 (生成器の profilePart＝js/public-profile.js の bylineHtml・authorBoxHtml)
function appPart({ name, bio = '', v = '', count = 0, hubTopUrl = HUB_TOP }) {
    return new PublishArticleGenerator(makeApp(name)).profilePart({ publisher: name, publicProfile: { bio }, avatarV: v, count, hubTopUrl });
}
const row = (name, { bio = '', v = '', status = 'active' } = {}) => ({ display_name: name, avatar_v: v, status, bio });

// v2 の形 (⑦のアプリが出す形) を、名前 B で作った今の出力から作る: 名前の字を抜いて印を置く
function toV2(html, name) {
    const nameEsc = PublishArticleGenerator.esc(name);
    let out = html.replace('<!doctype html>\n', '<!doctype html>\n<!--pp:v2-->\n');
    out = out.replace(`<meta property="og:site_name" content="${nameEsc} の本棚">`, '<!--pp:head--><!--/pp:head-->');
    out = out.replace(/<title>([^<]*) — [^<]*<\/title>/, '<title>$1</title>');
    out = out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (m, j) => {
        const d = JSON.parse(j); delete d.author;
        return `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`;
    });
    out = out.replace(/(<p class="pub-rights">© \d{4} )([^　<]*)(　)/, (m, x, n, y) => (n === nameEsc ? `${x}<!--pp:name--><!--/pp:name-->${y}` : m));
    out = out.replace(/<!--pp:byline-->[\s\S]*?<!--\/pp:byline-->/, '<!--pp:byline--><!--/pp:byline-->');
    out = out.replace(/<!--pp:authorBox-->[\s\S]*?<!--\/pp:authorBox-->/, '<!--pp:authorBox--><!--/pp:authorBox-->');
    return out;
}
// v2 に差し込んだ後に期待する字 = 名前 B で作った今の出力に、v2 の印と author.url を足した物
function expectV2(html, name, url) {
    const nameEsc = PublishArticleGenerator.esc(name);
    let out = html.replace('<!doctype html>\n', '<!doctype html>\n<!--pp:v2-->\n');
    out = out.replace(`<meta property="og:site_name" content="${nameEsc} の本棚">`, (m) => `<!--pp:head-->${m}<!--/pp:head-->`);
    out = out.replace(/(<p class="pub-rights">© \d{4} )([^　<]*)(　)/, (m, x, n, y) => (n === nameEsc ? `${x}<!--pp:name-->${n}<!--/pp:name-->${y}` : m));
    out = out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (m, j) => {
        const d = JSON.parse(j); d.author = { ...d.author, ...(url ? { url } : {}) };
        return `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`;
    });
    return out;
}

const NAMES = ['アリス', 'x&y<z>', '<script>alert(1)</script>', '"><img src=x onerror=1>', '&#39;&amp;\u00a0あ', "O'Neil"];
const BIOS = ['', '本が好き', '1行目\n2行目', '</script><b>"&#x27;</b>'];

describe('buildProfilePart: 端末の部品 (js/public-profile.js) と同じ字', () => {
    for (const name of NAMES) for (const bio of BIOS) for (const v of ['', V1]) {
        it(`name=${JSON.stringify(name)} bio=${JSON.stringify(bio)} v=${v || '-'}`, () => {
            const want = appPart({ name, bio, v, count: 3 });
            const got = buildProfilePart(row(name, { bio: PublicProfile.normalize({ bio }).bio, v }), { count: 3, hubTopUrl: HUB_TOP });
            expect(got.parts).toEqual(want.parts);
            expect(got.name).toBe(want.name);
        });
    }

    it('ハブのトップの行の字は PublishArticleGenerator.CTA_TO_HUB_TOP_TEXT と同じ・hubTopUrl が無い/https でない時は行を出さない', () => {
        expect(HUB_TOP_TEXT).toBe(PublishArticleGenerator.CTA_TO_HUB_TOP_TEXT);
        const a = buildProfilePart(row('A'), { count: 1, hubTopUrl: HUB_TOP }).parts.authorBox;
        expect(a).toContain(`<a class="pp-author-row" href="${HUB_TOP}">${HUB_TOP_TEXT} ›</a>`);
        for (const bad of ['', 'javascript:alert(1)', 'http://evil.example/top', 'data:text/html,x']) {
            const b = buildProfilePart(row('A'), { count: 1, hubTopUrl: bad }).parts.authorBox;
            expect(b).toBe(appPart({ name: 'A', count: 1, hubTopUrl: '' }).parts.authorBox);
            expect(b).not.toContain(HUB_TOP_TEXT);
        }
        // パスや問い合わせは捨てて origin + /top だけ
        expect(buildProfilePart(row('A'), { hubTopUrl: 'https://hub.example/x?"><b>' }).parts.authorBox).toContain('href="https://hub.example/top"');
    });

    it('href・src は ../・../avatar-<16進8桁>.png・ハブの origin だけ (形に合わない avatar_v は頭文字)', () => {
        const p = buildProfilePart(row('A', { v: '../../x' }), { count: 1, hubTopUrl: HUB_TOP });
        const urls = [...(p.parts.byline + p.parts.authorBox).matchAll(/(?:href|src)="([^"]*)"/g)].map(m => m[1]);
        expect(new Set(urls)).toEqual(new Set(['../', HUB_TOP]));
        const q = buildProfilePart(row('A', { v: V1 }), { count: 1 });
        expect([...(q.parts.byline + q.parts.authorBox).matchAll(/src="([^"]*)"/g)].map(m => m[1])).toEqual([`../avatar-${V1}.png`, `../avatar-${V1}.png`]);
    });

    it("status='hidden' は自己紹介とアイコンを出さない (author-part の hideParts と同じ結果)", () => {
        const got = buildProfilePart(row('A', { bio: '本が好き', v: V1, status: 'hidden' }), { count: 2, hubTopUrl: HUB_TOP });
        const want = normalizeProfilePart({ ...appPart({ name: 'A', bio: '本が好き', v: '', count: 2 }), hidden: true });
        expect(got.parts).toEqual(want.parts);
        expect(got.parts.authorBox).not.toContain('本が好き');
        expect(got.parts.authorBox + got.parts.byline).not.toContain('<img');
    });

    it('名前が空・行が無い時は null (部品を出さない)', () => {
        expect(buildProfilePart(null)).toBe(null);
        expect(buildProfilePart(row(''))).toBe(null);
        expect(buildProfilePart({ display_name: 3 })).toBe(null);
    });
});

describe('applyAuthorPart × buildProfilePart: v1・印なし・v2', () => {
    it('v1 (印あり・名前が焼かれた): ハブが組んだ部品に替わり、名前 B で作り直したページと同じ字', async () => {
        const before = await page({ name: 'アリス', bio: '本が好き', v: V1 });
        const after = await page({ name: 'ボブ', bio: 'SFを読む', v: V2 });
        const part = buildProfilePart(row('ボブ', { bio: 'SFを読む', v: V2 }), { count: countIn(after), hubTopUrl: HUB_TOP });
        expect(applyAuthorPart(before, part)).toBe(served(after));
    });

    it('印なし (#862 以後の legacy): 今どおり形で当てて替わる', async () => {
        const unmark = (h) => h.replace(/<!--\/?pp:(byline|authorBox)-->/g, '');
        const before = unmark(await page({ name: 'アリス', v: V1 }));
        const after = await page({ name: 'ボブ', bio: 'b', v: V2 });
        const part = buildProfilePart(row('ボブ', { bio: 'b', v: V2 }), { count: countIn(after), hubTopUrl: HUB_TOP });
        expect(applyAuthorPart(before, part)).toBe(served(unmark(after)));
    });

    it('v2: 頭・題・JSON-LD の author・©・書き手の行・箱の全部が入る', async () => {
        const full = await page({ name: 'ボブ', bio: 'SFを読む', v: V2 });
        const v2 = toV2(full, 'ボブ');
        expect(isV2Page(v2)).toBe(true);
        expect(v2).not.toContain('ボブ');
        const part = buildProfilePart(row('ボブ', { bio: 'SFを読む', v: V2 }), { count: countIn(full), hubTopUrl: HUB_TOP });
        const out = applyAuthorPart(v2, part);
        expect(out).toBe(served(expectV2(full, 'ボブ', 'https://bookshelf.asayake.org/alice/')));
        expect(out).toContain('<title>記事 — ボブ</title>');
        expect(out).toContain('"author":{"@type":"Person","name":"ボブ","url":"https://bookshelf.asayake.org/alice/"}');
        // userUrl を渡せばそれを使う (https のみ)
        expect(applyAuthorPart(v2, part, { userUrl: 'https://bookshelf.asayake.org/bob/' })).toContain('"url":"https://bookshelf.asayake.org/bob/"');
        expect(applyAuthorPart(v2, part, { userUrl: 'javascript:alert(1)' })).toContain('"url":"https://bookshelf.asayake.org/alice/"');
    });

    it('v2 で部品が無い (D1 が読めない・名前が空): 印は空のまま・ページはそのまま', async () => {
        const v2 = toV2(await page({ name: 'ボブ' }), 'ボブ');
        expect(applyAuthorPart(v2, null)).toBe(v2);
        expect(applyAuthorPart(v2, buildProfilePart(row('')))).toBe(v2);
        expect(v2).toContain('<!--pp:head--><!--/pp:head-->');
        expect(v2).toContain('<!--pp:byline--><!--/pp:byline-->');
    });

    it('v2 の印が2つある (形が違う) ページは素通し', async () => {
        const v2 = toV2(await page({ name: 'ボブ' }), 'ボブ');
        const twice = v2.replace('<!--pp:byline--><!--/pp:byline-->', '<!--pp:byline--><!--/pp:byline--><!--pp:byline--><!--/pp:byline-->');
        expect(applyAuthorPart(twice, buildProfilePart(row('B'), { count: 1 }))).toBe(twice);
    });

    for (const name of NAMES) {
        it(`XSS: 名前 ${JSON.stringify(name)}・自己紹介に </script> 等が在っても、属性・JSON-LD・script を壊さない (v2)`, async () => {
            const bio = '</script><script>alert(1)</script>"&#x27;\u00a0';
            const v2 = toV2(await page({ name: 'ボブ' }), 'ボブ');
            const out = applyAuthorPart(v2, buildProfilePart(row(name, { bio }), { count: 1, hubTopUrl: HUB_TOP }));
            // script は JSON-LD の1つだけ・その中に </ は無い
            expect((out.match(/<script/g) || []).length).toBe((v2.match(/<script/g) || []).length);
            const ld = out.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
            expect(ld).not.toContain('<');
            expect(JSON.parse(ld).author.name).toBe(name);
            // og:site_name の属性は閉じずに名前を持つ (エスケープした字)
            const meta = out.match(/<!--pp:head-->([\s\S]*?)<!--\/pp:head-->/)[1];
            expect(meta).toBe('<meta property="og:site_name" content="Asayake Reads">'); // イシュー#1006: 名前は頭に入れない (読む場の名前)
            expect(out).toContain(`<title>記事 — ${PublishArticleGenerator.esc(name)}</title>`);
            expect(out).not.toContain('<script>alert(1)</script>');
            expect(out).not.toContain('<img src=x');
        });
    }
});
