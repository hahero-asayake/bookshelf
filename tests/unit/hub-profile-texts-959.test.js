// @vitest-environment node
// プロフィールの正本を D1 へ (イシュー#959 step1): POST /publish の profile の自己紹介・リンクを D1 profiles に持つ。
//  - bio・links が在る時だけ検査して保存し texts_at を進める。無い (古いアプリ) は bio・links・texts_at を触らない。
//  - 検査に落ちたら名前も含めて何も保存せず、公開は成功・profileSkipped に理由 (今の skipped と同じ形)。
//  - 行の持ち主はセッションの uid だけ。一覧に出さない印の人は行を持たない。hidden の行も bio・links は保存する。
//  - 検査 (cf-worker/profile-part.js) はアプリの js/public-profile.js と同じ答えを返す。
//  - migrations 0005＋0009 で作った表と community-schema.sql の表は欄が同じ。
// 経路を通す形: default export の fetch。D1 は実 SQLite (node:sqlite)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import worker from '../../cf-worker/asayake-hub.js';
import { normalizeBio, normalizeLink, normalizeLinks, kindOfUrl, PROFILE_LIMITS } from '../../cf-worker/profile-part.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

await import('../../js/public-profile.js');
const PP = globalThis.PublicProfile;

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

let env, DB, pending, clock;

beforeEach(() => {
    DB = makeSqliteD1();
    env = {
        DB, BUCKET: makeR2(), HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600',
        KV: makeKV({
            'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { email: 'alice@example.com', siteId: 'sa', username: 'alice' }, 'usage:ualice': '0',
            'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'site:sa': 'ualice',
            'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { email: 'bob@example.com', siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
            'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'site:sb': 'ubob',
            // 一覧に出さない印のテスト用アカウント
            'key:hk_eeeeee': { uid: 'utest', siteId: 'st' }, 'uid:utest': { email: 'test@example.com', siteId: 'st', username: 'tester' }, 'usage:utest': '0',
            'uname:tester': { uid: 'utest', siteId: 'st', unlisted: true }, 'site:st': 'utest'
        })
    };
    pending = [];
    clock = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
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
const publish = async (extra = {}, key = 'hk_aaaaaa') => (await call('/publish', 'POST', { files: [top], deleteMissing: true, ...extra }, key)).json();
const prof = (uid) => DB.rows('SELECT * FROM profiles WHERE uid = ?', uid)[0];
const texts = (uid) => { const r = prof(uid); return r && { bio: r.bio, links: JSON.parse(r.links), texts_at: r.texts_at }; };
const X = { kind: 'x', url: 'https://twitter.com/alice_x/' };
const WEB = { kind: 'web', url: 'https://alice.example.com/blog/?utm=1#top' };

describe('POST /publish の profile の自己紹介・リンク → D1 (イシュー#959)', () => {
    it('在れば整えた値を保存し texts_at が進む (url は作り直した物・label/name は持たない)', async () => {
        const j = await publish({ profile: { displayName: 'アリス', bio: '  本を読む人\r\n\r\n2行目  ', links: [X, WEB] } });
        expect(j).toMatchObject({ ok: true, profile: 'saved' });
        expect(j.profileSkipped).toBeUndefined();
        expect(texts('ualice')).toEqual({
            bio: '本を読む人\n\n2行目',
            links: [{ kind: 'x', url: 'https://x.com/alice_x' }, { kind: 'web', url: 'https://alice.example.com/blog' }],
            texts_at: clock
        });
        clock += 5000;
        await publish({ profile: { displayName: 'アリス', bio: '書き直した', links: [] } });
        expect(texts('ualice')).toEqual({ bio: '書き直した', links: [], texts_at: clock });
    });

    it('無い公開 (古いアプリ) は bio・links・texts_at を触らない (名前は今どおり替わる)。初めての行は未移行の印 0', async () => {
        await publish({ profile: { displayName: 'アリス' } });
        expect(texts('ualice')).toEqual({ bio: '', links: [], texts_at: 0 });
        await publish({ profile: { displayName: 'アリス', bio: '自己紹介', links: [X] } });
        const before = texts('ualice');
        clock += 5000;
        const j = await publish({ profile: { displayName: 'アリス2', avatar: '' } });
        expect(j.profile).toBe('saved');
        expect(texts('ualice')).toEqual(before);
        expect(prof('ualice').display_name).toBe('アリス2');
        // profile ごと無い公開も触らない
        await publish({});
        expect(texts('ualice')).toEqual(before);
    });

    it('上限：160字・5行は通り、161字・6行は保存しない (名前も替えない・公開は成功・理由 bio-too-long)', async () => {
        const ok = 'あ'.repeat(PROFILE_LIMITS.bio);
        expect((await publish({ profile: { displayName: 'アリス', bio: ok, links: [] } })).profile).toBe('saved');
        expect((await publish({ profile: { displayName: 'アリス', bio: '1\n2\n3\n4\n5', links: [] } })).profile).toBe('saved');
        const before = prof('ualice');
        for (const bio of ['い'.repeat(PROFILE_LIMITS.bio + 1), '1\n2\n3\n4\n5\n6']) {
            const j = await publish({ profile: { displayName: '替えた名前', bio, links: [] } });
            expect(j).toMatchObject({ ok: true, published: 1, profile: 'skipped', profileSkipped: 'bio-too-long' });
            expect(prof('ualice')).toEqual(before);
        }
    });

    it('リンク：javascript:・http:・種類とホストの食い違い・同じ URL・2本目の web は bad-link、6本目は too-many-links', async () => {
        await publish({ profile: { displayName: 'アリス', bio: '前', links: [X] } });
        const before = prof('ualice');
        const five = ['a_1', 'a_2', 'a_3', 'a_4'].map(id => ({ kind: 'x', url: `https://x.com/${id}` })).concat([WEB]);
        const cases = [
            [[{ kind: 'web', url: 'javascript:alert(1)' }], 'bad-link'],
            [[{ kind: 'x', url: 'javascript://x.com/%0aalert(1)' }], 'bad-link'],
            [[{ kind: 'web', url: 'http://alice.example.com/' }], 'bad-link'],
            [[{ kind: 'x', url: 'https://evil.example/alice' }], 'bad-link'],
            [[{ kind: 'web', url: 'https://user:pw@alice.example.com/' }], 'bad-link'],
            [[X, { kind: 'x', url: 'https://x.com/alice_x' }], 'bad-link'],
            [[WEB, { kind: 'web', url: 'https://b.example.com/' }], 'bad-link'],
            [[...five, { kind: 'github', url: 'https://github.com/alice' }], 'too-many-links'],
            [{ kind: 'x', url: 'https://x.com/a' }, 'bad-links'],
        ];
        for (const [links, reason] of cases) {
            const j = await publish({ profile: { displayName: '替えた名前', bio: '後', links } });
            expect(j, JSON.stringify(links)).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: reason });
            expect(prof('ualice')).toEqual(before);
        }
        expect(JSON.stringify(DB.rows('SELECT * FROM profiles'))).not.toMatch(/javascript|evil|http:|pw@/);
        // 5本ちょうどは通る
        expect((await publish({ profile: { displayName: 'アリス', bio: '後', links: five } })).profile).toBe('saved');
        expect(texts('ualice').links).toHaveLength(5);
    });

    it('型：bio が文字列でない → bad-bio。片方だけ在る (古くも新しくもない形) も保存しない', async () => {
        await publish({ profile: { displayName: 'アリス', bio: '前', links: [X] } });
        const before = prof('ualice');
        const cases = [
            [{ bio: 1, links: [] }, 'bad-bio'],
            [{ bio: null, links: [] }, 'bad-bio'],
            [{ links: [] }, 'bad-bio'],
            [{ bio: '後' }, 'bad-links'],
            [{ bio: '後', links: null }, 'bad-links'],
        ];
        for (const [t, reason] of cases) {
            const j = await publish({ profile: { displayName: 'アリス', ...t } });
            expect(j, JSON.stringify(t)).toMatchObject({ profile: 'skipped', profileSkipped: reason });
            expect(prof('ualice')).toEqual(before);
        }
    });

    it('他人の uid・username・siteId を body に入れても、変わるのはセッションの人の行だけ', async () => {
        await publish({ profile: { displayName: 'ボブ', bio: 'ボブの自己紹介', links: [{ kind: 'github', url: 'https://github.com/bob' }] } }, 'hk_bbbbbb');
        const bob = prof('ubob');
        clock += 5000;
        const j = await publish({
            uid: 'ubob', username: 'bob', siteId: 'sb',
            profile: { displayName: '乗っ取り', bio: '乗っ取り', links: [], uid: 'ubob', username: 'bob', siteId: 'sb' }
        });
        expect(j).toMatchObject({ ok: true, siteId: 'sa', profile: 'saved' });
        expect(prof('ubob')).toEqual(bob);
        expect(texts('ualice')).toEqual({ bio: '乗っ取り', links: [], texts_at: clock });
    });

    it('一覧に出さない印の人は、自己紹介・リンクを送っても行を持たない', async () => {
        const j = await publish({ profile: { displayName: 'テスト', bio: 'テストの自己紹介', links: [X] } }, 'hk_eeeeee');
        expect(j).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: 'unlisted' });
        expect(prof('utest')).toBeUndefined();
    });

    it('D1 が落ちていても公開は成功する。検査落ちの理由はそのまま・通る物は error', async () => {
        env.DB = { prepare() { throw new Error('D1 down'); } };
        const bad = await call('/publish', 'POST', { files: [top], deleteMissing: true, profile: { displayName: 'アリス', bio: 'x', links: [{ kind: 'web', url: 'javascript:alert(1)' }] } }, 'hk_aaaaaa');
        expect(bad.status).toBe(200);
        expect(await bad.json()).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: 'bad-link' });
        const good = await call('/publish', 'POST', { files: [top], deleteMissing: true, profile: { displayName: 'アリス', bio: 'x', links: [] } }, 'hk_aaaaaa');
        expect(good.status).toBe(200);
        expect(await good.json()).toMatchObject({ ok: true, profile: 'skipped', profileSkipped: 'error' });
        const old = await call('/publish', 'POST', { files: [top], deleteMissing: true }, 'hk_aaaaaa');
        expect(old.status).toBe(200);
        expect((await old.json()).profile).toBeUndefined();
    });

    it('hidden の行も自己紹介・リンクは保存する (status は hidden のまま・伏せるのは出す時)', async () => {
        await publish({ profile: { displayName: 'アリス', bio: '前', links: [] } });
        DB._db.exec(`UPDATE profiles SET status='hidden', report_count=3 WHERE uid='ualice'`);
        clock += 5000;
        const j = await publish({ profile: { displayName: 'アリス', bio: '後', links: [X] } });
        expect(j.profile).toBe('hidden');
        expect(prof('ualice')).toMatchObject({ status: 'hidden', report_count: 3, bio: '後', texts_at: clock });
    });
});

describe('検査はアプリ (js/public-profile.js) と同じ答え', () => {
    const urls = [
        'https://x.com/alice', 'https://twitter.com/alice/', 'https://x.com/home', 'https://x.com/a/status/1', 'https://x.com/' + 'a'.repeat(16),
        'https://bsky.app/profile/alice.bsky.social', 'https://www.instagram.com/alice.x', 'https://instagram.com/p',
        'https://www.threads.net/@alice', 'https://threads.com/alice', 'https://note.com/alice_1', 'https://note.com/ab',
        'https://github.com/alice-b', 'https://github.com/-bad', 'https://www.youtube.com/@alice', 'https://m.youtube.com/channel/UC' + 'a'.repeat(22),
        'https://alice.example.com/a/b/?q=1#x', 'https://localhost/', 'https://127.0.0.1/', 'https://xn--r8jz45g.jp/', 'https://例え.jp/',
        'https://alice.example.com:8443/', 'https://u@alice.example.com/', 'http://alice.example.com/', 'javascript:alert(1)',
        'data:text/html,x', 'https://alice.example.com/\u200b', 'https://alice.example.com/ a', ' https://x.com/alice ', 'https://x.com/' + 'a'.repeat(200), ''
    ];
    const kinds = ['x', 'bluesky', 'instagram', 'threads', 'note', 'github', 'youtube', 'web', 'nope', ''];

    it('normalizeLink・kindOfUrl：URL と種類の全部の組で同じ', () => {
        for (const url of urls) {
            expect(kindOfUrl(url), url).toBe(PP.kindOfUrl(url));
            for (const kind of kinds) expect(normalizeLink({ kind, url }), `${kind} ${url}`).toEqual(PP.normalizeLink({ kind, url }));
        }
        for (const bad of [null, 'x', 1, { kind: 'x' }, { kind: 'x', url: 1 }]) expect(normalizeLink(bad)).toEqual(PP.normalizeLink(bad));
    });

    it('normalizeLinks・normalizeBio：同じ', () => {
        const lists = [
            [], null, 'x', [{ kind: 'x', url: 'https://x.com/a' }, { kind: 'x', url: 'https://twitter.com/a' }],
            [{ kind: 'web', url: 'https://a.example.com/' }, { kind: 'web', url: 'https://b.example.com/' }],
            Array.from({ length: 7 }, (_, i) => ({ kind: 'x', url: `https://x.com/a${i}` })),
        ];
        for (const l of lists) expect(normalizeLinks(l), JSON.stringify(l)).toEqual(PP.normalizeLinks(l));
        const bios = [
            undefined, null, 1, '', '  a  ', 'a\r\nb\rc', '\n\n a \n\n', '1\n2\n3\n4\n5', '1\n2\n3\n4\n5\n6', 'あ'.repeat(160), 'あ'.repeat(161),
            '📚'.repeat(160), 'a\u0000b\u200bc\u202ed\ufeffe', 'a\t　 b', '<script>alert(1)</script>'
        ];
        for (const b of bios) expect(normalizeBio(b), JSON.stringify(b)).toBe(PP.normalizeBio(b));
        expect(PROFILE_LIMITS).toMatchObject({ name: PP.LIMITS.name, bio: PP.LIMITS.bio, bioLines: PP.LIMITS.bioLines, links: PP.LIMITS.links, url: PP.LIMITS.url });
    });
});

describe('0009_profile_texts.sql と community-schema.sql', () => {
    const require = createRequire(import.meta.url);
    const { DatabaseSync } = require('node:sqlite');
    const read = (rel) => readFileSync(new URL(`../../cf-worker/${rel}`, import.meta.url), 'utf8');
    const cols = (db) => db.prepare('PRAGMA table_info(profiles)').all().map(c => ({ ...c }));

    it('0005＋0009 を順に当てた表と、schema から作った表は欄 (名前・型・NOT NULL・既定値・順) が同じ', () => {
        const mig = new DatabaseSync(':memory:');
        mig.exec(read('migrations/0005_profiles.sql'));
        mig.exec(read('migrations/0009_profile_texts.sql'));
        const fresh = new DatabaseSync(':memory:');
        fresh.exec(read('community-schema.sql'));
        expect(cols(mig)).toEqual(cols(fresh));
        expect(cols(fresh).map(c => c.name).slice(-3)).toEqual(['bio', 'links', 'texts_at']);
    });

    it('0009 は追加型だけ (既存の行は bio="" links="[]" texts_at=0＝未移行になる)・2回目は duplicate column で止まる', () => {
        const db = new DatabaseSync(':memory:');
        db.exec(read('migrations/0005_profiles.sql'));
        db.exec(`INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES ('u1','前から居る人',1,1)`);
        db.exec(read('migrations/0009_profile_texts.sql'));
        expect({ ...db.prepare('SELECT * FROM profiles').get() }).toMatchObject({ uid: 'u1', display_name: '前から居る人', bio: '', links: '[]', texts_at: 0 });
        expect(() => db.exec(read('migrations/0009_profile_texts.sql'))).toThrow(/duplicate column/);
        const stmts = read('migrations/0009_profile_texts.sql').split('\n').filter(l => !l.startsWith('--')).join('\n').split(';').map(x => x.trim()).filter(Boolean);
        expect(stmts.every(s => /^ALTER TABLE profiles ADD COLUMN /.test(s))).toBe(true);
    });
});

describe('PUT /profile (イシュー#959 step2・管理画面④の土台)', () => {
    const put = (body, key) => call('/profile', 'PUT', body, key);

    it('未ログインは 401・キーが違えば 401・行は作らない', async () => {
        expect((await put({ displayName: 'A' })).status).toBe(401);
        expect((await put({ displayName: 'A' }, 'hk_ffffff')).status).toBe(401);
        expect(DB.rows('SELECT * FROM profiles')).toHaveLength(0);
    });

    it('本人の行だけを作る・直す (body の uid/username/siteId は読まない)・応答は保存後の値で uid を出さない', async () => {
        const r = await put({ uid: 'ubob', username: 'bob', siteId: 'sb', displayName: ' アリス ', bio: '本が好き', links: [X] }, 'hk_aaaaaa');
        expect(r.status).toBe(200);
        const j = await r.json();
        expect(j).toEqual({ ok: true, profile: { displayName: 'アリス', bio: '本が好き', links: [{ kind: 'x', url: PP.normalizeLink(X).url }], avatar: null, hidden: false } });
        expect(JSON.stringify(j)).not.toContain('ualice');
        expect(prof('ualice').display_name).toBe('アリス');
        expect(texts('ualice').texts_at).toBe(clock);
        expect(prof('ubob')).toBeUndefined();
    });

    it('他人の行に届かない: bob の PUT は alice の行を変えない', async () => {
        await publish({ profile: { displayName: 'アリス', bio: 'a', links: [] } });
        await put({ displayName: 'ボブ', bio: 'b', links: [] }, 'hk_bbbbbb');
        expect(prof('ualice').display_name).toBe('アリス');
        expect(texts('ualice').bio).toBe('a');
        expect(prof('ubob').display_name).toBe('ボブ');
    });

    it('部分更新: 送った欄だけ替える・bio だけなら links は今の値で補う・avatar_v と status は触らない', async () => {
        await publish({ profile: { displayName: 'アリス', bio: 'a', links: [X] } });
        DB.exec(`UPDATE profiles SET avatar_v = '3fa9c1d2' WHERE uid = 'ualice'`);
        clock += 1000;
        const j = await (await put({ bio: 'b' }, 'hk_aaaaaa')).json();
        expect(j.profile.displayName).toBe('アリス');
        expect(j.profile.bio).toBe('b');
        expect(j.profile.links).toHaveLength(1);
        expect(j.profile.avatar).toBe('3fa9c1d2');
        clock += 1000;
        const before = texts('ualice').texts_at;
        await put({ displayName: '新しい名前' }, 'hk_aaaaaa');
        expect(prof('ualice').display_name).toBe('新しい名前');
        expect(texts('ualice').texts_at).toBe(before);   // 名前だけでは texts_at は進まない
        expect(texts('ualice').bio).toBe('b');
        expect(prof('ualice').status).toBe('active');
    });

    it('hidden の行は hidden のまま (本人では戻らない)', async () => {
        await publish({ profile: { displayName: 'アリス', bio: 'a', links: [] } });
        DB.exec(`UPDATE profiles SET status = 'hidden' WHERE uid = 'ualice'`);
        const j = await (await put({ bio: 'c' }, 'hk_aaaaaa')).json();
        expect(j.profile.hidden).toBe(true);
        expect(prof('ualice').status).toBe('hidden');
    });

    it.each([
        [{ displayName: 'あ'.repeat(31) }, 'display-name-too-long'],
        [{ displayName: 3 }, 'bad-display-name'],
        [{ bio: 5 }, 'bad-bio'],
        [{ bio: 'あ'.repeat(161) }, 'bio-too-long'],
        [{ links: 'x' }, 'bad-links'],
        [{ links: [X, X] }, 'bad-link'],
        [{ links: [{ kind: 'web', url: 'javascript:alert(1)' }] }, 'bad-link'],
        [{ links: Array.from({ length: 6 }, (_, i) => ({ kind: 'web', url: `https://a${i}.example.com/` })) }, 'too-many-links'],
        [{}, 'empty'],
        [[1], 'bad-body']
    ])('検査の拒否は 400 で何も保存しない: %j → %s', async (body, reason) => {
        await publish({ profile: { displayName: 'アリス', bio: 'a', links: [] } });
        const r = await put(body, 'hk_aaaaaa');
        expect(r.status).toBe(400);
        expect((await r.json()).error).toBe(reason);
        expect(prof('ualice').display_name).toBe('アリス');
        expect(texts('ualice').bio).toBe('a');
    });

    it('名前が通っても自己紹介が落ちれば名前も保存しない', async () => {
        await publish({ profile: { displayName: 'アリス', bio: 'a', links: [] } });
        const r = await put({ displayName: '別名', bio: 'あ'.repeat(161) }, 'hk_aaaaaa');
        expect(r.status).toBe(400);
        expect(prof('ualice').display_name).toBe('アリス');
    });

    it('一覧に出さない印の人は 409 unlisted・行を作らない', async () => {
        const r = await put({ displayName: 'テスト', bio: '', links: [] }, 'hk_eeeeee');
        expect(r.status).toBe(409);
        expect((await r.json()).error).toBe('unlisted');
        expect(prof('utest')).toBeUndefined();
    });

    it('後勝ち: PUT の後の公開はアプリの値で上書きする (⑦まで)', async () => {
        await put({ displayName: 'アリス', bio: 'PUT の値', links: [] }, 'hk_aaaaaa');
        clock += 1000;
        await publish({ profile: { displayName: 'アリス', bio: 'アプリの値', links: [] } });
        expect(texts('ualice').bio).toBe('アプリの値');
    });

    it('CORS: 応答に Allow-Origin と PUT を含む', async () => {
        env.APP_ORIGIN = 'https://app.example';
        const res = await worker.fetch(new Request('https://hub.example/profile', {
            method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'https://app.example', Authorization: 'Bearer hk_aaaaaa' }, body: JSON.stringify({ bio: 'x', links: [] })
        }), env, { waitUntil() {} });
        expect(res.status).toBe(200);
        expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example');
        expect(res.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
    });

    it('D1 が無ければ 503', async () => {
        delete env.DB;
        expect((await put({ bio: 'x', links: [] }, 'hk_aaaaaa')).status).toBe(503);
    });
});
