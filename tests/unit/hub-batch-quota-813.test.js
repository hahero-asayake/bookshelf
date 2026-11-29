// まとめ保存 (syncBatch) が容量の上限を超える時 (イシュー#813)。
// 経路を通す形: BookshelfStorage.syncBatch → HubStorageAdapter (js/hub-adapter.js) → fetch →
// 本物の hub worker (cf-worker/asayake-hub.js の fetch ハンドラ) → R2 の模擬 (tests/unit/hub-two-devices.test.js と同じ作り)。
// 直す前は、ハブが上限を超えて書き、アプリ側も 413 を「通信の失敗」として扱っていた。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/storage.js');
await import('../../js/sync-failure.js');
const { HubStorageAdapter, HubQuotaError, SyncFailure } = globalThis;
const BookshelfStorage = window.BookshelfStorage;

const KEY = 'hk_abc123';
const UID = 'u1';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, t) { const v = store.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}

// tests/unit/hub-batch.test.js と同じ R2 の最小模擬 (put({onlyIf}) を本番と同じ意味で評価する)。呼ばれた回数も数える
function makeR2() {
    const store = new Map();
    let seq = 0;
    const counts = { put: 0, get: 0, head: 0 };
    return {
        store, counts,
        async get(k) {
            counts.get++;
            const o = store.get(k);
            return o ? { body: o.body, httpEtag: `"${o.etag}"`, etag: o.etag, size: o.size, text: async () => o.body, writeHttpMetadata() {} } : null;
        },
        async head(k) {
            counts.head++;
            const o = store.get(k);
            return o ? { etag: o.etag, httpEtag: `"${o.etag}"`, size: o.size, writeHttpMetadata() {} } : null;
        },
        async put(k, body, opts = {}) {
            const o = store.get(k);
            if (opts.onlyIf instanceof Headers) {
                if (opts.onlyIf.get('If-None-Match') === '*' && o) return null;
            } else if (opts.onlyIf && opts.onlyIf.etagMatches !== undefined) {
                if (!o || o.etag !== opts.onlyIf.etagMatches) return null;
            }
            counts.put++;
            const etag = `e${++seq}`;
            const size = new TextEncoder().encode(body).length;
            store.set(k, { body, etag, size });
            return { httpEtag: `"${etag}"`, etag, size };
        },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) {
            return { objects: [...store.entries()].filter(([k2]) => k2.startsWith(prefix)).map(([key, v]) => ({ key, size: v.size, etag: v.etag, httpEtag: `"${v.etag}"` })), truncated: false, delimitedPrefixes: [] };
        }
    };
}

let KV, R2, env, posts;
beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* 無視 */ }
    KV = makeKV({
        [`key:${KEY}`]: { uid: UID, siteId: 'site1', created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: 'site1', createdAt: 0 }
    });
    R2 = makeR2();
    env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test', QUOTA_BYTES: '200' };
    posts = [];
    globalThis.fetch = async (url, init = {}) => {
        const u = new URL(String(url));
        const method = (init.method || 'GET').toUpperCase();
        const req = new Request(`https://hub.test${u.pathname}${u.search}`, { method, headers: init.headers, body: init.body });
        const res = await worker.fetch(req, env, {});
        if (method === 'POST' && u.pathname === '/data/batch') posts.push(res.status);
        return res;
    };
});

const OLD = 'private/books/old.md';
const usedBytes = async () => Number(await KV.get(`usage:${UID}`) || 0);
const text = (path, data) => ({ op: 'put', path, data, kind: 'text' });
const json = (path, data) => ({ op: 'put', path, data, kind: 'json' });
const has = (path) => R2.store.has(`data/${UID}/${path}`);
// 50B の長文メモが1件ある利用者。使用量は used (上限 200)
async function seed(used) {
    await R2.put(`data/${UID}/${OLD}`, 'm'.repeat(50));
    await KV.put(`usage:${UID}`, String(used));
}
function storage() {
    return new BookshelfStorage(new HubStorageAdapter({ apiBase: 'https://hub-a.test', getKey: () => KEY }));
}

describe('まとめ保存 (syncBatch) と容量の上限 (イシュー#813)', () => {
    it('上限を超える syncBatch は HubQuotaError で落ち、保存先に1件も書かれず、使用量も動かない', async () => {
        await seed(150);
        const s = storage();
        const err = await s.syncBatch([
            text('private/small.txt', 'ok'),                         // +2 (これだけなら収まる)
            json('private/notes.json', { memo: 'x'.repeat(100) })    // +100 超 (超える)
        ]).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(HubQuotaError);
        expect(posts).toEqual([413]);                                // 再送しない
        expect(has('private/small.txt')).toBe(false);
        expect(has('private/notes.json')).toBe(false);
        expect(await usedBytes()).toBe(150);
        const f = SyncFailure.classify(err, 'hub');
        expect(f.kind).toBe('quota');
        expect(f.retryable).toBe(false);
        expect(f.message).toContain('Asayake ハブの保存容量がいっぱいのため、保存できませんでした。');
    });

    it('上限内の syncBatch は今までどおり通る', async () => {
        await seed(150);
        await storage().syncBatch([text('private/small.txt', 'ok')]);
        expect(posts).toEqual([200]);
        expect(R2.store.get(`data/${UID}/private/small.txt`).body).toBe('ok');
        expect(await usedBytes()).toBe(152);
    });

    it('既に上限を超えている利用者でも、減らす syncBatch (削除を含む) は通る', async () => {
        await seed(250);
        const s = storage();
        await s.syncBatch([{ op: 'delete', path: OLD }, text('private/small.txt', 'ok')]); // -50 +2
        expect(posts).toEqual([200]);
        expect(has(OLD)).toBe(false);
        expect(has('private/small.txt')).toBe(true);
        expect(await usedBytes()).toBe(202);
        // 増やす回は超過中なので断られる
        const err = await s.syncBatch([text('private/more.txt', 'more')]).then(() => null, (e) => e);
        expect(err).toBeInstanceOf(HubQuotaError);
        expect(has('private/more.txt')).toBe(false);
    });
});
