// イシュー#785: 公開の記事一覧の格子のカード (切り替え bookshelf.flag.artListTools) と、各記事の OGP と同じ絵 (PublishOgpCache)。
// iPhone 13 の画面。保存先は adapter の readJSON/writeJSON を手元の入れ物に差し替える (art-list-tools-779 と同じ作り)。
// まだ書いていない場面: 公開すると og.png が控えの PNG で ogHash が同じ値 (step5 の頭で足す)。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { mockSyncReady } from './helpers/sync.js';
import { clickArtRowAct } from './helpers/art-list.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';

const { defaultBrowserType: _ignored, ...iphone13 } = devices['iPhone 13'];
test.use(iphone13);

const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const pad = (i) => String(i).padStart(2, '0');
const COLORS = ['gold-white', 'aqua-dark', 'rose-comp'];
function sampleArticles(n = 8) {
    const out = [];
    for (let i = 1; i <= n; i++) {
        const a = {
            id: 'g' + pad(i), slug: 'g' + pad(i), publicId: null, title: '格子' + pad(i), tags: i % 2 ? ['小説'] : [],
            blocks: [{ id: 'b' + pad(i), type: 'text', markdown: '本文' }],
            theme: { layout: 'book-a-shelf-a', color: COLORS[i % 3] }, sourceShelfId: null,
            published: false, createdAt: BASE + i * 60000, updatedAt: BASE + 10000000 + i * 60000, lastBuiltAt: null,
        };
        if (i % 4 === 0) { a.published = true; a.publicId = 'pub' + pad(i) + 'xxxxx'; a.lastBuiltAt = a.updatedAt + 1; }
        out.push(a);
    }
    return out;
}

async function boot(page, { flag = null, articles = sampleArticles(), failOgp = false } = {}) {
    await page.addInitScript(([u, l, f]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        if (f) localStorage.setItem('bookshelf.flag.artListTools', f);
    }, [UD, LIB, flag]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path, failOgp]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        window.mem785 = mem;
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
        // 絵を描いた回数 (控えから出した時は数えない)
        window.renders785 = [];
        const I = window.PublishOgpImage;
        const orig = I.render.bind(I);
        I.render = async (...args) => {
            window.renders785.push(args[0] && args[0].id);
            if (failOgp) return { ok: false, reason: 'no-canvas' };
            return orig(...args);
        };
    }, [articles, ARTICLES_PATH, failOgp]);
    await mockSyncReady(page, true);
    await openList(page);
}
const openList = (page) => page.evaluate(() => window.bookshelf.openPublishPagesModal());
const closeList = (page) => page.evaluate(() => window.bookshelf.closePublishPagesModal());
const cards = (page) => page.locator('#art-list .pp-card');
const cardOf = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"]`);
const cacheKeys = (page) => page.evaluate(async () => (await window.PublishOgpCache.shared().keys()).sort());
const cacheHash = (page, id) => page.evaluate(async (id) => { const v = await window.PublishOgpCache.shared().get(id); return v ? v.hash : null; }, id);
// 絵は画面に入ったカードだけ作る＝絵の場面は画面に収まる3件で見る
const FEW = () => sampleArticles(3);
const allWithImg = (page) => expect.poll(() => page.locator('#art-list .pp-card.pp-card-has-img').count(), { timeout: 15000 });

test.describe('記事一覧の格子のカードと絵 (イシュー#785)', () => {
    test('① 390px は1列・1280px は4列。カード・絵・状態・⋯ の左右が揃い、下の行は1行', async ({ page }) => {
        await boot(page);
        await expect(cards(page)).toHaveCount(8);
        const measure = () => page.evaluate(() => {
            const out = [];
            for (const li of document.querySelectorAll('#art-list .pp-card')) {
                const b = li.getBoundingClientRect(), art = li.querySelector('.pp-card-art').getBoundingClientRect();
                const st = li.querySelector('.pp-status').getBoundingClientRect(), more = li.querySelector('.pp-row-more').getBoundingClientRect();
                const foot = li.querySelector('.pp-card-foot').getBoundingClientRect();
                out.push({ l: b.left, r: b.right, artL: art.left, artR: art.right, stL: st.left, moreR: more.right, footH: foot.height, moreH: more.height });
            }
            return { out, sw: document.documentElement.scrollWidth, vw: innerWidth };
        });
        let m = await measure();
        expect(m.sw).toBe(m.vw);
        expect(new Set(m.out.map((c) => Math.round(c.l))).size).toBe(1);
        for (const c of m.out) {
            expect(Math.abs(c.artL - c.l)).toBeLessThan(0.6);
            expect(Math.abs(c.stL - c.artL)).toBeLessThan(0.6);
            expect(Math.abs(c.moreR - c.artR)).toBeLessThan(0.6);
            expect(c.footH).toBeLessThan(c.moreH * 1.6); // 下の行は1行 (⋯ の高さに収まる)
        }
        await page.setViewportSize({ width: 1280, height: 900 });
        await expect.poll(async () => new Set((await measure()).out.map((c) => Math.round(c.l))).size).toBe(4);
        m = await measure();
        expect(m.sw).toBe(m.vw);
    });

    test('② 絵が出る (img の元の幅 1200)。開き直しても描き直さず、控えの件数と hash は同じ', async ({ page }) => {
        await boot(page, { articles: FEW() });
        await allWithImg(page).toBe(3);
        await expect.poll(() => page.locator('#art-list .pp-card-img').first().evaluate((img) => img.naturalWidth)).toBe(1200);
        const keys = await cacheKeys(page);
        expect(keys).toEqual(FEW().map((a) => a.id).sort());
        const h = await cacheHash(page, 'g01');
        const n = await page.evaluate(() => window.renders785.length);
        expect(n).toBe(3);
        await closeList(page);
        await openList(page);
        await allWithImg(page).toBe(3);
        expect(await page.evaluate(() => window.renders785.length)).toBe(3);
        expect(await cacheKeys(page)).toEqual(keys);
        expect(await cacheHash(page, 'g01')).toBe(h);
    });

    test('③ 題を変えるとその記事だけ描き直る', async ({ page }) => {
        await boot(page, { articles: FEW() });
        await allWithImg(page).toBe(3);
        const h1 = await cacheHash(page, 'g01'), h2 = await cacheHash(page, 'g02');
        await closeList(page);
        await page.evaluate(() => window.bookshelf.publishArticleStore.update('g01', { title: '題を変えた' }));
        await openList(page);
        await allWithImg(page).toBe(3);
        await expect.poll(() => page.evaluate(() => window.renders785.length)).toBe(4);
        expect(await page.evaluate(() => window.renders785[3])).toBe('g01');
        expect(await cacheHash(page, 'g01')).not.toBe(h1);
        expect(await cacheHash(page, 'g02')).toBe(h2);
    });

    test('④ 記事を消すと控えも消える', async ({ page }) => {
        await boot(page, { articles: FEW() });
        await allWithImg(page).toBe(3);
        expect(await cacheKeys(page)).toContain('g03');
        await clickArtRowAct(cardOf(page, 'g03'), 'del');
        await page.click('.cfm-ok');
        await expect(cardOf(page, 'g03')).toHaveCount(0);
        await expect.poll(() => cacheKeys(page)).not.toContain('g03');
        expect((await cacheKeys(page)).length).toBe(2);
    });

    test('⑤ 絵を作れない時は題の文字の枠', async ({ page }) => {
        await boot(page, { failOgp: true });
        await expect.poll(() => page.locator('#art-list .pp-card.pp-card-no-img').count()).toBeGreaterThan(0);
        const card = page.locator('#art-list .pp-card.pp-card-no-img').first();
        await expect(card.locator('.pp-card-img')).toBeHidden();
        await expect(card.locator('.pp-row-title')).toBeVisible();
        const box = await card.locator('.pp-card-art').boundingBox();
        expect(box.width / box.height).toBeGreaterThan(1.8);
        expect(box.width / box.height).toBeLessThan(2.0);
    });

    test('⑥ 切り替え 0 は前の形 (カードも絵も無い)', async ({ page }) => {
        await boot(page, { flag: '0' });
        await expect(page.locator('#art-list .pp-row')).toHaveCount(8);
        await expect(cards(page)).toHaveCount(0);
        await expect(page.locator('#art-list .pp-card-img')).toHaveCount(0);
        await expect(page.locator('#art-list .pp-row [data-act="edit"]').first()).toBeVisible();
        expect(await page.evaluate(() => window.renders785.length)).toBe(0);
    });
});
