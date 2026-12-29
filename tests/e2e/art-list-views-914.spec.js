// イシュー#914: 公開の記事一覧に、書いた人だけに見せる閲覧数。
// 経路を通す＝ハブの口 GET /community/me/article-stats を page.route で模擬し、一覧を開いて数が出るか／出ないかを見る。
// 保存先は adapter の readJSON/writeJSON を手元の入れ物に差し替える (art-list-grid-785 と同じ作り)。
import { test, expect } from './helpers/test-base.js';
import { mockSyncReady } from './helpers/sync.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';
const HUB = 'https://hub.test914';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

function articles() {
    const mk = (id, extra) => ({
        id, slug: id, publicId: null, title: '記事' + id, tags: [], blocks: [{ id: 'b' + id, type: 'text', markdown: '本文' }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE, updatedAt: BASE + 1000, lastBuiltAt: null, ...extra
    });
    return [
        mk('v1', { published: true, publicId: 'Pub914aaaa', lastBuiltAt: BASE + 2000 }),
        mk('v2', { published: true, publicId: 'Pub914bbbb', lastBuiltAt: BASE + 2000 }),
        mk('v3', {})
    ];
}

async function boot(page, { stats, hub = true, stale = [] }) {
    const calls = [];
    await page.route(`${HUB}/**`, async (route) => {
        const u = new URL(route.request().url());
        calls.push({ path: u.pathname, auth: route.request().headers()['authorization'] || '' });
        if (u.pathname === '/community/me/article-stats' && stats) {
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stats) });
        }
        return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not found"}' });
    });
    await page.addInitScript(([u, l, hub]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify(hub ? { method: 'local', hub: { key: 'hk_test914', apiBase: hub } } : { method: 'local' }));
    }, [UD, LIB, hub ? HUB : null]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
    }, [articles().map((a) => (stale.includes(a.id) ? { ...a, updatedAt: BASE + 9000 } : a)), ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list .pp-row[data-id="v1"]')).toBeVisible();
    return calls;
}
const views = (page, id) => page.locator(`#art-list .pp-row[data-id="${id}"] .pp-views`);

test.describe('公開の記事一覧の閲覧数 (イシュー#914)', () => {
    test('① ハブが数を返す → 公開中の記事に「閲覧 N」が出る (届いていない記事は 0)。未公開の記事には出ない。鍵を付けて読む', async ({ page }) => {
        const calls = await boot(page, { stats: { articles: [{ publicId: 'Pub914aaaa', views: 1280, today: 3, last7: 12 }] } });
        await expect(views(page, 'v1')).toBeVisible();
        await expect(views(page, 'v1')).toHaveText('閲覧 1,280');
        await expect(views(page, 'v1')).toHaveAttribute('title', /今日 3・7日 12/);
        await expect(views(page, 'v2')).toHaveText('閲覧 0');
        await expect(views(page, 'v3')).toHaveCount(0);
        const statCalls = calls.filter((c) => c.path === '/community/me/article-stats');
        expect(statCalls.length).toBe(1);
        expect(statCalls[0].auth).toBe('Bearer hk_test914');
    });

    test('①b 口が bookmarks の欄を返す → 「閲覧 N・ブックマーク M」(欄の無い記事は 0)', async ({ page }) => {
        await boot(page, { stats: { articles: [{ publicId: 'Pub914aaaa', views: 1280, today: 3, last7: 12, bookmarks: 2 }] } });
        await expect(views(page, 'v1')).toHaveText('閲覧 1,280・ブックマーク 2');
        await expect(views(page, 'v1')).toHaveAttribute('title', /ブックマークされた数/);
        await expect(views(page, 'v2')).toHaveText('閲覧 0・ブックマーク 0');
    });

    test('①c 幅390でも「閲覧 N・ブックマーク M」がカードの枠に収まる', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await boot(page, { stats: { articles: [{ publicId: 'Pub914aaaa', views: 1234567, today: 3, last7: 12, bookmarks: 12345 }] } });
        await expect(views(page, 'v1')).toHaveText('閲覧 1,234,567・ブックマーク 12,345');
        const r = await page.evaluate(() => {
            const el = document.querySelector('#art-list .pp-row[data-id="v1"] .pp-views');
            const card = el.closest('.pp-row').getBoundingClientRect();
            const v = el.getBoundingClientRect();
            return { right: v.right, cardRight: card.right, left: v.left, cardLeft: card.left };
        });
        expect(r.right).toBeLessThanOrEqual(r.cardRight + 0.5);
        expect(r.left).toBeGreaterThanOrEqual(r.cardLeft - 0.5);
    });

    // イシュー#1076: 状態・数の字が1文字も枠の外へ出て切れない。カードの高さと状態の行は、数の在る記事と無い記事で揃う
    const cards = (page) => page.evaluate(() => [...document.querySelectorAll('#art-list .pp-card')].map((c) => {
        const box = c.querySelector('.pp-card-status'); const b = box.getBoundingClientRect(); const top = c.getBoundingClientRect().top;
        const g = document.createRange(); g.selectNodeContents(box); const rs = [...g.getClientRects()];
        const more = c.querySelector('.pp-row-more').getBoundingClientRect();
        return {
            over: Math.max(...rs.map((r) => r.right)) - Math.min(b.right, more.left), below: Math.max(...rs.map((r) => r.bottom)) - c.getBoundingClientRect().bottom,
            lines: new Set([...(() => { const v = c.querySelector('.pp-views'); if (!v) return []; g.selectNodeContents(v); return [...g.getClientRects()]; })()].map((r) => Math.round(r.top))).size,
            height: Math.round(c.getBoundingClientRect().height * 10) / 10, status: Math.round((c.querySelector('.pp-status').getBoundingClientRect().top - top) * 10) / 10, more: [more.width, more.height]
        };
    }));
    for (const w of [1280, 1600]) test(`①d 幅${w}: 4桁どうしの「閲覧 N・ブックマーク M」が切れず、カードの高さと状態の行が揃う (⋯ は44px)`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: 900 });
        await boot(page, { stale: ['v2'], stats: { articles: [{ publicId: 'Pub914aaaa', views: 1234, today: 3, last7: 12, bookmarks: 1234 }, { publicId: 'Pub914bbbb', views: 1234, today: 3, last7: 12, bookmarks: 1234 }] } });
        await expect(views(page, 'v1')).toHaveText('閲覧 1,234・ブックマーク 1,234');
        const cs = await cards(page);
        expect(cs.length).toBe(3);
        for (const c of cs) { expect(c.over).toBeLessThanOrEqual(0.5); expect(c.below).toBeLessThanOrEqual(0.5); expect(c.more).toEqual([44, 44]); }
        expect(cs.map((c) => c.lines).sort()).toEqual([0, 1, 1]);
        expect(new Set(cs.map((c) => c.height)).size).toBe(1);
        expect(new Set(cs.map((c) => c.status)).size).toBe(1);
    });

    test('①e 幅390: 「push後に変更あり」と4桁の数でも切れない (入らない時は次の行へ)', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await boot(page, { stale: ['v2'], stats: { articles: [{ publicId: 'Pub914bbbb', views: 1234, today: 3, last7: 12, bookmarks: 1234 }] } });
        await expect(views(page, 'v2')).toHaveText('閲覧 1,234・ブックマーク 1,234');
        for (const c of await cards(page)) { expect(c.over).toBeLessThanOrEqual(0.5); expect(c.below).toBeLessThanOrEqual(0.5); }
    });

    test('② 口が 404 → 何も出さない (エラーの知らせも出さない)', async ({ page }) => {
        const calls = await boot(page, { stats: null });
        await expect.poll(() => calls.filter((c) => c.path === '/community/me/article-stats').length).toBe(1);
        await expect(views(page, 'v1')).toBeHidden();
        await expect(views(page, 'v2')).toBeHidden();
        await expect(page.locator('#art-list .pp-error')).toHaveCount(0);
    });

    test('③ ハブにログインしていない (鍵が無い) → 口を読みに行かない・コンソールに 404 も出ない', async ({ page }) => {
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        const requested = [];
        page.on('request', (r) => { if (r.url().includes('/community/me/article-stats')) requested.push(r.url()); });
        const calls = await boot(page, { stats: { articles: [{ publicId: 'Pub914aaaa', views: 5, today: 0, last7: 0 }] }, hub: false });
        await expect(views(page, 'v1')).toBeHidden();
        await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
        expect(calls.length).toBe(0);
        expect(requested).toEqual([]);
        expect(errors.filter((e) => /404|Failed to load resource/.test(e))).toEqual([]);
    });
});
