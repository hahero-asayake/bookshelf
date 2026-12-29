// イシュー#1065: 別の記事を開いた直後に、前の記事の絵 (題・＋・⋯) がキャンバスに残らない。
// 新しい形は開いたらすぐ書ける＝前の記事の絵が残っている間に押すと、前の記事の位置で操作が走った
// (記事を消す → 新しい記事 → 題 → ＋ → 本 で、本ブロックは入るのに「本を編集」と本の引き出しが開かない)。
// 組み立てを遅らせて、絵が替わるまでの間を確実に作って見る。PC (1280) と 390 の両方で流す。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mockSyncReady } from './helpers/sync.js';
import { canvas, fillArtTitle, getArtBlocks, setArtBlocks } from './helpers/art-editor.js';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

function sampleArticles() {
    const mk = (id, title, n) => ({
        id, slug: id, publicId: null, title, tags: [],
        blocks: Array.from({ length: n }, (_, i) => ({ id: `b${i}-${id}`, type: 'text', markdown: `本文${i + 1}` })),
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE, updatedAt: BASE + 60000, lastBuiltAt: null,
    });
    return [mk('d2', '雨の日の読書', 2), mk('d1', '星屑の観測所を読んで', 1)];
}

async function boot(page) {
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub: { username: 'u1065' } }));
    }, [UD, LIB]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
    }, [sampleArticles(), ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list .pp-card[data-id="d2"]')).toBeVisible();
}
const openCard = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
// 記事の組み立てを遅らせる＝別の記事を開いてから絵が替わるまでの間を、押せる長さにする
const slowBuild = (page, ms) => page.evaluate((ms) => {
    const g = window.bookshelf.publishArticleGenerator;
    const orig = g.build.bind(g);
    g.build = async (...a) => { await new Promise((r) => setTimeout(r, ms)); return orig(...a); };
}, ms);
const staleParts = (page) => canvas(page).locator('section[data-art-idx], .art-cv-ins-btn, .art-cv-more');

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`#1065 別の記事を開いた直後のキャンバス (${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('記事を ⋯ から消した直後の新しい記事で、題 → ＋ → 本 と押すと「本を編集」と本の引き出しが開く', async ({ page }) => {
            await boot(page);
            await openCard(page, 'd2');
            await expect(canvas(page).locator('section[data-art-idx]')).toHaveCount(2);
            await slowBuild(page, 600);
            await page.locator('#art-more-btn').click();
            await page.locator('#art-del').click();
            await page.locator('.cfm-box').last().locator('.cfm-ok').click();
            await expect(page.locator('#art-new')).toBeVisible();
            await page.locator('#art-new').click();
            await expect(page.locator('#art-edit-view')).toBeVisible();
            // 消した記事のブロック・＋・⋯ は、新しい記事の絵が出る前から無い
            await expect(staleParts(page)).toHaveCount(0, { timeout: 300 });
            await fillArtTitle(page, '新しい記事の題');
            await canvas(page).locator('.art-cv-ins-btn').last().click();
            await page.locator('#art-add-sheet [data-block-type="book"]').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
            await expect(page.locator('#art-fs-title')).toHaveText('本を編集');
            await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
            expect((await getArtBlocks(page)).map((b) => b.type)).toEqual(['book']);
        });

        test('一覧へ戻って別の記事を開いた直後に、前の記事のブロック・＋・⋯ が残らない', async ({ page }) => {
            await boot(page);
            await openCard(page, 'd2');
            await expect(canvas(page).locator('section[data-art-idx]')).toHaveCount(2);
            await slowBuild(page, 600);
            await page.locator('#art-back').click();
            await expect(page.locator('#art-new')).toBeVisible();
            await openCard(page, 'd1');
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await expect(staleParts(page)).toHaveCount(0, { timeout: 300 });
            await expect(canvas(page).locator('section[data-art-idx]')).toHaveCount(1); // 開いた記事の絵に替わる
            await expect(canvas(page).locator('.art-cv-ins-btn')).toHaveCount(2);
        });

        test('＋ を押した後にブロックが減っていても (別の端末の変更が合わさった時)、足したブロックの全画面が開く', async ({ page }) => {
            await boot(page);
            await openCard(page, 'd2');
            await canvas(page).locator('.art-cv-ins-btn').last().click();
            await expect(page.locator('#art-add-sheet [data-block-type="book"]')).toBeVisible();
            await setArtBlocks(page, []);
            await page.locator('#art-add-sheet [data-block-type="book"]').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
            await expect(page.locator('#art-fs-title')).toHaveText('本を編集');
            await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        });
    });
}
