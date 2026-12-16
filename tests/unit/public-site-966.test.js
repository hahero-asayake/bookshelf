// @vitest-environment node
// 「公開している」の判定 (cf-worker/seo.js hasPublicSite・イシュー#966)。sitemap (bookshelf-cdn の /sitemap.xml) と
// 通報の対象の解決 (asayake-hub の POST /community/report の利用者の頁) を fetch ハンドラ経由で通す。
// push の道 (#958) では一覧 index.html を置かない＝公開中の記事が1本以上なら載る。今の人 (一覧の在る人) は変わらない。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';
import { hasPublicSite } from '../../cf-worker/seo.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '', limit } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).slice(0, limit || 1000).map(name => ({ name })), list_complete: true }; }
    };
}
function makeBucket(files = {}) {
    return {
        async get(key) { const body = files[key]; return body == null ? null : { body, httpEtag: '"e"' }; },
        async head(key) { return files[key] == null ? null : { key }; },
        async list({ prefix = '' } = {}) { return { objects: Object.keys(files).filter(k => k.startsWith(prefix)).map(key => ({ key })), truncated: false }; }
    };
}

const PID = 'AbCdEfGhIj';
// old = 今の道 (一覧 index.html あり)・push = 一覧なし＋公開中の記事1本・none = 何も無い・ogonly = 記事の絵だけ (公開の途中)・pushed = pushed/ だけ (未公開)
const FILES = {
    'sites/s-old/index.html': '<html>top</html>',
    [`sites/s-push/${PID}/index.html`]: '<html>a</html>',
    [`sites/s-push/${PID}/og.png`]: 'png',
    [`sites/s-ogonly/${PID}/og.png`]: 'png',
    [`pushed/s-pushed/${PID}/index.html`]: '<html>a</html>'
};

beforeEach(() => {
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
});

describe('hasPublicSite (seo.js の1か所)', () => {
    it('一覧 index.html が在る (今の人) / 公開中の記事が1本以上 = true。何も無い・記事の絵だけ・pushed/ だけ = false', async () => {
        const B = makeBucket(FILES);
        expect(await hasPublicSite(B, 's-old')).toBe(true);
        expect(await hasPublicSite(B, 's-push')).toBe(true);
        expect(await hasPublicSite(B, 's-none')).toBe(false);
        expect(await hasPublicSite(B, 's-ogonly')).toBe(false);
        expect(await hasPublicSite(B, 's-pushed')).toBe(false);
    });
    it('一覧の在る人は head だけで決まり list を読まない (今の人の手間は増えない)', async () => {
        const B = makeBucket(FILES);
        B.list = vi.fn(B.list);
        expect(await hasPublicSite(B, 's-old')).toBe(true);
        expect(B.list).not.toHaveBeenCalled();
    });
    it('list の無い bucket は head だけ・bucket や siteId が無ければ false', async () => {
        const B = makeBucket(FILES); delete B.list;
        expect(await hasPublicSite(B, 's-push')).toBe(false);
        expect(await hasPublicSite(null, 's-old')).toBe(false);
        expect(await hasPublicSite(B, '')).toBe(false);
    });
});

describe('/sitemap.xml (bookshelf-cdn の fetch 経由)', () => {
    it('一覧の無い人も公開中の記事が1本あれば載る・0本は載らない・今の人は変わらない・除外の印はそのまま', async () => {
        const KV = makeKV({
            'uname:old-user': { uid: 'u1', siteId: 's-old' },
            'uname:push-user': { uid: 'u2', siteId: 's-push' },
            'uname:none-user': { uid: 'u3', siteId: 's-none' },
            'uname:ogonly-user': { uid: 'u4', siteId: 's-ogonly' },
            'uname:pushed-user': { uid: 'u5', siteId: 's-pushed' },
            'uname:hidden-push': { uid: 'u6', siteId: 's-push', unlisted: true },
            'uname:susp-push': { uid: 'u7', siteId: 's-push2' }, 'report:s-push2': { status: 'suspended' },
            'uname:moved-push': { uid: 'u2', siteId: 's-push', movedTo: 'push-user' }
        });
        const files = { ...FILES, [`sites/s-push2/${PID}/index.html`]: 'x' };
        const res = await cdn.fetch(new Request('https://bookshelf.asayake.org/sitemap.xml'), { KV, BUCKET: makeBucket(files) }, { waitUntil() {} });
        expect(res.status).toBe(200);
        const locs = [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
        expect(locs).toContain('https://bookshelf.asayake.org/old-user/');
        expect(locs).toContain('https://bookshelf.asayake.org/push-user/');
        expect(locs).toContain(`https://bookshelf.asayake.org/push-user/${PID}/`);
        for (const u of ['none-user', 'ogonly-user', 'pushed-user', 'hidden-push', 'susp-push', 'moved-push']) {
            expect(locs.some(l => l.includes(`/${u}/`))).toBe(false);
        }
    });
});

describe('通報の対象 (asayake-hub POST /community/report の利用者の頁)', () => {
    let env, pending, realFetch;
    beforeEach(() => {
        env = {
            DB: makeSqliteD1(), HUB_DOMAIN: 'hub.example', ADMIN_EMAILS: 'admin@example.com',
            BUCKET: makeBucket(FILES),
            KV: makeKV({
                'key:hk_bbbbbb': { uid: 'ubob', siteId: 'sb' }, 'uid:ubob': { email: 'bob@example.com', siteId: 'sb' },
                'uname:old-user': { uid: 'u1' }, 'uid:u1': { siteId: 's-old', username: 'old-user' },
                'uname:push-user': { uid: 'u2' }, 'uid:u2': { siteId: 's-push', username: 'push-user' },
                'uname:none-user': { uid: 'u3' }, 'uid:u3': { siteId: 's-none', username: 'none-user' },
                'site:s-push': 'u2', 'site:s-none': 'u3'
            })
        };
        pending = [];
        realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async () => new Response(null, { status: 204 }));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });
    const report = async (articleUrl) => {
        const res = await hub.fetch(new Request('https://hub.example/community/report', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer hk_bbbbbb' },
            body: JSON.stringify({ articleUrl, category: 'other', reason: 'テスト' })
        }), env, { waitUntil(p) { pending.push(p); } });
        await Promise.all(pending);
        return res;
    };
    const rows = () => env.DB._db.prepare(`SELECT target_type, target_id FROM reports ORDER BY created_at`).all();

    it('今の人 (一覧あり) は今どおり受ける', async () => {
        expect((await report('https://bookshelf.asayake.org/old-user/')).status).toBe(200);
        expect(rows()).toEqual([{ target_type: 'profile', target_id: 'u1' }]);
    });
    it('一覧の無い人も公開中の記事が1本あれば受ける (名前の URL・/public/<siteId>/ の両方)', async () => {
        expect((await report('https://bookshelf.asayake.org/push-user/')).status).toBe(200);
        expect(rows()).toEqual([{ target_type: 'profile', target_id: 'u2' }]);
        // 同じ人を /public/<siteId>/ で指しても解ける (同じ対象なので重複＝件数は増えない)
        expect((await report('https://hub.example/public/s-push/')).status).toBe(200);
        expect(rows()).toHaveLength(1);
    });
    it('何も公開していない人は 404 (今と同じ)', async () => {
        expect((await report('https://bookshelf.asayake.org/none-user/')).status).toBe(404);
        expect((await report('https://hub.example/public/s-none/')).status).toBe(404);
        expect(rows()).toEqual([]);
    });
});

// 旧 /public/<siteId>/ (asayake-hub.js handlePublic)。名前の在る人は index.html を読む前に 301＝直しは要らない。
// 名前の無い人は push の道では公開できない (#958 の門 gateReasons が username を要る) が、記事だけ置かれた形でも
// トップは 404・記事は配る (今と同じ) ことを確かめる。
describe('旧 /public/<siteId>/ (一覧 index.html の無い人)', () => {
    const get = (path, kv) => hub.fetch(new Request('https://hub.example' + path), {
        HUB_DOMAIN: 'hub.example', BUCKET: makeBucket(FILES), KV: makeKV(kv)
    }, { waitUntil() {} });
    it('名前の在る人は index.html を読まずに 301', async () => {
        const res = await get('/public/s-push/', { 'site:s-push': 'u2', 'uid:u2': { siteId: 's-push', username: 'push-user' } });
        expect(res.status).toBe(301);
        expect(res.headers.get('Location')).toBe('https://bookshelf.asayake.org/push-user/');
    });
    it('名前の無い人: トップは 404・公開中の記事は配る', async () => {
        const kv = { 'site:s-push': 'u2', 'uid:u2': { siteId: 's-push' } };
        expect((await get('/public/s-push/', kv)).status).toBe(404);
        expect((await get(`/public/s-push/${PID}/`, kv)).status).toBe(200);
    });
});
