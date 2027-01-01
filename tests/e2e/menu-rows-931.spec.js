// イシュー#931 案ア: 記事の「⋯」(.art-more-item) の行の高さと字は本棚の木の「…」(.tree-node-menu button) と同じ。
// 比べる相手は同じ実行の木のメニューの行 (字の高さに依る px を絶対値で比べない・#748)。
import { test, expect } from './helpers/test-base.js';
import { runArtRenderList } from './helpers/art-editor.js';
import { mockSyncReady } from './helpers/sync.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';

const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const pad = (i) => String(i).padStart(2, '0');
// 60件の見本 (article-list-779 と同じ形)
function sampleArticles() {
    const out = [];
    for (let i = 1; i <= 60; i++) {
        const a = {
            id: 'a' + pad(i), slug: 'a' + pad(i), publicId: null, title: '記事' + pad(i), tags: [],
            blocks: [{ id: 'b' + pad(i), type: 'text', markdown: '本文' }],
            theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
            published: false, createdAt: BASE + i * 60000, updatedAt: BASE + 10000000 + ((i * 37) % 60) * 60000, lastBuiltAt: null,
        };
        if (i % 5 === 0) { a.published = true; a.publicId = 'pub' + pad(i) + 'xxxxx'; a.lastBuiltAt = a.updatedAt + 1; }
        out.push(a);
    }
    const at = (i) => out[i - 1];
    at(7).title = '雨の日の読書';
    at(13).blocks[0].markdown = '湖のほとりで読む';
    at(21).blocks = [{ id: 'bk21', type: 'book', asin: 'B000000003', show: { memo: true } }];
    at(33).blocks = [{ id: 'sh33', type: 'shelf', shelfId: 'fixshelf', items: [{ asin: 'B000000001' }] }];
    // 題も文章も無い記事: 一覧の新規作成の既定の題でブロック無し／本の入口が入れた形 (題＝本の題名・show が全部 false)
    Object.assign(at(39), { title: '無題の記事', blocks: [] });
    Object.assign(at(41), { title: 'フィクスチャの本 2', blocks: [{ id: 'bk41', type: 'book', asin: 'B000000002', show: { memo: false } }] });
    // 2台で変更 (#778 の印)
    at(50).mergeNote = { role: 'original', pair: 'a51', at: BASE };
    at(51).mergeNote = { role: 'variant', pair: 'a50', at: BASE };
    return out;
}

async function boot(page, { articles = sampleArticles() } = {}) {
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [UD, LIB]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        window.mem779 = mem;
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        // writes779＝articles.json に届いた回数。failWrite779 を立てると書き込みが落ちる (⑦)
        window.writes779 = 0;
        ad.writeJSON = async (p, d) => {
            if (window.failWrite779) throw new Error('offline');
            if (p === path) window.writes779++;
            mem.set(p, JSON.parse(JSON.stringify(d)));
        };
    }, [articles, ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await openList(page);
}
const openList = (page) => page.evaluate(() => window.bookshelf.openPublishPagesModal());
const rows = (page, sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)]
    .filter(e => e.getClientRects().length && e.getBoundingClientRect().height > 0)
    .map(e => ({ h: e.getBoundingClientRect().height, font: parseFloat(getComputedStyle(e).fontSize) })), sel);
// 相手: 本棚の木の「…」の行 (同じ作りの物を置いて測る。home-layout-ops の型)
const treeRow = (page) => page.evaluate(() => {
    const m = document.createElement('div'); m.className = 'tree-node-menu'; m.innerHTML = '<button type="button">名前を変更</button>';
    document.body.appendChild(m); const b = m.querySelector('button');
    const r = { h: b.getBoundingClientRect().height, font: parseFloat(getComputedStyle(b).fontSize) }; m.remove(); return r;
});

// 英字の書体と日本語の書体の行の高さが違う組 (イシュー#1022)。英字だけの「push」の行が、日本語の行より低くならない事を見る
const MIXED_FONTS = '"Liberation Sans", "Noto Sans CJK JP"';
for (const [width, font] of [[1280, ''], [390, ''], [1280, MIXED_FONTS], [390, MIXED_FONTS]]) {
    test(`#931 記事の「⋯」の行は本棚の木の「…」と同じ高さと字 (${width}${font ? '・英字と日本語で書体が違う' : ''})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await boot(page);
        if (font) await page.addStyleTag({ content: `*:not(.h-icon) { font-family: ${font} !important; }` });
        // 3つの部品とも、英字だけの行と日本語の行が同じ高さ
        const pairs = await page.evaluate(() => ['tree-node-menu|', 'art-more-menu|art-more-item', 'art-more-menu|mde-heading-item'].map((k) => {
            const [box, item] = k.split('|');
            const m = document.createElement('div'); m.className = box;
            m.innerHTML = ['push', '削除'].map((t) => `<button type="button" class="${item}">${t}</button>`).join('');
            document.body.appendChild(m);
            const [en, ja] = [...m.children].map((b) => b.getBoundingClientRect().height); m.remove();
            return { k, en, ja };
        }));
        for (const p of pairs) expect(Math.abs(p.en - p.ja), `${p.k}: push ${p.en} / 日本語 ${p.ja}`).toBeLessThanOrEqual(1);
        const tree = await treeRow(page);
        const check = (list, name) => {
            expect(list.length, name).toBeGreaterThan(0);
            for (const r of list) {
                expect(Math.abs(r.font - tree.font), `${name} の字`).toBeLessThanOrEqual(0.5);
                if (width > 900) expect(Math.abs(r.h - tree.h), `${name} の行の高さ`).toBeLessThanOrEqual(1);
                else expect(r.h, `${name} の行の高さ (900px 以下は 44px 以上)`).toBeGreaterThanOrEqual(44);
            }
        };
        // 「管理画面を開く」は「送り先の設定」の中の行 (ハブに繋いだ時だけ・#1065 で頭の ⋯ から移った)＝ハブの置き場だけ入れて描き直す
        await page.evaluate(() => {
            const cfg = SyncConfigManager.load();
            cfg.hub = { ...(cfg.hub || {}), apiBase: 'https://hub.example.test' };
            SyncConfigManager.save(cfg);
        });
        await runArtRenderList(page);
        await page.locator('#art-dest-open').click();
        await expect(page.locator('#art-target-sheet')).toBeVisible();
        await expect(page.locator('#art-head-admin')).toBeVisible();
        // メニューでなく1枚の画面の中の行＝字はメニューと同じ・高さはどの幅でも指で押せる 44px 以上
        const links = await rows(page, '#art-target-links .art-more-item');
        expect(links.length, '送り先の設定のリンクの行').toBeGreaterThan(0);
        for (const r of links) {
            expect(Math.abs(r.font - tree.font), '送り先の設定のリンクの行の字').toBeLessThanOrEqual(0.5);
            expect(r.h, '送り先の設定のリンクの行の高さ').toBeGreaterThanOrEqual(44);
        }
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-target-sheet')).toBeHidden();
        await page.locator('.pp-row-more').first().click();
        await expect(page.locator('#art-row-menu')).toBeVisible();
        check(await rows(page, '#art-row-menu .art-more-item'), '一覧の行の⋯');
    });
}
