// @vitest-environment node
// イシュー#914: ブックマークのページ (/bookmarks・/bookmarks.js) と、記事のページの「ブックマークする」の差し込み。
// 配信 Worker (bookshelf-cdn) の fetch を通す (経路を通す)。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { renderBookmarksPage, renderBookmarksScript, parseBookmarkAdd, withBookmarkLink, BOOKMARKS_SCRIPT_VERSION } from '../../cf-worker/bookmarks-page.js';
import { isReservedTopLevel, isValidUsername } from '../../cf-worker/reserved-usernames.js';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return { async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; }, async put() {}, async list() { return { keys: [] }; } };
}
function makeBucket(files = {}) {
    return {
        async get(key) { const b = files[key]; return b == null ? null : { body: b, httpEtag: '"e1"', async text() { return b; } }; },
        async head(key) { return files[key] == null ? null : { key }; }
    };
}
const ctx = { waitUntil() {} };
const env = (extra = {}) => ({ KV: makeKV(), BUCKET: makeBucket(), GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.asayake.org', ...extra });
beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });

const ARTICLE = '<html><body><article class="article"><h1>題</h1><p>本文</p>\n</article>\n<footer class="pub-footer"><p class="pub-rights">©</p></footer></body></html>';

describe('/bookmarks のページ', () => {
    it('200・専用の CSP (自ホストの script と GIS・hub への接続だけ)・no-store・noindex', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks'), env(), ctx);
        expect(res.status).toBe(200);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client");
        expect(csp).toContain("connect-src 'self' https://accounts.google.com https://hub.asayake.org");
        expect(csp).toContain("form-action 'none'");
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        const html = await res.text();
        expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
        expect(html).toContain(`/bookmarks.js?v=${BOOKMARKS_SCRIPT_VERSION}`);
        expect(html).toContain('data-google-client-id="cid"');
        expect(html).not.toMatch(/<script>(?!<\/script>)/);   // インラインの script は無い
    });

    it('?add=<名前>/<publicId> は記事の URL にして data-add に入れる。形の違う値は入れない', async () => {
        const ok = await (await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks?add=alice/AAAAAAAAA1'), env(), ctx)).text();
        expect(ok).toContain('data-add="https://bookshelf.asayake.org/alice/AAAAAAAAA1/"');
        for (const bad of ['alice', 'alice/short', '"><script>x</script>/AAAAAAAAA1', 'https://evil.example/x/AAAAAAAAA1/', 'Alice/AAAAAAAAA1']) {
            const html = await (await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks?add=' + encodeURIComponent(bad)), env(), ctx)).text();
            expect(html).toContain('data-add=""');
            expect(html).not.toContain('<script>x');
        }
        expect(parseBookmarkAdd('bob/BBBBBBBBB1/')).toBe('https://bookshelf.asayake.org/bob/BBBBBBBBB1/');
    });

    it('/bookmarks.js は JS で配り、hub の /session・PUT /community/bookmarks・GET /community/me/bookmarks を呼ぶ。鍵は sessionStorage', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks.js'), env(), ctx);
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('application/javascript');
        const js = await res.text();
        expect(js).toContain('"https://hub.asayake.org"');
        expect(js).toContain("HUB + '/session'");
        expect(js).toContain("HUB + '/community/bookmarks'");
        expect(js).toContain("method: 'PUT'");
        expect(js).toContain("HUB + '/community/me/bookmarks'");
        expect(js).toContain('sessionStorage');
        expect(js).not.toContain('localStorage');
        expect(js).not.toContain('innerHTML');   // 一覧の字は textContent で入れる
        expect(() => new Function(js)).not.toThrow();
    });

    it('/bookmarks/x は 404 (専用ページは /bookmarks だけ)。bookmarks は利用者名に取れない', async () => {
        expect((await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks/x'), env(), ctx)).status).toBe(404);
        expect(isReservedTopLevel('bookmarks')).toBe(true);
        expect(isReservedTopLevel('bookmarks.js')).toBe(true);
        expect(isValidUsername('bookmarks')).toBe(false);
    });

    it('renderBookmarksPage は ブックマーク の題・ログインの欄・一覧の欄を持つ', () => {
        const html = renderBookmarksPage({});
        expect(html).toContain('<h1>ブックマーク</h1>');
        expect(html).toContain('id="gsi-btn-wrap"');
        expect(html).toContain('id="bm-list"');
        expect(renderBookmarksScript('https://hub.example')).toContain('"https://hub.example"');
    });
});

describe('記事のページの「ブックマークする」', () => {
    const KV = makeKV({ 'uname:alice': { uid: 'u1', siteId: 's1' } });

    it('記事のページに1つ足す (リンクは /bookmarks?add=<名前>/<publicId>)。CSP は記事のまま (script 無し)。ETag に印', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/alice/AAAAAAAAA1/'), env({ KV, BUCKET: makeBucket({ 'sites/s1/AAAAAAAAA1/index.html': ARTICLE }) }), ctx);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html.match(/class="pp-bookmark"/g)).toHaveLength(1);
        expect(html).toContain('<a href="/bookmarks?add=alice/AAAAAAAAA1"');
        expect(html.indexOf('pp-bookmark')).toBeLessThan(html.indexOf('</article>'));
        expect(res.headers.get('Content-Security-Policy')).not.toContain('script-src');
        expect(res.headers.get('ETag')).toContain('.bm1');
    });

    it('当てる所が無い・2か所在る時は素通し。プロフィールのページには足さない', async () => {
        expect(withBookmarkLink('<html>article</html>', 'alice', 'AAAAAAAAA1')).toBe('<html>article</html>');
        const two = ARTICLE + ARTICLE;
        expect(withBookmarkLink(two, 'alice', 'AAAAAAAAA1')).toBe(two);
        expect(withBookmarkLink(ARTICLE, 'alice', 'bad')).toBe(ARTICLE);
        expect(withBookmarkLink(ARTICLE, 'Al"ice', 'AAAAAAAAA1')).toBe(ARTICLE);
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/alice/'), env({ KV, BUCKET: makeBucket({ 'sites/s1/index.html': ARTICLE }) }), ctx);
        expect(await res.text()).not.toContain('pp-bookmark');
        const plain = await worker.fetch(new Request('https://bookshelf.asayake.org/alice/AAAAAAAAA1/'), env({ KV, BUCKET: makeBucket({ 'sites/s1/AAAAAAAAA1/index.html': '<html>article</html>' }) }), ctx);
        expect(await plain.text()).toBe('<html>article</html>');
        expect(plain.headers.get('ETag')).not.toContain('.bm1');
    });
});
