// @vitest-environment node
// イシュー#958 step1: 記事ごとの公開の状態 (article_pub)・「push 時に自動で公開」の設定 (publish_settings) の表と、
// 「公開中」の条件の1か所 (cf-worker/article-pub.js)。
// 一覧 (/community/sites・/top)・タグ・ブックマーク・スキ・通報の対象が、非公開・公開待ちの記事を出さない事を、
// hub と配信 (bookshelf-cdn) の Worker の fetch を通して見る (経路を通す)。D1 は community-schema.sql から作る実 SQLite。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import hub from '../../cf-worker/asayake-hub.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';
import { readFileSync } from 'node:fs';
import {
    PUB_STATES, liveArticleCond, pubStateSql, isLive, isPublishedState, readArticleState, isPushSplit,
} from '../../cf-worker/article-pub.js';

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
function makeR2(keys = []) {
    const store = new Map(keys.map(k => [k, 'x']));
    return {
        store,
        async get(k) { const v = store.get(k); return v == null ? null : { body: v, size: 1 }; },
        async head(k) { return store.has(k) ? { size: 1 } : null; },
        async put(k, body) { store.set(k, body); return { httpEtag: '"e"' }; },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key, size: 1 })), truncated: false }; }
    };
}

const U = (user, pid) => `https://bookshelf.asayake.org/${user}/${pid}/`;
const NOW_ROW = 'AAAAAAAAA1';   // article_pub に行の無い今の記事 (公開中とみなす)
const PRIV = 'AAAAAAAAA2';      // 非公開
const PEND = 'AAAAAAAAA3';      // 公開待ち
const EXPL = 'AAAAAAAAA4';      // 行が在って published
const HID = 'AAAAAAAAA5';       // 運営の非表示 (status=hidden)
const KT1 = 'KKKKKKKKK1';       // unlisted の人 (sites に行が無い) の記事・行なし
const KT2 = 'KKKKKKKKK2';       // unlisted の人の記事・非公開

let env, DB;
const setState = (uid, pid, state) => DB._db.prepare('INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?,?,?,?)').run(uid, pid, state, 1);

beforeEach(() => {
    DB = makeSqliteD1();
    env = {
        DB, HUB_DOMAIN: 'hub.example', QUOTA_BYTES: '104857600',
        BUCKET: makeR2([NOW_ROW, PRIV, PEND, EXPL].map(p => `sites/sa/${p}/index.html`).concat([KT1, KT2].map(p => `sites/skt/${p}/index.html`))),
        KV: makeKV({
            'key:hk_aaaaaa': { uid: 'ualice', siteId: 'sa' }, 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'usage:ualice': '0',
            'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'site:sa': 'ualice',
            'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { siteId: 'sb', username: 'bob' }, 'usage:ubob': '0',
            'uname:bob': { uid: 'ubob', siteId: 'sb' }, 'site:sb': 'ubob',
            'uname:ktest': { uid: 'ukt', siteId: 'skt' }, 'uid:ukt': { siteId: 'skt', username: 'ktest', unlisted: true }, 'site:skt': 'ukt',
        }),
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ins = DB._db.prepare('INSERT INTO sites (id, uid, url, title, tags, created_at, updated_at, public_id, status, hidden) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const tagIns = DB._db.prepare('INSERT INTO site_tags (site_id, tag) VALUES (?,?)');
    const add = (id, pid, title, at, tags, status = 'active', hidden = 0) => {
        ins.run(id, 'ualice', U('alice', pid), title, tags.join(','), at, at, pid, status, hidden);
        for (const t of tags) tagIns.run(id, t);
    };
    add('i1', NOW_ROW, '今の記事', 5, ['本の話']);
    add('i2', PRIV, '非公開の記事', 4, ['本の話', 'ひみつ']);
    add('i3', PEND, '公開待ちの記事', 3, ['ひみつ']);
    add('i4', EXPL, '公開した記事', 2, ['本の話']);
    add('i5', HID, '隠した記事', 1, ['ひみつ'], 'hidden', 1);
    setState('ualice', PRIV, 'private');
    setState('ualice', PEND, 'pending');
    setState('ualice', EXPL, 'published');
    setState('ukt', KT2, 'private');
    DB._db.prepare('INSERT INTO profiles (uid, display_name, created_at, updated_at) VALUES (?,?,?,?)').run('ualice', 'アリス', 1, 1);
});
afterEach(() => { vi.restoreAllMocks(); });

const call = async (path, method, key, body) => {
    const pending = [];
    const headers = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await hub.fetch(new Request('https://hub.example' + path, {
        method, headers, body: body ? JSON.stringify(body) : undefined
    }), env, { waitUntil(p) { pending.push(p); } });
    await Promise.all(pending);
    return res;
};
const siteUrls = async (qs = '') => {
    const res = await call('/community/sites' + qs, 'GET');
    expect(res.status).toBe(200);
    return (await res.json()).sites.map(s => s.url);
};
const top = async (qs = '') => {
    const res = await cdn.fetch(new Request('https://bookshelf.asayake.org/top' + qs), env, { waitUntil() {} });
    expect(res.status).toBe(200);
    return res.text();
};
const cardTitles = (html) => [...html.matchAll(/<h2><a href="[^"]*">([^<]*)<\/a><\/h2>/g)].map(m => m[1]);

describe('0008_article_pub.sql と community-schema.sql', () => {
    const mig = readFileSync(new URL('../../cf-worker/migrations/0008_article_pub.sql', import.meta.url), 'utf8');
    it('表の文が同じ (単体の D1 は schema から作るため、本番に当てる文とずれない)・どれも IF NOT EXISTS', () => {
        const schema = readFileSync(new URL('../../cf-worker/community-schema.sql', import.meta.url), 'utf8');
        const stmts = mig.split('\n').filter(l => !l.startsWith('--')).join('\n').split(';').map(x => x.trim()).filter(Boolean);
        expect(stmts).toHaveLength(2);
        for (const st of stmts) expect(schema).toContain(st);
        for (const st of stmts) expect(st).toMatch(/^CREATE TABLE IF NOT EXISTS (article_pub|publish_settings) \(/);
    });
    it('頭に戻し方 (DROP TABLE を2つ) が書いてある', () => {
        expect(mig).toMatch(/戻し方:.*DROP TABLE article_pub;.*DROP TABLE publish_settings;/);
    });
    it('state の CHECK の値は article-pub.js の PUB_STATES と同じ', () => {
        const m = mig.match(/CHECK \(state IN \(([^)]*)\)\)/);
        expect(m[1].split(',').map(s => s.trim().replace(/'/g, ''))).toEqual([...PUB_STATES]);
    });
    it('D1 が state の外の値を拒む・publish_settings は auto_publish を省くと 1 (自動で公開 ON)', () => {
        expect(() => setState('ualice', 'ZZZZZZZZZ1', 'draft')).toThrow(/CHECK/);
        DB._db.prepare('INSERT INTO publish_settings (uid, updated_at) VALUES (?, ?)').run('ubob', 1);
        expect(DB._db.prepare('SELECT auto_publish FROM publish_settings WHERE uid = ?').get('ubob').auto_publish).toBe(1);
    });
});

describe('article-pub.js: 「公開中」の条件と切り替え', () => {
    it('liveArticleCond は status・hidden・状態 (行が無ければ published) を1つの断片にする。別名は識別子だけ', () => {
        expect(liveArticleCond('s')).toBe(`s.status = 'active' AND s.hidden = 0 AND ${pubStateSql('s')} = 'published'`);
        expect(pubStateSql('sites')).toContain('ap.uid = sites.uid AND ap.public_id = sites.public_id');
        for (const bad of ['', 's; DROP TABLE sites', 's.x', '1s']) expect(() => liveArticleCond(bad)).toThrow(/bad alias/);
    });
    it('isLive / isPublishedState: 行が無い (state 無し) のは公開中・private と pending は公開中でない', () => {
        expect(isLive({ status: 'active', hidden: 0 })).toBe(true);
        expect(isLive({ status: 'active', hidden: 0, state: 'published' })).toBe(true);
        expect(isLive({ status: 'active', hidden: 0, state: 'private' })).toBe(false);
        expect(isLive({ status: 'active', hidden: 0, state: 'pending' })).toBe(false);
        expect(isLive({ status: 'hidden', hidden: 1 })).toBe(false);
        expect(isLive({ status: 'active', hidden: 1 })).toBe(false);
        expect(isLive({ status: 'quarantined', hidden: 0 })).toBe(false);
        expect(isLive(null)).toBe(false);
        expect(isPublishedState(undefined)).toBe(true);
        expect(isPublishedState('private')).toBe(false);
    });
    it('readArticleState: 行が無ければ published・在ればその値', async () => {
        expect(await readArticleState(env, 'ualice', NOW_ROW)).toBe('published');
        expect(await readArticleState(env, 'ualice', PRIV)).toBe('private');
        expect(await readArticleState(env, 'ukt', KT2)).toBe('private');
    });
    it('isPushSplit: 既定 (どちらも空) は誰も通さない。all は全員・PUSH_SPLIT_UIDS は名指しの uid だけ', () => {
        expect(isPushSplit({}, 'ua')).toBe(false);
        expect(isPushSplit(null, 'ua')).toBe(false);
        expect(isPushSplit({ PUSH_SPLIT: '' , PUSH_SPLIT_UIDS: '' }, 'ua')).toBe(false);
        expect(isPushSplit({ PUSH_SPLIT: 'all' }, 'ua')).toBe(true);
        expect(isPushSplit({ PUSH_SPLIT: 'ALL' }, 'ua')).toBe(false);
        const e = { PUSH_SPLIT_UIDS: ' ua , ub,' };
        expect(isPushSplit(e, 'ua')).toBe(true);
        expect(isPushSplit(e, 'ub')).toBe(true);
        expect(isPushSplit(e, 'uc')).toBe(false);
        expect(isPushSplit(e, '')).toBe(false);
        expect(isPushSplit(e, undefined)).toBe(false);
    });
});

describe('一覧 (hub の GET /community/sites)', () => {
    it('行の無い今の記事と published の記事は出る・非公開・公開待ち・運営の非表示は出ない', async () => {
        expect(await siteUrls()).toEqual([U('alice', NOW_ROW), U('alice', EXPL)]);
    });
    it('タグで絞っても同じ (非公開・公開待ちだけが付けたタグは空)', async () => {
        expect(await siteUrls('?tag=' + encodeURIComponent('本の話'))).toEqual([U('alice', NOW_ROW), U('alice', EXPL)]);
        expect(await siteUrls('?tag=' + encodeURIComponent('ひみつ'))).toEqual([]);
    });
    it('スター数の順 (sort=stars) も同じ条件', async () => {
        expect((await siteUrls('?sort=stars')).sort()).toEqual([U('alice', NOW_ROW), U('alice', EXPL)].sort());
        expect(await siteUrls('?sort=stars&tag=' + encodeURIComponent('ひみつ'))).toEqual([]);
    });
    it('article_pub が空なら #958 より前と同じ行が出る (行が無い記事は公開中)', async () => {
        DB._db.exec('DELETE FROM article_pub');
        expect(await siteUrls()).toEqual([U('alice', NOW_ROW), U('alice', PRIV), U('alice', PEND), U('alice', EXPL)]);
    });
});

describe('/top (配信 Worker): 札・検索・よく使われているタグ', () => {
    it('札は公開中の記事だけ', async () => {
        expect(cardTitles(await top())).toEqual(['今の記事', '公開した記事']);
    });
    it('?tag= と ?q= でも非公開・公開待ちは当たらない', async () => {
        expect(cardTitles(await top('?tag=' + encodeURIComponent('ひみつ')))).toEqual([]);
        expect(cardTitles(await top('?q=' + encodeURIComponent('ひみ')))).toEqual([]);
        expect(cardTitles(await top('?q=' + encodeURIComponent('本の')))).toEqual(['今の記事', '公開した記事']);
    });
    it('よく使われているタグに、非公開・公開待ちの記事だけのタグは出ない', async () => {
        const html = await top();
        const pop = html.match(/<nav class="popular"[^>]*>([\s\S]*?)<\/nav>/)[1];
        expect(pop).toContain('本の話');
        expect(pop).not.toContain('ひみつ');
    });
});

describe('ブックマーク・スキ (hub)', () => {
    const insBookmark = (uid, pid, at) => DB._db.prepare('INSERT INTO bookmarks (uid, site_id, public_id, owner_uid, url, created_at) VALUES (?,?,?,?,?,?)')
        .run(uid, 'sa', pid, 'ualice', U('alice', pid), at);
    it('/community/me/bookmarks は公開中の記事だけを出す (付けた後に非公開・公開待ちになった記事は出さない・行は消さない)', async () => {
        insBookmark('ubob', NOW_ROW, 3); insBookmark('ubob', PRIV, 2); insBookmark('ubob', PEND, 1);
        const res = await call('/community/me/bookmarks', 'GET', 'hk_bbbbbb');
        expect(res.status).toBe(200);
        expect((await res.json()).bookmarks.map(b => b.url)).toEqual([U('alice', NOW_ROW)]);
        expect(DB._db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n).toBe(3);
    });
    it('非公開・公開待ちの記事には付けられない (404)・公開中は付けられる', async () => {
        const put = (pid, user = 'alice') => call('/community/bookmarks', 'PUT', 'hk_bbbbbb', { articleUrl: U(user, pid), on: true });
        expect((await put(PRIV)).status).toBe(404);
        expect((await put(PEND)).status).toBe(404);
        expect((await put(NOW_ROW)).status).toBe(200);
        expect((await put(EXPL)).status).toBe(200);
    });
    it('unlisted の人 (sites に行が無い) の記事も article_pub の状態で決まる', async () => {
        const put = (pid) => call('/community/bookmarks', 'PUT', 'hk_bbbbbb', { articleUrl: U('ktest', pid), on: true });
        expect((await put(KT1)).status).toBe(200);
        expect((await put(KT2)).status).toBe(404);
    });
    it('スキ: 非公開・公開待ちは付けられず数も読めない (404)・公開中は付けられる', async () => {
        const like = (pid) => call('/community/stars', 'PUT', 'hk_bbbbbb', { articleUrl: U('alice', pid), on: true });
        expect((await like(PEND)).status).toBe(404);
        expect((await like(PRIV)).status).toBe(404);
        expect((await like(NOW_ROW)).status).toBe(200);
        expect((await call('/community/stars?articleUrl=' + encodeURIComponent(U('alice', PRIV)), 'GET')).status).toBe(404);
        expect((await call('/community/stars?articleUrl=' + encodeURIComponent(U('alice', NOW_ROW)), 'GET')).status).toBe(200);
    });
});

describe('記事の通報の対象 (hub の POST /community/report と配信の /report の名前の行)', () => {
    const report = (body) => call('/community/report', 'POST', 'hk_bbbbbb', { category: 'spam', ...body });
    it('非公開・公開待ちの記事は URL でも索引の id でも対象にならない (404)・公開中は通る', async () => {
        expect((await report({ articleUrl: U('alice', PRIV) })).status).toBe(404);
        expect((await report({ articleUrl: U('alice', PEND) })).status).toBe(404);
        expect((await report({ targetType: 'site', targetId: 'i3' })).status).toBe(404);
        expect(DB._db.prepare('SELECT COUNT(*) AS n FROM reports').get().n).toBe(0);
        expect((await report({ articleUrl: U('alice', NOW_ROW) })).status).toBe(200);
        expect((await report({ targetType: 'site', targetId: 'i4' })).status).toBe(200);
        expect(DB._db.prepare(`SELECT target_id FROM reports ORDER BY target_id`).all().map(r => r.target_id)).toEqual(['i1', 'i4']);
    });
    it('/report の頁は、公開中の記事だけ題を出す (非公開は名前の行なし＝今の「引けない」形)', async () => {
        const page = async (pid) => {
            const target = U('alice', pid);
            const res = await cdn.fetch(new Request(`https://bookshelf.asayake.org/report?target=${encodeURIComponent(target)}`),
                { ...env, GOOGLE_CLIENT_ID: 'test-client-id', HUB_API_ORIGIN: 'https://hub.asayake.org' }, { waitUntil() {} });
            expect(res.status).toBe(200);
            return res.text();
        };
        expect(await page(NOW_ROW)).toContain('<span class="target-name">今の記事</span>');
        const priv = await page(PRIV);
        expect(priv).not.toContain('非公開の記事');
        expect(priv).not.toContain('class="target-name"');
    });
});
