// @vitest-environment node
// push の受け口 (イシュー#958 step2): 切り替え (PUSH_SPLIT_UIDS) の裏の POST /publish を本物の fetch ハンドラで叩き、
// 配信は bookshelf-cdn の道で見る (経路を通す)。R2/KV は模擬・D1 は sqlite。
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

describe('POST /publish (切り替え ON): 置き場と状態', () => {
    it('自動公開 OFF の初めての push は pushed/ にだけ置き、配信で 404・状態は private', async () => {
        const s = await setup({ auto: false });
        const res = await publish(s.env, { files: artFiles(NEWID, 'v1') });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.states).toEqual({ [NEWID]: 'private' });
        expect(body.gate).toEqual([]);
        expect(has(s, P + `${NEWID}/index.html`)).toBe(true);
        expect(has(s, B + `${NEWID}/index.html`)).toBe(false);
        expect(has(s, B + `${NEWID}/og.png`)).toBe(false);
        expect(stateOf(s, NEWID)).toBe('private');
        expect(s.R2.putLog).not.toContain(`${NEWID}/index.html`);   // sites/ へ一度も書かない
        expect((await serve(s, NEWID)).status).toBe(404);
    });

    it('自動公開 ON (行が無い既定も ON) は sites/ へも写し、配信で 200。写す順は og.png → index.html', async () => {
        const s = await setup();
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.states).toEqual({ [NEWID]: 'published' });
        expect(stateOf(s, NEWID)).toBe('published');
        const siteLog = s.R2.putLog.filter(k => k.startsWith(NEWID));
        expect(siteLog).toEqual([`${NEWID}/og.png`, `${NEWID}/index.html`]);
        const r = await serve(s, NEWID);
        expect(r.status).toBe(200);
        expect(await r.text()).toContain(`${NEWID} v1`);
    });

    it('今の記事 (行が無く sites/ にだけ在る) を push し直すと公開中のまま新しい版が出る', async () => {
        const s = await setup({ auto: false });
        const body = await (await publish(s.env, { files: artFiles(A1, 'v2') })).json();
        expect(body.states).toEqual({ [A1]: 'published' });
        expect(has(s, P + `${A1}/index.html`)).toBe(true);
        expect(await (await serve(s, A1)).text()).toContain(`${A1} v2`);
    });

    it('行の在る記事は本人の選びを上書きしない (private は push し直しても出ない)', async () => {
        const s = await setup();
        s.env.DB._db.prepare("INSERT INTO article_pub VALUES (?, ?, 'private', 1)").run(UID, NEWID);
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.states[NEWID]).toBe('private');
        expect((await serve(s, NEWID)).status).toBe(404);
    });

    it('公開待ち (pending) は門を今は満たすので published に上がる', async () => {
        const s = await setup();
        s.env.DB._db.prepare("INSERT INTO article_pub VALUES (?, ?, 'pending', 1)").run(UID, NEWID);
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.states[NEWID]).toBe('published');
        expect(stateOf(s, NEWID)).toBe('published');
        expect((await serve(s, NEWID)).status).toBe(200);
    });

    it('push の途中 (sites/ へ写した直後) に非公開が来ると、読み直しで sites/ から消える (index.html を先に)', async () => {
        const s = await setup();
        const origPut = s.R2.put.bind(s.R2);
        const dels = [];
        const origDel = s.R2.delete.bind(s.R2);
        s.R2.delete = async (k) => { dels.push(k); return origDel(k); };
        s.R2.put = async (k, b) => {
            const r = await origPut(k, b);
            if (k === B + `${NEWID}/index.html`) s.env.DB._db.prepare("UPDATE article_pub SET state = 'private' WHERE uid = ? AND public_id = ?").run(UID, NEWID);
            return r;
        };
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.states[NEWID]).toBe('private');
        expect(has(s, B + `${NEWID}/index.html`)).toBe(false);
        expect(has(s, B + `${NEWID}/og.png`)).toBe(false);
        expect(has(s, P + `${NEWID}/index.html`)).toBe(true);
        expect(dels.filter(k => k.startsWith(B))).toEqual([B + `${NEWID}/index.html`, B + `${NEWID}/og.png`]);
        expect((await serve(s, NEWID)).status).toBe(404);
    });

    it('D1 が読めない時は pushed/ にだけ置き、sites/ には書かない (出ている版は古いまま)・stateSkipped=d1', async () => {
        const s = await setup({ d1: false });
        const body = await (await publish(s.env, { files: [...artFiles(NEWID, 'v1'), ...artFiles(A1, 'v2')] })).json();
        expect(body.stateSkipped).toBe('d1');
        expect(body.states).toEqual({});
        expect(has(s, P + `${NEWID}/index.html`)).toBe(true);
        expect(has(s, B + `${NEWID}/index.html`)).toBe(false);
        expect(await (await serve(s, A1)).text()).toContain(`${A1} v0`);
    });

    it('D1 の問い合わせが落ちた時も同じ (sites/ に書かない)', async () => {
        const s = await setup();
        const prep = s.env.DB.prepare.bind(s.env.DB);
        s.env.DB.prepare = (sql) => { if (/article_pub/.test(sql)) throw new Error('down'); return prep(sql); };
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.stateSkipped).toBe('d1');
        expect(has(s, B + `${NEWID}/index.html`)).toBe(false);
    });

    it('記事でない物 (一覧・profile.json) は sites/ 直下に置く', async () => {
        const s = await setup();
        await publish(s.env, { files: [{ path: 'index.html', content: '<html>new top</html>' }, { path: 'profile.json', content: '{"version":1}' }] });
        expect(String(s.R2.store.get(B + 'index.html').body)).toContain('new top');
        expect(has(s, B + 'profile.json')).toBe(true);
        expect(has(s, P + 'index.html')).toBe(false);
    });

    it('記事を消す (deletes) は sites/ の index.html → og.png → pushed/ の順で、article_pub の行も消す', async () => {
        const s = await setup();
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const dels = [];
        const origDel = s.R2.delete.bind(s.R2);
        s.R2.delete = async (k) => { dels.push(k); return origDel(k); };
        expect((await publish(s.env, { files: [], deletes: [NEWID] })).status).toBe(200);
        expect(dels).toEqual([B + `${NEWID}/index.html`, B + `${NEWID}/og.png`, P + `${NEWID}/og.png`, P + `${NEWID}/index.html`].filter((k, i, a) => a.indexOf(k) === i).sort((a, b) => dels.indexOf(a) - dels.indexOf(b)));
        expect(dels.slice(0, 2)).toEqual([B + `${NEWID}/index.html`, B + `${NEWID}/og.png`]);
        expect(dels.slice(2).every(k => k.startsWith(P))).toBe(true);
        expect(stateOf(s, NEWID)).toBeUndefined();
        expect((await serve(s, NEWID)).status).toBe(404);
    });

    it('deleteMissing は送らなかった記事 (今の記事も) を sites/ と pushed/ から消す', async () => {
        const s = await setup();
        await publish(s.env, { deleteMissing: true, files: [...artFiles(NEWID, 'v1'), { path: 'index.html', content: 'x' }] });
        expect(has(s, B + `${A1}/index.html`)).toBe(false);
        expect(has(s, B + `${NEWID}/index.html`)).toBe(true);
    });
});

describe('quota (R21): 数えるのは pushed/ と、記事でない sites/ の物と、pushed/ に無い今の記事', () => {
    const real = (s) => {
        let t = 0;
        const pushedIds = new Set([...s.R2.store.keys()].filter(k => k.startsWith(P)).map(k => k.slice(P.length).split('/')[0]));
        for (const [k, o] of s.R2.store) {
            if (k.startsWith(P)) t += o.size;
            else if (k.startsWith(B)) { const rel = k.slice(B.length); const id = rel.includes('/') ? rel.split('/')[0] : null; if (!id || !pushedIds.has(id)) t += o.size; }
        }
        return t;
    };
    it('公開 (sites/ への写し) は数えず、使用量は数え方の合計と合う', async () => {
        const s = await setup();
        expect(used(s)).toBe(real(s));
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const sz = [...s.R2.store.entries()].filter(([k]) => k.startsWith(P + NEWID)).reduce((a, [, o]) => a + o.size, 0);
        expect(used(s)).toBe(s.used0 + sz);
        expect(used(s)).toBe(real(s));
        await publish(s.env, { files: artFiles(A1, 'v22') });
        expect(used(s)).toBe(real(s));
        await publish(s.env, { files: [], deletes: [NEWID, A1] });
        expect(used(s)).toBe(real(s));
    });
});

describe('GET /publish/file (R05) の読み先', () => {
    it('切り替え ON: 記事は pushed/ を読み、無ければ sites/。記事でない物は sites/', async () => {
        const s = await setup({ auto: false });
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const get = (rel) => call(s.env, `/publish/file?path=${encodeURIComponent(rel)}`);
        expect(await (await get(`${NEWID}/index.html`)).text()).toContain(`${NEWID} v1`);
        expect(await (await get(`${A1}/index.html`)).text()).toContain(`${A1} v0`);
        expect(await (await get('index.html')).text()).toContain('top');
    });
    it('切り替え OFF: pushed/ は読まない', async () => {
        const s = await setup({ split: false });
        await s.R2.put(P + `${NEWID}/index.html`, art(NEWID, 'p'));
        expect((await call(s.env, `/publish/file?path=${NEWID}/index.html`)).status).toBe(404);
    });
});

describe('切り替え OFF は今の道', () => {
    it('他人の uid だけ名指しでは今の道 (記事を sites/ に直に置き、pushed/ を使わない・states を返さない)', async () => {
        const s = await setup({ split: false });
        s.env.PUSH_SPLIT_UIDS = 'other';
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.states).toBeUndefined();
        expect(has(s, B + `${NEWID}/index.html`)).toBe(true);
        expect([...s.R2.store.keys()].some(k => k.startsWith('pushed/'))).toBe(false);
    });
});

const post = (env, path, body, key) => call(env, path, { method: 'POST', body: JSON.stringify(body) }, key);
const r2Snap = (s) => JSON.stringify([...s.R2.store.keys()].sort());
const d1Snap = (s) => JSON.stringify(s.env.DB._db.prepare('SELECT * FROM article_pub ORDER BY uid, public_id').all());

describe('門 (gateReasons) と自動公開 (step3)', () => {
    it('URL の名前が無いと公開待ち (gate に username)・配信で出ない', async () => {
        const s = await setup({ username: null });
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.states[NEWID]).toBe('pending');
        expect(body.gate).toEqual(['username']);
        expect(has(s, B + `${NEWID}/index.html`)).toBe(false);
    });
    it('名前が無い (profile も D1 も空) と公開待ち (gate に name)。この push の profile に名前があれば通る', async () => {
        const s = await setup({ name: '' });
        const b1 = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(b1.states[NEWID]).toBe('pending');
        expect(b1.gate).toEqual(['name']);
        const s2 = await setup({ name: '' });
        const b2 = await (await publish(s2.env, { files: artFiles(NEWID, 'v1'), profile: { displayName: 'アリス' } })).json();
        expect(b2.states[NEWID]).toBe('published');
        expect((await serve(s2, NEWID)).status).toBe(200);
    });
    it('unlisted の人には名前の門を当てない (URL の名前の門は当てる)', async () => {
        const s = await setup({ name: '', unlisted: true });
        const body = await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json();
        expect(body.gate).toEqual([]);
        expect(body.states[NEWID]).toBe('published');
    });
    it('POST /publish/settings で自動公開を OFF/ON にすると、初めての push の状態が変わる', async () => {
        const s = await setup();
        expect((await post(s.env, '/publish/settings', { autoPublish: false })).status).toBe(200);
        expect((await (await publish(s.env, { files: artFiles(NEWID, 'v1') })).json()).states[NEWID]).toBe('private');
        expect((await (await call(s.env, '/publish/articles')).json()).autoPublish).toBe(false);
        await post(s.env, '/publish/settings', { autoPublish: true });
        expect((await (await publish(s.env, { files: artFiles(A2, 'v1') })).json()).states[A2]).toBe('published');
    });
});

describe('公開待ちの繰り上げ (promotePending)', () => {
    it('URL の名前を付けると、公開待ちが配信で 200 になる', async () => {
        const s = await setup({ username: null });
        s.KV.store.delete('uname:alice');
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        expect(stateOf(s, NEWID)).toBe('pending');
        expect((await post(s.env, '/username', { username: 'alice' })).status).toBe(200);
        expect(stateOf(s, NEWID)).toBe('published');
        expect((await serve(s, NEWID)).status).toBe(200);
    });
    it('名前が入った (syncProfile) 後に公開待ちが繰り上がる', async () => {
        const s = await setup({ name: '' });
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        expect(stateOf(s, NEWID)).toBe('pending');
        await publish(s.env, { files: [{ path: 'index.html', content: 'x' }], profile: { displayName: 'アリス' } });
        expect(stateOf(s, NEWID)).toBe('published');
        expect((await serve(s, NEWID)).status).toBe(200);
    });
});

describe('POST /publish/visibility と GET /publish/articles', () => {
    it('非公開で 404・公開で 200 (index.html を最後に写す)', async () => {
        const s = await setup();
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const r1 = await (await post(s.env, '/publish/visibility', { ids: [NEWID], publish: false })).json();
        expect(r1.results).toEqual([{ publicId: NEWID, state: 'private' }]);
        expect((await serve(s, NEWID)).status).toBe(404);
        s.R2.putLog = [];
        const r2 = await (await post(s.env, '/publish/visibility', { ids: [NEWID], publish: true })).json();
        expect(r2.results[0].state).toBe('published');
        expect(s.R2.putLog.slice(-2)).toEqual([`${NEWID}/og.png`, `${NEWID}/index.html`]);
        expect(await (await serve(s, NEWID)).text()).toContain(`${NEWID} v1`);
        const list = await (await call(s.env, '/publish/articles')).json();
        expect(list.gate).toEqual({ name: true, username: true, missing: [] });
        // #958 の欄だけを見る (イシュー#962 で題・数などの欄を足した＝この3欄の値は変えていない)
        expect(list.articles.map(({ publicId, state, moderated }) => ({ publicId, state, moderated }))).toEqual([{ publicId: A1, state: 'published', moderated: false }, { publicId: NEWID, state: 'published', moderated: false }]);
    });
    it('公開で門が足りなければ公開待ちに留める', async () => {
        const s = await setup({ auto: false, name: '' });
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const r = await (await post(s.env, '/publish/visibility', { ids: [NEWID], publish: true })).json();
        expect(r.results[0]).toMatchObject({ state: 'pending', gate: ['name'] });
        expect((await serve(s, NEWID)).status).toBe(404);
    });
    it('今の記事 (pushed/ に無い) を非公開にすると、消す前に pushed/ へ写る', async () => {
        const s = await setup();
        await post(s.env, '/publish/visibility', { ids: [A1], publish: false });
        expect(has(s, P + `${A1}/index.html`)).toBe(true);
        expect(has(s, P + `${A1}/og.png`)).toBe(true);
        expect(has(s, B + `${A1}/index.html`)).toBe(false);
        expect((await serve(s, A1)).status).toBe(404);
        await post(s.env, '/publish/visibility', { ids: [A1], publish: true });
        expect(await (await serve(s, A1)).text()).toContain(`${A1} v0`);
    });
    it('他人の記事は別のセッションから公開も非公開もできない (R2 も D1 も変わらない)', async () => {
        const s = await setup({ auto: false });
        s.env.PUSH_SPLIT_UIDS = `${UID},${UID2}`;
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        const r0 = r2Snap(s), d0 = d1Snap(s);
        for (const pub of [true, false]) {
            const r = await (await post(s.env, '/publish/visibility', { ids: [NEWID, A1], publish: pub, uid: UID, siteId: SITE }, KEY2)).json();
            expect(r.results.every(x => x.error === 'not found')).toBe(true);
        }
        expect(r2Snap(s)).toBe(r0);
        expect(d1Snap(s)).toBe(d0);
        expect((await serve(s, NEWID)).status).toBe(404);
    });
    it('ids の検査 (空・形・数) は 400。切り替えが off の uid には articles と visibility は 404', async () => {
        const s = await setup();
        for (const ids of [[], ['x'], 'x', Array(201).fill(A1)]) expect((await post(s.env, '/publish/visibility', { ids, publish: true })).status).toBe(400);
        const off = await setup({ split: false });
        expect((await call(off.env, '/publish/articles')).status).toBe(404);
        expect((await post(off.env, '/publish/visibility', { ids: [A1], publish: false })).status).toBe(404);
        expect(has(off, B + `${A1}/index.html`)).toBe(true);
    });
});

describe('POST /publish/settings のタグ (切り替えが off でも効く)', () => {
    it('空のタグが届く・形の合わないタグは 400', async () => {
        const s = await setup({ split: false });
        s.KV.store.set(`uid:${UID}`, JSON.stringify({ uid: UID, siteId: SITE, username: 'alice', affiliateTag: 'old-22' }));
        const r = await post(s.env, '/publish/settings', { affiliateTag: '' });
        expect(r.status).toBe(200);
        expect(JSON.parse(s.KV.store.get(`uid:${UID}`)).affiliateTag).toBe('');
        expect((await post(s.env, '/publish/settings', { affiliateTag: 'new-22' })).status).toBe(200);
        expect(JSON.parse(s.KV.store.get(`uid:${UID}`)).affiliateTag).toBe('new-22');
        expect((await post(s.env, '/publish/settings', { affiliateTag: 'a b' })).status).toBe(400);
        expect(JSON.parse(s.KV.store.get(`uid:${UID}`)).affiliateTag).toBe('new-22');
    });
});

describe('退会 (R06)', () => {
    it('pushed/ と article_pub・publish_settings の行も消える', async () => {
        const s = await setup({ auto: true });
        await publish(s.env, { files: artFiles(NEWID, 'v1') });
        expect(has(s, P + `${NEWID}/index.html`)).toBe(true);
        const res = await call(s.env, '/account', { method: 'DELETE' });
        expect(res.status).toBe(200);
        expect([...s.R2.store.keys()].some(k => k.startsWith(P) || k.startsWith(B))).toBe(false);
        expect(s.env.DB._db.prepare('SELECT COUNT(*) c FROM article_pub WHERE uid = ?').get(UID).c).toBe(0);
        expect(s.env.DB._db.prepare('SELECT COUNT(*) c FROM publish_settings WHERE uid = ?').get(UID).c).toBe(0);
    });
});

// 運営の非表示 (R14・step4): 配信を止め、戻すと写し直す。切り替えの on/off に依らず全員に効く。
describe('運営の非表示 (POST /admin/articles/:id/hide|restore)', () => {
    const ROW = 'row-a1';
    async function withRow(opts) {
        const s = await setup(opts);
        s.env.ADMIN_EMAILS = 'admin@example.com';
        await s.KV.put(`uid:${UID2}`, JSON.stringify({ uid: UID2, siteId: SITE2, createdAt: 0, username: 'bob', email: 'admin@example.com' }));
        s.env.DB._db.prepare("INSERT INTO sites (id, uid, url, title, created_at, updated_at, public_id) VALUES (?, ?, ?, 't', 1, 1, ?)").run(ROW, UID, `https://bookshelf.asayake.org/alice/${A1}/`, A1);
        return s;
    }
    const moderate = (s, action) => post(s.env, `/admin/articles/${ROW}/${action}`, {}, KEY2);
    const hiddenOf = (s) => s.env.DB._db.prepare('SELECT hidden FROM sites WHERE id = ?').get(ROW).hidden;

    for (const split of [true, false]) {
        const tag = split ? '切り替え ON' : '切り替え OFF';
        it(`${tag}: 隠すと配信が 404 (index.html を先に消し、pushed/ へ控える)・戻すと 200`, async () => {
            const s = await withRow({ split });
            const dels = []; const del = s.R2.delete.bind(s.R2); s.R2.delete = async (k) => { dels.push(k); return del(k); };
            expect((await serve(s, A1)).status).toBe(200);
            expect((await moderate(s, 'hide')).status).toBe(200);
            expect(hiddenOf(s)).toBe(1);
            expect((await serve(s, A1)).status).toBe(404);
            expect(has(s, B + `${A1}/og.png`)).toBe(false);
            expect(dels.filter(k => k.startsWith(B))).toEqual([B + `${A1}/index.html`, B + `${A1}/og.png`]);
            expect(has(s, P + `${A1}/index.html`)).toBe(true);
            expect((await moderate(s, 'restore')).status).toBe(200);
            const r = await serve(s, A1);
            expect(r.status).toBe(200);
            expect(await r.text()).toContain(`${A1} v0`);
        });

        it(`${tag}: 非表示の間に push しても sites/ に出ない (戻すと新しい版が出る)`, async () => {
            const s = await withRow({ split });
            await moderate(s, 'hide');
            s.R2.putLog = [];
            const res = await publish(s.env, { files: artFiles(A1, 'v2'), deleteMissing: false });
            expect(s.R2.putLog).not.toContain(`${A1}/index.html`);   // sites/ へ一度も書かない (読み直しで消すのでなく、初めから写さない)
            expect(res.status).toBe(200);
            expect(has(s, B + `${A1}/index.html`)).toBe(false);
            expect(has(s, B + `${A1}/og.png`)).toBe(false);
            expect((await serve(s, A1)).status).toBe(404);
            await moderate(s, 'restore');
            expect(await (await serve(s, A1)).text()).toContain(`${A1} v2`);
        });
    }

    it('切り替え OFF: 前から sites/ に残る非表示の記事は、push し直すと sites/ から消え pushed/ へ置かれる', async () => {
        const s = await withRow({ split: false });
        s.env.DB._db.prepare('UPDATE sites SET hidden = 1, status = ? WHERE id = ?').run('hidden', ROW);   // 直す前に隠された記事 (配信が残っている)
        expect((await serve(s, A1)).status).toBe(200);
        await publish(s.env, { files: artFiles(A1, 'v3') });
        expect((await serve(s, A1)).status).toBe(404);
        expect(has(s, P + `${A1}/index.html`)).toBe(true);
    });

    it('切り替え ON: 非表示の間に本人が公開しても sites/ に出ない', async () => {
        const s = await withRow({ split: true });
        await moderate(s, 'hide');
        await post(s.env, '/publish/visibility', { ids: [A1], publish: false });
        const r = await (await post(s.env, '/publish/visibility', { ids: [A1], publish: true })).json();
        expect(r.results[0].publicId).toBe(A1);
        expect(has(s, B + `${A1}/index.html`)).toBe(false);
        expect((await serve(s, A1)).status).toBe(404);
    });

    it('戻す時、本人が非公開にしていた記事は写し直さない', async () => {
        const s = await withRow({ split: true });
        await moderate(s, 'hide');
        await post(s.env, '/publish/visibility', { ids: [A1], publish: false });
        await moderate(s, 'restore');
        expect(hiddenOf(s)).toBe(0);
        expect((await serve(s, A1)).status).toBe(404);
    });

    it('管理者でない人は隠せない (403・配信も変わらない)', async () => {
        const s = await withRow({ split: false });
        const res = await post(s.env, `/admin/articles/${ROW}/hide`, {}, KEY);
        expect(res.status).toBe(403);
        expect((await serve(s, A1)).status).toBe(200);
    });
});
