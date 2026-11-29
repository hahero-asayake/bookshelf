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
