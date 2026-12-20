// @vitest-environment node
// イシュー#979: スキした人の口 GET /community/stars/users・本人のスキの口 GET /community/me/likes・記事0本の人の通報。
// 名前を出す判定は user-page.js publicPeopleOf (配信の userPageRecState と同じ)。hub の fetch を通す (経路を通す)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';
import { likedArticlesOf } from '../../cf-worker/user-page.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}
function makeR2(keys = []) {
    const store = new Map(keys.map(k => [k, 'x']));
    return {
        store,
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: 1, httpEtag: '"e"', async text() { return String(v); } }; },
        async head(k) { return store.has(k) ? { size: 1 } : null; },
        async put(k, body) { store.set(k, body); return { httpEtag: '"e"' }; },
        async delete(k) { for (const x of [].concat(k)) store.delete(x); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: 1 })), truncated: false }; }
    };
}

const A1 = 'https://bookshelf.asayake.org/alice/AAAAAAAAA1/';
const A2 = 'https://bookshelf.asayake.org/alice/AAAAAAAAA2/';
const KEY_A1 = 'sa/AAAAAAAAA1';
let env, DB, cacheStore, matched;
beforeEach(() => {
    DB = makeSqliteD1();
    const kv = {
        'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'usage:ualice': '0', 'uid:ualice': { siteId: 'sa', username: 'alice' },
        'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'site:sa': 'ualice',
        // 名前を出せる読む人 (記事0本・R2 に何も無い)
        'key:hk_eeeeee': { uid: 'ureader', siteId: 'sr' }, 'usage:ureader': '0', 'uid:ureader': { siteId: 'sr', username: 'reader' }, 'uname:reader': { uid: 'ureader', siteId: 'sr' },
        // 名前の無い人
        'key:hk_noname': { uid: 'unoname', siteId: 'sn' }, 'uid:unoname': { siteId: 'sn' },
        // 一覧に出さない印
        'uid:uunl': { siteId: 'su', username: 'unl' }, 'uname:unl': { uid: 'uunl', siteId: 'su', unlisted: true },
        // 運営の非表示 (profiles.status=hidden)
        'uid:uhid': { siteId: 'sh', username: 'hid' }, 'uname:hid': { uid: 'uhid', siteId: 'sh' },
        // 停止
        'uid:usus': { siteId: 'ss', username: 'sus' }, 'uname:sus': { uid: 'usus', siteId: 'ss' }, 'report:ss': { status: 'suspended' },
        // 退会 (名前は墓標)
        'uid:ugone': { siteId: 'sg', username: 'gone' }, 'uname:gone': { tombstone: true, owner: 'x' },
    };
    env = { DB, HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600', BUCKET: makeR2(['sites/sa/AAAAAAAAA1/index.html', 'sites/sa/AAAAAAAAA2/index.html']), KV: makeKV(kv) };
    cacheStore = new Map(); matched = [];
    globalThis.caches = { default: {
        async match(req) { matched.push(req.url); const r = cacheStore.get(req.url); return r ? r.clone() : null; },
        async put(req, res) { cacheStore.set(req.url, res.clone()); }
    } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = Date.now();
    const ins = DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?,?)');
    ins.run('i1', 'ualice', A1, '記事いち', '', now, now, 'AAAAAAAAA1', 'active');
    ins.run('i2', 'ualice', A2, '記事に', '', now, now, 'AAAAAAAAA2', 'active');
    const prof = DB._db.prepare('INSERT INTO profiles (uid, display_name, avatar_v, status, report_count, created_at, updated_at, bio, links, texts_at) VALUES (?,?,?,?,0,?,?,\'\',\'[]\',0)');
    prof.run('ureader', '読む人', 'abcdef12', 'active', now, now);
    prof.run('uhid', '隠れた人', '', 'hidden', now, now);
});
afterEach(() => { vi.restoreAllMocks(); });

const call = async (path, method = 'GET', key = null, body) => {
    const pending = [];
    const headers = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await worker.fetch(new Request('https://hub.example' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
};
const addStar = (uid, target, at) => DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', ?, ?, ?)").run(target, uid, at);
const users = (articleUrl, cursor = '') => call('/community/stars/users?articleUrl=' + encodeURIComponent(articleUrl) + (cursor ? '&cursor=' + cursor : ''));

describe('GET /community/stars/users (スキした人)', () => {
    it('名前を出せる人だけ users に・名前の無い人と unlisted・非表示・停止・退会は nameless に数だけ。uid の字が無い', async () => {
        addStar('ureader', KEY_A1, 100);
        for (const [i, u] of ['unoname', 'uunl', 'uhid', 'usus', 'ugone'].entries()) addStar(u, KEY_A1, 10 + i);
        const r = await users(A1);
        expect(r.status).toBe(200);
        const text = await r.text();
        const body = JSON.parse(text);
        expect(body.users).toEqual([{ name: '読む人', url: 'https://bookshelf.asayake.org/reader/', avatar: 'https://bookshelf.asayake.org/reader/avatar-abcdef12.png' }]);
        expect(body.nameless).toBe(5);
        expect(body.next).toBe(null);
        for (const u of ['ureader', 'unoname', 'uunl', 'uhid', 'usus', 'ugone']) expect(text).not.toContain(u);
    });

    it('新しい順・20人ずつ・next で続き・2回目は Cache から', async () => {
        const kvPut = [];
        for (let i = 0; i < 25; i++) {
            const uid = `ur${String(i).padStart(2, '0')}`;
            kvPut.push([`uid:${uid}`, { siteId: `s${i}`, username: `reader${i}` }], [`uname:reader${i}`, { uid, siteId: `s${i}` }]);
            addStar(uid, KEY_A1, 1000 + i);
        }
        for (const [k, v] of kvPut) await env.KV.put(k, JSON.stringify(v));
        const r1 = await (await users(A1)).json();
        expect(r1.users.length).toBe(20);
        expect(r1.users[0].url).toBe('https://bookshelf.asayake.org/reader24/');
        expect(r1.users[19].url).toBe('https://bookshelf.asayake.org/reader5/');
        expect(r1.users[0].name).toBe('reader24');   // profiles の行が無い人は URL の名前
        expect(r1.next).toBe('20');
        const r2 = await (await users(A1, r1.next)).json();
        expect(r2.users.map(u => u.url)).toEqual([4, 3, 2, 1, 0].map(i => `https://bookshelf.asayake.org/reader${i}/`));
        expect(r2.next).toBe(null);
        // 2回目は写しを返す (D1 を読まない)
        const spy = vi.spyOn(DB, 'prepare');
        const again = await users(A1);
        expect(again.status).toBe(200);
        expect(again.headers.get('Cache-Control')).toBe('public, max-age=60');
        expect((await again.json()).users.length).toBe(20);
        expect(spy).not.toHaveBeenCalled();
    });

    it('公開中でない記事・無い記事は 404・cursor の形が違えば 400', async () => {
        DB._db.prepare("INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES ('ualice', 'AAAAAAAAA2', 'private', 1)").run();
        expect((await users(A2)).status).toBe(404);
        expect((await users('https://bookshelf.asayake.org/nobody/AAAAAAAAA9/')).status).toBe(404);
        expect((await users(A1, 'abc')).status).toBe(400);
    });

    it('今の GET /community/stars の { count, on } は変わらない', async () => {
        addStar('ureader', KEY_A1, 1);
        DB._db.prepare("INSERT INTO stats (target_type, target_id, star_count, install_count, view_count, comment_count) VALUES ('article', ?, 1, 0, 0, 0)").run(KEY_A1);
        expect(await (await call('/community/stars?articleUrl=' + encodeURIComponent(A1), 'GET', 'hk_eeeeee')).json()).toEqual({ count: 1, on: true });
    });
});

describe('GET /community/me/likes (本人のスキ)', () => {
    it('鍵なしは 401。本人のスキだけを新しい順・公開中の記事だけ・uid を返さない', async () => {
        expect((await call('/community/me/likes')).status).toBe(401);
        addStar('ureader', KEY_A1, 100);
        addStar('ureader', 'sa/AAAAAAAAA2', 200);
        addStar('unoname', KEY_A1, 300);
        let r = await call('/community/me/likes', 'GET', 'hk_eeeeee');
        let text = await r.text();
        expect(JSON.parse(text).likes.map(l => l.url)).toEqual([A2, A1]);
        expect(text).not.toContain('ureader');
        DB._db.prepare("INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES ('ualice', 'AAAAAAAAA2', 'private', 1)").run();
        r = await call('/community/me/likes', 'GET', 'hk_eeeeee');
        expect((await r.json()).likes.map(l => l.url)).toEqual([A1]);
    });
});

describe('likedArticlesOf (利用者のページの「スキした記事」・次の step で呼ぶ)', () => {
    it('新しい順に20本ずつ・公開中だけ・next', async () => {
        const ins = DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?,?)');
        for (let i = 0; i < 22; i++) {
            const pid = `PPPPPPPP${String(i).padStart(2, '0')}`;
            ins.run(`p${i}`, 'ualice', `https://bookshelf.asayake.org/alice/${pid}/`, `題${i}`, '', 1, 1, pid, 'active');
            addStar('ureader', `sa/${pid}`, 500 + i);
        }
        DB._db.prepare("UPDATE sites SET hidden = 1 WHERE public_id = 'PPPPPPPP21'").run();
        const p1 = await likedArticlesOf(env, 'ureader');
        expect(p1.articles.length).toBe(20);
        expect(p1.articles[0].public_id).toBe('PPPPPPPP20');
        expect(p1.next).toBe('20');
        const p2 = await likedArticlesOf(env, 'ureader', { cursor: p1.next });
        expect(p2.articles.map(a => a.public_id)).toEqual(['PPPPPPPP00']);
        expect(p2.next).toBe(null);
    });
});

describe('記事0本の人の通報 (G9)', () => {
    const report = (articleUrl) => call('/community/report', 'POST', 'hk_aaaaaa', { articleUrl, category: 'other', reason: 'テスト' });
    const rows = () => DB._db.prepare('SELECT target_type, target_id FROM reports ORDER BY created_at').all();
    it('記事0本・R2 に何も無い人のページも通報の対象になる。退会・停止の人は今どおり対象外', async () => {
        globalThis.fetch = vi.fn(async () => new Response(null, { status: 204 }));
        const r = await report('https://bookshelf.asayake.org/reader/');
        expect(r.status, await r.clone().text()).toBe(200);
        expect(rows()).toEqual([{ target_type: 'profile', target_id: 'ureader' }]);
        expect((await report('https://bookshelf.asayake.org/gone/')).status).toBe(404);
        expect((await report('https://bookshelf.asayake.org/sus/')).status).toBe(404);
    });
});
