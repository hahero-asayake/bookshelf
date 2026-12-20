// @vitest-environment node
// 利用者のページをハブが組んで配る (イシュー#963 step3)。経路を通す: bookshelf-cdn の fetch に URL を投げ、
// R2 (模擬)・KV (模擬)・D1 (実 SQLite) を通った応答を見る。切り替え USER_PAGE_FROM_HUB (既定 "0")。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { serveHeaders } from '../../cf-worker/serve-headers.js';
import { USER_PAGE_HIDDEN_BADGE, USER_PAGE_HIDDEN_TEXT, USER_PAGE_REPORT_TEXT } from '../../cf-worker/user-page.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const PID = 'AbCdEfGhIj', PID2 = 'KlMnOpQrSt';
const OLD_INDEX = '<!doctype html><html><body>端末が作った本棚のトップ</body></html>';
const CSP = serveHeaders('text/html; charset=utf-8')['Content-Security-Policy'];

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
    return { async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; } };
}
function makeBucket(files) {
    const etagOf = (s) => `"${Buffer.from(String(s)).toString('base64').slice(-12)}"`;
    return {
        files,
        async get(key) { const body = files[key]; return body == null ? null : { body, httpEtag: etagOf(body), async text() { return body; } }; },
        async head(key) { return files[key] == null ? null : { key }; },
        async list({ prefix } = {}) { return { objects: Object.keys(files).filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false }; }
    };
}

let puts, waits;
const ctx = { waitUntil(p) { waits.push(p); } };
beforeEach(() => {
    puts = []; waits = [];
    globalThis.caches = { default: { async match() { return null; }, async put(k, r) { puts.push({ key: k.url, res: r }); } } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function addRow(DB, id, { title = `記事${id}`, pub = 1000, mod = 1000 } = {}) {
    DB._db.prepare(`INSERT INTO sites (id, uid, url, title, description, cover_url, tags, created_at, updated_at, public_id, published_at, modified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run('row-' + id, 'ualice', `${ORIGIN}/alice/${id}/`, title, '', '', '', 1, 1, id, pub, mod);
}
function setup({ flag = '1', profile = true, textsAt = 5, status = 'active', articles = [PID, PID2], kv = {}, dbThrows = false, report = null, noIndex = false, avatarV = '', noDB = false, login = false } = {}) {
    const files = { 'sites/sa/index.html': OLD_INDEX, 'sites/sa/profile.json': '{"v":1}', 'sites/sa/avatar-0123abcd.png': 'png' };
    if (noIndex) delete files['sites/sa/index.html'];
    for (const id of articles) { files[`sites/sa/${id}/index.html`] = `<html>${id}</html>`; files[`sites/sa/${id}/og.png`] = 'png'; }
    const DB = makeSqliteD1();
    if (profile) {
        DB._db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, bio, links, texts_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?)`)
            .run('ualice', 'アリス', avatarV, status, 'こんにちは', '[{"kind":"x","url":"https://x.com/alice"}]', textsAt, 1000);
    }
    for (const id of articles) addRow(DB, id);
    const db = dbThrows ? { prepare() { throw new Error('D1 down'); } } : DB;
    const KV = makeKV({ 'uname:alice': { uid: 'ualice', siteId: 'sa' }, ...kv, ...(report ? { 'report:sa': report } : {}) });
    const env = { KV, BUCKET: makeBucket(files), ...(noDB ? {} : { DB: db }), ...(flag == null ? {} : { USER_PAGE_FROM_HUB: flag }), ...(login ? { GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.example' } : {}) };
    const get = (path = '/alice/', method = 'GET') => worker.fetch(new Request(`${ORIGIN}${path}`, { method }), env, ctx);
    return { env, DB, files, get };
}
const isHubPage = (html) => html.includes('class="up-band"');

describe('切り替えが "0"・未設定は今の道 (端末の index.html)', () => {
    for (const flag of ['0', null]) {
        it(`USER_PAGE_FROM_HUB=${flag}: 本文・頭が今と同じ`, async () => {
            const res = await setup({ flag }).get();
            expect(res.status).toBe(200);
            expect(await res.text()).toBe(OLD_INDEX);
            expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
            expect(res.headers.get('ETag')).toBe(`"${Buffer.from(OLD_INDEX).toString('base64').slice(-12)}"`);
        });
    }
});

describe('切り替えが入: ハブが組む', () => {
    it('組める人はハブのページ・CSP は serveHeaders と同じ・Cache-Control 60・写しに入れる', async () => {
        const res = await setup().get();
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(isHubPage(html)).toBe(true);
        expect(html).toContain('アリス');
        expect(html).toContain('記事 2本');
        expect(html).toContain(USER_PAGE_REPORT_TEXT);
        expect(html).not.toContain('端末が作った');
        expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
        expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
        expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
        expect(res.headers.get('ETag')).toMatch(/^"u1000-[0-9a-f]{8}"$/);
        expect(res.headers.get('X-Robots-Tag')).toBeNull();
        expect(puts.map((p) => p.key)).toEqual([`${ORIGIN}/alice/`]);
        // script は ld+json だけ (CSP の script-src 無しでも走る物は無い)
        expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual(['<script type="application/ld+json">']);
    });
    it('/<名前>/index.html も同じページ・HEAD は本文なしで同じ頭', async () => {
        const s = setup();
        const a = await s.get('/alice/');
        const b = await s.get('/alice/index.html');
        expect(await b.text()).toBe(await a.text());
        expect(b.headers.get('ETag')).toBe(a.headers.get('ETag'));
        const h = await s.get('/alice/', 'HEAD');
        expect(h.status).toBe(200);
        expect(await h.text()).toBe('');
        expect(h.headers.get('ETag')).toBe(a.headers.get('ETag'));
    });
    it('末尾 / の無い /<名前> は /<名前>/ へ 301 (札のリンクが相対のため)', async () => {
        const res = await setup().get('/alice');
        expect(res.status).toBe(301);
        expect(res.headers.get('Location')).toBe(`${ORIGIN}/alice/`);
    });
    it('名前・記事の増減で ETag が替わる', async () => {
        const s = setup();
        const e1 = (await s.get()).headers.get('ETag');
        s.DB._db.prepare(`UPDATE profiles SET display_name = 'ボブ', updated_at = 2000 WHERE uid = 'ualice'`).run();
        const r2 = await s.get();
        const e2 = r2.headers.get('ETag');
        expect(await r2.text()).toContain('ボブ');
        expect(e2).toMatch(/^"u2000-/);
        expect(e2).not.toBe(e1);
        delete s.files[`sites/sa/${PID2}/index.html`]; // 取り消し (R2 の判定から外れる)
        const r3 = await s.get();
        expect(await r3.text()).toContain('記事 1本');
        const e3 = r3.headers.get('ETag');
        expect(e3).not.toBe(e2);
        s.files[`sites/sa/${PID2}/index.html`] = '<html>again</html>';
        s.DB._db.prepare(`UPDATE sites SET modified_at = 3000 WHERE public_id = ?`).run(PID2);
        const e4 = (await s.get()).headers.get('ETag');
        expect(e4).not.toBe(e3);
        expect(e4).not.toBe(e2);
    });
    it('unlisted の人は X-Robots-Tag noindex (今と同じ)', async () => {
        const res = await setup({ kv: { 'uname:alice': { uid: 'ualice', siteId: 'sa', unlisted: true } } }).get();
        expect(isHubPage(await res.text())).toBe(true);
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    });
    it('記事0本でも 200 でプロフィールと「記事 0本」を出す・noindex (ユーザが居ればアクセスできる・#973)', async () => {
        const res = await setup({ articles: [] }).get();
        expect(res.status).toBe(200);
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        const html = await res.text();
        expect(isHubPage(html)).toBe(true);
        expect(html).toContain('記事 0本');
        expect(html).not.toContain('<ul class="list">');
    });
    it('運営が非表示: 札と文・名前は URL の名前・自己紹介は出さない', async () => {
        const html = await (await setup({ status: 'hidden' }).get()).text();
        expect(html).toContain(USER_PAGE_HIDDEN_BADGE);
        expect(html).toContain(USER_PAGE_HIDDEN_TEXT);
        expect(html).toContain('<h1 class="up-name">alice</h1>');
        expect(html).not.toContain('こんにちは');
        expect(html).toContain('記事 2本');
    });
});

describe('切り替えが入でも今の道に残る・今どおりの判定', () => {
    it('profiles の行が無い・texts_at=0・DB が投げる → 今の index.html', async () => {
        for (const opt of [{ profile: false }, { textsAt: 0 }, { dbThrows: true }]) {
            const res = await setup(opt).get();
            expect(res.status).toBe(200);
            expect(await res.text()).toBe(OLD_INDEX);
        }
        const res = await setup({ profile: false }).get('/alice');
        expect(res.status).toBe(200); // 末尾 / の無い道も今どおり (301 にしない)
    });
    it('退会→404・改名→301 (新しい名前へ)・suspended→451', async () => {
        const gone = await setup({ kv: { 'uname:alice': { tombstone: true } } }).get();
        expect(gone.status).toBe(404);
        const moved = await setup({ kv: { 'uname:alice': { uid: 'ualice', movedTo: 'alice2' } } }).get();
        expect(moved.status).toBe(301);
        expect(moved.headers.get('Location')).toBe(`${ORIGIN}/alice2/`);
        const sus = await setup({ report: { status: 'suspended' } }).get();
        expect(sus.status).toBe(451);
        expect(isHubPage(await sus.text())).toBe(false);
    });
    it('記事のページ・profile.json・アイコンは変わらない', async () => {
        const s = setup();
        expect(await (await s.get(`/alice/${PID}/`)).text()).not.toContain('up-band');
        expect(await (await s.get('/alice/profile.json')).text()).toBe('{"v":1}');
        expect(await (await s.get('/alice/avatar-0123abcd.png')).text()).toBe('png');
    });
});

// 一覧 (sites/<siteId>/index.html) を一度も書いていない人のトップ (イシュー#973・ハヘロ 12/20「ユーザが存在すればアクセスできる」)。
// 切り替え USER_PAGE_FROM_HUB の入・切に依らず、ハブが組む＝門 (texts_at>0) を通さない形。
describe('一覧の無い人のトップ (#973)', () => {
    for (const flag of ['1', '0', null]) {
        it(`USER_PAGE_FROM_HUB=${flag}: profiles の行が無い・記事0本 → 200・URL の名前と頭文字・記事 0本・noindex`, async () => {
            const res = await setup({ flag, noIndex: true, profile: false, articles: [] }).get();
            expect(res.status).toBe(200);
            const html = await res.text();
            expect(isHubPage(html)).toBe(true);
            expect(html).toContain('<h1 class="up-name">alice</h1>');
            expect(html).toContain('記事 0本');
            expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
            expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
            expect(res.headers.get('ETag')).toMatch(/^"u0-[0-9a-f]{8}"$/);
            expect(puts.map((p) => p.key)).toEqual([`${ORIGIN}/alice/`]);
        });
        it(`USER_PAGE_FROM_HUB=${flag}: texts_at=0 の行 → 名前とアイコンは出す・自己紹介とリンクは出さない`, async () => {
            const res = await setup({ flag, noIndex: true, textsAt: 0, avatarV: '0123abcd', articles: [] }).get();
            expect(res.status).toBe(200);
            const html = await res.text();
            expect(html).toContain('<h1 class="up-name">アリス</h1>');
            expect(html).toContain('src="./avatar-0123abcd.png"');
            expect(html).not.toContain('こんにちは');
            expect(html).not.toContain('x.com/alice');
            expect(html).not.toContain('class="up-links"');
        });
        it(`USER_PAGE_FROM_HUB=${flag}: 公開中の記事が1本在れば札が出る・noindex は付かない`, async () => {
            const res = await setup({ flag, noIndex: true, textsAt: 0, articles: [PID] }).get();
            expect(res.status).toBe(200);
            const html = await res.text();
            expect(html).toContain('記事 1本');
            expect(html).toContain(`記事${PID}`);
            expect(res.headers.get('X-Robots-Tag')).toBeNull();
        });
        it(`USER_PAGE_FROM_HUB=${flag}: 末尾 / の無い /<名前> は 301・/<名前>/index.html は同じページ`, async () => {
            const s = setup({ flag, noIndex: true, profile: false, articles: [] });
            const r = await s.get('/alice');
            expect(r.status).toBe(301);
            expect(r.headers.get('Location')).toBe(`${ORIGIN}/alice/`);
            const a = await s.get('/alice/index.html');
            expect(a.status).toBe(200);
            expect(isHubPage(await a.text())).toBe(true);
        });
    }
    it('index.html が在る人は今の HTML のまま (切り替え "0")', async () => {
        const res = await setup({ flag: '0', profile: false, articles: [] }).get();
        expect(await res.text()).toBe(OLD_INDEX);
    });
    it('unlisted の人は記事が在っても noindex', async () => {
        const res = await setup({ flag: '0', noIndex: true, articles: [PID], kv: { 'uname:alice': { uid: 'ualice', siteId: 'sa', unlisted: true } } }).get();
        expect(res.status).toBe(200);
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    });
    it('組めない (DB が無い・DB が投げる) 時は今と同じ 404', async () => {
        for (const opt of [{ noDB: true }, { dbThrows: true }]) {
            const res = await setup({ flag: '0', noIndex: true, ...opt }).get();
            expect(res.status).toBe(404);
        }
    });
    it('墓標 404・改名 301・停止 451・予約語 404・名前の行が無い 404・記事のページの miss 404 は前と同じ', async () => {
        const o = { flag: '0', noIndex: true };
        expect((await setup({ ...o, kv: { 'uname:alice': { tombstone: true } } }).get()).status).toBe(404);
        const moved = await setup({ ...o, kv: { 'uname:alice': { uid: 'ualice', siteId: 'sa', movedTo: 'alice2' } } }).get();
        expect(moved.status).toBe(301);
        expect(moved.headers.get('Location')).toBe(`${ORIGIN}/alice2/`);
        expect((await setup({ ...o, report: { status: 'suspended' } }).get()).status).toBe(451);
        expect((await setup(o).get('/admin/')).status).toBe(404);
        expect((await setup(o).get('/bob/')).status).toBe(404);
        expect((await setup(o).get('/alice/ZzZzZzZzZz/')).status).toBe(404);
        expect((await setup(o).get('/alice/nothing.json')).status).toBe(404);
    });
});

// ハブが組むページは /top と同じ頭の部品 (/top.js 1本) を動かす。書いた人の物を配る応答は script 無しのまま (イシュー#1005・②の線引き)
describe('頭のログインの入口と CSP の線引き (#1005)', () => {
    it('ハブが組む利用者のページ: 頭に /top と同じ入口・/top.js・CSP は /top.js のファイル1本と GIS だけ (self・inline・eval は許さない)', async () => {
        const res = await setup({ login: true }).get();
        const html = await res.text();
        expect(isHubPage(html)).toBe(true);
        expect(html).toContain('<a class="hub-login" id="hub-login" href="/bookmarks"');
        expect(html).toMatch(/<script src="\/top\.js\?v=\d+" defer><\/script>/);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toBe(`default-src 'none'; img-src https: data:; font-src https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline' https://accounts.google.com; script-src ${ORIGIN}/top.js https://accounts.google.com/gsi/client; frame-src https://accounts.google.com; connect-src https://accounts.google.com https://hub.example`);
        const scriptSrc = csp.split(';').map((x) => x.trim()).find((x) => x.startsWith('script-src'));
        expect(scriptSrc).not.toMatch(/'self'|'unsafe-inline'|'unsafe-eval'/);
    });

    it('書いた人の物を配る応答 (端末が書いた index.html・記事・画像・404) の CSP は script 無しのまま', async () => {
        const old = setup({ flag: '0', login: true });
        expect((await old.get()).headers.get('Content-Security-Policy')).toBe(CSP);
        const s = setup({ login: true });
        for (const path of [`/alice/${PID}/`, `/alice/${PID}/og.png`, '/alice/avatar-0123abcd.png', '/alice/nothing-here/', '/nobody-xyz/']) {
            const csp = (await s.get(path)).headers.get('Content-Security-Policy') || '';
            expect(csp, path).not.toContain('script-src');
            if (csp) expect(csp, path).toContain("default-src 'none'");
        }
    });
});
