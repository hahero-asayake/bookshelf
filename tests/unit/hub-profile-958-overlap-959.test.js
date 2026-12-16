// @vitest-environment node
// #958 (公開の門・公開待ちの繰り上げ) と #959 (自己紹介・リンクの受け口・PUT /profile) の重なり (イシュー#959 step6)。
// #958 の土台 (hub-push-split-958-publish.test.js の setup) をそのまま写し、本物の fetch ハンドラと配信の道で見る。
import { describe, it, expect, beforeEach } from 'vitest';
import hub from '../../cf-worker/asayake-hub.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

const KEY2 = 'hk_def456', UID2 = 'u2', SITE2 = 'site2';
const KEY = 'hk_abc123', UID = 'u1', SITE = 'site1', B = `sites/${SITE}/`, P = `pushed/${SITE}/`;
const A1 = 'AbCdEfGhI1', A2 = 'AbCdEfGhI2', NEWID = 'ZyXwVuTsR9';
// 256×256 の PNG (ハブの decodePublishPng の検査に通る最小の形)
function png() {
    const chunk = (type, data) => {
        const b = Buffer.alloc(12 + data.length);
        b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
        if (type === 'IEND') Buffer.from([0xae, 0x42, 0x60, 0x82]).copy(b, 8 + data.length);
        return b;
    };
    const hd = Buffer.alloc(13); hd.writeUInt32BE(256, 0); hd.writeUInt32BE(256, 4); hd[8] = 8; hd[9] = 6;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', hd), chunk('IDAT', Buffer.alloc(100, 7)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
const PNG = png();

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
function makeR2() {
    const store = new Map();
    let n = 0;
    const r2 = {
        store, failAt: 0, putCount: 0, putLog: [],
        async get(k) {
            const o = store.get(k);
            return o ? { body: o.body, size: o.size, httpEtag: `"${o.etag}"`, arrayBuffer: async () => (typeof o.body === 'string' ? new TextEncoder().encode(o.body) : new Uint8Array(o.body)).buffer, text: async () => (typeof o.body === 'string' ? o.body : new TextDecoder().decode(o.body)) } : null;
        },
        async head(k) { const o = store.get(k); return o ? { size: o.size } : null; },
        async put(k, body) {
            r2.putCount++;
            if (r2.failAt && r2.putCount === r2.failAt) throw new Error(`simulated put failure ${k}`);
            const size = typeof body === 'string' ? new TextEncoder().encode(body).length : (body.byteLength || 0);
            store.set(k, { body, size, etag: `e${++n}` }); r2.putLog.push(k.slice(B.length)); return { size };
        },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, size: v.size })), truncated: false }; }
    };
    return r2;
}


const art = (id, v) => `<!doctype html><html><head><title>${id} ${v}</title></head><body><h1>${id} ${v}</h1></body></html>`;

async function setup({ split = true, d1 = true, auto, name = 'アリス', username = 'alice', unlisted = false } = {}) {
    const R2 = makeR2();
    await R2.put(B + 'index.html', '<html>top</html>');
    await R2.put(B + `${A1}/index.html`, art(A1, 'v0'));
    await R2.put(B + `${A1}/og.png`, Buffer.from(PNG, 'base64'));
    R2.putLog = []; R2.putCount = 0;
    const used0 = [...R2.store.values()].reduce((s, o) => s + o.size, 0);
    const KV = makeKV({
        [`key:${KEY}`]: { uid: UID, siteId: SITE, created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: SITE, createdAt: 0, ...(username ? { username } : {}) },
        [`uname:alice`]: { uid: UID, siteId: SITE, ...(unlisted ? { unlisted: true } : {}) },
        [`key:${KEY2}`]: { uid: UID2, siteId: SITE2, created: 1 },
        [`uid:${UID2}`]: { uid: UID2, siteId: SITE2, createdAt: 0, username: 'bob' },
        [`uname:bob`]: { uid: UID2, siteId: SITE2 },
        [`usage:${UID}`]: String(used0)
    });
    const env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test', ...(split ? { PUSH_SPLIT_UIDS: `other,${UID}` } : {}) };
    if (d1) {
        env.DB = makeSqliteD1();
        if (name) env.DB._db.prepare("INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES (?, ?, 1, 1)").run(UID, name);
        if (auto !== undefined) env.DB._db.prepare('INSERT INTO publish_settings (uid, auto_publish, updated_at) VALUES (?, ?, 1)').run(UID, auto ? 1 : 0);
    }
    return { R2, KV, env, used0 };
}
const call = (env, path, init = {}, key = KEY) => hub.fetch(new Request('https://hub.test' + path, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) } }), env, {});
const publish = (env, body) => call(env, '/publish', { method: 'POST', body: JSON.stringify({ affiliateTag: '', deleteMissing: false, ...body }) });
const serve = (s, id) => cdn.fetch(new Request(`https://bookshelf.asayake.org/alice/${id}/`), { ...s.env }, { waitUntil() {} });
const has = (s, key) => s.R2.store.has(key);
const used = (s) => Number(s.KV.store.get(`usage:${UID}`));
const artFiles = (id, v) => [{ path: `${id}/og.png`, content: PNG, encoding: 'base64' }, { path: `${id}/index.html`, content: art(id, v) }];
const stateOf = (s, id) => (s.env.DB._db.prepare('SELECT state FROM article_pub WHERE uid = ? AND public_id = ?').get(UID, id) || {}).state;

beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });

const put = (env, body) => call(env, '/profile', { method: 'PUT', body: JSON.stringify(body) });
const nameOf = (s) => (s.env.DB._db.prepare('SELECT display_name FROM profiles WHERE uid = ?').get(UID) || {}).display_name;

describe('門 (gateReasons) は syncProfile が名前を保存する時だけ push の名前を採る', () => {
    it('名前は良いが自己紹介が落ちる公開: 名前は保存されず、記事は公開待ち (gate に name)', async () => {
        const s = await setup({ name: '' });
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1'), profile: { displayName: 'アリス', bio: 1, links: [] } })).json();
        expect(body.profileSkipped).toBe('bad-bio');
        expect(nameOf(s) || '').toBe('');   // 行が無い人＝行を作らない
        expect(body.states[NEWID]).toBe('pending');
        expect(body.gate).toEqual(['name']);
        expect((await serve(s, NEWID)).status).toBe(404);
    });
    it('名前と自己紹介・リンクがそろって通る公開: 保存され、記事は公開中', async () => {
        const s = await setup({ name: '' });
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1'), profile: { displayName: 'アリス', bio: 'こんにちは', links: [] } })).json();
        expect(body.profileSkipped).toBeUndefined();
        expect(nameOf(s)).toBe('アリス');
        expect(body.states[NEWID]).toBe('published');
        expect((await serve(s, NEWID)).status).toBe(200);
    });
    it('名前だけの公開 (今のアプリ以前の形) は #958 のとおり通る', async () => {
        const s = await setup({ name: '' });
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1'), profile: { displayName: 'アリス' } })).json();
        expect(body.states[NEWID]).toBe('published');
    });
});

describe('PUT /profile で名前が入ると公開待ちが繰り上がる (公開の口と同じ)', () => {
    it('名前が空で公開待ち → PUT {displayName} で published・配信で 200', async () => {
        const s = await setup({ name: '' });
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        expect(stateOf(s, NEWID)).toBe('pending');
        const r = await put(s.env, { displayName: 'アリス' });
        expect(r.status).toBe(200);
        expect(stateOf(s, NEWID)).toBe('published');
        expect((await serve(s, NEWID)).status).toBe(200);
    });
    it('PUT が自己紹介だけ (名前なし) なら繰り上げない・行が無い人の行は名前 \'\' で作られ門は name のまま', async () => {
        const s = await setup({ name: '' });
        s.env.DB._db.prepare('DELETE FROM profiles WHERE uid = ?').run(UID);
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        expect((await put(s.env, { bio: 'こんにちは' })).status).toBe(200);
        expect(nameOf(s)).toBe('');
        expect(stateOf(s, NEWID)).toBe('pending');
    });
    it('PUT の名前が検査に落ちると 400 で何も変えない (公開待ちのまま)', async () => {
        const s = await setup({ name: '' });
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const r = await put(s.env, { displayName: 1 });
        expect(r.status).toBe(400);
        expect(nameOf(s) || '').toBe('');
        expect(stateOf(s, NEWID)).toBe('pending');
    });
});
