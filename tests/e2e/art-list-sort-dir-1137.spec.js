// イシュー#1137: 記事の一覧の並び順は「更新日・作成日・タイトル」の3つで、向きは別のボタン1つで選ぶ。
// 字と矢印は本棚の並び順 (#sort-direction) と同じ。向きは並び順ごとにこの端末が覚える。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { artListOptionValue, toggleArtListByTag } from './helpers/art-list.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const mk = (id, title, created, updated, tags) => ({
    id, slug: id, publicId: null, title, tags, blocks: [{ id: 'b' + id, type: 'text', markdown: '本文' }],
    theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
    published: false, createdAt: BASE + created * 1000, updatedAt: BASE + updated * 1000, lastBuiltAt: null
});
// c と d は、タイトルも日時も同じ (どの並びでも、保存の順の c → d のまま)
const ARTICLES = () => [mk('a', '記事2', 3, 11, ['旅']), mk('b', '記事10', 1, 13, ['旅', '本']), mk('c', 'あさ', 2, 12, ['本']), mk('d', 'あさ', 2, 12, [])];
const ORDERS = [
    { sort: 'updated', name: '更新日', start: ['新しい順', 'bcda'], other: ['古い順', 'acdb'] },
    { sort: 'created', name: '作成日', start: ['新しい順', 'acdb'], other: ['古い順', 'bcda'] },
    { sort: 'title', name: 'タイトル', start: ['昇順（A→Z）', 'cdab'], other: ['降順（Z→A）', 'bacd'] }
];

const sheet = (page) => page.locator('#art-list-sheet');
const dir = (page) => page.locator('#art-list-dir');
const option = (page, sort) => sheet(page).locator(`.art-ls-item[data-sort="${sort}"]`);
const ids = (page) => page.locator('#art-list .pp-card').evaluateAll((els) => els.map((el) => el.dataset.id).join(''));
async function openList(page) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-list .pp-card')).toHaveCount(4);
}
async function openSheet(page) {
    await page.locator('#art-list-sort-btn').click();
    await expect(sheet(page)).toBeVisible();
}
async function boot(page, { width = 390, saved = {} } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    hub.files.set('private/publish/articles.json', { content: JSON.stringify({ articles: ARTICLES() }), etag: '"sort1137"' });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false, target: 'hub' });
    await mockHubForTest(page, hub);
    await page.goto('index.html');
    await page.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, saved);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await openList(page);
    return hub;
}
async function expectSort(page, { name }, [label, order]) {
    await expect.poll(() => ids(page)).toBe(order);
    await expect(page.locator('#art-list-meta-sort')).toHaveText(`${name}：${label}`);
    await expect(dir(page)).toHaveText(label);
    await expect(dir(page)).toHaveAccessibleName(`${name}の向き：${label}`);
}

test.describe('記事の一覧の並び順の向き (イシュー#1137)', () => {
    test('① 3つの並び順×2つの向き。向きは並び順ごとに覚え、項目を替えて戻っても、読み直した後も残る', async ({ page }) => {
        const hub = await boot(page);
        const before = hub.files.get('private/publish/articles.json').content;
        await openSheet(page);
        await expect(sheet(page).locator('.art-ls-item[data-sort] .art-ls-name')).toHaveText(['更新日', '作成日', 'タイトル']);
        for (const o of ORDERS) {
            await option(page, o.sort).click();
            await expectSort(page, o, o.start);
            await dir(page).click();
            await expectSort(page, o, o.other);
            await expect(option(page, o.sort)).toHaveAttribute('aria-checked', 'true'); // 向きを変えても、選んだ項目は変わらない
        }
        await option(page, 'created').click();
        await expectSort(page, ORDERS[1], ORDERS[1].other);
        await dir(page).click();
        await expectSort(page, ORDERS[1], ORDERS[1].start); // 作成日だけを戻す。ほかの2つは選んだ向きのまま
        await option(page, 'title').click();
        await expectSort(page, ORDERS[2], ORDERS[2].other);

        await page.reload();
        await waitForHubStartupForTest(page);
        await openList(page);
        expect(await artListOptionValue(page, 'sort')).toBe('title');
        await openSheet(page);
        await expectSort(page, ORDERS[2], ORDERS[2].other);
        await option(page, 'updated').click();
        await expectSort(page, ORDERS[0], ORDERS[0].other);
        await option(page, 'created').click();
        await expectSort(page, ORDERS[1], ORDERS[1].start);
        expect(hub.files.get('private/publish/articles.json').content).toBe(before); // 記事のデータには何も足さない
    });

    for (const o of ORDERS) {
        test(`② 向きを覚えていない前の版の保存 (${o.name}) から開くと、今までと同じ並び`, async ({ page }) => {
            await boot(page, { saved: { bookshelf_art_list_sort: o.sort } });
            expect(await artListOptionValue(page, 'sort')).toBe(o.sort);
            await openSheet(page);
            await expectSort(page, o, o.start);
        });
    }

    test('③ 向きの控えが壊れている・知らない値の時は、始まりの向き。並び順は引き継ぐ', async ({ page }) => {
        await boot(page, { saved: { bookshelf_art_list_sort: 'title', bookshelf_art_list_sort_dirs: '{"title":"up","updated":"asc"}' } });
        await openSheet(page);
        await expectSort(page, ORDERS[2], ORDERS[2].start);
        await option(page, 'updated').click();
        await expectSort(page, ORDERS[0], ORDERS[0].other);
        await page.evaluate(() => localStorage.setItem('bookshelf_art_list_sort_dirs', '{壊れた'));
        await page.reload();
        await waitForHubStartupForTest(page);
        await openList(page);
        await openSheet(page);
        await expectSort(page, ORDERS[0], ORDERS[0].start);
    });

    test('④ タグごとに分けた時も、段の中で向きが効く。描き直しても順は変わらない', async ({ page }) => {
        await boot(page, { saved: { bookshelf_art_list_sort: 'title' } });
        await toggleArtListByTag(page);
        await expect.poll(() => ids(page)).toBe('cbabd'); // 本: c b・旅: a b・タグ無し: d
        await openSheet(page);
        await dir(page).click();
        await expect.poll(() => ids(page)).toBe('babcd'); // 旅: b a・本: b c・タグ無し: d
        for (const f of ['unpushed', 'all', 'unpushed']) { // 絞り込みを替えるたびに一覧を描き直す (4件とも未push)
            await sheet(page).locator(`.art-ls-item[data-filter="${f}"]`).click();
            await expect(sheet(page).locator(`.art-ls-item[data-filter="${f}"]`)).toHaveAttribute('aria-checked', 'true');
            expect(await ids(page)).toBe('babcd');
        }
    });

    test('⑤ キーだけで並び順と向きを選べる。向きのボタンは並び順の3つの次に在り、押した後もフォーカスが残る', async ({ page, browserName }) => {
        await boot(page, { width: 1280 });
        await openSheet(page);
        await option(page, 'title').focus();
        await page.keyboard.press('Enter');
        await expectSort(page, ORDERS[2], ORDERS[2].start);
        await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
        await expect(dir(page)).toBeFocused();
        await page.keyboard.press('Enter');
        await expectSort(page, ORDERS[2], ORDERS[2].other);
        await expect(dir(page)).toBeFocused();
        await page.keyboard.press('Space');
        await expectSort(page, ORDERS[2], ORDERS[2].start);
        await expect(dir(page)).toBeFocused();
    });

    for (const width of [320, 360, 390, 1280]) {
        test(`⑥ 幅${width}: 向きのボタンは選んだ行の中央・件数と同じ右端で、押せる高さ44。件数の行は絞っても1行`, async ({ page }) => {
            await boot(page, { width });
            await openSheet(page);
            await page.evaluate(() => document.fonts.ready);
            const metaLine = () => page.locator('#art-list-meta-sort').evaluate((el) => {
                const r = document.createRange(); r.selectNodeContents(el);
                return { lines: new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size, over: document.documentElement.scrollWidth - innerWidth };
            });
            for (const o of ORDERS) {
                await option(page, o.sort).click();
                for (let i = 0; i < 2; i++) {
                    await dir(page).click();
                    const m = await page.evaluate((sort) => {
                        const b = (e) => e.getBoundingClientRect(), d = document.getElementById('art-list-dir'), q = b(d);
                        const row = document.querySelector(`#art-list-sheet [data-sort="${sort}"]`), c = b(row), n = b(document.querySelector('#art-list-sheet [data-filter="all"] .art-ls-n'));
                        const name = document.createRange(); name.selectNodeContents(row.querySelector('.art-ls-name'));
                        const x = q.left + q.width / 2, y = q.top + q.height / 2;
                        return { mid: y - (c.top + c.height / 2), right: q.right - n.right, gap: q.left - b(name).right, hit: [-21.5, 21.5].every((v) => d.contains(document.elementFromPoint(x, y + v))), wide: q.width };
                    }, o.sort);
                    expect(Math.abs(m.mid), o.sort).toBeLessThanOrEqual(0.5);
                    expect(Math.abs(m.right), o.sort).toBeLessThanOrEqual(0.5);
                    expect(m.gap, o.sort).toBeGreaterThanOrEqual(8);
                    expect(m.wide, o.sort).toBeGreaterThanOrEqual(44);
                    expect(m.hit, o.sort).toBe(true);
                    expect(await metaLine(), o.sort).toEqual({ lines: 1, over: 0 });
                }
            }
            await sheet(page).locator('.art-ls-item[data-filter="unpushed"]').click();
            await expect(page.locator('#art-list-count')).toBeVisible();
            expect(await metaLine()).toEqual({ lines: 1, over: 0 });
        });
    }
});
