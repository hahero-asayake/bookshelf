// @vitest-environment node
// 管理画面の設定の口 (イシュー#962 step2): GET /me/settings と PUT /profile/avatar を本物の fetch ハンドラで叩く
// (関数の直呼びにしない)。R2/KV は模擬・D1 は sqlite (#958 の土台と同じ形)。
import { describe, it, expect, beforeEach } from 'vitest';
import hub from '../../cf-worker/asayake-hub.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

const KEY = 'hk_abc123', UID = 'u1', SITE = 'site1', B = `sites/${SITE}/`;
const KEY2 = 'hk_def456', UID2 = 'u2', SITE2 = 'site2';

// w×h の PNG (fill で中身を変える＝版が変わる)。noIend で末尾の IEND を落とす
function png(fill = 7, { w = 256, h = 256, noIend = false, idat = 100 } = {}) {
    const chunk = (type, data) => {
        const b = Buffer.alloc(12 + data.length);
        b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
        if (type === 'IEND') Buffer.from([0xae, 0x42, 0x60, 0x82]).copy(b, 8 + data.length);
        return b;
    };
    const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 6;
    const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', hd), chunk('IDAT', Buffer.alloc(idat, fill))];
    if (!noIend) parts.push(chunk('IEND', Buffer.alloc(0)));
    return Buffer.concat(parts);
}
async function versionOf(buf) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    return [...h.slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
}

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
    const sizeOf = (v) => (typeof v === 'string' ? new TextEncoder().encode(v).length : v.byteLength);
    return {
        store,
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: sizeOf(v), text: async () => (typeof v === 'string' ? v : new TextDecoder().decode(v)) }; },
        async head(k) { const v = store.get(k); return v == null ? null : { size: sizeOf(v) }; },
        async put(k, v) { store.set(k, v); return { size: sizeOf(v) }; },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, size: sizeOf(v) })), truncated: false }; }
    };
}

const OLD_V = '11111111', STALE_V = '22222222';
function setup({ split = true, unlisted = false, hidden = false } = {}) {
    const R2 = makeR2();
    R2.store.set(`${B}avatar-${OLD_V}.png`, new Uint8Array(1000));     // 今の版 (profile.json と D1 が指す)
    R2.store.set(`${B}avatar-${STALE_V}.png`, new Uint8Array(500));    // 古い残り
    R2.store.set(`${B}profile.json`, JSON.stringify({ version: 1, avatarV: OLD_V }));
    R2.store.set(`sites/${SITE2}/avatar-33333333.png`, new Uint8Array(10));   // 他人
    const KV = makeKV({
        [`key:${KEY}`]: { uid: UID, siteId: SITE, created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: SITE, createdAt: 0, username: 'alice', affiliateTag: 'alice-22' },
        [`uname:alice`]: { uid: UID, siteId: SITE, ...(unlisted ? { unlisted: true } : {}) },
        [`key:${KEY2}`]: { uid: UID2, siteId: SITE2, created: 1 },
        [`uid:${UID2}`]: { uid: UID2, siteId: SITE2, createdAt: 0, username: 'bob' },
        [`uname:bob`]: { uid: UID2, siteId: SITE2 },
        [`usage:${UID}`]: '5000',
    });
    const env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test', ...(split ? { PUSH_SPLIT_UIDS: `${UID},${UID2}` } : {}) };
    env.DB = makeSqliteD1();
    const db = env.DB._db;
    db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at, bio, links, texts_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?, 1)`)
        .run(UID, 'アリス', OLD_V, hidden ? 'hidden' : 'active', 'こんにちは', JSON.stringify([{ kind: 'web', url: 'https://example.com/' }]));
    db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at, bio, links, texts_at) VALUES (?, 'ボブ', '33333333', 'active', 1, 1, 'ボブの紹介', '[]', 1)`).run(UID2);
    db.prepare('INSERT INTO publish_settings (uid, auto_publish, updated_at) VALUES (?, 0, 1)').run(UID);
    return { env, R2, KV, db };
}
const call = (env, path, init = {}, key = KEY) => hub.fetch(new Request('https://hub.test' + path, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) } }), env, {});
const putAvatar = (env, buf, key = KEY) => call(env, '/profile/avatar', { method: 'PUT', body: buf, headers: { 'Content-Type': 'image/png' } }, key);
const avatarKeys = (s, site = SITE) => [...s.R2.store.keys()].filter(k => k.startsWith(`sites/${site}/avatar-`)).sort();
const row = (s, uid = UID) => s.db.prepare('SELECT avatar_v, updated_at FROM profiles WHERE uid = ?').get(uid);

beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });

describe('GET /me/settings (イシュー#962)', () => {
    it('切り替えが off の人は 404', async () => {
        const s = setup({ split: false });
        expect((await call(s.env, '/me/settings')).status).toBe(404);
    });

    it('D1 profiles の名前・自己紹介・リンク・アイコンと、自動公開・タグ・URL の名前・門を返す', async () => {
        const s = setup();
        const res = await call(s.env, '/me/settings');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            autoPublish: false, affiliateTag: 'alice-22', username: 'alice', unlisted: false,
            name: 'アリス', bio: 'こんにちは', links: [{ kind: 'web', url: 'https://example.com/' }], hidden: false,
            avatarUrl: `https://bookshelf.asayake.org/alice/avatar-${OLD_V}.png`,
            limits: { name: 30, bio: 160, bioLines: 5, links: 5 },
            gate: { name: true, username: true, missing: [] },
        });
    });

    it('他人の profile は読めない (行はセッションの uid だけで決まる)', async () => {
        const s = setup();
        const a = await (await call(s.env, '/me/settings')).json();
        const b = await (await call(s.env, '/me/settings', {}, KEY2)).json();
        expect(a.name).toBe('アリス');
        expect(b).toMatchObject({ name: 'ボブ', bio: 'ボブの紹介', username: 'bob', avatarUrl: 'https://bookshelf.asayake.org/bob/avatar-33333333.png' });
        expect(JSON.stringify(b)).not.toContain('アリス');
    });

    it('一覧に出さない印の人は unlisted:true でプロフィールの欄は空 (PUT /profile が 409 と同じ扱い)', async () => {
        const s = setup({ unlisted: true });
        const b = await (await call(s.env, '/me/settings')).json();
        expect(b).toMatchObject({ unlisted: true, name: '', bio: '', links: [], avatarUrl: null, autoPublish: false, username: 'alice' });
        expect((await call(s.env, '/profile', { method: 'PUT', body: JSON.stringify({ displayName: 'x' }), headers: { 'Content-Type': 'application/json' } })).status).toBe(409);
    });

    it('運営が隠した人はアイコンの URL を出さない', async () => {
        const b = await (await call(setup({ hidden: true }).env, '/me/settings')).json();
        expect(b).toMatchObject({ hidden: true, avatarUrl: null });
    });
});

describe('PUT /profile/avatar (イシュー#962)', () => {
    it('切り替えが off の人は 404 で何も変えない', async () => {
        const s = setup({ split: false });
        expect((await putAvatar(s.env, png(1))).status).toBe(404);
        expect(row(s).avatar_v).toBe(OLD_V);
        expect(avatarKeys(s)).toEqual([`${B}avatar-${OLD_V}.png`, `${B}avatar-${STALE_V}.png`]);
    });

    it('壊れた PNG・大きさ違い・IEND が無い物は 400、300KB を超えると 413。何も変えない', async () => {
        const s = setup();
        expect((await putAvatar(s.env, Buffer.from('not a png at all'))).status).toBe(400);
        expect((await putAvatar(s.env, png(1, { w: 128, h: 128 }))).status).toBe(400);
        expect((await putAvatar(s.env, png(1, { w: 256, h: 255 }))).status).toBe(400);
        expect((await putAvatar(s.env, png(1, { noIend: true }))).status).toBe(400);
        expect((await putAvatar(s.env, png(1, { idat: 300 * 1024 }))).status).toBe(413);
        expect(row(s)).toEqual({ avatar_v: OLD_V, updated_at: 1 });
        expect(avatarKeys(s)).toHaveLength(2);
        expect(s.KV.store.get(`usage:${UID}`)).toBe('5000');
    });

    it('置くと avatar_v が変わり updated_at が進む。今回の版と1つ前の版を残し、それより古い版は R2 から消える', async () => {
        const s = setup();
        const A = png(1), Bp = png(2), C = png(3);
        const [vA, vB, vC] = await Promise.all([versionOf(A), versionOf(Bp), versionOf(C)]);
        // 1回目: 古い残り (STALE) が消え、1つ前 (OLD＝D1 と profile.json が指す) は残る
        const r1 = await putAvatar(s.env, A);
        expect(r1.status).toBe(200);
        expect(await r1.json()).toEqual({ ok: true, avatar: vA, avatarUrl: `https://bookshelf.asayake.org/alice/avatar-${vA}.png`, removed: 1 });
        expect(row(s).avatar_v).toBe(vA);
        expect(row(s).updated_at).toBeGreaterThan(1);
        expect(avatarKeys(s)).toEqual([`${B}avatar-${OLD_V}.png`, `${B}avatar-${vA}.png`].sort());
        expect(Number(s.KV.store.get(`usage:${UID}`))).toBe(5000 + A.length - 500);
        // 2回目: A は D1 が指していた版＝残る。OLD は profile.json が指す＝残る
        await putAvatar(s.env, Bp);
        expect(avatarKeys(s)).toEqual([`${B}avatar-${OLD_V}.png`, `${B}avatar-${vA}.png`, `${B}avatar-${vB}.png`].sort());
        // 3回目: A は1つ前でも profile.json の版でもない＝消える
        await putAvatar(s.env, C);
        expect(row(s).avatar_v).toBe(vC);
        expect(avatarKeys(s)).toEqual([`${B}avatar-${OLD_V}.png`, `${B}avatar-${vB}.png`, `${B}avatar-${vC}.png`].sort());
        expect(s.R2.store.has(`${B}avatar-${vA}.png`)).toBe(false);
        // GET /me/settings も新しい版を指す
        expect((await (await call(s.env, '/me/settings')).json()).avatarUrl).toBe(`https://bookshelf.asayake.org/alice/avatar-${vC}.png`);
        // 他人のアイコンと行は触らない
        expect(avatarKeys(s, SITE2)).toEqual([`sites/${SITE2}/avatar-33333333.png`]);
        expect(row(s, UID2).avatar_v).toBe('33333333');
    });

    it('同じ絵をもう一度置いても増えない', async () => {
        const s = setup();
        await putAvatar(s.env, png(5));
        const used = s.KV.store.get(`usage:${UID}`);
        const n = avatarKeys(s).length;
        expect((await putAvatar(s.env, png(5))).status).toBe(200);
        expect(avatarKeys(s)).toHaveLength(n);
        expect(s.KV.store.get(`usage:${UID}`)).toBe(used);
    });

    it('一覧に出さない印の人は 409 unlisted・運営が隠した人は 409 hidden', async () => {
        const u = setup({ unlisted: true });
        const r = await putAvatar(u.env, png(1));
        expect(r.status).toBe(409);
        expect((await r.json()).error).toBe('unlisted');
        const h = setup({ hidden: true });
        const r2 = await putAvatar(h.env, png(1));
        expect(r2.status).toBe(409);
        expect((await r2.json()).error).toBe('hidden');
        expect(avatarKeys(h)).toHaveLength(2);
    });

    it('公開 (POST /publish) のアイコンの検査も同じ関数を通る (大きさ違いは 400)', async () => {
        const s = setup({ split: false });
        const res = await call(s.env, '/publish', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ affiliateTag: '', deleteMissing: false, files: [{ path: 'avatar-abcdef01.png', content: png(1, { w: 128, h: 128 }).toString('base64'), encoding: 'base64' }] })
        });
        expect(res.status).toBe(400);
        expect((await res.json()).error).toContain('avatar must be 256x256');
    });
});
