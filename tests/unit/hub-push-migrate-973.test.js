// @vitest-environment node
// イシュー#973: 移し替えの道具 scripts/hub/push-migrate.mjs を子プロセスで流し、node の http で立てた偽の Cloudflare API
// (R2 objects・D1 query・KV・Time Travel) に向ける＝道具の経路 (REST → env の形 → ハブの判定) を通す。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = resolve(REPO, 'scripts/hub/push-migrate.mjs');

const U = {
    a: { uid: 'uid-alice-0001', sid: 'sid-alice-0001', name: 'alice' },
    b: { uid: 'uid-bob-00002', sid: 'sid-bob-00002', name: 'bob' },
    k: { uid: 'uid-kuro-00003', sid: 'sid-kuro-00003', name: 'kurokotest' },
    d: { uid: 'uid-dave-00004', sid: 'sid-dave-00004', name: 'dave' },
    e: { uid: 'uid-erin-00005', sid: 'sid-erin-00005', name: 'erin' },
};
const ART1 = 'AAAAAAAAAA', ART2 = 'BBBBBBBBBB';

function makeFake() {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(resolve(REPO, 'cf-worker/community-schema.sql'), 'utf8'));
    const kv = new Map(), r2 = new Map(), writes = [];
    const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const server = http.createServer(async (req, res) => {
        const chunks = []; for await (const c of req) chunks.push(c);
        const body = Buffer.concat(chunks);
        const u = new URL(req.url, 'http://x');
        const p = u.pathname.replace(/^\/accounts\/[^/]+/, '');
        let m;
        if ((m = p.match(/^\/storage\/kv\/namespaces\/[^/]+\/keys$/))) {
            const pre = u.searchParams.get('prefix') || '';
            return json(res, 200, { success: true, result: [...kv.keys()].filter((k) => k.startsWith(pre)).sort().map((name) => ({ name })), result_info: {} });
        }
        if ((m = p.match(/^\/storage\/kv\/namespaces\/[^/]+\/values\/(.+)$/))) {
            const k = decodeURIComponent(m[1]);
            if (!kv.has(k)) { res.writeHead(404); return res.end(); }
            res.writeHead(200); return res.end(kv.get(k));
        }
        if (p.match(/^\/r2\/buckets\/[^/]+\/objects$/)) {
            const pre = u.searchParams.get('prefix') || '';
            return json(res, 200, { success: true, result: [...r2.keys()].filter((k) => k.startsWith(pre)).sort().map((key) => ({ key, size: r2.get(key).length })), result_info: { is_truncated: false } });
        }
        if ((m = p.match(/^\/r2\/buckets\/[^/]+\/objects\/(.+)$/))) {
            const k = m[1].split('/').map(decodeURIComponent).join('/');
            if (req.method === 'PUT') { r2.set(k, body); writes.push(`PUT ${k}`); return json(res, 200, { success: true }); }
            if (!r2.has(k)) { res.writeHead(404); return res.end(); }
            res.writeHead(200); return res.end(r2.get(k));
        }
        if (p.match(/^\/d1\/database\/[^/]+\/time_travel\/bookmark$/)) {
            writes.push('BOOKMARK');
            return json(res, 200, { success: true, result: { bookmark: 'bm-0001' } });
        }
        if (p.match(/^\/d1\/database\/[^/]+\/query$/)) {
            const { sql, params = [] } = JSON.parse(body.toString('utf8'));
            if (/^\s*select\b/i.test(sql)) return json(res, 200, { success: true, result: [{ results: db.prepare(sql).all(...params).map((r) => ({ ...r })), meta: {} }] });
            const r = db.prepare(sql).run(...params);
            writes.push(`D1 ${sql.trim().split(/\s+/).slice(0, 3).join(' ')}`);
            return json(res, 200, { success: true, result: [{ results: [], meta: { changes: Number(r.changes) } }] });
        }
        json(res, 404, { success: false });
    });
    return { db, kv, r2, writes, server };
}

function seed(f) {
    const put = (k, v) => f.r2.set(k, Buffer.from(v));
    for (const x of Object.values(U)) {
        f.kv.set(`uid:${x.uid}`, JSON.stringify({ username: x.name, siteId: x.sid }));
        f.kv.set(`uname:${x.name}`, JSON.stringify({ uid: x.uid, siteId: x.sid, ...(x === U.k ? { unlisted: true } : {}) }));
        f.kv.set(`usage:${x.uid}`, '0');
    }
    // alice: 記事2本・プロフィールは名前が空で texts_at=0・ART2 は本人が非公開にした行が在る
    for (const id of [ART1, ART2]) { put(`sites/${U.a.sid}/${id}/index.html`, `<html>${id}</html>`); put(`sites/${U.a.sid}/${id}/og.png`, `png-${id}`); }
    put(`sites/${U.a.sid}/index.html`, '<html>list</html>');
    put(`sites/${U.a.sid}/avatar-0123abcd.png`, 'av');
    put(`sites/${U.a.sid}/profile.json`, JSON.stringify({ displayName: 'Alice', avatar: '0123abcd', bio: 'こんにちは', links: [{ kind: 'x', url: 'https://x.com/alice' }] }));
    f.db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at, texts_at) VALUES (?, '', '0123abcd', 'active', 1, 1, 0)`).run(U.a.uid);
    f.db.prepare(`INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?, ?, 'private', 7)`).run(U.a.uid, ART2);
    // bob: 移し済み (texts_at>0)
    put(`sites/${U.b.sid}/profile.json`, JSON.stringify({ displayName: 'Bob2', bio: '新しい', links: [] }));
    f.db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at, bio, links, texts_at) VALUES (?, 'Bob', '', 'active', 1, 5, '前の', '[]', 5)`).run(U.b.uid);
    // kurokotest: unlisted・profiles の行が無い
    put(`sites/${U.k.sid}/profile.json`, JSON.stringify({ displayName: 'kurokotest', bio: 'test', links: [] }));
    // dave: 自己紹介が長すぎて検査落ち・行は無い
    put(`sites/${U.d.sid}/profile.json`, JSON.stringify({ displayName: 'Dave', bio: 'あ'.repeat(400), links: [] }));
    // erin: 今の端末が置く部品の形 (自己紹介・リンクの欄が無い)
    put(`sites/${U.e.sid}/profile.json`, JSON.stringify({ version: 1, name: 'Erin', avatarV: '', parts: { byline: '<p>x</p>' } }));
    f.db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at, texts_at) VALUES (?, 'Erin', '', 'active', 1, 3, 0)`).run(U.e.uid);
}

function run(f, args) {
    return new Promise((ok) => {
        const { port } = f.server.address();
        const c = spawn(process.execPath, [TOOL, ...args], { env: { PATH: process.env.PATH, CLOUDFLARE_API_TOKEN: 'test-token', CF_API_BASE: `http://127.0.0.1:${port}` } });
        let out = '', err = '';
        c.stdout.on('data', (d) => { out += d; });
        c.stderr.on('data', (d) => { err += d; });
        c.on('close', (code) => ok({ code, out, err }));
    });
}
const lineOf = (out, label) => out.split('\n').find((l) => l.startsWith(label + '\t')) || '';

describe('push-migrate (#973)', () => {
    let f;
    beforeEach(async () => { f = makeFake(); seed(f); await new Promise((ok) => f.server.listen(0, '127.0.0.1', ok)); });
    afterEach(async () => { await new Promise((ok) => f.server.close(ok)); });

    it('空回しは何も書かず、する事を表に出す', async () => {
        const r = await run(f, ['--show-names']);
        expect(r.code, r.err).toBe(0);
        expect(f.writes).toEqual([]);
        expect(r.out).toContain('空回し');
        // alice: 4 ファイルを写す・行を1本足す (ART2 は在る)・プロフィールを書く (名前も)
        expect(lineOf(r.out, 'alice').split('\t').slice(1, 7)).toEqual(['2', '4', '0', '0', '1', '1']);
        expect(lineOf(r.out, 'alice')).toContain('書く (自己紹介・リンク・名前)');
        expect(r.out).toMatch(/する事: 6 件/);
    });

    it('--apply は目印を控えてから、og.png を先・index.html を後に写し、行とプロフィールを書く', async () => {
        const r = await run(f, ['--apply', '--show-names']);
        expect(r.code, r.err).toBe(0);
        expect(r.out).toContain('Time Travel の目印 (書く前): bm-0001');
        expect(f.writes[0]).toBe('BOOKMARK');
        const puts = f.writes.filter((w) => w.startsWith('PUT '));
        expect(puts).toEqual([
            `PUT pushed/${U.a.sid}/${ART1}/og.png`, `PUT pushed/${U.a.sid}/${ART1}/index.html`,
            `PUT pushed/${U.a.sid}/${ART2}/og.png`, `PUT pushed/${U.a.sid}/${ART2}/index.html`,
        ]);
        expect(f.r2.get(`pushed/${U.a.sid}/${ART1}/index.html`).toString()).toBe(`<html>${ART1}</html>`);
        const pub = f.db.prepare(`SELECT public_id, state, updated_at FROM article_pub WHERE uid = ? ORDER BY public_id`).all(U.a.uid);
        expect(pub.map((x) => [x.public_id, x.state])).toEqual([[ART1, 'published'], [ART2, 'private']]);   // 本人の選びは上書きしない
        expect(Number(pub[1].updated_at)).toBe(7);
        const pa = f.db.prepare(`SELECT display_name, bio, links, texts_at, updated_at FROM profiles WHERE uid = ?`).get(U.a.uid);
        expect(pa.display_name).toBe('Alice');
        expect(pa.bio).toBe('こんにちは');
        expect(JSON.parse(pa.links)).toEqual([{ kind: 'x', url: 'https://x.com/alice' }]);
        expect(Number(pa.texts_at)).toBeGreaterThan(0);
        expect(Number(pa.updated_at)).toBe(Number(pa.texts_at));   // ETag に乗る updated_at も進む
        // bob (texts_at>0) は触らない
        const pb = f.db.prepare(`SELECT display_name, bio, texts_at, updated_at FROM profiles WHERE uid = ?`).get(U.b.uid);
        expect([pb.display_name, pb.bio, Number(pb.texts_at), Number(pb.updated_at)]).toEqual(['Bob', '前の', 5, 5]);
        expect(lineOf(r.out, 'bob')).toContain('飛ばす (texts_at>0)');
        // kurokotest (unlisted) は行を作らない
        expect(f.db.prepare(`SELECT COUNT(*) AS n FROM profiles WHERE uid = ?`).get(U.k.uid).n).toBe(0);
        expect(lineOf(r.out, 'kurokotest')).toContain('飛ばす (unlisted)');
        // dave は検査落ち＝書かない
        expect(f.db.prepare(`SELECT COUNT(*) AS n FROM profiles WHERE uid = ?`).get(U.d.uid).n).toBe(0);
        expect(lineOf(r.out, 'dave')).toContain('書かない (検査落ち: bio-too-long)');
        expect(lineOf(r.out, 'dave')).toContain('name');   // 名前の門: 名前が無い
        expect(lineOf(r.out, 'alice').split('\t')[9]).toBe('通る');
        // erin (部品の形) は書かない
        const pe = f.db.prepare(`SELECT texts_at, updated_at FROM profiles WHERE uid = ?`).get(U.e.uid);
        expect([Number(pe.texts_at), Number(pe.updated_at)]).toEqual([0, 3]);
        expect(lineOf(r.out, 'erin')).toContain('書かない (部品の形の profile.json');
    });

    it('2回目は何も書かない (何度流しても同じ)', async () => {
        await run(f, ['--apply']);
        const before = f.writes.length;
        const r = await run(f, ['--apply']);
        expect(r.code, r.err).toBe(0);
        expect(f.writes.slice(before)).toEqual(['BOOKMARK']);
        expect(r.out).toMatch(/書いた: 0 件/);
        const dry = await run(f, []);
        expect(dry.out).toMatch(/する事: 0 件/);
    });

    it('--only は1人に絞る', async () => {
        const r = await run(f, ['--apply', '--only', 'alice']);
        expect(r.code, r.err).toBe(0);
        expect(f.writes.filter((w) => w !== 'BOOKMARK').every((w) => !w.startsWith('PUT ') || w.includes(U.a.sid))).toBe(true);
        expect(r.out.trim().split('\n').filter((l) => /^user\d/.test(l))).toHaveLength(1);
        const nobody = await run(f, ['--only', 'nobody']);
        expect(nobody.code).toBe(1);
    });

    it('出力に uid・siteId を出さない (札は userN)', async () => {
        const r = await run(f, ['--apply']);
        for (const x of Object.values(U)) { expect(r.out).not.toContain(x.uid); expect(r.out).not.toContain(x.sid); expect(r.out).not.toContain(x.name + '\t'); }
        expect(r.out).toMatch(/^user1\t/m);
        expect(r.out + r.err).not.toContain('test-token');
    });
});
