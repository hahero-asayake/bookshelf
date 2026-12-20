// 公開プロフィールの規則 (js/public-profile.js) と、利用者の頁 (生成器の index.html) の帯 (イシュー#808 step5・02_設計 B-2/E)。
// 経路を通す形: PublishArticleGenerator.build() の出力の index.html を見る (帯を直呼びで「通った」ことにしない)。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublicProfile } = globalThis;

function makeApp(state) { return { storage: { loadAll: async () => state } }; }
const state = (ps = {}) => ({
    library: { books: [] }, bookshelvesMeta: { bookshelves: [] }, allBookshelf: { books: [] }, bookshelfFiles: {},
    notes: {}, privateSettings: { publicDisplayName: 'アリス', ...ps }, exclusions: { excludedASINs: [] }
});
const article = { id: 'a1', slug: 's', publicId: 'AbCdEfGhIj', title: '記事', tags: [], blocks: [], theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null };
const XSS = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>'];

async function indexOf(opts = {}, ps = {}) {
    const gen = new PublishArticleGenerator(makeApp(state(ps)));
    const r = await gen.build([article], { target: 'hub', siteBaseUrl: 'https://bookshelf.asayake.org/alice', siteId: 'sa', ...opts });
    return r.files.find(f => f.path === 'index.html').content;
}
const hrefsIn = (html) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]);
const band = (html) => (html.match(/<section class="pp-band">[\s\S]*?<\/section>/) || [''])[0];

describe('PublicProfile.normalizeLink (種類ごとの形・許したホストだけ)', () => {
    const ok = [
        ['x', 'https://x.com/hahero', 'https://x.com/hahero', '@hahero'],
        ['x', 'https://twitter.com/hahero/?s=20#top', 'https://x.com/hahero', '@hahero'],
        ['x', 'https://X.COM/hahero', 'https://x.com/hahero', '@hahero'],
        ['bluesky', 'https://bsky.app/profile/hahero.bsky.social', 'https://bsky.app/profile/hahero.bsky.social', '@hahero.bsky.social'],
        ['instagram', 'https://instagram.com/ha.hero_', 'https://www.instagram.com/ha.hero_', '@ha.hero_'],
        ['threads', 'https://www.threads.net/@hahero', 'https://www.threads.com/@hahero', '@hahero'],
        ['note', 'https://note.com/hahero', 'https://note.com/hahero', 'note.com/hahero'],
        ['github', 'https://github.com/hahero-asayake', 'https://github.com/hahero-asayake', '@hahero-asayake'],
        ['youtube', 'https://m.youtube.com/@hahero', 'https://www.youtube.com/@hahero', '@hahero'],
        ['web', 'https://asayake.org/about?x=1#y', 'https://asayake.org/about', 'asayake.org'],
    ];
    it.each(ok)('%s %s は通り、作り直した URL になる', (kind, url, want, label) => {
        expect(PublicProfile.normalizeLink({ kind, url })).toMatchObject({ kind, url: want, label });
    });

    const ng = [
        ['x', 'https://x.com.evil.example/hahero'],
        ['x', 'https://x.com@evil.example/hahero'],
        ['x', 'https://user:pw@x.com/hahero'],
        ['x', 'https://x.com:8443/hahero'],
        ['x', 'http://x.com/hahero'],
        ['x', 'javascript:alert(1)'],
        ['x', 'data:text/html,<script>alert(1)</script>'],
        ['x', 'https://evil.example/x.com/hahero'],
        ['x', 'https://x.com/home'],
        ['x', 'https://x.com/hahero/status/1'],
        ['x', 'https://x.com/"><img src=x onerror=alert(1)>'],
        ['x', 'https://x.com/ha\nhero'],
        ['x', ' https://x.com/ha\u0000hero'],
        ['github', 'https://github.com/-bad'],
        ['instagram', 'https://www.instagram.com/p'],
        ['bluesky', 'https://bsky.app/hahero'],
        ['web', 'https://localhost/'],
        ['web', 'https://127.0.0.1/'],
        ['web', 'https://intranet/'],
        ['web', 'javascript://asayake.org/%0aalert(1)'],
        ['nope', 'https://x.com/hahero'],
        ['web', 'https://a.example/' + 'a'.repeat(200)],
    ];
    it.each(ng)('%s %s は弾く', (kind, url) => {
        expect(PublicProfile.normalizeLink({ kind, url })).toBeNull();
    });

    it('並びは5件まで・web は1件まで・同じ URL は1回', () => {
        const l = (n) => ({ kind: 'x', url: `https://x.com/user${n}` });
        const r = PublicProfile.normalizeLinks([l(1), l(1), l(2), { kind: 'web', url: 'https://a.example/' }, { kind: 'web', url: 'https://b.example/' }, l(3), l(4), l(5), l(6)]);
        expect(r.links.map(x => x.url)).toEqual(['https://x.com/user1', 'https://x.com/user2', 'https://a.example/', 'https://x.com/user3', 'https://x.com/user4']);
        expect(r.rejected).toBe(4);
    });
});

describe('PublicProfile の名義・自己紹介の上限', () => {
    it('名義: 30字まで・31字は null。改行・制御文字・ゼロ幅・向きを変える文字は落とす', () => {
        expect(PublicProfile.normalizeName('あ'.repeat(30))).toBe('あ'.repeat(30));
        expect(PublicProfile.normalizeName('あ'.repeat(31))).toBeNull();
        expect(PublicProfile.normalizeName(' ア\nリ\u0000ス​‮ ')).toBe('アリス');
    });
    it('自己紹介: 160字・5行まで。超えたら null', () => {
        expect(PublicProfile.normalizeBio('a\nb\nc\nd\ne')).toBe('a\nb\nc\nd\ne');
        expect(PublicProfile.normalizeBio('a\nb\nc\nd\ne\nf')).toBeNull();
        expect(PublicProfile.normalizeBio('あ'.repeat(161))).toBeNull();
        expect(PublicProfile.normalizeBio('\n\n本が好き‮\n\n')).toBe('本が好き');
    });
});

describe('利用者の頁 (生成器の index.html) のプロフィールの帯', () => {
    it('publicProfile を渡さない時は帯を出さない (今と同じ出力)', async () => {
        const a = await indexOf();
        expect(a).not.toContain('pp-band');
        const b = await indexOf({ publicProfile: null });
        expect(b).toBe(a);
    });

    it('名前・頭文字・自己紹介 (改行は <br>)・リンクが出る。リンクは nofollow ugc noopener noreferrer', async () => {
        const html = await indexOf({ publicProfile: { bio: '本が好き\nSF多め', links: [{ kind: 'x', url: 'https://twitter.com/hahero' }] } });
        const b = band(html);
        expect(b).toContain('<p class="pp-name">アリス</p>');
        expect(b).toMatch(/<span class="pp-avatar pp-c\d" aria-hidden="true">ア<\/span>/);
        expect(b).toContain('<p class="pp-bio">本が好き<br>SF多め</p>');
        expect(b).toContain('<a href="https://x.com/hahero" target="_blank" rel="nofollow ugc noopener noreferrer"><span class="pp-kind">X</span> @hahero</a>');
        expect(html).toContain('.pp-band{');
    });

    it('名義・自己紹介・リンクに XSS・javascript:・data: を入れても、生のタグが出ず href は https の許したホストだけ', async () => {
        const html = await indexOf({ publicProfile: {
            bio: XSS.join('\n'),
            links: [
                { kind: 'x', url: 'javascript:alert(1)' }, { kind: 'web', url: 'data:text/html,<script>alert(1)</script>' },
                { kind: 'x', url: 'https://x.com.evil.example/a' }, { kind: 'x', url: 'https://x.com@evil.example/a' },
                { kind: 'web', url: 'https://ok.example/"><script>alert(1)</script>' }, { kind: 'github', url: 'https://github.com/hahero' }
            ]
        } }, { publicDisplayName: XSS[0] + XSS[1] });
        expect(html).not.toContain('<script>alert');
        expect(html).not.toContain('<img src=x');
        expect(html).not.toContain('evil.example');
        const b = band(html);
        expect(b).toContain('&lt;script&gt;');
        const links = hrefsIn(b);
        expect(links.length).toBeGreaterThan(0);
        for (const h of links) expect(h).toMatch(/^https:\/\/(github\.com|ok\.example)\//);
        // <a> の href 全部 (favicon の <link rel=icon> の data: は今からある固定の絵なので除く)
        for (const h of [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map(m => m[1])) expect(h).not.toMatch(/^(javascript|data):/i);
    });

    it('CSP の meta・通報のリンク・プラグインの差し込み (pluginFooter) は今のまま残る', async () => {
        const html = await indexOf({ publicProfile: { bio: 'x' }, publishData: [] });
        expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; base-uri 'none'; form-action 'none'">`);
        expect(html).toMatch(/<a href="[^"]*report[^"]*" target="_blank" rel="noopener">通報<\/a>/);
        const without = await indexOf({ publishData: [] });
        // 帯と CSS を除けば、帯なしの出力と同じ (フッター・プラグインの差し込みの位置を変えていない)
        const strip = (h) => h.replace(/<section class="pp-band">[\s\S]*?<\/section>/, '').replace(/\.pp-band\{[\s\S]*?\.pp-kind\{font-weight:600\}\n/, '');
        expect(strip(html)).toBe(without);
    });
});

// ===== アイコンの画像 (イシュー#814・02_設計 B-1/B-2・⑤ T40〜T42) =====
function chunk(type, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
    if (type === 'IEND') Buffer.from([0xae, 0x42, 0x60, 0x82]).copy(b, 8 + data.length);
    return b;
}
function png({ w = 256, h = 256, pad = 100, iend = true, tail = null } = {}) {
    const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 6;
    const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', hd), chunk('IDAT', Buffer.alloc(pad, 7))];
    if (iend) parts.push(chunk('IEND', Buffer.alloc(0)));
    if (tail) parts.push(Buffer.from(tail));
    return Buffer.concat(parts).toString('base64');
}
const V = '3fa9c1d2';
const AV = { v: V, png: png() };
async function buildWith(opts = {}, ps = {}) {
    const gen = new PublishArticleGenerator(makeApp(state(ps)));
    return gen.build([article], { target: 'hub', siteBaseUrl: 'https://bookshelf.asayake.org/alice', siteId: 'sa', ...opts });
}
const fileOf = (r, path) => r.files.find(f => f.path === path);
const articleHtml = (r) => fileOf(r, 'AbCdEfGhIj/index.html').content;
const byline = (html) => (html.match(/<p class="pp-byline">[\s\S]*?<\/p>/) || [''])[0];

describe('PublicProfile.normalizeAvatar (Worker と同じ検査を端末の1か所に)', () => {
    it('256×256・IEND で終わる・300KB 以下の PNG と 16進小文字8桁の版だけ通る', () => {
        expect(PublicProfile.normalizeAvatar(AV)).toEqual(AV);
        const overhead = Buffer.from(png({ pad: 0 }), 'base64').length;
        expect(PublicProfile.normalizeAvatar({ v: V, png: png({ pad: 300 * 1024 - overhead }) })).not.toBeNull();
    });
    it('512×512・256×128・IEND の後ろに余り・IEND が無い・301KB・JPEG を .png にした物・HTML は null', () => {
        const overhead = Buffer.from(png({ pad: 0 }), 'base64').length;
        const bad = [
            png({ w: 512, h: 512 }), png({ w: 256, h: 128 }), png({ tail: [1, 2, 3] }), png({ iend: false }),
            png({ pad: 301 * 1024 - overhead }), png({ pad: 300 * 1024 - overhead + 1 }),
            Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, ...new Array(60).fill(0)]).toString('base64'),
            Buffer.from('<html><script>alert(1)</script></html>'.repeat(3)).toString('base64'),
            'not base64!!', ''
        ];
        for (const p of bad) expect(PublicProfile.normalizeAvatar({ v: V, png: p })).toBeNull();
    });
    it('版が形に合わない (大文字・9桁・`../x`・数) と null', () => {
        for (const v of [V.toUpperCase(), V + '0', '../x', 12345678, null]) expect(PublicProfile.normalizeAvatar({ v, png: png() })).toBeNull();
        expect(PublicProfile.normalizeAvatar(null)).toBeNull();
    });
});

describe('生成器のアイコンと書き手の行 (build() の出力)', () => {
    it('opts.publicAvatar を渡すと avatar-<v>.png を base64 でサイト直下に1件出し、帯に <img> を出す', async () => {
        const r = await buildWith({ publicProfile: { bio: '' }, publicAvatar: AV });
        const avs = r.files.filter(f => /avatar-/.test(f.path));
        expect(avs).toEqual([{ path: `avatar-${V}.png`, content: AV.png, encoding: 'base64' }]);
        const b = band(fileOf(r, 'index.html').content);
        expect(b).toContain(`<img class="pp-avatar" src="avatar-${V}.png" width="48" height="48" alt="">`);
        expect(b).not.toContain('pp-c');
    });

    it('検査を通らないアイコンは渡しても出さない (file も <img> も無く、頭文字と色)', async () => {
        const r = await buildWith({ publicProfile: { bio: '' }, publicAvatar: { v: V, png: png({ w: 512, h: 512 }) } });
        expect(r.files.some(f => /avatar-/.test(f.path))).toBe(false);
        expect(band(fileOf(r, 'index.html').content)).toMatch(/<span class="pp-avatar pp-c\d" aria-hidden="true">ア<\/span>/);
    });

    it('記事の頁の題の下に書き手の行 (28px の画像＋名前 → ../)。画像は ../avatar-<v>.png', async () => {
        const html = articleHtml(await buildWith({ publicProfile: { bio: '' }, publicAvatar: AV }));
        const line = byline(html);
        expect(line).toBe(`<p class="pp-byline"><a href="../"><img class="pp-byline-av" src="../avatar-${V}.png" width="28" height="28" alt=""><span class="pp-byline-name">アリス</span></a></p>`);
        expect(html.indexOf('</h1>')).toBeLessThan(html.indexOf('<p class="pp-byline">'));
        expect(html.indexOf('<p class="pp-byline">')).toBeLessThan(html.indexOf('</article>'));
        expect(html).toContain('.pp-byline{');
        // ../ は新 URL (bookshelf.asayake.org/<名前>/<id>/) でも旧 URL (hub/public/<siteId>/<id>/) でも利用者の頁に解決される (#699)
        expect(new URL('../', 'https://bookshelf.asayake.org/alice/AbCdEfGhIj/').href).toBe('https://bookshelf.asayake.org/alice/');
        expect(new URL('../avatar-x.png', 'https://hub.asayake.org/public/sa/AbCdEfGhIj/').href).toBe('https://hub.asayake.org/public/sa/avatar-x.png');
    });

    it('アイコンが無ければ書き手の行は頭文字と色', async () => {
        const line = byline(articleHtml(await buildWith({ publicProfile: { bio: '' } })));
        expect(line).toMatch(/^<p class="pp-byline"><a href="\.\.\/"><span class="pp-byline-av pp-c\d" aria-hidden="true">ア<\/span><span class="pp-byline-name">アリス<\/span><\/a><\/p>$/);
    });

    it('書き手の行の XSS: 名義に <script> を入れても生のタグが出ず、href と src は固定の相対パスだけ', async () => {
        // 名義は30字まで (#904 から生成器も PublicProfile.publishName を通す＝31字以上は使わない)。30字に収まる形で同じ2つを入れる
        const html = articleHtml(await buildWith({ publicProfile: { bio: '' }, publicAvatar: AV }, { publicDisplayName: '<script>1</script><img src=x>' }));
        const line = byline(html);
        expect(line).toContain('&lt;script&gt;');
        expect(line).not.toContain('<script>');
        expect(line).not.toContain('<img src=x');
        expect(hrefsIn(line)).toEqual(['../']);
        expect([...line.matchAll(/src="([^"]*)"/g)].map(m => m[1])).toEqual([`../avatar-${V}.png`]);
    });

    it('T40 プロフィールを渡さない時・アイコンだけ渡さない時 (切り替えが切) の出力は #808 の時とバイト単位で同じ', async () => {
        // 渡さない: 書き手の行も帯もアイコンも無い
        const none = await buildWith({});
        expect(none.files.some(f => /avatar-/.test(f.path))).toBe(false);
        expect(articleHtml(none)).not.toContain('pp-byline');
        // 切り替えが切 (exporter が publicAvatar を渡さず publicByline:false) の出力: アイコンも書き手の行も無く、
        // 記事の頁はプロフィールなしと同じ・index.html の帯は #808 の形 (頭文字と色) のまま
        const flagOff = await buildWith({ publicProfile: { bio: 'x' }, publicByline: false });
        expect(flagOff.files.map(f => f.path)).toEqual(none.files.map(f => f.path));
        expect(articleHtml(flagOff)).toBe(articleHtml(none));
        expect(band(fileOf(flagOff, 'index.html').content)).toMatch(/^<section class="pp-band">\n<div class="pp-head"><span class="pp-avatar pp-c\d" aria-hidden="true">ア<\/span><p class="pp-name">アリス<\/p><\/div>/);
        const off = await buildWith({ publicProfile: { bio: 'x' } });
        const off2 = await buildWith({ publicProfile: { bio: 'x' }, publicAvatar: null });
        expect(fileOf(off2, 'index.html').content).toBe(fileOf(off, 'index.html').content);
        expect(fileOf(flagOff, 'index.html').content).toBe(fileOf(off, 'index.html').content);
        expect(off.files.map(f => f.path)).toEqual(none.files.map(f => f.path));
        // 書き手の行と CSS を除けば、プロフィールなしの記事の頁と同じ (他の位置を動かしていない)
        // 末尾の「この記事を書いた人」の箱 (#862) と CSS も除く
        // 書いた人の部分を囲む印 <!--pp:名--> (イシュー#896) ごと除く
        const strip = (h) => h.replace(/<!--\/?pp:(byline|authorBox)-->/g, '').replace(/<p class="pp-byline">[\s\S]*?<\/p>\n/, '').replace(/\n\.pp-byline\{[\s\S]*?\.pp-c5\{background:#2a6f8f\}/, '')
            .replace(/<aside class="pp-author"[\s\S]*?<\/aside>\n/, '').replace(/\n\.pp-author\{[\s\S]*?border-top:1px solid var\(--line\)\}/, '');
        expect(strip(articleHtml(off))).toBe(articleHtml(none));
        const withAv = await buildWith({ publicProfile: { bio: 'x' }, publicAvatar: AV });
        expect(strip(articleHtml(withAv))).toBe(articleHtml(none));
    });

    it('T41 自前公開 (GitHub) でも同じ帯と書き手の行が出る。アイコンは相対パス', async () => {
        const r = await buildWith({ target: 'github', siteBaseUrl: 'https://alice.github.io/shelf', publicProfile: { bio: '' }, publicAvatar: AV });
        expect(fileOf(r, `avatar-${V}.png`)).toBeTruthy();
        expect(band(fileOf(r, 'index.html').content)).toContain(`src="avatar-${V}.png"`);
        expect(byline(articleHtml(r))).toContain(`src="../avatar-${V}.png"`);
        expect(new URL(`../avatar-${V}.png`, 'https://alice.github.io/shelf/AbCdEfGhIj/').href).toBe(`https://alice.github.io/shelf/avatar-${V}.png`);
    });

    it('T42 個人情報の検査 (_detectLeak) はアイコンの base64 を飛ばす (vault 名を含む base64 でも leak にならない)', async () => {
        const r = await buildWith({ publicProfile: { bio: '' }, publicAvatar: AV });
        expect(r.leak).toEqual([]);
        const gen = new PublishArticleGenerator(makeApp(state()));
        const leak = gen._detectLeak([{ path: `avatar-${V}.png`, content: 'obsidian/40_📖reading', encoding: 'base64' }], state());
        expect(leak).toEqual([]);
    });
});

describe('保存の口 (PublishArticleStore の avatar.json)', () => {
    const { PublishArticleStore } = globalThis;
    const mkStorage = (init = {}) => {
        const files = new Map(Object.entries(init));
        const log = [];
        return {
            files, log,
            async readJSON(p) { if (p === 'boom') throw new Error('x'); return files.has(p) ? JSON.parse(JSON.stringify(files.get(p))) : null; },
            async writeJSON(p, d) { log.push(['write', p]); files.set(p, d); },
            serialWrite(fn) { log.push(['queue']); return fn(); },
            adapter: { async deleteFile(p) { log.push(['delete', p]); files.delete(p); } }
        };
    };
    it('無い→null・在る→中身・読めない→例外', async () => {
        const st = mkStorage();
        const store = new PublishArticleStore(st);
        expect(await store.loadAvatar()).toBeNull();
        st.files.set('private/publish/avatar.json', { v: V, size: 256, png: AV.png, updatedAt: 1 });
        expect(await store.loadAvatar()).toMatchObject({ v: V, png: AV.png });
        st.readJSON = async () => { throw new Error('503'); };
        await expect(store.loadAvatar()).rejects.toThrow('503');
    });
    it('書くのは検査を通った物だけ ({v,size:256,png,updatedAt})。通らない物は例外で書かない', async () => {
        const st = mkStorage();
        const store = new PublishArticleStore(st);
        await expect(store.saveAvatar({ v: V, png: png({ w: 512, h: 512 }) })).rejects.toThrow();
        expect(st.files.size).toBe(0);
        const d = await store.saveAvatar(AV);
        expect(st.files.get('private/publish/avatar.json')).toEqual({ v: V, size: 256, png: AV.png, updatedAt: d.updatedAt });
        expect(typeof d.updatedAt).toBe('number');
    });
    it('消すのは storage の待ち行列 (serialWrite) を通して adapter.deleteFile', async () => {
        const st = mkStorage({ 'private/publish/avatar.json': { v: V } });
        await new PublishArticleStore(st).deleteAvatar();
        expect(st.log).toEqual([['queue'], ['delete', 'private/publish/avatar.json']]);
        expect(st.files.size).toBe(0);
    });
});

// ===== 記事の頁の末尾の「この記事を書いた人」の箱 (イシュー#862・#808 のモック m-article) =====
const authorBox = (html) => (html.match(/<aside class="pp-author"[\s\S]*?<\/aside>/) || [''])[0];

describe('記事の頁の「この記事を書いた人」の箱 (build() の出力)', () => {
    it('本文の後・</article> の前に箱。画像・名前・自己紹介 → ../、行1は件数つき → ../、行2はハブの /top', async () => {
        const html = articleHtml(await buildWith({ publicProfile: { bio: '本が好き' }, publicAvatar: AV }));
        const box = authorBox(html);
        expect(box).toBe(`<aside class="pp-author" aria-label="この記事を書いた人">
<p class="pp-author-t">この記事を書いた人</p>
<a class="pp-author-who" href="../"><img class="pp-author-av" src="../avatar-${V}.png" width="56" height="56" alt=""><span class="pp-author-txt"><span class="pp-author-name">アリス</span><span class="pp-author-bio">本が好き</span></span></a>
<a class="pp-author-row" href="../">アリス の本棚（記事 1件）を見る ›</a>
<a class="pp-author-row" href="https://bookshelf.asayake.org/top">Asayake Reads で他のユーザーの記事も見る ›</a>
</aside>`);
        // 箱は印 <!--pp:authorBox--> で囲む (イシュー#896)
        expect(html).toContain(`<!--pp:authorBox-->${box}<!--/pp:authorBox-->`);
        expect(html.indexOf(box) + box.length + '<!--/pp:authorBox-->'.length + 1).toBe(html.indexOf('</article>'));
        expect(html).toContain('.pp-author{');
        expect(html).not.toContain('<!--pp-author-count-->');
    });

    it('画像が無ければ頭文字と色。自己紹介が空なら自己紹介の行を出さない', async () => {
        const box = authorBox(articleHtml(await buildWith({ publicProfile: { bio: '' } })));
        expect(box).toMatch(/<a class="pp-author-who" href="\.\.\/"><span class="pp-author-av pp-c\d" aria-hidden="true">ア<\/span><span class="pp-author-txt"><span class="pp-author-name">アリス<\/span><\/span><\/a>/);
        expect(box).not.toContain('pp-author-bio');
    });

    it('XSS: 名前と自己紹介に <script> を入れてもタグにならず、href と src は固定の相対パスとハブの origin だけ', async () => {
        const html = articleHtml(await buildWith({ publicProfile: { bio: XSS[0] + XSS[1] }, publicAvatar: AV }, { publicDisplayName: XSS[0] + XSS[1] }));
        const box = authorBox(html);
        expect(box).toContain('&lt;script&gt;');
        expect(box).not.toContain('<script>');
        expect(box).not.toContain('<img src=x');
        expect(hrefsIn(box)).toEqual(['../', '../', 'https://bookshelf.asayake.org/top']);
        expect([...box.matchAll(/src="([^"]*)"/g)].map(m => m[1])).toEqual([`../avatar-${V}.png`]);
    });

    it('自前公開 (GitHub) では行2 (ハブへの道) を出さない', async () => {
        const box = authorBox(articleHtml(await buildWith({ target: 'github', siteBaseUrl: 'https://alice.github.io/shelf', publicProfile: { bio: '' } })));
        expect(box).toContain('アリス の本棚（記事 1件）を見る ›');
        expect(box).not.toContain('ハブで');
        expect(hrefsIn(box)).toEqual(['../', '../']);
    });

    it('記事2本なら、どちらの頁も「記事 2件」', async () => {
        const gen = new PublishArticleGenerator(makeApp(state()));
        const second = { ...article, id: 'a2', slug: 's2', publicId: 'ZyXwVuTsRq', title: '記事2' };
        const r = await gen.build([article, second], { target: 'hub', siteBaseUrl: 'https://bookshelf.asayake.org/alice', siteId: 'sa', publicProfile: { bio: '' } });
        for (const p of ['AbCdEfGhIj/index.html', 'ZyXwVuTsRq/index.html']) expect(authorBox(fileOf(r, p).content)).toContain('アリス の本棚（記事 2件）を見る ›');
    });

    it('切り替えが切 (publicAuthorBox:false) なら箱も CSS も無く、書き手の行だけの #814 の時と同じ HTML', async () => {
        const off = articleHtml(await buildWith({ publicProfile: { bio: 'x' }, publicAvatar: AV, publicAuthorBox: false }));
        expect(off).not.toContain('pp-author');
        const on = articleHtml(await buildWith({ publicProfile: { bio: 'x' }, publicAvatar: AV }));
        const stripBox = (h) => h.replace(/<!--pp:authorBox--><aside class="pp-author"[\s\S]*?<\/aside><!--\/pp:authorBox-->\n/, '').replace(/\n\.pp-author\{[\s\S]*?border-top:1px solid var\(--line\)\}/, '');
        expect(stripBox(on)).toBe(off);
        // 書き手の行が切 (publicByline:false) なら箱も出ない
        expect(articleHtml(await buildWith({ publicProfile: { bio: 'x' }, publicByline: false }))).not.toContain('pp-author');
    });

    it('利用者の頁 (index.html) には箱を出さない', async () => {
        const r = await buildWith({ publicProfile: { bio: 'x' }, publicAvatar: AV });
        expect(fileOf(r, 'index.html').content).not.toContain('pp-author');
    });
});

// イシュー#901: 欄の確定の決め方 (base＝アプリが最後に欄へ入れた値・mine＝今の欄・theirs＝userData の今の値)
describe('PublicProfile.fieldCommit (イシュー#901)', () => {
    it('今の欄と届いた値が同じなら書かない (none)', () => {
        expect(PublicProfile.fieldCommit({ base: 'A', mine: 'B', theirs: 'B' })).toBe('none');
        expect(PublicProfile.fieldCommit({ base: 'A', mine: 'A', theirs: 'A' })).toBe('none');
    });
    it('欄を変えていない時に別の端末の値が届いていたら書かない (skip)', () => {
        expect(PublicProfile.fieldCommit({ base: 'A', mine: 'A', theirs: 'B' })).toBe('skip');
    });
    it('欄だけを変えたなら書く (save)', () => {
        expect(PublicProfile.fieldCommit({ base: 'A', mine: 'A2', theirs: 'A' })).toBe('save');
    });
    it('欄も届いた値も変わったら打った方を書く (overwrite)', () => {
        expect(PublicProfile.fieldCommit({ base: 'A', mine: 'A2', theirs: 'B' })).toBe('overwrite');
    });
    it('そろえる関数を通して比べる (前後の空白だけの違いは同じ)', () => {
        const norm = (v) => String(v == null ? '' : v).trim();
        expect(PublicProfile.fieldCommit({ base: 'A', mine: ' A ', theirs: 'B' }, norm)).toBe('skip');
        expect(PublicProfile.fieldCommit({ base: 'A', mine: 'B ', theirs: 'B' }, norm)).toBe('none');
        expect(PublicProfile.fieldCommit({ base: undefined, mine: '', theirs: null })).toBe('none');
        const bio = (v) => PublicProfile.normalizeBio(String(v == null ? '' : v));
        expect(PublicProfile.fieldCommit({ base: 'x\ny', mine: 'x\n\ny\n\n', theirs: 'z' }, bio)).toBe('overwrite');
        expect(PublicProfile.fieldCommit({ base: 'x', mine: '  x  ', theirs: 'z' }, bio)).toBe('skip');
    });
    it('切り替え bookshelf.flag.pubFieldSync は既定で入・"0" で切', () => {
        localStorage.removeItem('bookshelf.flag.pubFieldSync');
        expect(PublicProfile.fieldSyncFlagOn()).toBe(true);
        localStorage.setItem('bookshelf.flag.pubFieldSync', '0');
        expect(PublicProfile.fieldSyncFlagOn()).toBe(false);
        localStorage.removeItem('bookshelf.flag.pubFieldSync');
    });
});
