// @vitest-environment node
// イシュー#914 で作ったブックマークのページ (/bookmarks) は、イシュー#979 で無くした (一覧と取り消しは管理画面のタブ)。
// 古い URL が管理画面へ 302 で送られる事・/bookmarks.js が無い事・記事の URL の形 (parseBookmarkAdd) を見る。
// 配信 Worker (bookshelf-cdn) の fetch を通す (経路を通す)。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { parseBookmarkAdd, ME_BOOKMARKS_PATH, ME_LIKES_PATH } from '../../cf-worker/bookmarks-page.js';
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


describe('/bookmarks (無くした・#979)', () => {
    it('/bookmarks と /bookmarks?add= は管理画面の「ブックマークした記事」へ 302・写しに残さない・noindex', async () => {
        for (const q of ['', '?add=alice/AAAAAAAAA1', '?add=' + encodeURIComponent('"><script>x</script>/AAAAAAAAA1')]) {
            const res = await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks' + q), env(), ctx);
            expect(res.status, q).toBe(302);
            expect(res.headers.get('Location'), q).toBe('https://bookshelf.asayake.org/me?tab=bookmarks');
            expect(res.headers.get('Cache-Control'), q).toBe('no-store');
            expect(res.headers.get('X-Robots-Tag'), q).toBe('noindex');
        }
        expect(ME_BOOKMARKS_PATH).toBe('/me?tab=bookmarks');
    });

    it('クエリの無い /like は管理画面の「スキした記事」へ 302。?a= / ?add= は今どおり /like のページ', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/like'), env(), ctx);
        expect(res.status).toBe(302);
        expect(res.headers.get('Location')).toBe('https://bookshelf.asayake.org/me?tab=likes');
        expect(ME_LIKES_PATH).toBe('/me?tab=likes');
        for (const q of ['?a=alice/AAAAAAAAA1', '?add=alice/AAAAAAAAA1']) {
            expect((await worker.fetch(new Request('https://bookshelf.asayake.org/like' + q), env(), ctx)).status, q).toBe(200);
        }
    });

    it('/bookmarks.js と /bookmarks/x は 404。bookmarks は利用者名に取れないまま', async () => {
        expect((await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks.js'), env(), ctx)).status).toBe(404);
        expect((await worker.fetch(new Request('https://bookshelf.asayake.org/bookmarks/x'), env(), ctx)).status).toBe(404);
        expect(isReservedTopLevel('bookmarks')).toBe(true);
        expect(isReservedTopLevel('bookmarks.js')).toBe(true);
        expect(isValidUsername('bookmarks')).toBe(false);
    });

    it('parseBookmarkAdd は <名前>/<publicId> だけを記事の URL にする', () => {
        expect(parseBookmarkAdd('bob/BBBBBBBBB1/')).toBe('https://bookshelf.asayake.org/bob/BBBBBBBBB1/');
        for (const bad of ['alice', 'alice/short', '"><script>x</script>/AAAAAAAAA1', 'https://evil.example/x/AAAAAAAAA1/', 'Alice/AAAAAAAAA1']) expect(parseBookmarkAdd(bad), bad).toBe('');
    });
});

// 記事のページの中の「ブックマークする」は枠 /reader-actions へ移った (イシュー#979・tests/unit/reader-actions-979.test.js)
