// イシュー#812: まとめ保存で1件だけ失敗した時、同じ回の他の書き込みがどうなるか。
// 前半 (H1・G3・L1) = syncBatch そのものの動き。②の決定 (案B) で syncBatch は変えない＝蔵書・導入・削除・公開の経路は
//   今も「1回の保存の全部か無しか」(ローカルは前だけ残る) のまま。ここはその固定。
// 後半 (S1〜) = まとまりを渡す口 BookshelfStorage.syncGroups (案B・使うのは起動の種 ensureStandardPlugins だけ)。
//   1件失敗でも、落ちた件のまとまり以外は保存先に在る。流し直さない失敗 (812-results.md 3-3 の表) は今と同じく throw。
// 経路を通す形: BookshelfStorage.syncBatch → 本物の adapter (Hub / GitHub / LocalFS) → fetch・フォルダの模擬。
// 独立した3組 (plugins/a・b・c の各3件＝計9件) を1回で送り、plugins/b/manifest.json の1件だけを失敗させる。
//   H1 ハブ: 送る前の版の確認 (_resolveBatchEntry の HEAD) が 500 → POST を1本も送らず、9件とも保存先に無い
//   G3 GitHub: blob 作成の1件が 500 → tree・commit・ref を作らず、9件とも保存先に無い
//   L1 ローカル: 順次書きの途中の1件が失敗 → 前 (plugins/a の3件) は書かれ、後ろ (b の残り・c) は書かれない
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');
await import('../../js/plugin-loader.js');
const { HubStorageAdapter, GitHubAdapter, LocalFSAdapter } = globalThis;
const BookshelfPluginLoader = window.BookshelfPluginLoader;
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

let R2, env, log, failHead, failPost409;
function setupHub() {
        try { localStorage.clear(); } catch (_) { /* 無視 */ }
        const KV = makeKV({
            [`key:${KEY}`]: { uid: UID, siteId: 'site1', created: 1 },
            [`uid:${UID}`]: { uid: UID, siteId: 'site1', createdAt: 0 }
        });
        R2 = makeR2();
        env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test' };
        log = [];
        failHead = null;
        failPost409 = false;
        globalThis.fetch = async (url, init = {}) => {
            const u = new URL(String(url));
            const method = (init.method || 'GET').toUpperCase();
            const rec = { method, path: decodeURIComponent(u.pathname) };
            log.push(rec);
            if (method === 'POST' && init.body) { try { rec.paths = (JSON.parse(init.body).entries || []).map((e) => e.path); } catch (_) { /* 無視 */ } }
            if (failPost409 && method === 'POST' && rec.path === '/data/batch') { rec.status = 409; return new Response(JSON.stringify({ partial: true }), { status: 409 }); }
            // #809 F16 と同じ形: 保存先の1件の HEAD だけがサーバの失敗で 500
            if (failHead && method === 'HEAD' && rec.path.endsWith(`/${failHead}`)) { rec.status = 500; return new Response('boom', { status: 500 }); }
            const req = new Request(`https://hub.test${u.pathname}${u.search}`, { method, headers: init.headers, body: init.body });
            const res = await worker.fetch(req, env, {});
            rec.status = res.status;
            return res;
        };
}
const remote = (path) => R2.store.get(`data/${UID}/${path}`) || null;
const hubStorage = () => new BookshelfStorage(new HubStorageAdapter({ apiBase: 'https://hub-a.test', getKey: () => KEY }));

describe('H1 ハブ: 送る前の版の確認 (HEAD) の1件が 500 だと、同じ回の9件が全部保存先に入らない (syncBatch は変えない・蔵書・導入・削除・公開の経路)', () => {
    beforeEach(setupHub);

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

describe('G3 GitHub: blob 作成の1件が 500 だと、同じ回の9件が全部保存先に入らない (syncBatch は変えない・蔵書・導入・削除・公開の経路)', () => {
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

describe('L1 ローカル: 順次書きの途中の1件が失敗すると、前は書かれ後ろは書かれない (syncBatch は変えない・蔵書・導入・削除・公開の経路)', () => {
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

// ===== 案B: まとまりを渡す口 syncGroups (イシュー#812 step3) =====
const GROUPED = GROUPS.map((id) => ({ key: id, entries: entriesOf(id) }));
const pathsOf = (id) => entriesOf(id).map((e) => e.path);

describe('S1 ハブ: syncGroups は1件失敗でも、落ちた件のまとまり以外は保存先に在る', () => {
    beforeEach(setupHub);

    it('失敗が無ければ、今の syncBatch と同じく1回の POST で全部入り、全部 ok', async () => {
        const res = await hubStorage().syncGroups(GROUPED, { message: 'seed' });
        expect(res).toEqual({ ok: ['a', 'b', 'c'], failed: [] });
        expect(log.filter((r) => r.method === 'POST' && r.path === '/data/batch')).toHaveLength(1);
        for (const p of ALL_PATHS) expect(remote(p), p).not.toBeNull();
    });

    it(`${FAIL_PATH} の HEAD だけ 500 → throw せず、a・c は保存先に在り、b だけ failed で返る`, async () => {
        failHead = FAIL_PATH;
        const res = await hubStorage().syncGroups(GROUPED, { message: 'seed' });
        expect(res.ok).toEqual(['a', 'c']);
        expect(res.failed.map((f) => f.key)).toEqual(['b']);
        expect(String(res.failed[0].error && res.failed[0].error.message)).toMatch(/HEAD plugins\/b\/manifest\.json\): 500/);
        for (const p of [...pathsOf('a'), ...pathsOf('c')]) expect(remote(p), p).not.toBeNull();
        for (const p of pathsOf('b')) expect(remote(p), p).toBeNull();
    });

    it('流し直しは1回目の書きかけを捨ててから始まる＝まとまりごとの POST に他のまとまりの件が混ざらない', async () => {
        failHead = FAIL_PATH;
        const st = hubStorage();
        const order = [];
        const a = st.adapter;
        const origBegin = a.beginBatch.bind(a), origDiscard = a.discardBatch.bind(a), origCommit = a.commitBatch.bind(a);
        a.beginBatch = () => { order.push('begin'); return origBegin(); };
        a.discardBatch = () => { order.push('discard'); return origDiscard(); };
        a.commitBatch = async (m) => { order.push(`commit:${a._batch ? a._batch.length : 'null'}`); return origCommit(m); };
        await st.syncGroups(GROUPED, { message: 'seed' });
        // 1回目 (9件) が落ちて discard → a (3件)・b (3件・落ちて discard)・c (3件) の順に1まとまりずつ
        expect(order).toEqual(['begin', 'commit:9', 'discard', 'begin', 'commit:3', 'begin', 'commit:3', 'discard', 'begin', 'commit:3']);
        const posts = log.filter((r) => r.method === 'POST' && r.path === '/data/batch');
        expect(posts.map((r) => [...r.paths].sort())).toEqual([[...pathsOf('a')].sort(), [...pathsOf('c')].sort()]);
    });

    it('ハブの 409 partial は印 HubBatchPartialError が付き、流し直さず throw する (POST は1本だけ)', async () => {
        failPost409 = true;
        const err = await hubStorage().syncGroups(GROUPED, { message: 'seed' }).catch((e) => e);
        expect(err && err.name).toBe('HubBatchPartialError');
        expect(err.message).toMatch(/partial compensation/);
        expect(log.filter((r) => r.method === 'POST' && r.path === '/data/batch')).toHaveLength(1);
    });

    it('まとまりが1つだけなら、今の syncBatch と同じくそのまま throw する', async () => {
        failHead = FAIL_PATH;
        await expect(hubStorage().syncGroups([GROUPED[1]], { message: 'seed' })).rejects.toThrow(/HEAD plugins\/b\/manifest\.json\): 500/);
    });
});

describe('S2 GitHub: syncGroups は blob の1件が 500 でも、a・c は commit され b だけ failed', () => {
    it('a・c の2 commit が入り、b は無い', async () => {
        const gh = fakeGitHub();
        const ad = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        ad._ensureRemoteShaMap = async () => ({});
        gh.st.fail = (method, p, body) => method === 'POST' && p === '/git/blobs' && blobText(body).includes('"name": "P-b"');
        const res = await new BookshelfStorage(ad).syncGroups(GROUPED, { message: 'seed' });
        expect(res.ok).toEqual(['a', 'c']);
        expect(res.failed.map((f) => f.key)).toEqual(['b']);
        expect(gh.st.log.filter((l) => l.startsWith('PATCH'))).toHaveLength(2);
        for (const p of [...pathsOf('a'), ...pathsOf('c')]) expect(gh.has(p), p).toBe(true);
        for (const p of pathsOf('b')) expect(gh.has(p), p).toBe(false);
    });
});

describe('S3 ローカル: syncGroups は1件書けなくても、c まで書く', () => {
    it('a・c の6件が在り、b は無い', async () => {
        const files = new Map();
        const a = new LocalFSAdapter(); a.dirHandle = fakeDir(files, FAIL_PATH);
        const res = await new BookshelfStorage(a).syncGroups(GROUPED, { message: 'seed' });
        expect(res.ok).toEqual(['a', 'c']);
        expect(res.failed.map((f) => f.key)).toEqual(['b']);
        expect([...files.keys()].sort()).toEqual([...pathsOf('a'), ...pathsOf('c')].sort());
    });
});

// 流し直さない失敗 (812-results.md 3-3 の表): 1回目の例外をそのまま throw し、まとまりごとには送らない
function throwingAdapter(makeErr) {
    const calls = { commit: 0 };
    return {
        calls,
        beginBatch() { this._b = []; },
        addBatchEntry(p) { this._b.push(p); },
        addBatchDelete(p) { this._b.push(p); },
        discardBatch() { this._b = null; },
        async commitBatch() { calls.commit++; throw makeErr(); }
    };
}
const named = (name, msg = name) => () => { const e = new Error(msg); e.name = name; return e; };

describe('S4 流し直さない失敗は、今と同じく1回で throw する', () => {
    const cases = [
        ['衝突 GitHubConflictError', named('GitHubConflictError')],
        ['衝突 HubConflictError', named('HubConflictError')],
        ['他で変わっていた GitHubRemoteChangedError', named('GitHubRemoteChangedError')],
        ['他で変わっていた HubRemoteChangedError', named('HubRemoteChangedError')],
        ['認証 HubAuthError', named('HubAuthError')],
        ['認証 GitHubAuthError', named('GitHubAuthError')],
        ['容量 HubQuotaError', named('HubQuotaError')],
        ['ハブの 409 partial HubBatchPartialError', named('HubBatchPartialError')],
        ['書くのを止めている SyncHoldError', named('SyncHoldError')],
        ['フォルダが無い NotFoundError', named('NotFoundError')],
        ['許可が無い NotAllowedError', named('NotAllowedError')],
        ['時間切れ', () => new Error('通信がタイムアウトしました (15000ms): https://x')]
    ];
    for (const [label, makeErr] of cases) {
        it(label, async () => {
            const ad = throwingAdapter(makeErr);
            const want = makeErr();
            const err = await new BookshelfStorage(ad).syncGroups(GROUPED, {}).then(() => null, (e) => e);
            expect(err && err.name).toBe(want.name);
            expect(err.message).toBe(want.message);
            expect(ad.calls.commit).toBe(1);
        });
    }

    describe('通信が無い (navigator.onLine === false)', () => {
        let desc;
        beforeEach(() => { desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), 'onLine'); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); });
        afterEach(() => { delete navigator.onLine; if (desc) Object.defineProperty(Object.getPrototypeOf(navigator), 'onLine', desc); });
        it('素の Error でも流し直さない', async () => {
            const ad = throwingAdapter(() => new Error('Failed to fetch'));
            await expect(new BookshelfStorage(ad).syncGroups(GROUPED, {})).rejects.toThrow(/Failed to fetch/);
            expect(ad.calls.commit).toBe(1);
        });
    });

    it('流し直す失敗 (素の Error) なら、1回目＋まとまりの数だけ送り、全部落ちても throw せず failed に並ぶ', async () => {
        const ad = throwingAdapter(() => new Error('boom'));
        const res = await new BookshelfStorage(ad).syncGroups(GROUPED, {});
        expect(ad.calls.commit).toBe(4);
        expect(res.ok).toEqual([]);
        expect(res.failed.map((f) => f.key)).toEqual(['a', 'b', 'c']);
    });
});

// 起動の種 (C2): id ごとに1まとまりで渡す＝読めない1個 (#809 F16 の形) があっても、残りの標準は入る
describe('S5 起動の種 ensureStandardPlugins: 1個の書き込みが落ちても、残りの標準は保存先に入る', () => {
    beforeEach(setupHub);
    const IDS = BookshelfPluginLoader.STANDARD_PLUGIN_IDS;
    function makeLoader(storage) {
        const ld = new BookshelfPluginLoader({ _isSyncReady: () => true, userData: { settings: {} }, storage });
        ld.listInstalledPlugins = async () => [];
        ld._fetchSeedFile = async (id, f) => (f === 'manifest.json' ? JSON.stringify({ id, version: '1.0.0' }) : `// ${id}\n`);
        return ld;
    }

    it(`plugins/${IDS[0]}/manifest.json の HEAD だけ 500 → 残り ${IDS.length - 1} 個の3件ずつが在り、落ちた id は警告に出る`, async () => {
        failHead = `plugins/${IDS[0]}/manifest.json`;
        const ld = makeLoader(hubStorage());
        ld._installed = [{ stale: true }];
        const warns = [];
        const orig = console.warn; console.warn = (...a) => warns.push(a.map(String).join(' '));
        try { await ld.ensureStandardPlugins(); } finally { console.warn = orig; }
        for (const id of IDS.slice(1)) {
            for (const f of ['manifest.json', 'index.js', '.seed']) expect(remote(`plugins/${id}/${f}`), `${id}/${f}`).not.toBeNull();
        }
        for (const f of ['manifest.json', 'index.js', '.seed']) expect(remote(`plugins/${IDS[0]}/${f}`)).toBeNull();
        expect(ld._installed).toBeNull(); // 1つでも入れば一覧の控えを捨てる
        expect(warns.some((w) => w.includes('標準機能シードの書き込みに失敗') && w.includes(IDS[0]))).toBe(true);
    });

    it('失敗が無ければ、5個15件を1回の POST で送る (今と同じ数)', async () => {
        await makeLoader(hubStorage()).ensureStandardPlugins();
        expect(log.filter((r) => r.method === 'POST' && r.path === '/data/batch')).toHaveLength(1);
        for (const id of IDS) expect(remote(`plugins/${id}/manifest.json`), id).not.toBeNull();
    });
});
