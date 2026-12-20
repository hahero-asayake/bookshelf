// @vitest-environment node
// 利用者のプロフィールの写し (D1 profiles) と、利用者の頁の通報・運営の口 (イシュー#808 step4・02_設計 C/G-2/G-3)。
//  - POST /publish の profile: 行の持ち主はセッションの uid だけ。検査に落ちても公開は成功し profileSkipped に理由。
//  - アイコンの版は在る file だけを指す。自己紹介・リンクの保存は hub-profile-texts-959.test.js (イシュー#959)。
//  - 通報: 利用者の頁の URL (bookshelf.asayake.org/<名前>/・<HUB>/public/<siteId>/) を target_type='profile' で受ける。
//  - 運営: /admin/reports に profiles・hiddenProfiles。/admin/profiles/:siteId/hide|restore。uid は応答に出さない。
// 経路を通す形: default export の fetch。D1 は実 SQLite (node:sqlite)。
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
function makeR2() {
    const store = new Map();
    const sizeOf = (v) => (typeof v === 'string' ? new TextEncoder().encode(v).length : v.byteLength || 0);
    return {
        store,
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: sizeOf(v) }; },
        async head(k) { const v = store.get(k); return v == null ? null : { size: sizeOf(v) }; },
        async put(k, body) { store.set(k, body); return { httpEtag: '"e"' }; },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: sizeOf(store.get(key)) })), truncated: false }; }
    };
}

const A = 'AbCdEfGhIj';
let env, DB, pending;

beforeEach(() => {
    DB = makeSqliteD1();
    env = {
        DB, BUCKET: makeR2(), HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600', ADMIN_EMAILS: 'admin@example.com',
        KV: makeKV({
            'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { email: 'alice@example.com', siteId: 'sa', username: 'alice' }, 'usage:ualice': '0',
            'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'site:sa': 'ualice',
            'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { email: 'bob@example.com', siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
            'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'uname:bobby': { uid: 'ubob', siteId: 'sb', movedTo: 'bob' }, 'site:sb': 'ubob',
            // 利用者名が未設定の人 (旧 URL hub.example/public/<siteId>/)
            'key:hk_cccccc': { uid: 'ucarol', siteId: 'sc' }, 'uid:ucarol': { email: 'carol@example.com', siteId: 'sc' }, 'usage:ucarol': '0', 'site:sc': 'ucarol',
            'key:hk_dddddd': { uid: 'uadmin', siteId: 'sd' }, 'uid:uadmin': { email: 'admin@example.com', siteId: 'sd' }, 'usage:uadmin': '0', 'site:sd': 'uadmin',
            'uname:gone': { tombstone: true, owner: 'x' },
            // 一覧に出さない印のテスト用アカウント
            'key:hk_eeeeee': { uid: 'utest', siteId: 'st' }, 'uid:utest': { email: 'test@example.com', siteId: 'st', username: 'tester' }, 'usage:utest': '0',
            'uname:tester': { uid: 'utest', siteId: 'st', unlisted: true }, 'site:st': 'utest'
        })
    };
    pending = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const call = async (path, method, body, key) => {
    const res = await worker.fetch(new Request('https://hub.example' + path, {
        method, headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: body != null ? JSON.stringify(body) : undefined
    }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
};
const top = { path: 'index.html', content: '<html>top</html>' };
const publish = (extra = {}, key = 'hk_aaaaaa', files = [top]) => call('/publish', 'POST', { files, deleteMissing: true, ...extra }, key);
const prof = (uid) => DB.rows('SELECT * FROM profiles WHERE uid = ?', uid)[0];
const allProfiles = () => DB.rows('SELECT uid FROM profiles ORDER BY uid').map(r => r.uid);
const reports = () => DB.rows(`SELECT * FROM reports ORDER BY created_at`);

describe('POST /publish の profile (持ち主はセッションの uid だけ)', () => {
    it('T1 A が公開すると profiles に A の行だけができる (名前・avatar_v は空・status=active)', async () => {
        const res = await publish({ profile: { displayName: 'アリス' } });
        expect(res.status).toBe(200);
        const j = await res.json();
        expect(j).toMatchObject({ ok: true, profile: 'saved' });
        expect(j.profileSkipped).toBeUndefined();
        expect(allProfiles()).toEqual(['ualice']);
        expect(prof('ualice')).toMatchObject({ display_name: 'アリス', avatar_v: '', status: 'active', report_count: 0 });
    });

    it('T2 body に他人の uid・username・siteId を入れても、変わるのは A の行だけ (B の行は変わらない)', async () => {
        await publish({ profile: { displayName: 'ボブ' } }, 'hk_bbbbbb');
        const before = prof('ubob');
        const bobR2 = env.BUCKET.store.get('sites/sb/index.html');
        const res = await publish({
            uid: 'ubob', username: 'bob', siteId: 'sb',
            profile: { displayName: '乗っ取り', uid: 'ubob', username: 'bob', siteId: 'sb' }
        });
        expect(res.status).toBe(200);
        const j = await res.json();
        expect(j.siteId).toBe('sa');
        expect(prof('ubob')).toEqual(before);
        expect(prof('ualice').display_name).toBe('乗っ取り');
        // R2 も A のサイトにだけ書かれる (B の頁はそのまま)
        expect([...env.BUCKET.store.keys()].filter(k => k.startsWith('sites/sb/'))).toEqual(['sites/sb/index.html']);
        expect(env.BUCKET.store.get('sites/sb/index.html')).toBe(bobR2);
        expect(env.BUCKET.store.has('sites/sa/index.html')).toBe(true);
    });

    it('T3 セッション無しは 401 で、何も書かれない', async () => {
        const res = await call('/publish', 'POST', { files: [top], profile: { displayName: 'x' } }, null);
        expect(res.status).toBe(401);
        expect(allProfiles()).toEqual([]);
        expect(env.BUCKET.store.size).toBe(0);
    });

    it('`../` を含むパスは 400 で、プロフィールも書かれない', async () => {
        for (const path of ['../sb/index.html', 'a/../../sb/index.html', './index.html']) {
            const res = await publish({ profile: { displayName: 'アリス' } }, 'hk_aaaaaa', [{ path, content: 'x' }]);
            expect(res.status).toBe(400);
        }
        expect(allProfiles()).toEqual([]);
        expect([...env.BUCKET.store.keys()]).toEqual([]);
    });

    it('T4 profile の無い公開 (古いアプリ) は行を変えず、応答にも profile を足さない', async () => {
        await publish({ profile: { displayName: 'アリス' } });
        const before = prof('ualice');
        const j = await (await publish({})).json();
        expect(j.profile).toBeUndefined();
        expect(prof('ualice')).toEqual(before);
    });

    it('T5 一覧に出さない印のアカウントは行を作らず、在れば消える', async () => {
        DB._db.exec(`INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES ('utest','前の名前',1,1)`);
        const j = await (await publish({ profile: { displayName: 'テスト' } }, 'hk_eeeeee')).json();
        expect(j).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: 'unlisted' });
        expect(prof('utest')).toBeUndefined();
    });

    it('T6 hidden の間は、名前は保存し status は hidden のまま (本人の公開では戻らない)', async () => {
        await publish({ profile: { displayName: 'アリス' } });
        DB._db.exec(`UPDATE profiles SET status='hidden', report_count=3 WHERE uid='ualice'`);
        const j = await (await publish({ profile: { displayName: 'アリス2' } })).json();
        expect(j.profile).toBe('hidden');
        expect(prof('ualice')).toMatchObject({ display_name: 'アリス2', status: 'hidden', report_count: 3 });
    });

    it('T8 名義：30字は通り、31字は保存されない (公開は成功・profileSkipped に理由)', async () => {
        const ok30 = 'あ'.repeat(30);
        expect((await (await publish({ profile: { displayName: ok30 } })).json()).profile).toBe('saved');
        expect(prof('ualice').display_name).toBe(ok30);
        const res = await publish({ profile: { displayName: 'い'.repeat(31) } });
        expect(res.status).toBe(200);
        const j = await res.json();
        expect(j).toMatchObject({ ok: true, published: 1, profile: 'skipped', profileSkipped: 'display-name-too-long' });
        expect(prof('ualice').display_name).toBe(ok30);   // 前の値のまま
        // 絵文字1つは1字と数える (サロゲートで2と数えない)
        expect((await (await publish({ profile: { displayName: '📚'.repeat(30) } })).json()).profile).toBe('saved');
    });

    it('T8 名義：改行・制御文字・ゼロ幅・向きを変える文字は落とす。文字列でない物は保存しない', async () => {
        await publish({ profile: { displayName: '  ア\nリ\u0000ス​‮⁦﻿  さん ' } });
        expect(prof('ualice').display_name).toBe('アリス さん');
        const j = await (await publish({ profile: { displayName: { toString: 1 } } })).json();
        expect(j).toMatchObject({ profile: 'skipped', profileSkipped: 'bad-display-name' });
        expect(prof('ualice').display_name).toBe('アリス さん');
        const k = await (await publish({ profile: ['x'] })).json();
        expect(k).toMatchObject({ profile: 'skipped', profileSkipped: 'bad-profile' });
    });

    it('T9 許さない URL (javascript:・http:) を含む profile は名前も含めて保存しない (イシュー#959 で自己紹介・リンクは D1 に入る)', async () => {
        const j = await (await publish({ profile: {
            displayName: 'アリス', avatar: '3fa9c1d2', bio: '<script>alert(1)</script>',
            links: [{ kind: 'x', url: 'javascript:alert(1)' }, { kind: 'web', url: 'http://evil.example/' }]
        } })).json();
        expect(j).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: 'bad-link' });
        expect(prof('ualice')).toBeUndefined();
        expect(JSON.stringify(DB.rows('SELECT * FROM profiles'))).not.toMatch(/javascript|evil|script/);
    });

    it('D1 が無くても公開は成功し、profileSkipped=no-d1', async () => {
        delete env.DB;
        const res = await publish({ profile: { displayName: 'アリス' } });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: 'no-d1' });
    });

    it('T7 退会で、行とその利用者への通報が消える (他人の行は残る)', async () => {
        await publish({ profile: { displayName: 'アリス' } });
        await publish({ profile: { displayName: 'ボブ' } }, 'hk_bbbbbb');
        expect((await call('/community/report', 'POST', { articleUrl: 'https://bookshelf.asayake.org/alice/', category: 'spam' }, 'hk_bbbbbb')).status).toBe(200);
        expect(reports()).toHaveLength(1);
        const res = await call('/account', 'DELETE', null, 'hk_aaaaaa');
        expect(res.status).toBe(200);
        expect(prof('ualice')).toBeUndefined();
        expect(prof('ubob')).toBeDefined();
        expect(reports().filter(r => r.target_type === 'profile' && r.target_id === 'ualice')).toEqual([]);
    });
});

describe('POST /community/report (利用者の頁の通報)', () => {
    const rep = (url, key = 'hk_bbbbbb', o = {}) => call('/community/report', 'POST', { articleUrl: url, category: 'abuse', reason: '不快な自己紹介', ...o }, key);
    beforeEach(async () => {
        await publish({ profile: { displayName: 'アリス' } });   // sites/sa/index.html が在る
    });

    it('T18 利用者の頁の URL で通報でき、reports に profile で入り、件数が 1 増える', async () => {
        const res = await rep('https://bookshelf.asayake.org/alice/');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true });
        expect(reports()).toHaveLength(1);
        expect(reports()[0]).toMatchObject({ target_type: 'profile', target_id: 'ualice', uid: 'ubob', category: 'abuse', status: 'open' });
        expect(prof('ualice').report_count).toBe(1);
    });

    it('T19 自分の頁は 400。重複は duplicate で件数が増えない', async () => {
        expect((await rep('https://bookshelf.asayake.org/alice/', 'hk_aaaaaa')).status).toBe(400);
        expect(reports()).toHaveLength(0);
        await rep('https://bookshelf.asayake.org/alice/');
        expect(await (await rep('https://bookshelf.asayake.org/alice/')).json()).toEqual({ ok: true, duplicate: true });
        expect(prof('ualice').report_count).toBe(1);
    });

    // 公開していない人 (記事0本) も、利用者のページが開くなら通報できる (イシュー#979・tests/unit/hub-likers-979.test.js)＝ここからは外した
    it('T20 無い名前・墓標・形の違う URL は 404', async () => {
        for (const u of ['https://bookshelf.asayake.org/nobody/', 'https://bookshelf.asayake.org/gone/',
            'https://bookshelf.asayake.org/alice/?x=1', 'http://bookshelf.asayake.org/alice/', 'https://evil.example/alice/', 'https://bookshelf.asayake.org/alice']) {
            expect((await rep(u, 'hk_cccccc')).status, u).toBe(404);
        }
        expect(reports()).toHaveLength(0);
    });

    it('T20 改名前の名前は今の持ち主に付く。hub/public/<siteId>/ の形でも通る', async () => {
        await publish({ profile: { displayName: 'ボブ' } }, 'hk_bbbbbb');
        await publish({ profile: { displayName: 'キャロル' } }, 'hk_cccccc');
        expect((await rep('https://bookshelf.asayake.org/bobby/', 'hk_aaaaaa')).status).toBe(200);
        expect((await rep('https://hub.example/public/sc/', 'hk_aaaaaa')).status).toBe(200);
        expect(reports().map(r => r.target_id).sort()).toEqual(['ubob', 'ucarol']);
        // 自分の旧名でも自分の頁＝400
        expect((await rep('https://bookshelf.asayake.org/bobby/', 'hk_bbbbbb')).status).toBe(400);
    });

    it('T21 記事の URL の通報は今のまま (target_type=site)', async () => {
        DB._db.exec(`INSERT INTO sites (id, uid, url, title, created_at, updated_at, public_id) VALUES ('sA','ualice','https://bookshelf.asayake.org/alice/${A}/','記事',1,1,'${A}')`);
        expect((await rep(`https://bookshelf.asayake.org/alice/${A}/`)).status).toBe(200);
        expect(reports()[0]).toMatchObject({ target_type: 'site', target_id: 'sA' });
        expect(prof('ualice').report_count).toBe(0);
    });

    it('未ログインは 401', async () => {
        expect((await rep('https://bookshelf.asayake.org/alice/', null)).status).toBe(401);
        expect(reports()).toHaveLength(0);
    });
});

describe('運営の口 (利用者の頁)', () => {
    beforeEach(async () => {
        await publish({ profile: { displayName: 'アリス' } });
        await call('/community/report', 'POST', { articleUrl: 'https://bookshelf.asayake.org/alice/', category: 'abuse', reason: '不快' }, 'hk_bbbbbb');
    });

    it('/admin/reports に profiles が出る (鍵は siteId・uid と通報者は出さない)', async () => {
        const res = await call('/admin/reports', 'GET', null, 'hk_dddddd');
        expect(res.status).toBe(200);
        const j = await res.json();
        expect(j.profiles).toHaveLength(1);
        expect(j.profiles[0]).toMatchObject({ siteId: 'sa', url: 'https://bookshelf.asayake.org/alice/', displayName: 'アリス', profileStatus: 'active', count: 1, latestReason: '不快' });
        expect(JSON.stringify(j)).not.toMatch(/ualice|ubob/);
        expect(j.hiddenProfiles).toEqual([]);
    });

    it('T22 隠す → status=hidden・通報が対応済み・一覧の hiddenProfiles に出る。戻す → active・件数0・却下扱い', async () => {
        expect(await (await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_dddddd')).json()).toEqual({ ok: true, status: 'hidden', avatarRemoved: true, partHidden: true });
        expect(prof('ualice').status).toBe('hidden');
        expect(reports()[0].status).toBe('actioned');
        const j = await (await call('/admin/reports', 'GET', null, 'hk_dddddd')).json();
        expect(j.profiles).toEqual([]);
        expect(j.hiddenProfiles).toEqual([{ siteId: 'sa', url: 'https://bookshelf.asayake.org/alice/', displayName: 'アリス', reportCount: 1 }]);
        // 本人が公開しても hidden は戻らない
        expect((await (await publish({ profile: { displayName: 'アリス' } })).json()).profile).toBe('hidden');
        expect(await (await call('/admin/profiles/sa/restore', 'POST', {}, 'hk_dddddd')).json()).toEqual({ ok: true, status: 'active' });
        expect(prof('ualice')).toMatchObject({ status: 'active', report_count: 0 });
        expect(reports()[0].status).toBe('dismissed');
    });

    it('通報 1 件の却下で profiles の件数が減る', async () => {
        const id = reports()[0].id;
        expect((await call(`/admin/reports/${id}/dismiss`, 'POST', {}, 'hk_dddddd')).status).toBe(200);
        expect(prof('ualice').report_count).toBe(0);
    });

    it('T23 運営でない人は 403、未ログインは 401、無い siteId・`..` は 404', async () => {
        expect((await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_bbbbbb')).status).toBe(403);
        expect((await call('/admin/profiles/sa/hide', 'POST', {}, null)).status).toBe(401);
        expect((await call('/admin/reports', 'GET', null, 'hk_aaaaaa')).status).toBe(403);
        expect((await call('/admin/profiles/zz/hide', 'POST', {}, 'hk_dddddd')).status).toBe(404);
        expect((await call('/admin/profiles/%2E%2E/hide', 'POST', {}, 'hk_dddddd')).status).toBe(404);
        expect(prof('ualice').status).toBe('active');
    });
});

// ===== アイコンの画像 (イシュー#814・02_設計 B-1/B-2/C-3/G-3・⑤ T4/T6/T9〜T17/T22) =====
// PNG を組み立てる: 署名 + IHDR(長さ13・幅・高さ) + 埋め草の IDAT + IEND。CRC は検査しないので 0 で埋める。
function chunk(type, data) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
    if (type === 'IEND') Buffer.from([0xae, 0x42, 0x60, 0x82]).copy(b, 8 + data.length);
    return b;
}
function png({ w = 256, h = 256, pad = 100, ihdr = true, iend = true, tail = null } = {}) {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const hd = Buffer.alloc(13); hd.writeUInt32BE(w, 0); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 6;
    const parts = [sig];
    if (ihdr) parts.push(chunk('IHDR', hd));
    parts.push(chunk('IDAT', Buffer.alloc(pad, 7)));
    if (iend) parts.push(chunk('IEND', Buffer.alloc(0)));
    if (tail) parts.push(Buffer.from(tail));
    return Buffer.concat(parts);
}
const pngFile = (path, buf = png()) => ({ path, encoding: 'base64', content: Buffer.from(buf).toString('base64') });
const V1 = '3fa9c1d2', V2 = '0b1c2d3e';
const avatarKeys = (site = 'sa') => [...env.BUCKET.store.keys()].filter(k => k.startsWith(`sites/${site}/avatar-`)).sort();
const used = (uid = 'ualice') => Number(env.KV.store.get(`usage:${uid}`));
const pubAvatar = (v, { profile = { displayName: 'アリス', avatar: v }, deleteMissing = true, buf, extra = [] } = {}) =>
    call('/publish', 'POST', { files: [top, pngFile(`avatar-${v}.png`, buf), ...extra], deleteMissing, ...(profile ? { profile } : {}) }, 'hk_aaaaaa');

describe('アイコンの PNG の検査 (サイト直下の avatar-<8桁>.png だけ)', () => {
    it('T11 256×256 は通り、R2 に置かれ avatar_v に版が入り、使用量に足される', async () => {
        const buf = png();
        const res = await pubAvatar(V1, { buf });
        expect(res.status).toBe(200);
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V1}.png`]);
        expect(prof('ualice').avatar_v).toBe(V1);
        expect(used()).toBe(buf.length + '<html>top</html>'.length);
    });

    it('T12 512×512・256×128・0×0 は 400 で、何も書かれない', async () => {
        for (const [w, h] of [[512, 512], [256, 128], [0, 0]]) {
            expect((await pubAvatar(V1, { buf: png({ w, h }) })).status).toBe(400);
        }
        expect([...env.BUCKET.store.keys()]).toEqual([]);
        expect(allProfiles()).toEqual([]);
    });

    it('T13 IHDR が無い・短い物は 400', async () => {
        expect((await pubAvatar(V1, { buf: png({ ihdr: false }) })).status).toBe(400);
        expect((await pubAvatar(V1, { buf: png().subarray(0, 20) })).status).toBe(400);
        // IHDR の長さが 13 でない
        const bad = png(); bad.writeUInt32BE(12, 8);
        expect((await pubAvatar(V1, { buf: bad })).status).toBe(400);
        expect(avatarKeys()).toEqual([]);
    });

    it('T14 300KB を超えると 413 (300KB ちょうどは通る)', async () => {
        const overhead = png({ pad: 0 }).length;
        expect((await pubAvatar(V1, { buf: png({ pad: 300 * 1024 - overhead + 1 }) })).status).toBe(413);
        expect(avatarKeys()).toEqual([]);
        const just = png({ pad: 300 * 1024 - overhead });
        expect(just.length).toBe(300 * 1024);
        expect((await pubAvatar(V1, { buf: just })).status).toBe(200);
    });

    it('T15 名前だけ .png の JPEG・HTML・SVG は 400 (文字列で送っても 400)', async () => {
        for (const body of [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.from('<html><script>x</script></html>'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]) {
            expect((await pubAvatar(V1, { buf: body })).status).toBe(400);
        }
        const res = await call('/publish', 'POST', { files: [top, { path: `avatar-${V1}.png`, content: '<svg/>' }], deleteMissing: true }, 'hk_aaaaaa');
        expect(res.status).toBe(400);
        expect(avatarKeys()).toEqual([]);
    });

    it('T16 IEND の後ろに余りが在る・IEND で終わらない物は 400', async () => {
        expect((await pubAvatar(V1, { buf: png({ tail: [0x3c, 0x73, 0x63, 0x72] }) })).status).toBe(400);
        expect((await pubAvatar(V1, { buf: png({ iend: false }) })).status).toBe(400);
        expect(avatarKeys()).toEqual([]);
    });

    it('T17 記事の og.png は今のまま (512KB まで・寸法は見ない・IEND の後ろも見ない)', async () => {
        const big = png({ w: 1200, h: 630, pad: 400 * 1024, tail: [1, 2, 3] });
        const res = await call('/publish', 'POST', { files: [top, pngFile('AbCdEfGhIj/og.png', big)], deleteMissing: true }, 'hk_aaaaaa');
        expect(res.status).toBe(200);
        expect(env.BUCKET.store.has('sites/sa/AbCdEfGhIj/og.png')).toBe(true);
        const over = png({ pad: 512 * 1024 });
        expect((await call('/publish', 'POST', { files: [top, pngFile('AbCdEfGhIj/og.png', over)], deleteMissing: true }, 'hk_aaaaaa')).status).toBe(413);
    });

    it('サイト直下でない x/avatar-00000000.png はアイコン扱いしない (寸法を見ない・2枚でもよい・avatar_v に入らない)', async () => {
        const files = [top, pngFile('x/avatar-00000000.png', png({ w: 512, h: 512 })), pngFile('y/avatar-00000001.png', png({ w: 1, h: 1 }))];
        const res = await call('/publish', 'POST', { files, deleteMissing: true, profile: { displayName: 'アリス', avatar: '00000000' } }, 'hk_aaaaaa');
        expect(res.status).toBe(200);
        expect(prof('ualice').avatar_v).toBe('');
        expect(avatarKeys()).toEqual([]);
    });
});

describe('アイコンの受け口 (POST /publish)', () => {
    it('1回の公開に入れられるアイコンは1枚 (2枚は 400・何も書かれない)', async () => {
        const res = await call('/publish', 'POST', { files: [top, pngFile(`avatar-${V1}.png`), pngFile(`avatar-${V2}.png`)], deleteMissing: true, profile: { displayName: 'アリス', avatar: V1 } }, 'hk_aaaaaa');
        expect(res.status).toBe(400);
        expect([...env.BUCKET.store.keys()]).toEqual([]);
        expect(allProfiles()).toEqual([]);
    });

    it('替えると R2 には新しい1枚だけ残る (deleteMissing:true の公開で古い版を消し、使用量も1枚分)', async () => {
        await pubAvatar(V1);
        const buf2 = png({ pad: 50 });
        expect((await pubAvatar(V2, { buf: buf2, deleteMissing: true })).status).toBe(200);
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V2}.png`]);
        expect(prof('ualice').avatar_v).toBe(V2);
        expect(used()).toBe(buf2.length + '<html>top</html>'.length);
    });

    it('#816 自分のページだけの反映 (files=index.html と新しい版・deleteMissing:false) では、記事の頁・og.png・古い版が残る', async () => {
        const art = { path: 'p1/index.html', content: '<html>art</html>' };
        await call('/publish', 'POST', { files: [top, art, pngFile('p1/og.png'), pngFile(`avatar-${V1}.png`)], deleteMissing: true, profile: { displayName: 'アリス', avatar: V1 } }, 'hk_aaaaaa');
        const buf2 = png({ pad: 50 });
        const res = await call('/publish', 'POST', { files: [{ path: 'index.html', content: '<html>top2</html>' }, pngFile(`avatar-${V2}.png`, buf2)], deleteMissing: false, profile: { displayName: 'アリス2', avatar: V2 } }, 'hk_aaaaaa');
        expect(res.status).toBe(200);
        // 記事の頁は古い版 ../avatar-<V1>.png を指したまま＝消すと絵が切れる。古い版は残す
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V2}.png`, `sites/sa/avatar-${V1}.png`].sort());
        expect(env.BUCKET.store.has('sites/sa/p1/index.html')).toBe(true);
        expect(env.BUCKET.store.has('sites/sa/p1/og.png')).toBe(true);
        expect(env.BUCKET.store.get('sites/sa/index.html')).toBe('<html>top2</html>');
        expect(prof('ualice').avatar_v).toBe(V2);
        expect(prof('ualice').display_name).toBe('アリス2');
        // 次の記事の公開 (deleteMissing:true・新しい版を送る) で古い版が消える
        await call('/publish', 'POST', { files: [top, art, pngFile(`avatar-${V2}.png`, buf2)], deleteMissing: true, profile: { displayName: 'アリス2', avatar: V2 } }, 'hk_aaaaaa');
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V2}.png`]);
    });

    it('#816 アイコンを替えない頁だけの反映 (files=index.html だけ・deleteMissing:false) は、今の版と記事の頁を残す', async () => {
        const art = { path: 'p1/index.html', content: '<html>art</html>' };
        await call('/publish', 'POST', { files: [top, art, pngFile(`avatar-${V1}.png`)], deleteMissing: true, profile: { displayName: 'アリス', avatar: V1 } }, 'hk_aaaaaa');
        expect((await call('/publish', 'POST', { files: [top], deleteMissing: false, profile: { displayName: 'アリス', avatar: V1 } }, 'hk_aaaaaa')).status).toBe(200);
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V1}.png`]);
        expect(env.BUCKET.store.has('sites/sa/p1/index.html')).toBe(true);
        expect(prof('ualice').avatar_v).toBe(V1);
    });

    it('T9 avatar の版が形に合わない (`../x`・大文字・9桁) 時は採らない', async () => {
        await pubAvatar(V1);
        for (const avatar of ['../x', V1.toUpperCase(), V1 + '0', 1234, null]) {
            await call('/publish', 'POST', { files: [top], deleteMissing: false, profile: { displayName: 'アリス', avatar } }, 'hk_aaaaaa');
            expect(prof('ualice').avatar_v).toBe('');
        }
        // 大文字の file 名はアイコンではない (ふつうの og 系 PNG と同じ扱い＝avatar_v に入らない)
        const res = await call('/publish', 'POST', { files: [top, pngFile('avatar-3FA9C1D2.png')], deleteMissing: true, profile: { displayName: 'アリス', avatar: '3FA9C1D2' } }, 'hk_aaaaaa');
        expect(res.status).toBe(200);
        expect(prof('ualice').avatar_v).toBe('');
    });

    it('T10 file が無い版は採らない (公開は成功)', async () => {
        const res = await publish({ profile: { displayName: 'アリス', avatar: V1 } });
        expect(res.status).toBe(200);
        expect(prof('ualice').avatar_v).toBe('');
        // 前の公開で置いた版を、今回の profile で別の版として指しても採らない
        await pubAvatar(V1);
        await call('/publish', 'POST', { files: [top], deleteMissing: false, profile: { displayName: 'アリス', avatar: V2 } }, 'hk_aaaaaa');
        expect(prof('ualice').avatar_v).toBe('');
    });

    it('前の公開で置いた版は、file を送り直さなくても deleteMissing:false なら採れる', async () => {
        await pubAvatar(V1);
        await call('/publish', 'POST', { files: [top], deleteMissing: false, profile: { displayName: 'アリス2', avatar: V1 } }, 'hk_aaaaaa');
        expect(prof('ualice')).toMatchObject({ display_name: 'アリス2', avatar_v: V1 });
    });

    it('T4 profile の無い公開は行を変えない。削除同期でアイコンが消えたら avatar_v だけ空になる', async () => {
        await pubAvatar(V1);
        const before = prof('ualice');
        await call('/publish', 'POST', { files: [top], deleteMissing: false }, 'hk_aaaaaa');
        expect(prof('ualice')).toEqual(before);
        await call('/publish', 'POST', { files: [top], deleteMissing: true }, 'hk_aaaaaa');
        expect(avatarKeys()).toEqual([]);
        // updated_at は進む (配る時に D1 から組む道の ETag が替わる・#959 step4)
        expect(prof('ualice')).toEqual({ ...before, avatar_v: '', updated_at: expect.any(Number) });
        expect(prof('ualice').updated_at).toBeGreaterThanOrEqual(before.updated_at);
    });

    it('検査に落ちた profile の公開 (名前・自己紹介・リンク) でも、削除同期でアイコンが消えたら avatar_v だけ空になる (イシュー#959)', async () => {
        const bad = [
            [{ displayName: 'い'.repeat(31), avatar: V1 }, 'display-name-too-long'],
            [{ displayName: 'アリス', avatar: V1, bio: 'x', links: [{ kind: 'web', url: 'javascript:alert(1)' }] }, 'bad-link'],
            [{ displayName: 'アリス', avatar: V1, bio: 'あ'.repeat(161), links: [] }, 'bio-too-long'],
            [['x'], 'bad-profile'],
        ];
        for (const [profile, reason] of bad) {
            await pubAvatar(V1);
            const before = prof('ualice');
            expect(before.avatar_v).toBe(V1);
            const j = await (await call('/publish', 'POST', { files: [top], deleteMissing: true, profile }, 'hk_aaaaaa')).json();
            expect(j).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: reason });
            expect(avatarKeys()).toEqual([]);
            expect(prof('ualice')).toEqual({ ...before, avatar_v: '', updated_at: expect.any(Number) });
        }
    });

    it('T6 hidden の間はアイコンを置かず、R2 に在る物も消す (名前は保存・status は hidden のまま・使用量も減る)', async () => {
        await pubAvatar(V1);
        DB._db.exec(`UPDATE profiles SET status='hidden' WHERE uid='ualice'`);
        const res = await pubAvatar(V2, { deleteMissing: false, profile: { displayName: 'アリス2', avatar: V2 } });
        expect(res.status).toBe(200);
        expect((await res.json()).profile).toBe('hidden');
        expect(avatarKeys()).toEqual([]);
        expect(prof('ualice')).toMatchObject({ display_name: 'アリス2', status: 'hidden', avatar_v: '' });
        expect(used()).toBe('<html>top</html>'.length);
    });

    it('profiles.status を読めない時は隠されていない扱いで公開を続ける', async () => {
        const orig = DB.prepare.bind(DB);
        let failed = 0;
        DB.prepare = (sql) => { if (/SELECT status FROM profiles/.test(sql) && !failed++) throw new Error('d1 down'); return orig(sql); };
        const res = await pubAvatar(V1);
        expect(res.status).toBe(200);
        expect(failed).toBeGreaterThan(0);
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V1}.png`]);
        expect(prof('ualice').avatar_v).toBe(V1);
    });
});

describe('運営の「隠す」とアイコン (G-3)', () => {
    const topRow = () => DB.rows(`SELECT display_name, avatar_v, status FROM profiles WHERE uid = 'ualice' AND status <> 'hidden'`)[0];

    it('T22 隠す → 名前とアイコンが /top の問い合わせから外れ・R2 のアイコンが消え・使用量が減る。戻す → 名前は戻りアイコンは戻らない', async () => {
        const buf = png();
        await pubAvatar(V1, { buf });
        expect(topRow()).toMatchObject({ display_name: 'アリス', avatar_v: V1 });
        const usedBefore = used();
        const j = await (await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_dddddd')).json();
        expect(j).toEqual({ ok: true, status: 'hidden', avatarRemoved: true, partHidden: true });
        expect(prof('ualice')).toMatchObject({ status: 'hidden', avatar_v: '' });
        expect(topRow()).toBeUndefined();
        expect(avatarKeys()).toEqual([]);
        expect(env.BUCKET.store.has('sites/sa/index.html')).toBe(true);   // アイコン以外の頁には触らない
        expect(used()).toBe(usedBefore - buf.length);
        expect(await (await call('/admin/profiles/sa/restore', 'POST', {}, 'hk_dddddd')).json()).toEqual({ ok: true, status: 'active' });
        expect(topRow()).toMatchObject({ display_name: 'アリス', avatar_v: '' });
        // 本人の次の公開で戻る
        await pubAvatar(V1);
        expect(topRow()).toMatchObject({ avatar_v: V1 });
    });

    it('R2 の削除が失敗しても 200 で avatarRemoved:false (D1 は先に隠れている)。もう一度押せば消える', async () => {
        await pubAvatar(V1);
        const del = env.BUCKET.delete;
        env.BUCKET.delete = async () => { throw new Error('r2 down'); };
        const res = await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_dddddd');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, status: 'hidden', avatarRemoved: false, partHidden: true });
        expect(prof('ualice')).toMatchObject({ status: 'hidden', avatar_v: '' });
        expect(avatarKeys()).toEqual([`sites/sa/avatar-${V1}.png`]);
        env.BUCKET.delete = del;
        expect(await (await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_dddddd')).json()).toEqual({ ok: true, status: 'hidden', avatarRemoved: true, partHidden: true });
        expect(avatarKeys()).toEqual([]);
    });

    it('隠すのは対象の人のアイコンだけ (他人のアイコンと、サイト直下でない avatar-*.png は残る)', async () => {
        await pubAvatar(V1, { extra: [pngFile('x/avatar-00000000.png', png({ w: 10, h: 10 }))] });
        await call('/publish', 'POST', { files: [top, pngFile(`avatar-${V2}.png`)], deleteMissing: true, profile: { displayName: 'ボブ', avatar: V2 } }, 'hk_bbbbbb');
        await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_dddddd');
        expect(avatarKeys('sa')).toEqual([]);
        expect(env.BUCKET.store.has('sites/sa/x/avatar-00000000.png')).toBe(true);
        expect(avatarKeys('sb')).toEqual([`sites/sb/avatar-${V2}.png`]);
        expect(prof('ubob').avatar_v).toBe(V2);
    });
});
