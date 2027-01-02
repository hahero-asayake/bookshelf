// 2台 (または別の端末の書き込み) が同じ保存先を使う単体テストの、保存先の模擬 (イシュー#1157 から移した・#1162)。
// 使う側が js/storage-adapter.js・hub-adapter.js・github-adapter.js・local-fs-adapter.js・storage.js のうち要る物を先に import しておく (window に載る物を使う)。
// makeHub() / makeGitHub() / makeFolder() → { seed(path, text), remove(path), text(path), device() → { adapter, storage }, log }。makeHub と makeGitHub は呼ぶと globalThis.fetch を差し替える
import worker from './mock-hub.js';

const KEY = 'hk_abc123'; const UID = 'u1';

// ===== ハブ (本物と同じ規約の模擬 + R2 の代わり) =====
export function makeHub() {
    const kv = new Map([[`key:${KEY}`, JSON.stringify({ uid: UID, siteId: 'site1', created: 1 })], [`uid:${UID}`, JSON.stringify({ uid: UID, siteId: 'site1', createdAt: 0 })]]);
    const KV = {
        async get(k, t) { const v = kv.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { kv.set(k, v); }, async delete(k) { kv.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
    };
    const store = new Map(); let seq = 0;
    const meta = (o) => ({ etag: o.etag, httpEtag: `"${o.etag}"`, size: o.size, writeHttpMetadata() {} });
    const BUCKET = {
        async get(k) { const o = store.get(k); return o ? { ...meta(o), body: o.body, text: async () => o.body } : null; },
        async head(k) { const o = store.get(k); return o ? meta(o) : null; },
        async put(k, body, opts = {}) {
            const o = store.get(k);
            if (opts.onlyIf instanceof Headers) { if (opts.onlyIf.get('If-None-Match') === '*' && o) return null; }
            else if (opts.onlyIf && opts.onlyIf.etagMatches !== undefined) { if (!o || o.etag !== opts.onlyIf.etagMatches) return null; }
            const next = { body, etag: `e${++seq}`, size: new TextEncoder().encode(body).length };
            store.set(k, next); return meta(next);
        },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, ...meta(v) })), truncated: false, delimitedPrefixes: [] }; }
    };
    const env = { KV, BUCKET, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test' };
    const hub = { log: [], failNextGet: false, stripEtagOnPut: false, host: 0 };
    globalThis.fetch = async (url, init = {}) => {
        const u = new URL(String(url)); const method = (init.method || 'GET').toUpperCase();
        if (method === 'GET' && hub.failNextGet && u.pathname.includes('/books/')) { hub.failNextGet = false; throw new TypeError('Failed to fetch'); }
        const res = await worker.fetch(new Request(`https://hub.test${u.pathname}${u.search}`, { method, headers: init.headers, body: init.body }), env, {});
        hub.log.push(`${method} ${res.status}`);
        if (method === 'PUT' && hub.stripEtagOnPut) { const h = new Headers(res.headers); h.delete('ETag'); return new Response(await res.text(), { status: res.status, headers: h }); }
        return res;
    };
    return Object.assign(hub, {
        seed: (p, text) => BUCKET.put(`data/${UID}/${p}`, text),
        remove: (p) => BUCKET.delete(`data/${UID}/${p}`),
        text: (p) => store.get(`data/${UID}/${p}`)?.body,
        device() { const adapter = new globalThis.HubStorageAdapter({ apiBase: `https://hub-${++hub.host}.test`, getKey: () => KEY }); return { adapter, storage: new window.BookshelfStorage(adapter) }; }
    });
}

// ===== GitHub (contents API と、まとめ保存の Trees API) =====
export function makeGitHub() {
    const b64 = (t) => Buffer.from(t, 'utf-8').toString('base64'); const un = (t) => Buffer.from(t, 'base64').toString('utf-8');
    const files = new Map(); const blobs = new Map(); const trees = new Map(); let seq = 0; let head = 'c0';
    const gh = { log: [], failGets: 0 };
    const put = (p, text) => { const sha = `s${++seq}`; blobs.set(sha, text); files.set(p, { text, sha }); return sha; };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
    globalThis.fetch = async (url, init = {}) => {
        const u = new URL(String(url)); const method = (init.method || 'GET').toUpperCase(); const b = init.body ? JSON.parse(init.body) : {};
        const p = decodeURIComponent(u.pathname.replace('/repos/o/r/', ''));
        if (p.startsWith('contents/')) {
            const path = p.slice('contents/'.length); const cur = files.get(path);
            if (method === 'GET') {
                if (gh.failGets > 0) { gh.failGets--; throw new TypeError('Failed to fetch'); }
                gh.log.push('GET'); return cur ? json({ type: 'file', sha: cur.sha, content: b64(cur.text) }) : json({}, 404);
            }
            if ((cur ? cur.sha : undefined) !== b.sha) { gh.log.push(`${method} 409`); return json({ message: 'sha does not match' }, 409); }
            gh.log.push(`${method} 200`);
            if (method === 'DELETE') { files.delete(path); return json({}); }
            return json({ content: { sha: put(path, un(b.content)) } });
        }
        if (p.startsWith('git/refs/')) { if (method === 'PATCH') { head = b.sha; for (const t of trees.get(head)) { if (t.sha) files.set(t.path, { sha: t.sha, text: blobs.get(t.sha) }); else files.delete(t.path); } gh.log.push('PATCH'); } return json({ object: { sha: head } }); }
        if (p === 'git/blobs') { const sha = `s${++seq}`; blobs.set(sha, un(b.content)); return json({ sha }); }
        if (p === 'git/trees') { const sha = `t${++seq}`; trees.set(sha, b.tree); return json({ sha }); }
        if (p === 'git/commits') { trees.set(`c${++seq}`, trees.get(b.tree)); return json({ sha: `c${seq}` }); }
        if (p.startsWith('git/commits/')) return json({ tree: { sha: 'now' } });
        if (p.startsWith('git/trees/')) return json({ truncated: false, tree: [...files].map(([path, f]) => ({ path, type: 'blob', sha: f.sha })) });
        return json({}, 404);
    };
    return Object.assign(gh, {
        seed: async (p, text) => { put(p, text); }, remove: async (p) => { files.delete(p); }, text: (p) => files.get(p)?.text,
        device() { const adapter = new globalThis.GitHubAdapter({ owner: 'o', repo: 'r', token: 't' }); adapter._shaCacheEnabled = true; return { adapter, storage: new window.BookshelfStorage(adapter) }; }
    });
}

// ===== 端末のフォルダ (本物の File System Access API と同じく、create で空のファイルができ、close で中身が入る。イシュー#1173 から移した・#1198) =====
// caseInsensitive: true = 大文字・小文字を区別しない (Windows・Mac)。違う字の名前で書いても同じファイルで、名前は初めに作った時の物のまま
export function makeFolder({ caseInsensitive = false } = {}) {
    const files = new Map(); // 見分ける名前 → { path: 作った時の名前, text }
    const key = (p) => (caseInsensitive ? p.toLowerCase() : p);
    const put = (p, text) => { const f = files.get(key(p)); if (f) f.text = text; else files.set(key(p), { path: p, text }); };
    const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
    const handle = (prefix) => ({
        kind: 'directory',
        async getDirectoryHandle(name, { create = false } = {}) {
            const p = `${prefix}${name}/`;
            if (!create && ![...files.keys()].some((k) => k.startsWith(key(p)))) throw notFound();
            return handle(p);
        },
        async getFileHandle(name, { create = false } = {}) {
            const p = `${prefix}${name}`;
            if (!files.has(key(p)) && !create) throw notFound();
            if (!files.has(key(p))) put(p, '');
            return {
                kind: 'file',
                getFile: async () => ({ text: async () => files.get(key(p)).text }),
                createWritable: async () => { let buf = ''; return { write: async (t) => { buf += t; }, close: async () => { put(p, buf); F.log.push('PUT 200'); } }; }
            };
        },
        async removeEntry(name) { if (!files.delete(key(`${prefix}${name}`))) throw notFound(); },
        async* entries() { // 直下の物だけ
            const here = [...files.values()].filter((f) => key(f.path).startsWith(key(prefix))).map((f) => f.path.slice(prefix.length));
            for (const name of new Set(here.map((r) => r.split('/')[0]))) yield [name, { kind: here.includes(name) ? 'file' : 'directory' }];
        }
    });
    const F = {
        log: [], seed: async (p, text) => { put(p, text); }, remove: async (p) => { files.delete(key(p)); }, text: (p) => files.get(key(p))?.text,
        all: () => Object.fromEntries([...files.values()].map((f) => [f.path, f.text])),
        device() { const adapter = new globalThis.LocalFSAdapter(); adapter.setDirHandle(handle('')); return { adapter, storage: new window.BookshelfStorage(adapter) }; }
    };
    return F;
}
