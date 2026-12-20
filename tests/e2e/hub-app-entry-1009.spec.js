// 読む場 (Asayake Reads) からアプリへの入口 (イシュー#1009・ハヘロ決裁 2026-12-20 案B・問2「直す」)。
// cdn の本物のコード (bookshelf-cdn.js の fetch) を route で通して、ブラウザで見えるかを確かめる (関数の直呼びにしない)。
// - 記事のページ: 上の帯の右に「記事を書く」(390 でも最初の画面に入る)・記事の下に入口の行が1つ・script は0のまま・CSP の頭は前と同じ
// - /like?a=・/report: 頭の右は /top と同じ「記事を書く」(最初の画面に入る)
// - 404: 読む場の頭と「新着の記事へ」・status 404・noindex
// - ルート /: /top へ移る
// 絵を残す時は HUB1009_SHOT_DIR にフォルダを渡す (記録はリポジトリの外)。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import { articlePageCsp } from '../../cf-worker/serve-headers.js';
import { HUB_ACTION_WRITE } from '../../cf-worker/hub-chrome.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

await import('../../js/publish-article-generator.js');
const GEN = globalThis.PublishArticleGenerator;
const T = globalThis.ARTICLE_TYPE;

const HOST = 'https://bookshelf.asayake.org';
const PID = 'AAAAAAAAA1';
const SHOT_DIR = process.env.HUB1009_SHOT_DIR || '';

function articleHtml() {
    const color = 'aqua-white';
    return `<!doctype html><html lang="ja" data-layout="book-a" data-color="${color}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><style>${GEN.colorTokensCss(color)}${T.baseCss}</style></head>
<body><article class="article"><h1>冬に読み返したい本</h1>
<section class="blk blk-text"><p>本文の段落。読み終えた所の下に、アプリへの入口の行が1つ出る。</p></section>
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
function setup() {
    const files = { [`sites/sa/${PID}/index.html`]: articleHtml() };
    const BUCKET = {
        async get(key) { const body = files[key]; return body == null ? null : { body, httpEtag: '"e1"', async text() { return body; } }; },
        async head(key) { return files[key] == null ? null : { key }; },
        async list({ prefix } = {}) { return { objects: Object.keys(files).filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
    };
    const KV = makeKV({ 'uid:ualice': { siteId: 'sa', username: 'alice' }, 'uname:alice': { uid: 'ualice', siteId: 'sa' } });
    return { KV, DB: makeSqliteD1(), BUCKET, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.asayake.org' };
}
async function wire(context, env, seen) {
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
    await context.route(`${HOST}/**`, async (route) => {
        const res = await cdn.fetch(new Request(route.request().url()), env, { waitUntil() {} });
        const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
        if (seen) seen.push({ url: route.request().url(), status: res.status, headers });
        return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
    });
}
async function inFirstView(page, loc) {
    const box = await loc.boundingBox();
    const vh = page.viewportSize().height;
    return !!box && box.y >= 0 && box.y + box.height <= vh;
}
async function shot(page, name) {
    if (!SHOT_DIR) return;
    await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true });
}

for (const w of [390, 1280]) {
    test.describe(`幅${w}`, () => {
        let ctx; let seen;
        test.beforeEach(async ({ browser }) => {
            seen = [];
            const c = await browser.newContext({ viewport: { width: w, height: 844 } });
            await blockExternalForTest(c);
            await wire(c, setup(), seen);
            ctx = c;
        });
        test.afterEach(async () => { await ctx.close(); });

        test('記事のページ: 帯の右の「記事を書く」は最初の画面に入り、記事の下に入口の行が1つ。script 0・CSP の頭は前と同じ', async () => {
            const page = await ctx.newPage();
            await page.goto(`${HOST}/alice/${PID}/`);
            const btn = page.locator('.pp-band .pp-band-write');
            await expect(btn).toBeVisible();
            await expect(btn).toHaveText(HUB_ACTION_WRITE.label);
            await expect(btn).toHaveAttribute('href', HUB_ACTION_WRITE.href);
            expect(await inFirstView(page, btn)).toBe(true);
            // 帯の左は今のまま /top
            await expect(page.locator('.pp-band-brand')).toHaveAttribute('href', '/top');
            // 記事の下の入口の行 (</article> の中・足元 pub-footer の前)
            const entry = page.locator('article .rd-entry');
            await expect(entry).toHaveCount(1);
            await entry.scrollIntoViewIfNeeded();
            await expect(entry).toBeVisible();
            await expect(entry.locator('.rd-entry-t')).toHaveText('AsayakeBookshelf');
            await expect(entry.locator('a.rd-entry-a')).toHaveAttribute('href', HUB_ACTION_WRITE.href);
            const box = await entry.locator('a.rd-entry-a').boundingBox();
            expect(box.height).toBeGreaterThanOrEqual(44);
            // 横のはみ出し無し
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
            // generator の足元はそのまま
            await expect(page.locator('footer.pub-footer .pub-rights')).toHaveText('© さくら');
            expect(await page.locator('script').count()).toBe(0);
            const res = seen.find((r) => r.url === `${HOST}/alice/${PID}/`);
            expect(res.headers['content-security-policy']).toBe(articlePageCsp(HOST));
            await shot(page, `art-${w}`);
        });

        for (const [name, path] of [['like', `/like?a=alice/${PID}`], ['report', `/report?target=${encodeURIComponent(`${HOST}/alice/`)}`]]) {
            test(`${name}: 頭の右は /top と同じ「記事を書く」で最初の画面に入る`, async () => {
                const page = await ctx.newPage();
                await page.goto(`${HOST}${path}`);
                const btn = page.locator('.hub-head .hub-action');
                await expect(btn).toBeVisible();
                await expect(btn).toHaveText(HUB_ACTION_WRITE.label);
                await expect(btn).toHaveAttribute('href', HUB_ACTION_WRITE.href);
                expect(await inFirstView(page, btn)).toBe(true);
                await expect(page.locator('.hub-head')).not.toContainText('記事の一覧へ');
                await shot(page, `${name}-${w}`);
            });
        }

        test('404: 読む場の頭と「新着の記事へ」・status 404・noindex', async () => {
            const page = await ctx.newPage();
            const res = await page.goto(`${HOST}/nobody-here/`);
            expect(res.status()).toBe(404);
            expect(res.headers()['x-robots-tag']).toBe('noindex');
            await expect(page.locator('.hub-head .hub-brand')).toHaveAttribute('href', '/top');
            const btn = page.locator('.hub-head .hub-action');
            await expect(btn).toHaveAttribute('href', HUB_ACTION_WRITE.href);
            expect(await inFirstView(page, btn)).toBe(true);
            await expect(page.locator('h1')).toHaveText('ページが見つかりません');
            const back = page.getByRole('link', { name: '新着の記事へ ›' });
            await expect(back).toHaveAttribute('href', '/top');
            expect(await inFirstView(page, back)).toBe(true);
            expect(await page.locator('script').count()).toBe(0);
            await shot(page, `nf-${w}`);
        });

        test('ルート / は /top へ移る', async () => {
            const page = await ctx.newPage();
            await page.goto(`${HOST}/`);
            await expect(page).toHaveURL(`${HOST}/top`);
            expect(seen[0].status).toBe(301);
            await expect(page.locator('.hub-head .hub-action')).toHaveAttribute('href', HUB_ACTION_WRITE.href);
        });
    });
}
