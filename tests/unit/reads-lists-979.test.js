// @vitest-environment node
// イシュー#979 step3: 管理画面の「スキした記事」「ブックマークした記事」・利用者のページの「スキした記事」・/like?a= の「スキした人」・約束の文。
// 配信 Worker (bookshelf-cdn) の fetch を通し、ページの script は JSDOM で動かす (経路を通す)。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { ME_READ_PAGE } from '../../cf-worker/me-page.js';
import { renderUserPage, likedSectionHtml, USER_PAGE_LIKED_TITLE } from '../../cf-worker/user-page.js';
import { LIKE_PUBLIC_TEXT, LIKE_NAMELESS_TEXT } from '../../cf-worker/like-page.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const ctx = { waitUntil() {} };
const env = (extra = {}) => ({ KV: { async get() { return null; } }, BUCKET: { async get() { return null; } }, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB, ...extra });
const fetchCdn = (path) => worker.fetch(new Request(ORIGIN + path), env(), ctx);
beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

const art = (i) => ({ url: `${ORIGIN}/alice/${String(i).padStart(10, 'A')}/`, title: `記事${i}`, author: 'アリス', createdAt: 1000 - i });

async function bootMe({ tab, server, key = 'hk_test' }) {
    const html = await (await fetchCdn(`/me?tab=${tab}`)).text();
    const js = await (await fetchCdn('/me.js')).text();
    const dom = new JSDOM(html.replace(/<script src="\/me\.js[^"]*"><\/script>/, ''), { url: `${ORIGIN}/me?tab=${tab}`, runScripts: 'outside-only' });
    const w = dom.window;
    const calls = [];
    if (key) w.sessionStorage.setItem('bookshelf.hub.bookmarksKey', key);
    w.fetch = async (u, opt = {}) => {
        if (u === `${HUB}/usage`) return { status: 200, ok: true, json: async () => ({}) };
        calls.push({ url: u, method: opt.method || 'GET', auth: opt.headers && opt.headers.Authorization, body: typeof opt.body === 'string' ? JSON.parse(opt.body) : null });
        const [status, body] = server(u, opt);
        return { status, ok: status >= 200 && status < 300, json: async () => body };
    };
    w.eval(js);
    await settle();
    const $ = (s) => w.document.querySelector(s);
    const rows = () => [...w.document.querySelectorAll('#me-reads-list .me-row')];
    return { w, $, calls, rows };
}

describe('管理画面の「スキした記事」「ブックマークした記事」 (/me?tab=likes|bookmarks)', () => {
    for (const [tab, path, field, put, off] of [
        ['likes', '/community/me/likes', 'likes', '/community/stars', 'スキを外す'],
        ['bookmarks', '/community/me/bookmarks', 'bookmarks', '/community/bookmarks', 'ブックマークを外す']
    ]) {
        it(`${tab}: 本人の口だけを鍵つきで読み、公開の口 (/publish・/me/*) は読まない＝記事を書かない人も開ける`, async () => {
            const t = await bootMe({ tab, server: (u) => (u === HUB + path ? [200, { [field]: [art(1), art(2)] }] : [404, {}]) });
            expect(t.calls.map((c) => [c.url, c.auth])).toEqual([[HUB + path, 'Bearer hk_test']]);
            expect(t.$('#me-reads').hidden).toBe(false);
            expect(t.$('#me-off').hidden).toBe(true);        // 公開の欄の「まだ使えません」は出さない
            expect(t.$('#me-posts').hidden).toBe(true);
            expect(t.rows().map((r) => r.querySelector('a').textContent)).toEqual(['記事1', '記事2']);
        });

        it(`${tab}: 20本ずつ・続きは「もっと見る」`, async () => {
            const list = Array.from({ length: 45 }, (_, i) => art(i + 1));
            const t = await bootMe({ tab, server: () => [200, { [field]: list }] });
            expect(ME_READ_PAGE).toBe(20);
            expect(t.rows()).toHaveLength(20);
            expect(t.$('#me-reads-more').hidden).toBe(false);
            t.$('#me-reads-more').click(); await settle();
            expect(t.rows()).toHaveLength(40);
            t.$('#me-reads-more').click(); await settle();
            expect(t.rows()).toHaveLength(45);
            expect(t.$('#me-reads-more').hidden).toBe(true);
        });

        it(`${tab}: 「${off}」はその場で外し (PUT on:false)、行を消す。0本になったら空の字`, async () => {
            const t = await bootMe({ tab, server: (u, o) => (o.method === 'PUT' ? [200, { ok: true, on: false }] : [200, { [field]: [art(1)] }]) });
            const btn = t.rows()[0].querySelector('button');
            expect(btn.textContent).toBe(off);
            btn.click(); await settle();
            const p = t.calls.find((c) => c.method === 'PUT');
            expect(p.url).toBe(HUB + put);
            expect(p.body).toEqual({ articleUrl: art(1).url, on: false });
            expect(t.rows()).toHaveLength(0);
            expect(t.$('#me-reads-empty').hidden).toBe(false);
            expect(t.w.location.href).toBe(`${ORIGIN}/me?tab=${tab}`);   // ページは移らない
        });
    }

    it('鍵が無ければログインの案内だけ (本人以外には一覧を読まない)・鍵が切れたら (401) ログインへ', async () => {
        const t0 = await bootMe({ tab: 'likes', key: '', server: () => [200, { likes: [art(1)] }] });
        expect(t0.calls).toEqual([]);
        expect(t0.$('#me-login').hidden).toBe(false);
        expect(t0.$('#me-reads').hidden).toBe(true);
        const t1 = await bootMe({ tab: 'bookmarks', server: () => [401, {}] });
        expect(t1.$('#me-login').hidden).toBe(false);
        expect(t1.$('#me-reads').hidden).toBe(true);
    });

    it('配信の HTML は誰が開いても同じ (一覧の中身を持たない)・no-store', async () => {
        const res = await fetchCdn('/me?tab=likes');
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        const html = await res.text();
        expect(html).toContain('id="me-reads-list" class="me-list"></ul>');
    });
});

describe('利用者のページの「スキした記事」 (問2 A)', () => {
    const liked = (n, next = null, total = n) => ({ articles: Array.from({ length: n }, (_, i) => ({ url: `${ORIGIN}/bob/${String(i).padStart(10, 'B')}/`, public_id: String(i).padStart(10, 'B'), title: `bob の記事${i}`, published_at: 0 })), next, total });

    it('記事0本の人: プロフィールの下 (「記事 0本」の下) に欄。script は足さない', () => {
        const html = renderUserPage({ username: 'reader', profile: { name: '読む人' }, articles: [], liked: liked(2) });
        expect(html).toContain(`<h2 class="up-count" id="liked">${USER_PAGE_LIKED_TITLE} 2本</h2>`);
        expect(html.indexOf('記事 0本')).toBeLessThan(html.indexOf('id="liked"'));
        expect(html.indexOf('id="liked"')).toBeLessThan(html.indexOf('<footer'));
        expect(html).toContain(`href="${ORIGIN}/bob/BBBBBBBBB0/"`);
        expect((html.match(/<script/g) || []).length).toBe(1);   // JSON-LD だけ
    });

    it('記事の在る人: 記事の一覧の下に縦に積む', () => {
        const html = renderUserPage({ username: 'alice', profile: { name: 'アリス' }, articles: [{ public_id: 'AAAAAAAAA1', title: '自分の記事', published_at: 0 }], liked: liked(1) });
        expect(html.indexOf('自分の記事')).toBeLessThan(html.indexOf('id="liked"'));
    });

    it('20本の区切り: 続きが在れば「もっと見る」＝?likes=<cursor> の次のページ。無ければ出さない', () => {
        expect(likedSectionHtml(liked(20, '20', 45))).toContain('<a href="?likes=20#liked">もっと見る</a>');
        expect(likedSectionHtml(liked(20, '20', 45))).toContain(`${USER_PAGE_LIKED_TITLE} 45本`);
        expect(likedSectionHtml(liked(5))).not.toContain('もっと見る');
        expect(likedSectionHtml({ articles: [], next: null, total: 0 })).toContain('スキした記事はまだありません。');
    });

    it('名前を出せない人 (liked=null) は欄ごと出さない', () => {
        expect(renderUserPage({ username: 'x', profile: { name: 'x' }, articles: [], liked: null })).not.toContain('id="liked"');
    });
});

describe('/like?a= の「スキした人」', () => {
    async function bootLike(server) {
        const html = await (await fetchCdn('/like?a=alice/AAAAAAAAA1')).text();
        const js = await (await fetchCdn('/like.js')).text();
        const dom = new JSDOM(html.replace(/<script src="[^"]*"( async defer)?><\/script>/g, ''), { url: `${ORIGIN}/like?a=alice/AAAAAAAAA1`, runScripts: 'outside-only' });
        const w = dom.window;
        const calls = [];
        w.fetch = async (u) => { calls.push(u); const [status, body] = server(u); return { status, ok: status < 300, json: async () => body }; };
        w.setInterval = () => 0;
        w.eval(js);
        await settle();
        return { w, calls, $: (s) => w.document.querySelector(s) };
    }

    it('数の下に名前とアイコン→その人のページ・「ほかに、名前を付けていない人 N人」・続きは「もっと見る」', async () => {
        const t = await bootLike((u) => {
            if (u.includes('/community/stars/users')) {
                return u.includes('cursor=20')
                    ? [200, { users: [{ name: '三人目', url: `${ORIGIN}/carol/`, avatar: '' }], nameless: 0, next: null }]
                    : [200, { users: [{ name: '読む人', url: `${ORIGIN}/reader/`, avatar: `${ORIGIN}/reader/avatar-abcdef12.png` }, { name: 'ボブ', url: `${ORIGIN}/bob/`, avatar: '' }], nameless: 1, next: '20' }];
            }
            return [200, { count: 4, on: false }];
        });
        expect(t.calls[0]).toBe(`${HUB}/community/stars/users?articleUrl=${encodeURIComponent(`${ORIGIN}/alice/AAAAAAAAA1/`)}`);
        expect(t.$('#lk-users').hidden).toBe(false);
        const links = () => [...t.w.document.querySelectorAll('#lk-users-list a')].map((a) => [a.getAttribute('href'), a.textContent]);
        // 口が返すのは自分のオリジンの絶対 URL (publicPeopleOf の PUBLIC_ORIGIN/<名前>/)。E2E reads-979 で相対だけを通して一覧が空になったのを直した
        expect(links()).toEqual([[`${ORIGIN}/reader/`, '読む人'], [`${ORIGIN}/bob/`, 'ボブ']]);
        expect(t.$('#lk-users-list img').getAttribute('src')).toBe(`${ORIGIN}/reader/avatar-abcdef12.png`);
        expect(t.$('#lk-nameless').textContent).toBe(LIKE_NAMELESS_TEXT(1));
        expect(t.$('#lk-users-more').hidden).toBe(false);
        t.$('#lk-users-more').click(); await settle();
        expect(links().map((l) => l[1])).toEqual(['読む人', 'ボブ', '三人目']);
        expect(t.$('#lk-users-more').hidden).toBe(true);
    });

    it('外の URL・形の違う行は出さない。誰も居なければ欄を出さない', async () => {
        const t = await bootLike((u) => (u.includes('/stars/users') ? [200, { users: [{ name: 'x', url: 'https://evil.example/' }], nameless: 0, next: null }] : [200, { count: 0 }]));
        expect(t.w.document.querySelectorAll('#lk-users-list a')).toHaveLength(0);
        expect(t.$('#lk-users').hidden).toBe(true);
    });
});

describe('約束の文 (ハヘロのページの問1 の表が正)', () => {
    it('/like の説明・privacy のスキの行と使う目的・問2A の1行・ブックマークは管理画面', async () => {
        const like = await (await fetchCdn('/like?a=alice/AAAAAAAAA1')).text();
        expect(like).toContain(LIKE_PUBLIC_TEXT);
        expect(LIKE_PUBLIC_TEXT).toBe('付けた人の名前は誰でも見られ、外すと消えます。');
        expect(like).not.toContain('誰が付けたかは出ません');
        const pv = readFileSync(new URL('../../legal/privacy.html', import.meta.url), 'utf8');
        expect(pv).toContain('記事のページには、スキの数と、付けた方の名前とアイコン（URL の名前を持つ方だけ）を表示します。スキを外すと表示から消えます。');
        expect(pv).toContain('あなたのページに、スキを付けた記事を表示します。');
        expect(pv).toContain('<li>記事に付いたスキの数と、付けた方を、記事のページに表示するため</li>');
        expect(pv).toContain('ブックマークした記事の一覧は、管理画面で本人にだけ表示します。');
        expect(pv).not.toContain('誰が付けたかは表示しません');
    });
});

describe('利用者のページの「スキした記事」 (配信の道を通す・USER_PAGE_FROM_HUB=1)', () => {
    it('名前を出せる人には欄が出る (記事0本の人)・?likes= の続きは別の写し・名前の無い人の rec は今どおり 404', async () => {
        const { makeSqliteD1 } = await import('./helpers/sqlite-d1.js');
        const DB = makeSqliteD1();
        const now = Date.now();
        DB._db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, bio, links, texts_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,1)`).run('ureader', '読む人', '', 'active', '', '[]', 5);
        const ins = DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status, published_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
        const star = DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', ?, 'ureader', ?)");
        for (let i = 0; i < 23; i++) {
            const id = String(i).padStart(10, 'B');
            ins.run('b' + i, 'ubob', `${ORIGIN}/bob/${id}/`, `bob の記事${i}`, '', now, now, id, 'active', now);
            star.run(`sb/${id}`, now + i);
        }
        const kv = { 'uname:reader': { uid: 'ureader', siteId: 'sr' }, 'uid:ureader': { siteId: 'sr', username: 'reader' } };
        const keys = [];
        globalThis.caches = { default: { async match(r) { keys.push(r.url); return null; }, async put() {} } };
        const e = env({ DB, USER_PAGE_FROM_HUB: '1', KV: { async get(k) { return kv[k] ?? null; } }, BUCKET: { async get() { return null; }, async head() { return null; }, async list() { return { objects: [], truncated: false }; } } });
        const get = (p) => worker.fetch(new Request(ORIGIN + p), e, ctx);
        const r1 = await get('/reader/');
        expect(r1.status).toBe(200);
        const h1 = await r1.text();
        expect(h1).toContain(`<h2 class="up-count" id="liked">${USER_PAGE_LIKED_TITLE} 23本</h2>`);
        expect((h1.match(/<li class="card">/g) || []).length).toBe(20);   // 20本ずつ (記事0本の人＝札はスキした記事だけ)
        expect(h1).toContain('<a href="?likes=20#liked">もっと見る</a>');
        expect(h1).toContain('bob の記事22');   // 新しい順
        const r2 = await get('/reader/?likes=20');
        const h2 = await r2.text();
        expect(h2).toContain('bob の記事0');
        expect(h2).not.toContain('もっと見る');
        expect(keys).toEqual([`${ORIGIN}/reader/`, `${ORIGIN}/reader/?likes=20`]);
        expect((await get('/nobody/')).status).toBe(404);
    });
});
