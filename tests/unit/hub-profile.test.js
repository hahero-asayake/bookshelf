// @vitest-environment node
// 利用者のプロフィールの写し (D1 profiles) と、利用者の頁の通報・運営の口 (イシュー#808 step4・02_設計 C/G-2/G-3)。
//  - POST /publish の profile: 行の持ち主はセッションの uid だけ。検査に落ちても公開は成功し profileSkipped に理由。
//  - 自己紹介・リンク・アイコンの版は D1 に保存しない (①では avatar_v は常に '')。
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

    it('T9 自己紹介・リンク・アイコンの版は受け取っても D1 に保存しない (許さない URL も含めて列が無い)', async () => {
        await publish({ profile: {
            displayName: 'アリス', avatar: '3fa9c1d2', bio: '<script>alert(1)</script>',
            links: [{ kind: 'x', url: 'javascript:alert(1)' }, { kind: 'web', url: 'http://evil.example/' }]
        } });
        const row = prof('ualice');
        expect(row.avatar_v).toBe('');
        expect(Object.keys(row).sort()).toEqual(['avatar_v', 'created_at', 'display_name', 'report_count', 'status', 'uid', 'updated_at']);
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

    it('T20 無い名前・墓標・公開していない人・形の違う URL は 404', async () => {
        for (const u of ['https://bookshelf.asayake.org/nobody/', 'https://bookshelf.asayake.org/gone/', 'https://bookshelf.asayake.org/bob/',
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
        expect(await (await call('/admin/profiles/sa/hide', 'POST', {}, 'hk_dddddd')).json()).toEqual({ ok: true, status: 'hidden' });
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
