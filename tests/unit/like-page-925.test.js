// @vitest-environment node
// イシュー#925: スキのページ (/like・/like.js)。配信 Worker (bookshelf-cdn) の fetch を通す (経路を通す)。
// /like.js の動きは、DOM・localStorage (window の下)・fetch の小さな模擬の上で script をそのまま流して見る
// (鍵が無い・bot・HEAD・先読みでは付かない／?add= は鍵が在る時に1回だけ付けて ?a= に替える)。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { renderLikeScript, parseLikeQuery, LIKE_SCRIPT_VERSION } from '../../cf-worker/like-page.js';
import { isReservedTopLevel, isValidUsername } from '../../cf-worker/reserved-usernames.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';
import { HUB_KEY_STORE_JS } from '../../cf-worker/hub-key-store.js';
import { HUB_LOGIN_SCRIPT } from '../../cf-worker/top-page.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const BOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
function makeKV() { return { async get() { return null; } }; }
const ctx = { waitUntil() {} };
const env = (extra = {}) => ({ KV: makeKV(), BUCKET: { async get() { return null; } }, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.asayake.org', ...extra });
const fetchCdn = (path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), init.env || env(), ctx);
beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });

describe('/like のページ', () => {
    it('200・専用の CSP・no-store・noindex・インラインの script 無し・頭と色は /bookmarks と同じ部品', async () => {
        const res = await fetchCdn('/like?add=alice/AAAAAAAAA1');
        expect(res.status).toBe(200);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client");
        expect(csp).toContain("connect-src 'self' https://accounts.google.com https://hub.asayake.org");
        expect(csp).toContain("form-action 'none'");
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        const html = await res.text();
        expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
        expect(html).toContain(`/like.js?v=${LIKE_SCRIPT_VERSION}`);
        expect(html).not.toMatch(/<script>(?!<\/script>)/);
        expect(html).toContain('<h1>スキ</h1>');
        expect(html).toContain('id="gsi-btn-wrap"');      // ログインのボタンの置き場
        expect(html).toContain('id="lk-count"');          // 数の置き場
        expect(html).toContain('class="hub-main lk-main"');
        // /bookmarks は #979 で無くした (管理画面へ 302)＝頭は共通の部品 (hub-chrome) で /top と同じ「記事を書く」(#1009)
        const head = (s) => s.slice(s.indexOf('<body>'), s.indexOf('<main'));
        expect(head(html)).toContain('<header class="hub-head">');
        expect(head(html)).toContain('<a class="hub-action" href="https://asayake.org/bookshelf/">記事を書く</a>');
        expect(head(html)).not.toContain('記事の一覧へ');
    });

    it('?add= は data-add="1" と記事の URL。?a= は見るだけ。形の違う値は入れない', async () => {
        const add = await (await fetchCdn('/like?add=alice/AAAAAAAAA1')).text();
        expect(add).toContain('data-article="https://bookshelf.asayake.org/alice/AAAAAAAAA1/" data-add="1"');
        expect(add).toContain('href="https://bookshelf.asayake.org/alice/AAAAAAAAA1/">記事へ戻る');
        const a = await (await fetchCdn('/like?a=alice/AAAAAAAAA1')).text();
        expect(a).toContain('data-article="https://bookshelf.asayake.org/alice/AAAAAAAAA1/"');
        expect(a).not.toContain('data-add=');
        for (const bad of ['alice', '"><script>x</script>/AAAAAAAAA1', 'https://evil.example/x/AAAAAAAAA1/', 'Alice/AAAAAAAAA1']) {
            const html = await (await fetchCdn('/like?add=' + encodeURIComponent(bad))).text();
            expect(html).toContain('data-article=""');
            expect(html).not.toContain('<script>x');
            expect(html).toMatch(/<p id="lk-noquery" class="hint">記事のページの「スキ」から開いてください。/);
        }
        expect(parseLikeQuery('', 'bob/BBBBBBBBB1')).toEqual({ article: 'https://bookshelf.asayake.org/bob/BBBBBBBBB1/', add: false });
    });

    it('/like.js は JS で配り、hub の /session・GET と PUT の /community/stars を呼ぶ。鍵は /bookmarks と同じ名前で、出し入れは hub-key-store.js の片 (#1005)', async () => {
        const res = await fetchCdn('/like.js');
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('application/javascript');
        const js = await res.text();
        expect(js).toContain("HUB + '/session'");
        expect(js).toContain("HUB + '/community/stars?articleUrl='");
        expect(js).toContain("HUB + '/community/stars'");
        expect(js).toContain("method: 'PUT'");
        expect(js).toContain("'bookshelf.hub.bookmarksKey'");
        expect(js).toContain(HUB_KEY_STORE_JS);
        expect(js.split(HUB_KEY_STORE_JS).join('')).not.toMatch(/localStorage|sessionStorage/);
        expect(js.startsWith(HUB_LOGIN_SCRIPT)).toBe(true);   // 頭の部品は /top と同じ (#1005)
        expect(js.slice(HUB_LOGIN_SCRIPT.length)).not.toContain('innerHTML');
        expect(() => new Function(js)).not.toThrow();
    });

    it('/like/x は 404。like と like.js は利用者名に取れない', async () => {
        expect((await fetchCdn('/like/x')).status).toBe(404);
        expect(isReservedTopLevel('like')).toBe(true);
        expect(isReservedTopLevel('like.js')).toBe(true);
        expect(isValidUsername('like')).toBe(false);
    });

    it('bot の UA・HEAD で /like を読んでも D1 に書かない (KV も D1 も読まない)', async () => {
        const DB = makeSqliteD1();
        let prepared = 0;
        const spy = { ...DB, prepare(sql) { prepared++; return DB.prepare(sql); } };
        for (const init of [{ method: 'HEAD' }, { headers: { 'User-Agent': BOT } }, { method: 'HEAD', headers: { 'User-Agent': BOT } }]) {
            const r = await worker.fetch(new Request(ORIGIN + '/like?add=alice/AAAAAAAAA1', init), env({ DB: spy }), ctx);
            expect(r.status).toBe(200);
        }
        expect(prepared).toBe(0);
        expect(DB.rows('SELECT * FROM stars')).toEqual([]);
    });
});

// ---- /like.js の動き (小さな模擬の上で流す) ----
function runScript({ key = '', add = true, article = 'https://bookshelf.asayake.org/alice/AAAAAAAAA1/', gsi = false, server }) {
    const els = {};
    const el = (id) => (els[id] ||= { id, hidden: id === 'lk-login', textContent: '', disabled: false, children: [], appendChild(c) { this.children.push(c); }, _h: {}, addEventListener(t, f) { this._h[t] = f; }, focus() {} });
    const store = new Map(key ? [['bookshelf.hub.bookmarksKey', key]] : []);
    const calls = [];
    const href = { v: `https://bookshelf.asayake.org/like?${add ? 'add' : 'a'}=alice/AAAAAAAAA1` };
    const g = {
        document: { addEventListener() {}, dispatchEvent() {}, getElementById: (id) => (id === 'hub-login' ? null : id === 'lk-root' ? { dataset: { article, ...(add ? { add: '1' } : {}), googleClientId: 'cid' } } : el(id)) },
        fetch: async (url, init = {}) => {
            // スキした人の一覧 (#979) は鍵なしの別の口＝ここでは数えない (reader-likers-979 で見る)
            if (String(url).includes('/community/stars/users')) return { ok: true, status: 200, json: async () => ({ users: [], nameless: 0, next: null }) };
            calls.push({ url, method: init.method || 'GET', auth: (init.headers || {}).Authorization || '', body: init.body ? JSON.parse(init.body) : null });
            const r = server(url, init);
            return { ok: r.status < 300, status: r.status, json: async () => r.body };
        },
        history: { replaceState: (_s, _t, u) => { href.v = 'https://bookshelf.asayake.org' + u; } },
        get location() { return { href: href.v }; },
        URL, setInterval: () => 0, clearInterval: () => {},
        window: { addEventListener() {}, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }, ...(gsi ? { google: { accounts: { id: { initialize() {}, renderButton() {} } } } } : {}) }
    };
    const js = renderLikeScript('https://hub.example');
    new Function('document', 'fetch', 'history', 'location', 'URL', 'setInterval', 'clearInterval', 'window', js)(
        g.document, g.fetch, g.history, g.location, g.URL, g.setInterval, g.clearInterval, g.window);
    return { els: el, calls, href, store };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
function fakeHub(state = { on: false, count: 0 }) {
    return (url, init = {}) => {
        if ((init.method || 'GET') === 'GET') return { status: 200, body: { count: state.count, on: !!init.headers?.Authorization && state.on } };
        const b = JSON.parse(init.body);
        if (b.on && !state.on) state.count++;
        if (!b.on && state.on) state.count--;
        state.on = b.on;
        return { status: 200, body: { ok: true, on: b.on, count: state.count } };
    };
}

describe('/like.js の動き', () => {
    it('鍵が無い時は付けない (GET で数を読むだけ・ログインの欄を出す)', async () => {
        const r = runScript({ key: '', server: fakeHub({ on: false, count: 2 }) });
        for (let i = 0; i < 5; i++) await flush();
        expect(r.calls.map(c => c.method)).toEqual(['GET']);
        expect(r.calls[0].auth).toBe('');
        expect(r.els('lk-login').hidden).toBe(false);
        expect(r.els('lk-count').textContent).toBe('この記事のスキ：2');
    });

    it('鍵が在り ?add= なら1回だけ付けて ?a= に替える。替えた後に読み直しても付け直さない', async () => {
        const state = { on: false, count: 0 };
        const r = runScript({ key: 'hk_x', server: fakeHub(state) });
        for (let i = 0; i < 8; i++) await flush();
        expect(r.calls.map(c => c.method)).toEqual(['GET', 'PUT']);
        expect(r.calls[1].body).toEqual({ articleUrl: 'https://bookshelf.asayake.org/alice/AAAAAAAAA1/', on: true });
        expect(r.els('lk-status').textContent).toBe('スキしました。');
        expect(r.els('lk-count').textContent).toBe('この記事のスキ：1');
        expect(r.href.v).toBe('https://bookshelf.asayake.org/like?a=alice%2FAAAAAAAAA1');
        // 外した後、?a= で読み直す → 付け直さない
        state.on = false; state.count = 0;
        const again = runScript({ key: 'hk_x', add: false, server: fakeHub(state) });
        for (let i = 0; i < 8; i++) await flush();
        expect(again.calls.map(c => c.method)).toEqual(['GET']);
        expect(again.els('lk-on').hidden).toBe(false);
        expect(again.els('lk-off').hidden).toBe(true);
    });

    it('既に付いていれば PUT を送らず「この記事にスキしています。」', async () => {
        const r = runScript({ key: 'hk_x', server: fakeHub({ on: true, count: 3 }) });
        for (let i = 0; i < 8; i++) await flush();
        expect(r.calls.map(c => c.method)).toEqual(['GET']);
        expect(r.els('lk-status').textContent).toBe('この記事にスキしています。');
        expect(r.els('lk-off').hidden).toBe(false);
    });

    it('PUT が 401 ならログインの欄に戻し、鍵を捨てる', async () => {
        const r = runScript({ key: 'hk_x', server: (u, init = {}) => ((init.method || 'GET') === 'GET' ? { status: 200, body: { count: 0, on: false } } : { status: 401, body: {} }) });
        for (let i = 0; i < 8; i++) await flush();
        expect(r.els('lk-error').textContent).toBe('ログインが切れています。もう一度ログインしてください。');
        expect(r.els('lk-login').hidden).toBe(false);
        expect(r.store.has('bookshelf.hub.bookmarksKey')).toBe(false);
    });

    it('記事が無い (404) は #914 と同じ文', async () => {
        const r = runScript({ key: '', server: () => ({ status: 404, body: {} }) });
        for (let i = 0; i < 5; i++) await flush();
        expect(r.els('lk-error').textContent).toBe('この記事は見つかりませんでした。公開が取り消されたか、Asayake Reads の外の記事です。');
    });
});
