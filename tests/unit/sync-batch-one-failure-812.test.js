// イシュー#812 step1: まとめ保存 (BookshelfStorage.syncBatch) で1件だけ失敗した時、同じ回の他の書き込みがどうなるかの「今の動き」。
// #812 の方針 (step2 の tp) で変える見込み＝ここで固定するのは「変える前の性質」。直した後は期待を書き換える。
// 経路を通す形: BookshelfStorage.syncBatch → 本物の adapter (Hub / GitHub / LocalFS) → fetch・フォルダの模擬。
// 独立した3組 (plugins/a・b・c の各3件＝計9件) を1回で送り、plugins/b/manifest.json の1件だけを失敗させる。
//   H1 ハブ: 送る前の版の確認 (_resolveBatchEntry の HEAD) が 500 → POST を1本も送らず、9件とも保存先に無い
//   G3 GitHub: blob 作成の1件が 500 → tree・commit・ref を作らず、9件とも保存先に無い
//   L1 ローカル: 順次書きの途中の1件が失敗 → 前 (plugins/a の3件) は書かれ、後ろ (b の残り・c) は書かれない
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');
const { HubStorageAdapter, GitHubAdapter, LocalFSAdapter } = globalThis;
const BookshelfStorage = window.BookshelfStorage;

const GROUPS = ['a', 'b', 'c'];
const FAIL_PATH = 'plugins/b/manifest.json';
// 起動の種 (ensureStandardPlugins) と同じ形: 1プラグインあたり manifest.json・index.js・data の3件
const entriesOf = (id) => [
    { op: 'put', path: `plugins/${id}/manifest.json`, data: { id, name: `P-${id}`, version: '1.0.0' }, kind: 'json' },
    { op: 'put', path: `plugins/${id}/index.js`, data: `// plugin ${id}\n`, kind: 'text' },
    { op: 'put', path: `plugins/${id}/data/state.json`, data: { owner: id }, kind: 'json' }
];
const ALL = GROUPS.flatMap(entriesOf);
const ALL_PATHS = ALL.map((e) => e.path);

// ===== H1 ハブ (本物の cf-worker の fetch ハンドラ＋R2 の模擬・tests/unit/hub-two-devices.test.js の作りを写す) =====
const KEY = 'hk_abc123';
const UID = 'u1';
function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, t) { const v = store.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
    };
}
function makeR2() {
    const store = new Map();
    let seq = 0;
    return {
        store,
        async get(k) { const o = store.get(k); return o ? { body: o.body, httpEtag: `"${o.etag}"`, etag: o.etag, size: o.size, text: async () => o.body, writeHttpMetadata() {} } : null; },
        async head(k) { const o = store.get(k); return o ? { etag: o.etag, httpEtag: `"${o.etag}"`, size: o.size, writeHttpMetadata() {} } : null; },
        async put(k, body, opts = {}) {
            const o = store.get(k);
            if (opts.onlyIf instanceof Headers) {
                if (opts.onlyIf.get('If-None-Match') === '*' && o) return null;
            } else if (opts.onlyIf && opts.onlyIf.etagMatches !== undefined) {
                if (!o || o.etag !== opts.onlyIf.etagMatches) return null;
            }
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

describe('H1 ハブ: 送る前の版の確認 (HEAD) の1件が 500 だと、同じ回の9件が全部保存先に入らない (今の動き・#812 の方針で変える見込み)', () => {
    let R2, env, log, failHead;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* 無視 */ }
        const KV = makeKV({
            [`key:${KEY}`]: { uid: UID, siteId: 'site1', created: 1 },
            [`uid:${UID}`]: { uid: UID, siteId: 'site1', createdAt: 0 }
        });
        R2 = makeR2();
        env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test' };
        log = [];
        failHead = null;
        globalThis.fetch = async (url, init = {}) => {
            const u = new URL(String(url));
            const method = (init.method || 'GET').toUpperCase();
            const rec = { method, path: decodeURIComponent(u.pathname) };
            log.push(rec);
            // #809 F16 と同じ形: 保存先の1件の HEAD だけがサーバの失敗で 500
            if (failHead && method === 'HEAD' && rec.path.endsWith(`/${failHead}`)) { rec.status = 500; return new Response('boom', { status: 500 }); }
            const req = new Request(`https://hub.test${u.pathname}${u.search}`, { method, headers: init.headers, body: init.body });
            const res = await worker.fetch(req, env, {});
            rec.status = res.status;
            return res;
        };
    });
    const remote = (path) => R2.store.get(`data/${UID}/${path}`) || null;

    it('前提: 失敗させなければ、9件が1回の POST /data/batch で全部入る', async () => {
        const storage = new BookshelfStorage(new HubStorageAdapter({ apiBase: 'https://hub-a.test', getKey: () => KEY }));
        await storage.syncBatch(ALL, { message: 'seed' });
        expect(log.filter((r) => r.method === 'POST' && r.path === '/data/batch').map((r) => r.status)).toEqual([200]);
        for (const p of ALL_PATHS) expect(remote(p), p).not.toBeNull();
    });

    it(`${FAIL_PATH} の HEAD だけ 500 → syncBatch は throw し、POST を1本も送らず、a・c の組も含め9件とも保存先に無い`, async () => {
        const storage = new BookshelfStorage(new HubStorageAdapter({ apiBase: 'https://hub-a.test', getKey: () => KEY }));
        failHead = FAIL_PATH;
        await expect(storage.syncBatch(ALL, { message: 'seed' })).rejects.toThrow(/Hub API error \(HEAD plugins\/b\/manifest\.json\): 500/);
        expect(log.filter((r) => r.method === 'HEAD').length).toBeGreaterThan(0);
        expect(log.filter((r) => r.method === 'POST')).toEqual([]);
        for (const p of ALL_PATHS) expect(remote(p), p).toBeNull();
    });
});

// ===== G3 GitHub (tests/unit/storage-serial-write.test.js の fakeGitHub を写し、blob の中身で1件だけ 500 にする) =====
function fakeGitHub() {
    const st = { head: 'c0', commits: new Map([['c0', { tree: 't0', parents: [] }]]), trees: new Map([['t0', new Map()]]), blobs: new Map(), n: 0, log: [], fail: null };
    const treeOfHead = () => st.trees.get(st.commits.get(st.head).tree);
    globalThis.fetch = async (url, init = {}) => {
        const method = (init.method || 'GET').toUpperCase();
        const body = init.body ? JSON.parse(init.body) : null;
        const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
        const p = new URL(url).pathname.replace(/^\/repos\/o\/r/, '');
        if (st.fail && st.fail(method, p, body)) { st.log.push(`${method} ${p} 500`); return json({ message: 'boom' }, 500); }
        st.log.push(`${method} ${p}`);
        if (p.startsWith('/git/refs/heads/') && method === 'GET') return json({ object: { sha: st.head } });
        if (p.startsWith('/git/refs/heads/') && method === 'PATCH') {
            const c = st.commits.get(body.sha);
            if (!c || (!body.force && c.parents[0] !== st.head)) return json({ message: 'Update is not a fast forward' }, 422);
            st.head = body.sha;
            return json({ object: { sha: st.head } });
        }
        if (p.startsWith('/git/commits/') && method === 'GET') { const sha = p.split('/').pop(); return json({ sha, tree: { sha: st.commits.get(sha).tree } }); }
        if (p === '/git/commits' && method === 'POST') { const sha = 'c' + (++st.n); st.commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message }); return json({ sha }, 201); }
        if (p.startsWith('/git/trees/') && method === 'GET') { const t = st.trees.get(p.split('/').pop()) || new Map(); return json({ truncated: false, tree: [...t].map(([path, sha]) => ({ path, type: 'blob', sha })) }); }
        if (p === '/git/trees' && method === 'POST') {
            const t = new Map(st.trees.get(body.base_tree) || []);
            for (const e of body.tree) { if (e.sha === null) t.delete(e.path); else t.set(e.path, e.sha); }
            const sha = 't' + (++st.n); st.trees.set(sha, t); return json({ sha }, 201);
        }
        if (p === '/git/blobs' && method === 'POST') { const sha = 'b' + (++st.n); st.blobs.set(sha, Buffer.from(body.content, 'base64').toString('utf-8')); return json({ sha }, 201); }
        throw new Error(`unrouted ${method} ${p}`);
    };
    const has = (path) => treeOfHead().has(path);
    return { st, has };
}
const blobText = (body) => (body && body.content ? Buffer.from(body.content, 'base64').toString('utf-8') : '');

describe('G3 GitHub: blob 作成の1件が 500 だと、同じ回の9件が全部保存先に入らない (今の動き・#812 の方針で変える見込み)', () => {
    let gh, storage;
    beforeEach(() => {
        gh = fakeGitHub();
        const a = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        a._ensureRemoteShaMap = async () => ({}); // 古い版の照合の控えは空 (初めて書く保存先)
        storage = new BookshelfStorage(a);
    });

    it('前提: 失敗させなければ、9件が1 commit で全部入る', async () => {
        await storage.syncBatch(ALL, { message: 'seed' });
        expect(gh.st.log.filter((l) => l.startsWith('PATCH'))).toHaveLength(1);
        for (const p of ALL_PATHS) expect(gh.has(p), p).toBe(true);
    });

    it(`${FAIL_PATH} の blob だけ 500 → syncBatch は throw し、tree・commit・ref を作らず、9件とも保存先に無い`, async () => {
        gh.st.fail = (method, p, body) => method === 'POST' && p === '/git/blobs' && blobText(body).includes('"name": "P-b"');
        await expect(storage.syncBatch(ALL, { message: 'seed' })).rejects.toThrow(/create blob plugins\/b\/manifest\.json/);
        expect(gh.st.log).toContain('POST /git/blobs 500');
        expect(gh.st.log.filter((l) => l === 'POST /git/trees' || l === 'POST /git/commits' || l.startsWith('PATCH'))).toEqual([]);
        expect(gh.st.head).toBe('c0');
        for (const p of ALL_PATHS) expect(gh.has(p), p).toBe(false);
    });
});

// ===== L1 ローカル (本物の LocalFSAdapter＋メモリ上のフォルダの模擬。まとめ保存を持たない＝順次書き) =====
function fakeDir(files, failPath, prefix = '') {
    const notFound = () => { const e = new Error('not found'); e.name = 'NotFoundError'; return e; };
    const dirs = new Set();
    return {
        async getDirectoryHandle(name, { create = false } = {}) {
            const p = `${prefix}${name}/`;
            const exists = dirs.has(p) || [...files.keys()].some((k) => k.startsWith(p));
            if (!exists && !create) throw notFound();
            dirs.add(p);
            return fakeDir(files, failPath, p);
        },
        async getFileHandle(name, { create = false } = {}) {
            const p = `${prefix}${name}`;
            if (!files.has(p) && !create) throw notFound();
            return {
                getFile: async () => ({ text: async () => files.get(p) }),
                createWritable: async () => {
                    if (p === failPath) throw new Error(`書けない: ${p}`);
                    let buf = '';
                    return { write: async (t) => { buf += t; }, close: async () => { files.set(p, buf); } };
                }
            };
        }
    };
}

describe('L1 ローカル: 順次書きの途中の1件が失敗すると、前は書かれ後ろは書かれない (今の動き・#812 の方針で変える見込み)', () => {
    it('前提: 失敗させなければ、9件が全部入る', async () => {
        const files = new Map();
        const a = new LocalFSAdapter(); a.dirHandle = fakeDir(files, null);
        await new BookshelfStorage(a).syncBatch(ALL, { message: 'seed' });
        expect([...files.keys()].sort()).toEqual([...ALL_PATHS].sort());
    });

    it(`${FAIL_PATH} だけ書けない → syncBatch は throw し、plugins/a の3件は残り、b の残り2件と c の3件は書かれない`, async () => {
        const files = new Map();
        const a = new LocalFSAdapter(); a.dirHandle = fakeDir(files, FAIL_PATH);
        const stamp = 'stamp-812';
        await expect(new BookshelfStorage(a).syncBatch(ALL, { message: 'seed', stamp })).rejects.toThrow(/書けない: plugins\/b\/manifest\.json/);
        expect([...files.keys()].sort()).toEqual(entriesOf('a').map((e) => e.path).sort());
        expect(files.has(BookshelfStorage.SYNC_STAMP_PATH)).toBe(false); // 版の印も書かれない
    });
});
