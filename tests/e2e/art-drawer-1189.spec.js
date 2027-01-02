// イシュー#1189: 本棚からの記事の作成 (50冊を超える時の確認・見えている並び順) と、本の引き出し (案内の字・著者名・0件のボタン)、
// 本棚ブロックのチェックに小さな説明を出さない事。1280 と 390 (タッチ) で流す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { canvas, getArtDraft, waitForArtDraft, editArtBlockForSetup, openArtSheet, closeArtSheet } from './helpers/art-editor.js';

const ART = 'private/publish/articles.json';
const T0 = '2026-11-01T00:00:00.000Z';
const asinOf = (i) => `B${String(i).padStart(9, '0')}`;
const LONG_AUTHOR = 'とても長い著者の名前の見本'.repeat(6);
// 題の並びと追加の順をずらし、著者は4人に寄せる (同じ値の本どうしの前後も見る)。1冊目は長い著者名・2冊目は著者なし
const BOOKS = Array.from({ length: 51 }, (_, k) => {
    const i = k + 1;
    return { asin: asinOf(i), title: `見本の本 ${String((i * 20) % 53).padStart(2, '0')}`, authors: i === 1 ? LONG_AUTHOR : i === 2 ? '' : `著者${i % 4}`, acquiredTime: 1700000000000 + ((i * 7) % 53) * 86400000, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1700000000000 };
});
const all = BOOKS.map((b) => b.asin);
const SHELVES = { s51: { name: '五十一冊の棚', books: all }, s50: { name: '五十冊の棚', books: all.slice(0, 50) }, s9: { name: '並びの棚', books: all.slice(0, 9).reverse() } };

async function boot(page, articles = []) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (path, d) => { hub.seq += 1; hub.files.set(path, { content: JSON.stringify(d), etag: `"v${hub.seq}"` }); };
    const lib = JSON.parse(hub.files.get('private/library.json').content);
    put('private/library.json', { ...lib, books: BOOKS, metadata: { ...lib.metadata, totalBooks: BOOKS.length } });
    put('private/bookshelves/all.json', { books: all });
    put('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }, ...Object.entries(SHELVES).map(([slug, s]) => ({ internalId: 'in-' + slug, slug, name: s.name, parent: 'fixall001' }))] });
    for (const [slug, s] of Object.entries(SHELVES)) put(`private/bookshelves/${slug}.json`, { books: s.books });
    put(ART, { articles: articles.map((a) => ({ slug: a.id, title: '記事' + a.id, status: 'draft', tags: [], createdAt: T0, updatedAt: T0, ...a })) });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { saved: () => JSON.parse(hub.files.get(ART).content).articles };
}
async function openShelf(page, slug) {
    await page.evaluate((s) => { location.hash = '#/bookshelf/' + s; }, slug);
    await expect(page.locator('#current-bookshelf-title')).toContainText(SHELVES[slug].name);
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
}
async function write(page) {
    await page.locator('#shelf-more').click();
    await page.locator('#shelf-more-menu [data-act="write"]').click();
}
const box = (page) => page.locator('.cfm-overlay');
const editor = (page) => page.locator('#art-edit-view');
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('#bookshelf .book-item')].map((e) => e.dataset.asin));
const itemsOf = async (page) => (await getArtDraft(page)).blocks[0].items.slice().sort((a, b) => a.order - b.order).map((i) => i.asin);
async function openBlock(page, id, blockId) {
    await page.evaluate((i) => { location.hash = '#/publish/' + i; }, id);
    await expect.poll(async () => (await getArtDraft(page))?.id).toBe(id);
    await expect(canvas(page).locator('.article > h1').first()).toBeVisible();
    await editArtBlockForSetup(page, blockId);
    await expect(editor(page)).toHaveAttribute('data-art-mode', 'form');
}

for (const w of [1280, 390]) {
    test.describe(`幅 ${w}`, () => {
        test.use({ viewport: { width: w, height: 800 }, hasTouch: w < 600 });

        test('51冊の本棚から作る時は確認が出て、キャンセルなら記事を作らない', async ({ page }) => {
            const { saved } = await boot(page);
            await openShelf(page, 's51');
            await write(page);
            await expect(box(page)).toContainText('まとめて追加');
            await expect(box(page)).toContainText('この本棚の51冊をまとめて追加します。よろしいですか？');
            await box(page).locator('.cfm-cancel').click();
            await expect(box(page)).toHaveCount(0);
            await expect(editor(page)).toBeHidden();
            expect(await getArtDraft(page)).toBeFalsy();
            expect(new URL(page.url()).hash).toBe('#/bookshelf/s51');
            expect(saved()).toEqual([]);
            // やめた後も、もう一度押せば作れる
            await write(page);
            await box(page).locator('.cfm-ok').click();
            await expect(editor(page)).toBeVisible();
            await waitForArtDraft(page);
            await expect.poll(async () => (await getArtDraft(page)).blocks[0]?.items.length).toBe(51);
            await expect.poll(() => saved().map((a) => a.blocks[0].items.length), { timeout: 20_000 }).toEqual([51]);
        });

        test('絞り込みで表示を減らした本棚から作る時も、確認の冊数と入る冊数が同じ (本棚の全部)', async ({ page }) => {
            const { saved } = await boot(page);
            await openShelf(page, 's51');
            await page.locator('#toggle-filter').click();
            await page.locator('#rating-seg .rseg[data-rating="5"]').click();
            await expect.poll(async () => (await shown(page)).length).toBeLessThan(10);
            expect((await shown(page)).length).toBeGreaterThan(0);
            await page.keyboard.press('Escape');
            await expect(page.locator('#filter-popover')).toBeHidden();
            await write(page);
            await expect(box(page)).toContainText('この本棚の');
            const said = Number((await box(page).innerText()).match(/この本棚の(\d+)冊/)[1]);
            await box(page).locator('.cfm-ok').click();
            await expect.poll(async () => (await getArtDraft(page))?.blocks[0]?.items.length, { timeout: 20_000 }).toBe(said);
            await expect.poll(() => saved().map((a) => a.blocks[0].items.length), { timeout: 20_000 }).toEqual([51]);
        });

        test('50冊の本棚から作る時は確認を出さない', async ({ page }) => {
            await boot(page);
            await openShelf(page, 's50');
            await write(page);
            await expect.poll(async () => (await getArtDraft(page))?.blocks[0]?.items.length, { timeout: 20_000 }).toBe(50);
            await expect(box(page)).toHaveCount(0);
        });

        for (const [order, flip] of [['title', false], ['title', true], ['authors', true], ['custom', false]]) {
            test(`本棚で見えている並び順のまま入る (${order}${flip ? '・向きを逆に' : ''})`, async ({ page }) => {
                await boot(page);
                await openShelf(page, 's9');
                await page.evaluate(([o, f]) => {
                    const sel = document.getElementById('sort-order');
                    sel.value = o; sel.dispatchEvent(new Event('change', { bubbles: true }));
                    if (f) document.getElementById('sort-direction').click();
                }, [order, flip]);
                const want = await shown(page);
                expect(want).toHaveLength(9);
                if (order !== 'custom') expect(want).not.toEqual(SHELVES.s9.books);
                await write(page);
                await expect.poll(async () => (await getArtDraft(page))?.blocks[0]?.items.length, { timeout: 20_000 }).toBe(9);
                expect(await itemsOf(page)).toEqual(want);
            });
        }

        test('検索で一部だけ見えている時も、本棚の全部を同じ並びで入れる', async ({ page }) => {
            await boot(page);
            await openShelf(page, 's9');
            await page.evaluate(() => { const sel = document.getElementById('sort-order'); sel.value = 'title'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
            const want = await shown(page);
            await page.evaluate(() => { const s = document.getElementById('search-input'); s.value = '著者3'; s.dispatchEvent(new Event('input', { bubbles: true })); });
            await expect.poll(async () => (await shown(page)).length).toBe(2);
            await write(page);
            await expect.poll(async () => (await getArtDraft(page))?.blocks[0]?.items.length, { timeout: 20_000 }).toBe(9);
            expect(await itemsOf(page)).toEqual(want);
        });

        test('引き出し: 案内の字・著者名・0件の［検索の字を消す］', async ({ page }) => {
            await boot(page, [{ id: 'artB', blocks: [{ id: 'bb', type: 'book', asin: asinOf(5), show: {} }] }]);
            await openBlock(page, 'artB', 'bb');
            await page.locator('.art-book-pick').first().click();
            const drawer = page.locator('#art-drawer');
            const hint = page.locator('#art-drawer-target-hint');
            await expect(drawer).toHaveClass(/is-open/);
            await expect(hint).toHaveText(`差し替える本: ${BOOKS[4].title}`);

            const row = (i) => page.locator(`#art-drawer-list .art-drawer-item[data-asin="${asinOf(i)}"]`);
            await expect(row(3).locator('.art-drawer-item-author')).toHaveText('著者3');
            await expect(row(2).locator('.art-drawer-item-author')).toHaveCount(0);
            const g = await row(1).evaluate((e) => {
                const t = e.querySelector('.art-drawer-item-title'), a = e.querySelector('.art-drawer-item-author');
                const [tr, ar, r] = [t, a, e].map((x) => x.getBoundingClientRect());
                return { under: ar.top >= tr.bottom - 0.5, left: Math.abs(ar.left - tr.left) < 0.5, inside: ar.right <= r.right && ar.bottom <= r.bottom, one: ar.height < 20, small: parseFloat(getComputedStyle(a).fontSize) < parseFloat(getComputedStyle(t).fontSize), dots: getComputedStyle(a).textOverflow === 'ellipsis' && a.scrollWidth > a.clientWidth };
            });
            expect(g).toEqual({ under: true, left: true, inside: true, one: true, small: true, dots: true });

            const search = page.locator('#art-drawer-search');
            await search.fill('zzz');
            const clear = page.locator('#art-drawer-clear');
            await expect(page.locator('.art-drawer-empty')).toContainText('条件に合う本がありません');
            await expect(clear).toHaveText('検索の字を消す');
            // 文の下の真ん中
            const c = await page.evaluate(() => { const [b, p, d] = ['#art-drawer-clear', '.art-drawer-empty p', '.art-drawer-empty'].map((q) => document.querySelector(q).getBoundingClientRect()); return [Math.round(b.left + b.width / 2 - d.left - d.width / 2), b.top >= p.bottom]; });
            expect(c).toEqual([0, true]);
            await clear.click();
            await expect(search).toHaveValue('');
            await expect(search).toBeFocused();
            await expect(page.locator('#art-drawer-list .art-drawer-item')).toHaveCount(51);
            await expect(clear).toHaveCount(0);
            await expect(drawer).toHaveClass(/is-open/);
        });

        test('引き出し: 本が未選択の本ブロックは「追加先: 本ブロック」', async ({ page }) => {
            await boot(page);
            await page.evaluate(() => { location.hash = '#/publish'; });
            await page.locator('#art-new').click();
            await waitForArtDraft(page);
            await canvas(page).locator('.art-cv-ins-btn').first().click();
            await page.locator('#art-add-sheet [data-block-type="book"]').click();
            await expect(page.locator('#art-drawer-target-hint')).toHaveText('追加先: 本ブロック');
        });

        test('本棚ブロックのチェックに合わせても、押しても、本を外した後も、小さな説明を出さない', async ({ page }) => {
            const items = all.slice(0, 4).map((asin, i) => ({ id: 'i' + i, blockId: 'sh', asin, order: i, show: { shortMemo: false, rating: false }, addedAt: 1 }));
            await boot(page, [{ id: 'artS', blocks: [{ id: 'sh', type: 'shelf', shelfId: 'in-s9', items }] }]);
            await openBlock(page, 'artS', 'sh');
            await openArtSheet(page);
            await closeArtSheet(page);
            const ck = page.locator('.art-fs-row').nth(1).locator('.art-fs-ck[data-show-key="rating"]');
            const none = async () => { await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0); await expect(page.getByText('評価を表示する')).toHaveCount(0); };
            await expect(ck).toHaveAttribute('aria-label', `評価：${BOOKS[1].title}`);
            await ck.hover(); await none();
            await ck.focus(); await none();
            if (w < 600) await ck.tap(); else await ck.click();
            await expect(ck).toHaveAttribute('aria-checked', 'true');
            await none();
            await page.locator('.art-fs-more').first().click();
            await page.locator('#art-item-menu [data-item-act="remove"]').click();
            await expect(page.locator('.art-fs-row')).toHaveCount(3);
            await none();
        });
    });
}
