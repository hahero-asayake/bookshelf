// 記事の字を読む場の /top に揃えた事の検査 (イシュー#1005・ハヘロ決裁 2026-12-20「２ウ、1,2,3,5」)。
// cdn の本物のコードで /top と記事 (今の generator の CSS で組んだ HTML) を返し、body・題・見出し・本文の computed style
// (font-family・font-size・line-height) を比べる。差は0。意図した差は下の INTENDED に理由つきで持つ。
// 記事の上の「Asayake Reads」の帯 (配る時に差し込む) と、足の字・幅もここで見る。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

await import('../../js/publish-article-generator.js');
const GEN = globalThis.PublishArticleGenerator;
const T = globalThis.ARTICLE_TYPE;

const HOST = 'https://bookshelf.asayake.org';
const PID = 'AAAAAAAAA1';

function articleHtml(color) {
    return `<!doctype html><html lang="ja" data-layout="book-a" data-color="${color}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><style>${GEN.colorTokensCss(color)}${T.baseCss}</style></head>
<body><article class="article"><h1>冬に読み返したい本の題がここに入って二行になるくらいの長さ</h1>
<section class="blk blk-text"><h2>見出し二</h2><h3>見出し三</h3><p>本文の段落。読む場の /top と同じ書体と行間で組む。</p><ul><li>箇条</li></ul></section>
</article>
<footer class="pub-footer"><p class="pub-rights">© さくら</p></footer></body></html>`;
}
function makeKV(initial) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
    };
}
function setup(color) {
    const files = { [`sites/sa/${PID}/index.html`]: articleHtml(color) };
    const BUCKET = {
        async get(key) { const body = files[key]; return body == null ? null : { body, httpEtag: '"e1"', async text() { return body; } }; },
        async head(key) { return files[key] == null ? null : { key }; },
        async list({ prefix } = {}) { return { objects: Object.keys(files).filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
    };
    const KV = makeKV({ 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'uname:alice': { uid: 'ualice', siteId: 'sa' } });
    return { KV, DB: makeSqliteD1(), BUCKET, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.asayake.org' };
}
async function wire(context, env) {
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
    await context.route(`${HOST}/**`, async (route) => {
        const res = await cdn.fetch(new Request(route.request().url()), env, { waitUntil() {} });
        const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
        return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
    });
}
const PROPS = ['fontFamily', 'fontSize', 'lineHeight'];
async function styleOf(page, sel) {
    return page.locator(sel).first().evaluate((el, props) => {
        const cs = getComputedStyle(el);
        return Object.fromEntries(props.map((p) => [p, cs[p]]));
    }, PROPS);
}
const norm = (s) => String(s).replace(/\s*,\s*/g, ',').replace(/'/g, '"');

// 記事の要素 → 比べる /top の要素。意図した差は props ごとに理由を書く (それ以外の差は0)
const PAIRS = [
    { a: 'body', t: 'body', intended: {} },
    { a: '.blk-text p', t: 'body', intended: {} },
    { a: '.blk-text li', t: 'body', intended: {} },
    { a: '.article>h1', t: '.hub-brand', intended: {
        fontSize: '記事の題はページの一番上の見出し＝34px (幅640以下は26px＝/top の帯の題と同じ)。/top の札の名前 18px より大きい',
        lineHeight: '大きい字の題は行間を詰める (34px は 1.28・26px は 1.4＝/top の帯の題と同じ)' } },
    { a: '.blk-text h2', t: '.hub-brand', intended: {
        fontSize: '見出しの段 (h2 22px)＝本文 16px と題の間',
        lineHeight: '見出しは 1.4 (/top の帯の題と同じ)' } },
    { a: '.blk-text h3', t: '.hub-brand', intended: {
        lineHeight: '見出しは 1.4 (/top の帯の題と同じ)' } },
    { a: '.pp-band-brand', t: '.hub-brand', intended: {} }
];

for (const w of [390, 1280]) {
    test(`記事の字は /top と同じ (幅${w}・意図した差は表に理由つき)`, async ({ browser }) => {
        const env = setup('aqua-white');
        const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
        await blockExternalForTest(ctx);
        await wire(ctx, env);
        const top = await ctx.newPage();
        await top.goto(`${HOST}/top`);
        await expect(top.locator('.hub-brand')).toBeVisible();
        const art = await ctx.newPage();
        await art.goto(`${HOST}/alice/${PID}/`);
        await expect(art.locator('.article>h1')).toBeVisible();
        // 上の帯: /top への script 無しのリンク1本・字は「Asayake Reads」
        const band = art.locator('.pp-band-brand');
        await expect(band).toHaveText('Asayake Reads');
        await expect(band).toHaveAttribute('href', '/top');
        expect(await art.locator('script').count()).toBe(0);

        const rows = [];
        for (const p of PAIRS) {
            const a = await styleOf(art, p.a);
            const t = await styleOf(top, p.t);
            for (const k of PROPS) {
                const same = k === 'fontFamily' ? norm(a[k]) === norm(t[k]) : a[k] === t[k];
                rows.push({ a: p.a, t: p.t, k, art: a[k], top: t[k], same, why: p.intended[k] || '' });
            }
        }
        const unexplained = rows.filter((r) => !r.same && !r.why);
        expect(unexplained, JSON.stringify(unexplained, null, 1)).toEqual([]);
        // 理由を書いた差が、本当に差のまま在る (揃ったのに理由が残っていない)
        const stale = rows.filter((r) => r.same && r.why);
        expect(stale, JSON.stringify(stale, null, 1)).toEqual([]);
        if (process.env.TYPO_OUT) {
            const fs = await import('node:fs');
            fs.writeFileSync(`${process.env.TYPO_OUT}/typography-${w}.json`, JSON.stringify(rows, null, 1));
            await art.screenshot({ path: `${process.env.TYPO_OUT}/article-${w}.png`, fullPage: true });
        }

        // 題の大きさ (幅で縮める)・足の字 12px・足の幅は本文と同じ 860px
        const h1 = await styleOf(art, '.article>h1');
        expect(h1.fontSize).toBe(w <= 640 ? '26px' : '34px');
        const foot = await art.locator('footer.pub-footer').evaluate((el) => ({ fs: getComputedStyle(el).fontSize, mw: getComputedStyle(el).maxWidth }));
        const artMw = await art.locator('.article').evaluate((el) => getComputedStyle(el).maxWidth);
        expect(foot.fs).toBe('12px');
        expect(foot.mw).toBe(artMw);
        await ctx.close();
    });
}
