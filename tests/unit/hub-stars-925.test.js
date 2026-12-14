// @vitest-environment node
// イシュー#925: 記事のスキの口 PUT /community/stars { articleUrl, on }・GET /community/stars?articleUrl=。
// stars・stats に target_type='article'・target_id='<siteId>/<publicId>' で載る。取り消しでは消えず、退会で消える。
// 既存の POST /community/stars (plugin・site の toggle) は前と同じ。hub の fetch を通す (経路を通す)。
// D1 は community-schema.sql から作る実 SQLite (手書きの偽物は新しい文を解釈できないため使わない)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';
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
const B1 = 'https://bookshelf.asayake.org/bob/BBBBBBBBB1/';
const KEY_A1 = 'sa/AAAAAAAAA1';
let env, DB;
beforeEach(() => {
    DB = makeSqliteD1();
    env = {
        DB, HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600',
        BUCKET: makeR2(['sites/sa/AAAAAAAAA1/index.html', 'sites/sb/BBBBBBBBB1/index.html']),
        KV: makeKV({
            'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'usage:ualice': '0',
            'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'uname:oldalice': { uid: 'ualice', siteId: 'sa', movedTo: 'alice' }, 'site:sa': 'ualice',
            'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
            'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'site:sb': 'ubob',
            'key:hk_cccccc': { uid: 'ucarol', siteId: 'sc' }, 'uid:ucarol': { siteId: 'sc', username: 'carol' }, 'usage:ucarol': '0',
            'uname:gone': { tombstone: true, owner: 'x' }
        })
    };
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = Date.now();
    DB._db.prepare('INSERT INTO sites (id, uid, url, title, cover_url, created_at, updated_at, public_id, status) VALUES (?,?,?,?,?,?,?,?,?)')
        .run('i1', 'ualice', A1, '記事いち', '', now, now, 'AAAAAAAAA1', 'active');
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
const put = (key, articleUrl, on) => call('/community/stars', 'PUT', key, { articleUrl, on });
const getStar = (key, articleUrl) => call('/community/stars?articleUrl=' + encodeURIComponent(articleUrl), 'GET', key);
const stars = (type = 'article') => DB.rows('SELECT target_id, uid FROM stars WHERE target_type = ? ORDER BY target_id, uid', type);
const statRow = (id, type = 'article') => DB.rows('SELECT * FROM stats WHERE target_type = ? AND target_id = ?', type, id)[0] || null;

describe('記事のスキの口 (PUT・GET /community/stars)', () => {
    it('鍵なしの PUT は 401 で行が増えない。鍵なしの GET は 200 で count と on:false', async () => {
        expect((await put(null, A1, true)).status).toBe(401);
        expect(stars()).toEqual([]);
        const r = await getStar(null, A1);
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ count: 0, on: false });
    });

    it('付ける→ count 1・on true。鍵つき GET は on true・鍵なしは count 1 で on false。外すと 0 で stats の行も無い', async () => {
        expect(await (await put('hk_bbbbbb', A1, true)).json()).toEqual({ ok: true, on: true, count: 1 });
        expect(stars()).toEqual([{ target_id: KEY_A1, uid: 'ubob' }]);
        expect(statRow(KEY_A1).star_count).toBe(1);
        expect(await (await getStar('hk_bbbbbb', A1)).json()).toEqual({ count: 1, on: true });
        expect(await (await getStar(null, A1)).json()).toEqual({ count: 1, on: false });
        expect(await (await getStar('hk_aaaaaa', A1)).json()).toEqual({ count: 1, on: false });
        expect(await (await put('hk_bbbbbb', A1, false)).json()).toEqual({ ok: true, on: false, count: 0 });
        expect(stars()).toEqual([]);
        expect(statRow(KEY_A1)).toBeNull();
    });

    it('2回付けても1行・count 1。2回外しても 0 (負にならない)', async () => {
        await put('hk_bbbbbb', A1, true);
        expect(await (await put('hk_bbbbbb', A1, true)).json()).toEqual({ ok: true, on: true, count: 1 });
        expect(stars()).toHaveLength(1);
        await put('hk_bbbbbb', A1, false);
        expect(await (await put('hk_bbbbbb', A1, false)).json()).toEqual({ ok: true, on: false, count: 0 });
        expect(statRow(KEY_A1)).toBeNull();
    });

    it('2人が付けて 2・1人が外して 1。同じ人の2本同時・2人同時でも行数と star_count が同じ', async () => {
        await Promise.all([put('hk_bbbbbb', A1, true), put('hk_bbbbbb', A1, true)]);
        expect(stars()).toHaveLength(1);
        expect(statRow(KEY_A1).star_count).toBe(1);
        await Promise.all([put('hk_cccccc', A1, true), put('hk_aaaaaa', A1, true)]);
        expect(stars()).toHaveLength(3);
        expect(statRow(KEY_A1).star_count).toBe(3);
        expect(await (await put('hk_cccccc', A1, false)).json()).toEqual({ ok: true, on: false, count: 2 });
        expect(statRow(KEY_A1).star_count).toBe(stars().length);
    });

    it('自分の記事にも付き、数に入る', async () => {
        expect(await (await put('hk_aaaaaa', A1, true)).json()).toEqual({ ok: true, on: true, count: 1 });
    });

    it('改名前の URL も同じ鍵に付く。墓標・無い名前・形の違う URL は 404・on 無しは 400・R2 に無い記事は on:true が 404 で on:false は 200', async () => {
        await put('hk_bbbbbb', 'https://bookshelf.asayake.org/oldalice/AAAAAAAAA1/', true);
        expect(stars()).toEqual([{ target_id: KEY_A1, uid: 'ubob' }]);
        expect(await (await getStar(null, 'https://bookshelf.asayake.org/oldalice/AAAAAAAAA1/')).json()).toEqual({ count: 1, on: false });
        for (const u of ['https://bookshelf.asayake.org/gone/AAAAAAAAA1/', 'https://bookshelf.asayake.org/nobody/AAAAAAAAA1/',
            'https://evil.example/alice/AAAAAAAAA1/', 'https://bookshelf.asayake.org/alice/AAAAAAAAA1', 'x']) {
            expect((await put('hk_bbbbbb', u, true)).status).toBe(404);
            expect((await getStar(null, u)).status).toBe(404);
        }
        expect((await call('/community/stars', 'PUT', 'hk_bbbbbb', { articleUrl: A1 })).status).toBe(400);
        expect((await call('/community/stars', 'PUT', 'hk_bbbbbb', { articleUrl: A1, on: 'yes' })).status).toBe(400);
        const missing = 'https://bookshelf.asayake.org/alice/ZZZZZZZZZ9/';
        expect((await put('hk_bbbbbb', missing, true)).status).toBe(404);
        expect((await put('hk_bbbbbb', missing, false)).status).toBe(200);
        expect(stars()).toHaveLength(1);
    });

    it('応答に uid・siteId が出ない', async () => {
        const t1 = JSON.stringify(await (await put('hk_bbbbbb', A1, true)).json());
        const t2 = JSON.stringify(await (await getStar('hk_bbbbbb', A1)).json());
        for (const s of ['ubob', 'ualice', '"sa"', 'sa/']) { expect(t1).not.toContain(s); expect(t2).not.toContain(s); }
    });

    it('PUT は書き込みの制限 (enforceWriteLimit) を通り、GET は通らない', async () => {
        const src = (await import('node:fs')).readFileSync(new URL('../../cf-worker/asayake-hub.js', import.meta.url), 'utf8');
        const body = (name) => src.slice(src.indexOf(`async function ${name}(`), src.indexOf('\n}\n', src.indexOf(`async function ${name}(`)));
        expect(body('handleArticleStarPut')).toContain('enforceWriteLimit');
        expect(body('handleArticleStarGet')).not.toContain('enforceWriteLimit');
        expect(body('handleArticleStarPut')).not.toContain('bumpStat');
    });
});

describe('取り消しと退会', () => {
    it('記事の取り消し (/publish の deletes) の後もスキの行は残る。site の行は今までどおり消える', async () => {
        await put('hk_bbbbbb', A1, true);
        DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('site','i1','ubob',1)").run();
        DB._db.prepare("INSERT INTO stats (target_type, target_id, star_count) VALUES ('site','i1',1)").run();
        const res = await call('/publish', 'POST', 'hk_aaaaaa', { affiliateTag: '', deleteMissing: false, files: [], deletes: ['AAAAAAAAA1'] });
        expect(res.status).toBe(200);
        expect(DB.rows("SELECT id FROM sites WHERE id = 'i1'")).toEqual([]);    // 取り消しの文が流れた
        expect(stars('site')).toEqual([]);
        expect(statRow('i1', 'site')).toBeNull();
        expect(stars()).toEqual([{ target_id: KEY_A1, uid: 'ubob' }]);
        expect(statRow(KEY_A1).star_count).toBe(1);
    });

    it('退会：自分が付けた行が消え相手の数が1減る (0 なら行ごと消える)・自分の記事の行と集計が消える・前だけ同じ別の site と他人の記事の行は残る', async () => {
        await put('hk_bbbbbb', A1, true);          // bob → alice の記事
        await put('hk_cccccc', A1, true);          // carol → alice の記事
        await put('hk_aaaaaa', B1, true);          // alice → bob の記事 (alice だけ)
        await put('hk_cccccc', B1, true);          // carol → bob の記事
        // 前だけ同じ別の site (sa と sab)・plugin の行
        DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article','sab/CCCCCCCCC1','ubob',1)").run();
        DB._db.prepare("INSERT INTO stats (target_type, target_id, star_count) VALUES ('article','sab/CCCCCCCCC1',1)").run();
        DB._db.prepare("INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article','sc/DDDDDDDDD1','ualice',1)").run();
        DB._db.prepare("INSERT INTO stats (target_type, target_id, star_count) VALUES ('article','sc/DDDDDDDDD1',1)").run();
        expect(statRow('sb/BBBBBBBBB1').star_count).toBe(2);
        const res = await call('/account', 'DELETE', 'hk_aaaaaa');
        expect(res.status).toBeLessThan(300);
        expect(stars()).toEqual([
            { target_id: 'sab/CCCCCCCCC1', uid: 'ubob' },
            { target_id: 'sb/BBBBBBBBB1', uid: 'ucarol' }
        ]);
        expect(statRow(KEY_A1)).toBeNull();
        expect(statRow('sb/BBBBBBBBB1').star_count).toBe(1);
        expect(statRow('sab/CCCCCCCCC1').star_count).toBe(1);
        expect(statRow('sc/DDDDDDDDD1')).toBeNull();     // alice だけが付けていた → 0 → 行ごと消える
    });
});

describe('既存の POST /community/stars (plugin・site の toggle) は前と同じ', () => {
    it('plugin の toggle は { ok, starred, starCount } を返し、押し直しで反転する', async () => {
        const body = { targetType: 'plugin', targetId: 'p1' };
        expect(await (await call('/community/stars', 'POST', 'hk_bbbbbb', body)).json()).toEqual({ ok: true, starred: true, starCount: 1 });
        expect(await (await call('/community/stars', 'POST', 'hk_cccccc', body)).json()).toEqual({ ok: true, starred: true, starCount: 2 });
        expect(await (await call('/community/stars', 'POST', 'hk_bbbbbb', body)).json()).toEqual({ ok: true, starred: false, starCount: 1 });
        expect((await call('/community/stars', 'POST', null, body)).status).toBe(401);
    });

    it("POST に 'article' を送ると今までどおり 400", async () => {
        expect((await call('/community/stars', 'POST', 'hk_bbbbbb', { targetType: 'article', targetId: KEY_A1 })).status).toBe(400);
        expect(stars()).toEqual([]);
    });

    it('me/stars は種類つきで返る (article の行が混ざっても種類と id の組で区別できる)', async () => {
        await call('/community/stars', 'POST', 'hk_bbbbbb', { targetType: 'plugin', targetId: 'p1' });
        await put('hk_bbbbbb', A1, true);
        const b = await (await call('/community/me/stars', 'GET', 'hk_bbbbbb')).json();
        const pairs = (b.stars || []).map(s => `${s.target_type}:${s.target_id}`).sort();
        expect(pairs).toEqual([`article:${KEY_A1}`, 'plugin:p1']);
    });
});
