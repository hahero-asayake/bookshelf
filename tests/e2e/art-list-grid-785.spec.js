// イシュー#785: 公開の記事一覧の格子のカード (切り替え bookshelf.flag.artListTools) と、各記事の OGP と同じ絵 (PublishOgpCache)。
// iPhone 13 の画面。保存先は adapter の readJSON/writeJSON を手元の入れ物に差し替える (art-list-tools-779 と同じ作り)。
// 公開すると og.png が控えの PNG で ogHash が同じ値、の場面は publish-article-editor.spec.js (公開の経路の模擬がある所) に置いた (step7)。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { mockSyncReady } from './helpers/sync.js';
import { clickArtRowAct, toggleArtListByTag, expectArtListByTag } from './helpers/art-list.js';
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
// 絵は一覧を送る入れ物の見えている所と下の400pxに入るカードだけ作る (#1020)＝絵の場面は3件で見る (3件とも先読みの範囲に入る)
const FEW = () => sampleArticles(3);
const allWithImg = (page) => expect.poll(() => page.locator('#art-list .pp-card.pp-card-has-img').count(), { timeout: 15000 });

test.describe('記事一覧の格子のカードと絵 (イシュー#785)', () => {
    test('① 390px は1列・1280px は全画面で5列 (#785 step8)。カード・絵・状態・⋯ の左右が揃い、下の行は1行', async ({ page }) => {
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
        await expect.poll(async () => new Set((await measure()).out.map((c) => Math.round(c.l))).size).toBe(5);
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

// ---- イシュー#785 step5: 検索の下の4つのボタン・［タグ］の段・並び順と絞り込みの下から出る画面 ----
function tagArticles() {
    const tags = [['小説', '旅'], ['旅'], [], ['小説'], [], ['料理']];
    return tags.map((t, k) => {
        const i = k + 1;
        return {
            id: 't' + pad(i), slug: 't' + pad(i), publicId: i === 2 ? 'pubt02xxxxx' : null, title: 'タグ' + pad(i), tags: t,
            blocks: [{ id: 'tb' + pad(i), type: 'text', markdown: '本文' }],
            theme: { layout: 'book-a-shelf-a', color: COLORS[i % 3] }, sourceShelfId: null,
            published: i === 2, createdAt: BASE + (10 - i) * 60000, updatedAt: BASE + 10000000 + i * 60000, lastBuiltAt: i === 2 ? BASE + 20000000 : null,
        };
    });
}
const heads = (page) => page.locator('#art-list .pp-tag-head').evaluateAll(els => els.map(el => el.textContent.replace(/\s+/g, '')));
const gridIds = (page) => page.locator('#art-list > li').evaluateAll(els => els.map(el => el.classList.contains('pp-tag-head') ? '|' : el.dataset.id).join(' '));

test.describe('記事一覧の検索の下のボタン・タグの段・下から出る画面 (イシュー#785 step5)', () => {
    test('⑦ ［並べ方］の「タグごとに分ける」で段に分かれる (段の順・件数・2つ付けた記事は両方・タグなしは最後)。段の頭でそのタグだけ→すべてのタグへ戻す', async ({ page }) => {
        await boot(page, { articles: tagArticles() });
        await expect(cards(page)).toHaveCount(6);
        await expectArtListByTag(page, false);
        await toggleArtListByTag(page);
        await expectArtListByTag(page, true);
        await expect.poll(() => heads(page)).toEqual(['料理1件', '小説2件', '旅2件', 'タグなし2件']);
        // 更新が新しい順 (t06→t01) を段の中でも保つ。t01 は［小説］［旅］の両方に出る
        await expect.poll(() => gridIds(page)).toBe('| t06 | t04 t01 | t02 t01 | t05 t03');
        await expect(cardOf(page, 't01')).toHaveCount(2);
        // 2枚ある記事の ⋯ は押したカードに付く (2枚目の ⋯ を押して、メニューがそのボタンの近くに出る)
        const second = cardOf(page, 't01').nth(1).locator('[data-act=more]');
        await second.click();
        await expect(page.locator('#art-row-menu')).toBeVisible();
        await expect(second).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-row-menu')).toBeHidden();
        // 段の頭 → そのタグだけ
        await page.locator('#art-list .pp-tag-head-btn[data-tag="旅"]').click();
        await expect.poll(() => gridIds(page)).toBe('| t02 t01');
        await expect(page.locator('#art-list-count-text')).toHaveText('6件中 2件・旅');
        // 検索・絞り込みはそのタグの中でも効く
        await page.locator('#art-list-sort-btn').click();
        await page.locator('#art-list-sheet .art-ls-item[data-filter="published"]').click();
        await page.locator('#art-list-sheet-done').click();
        await expect.poll(() => gridIds(page)).toBe('| t02');
        await page.locator('#art-list-sort-btn').click();
        await page.locator('#art-list-sheet .art-ls-item[data-filter="all"]').click();
        await page.locator('#art-list-sheet-done').click();
        // すべてのタグへ戻す
        await page.locator('#art-list .pp-tag-head-btn[data-tag-all]').click();
        await expect.poll(() => heads(page)).toEqual(['料理1件', '小説2件', '旅2件', 'タグなし2件']);
        // もう一度押すと段をやめる
        await toggleArtListByTag(page);
        await expectArtListByTag(page, false);
        await expect(page.locator('#art-list .pp-tag-head')).toHaveCount(0);
        await expect(cards(page)).toHaveCount(6);
    });

    test('⑧ 段の表示は記事を開いて ← で戻ると残り、一覧を閉じて開くと消える (端末に覚えない)', async ({ page }) => {
        await boot(page, { articles: tagArticles() });
        await toggleArtListByTag(page);
        await page.locator('#art-list .pp-tag-head-btn[data-tag="小説"]').click();
        await expect.poll(() => gridIds(page)).toBe('| t04 t01');
        await cardOf(page, 't04').locator('[data-act=edit]').click();
        await expect(page.locator('#art-back')).toBeVisible();
        await page.click('#art-back');
        await expectArtListByTag(page, true);
        await expect.poll(() => gridIds(page)).toBe('| t04 t01');
        await closeList(page);
        await openList(page);
        await expectArtListByTag(page, false);
        await expect(page.locator('#art-list .pp-tag-head')).toHaveCount(0);
        await expect(cards(page)).toHaveCount(6);
        expect(await page.evaluate(() => Object.keys(localStorage).filter(k => /tag/i.test(k) && /art/i.test(k)))).toEqual([]);
    });

    test('⑨ 下から出る画面：並び順3種と絞り込み5種 (件数つき) が効く。Esc・枠外・戻るは画面だけ閉じ、一覧は残る', async ({ page }) => {
        await boot(page, { articles: tagArticles() });
        const sheet = page.locator('#art-list-sheet');
        await page.locator('#art-list-sort-btn').click(); // #1065: 並びも絞り込みも［並び順］の1つから
        await expect(sheet).toBeVisible();
        const texts = await sheet.locator('.art-ls-item[data-filter]').evaluateAll(els => els.map(el => el.querySelector('.art-ls-name').textContent + el.querySelector('.art-ls-n').textContent));
        expect(texts).toEqual(['すべて6', 'push済1', '未push5', '中身が空0', '別の版あり0']);
        const ids = () => page.locator('#art-list .pp-card').evaluateAll(els => els.map(el => el.dataset.id).join(' '));
        await sheet.locator('.art-ls-item[data-sort="created"]').click();
        await expect.poll(ids).toBe('t01 t02 t03 t04 t05 t06');
        await sheet.locator('.art-ls-item[data-sort="title"]').click();
        await expect.poll(ids).toBe('t01 t02 t03 t04 t05 t06');
        await sheet.locator('.art-ls-item[data-sort="updated"]').click();
        await expect.poll(ids).toBe('t06 t05 t04 t03 t02 t01');
        await expect(page.locator('#art-list-sort-label')).toHaveText('並び順');
        await expect(page.locator('#art-list-meta-sort')).toHaveText('更新が新しい順'); // 今の並びは件数の行に出る
        for (const [f, want] of [['published', 't02'], ['unpublished', 't06 t05 t04 t03 t01'], ['all', 't06 t05 t04 t03 t02 t01']]) {
            await sheet.locator(`.art-ls-item[data-filter="${f}"]`).click();
            await expect.poll(ids).toBe(want);
        }
        await sheet.locator('.art-ls-item[data-filter="empty"]').click();
        await expect(page.locator('#art-list .pp-empty-filtered')).toBeVisible();
        await sheet.locator('.art-ls-item[data-filter="variant"]').click();
        await expect(page.locator('#art-list .pp-empty-filtered')).toBeVisible();
        await sheet.locator('.art-ls-item[data-filter="unpublished"]').click();
        await expect(page.locator('#art-list-count-text')).toHaveText('6件中 5件・未push'); // 絞っている間は件数の行に条件が出る
        // Esc は画面だけ
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        // 枠外
        await page.locator('#art-list-sort-btn').click();
        await expect(sheet).toBeVisible();
        await page.mouse.click(195, 40);
        await expect(sheet).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        // 戻る
        await page.locator('#art-list-sort-btn').click();
        await expect(sheet).toBeVisible();
        await page.goBack();
        await expect(sheet).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        await expect.poll(ids).toBe('t06 t05 t04 t03 t01');
        // 一覧は戻る1回で閉じる (今の決裁を変えない)
        await page.goBack();
        await expect(page.locator('#publish-pages-modal')).toBeHidden();
    });

    test('⑩ 390px：検索欄と［並び順］［選択］が1行に並んで左右がカードと揃い、ボタンと画面が横に溢れない', async ({ page }) => {
        await boot(page, { articles: tagArticles() });
        const r = await page.evaluate(() => {
            const b = (sel) => { const e = document.querySelector(sel); const x = e.getBoundingClientRect(); return { l: x.left, r: x.right, t: x.top, b: x.bottom, w: x.width }; };
            return { search: b('#art-list-search'), sort: b('#art-list-sort-btn'), slot: b('#art-list-select'), card: b('#art-list .pp-card'), sw: document.documentElement.scrollWidth };
        });
        // #1065: 道具は検索欄と同じ1行。左端は検索欄・右端は［選択］が、カードの左右と揃う
        expect(Math.abs(r.card.l - r.search.l)).toBeLessThan(1);
        expect(Math.abs(r.card.r - r.slot.r)).toBeLessThan(1);
        const mid = (x) => (x.t + x.b) / 2;
        for (const k of ['sort', 'slot']) expect(Math.abs(mid(r[k]) - mid(r.search)), `${k} ${JSON.stringify(r)}`).toBeLessThan(1);
        expect(r.search.r).toBeLessThanOrEqual(r.sort.l);
        expect(r.sort.r).toBeLessThanOrEqual(r.slot.l);
        expect(r.sw).toBeLessThanOrEqual(390);
        await expect(page.locator('#art-list-tag')).toBeHidden();
        await expect(page.locator('#art-list-filter-btn')).toBeHidden();
        // 見えるボタンの字が切れない (step7)：字の箱が中身の幅を持ち、ボタンの中に収まる
        const cut = await page.evaluate(() => Array.from(document.querySelectorAll('.pp-list-btn')).filter((btn) => btn.getClientRects().length).map((btn) => {
            const l = btn.querySelector('.pp-list-btn-label'); const lb = l.getBoundingClientRect(); const bb = btn.getBoundingClientRect();
            return { t: l.textContent, cut: l.scrollWidth > l.clientWidth + 0.5 || lb.left < bb.left - 0.5 || lb.right > bb.right + 0.5 };
        }));
        expect(cut.filter((c) => c.cut)).toEqual([]);
        expect(cut.map((c) => c.t)).toEqual(['並び順', '選択']);
        await page.locator('#art-list-sort-btn').click();
        const p = await page.locator('#art-list-sheet .art-add-sheet-panel').boundingBox();
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width).toBeLessThanOrEqual(390.5);
        const over = await page.evaluate(() => Array.from(document.querySelectorAll('#art-list-sheet .art-ls-item')).filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > 390.5).length);
        expect(over).toBe(0);
    });

    test('⑪ 390px・8件：入れ物の外でも下の400px以内のカードは先に絵を作り、その先は送ってから作る (#1020)', async ({ page }) => {
        await boot(page);
        await expect(cards(page)).toHaveCount(8);
        // 一覧を送る入れ物 (#art-list の上で最初の overflow-y が auto/scroll の祖先) とカードの上端を測る
        const near = await page.evaluate(() => {
            let box = document.querySelector('#art-list').parentElement;
            while (box && !['auto', 'scroll'].includes(getComputedStyle(box).overflowY)) box = box.parentElement;
            const bottom = box.getBoundingClientRect().bottom;
            const all = Array.from(document.querySelectorAll('#art-list .pp-card')).map((li) => ({ id: li.dataset.id, top: li.getBoundingClientRect().top }));
            return { ids: all.filter((c) => c.top < bottom + 400).map((c) => c.id), outside: all.filter((c) => c.top >= bottom).length, far: all.filter((c) => c.top >= bottom + 400).length };
        });
        expect(near.outside).toBeGreaterThan(0); // 入れ物の外のカードがある場面で見る
        expect(near.far).toBeGreaterThan(0); // 先読みの外のカードもある
        const hasImg = () => page.evaluate(() => Array.from(document.querySelectorAll('#art-list .pp-card.pp-card-has-img')).map((li) => li.dataset.id).sort());
        await expect.poll(hasImg, { timeout: 15000 }).toEqual([...near.ids].sort());
        expect([...new Set(await page.evaluate(() => window.renders785))].sort()).toEqual([...near.ids].sort());
        // 入れ物を下まで送ると8件とも絵が付く
        await page.evaluate(() => {
            let box = document.querySelector('#art-list').parentElement;
            while (box && !['auto', 'scroll'].includes(getComputedStyle(box).overflowY)) box = box.parentElement;
            box.scrollTop = box.scrollHeight;
        });
        await allWithImg(page).toBe(8);
    });
});
