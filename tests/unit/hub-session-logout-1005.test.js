// @vitest-environment node
// POST /session/logout (イシュー#1005)。読む場の鍵は localStorage に残る (開き直しても保つ) ので、ログアウトではハブ側の鍵も消す。
// 消すのは呼んだ鍵自身の key:<鍵> と ukey:<uid>:<鍵> だけ。同じ人の他の鍵 (アプリ等) は効いたまま。2回呼んでも 204。
// 経路を通す形: default export の fetch ハンドラ (ルーティング・cors・エラー正規化込み) を叩く。
import { describe, it, expect } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
    };
}
const A = 'hk_' + 'a'.repeat(32), B = 'hk_' + 'b'.repeat(32);
function setup() {
    const KV = makeKV({
        'uid:u1': { createdAt: 1 },
        [`key:${A}`]: { uid: 'u1', siteId: 's1', createdAt: 2 },
        [`ukey:u1:${A}`]: '1',
        [`key:${B}`]: { uid: 'u1', siteId: 's1', createdAt: 2 },
        [`ukey:u1:${B}`]: '1'
    });
    const env = { KV, APP_ORIGIN: 'https://bookshelf.asayake.org' };
    const call = (path, key, method = 'POST') => worker.fetch(new Request(`https://hub.test${path}`, {
        method, headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), Origin: 'https://bookshelf.asayake.org' }
    }), env, {});
    return { KV, call };
}

describe('POST /session/logout (#1005)', () => {
    it('呼んだ鍵の key: と ukey: だけが消え、同じ人の他の鍵は残る', async () => {
        const { KV, call } = setup();
        const r = await call('/session/logout', A);
        expect(r.status).toBe(204);
        expect(r.headers.get('Access-Control-Allow-Origin')).toBe('https://bookshelf.asayake.org');
        expect(KV.store.has(`key:${A}`)).toBe(false);
        expect(KV.store.has(`ukey:u1:${A}`)).toBe(false);
        expect(KV.store.has(`key:${B}`)).toBe(true);
        expect(KV.store.has(`ukey:u1:${B}`)).toBe(true);
        expect(KV.store.has('uid:u1')).toBe(true);
    });

    it('消した鍵は 401・他の鍵は認証を通る (/usage)', async () => {
        const { call } = setup();
        await call('/session/logout', A);
        expect((await call('/usage', A, 'GET')).status).toBe(401);
        expect((await call('/usage', B, 'GET')).status).not.toBe(401);
    });

    it('同じ鍵で2回呼んでも 204・知らない鍵でも 204。鍵の形でない・無い時は 401', async () => {
        const { KV, call } = setup();
        expect((await call('/session/logout', A)).status).toBe(204);
        expect((await call('/session/logout', A)).status).toBe(204);
        expect((await call('/session/logout', 'hk_' + 'c'.repeat(32))).status).toBe(204);
        expect((await call('/session/logout', '')).status).toBe(401);
        expect((await call('/session/logout', 'xyz')).status).toBe(401);
        expect(KV.store.has(`key:${B}`)).toBe(true);
    });
});
