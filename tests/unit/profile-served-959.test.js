// 配る時に D1 から書いた人の部品を組む道 (イシュー#959 step4) と、件数・sitemap の「公開中」の判定 (listPublishedArticleIds)。
// 経路を通す: bookshelf-cdn の fetch に記事の URL を投げ、R2 (模擬)・KV (模擬)・D1 (実 SQLite) を通った応答を見る。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { servedArticlePart } from '../../cf-worker/author-part.js';
import { buildProfilePart } from '../../cf-worker/profile-part.js';
import { listPublishedArticleIds } from '../../cf-worker/seo.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

// イシュー#1006: 配る時に og:site_name は読む場の名前 (HUB_BRAND) になる＝作り直したページの site_name を差し替えて比べる
const served = (h) => h.replace(/<meta property="og:site_name" content="[^"]*">/, '<meta property="og:site_name" content="Asayake Reads">');

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator } = globalThis;

const PID = 'AbCdEfGhIj', PID2 = 'KlMnOpQrSt', PID_OG = 'OgOnlyAaaa', PID_PUSHED = 'PushedOnly';
const ORIGIN = 'https://bookshelf.asayake.org';

function makeApp(name) {
    return { storage: { loadAll: async () => ({
        library: { books: [] }, bookshelvesMeta: { bookshelves: [] }, allBookshelf: { books: [] }, bookshelfFiles: {},
        notes: {}, privateSettings: { publicDisplayName: name }, exclusions: { excludedASINs: [] }
    }) } };
}
async function page(name) {
    const gen = new PublishArticleGenerator(makeApp(name));
    const r = await gen.build([{ id: 'a1', slug: 's', publicId: PID, title: '記事', blocks: [], tags: [], theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null }], {
        target: 'hub', siteBaseUrl: `${ORIGIN}/alice`, siteId: 'sa', publicProfile: { bio: '' }
    });
    return r.files.find(f => f.path === `${PID}/index.html`).content;
}
// v2 の形 (名前を焼かない記事・step3 の契約) を今の出力から作る
function toV2(html, name) {
    const nameEsc = PublishArticleGenerator.esc(name);
    let out = html.replace('<!doctype html>\n', '<!doctype html>\n<!--pp:v2-->\n');
    out = out.replace(`<meta property="og:site_name" content="${nameEsc} の本棚">`, '<!--pp:head--><!--/pp:head-->');
    out = out.replace(/<title>([^<]*) — [^<]*<\/title>/, '<title>$1</title>');
    out = out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (m, j) => {
        const d = JSON.parse(j); delete d.author;
        return `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`;
    });
    out = out.replace(/(<p class="pub-rights">© \d{4} )([^　<]*)(　)/, (m, x, n, y) => (n === nameEsc ? `${x}<!--pp:name--><!--/pp:name-->${y}` : m));
    out = out.replace(/<!--pp:byline-->[\s\S]*?<!--\/pp:byline-->/, '<!--pp:byline--><!--/pp:byline-->');
    out = out.replace(/<!--pp:authorBox-->[\s\S]*?<!--\/pp:authorBox-->/, '<!--pp:authorBox--><!--/pp:authorBox-->');
    return out;
}

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async list({ prefix } = {}) { return { keys: [...store.keys()].filter(k => !prefix || k.startsWith(prefix)).map(name => ({ name })) }; }
    };
}
// R2 の模擬: get/head/list (delimiter 無しは鍵、有りは prefix)。版は中身から作る (中身が替われば替わる)
function makeBucket(files) {
    const etagOf = (s) => `"${Buffer.from(String(s)).toString('base64').slice(-12)}"`;
    const listCalls = [];
    return {
        files, listCalls,
        async get(key) {
            const body = files[key];
            if (body == null) return null;
            return { body, httpEtag: etagOf(body), async text() { return body; } };
        },
        async head(key) { return files[key] == null ? null : { key }; },
        async list({ prefix, delimiter, cursor } = {}) {
            listCalls.push({ prefix, delimiter, cursor });
            const keys = Object.keys(files).filter(k => k.startsWith(prefix)).sort();
            if (!delimiter) return { objects: keys.map(key => ({ key })), truncated: false };
            const subs = new Set();
            for (const k of keys) { const i = k.slice(prefix.length).indexOf(delimiter); if (i >= 0) subs.add(k.slice(0, prefix.length + i + 1)); }
            return { objects: [], delimitedPrefixes: [...subs] };
        }
    };
}
const ctx = { waitUntil() {} };
beforeEach(() => {
    // 写し (Cache API) は毎回 MISS＝「写しが切れた次の要求」
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
});

const oldProfileJson = () => JSON.stringify(buildProfilePart({ display_name: '旧名', avatar_v: '', status: 'active', bio: '' }, { count: 9, hubTopUrl: `${ORIGIN}/top` }));

async function setup({ flag = '1', textsAt = 1000, withProfileJson = true, v2 = false } = {}) {
    const html = await page('旧名');
    const files = {
        'sites/sa/index.html': '<html>top</html>',
        [`sites/sa/${PID}/index.html`]: v2 ? toV2(html, '旧名') : html,
        [`sites/sa/${PID}/og.png`]: 'png',
        [`sites/sa/${PID2}/index.html`]: '<html>2</html>',
        [`sites/sa/${PID_OG}/og.png`]: 'png',               // og.png だけ残った記事 (公開・取り消しの途中)
        'pushed/sa/PushedOnly/index.html': '<html>p</html>' // push しただけで公開していない記事 (案A' の pushed/)
    };
    if (withProfileJson) files['sites/sa/profile.json'] = oldProfileJson();
    const DB = makeSqliteD1();
    await DB.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, report_count, created_at, updated_at, bio, links, texts_at)
        VALUES ('ualice', 'アリス', '', 'active', 0, 1, 1000, 'こんにちは', '[]', ?1)`).bind(textsAt).run();
    const BUCKET = makeBucket(files);
    const KV = makeKV({ 'uname:alice': { uid: 'ualice', siteId: 'sa' } });
    const env = { KV, BUCKET, DB, ...(flag == null ? {} : { PROFILE_FROM_D1: flag }) };
    const get = (path = `/alice/${PID}/`) => worker.fetch(new Request(`${ORIGIN}${path}`), env, ctx);
    return { env, DB, BUCKET, get };
}
const nameInByline = (html) => (html.match(/<span class="pp-byline-name">([^<]*)<\/span>/) || [])[1];
const countIn = (html) => Number((html.match(/（記事 (\d+)件）/) || [])[1]);

describe('配る時に D1 から部品を組む (切り替え PROFILE_FROM_D1・#959 step4)', () => {
    it('切り替えが入・texts_at>0: D1 の名前・自己紹介で配り、件数は公開中 (index.html が在る) の数', async () => {
        const { get } = await setup();
        const res = await get();
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(nameInByline(html)).toBe('アリス');
        expect(html).toContain('<span class="pp-author-bio">こんにちは</span>');
        expect(html).toContain('<title>記事 — アリス</title>');
        expect(html).not.toContain('旧名');
        expect(countIn(html)).toBe(2);   // PID・PID2 だけ (og.png だけの記事・pushed/ は数えない)
        expect(html).toContain(`href="${ORIGIN}/top"`);
        expect(res.headers.get('ETag')).toMatch(/\.d1000-2\./);
    });

    it('D1 で名前を替えると、写しが切れた次の要求で新しい名前・ETag が替わる・Cache-Control は max-age=60 のまま', async () => {
        const { DB, get } = await setup();
        const r1 = await get();
        const e1 = r1.headers.get('ETag');
        expect(nameInByline(await r1.text())).toBe('アリス');
        await DB.prepare(`UPDATE profiles SET display_name = 'ボブ', updated_at = 2000 WHERE uid = 'ualice'`).run();
        const r2 = await get();
        const h2 = await r2.text();
        expect(nameInByline(h2)).toBe('ボブ');
        expect(h2).toContain('<title>記事 — ボブ</title>');
        expect(r2.headers.get('ETag')).not.toBe(e1);
        expect(r2.headers.get('Cache-Control')).toMatch(/max-age=60\b/);
        expect(r1.headers.get('Cache-Control')).toBe(r2.headers.get('Cache-Control'));
    });

    it('運営の非表示 (status=hidden) は自己紹介を出さず、ETag も替わる', async () => {
        const { DB, get } = await setup();
        const e1 = (await get()).headers.get('ETag');
        await DB.prepare(`UPDATE profiles SET status = 'hidden', updated_at = 3000 WHERE uid = 'ualice'`).run();
        const r = await get();
        expect(await r.text()).not.toContain('<span class="pp-author-bio">');
        expect(r.headers.get('ETag')).not.toBe(e1);
    });

    it('記事を公開・取り消して件数が替わると ETag も替わる', async () => {
        const { BUCKET, get } = await setup();
        const e1 = (await get()).headers.get('ETag');
        delete BUCKET.files[`sites/sa/${PID2}/index.html`];
        const r = await get();
        expect(countIn(await r.text())).toBe(1);
        expect(r.headers.get('ETag')).not.toBe(e1);
    });

    it('切り替えが切 ("0"・無し) は今の profile.json の道と同じ出力 (D1 を読まない)', async () => {
        const outs = [];
        for (const flag of ['0', null]) {
            const { env, get } = await setup({ flag });
            env.DB = { prepare() { throw new Error('D1 を読んではいけない'); } };
            const r = await get();
            outs.push([await r.text(), r.headers.get('ETag')]);
        }
        expect(nameInByline(outs[0][0])).toBe('旧名');
        expect(outs[0]).toEqual(outs[1]);
    });

    it('texts_at=0 (自己紹介・リンクがまだハブに届いていない人) は profile.json の道', async () => {
        const { get } = await setup({ textsAt: 0 });
        const html = await (await get()).text();
        expect(nameInByline(html)).toBe('旧名');
        expect(countIn(html)).toBe(9);   // 端末が反映の時に入れた数のまま
    });

    it('D1 が例外を投げても profile.json の道で 200 を返す', async () => {
        const { env, get } = await setup();
        env.DB = { prepare() { return { bind() { return { async first() { throw new Error('D1 down'); } }; } }; } };
        const r = await get();
        expect(r.status).toBe(200);
        expect(nameInByline(await r.text())).toBe('旧名');
    });

    it('行の無い人 (unlisted 等) は profile.json の道', async () => {
        const { DB, get } = await setup();
        await DB.prepare(`DELETE FROM profiles WHERE uid = 'ualice'`).run();
        expect(nameInByline(await (await get()).text())).toBe('旧名');
    });

    it('v2 (名前を焼かない記事) は profile.json が無くても D1 から印を埋める・JSON-LD の author に利用者のページ', async () => {
        const { get } = await setup({ v2: true, withProfileJson: false });
        const html = await (await get()).text();
        expect(nameInByline(html)).toBe('アリス');
        expect(html).toContain('<meta property="og:site_name" content="Asayake Reads">');
        const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
        expect(ld.author).toEqual({ '@type': 'Person', name: 'アリス', url: `${ORIGIN}/alice/` });
    });

    it('一覧 (sites/<siteId>/index.html) は部品を通さない', async () => {
        const { get } = await setup();
        expect(await (await get('/alice/')).text()).toBe('<html>top</html>');
    });

    it('servedArticlePart: uid が無い (旧道 serveSite) は profile.json の道', async () => {
        const { env, BUCKET } = await setup();
        const obj = await BUCKET.get(`sites/sa/${PID}/index.html`);
        const r = await servedArticlePart(env, 'sa', obj);
        expect(nameInByline(r.body)).toBe('旧名');
    });
});

describe('公開中の判定 listPublishedArticleIds と sitemap (#959 step4)', () => {
    it('index.html の在る記事だけ・og.png だけの記事と pushed/ と profile.json・アイコンは入らない', async () => {
        const B = makeBucket({
            'sites/sa/index.html': 'x', 'sites/sa/profile.json': '{}', 'sites/sa/avatar-0a1b2c3d.png': 'p',
            [`sites/sa/${PID}/index.html`]: 'x', [`sites/sa/${PID}/og.png`]: 'x',
            [`sites/sa/${PID_OG}/og.png`]: 'x', [`pushed/sa/${PID_PUSHED}/index.html`]: 'x',
            [`sites/sa/${PID2}/deep/index.html`]: 'x'
        });
        expect(await listPublishedArticleIds(B, 'sa')).toEqual([PID]);
        expect(B.listCalls.every(c => !c.delimiter)).toBe(true);
    });

    it('続きのページ (truncated・cursor) も読む', async () => {
        let n = 0;
        const B = { async list({ cursor }) {
            n++;
            if (!cursor) return { objects: [{ key: 'sites/sa/A1/index.html' }], truncated: true, cursor: 'c1' };
            return { objects: [{ key: 'sites/sa/B2/index.html' }], truncated: false };
        } };
        expect(await listPublishedArticleIds(B, 'sa')).toEqual(['A1', 'B2']);
        expect(n).toBe(2);
    });

    it('sitemap: 公開中の記事は出る・og.png だけの記事・pushed/ だけの記事・unlisted は出ない', async () => {
        const files = {
            'sites/sa/index.html': 'x', [`sites/sa/${PID}/index.html`]: 'x', [`sites/sa/${PID_OG}/og.png`]: 'x',
            [`pushed/sa/${PID_PUSHED}/index.html`]: 'x',
            'sites/s9/index.html': 'x', 'sites/s9/ZzZzZzZzZz/index.html': 'x'
        };
        const KV = makeKV({ 'uname:alice': { uid: 'ualice', siteId: 'sa' }, 'uname:tester': { uid: 'u9', siteId: 's9', unlisted: true } });
        const res = await worker.fetch(new Request(`${ORIGIN}/sitemap.xml`), { KV, BUCKET: makeBucket(files) }, ctx);
        const xml = await res.text();
        expect(xml).toContain(`<loc>${ORIGIN}/alice/</loc>`);
        expect(xml).toContain(`<loc>${ORIGIN}/alice/${PID}/</loc>`);
        expect(xml).not.toContain(PID_OG);
        expect(xml).not.toContain(PID_PUSHED);
        expect(xml).not.toContain('tester');
        expect(xml).not.toContain('ZzZzZzZzZz');
    });
});
