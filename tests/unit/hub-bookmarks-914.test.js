// @vitest-environment node
// イシュー#914: ブックマークの口 PUT /community/bookmarks・GET /community/me/bookmarks と、
// 書いた人向けの数 (article-stats の bookmarks)・退会で消す所。hub の fetch を通す (経路を通す)。
// D1 は community-schema.sql から作る実 SQLite。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';
import { readFileSync } from 'node:fs';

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
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: 1 }; },
        async head(k) { return store.has(k) ? { size: 1 } : null; },
        async put(k, body) { store.set(k, body); return { httpEtag: '"e"' }; },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: 1 })), truncated: false }; }
    };
}

const A1 = 'https://bookshelf.asayake.org/alice/AAAAAAAAA1/';
const A2 = 'https://bookshelf.asayake.org/alice/AAAAAAAAA2/';
let env, DB;
beforeEach(() => {
    DB = makeSqliteD1();
    env = {
        DB, HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600',
        BUCKET: makeR2(['sites/sa/AAAAAAAAA1/index.html', 'sites/sa/AAAAAAAAA2/index.html', 'sites/sb/BBBBBBBBB1/index.html']),
        KV: makeKV({
            'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'usage:ualice': '0',
            'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'uname:oldalice': { uid: 'ualice', siteId: 'sa', movedTo: 'alice' }, 'site:sa': 'ualice',
            'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
            'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'site:sb': 'ubob',
            'uname:gone': { tombstone: true, owner: 'x' }
        })
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = Date.now();
    const ins = DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?,?)');
    ins.run('i1', 'ualice', A1, '記事いち', 'https://example.com/1.png', now, now, 'AAAAAAAAA1', 'active');
    ins.run('i2', 'ualice', A2, '隠された記事', '', now, now, 'AAAAAAAAA2', 'hidden');
    DB._db.prepare('INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES (?,?,?,?)').run('ualice', 'アリス', now, now);
});
afterEach(() => { vi.restoreAllMocks(); });

const call = async (path, method, key, body) => {
    const pending = [];
    const headers = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await worker.fetch(new Request('https://hub.example' + path, {
        method, headers, body: body ? JSON.stringify(body) : undefined
    }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
};
const put = (key, articleUrl, on) => call('/community/bookmarks', 'PUT', key, { articleUrl, on });
const list = async (key) => (await (await call('/community/me/bookmarks', 'GET', key)).json()).bookmarks;
const rows = () => DB._db.prepare('SELECT * FROM bookmarks').all();

describe('ブックマークの口', () => {
    it('鍵なしは 401 (付ける・一覧とも)', async () => {
        expect((await put(null, A1, true)).status).toBe(401);
        expect((await call('/community/me/bookmarks', 'GET')).status).toBe(401);
    });

    it('付ける→一覧に出る→外す→消える。2回付けても1行 (冪等)', async () => {
        expect((await put('hk_bbbbbb', A1, true)).status).toBe(200);
        expect(await (await put('hk_bbbbbb', A1, true)).json()).toEqual({ ok: true, on: true });
        expect(rows()).toHaveLength(1);
        const l = await list('hk_bbbbbb');
        expect(l).toHaveLength(1);
        expect(l[0]).toMatchObject({ url: A1, title: '記事いち', coverUrl: 'https://example.com/1.png', author: 'アリス' });
        const text = JSON.stringify(l);
        for (const s of ['ualice', 'ubob', '"sa"', 'owner']) expect(text).not.toContain(s);
        expect(await (await put('hk_bbbbbb', A1, false)).json()).toEqual({ ok: true, on: false });
        expect((await put('hk_bbbbbb', A1, false)).status).toBe(200);
        expect(await list('hk_bbbbbb')).toEqual([]);
        expect(rows()).toHaveLength(0);
    });

    it('他人の一覧は読めない (自分の付けた分だけが返る)', async () => {
        await put('hk_bbbbbb', A1, true);
        expect(await list('hk_aaaaaa')).toEqual([]);
    });

    it('隠された記事は一覧に出さない', async () => {
        await put('hk_bbbbbb', A2, true);
        expect(rows()).toHaveLength(1);
        expect(await list('hk_bbbbbb')).toEqual([]);
    });

    it('改名前の URL は今の名前に付く。墓標・無い名前・R2 に無い記事・形の違う URL は 404', async () => {
        expect((await put('hk_bbbbbb', 'https://bookshelf.asayake.org/oldalice/AAAAAAAAA1/', true)).status).toBe(200);
        expect(rows()[0].url).toBe(A1);
        expect((await put('hk_bbbbbb', 'https://bookshelf.asayake.org/gone/AAAAAAAAA1/', true)).status).toBe(404);
        expect((await put('hk_bbbbbb', 'https://bookshelf.asayake.org/nobody/AAAAAAAAA1/', true)).status).toBe(404);
        expect((await put('hk_bbbbbb', 'https://bookshelf.asayake.org/alice/ZZZZZZZZZ9/', true)).status).toBe(404);
        expect((await put('hk_bbbbbb', 'https://evil.example/alice/AAAAAAAAA1/', true)).status).toBe(404);
        expect((await call('/community/bookmarks', 'PUT', 'hk_bbbbbb', { articleUrl: A1 })).status).toBe(400);
        expect(rows()).toHaveLength(1);
    });

    it('書いた人向けの数: 他人が付けた分だけ数える (自分で付けた分は数えない)', async () => {
        await put('hk_bbbbbb', A1, true);
        await put('hk_aaaaaa', A1, true);
        const body = await (await call('/community/me/article-stats', 'GET', 'hk_aaaaaa')).json();
        const a = body.articles.find(x => x.publicId === 'AAAAAAAAA1');
        expect(a).toMatchObject({ bookmarks: 1, views: 0 });
        expect(JSON.stringify(body)).not.toContain('ubob');
    });

    it('退会で、自分が付けた行と自分の記事に付いた行が消える', async () => {
        await put('hk_bbbbbb', A1, true);     // bob → alice の記事
        await put('hk_aaaaaa', 'https://bookshelf.asayake.org/bob/BBBBBBBBB1/', true);  // alice → bob の記事
        DB._db.prepare("INSERT INTO bookmarks (uid, site_id, public_id, owner_uid, url, created_at) VALUES ('ucarol','sb','BBBBBBBBB1','ubob','u',1)").run();
        expect(rows()).toHaveLength(3);
        const res = await call('/account', 'DELETE', 'hk_aaaaaa');
        expect(res.status).toBeLessThan(300);
        expect(rows().map(r => r.uid)).toEqual(['ucarol']);
    });
});

describe('0007_bookmarks.sql と community-schema.sql', () => {
    it('表と索引の文が同じ (単体の D1 は schema から作るため、本番に当てる文とずれない)', () => {
        const mig = readFileSync(new URL('../../cf-worker/migrations/0007_bookmarks.sql', import.meta.url), 'utf8');
        const schema = readFileSync(new URL('../../cf-worker/community-schema.sql', import.meta.url), 'utf8');
        const stmts = mig.split('\n').filter(l => !l.startsWith('--')).join('\n').split(';').map(x => x.trim()).filter(Boolean);
        expect(stmts).toHaveLength(2);
        for (const st of stmts) expect(schema).toContain(st);
        for (const st of stmts) expect(st).toMatch(/IF NOT EXISTS/);
    });
});
