// @vitest-environment node
// 記事ごとの公開と書いた人の部品 (イシュー#896) のハブ側: 本物の fetch ハンドラを R2/KV の模擬で叩く (経路を通す)。
// - POST /publish の deletes (記事ごとの取り消し)・置く順 (アイコン→記事→一覧→profile.json)・N 件目で落ちた時に指す絵が在る
// - アイコンの古い版: 今回の版と1つ前の版 (今の profile.json が指す版) を残す
// - 配信 (bookshelf-cdn・旧道 /public/) で記事のページに部品が入る・ETag は記事の版.部品の版・一覧と og.png は素通し
// - GET /publish/file (自分のサイトの文字のファイルだけ)
import { describe, it, expect, beforeEach } from 'vitest';
import hub from '../../cf-worker/asayake-hub.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import { withReadsBand } from '../../cf-worker/article-band.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

// イシュー#1006: 配る時に og:site_name は読む場の名前 (HUB_BRAND) になる＝作り直したページの site_name を差し替えて比べる
const served = (h) => h.replace(/<meta property="og:site_name" content="[^"]*">/, '<meta property="og:site_name" content="Asayake Reads">');

const KEY = 'hk_abc123', UID = 'u1', SITE = 'site1', B = `sites/${SITE}/`;
const OLD = '0000aaaa', MID = '1111bbbb', NEW = '2222cccc';
const A1 = 'AbCdEfGhI1', A2 = 'AbCdEfGhI2';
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
            return o ? { body: o.body, size: o.size, httpEtag: `"${o.etag}"`, text: async () => (typeof o.body === 'string' ? o.body : new TextDecoder().decode(o.body)) } : null;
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

// 記事のページ (#862 以後の生成器の形の要所だけ)
const article = (id, name, v) => `<!doctype html>
<html lang="ja"><head>
<title>${id} — ${name}</title>
<meta property="og:title" content="${id}">
<meta property="og:site_name" content="${name} の本棚">
</head><body><article><h1>${id}</h1>
<p class="pp-byline"><a href="../"><img class="pp-byline-av" src="../avatar-${v}.png" width="28" height="28" alt=""><span class="pp-byline-name">${name}</span></a></p>
<aside class="pp-author" aria-label="この記事を書いた人">
<p class="pp-author-t">この記事を書いた人</p>
<a class="pp-author-who" href="../"><img class="pp-author-av" src="../avatar-${v}.png" width="56" height="56" alt=""><span class="pp-author-txt"><span class="pp-author-name">${name}</span><span class="pp-author-bio">自己紹介</span></span></a>
</aside>
</article></body></html>`;
const part = (name, v) => JSON.stringify({
    version: 1, name, avatarV: v,
    parts: {
        byline: `<p class="pp-byline"><a href="../"><img class="pp-byline-av" src="../avatar-${v}.png" width="28" height="28" alt=""><span class="pp-byline-name">${name}</span></a></p>`,
        authorBox: `<aside class="pp-author" aria-label="この記事を書いた人">
<p class="pp-author-t">この記事を書いた人</p>
<a class="pp-author-who" href="../"><img class="pp-author-av" src="../avatar-${v}.png" width="56" height="56" alt=""><span class="pp-author-txt"><span class="pp-author-name">${name}</span><span class="pp-author-bio">新しい自己紹介</span></span></a>
</aside>`
    }
});
const top = (v) => `<html><body><img src="avatar-${v}.png"><a href="./${A1}/">A1</a><a href="./${A2}/">A2</a></body></html>`;

async function setup({ profileV = MID } = {}) {
    const R2 = makeR2();
    await R2.put(B + 'index.html', top(MID));
    for (const id of [A1, A2]) { await R2.put(B + `${id}/index.html`, article(id, 'アリス', MID)); await R2.put(B + `${id}/og.png`, Buffer.from(PNG, 'base64')); }
    for (const v of [OLD, MID]) await R2.put(B + `avatar-${v}.png`, Buffer.from(PNG, 'base64'));
    if (profileV) await R2.put(B + 'profile.json', part('アリス', profileV));
    R2.putCount = 0; R2.putLog = [];
    const used0 = [...R2.store.values()].reduce((s, o) => s + o.size, 0);
    const KV = makeKV({
        [`key:${KEY}`]: { uid: UID, siteId: SITE, created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: SITE, createdAt: 0, username: 'alice' },
        [`uname:alice`]: { uid: UID, siteId: SITE },
        [`usage:${UID}`]: String(used0)
    });
    return { R2, KV, env: { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test' }, used0 };
}
const call = (env, path, init = {}) => hub.fetch(new Request('https://hub.test' + path, { ...init, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) } }), env, {});
const publish = (env, body) => call(env, '/publish', { method: 'POST', body: JSON.stringify({ affiliateTag: '', deleteMissing: false, ...body }) });
const used = (s) => Number(s.KV.store.get(`usage:${UID}`));
const realSize = (s) => [...s.R2.store.values()].reduce((a, o) => a + o.size, 0);
const has = (s, rel) => s.R2.store.has(B + rel);

beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });

describe('POST /publish の deletes (記事ごとの取り消し)', () => {
    it('名指しした記事の <publicId>/ の下だけを消し、他の記事・一覧・部品・アイコンは残る。使用量は R2 の実合計と合う', async () => {
        const s = await setup();
        const res = await publish(s.env, { files: [{ path: 'index.html', content: top(MID) }], deletes: [A2] });
        expect(res.status).toBe(200);
        expect(has(s, `${A2}/index.html`)).toBe(false);
        expect(has(s, `${A2}/og.png`)).toBe(false);
        for (const rel of [`${A1}/index.html`, `${A1}/og.png`, 'index.html', 'profile.json', `avatar-${MID}.png`]) expect(has(s, rel)).toBe(true);
        expect(used(s)).toBe(realSize(s));
    });

    it('publicId の形でない物 (サイト直下のファイル・..・数) は 400 で、何も消さない', async () => {
        for (const bad of [['index.html'], ['profile.json'], ['..'], [1], 'x', [`avatar-${MID}.png`]]) {
            const s = await setup();
            const res = await publish(s.env, { files: [], deletes: bad });
            expect(res.status).toBe(400);
            expect(s.R2.store.size).toBe(8);
        }
    });

    it('ハブの索引 (D1 sites) からも名指しした記事の行だけを消す', async () => {
        const s = await setup();
        s.env.DB = makeSqliteD1();
        const idx = (id) => ({ publicId: id, title: id, description: '', tags: ['t'], coverUrl: '', publishedAt: 1, modifiedAt: 1 });
        const r1 = await publish(s.env, { files: [{ path: `${A1}/index.html`, content: article(A1, 'アリス', MID) }, { path: `${A2}/index.html`, content: article(A2, 'アリス', MID) }], index: [idx(A1), idx(A2)] });
        expect(r1.status).toBe(200);
        const rows = () => s.env.DB._db.prepare('SELECT public_id FROM sites WHERE uid = ?').all(UID).map(r => r.public_id).sort();
        expect(rows()).toEqual([A1, A2]);
        const r2 = await publish(s.env, { files: [{ path: 'index.html', content: top(MID) }], deletes: [A2] });
        expect(r2.status).toBe(200);
        expect(rows()).toEqual([A1]);
    });

    it('同じ記事を置きながら消すのは 400', async () => {
        const s = await setup();
        const res = await publish(s.env, { files: [{ path: `${A1}/index.html`, content: 'x' }], deletes: [A1] });
        expect(res.status).toBe(400);
    });
});

describe('POST /publish の置く順と profile.json', () => {
    const files = () => [
        { path: `${A1}/index.html`, content: article(A1, 'アリス', NEW) },
        { path: 'profile.json', content: part('ボブ', NEW) },
        { path: 'index.html', content: top(NEW) },
        { path: `avatar-${NEW}.png`, content: PNG, encoding: 'base64' }
    ];
    it('送った順に依らず アイコン → 記事 → 一覧 → profile.json の順に置く', async () => {
        const s = await setup();
        expect((await publish(s.env, { files: files() })).status).toBe(200);
        expect(s.R2.putLog).toEqual([`avatar-${NEW}.png`, `${A1}/index.html`, 'index.html', 'profile.json']);
    });

    it('N 件目で落ちても、置けた物が指すアイコンは R2 に在る', async () => {
        for (let n = 1; n <= 4; n++) {
            const s = await setup();
            s.R2.failAt = n;
            const res = await publish(s.env, { files: files() });
            expect(res.status).toBe(500);
            for (const rel of [`${A1}/index.html`, `${A2}/index.html`, 'index.html', 'profile.json']) {
                const o = s.R2.store.get(B + rel);
                const m = /avatar-([0-9a-f]{8})\.png/.exec(String(o.body));
                expect(has(s, `avatar-${m[1]}.png`), `N=${n} ${rel}`).toBe(true);
            }
        }
    });

    it('アイコンの古い版: 今回の版と1つ前の版 (今の profile.json が指す版) を残し、それより古い版を消す', async () => {
        const s = await setup();
        await publish(s.env, { files: files() });
        expect(has(s, `avatar-${NEW}.png`)).toBe(true);
        expect(has(s, `avatar-${MID}.png`)).toBe(true);
        expect(has(s, `avatar-${OLD}.png`)).toBe(false);
        expect(used(s)).toBe(realSize(s));
    });

    it('profile.json は JSON の物だけ (壊れた物は 400)', async () => {
        const s = await setup();
        expect((await publish(s.env, { files: [{ path: 'profile.json', content: '{x' }] })).status).toBe(400);
        expect((await publish(s.env, { files: [{ path: 'profile.json', content: '[1]' }] })).status).toBe(400);
    });

    it('今の deleteMissing (古い端末の全体公開) は今のまま: 送らなかった物は profile.json も消える', async () => {
        const s = await setup();
        const res = await publish(s.env, { deleteMissing: true, files: [{ path: `${A1}/index.html`, content: article(A1, 'アリス', MID) }, { path: 'index.html', content: top(MID) }] });
        expect(res.status).toBe(200);
        expect(has(s, 'profile.json')).toBe(false);
        expect(has(s, `${A2}/index.html`)).toBe(false);
    });
});

describe('配信で記事のページに部品が入る', () => {
    const cdnEnv = (s) => ({ ...s.env, KV: s.KV });
    const get = (s, url) => cdn.fetch(new Request(url), cdnEnv(s), { waitUntil() {} });

    it('bookshelf-cdn: 記事のページは部品の名前・アイコン・自己紹介になり、ETag は 記事の版.部品の版', async () => {
        const s = await setup();
        await publish(s.env, { files: [{ path: 'profile.json', content: part('ボブ', MID) }] });
        const res = await get(s, `https://bookshelf.asayake.org/alice/${A1}/`);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('<title>' + A1 + ' — ボブ</title>');
        expect(html).toContain('<meta property="og:site_name" content="Asayake Reads">');
        expect(html).toContain('新しい自己紹介');
        expect(html).not.toContain('アリス');
        const artEtag = s.R2.store.get(B + `${A1}/index.html`).etag, partEtag = s.R2.store.get(B + 'profile.json').etag;
        expect(res.headers.get('ETag')).toBe(`W/"${artEtag}.${partEtag}.rb2"`); // .rb2＝上の「Asayake Reads」の帯 (#1005・読む場の記事には出す)
        expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    });

    it('プロフィールが隠されている間に置いた部品は hidden になり、配る記事のページに自己紹介とアイコンが出ない', async () => {
        const s = await setup();
        s.env.DB = makeSqliteD1();
        s.env.DB._db.prepare(`INSERT INTO profiles (uid, avatar_v, status, created_at, updated_at) VALUES (?, '', 'hidden', 1, 1)`).run(UID);
        expect((await publish(s.env, { files: [{ path: 'profile.json', content: part('ボブ', MID) }] })).status).toBe(200);
        expect(JSON.parse(s.R2.store.get(B + 'profile.json').body).hidden).toBe(true);
        const html = await (await get(s, `https://bookshelf.asayake.org/alice/${A1}/`)).text();
        expect(html).toContain('<span class="pp-author-name">ボブ</span>');
        expect(html).not.toContain('自己紹介');
        expect(html).not.toContain('avatar-');
    });

    it('一覧の index.html・og.png・アイコンには通さない (R2 の物と ETag のまま)', async () => {
        const s = await setup();
        for (const [path, rel] of [['', 'index.html'], [`${A1}/og.png`, `${A1}/og.png`], [`avatar-${MID}.png`, `avatar-${MID}.png`]]) {
            const res = await get(s, `https://bookshelf.asayake.org/alice/${path}`);
            expect(res.status).toBe(200);
            expect(res.headers.get('ETag')).toBe(`"${s.R2.store.get(B + rel).etag}"`);
        }
    });

    it('profile.json が無い時は記事のページをそのまま配る (上の「Asayake Reads」の帯だけは足す・#1005)', async () => {
        const s = await setup({ profileV: null });
        const res = await get(s, `https://bookshelf.asayake.org/alice/${A1}/`);
        expect(await res.text()).toBe(withReadsBand(article(A1, 'アリス', MID)));
        expect(res.headers.get('ETag')).toBe(`"${s.R2.store.get(B + `${A1}/index.html`).etag}.rb2"`);
    });

    it('旧道 /public/<siteId>/<publicId>/ も同じく部品が入る', async () => {
        const s = await setup();
        await publish(s.env, { files: [{ path: 'profile.json', content: part('ボブ', MID) }] });
        const res = await hub.fetch(new Request(`https://hub.test/public/${SITE}/${A1}/`), s.env, { waitUntil() {} });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('<span class="pp-author-name">ボブ</span>');
        expect(res.headers.get('ETag')).toMatch(/^W\/"e\d+\.e\d+"$/);
    });
});

describe('GET /publish/file', () => {
    it('自分のサイトの文字のファイルを控えずに返す', async () => {
        const s = await setup();
        const res = await call(s.env, '/publish/file?path=index.html');
        expect(res.status).toBe(200);
        expect(await res.text()).toBe(top(MID));
        expect(res.headers.get('Cache-Control')).toBe('no-store');
    });
    it('ログインが無いと 401・.. は 400・画像は 400・無い物は 404', async () => {
        const s = await setup();
        const anon = await hub.fetch(new Request('https://hub.test/publish/file?path=index.html'), s.env, {});
        expect(anon.status).toBe(401);
        expect((await call(s.env, '/publish/file?path=../site2/index.html')).status).toBe(400);
        expect((await call(s.env, `/publish/file?path=${A1}/og.png`)).status).toBe(400);
        expect((await call(s.env, '/publish/file?path=nope.html')).status).toBe(404);
    });
});
