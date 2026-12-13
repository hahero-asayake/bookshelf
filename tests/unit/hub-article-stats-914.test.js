// @vitest-environment node
// イシュー#914: 書いた人向けの閲覧数の口 GET /community/me/article-stats と、退会で閲覧数を消す所。
// hub の fetch を通す (経路を通す)。D1 は community-schema.sql から作る実 SQLite。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';
import { jstDay } from '../../cf-worker/view-count.js';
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
function makeR2() {
    const store = new Map();
    return {
        store,
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: 1 }; },
        async head(k) { return store.has(k) ? { size: 1 } : null; },
        async put(k, body) { store.set(k, body); return { httpEtag: '"e"' }; },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: 1 })), truncated: false }; }
    };
}

let env, DB;
beforeEach(() => {
    DB = makeSqliteD1();
    env = {
        DB, BUCKET: makeR2(), HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600',
        KV: makeKV({
            'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'usage:ualice': '0',
            'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'site:sa': 'ualice',
            'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
            'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'site:sb': 'ubob'
        })
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = Date.now();
    const ins = DB._db.prepare('INSERT INTO article_views (site_id, public_id, views, first_at, last_at) VALUES (?,?,?,?,?)');
    ins.run('sa', 'AAAAAAAAA1', 45, now - 9e8, now);
    ins.run('sa', 'AAAAAAAAA2', 3, now - 9e8, now - 9e8);
    ins.run('sb', 'BBBBBBBBB1', 99, now, now);
    const d = DB._db.prepare('INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES (?,?,?,?)');
    d.run('sa', 'AAAAAAAAA1', jstDay(now), 3);
    d.run('sa', 'AAAAAAAAA1', jstDay(now - 3 * 86400000), 9);
    d.run('sa', 'AAAAAAAAA1', jstDay(now - 10 * 86400000), 30);
    d.run('sb', 'BBBBBBBBB1', jstDay(now), 99);
    d.run('*', '*', jstDay(now), 102);
});
afterEach(() => { vi.restoreAllMocks(); });

const call = async (path, method, key) => {
    const pending = [];
    const res = await worker.fetch(new Request('https://hub.example' + path, {
        method, headers: key ? { Authorization: `Bearer ${key}` } : {}
    }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
};

describe('GET /community/me/article-stats', () => {
    it('鍵なしは 401', async () => {
        expect((await call('/community/me/article-stats', 'GET')).status).toBe(401);
    });

    it('自分の site_id の行だけ返る。today と last7 を足す。uid・site_id は返さない', async () => {
        const res = await call('/community/me/article-stats', 'GET', 'hk_aaaaaa');
        expect(res.status).toBe(200);
        const body = await res.json();
        const byId = Object.fromEntries(body.articles.map(a => [a.publicId, a]));
        expect(Object.keys(byId).sort()).toEqual(['AAAAAAAAA1', 'AAAAAAAAA2']);
        expect(byId.AAAAAAAAA1).toMatchObject({ views: 45, today: 3, last7: 12 });
        expect(byId.AAAAAAAAA2).toMatchObject({ views: 3, today: 0, last7: 0 });
        const text = JSON.stringify(body);
        expect(text).not.toContain('ualice');
        expect(text).not.toContain('"sa"');
        expect(text).not.toContain('BBBBBBBBB1');
    });

    it('D1 が無い時は 503', async () => {
        delete env.DB;
        expect((await call('/community/me/article-stats', 'GET', 'hk_aaaaaa')).status).toBe(503);
    });
});

describe('退会で閲覧数を消す', () => {
    it('自分の site_id の行が2表から消え、他人の行と全体の行は残る', async () => {
        const res = await call('/account', 'DELETE', 'hk_aaaaaa');
        expect(res.status).toBe(200);
        expect(DB.rows("SELECT site_id FROM article_views ORDER BY site_id").map(r => r.site_id)).toEqual(['sb']);
        expect(DB.rows("SELECT DISTINCT site_id FROM article_views_daily ORDER BY site_id").map(r => r.site_id)).toEqual(['*', 'sb']);
    });
});
