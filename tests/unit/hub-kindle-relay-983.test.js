// @vitest-environment node
// Kindle の中継 (/kindle/relay) の置き場を R2 にした (イシュー#983)。
// KV は「無い」も拠点ごとに最長 60 秒控えるため、送る側と待つ側が別の拠点に着くと送った後も届かなかった。
// R2 は書いた直後の読みが新しい＝送った直後の GET で届く。
// 経路を通す形: default export の fetch / scheduled を偽の env (R2・KV) で通す。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker, { KINDLE_RELAY_PREFIX } from '../../cf-worker/asayake-hub.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const ID = '0123abcd-4567-89ab-cdef-0123456789ab';
const ID2 = 'fedcba98-7654-3210-fedc-ba9876543210';

// R2 の偽物。uploaded は「今」の時計 (vi.setSystemTime で動かす) で付ける
function makeR2() {
    const store = new Map();
    const meta = (key, o) => ({ key, size: o.body.length, uploaded: o.uploaded, httpMetadata: o.httpMetadata || {} });
    return {
        store,
        async put(key, value, opts = {}) {
            const body = typeof value === 'string' ? enc(value) : new Uint8Array(await new Response(value).arrayBuffer());
            const o = { body, uploaded: new Date(Date.now()), httpMetadata: opts.httpMetadata };
            store.set(key, o);
            return meta(key, o);
        },
        async get(key) {
            const o = store.get(key); if (!o) return null;
            return { ...meta(key, o), text: async () => dec(o.body) };
        },
        async head(key) { const o = store.get(key); return o ? meta(key, o) : null; },
        async delete(keys) { for (const k of [].concat(keys)) store.delete(k); },
        async list({ prefix = '', cursor, limit = 1000 } = {}) {
            const keys = [...store.keys()].filter(k => k.startsWith(prefix)).sort();
            const start = cursor ? Number(cursor) : 0;
            const page = keys.slice(start, start + limit);
            const truncated = start + limit < keys.length;
            return { objects: page.map(k => meta(k, store.get(k))), truncated, cursor: truncated ? String(start + limit) : undefined, delimitedPrefixes: [] };
        }
    };
}
// KV の偽物。中継が触ったら記録する (⑦)
function makeKV() {
    const touched = [];
    const rec = (op) => async (k) => { touched.push([op, k]); return null; };
    return { touched, get: rec('get'), put: rec('put'), delete: rec('delete'), list: async () => ({ keys: [], list_complete: true }) };
}

let env;
beforeEach(() => {
    env = { BUCKET: makeR2(), KV: makeKV() };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T04:04:00Z'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const send = (body) => worker.fetch(new Request('https://hub.example/kindle/relay', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://read.amazon.co.jp' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
}), env, { waitUntil() {} });
const poll = (id = ID) => worker.fetch(new Request(`https://hub.example/kindle/relay/${id}`, {
    headers: { Origin: 'https://asayake.org' }
}), env, { waitUntil() {} });
const items = async (res) => (await res.json()).items;

describe('Kindle の中継 (R2)', () => {
    it('① 送る前の GET は null、送った直後の次の GET で items が届く (CORS つき)', async () => {
        expect(await items(await poll())).toBeNull();
        const r = await send({ id: ID, items: [{ asin: 'B000000001', title: '本' }] });
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ ok: true });
        expect(r.headers.get('Access-Control-Allow-Origin')).toBe('*');
        const g = await poll();
        expect(g.status).toBe(200);
        expect(g.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(await items(g)).toEqual([{ asin: 'B000000001', title: '本' }]);
        expect([...env.BUCKET.store.keys()]).toEqual([]);
    });

    it('② 受け取った後の 2 回目の GET は null (1 回限り)', async () => {
        await send({ id: ID, items: [{ a: 1 }] });
        expect(await items(await poll())).toEqual([{ a: 1 }]);
        expect(await items(await poll())).toBeNull();
    });

    it('③ 同じ id へ送り直すと、次の GET で新しい方が届く', async () => {
        await send({ id: ID, items: [{ v: 'old' }] });
        await send({ id: ID, items: [{ v: 'new' }] });
        expect(await items(await poll())).toEqual([{ v: 'new' }]);
    });

    it('id の大文字・小文字は同じ物として扱う (置き場は小文字の鍵 kindle-relay/<id>.json)', async () => {
        await send({ id: ID.toUpperCase(), items: [{ a: 1 }] });
        expect([...env.BUCKET.store.keys()]).toEqual([`${KINDLE_RELAY_PREFIX}${ID}.json`]);
        expect(await items(await poll(ID))).toEqual([{ a: 1 }]);
    });

    it('④ 900 秒より古い物は null を返して消える (900 秒ちょうどまでは届く)', async () => {
        await send({ id: ID, items: [{ a: 1 }] });
        await send({ id: ID2, items: [{ b: 2 }] });
        vi.setSystemTime(new Date(Date.now() + 900 * 1000));
        expect(await items(await poll(ID2))).toEqual([{ b: 2 }]);
        vi.setSystemTime(new Date(Date.now() + 1));
        expect(await items(await poll(ID))).toBeNull();
        expect(env.BUCKET.store.size).toBe(0);
    });

    it('⑤ id が不正・items が配列でない・1 万件を超える・壊れた JSON は 400 (CORS つき)、置き場に書かない', async () => {
        const cases = [
            { id: 'not-a-uuid', items: [] },
            { id: ID, items: 'x' },
            { id: ID },
            { items: [] },
            { id: ID, items: new Array(10001).fill(0) },
            '{broken'
        ];
        for (const c of cases) {
            const r = await send(c);
            expect(r.status).toBe(400);
            expect(r.headers.get('Access-Control-Allow-Origin')).toBe('*');
        }
        const g = await poll('not-a-uuid');
        expect(g.status).toBe(400);
        expect(env.BUCKET.store.size).toBe(0);
        // 1 万件ちょうどは受ける
        expect((await send({ id: ID, items: new Array(10000).fill(0) })).status).toBe(200);
    });

    it('⑥ 日次の scheduled の掃除は 900 秒より古い中継の物だけ消し、新しい物と他の置き場には触らない', async () => {
        await env.BUCKET.put('data/ualice/library.json', '{}');
        await env.BUCKET.put('sites/sa/index.html', '<h1>hi</h1>');
        await send({ id: ID, items: [{ old: true }] });
        vi.setSystemTime(new Date(Date.now() + 901 * 1000));
        await send({ id: ID2, items: [{ fresh: true }] });
        // BACKUP の binding が無い＝バックアップは config で落ちるが、掃除はその前に済む (掃除の成否はバックアップと独立)
        await expect(worker.scheduled({ cron: 'test', scheduledTime: Date.now(), type: 'scheduled' }, env, { waitUntil() {} }))
            .rejects.toThrow('backup failed: config');
        expect([...env.BUCKET.store.keys()].sort()).toEqual([
            'data/ualice/library.json', `${KINDLE_RELAY_PREFIX}${ID2}.json`, 'sites/sa/index.html'
        ]);
    });

    it('⑦ 中継は KV を読み書きしない (kindle:relay: を使わない)', async () => {
        await poll();
        await send({ id: ID, items: [{ a: 1 }] });
        await poll();
        await poll();
        expect(env.KV.touched).toEqual([]);
    });
});
