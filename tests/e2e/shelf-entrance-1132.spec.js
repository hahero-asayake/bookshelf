// イシュー#1132: 本が出てくる動きと、「最新のデータを確認中」の行 (設計書24 K-5 の目28・N11)。chromium と webkit (iPhone 相当) の両方で流す。
//   動き … 本棚を開いた時に新しく置く本だけ。表示・並び順・向き・絞り込みを替えた時、ホームから戻った時は0
//   行   … 画面の頭のすぐ下へ重なり、出る前・出ている時・消えた後で、下の物の位置が変わらない
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';

const makeBooks = (n) => Array.from({ length: n }, (_, i) => ({
    asin: `B0EN${String(i).padStart(6, '0')}`, title: `見本の本 ${(i * 7) % n}`, authors: i % 10 === 4 && i < 60 ? '霧島 透' : `著者 ${i % 17}`,
    acquiredTime: 1700000000000 - i * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
async function boot(page, { width = 1280, n = 60 } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const books = makeBooks(n);
    await bootWithPluginStore(page, { books, files: {
        'private/bookshelves.json': JSON.stringify({ bookshelves: [
            { internalId: 'enall001', slug: 'all', name: 'すべて', isSpecial: true }, { internalId: 'en1132s1', slug: 'shelf-a', name: '見本の本棚' }] }),
        'private/bookshelves/shelf-a.json': JSON.stringify({ books: books.slice(0, 40).map((b) => b.asin) }),
    } });
    // 立ち上げ直後の webkit は描画のコマが進まず、動きが5秒たっても終わらない。続けて描かれるようになってから始める (イシュー#1154)
    await page.evaluate(async () => { for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r)); });
}
const cards = (page) => page.locator('#bookshelf > .book-item');
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);
const openAll = async (page) => { await go(page, '#/bookshelf/all'); await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/); };
// act の間と、その後の20コマに、出てくる動きが付いた本の数 (画面の外の本も数える)
async function moved(page, act) {
    await page.evaluate(() => {
        const seen = new Set();
        const look = () => { document.getElementById('bookshelf').getAnimations({ subtree: true }).forEach((a) => { if (a.animationName === 'fadeInUp') seen.add(a.effect.target); }); };
        window.__look = { seen, on: true, frames: 0 };
        const tick = () => { if (!window.__look.on) return; look(); window.__look.frames++; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
    });
    await act();
    return page.evaluate(async () => {
        const from = window.__look.frames;
        while (window.__look.frames < from + 20) await new Promise((r) => requestAnimationFrame(r));
        window.__look.on = false;
        return window.__look.seen.size;
    });
}
const still = (page) => expect.poll(() => page.evaluate(() => document.getElementById('bookshelf').getAnimations({ subtree: true }).length)).toBe(0);

test('表示・並び順・向き・絞り込みを替えても、本が出てくる動きは付かない', async ({ page }) => {
    await boot(page);
    await openAll(page);
    await expect(cards(page)).toHaveCount(60);
    await still(page);
    await page.locator('#toggle-display').click();
    for (const view of ['list', 'images', 'covers']) {
        expect(await moved(page, async () => {
            await page.locator(`#view-seg [data-view="${view}"]`).click();
            await expect(page.locator('#bookshelf')).toHaveClass(new RegExp(`view-${view}\\b`));
        }), `表示を ${view} へ`).toBe(0);
    }
    for (const order of ['title', 'custom', 'authors', 'acquiredTime']) {
        expect(await moved(page, () => page.locator('#sort-order').selectOption(order)), `並び順を ${order} へ`).toBe(0);
    }
    expect(await moved(page, () => page.locator('#sort-direction').click()), '向き').toBe(0);
    expect(await moved(page, () => page.locator('#cover-size').selectOption('large')), '表紙の大きさ').toBe(0);
    await page.keyboard.press('Escape');
    await page.locator('#toggle-search').click();
    expect(await moved(page, async () => { await page.locator('#search-input').fill('霧島'); await expect(cards(page)).toHaveCount(6); }), '絞る').toBe(0);
    await page.keyboard.press('Escape');
    expect(await moved(page, async () => { await page.locator('#shelf-cond .sc-all').click(); await expect(cards(page)).toHaveCount(60); }), '絞りを外す').toBe(0);
});

test('本棚を開いた時は、新しく置く本に1回だけ動きが付く。ホームから戻った時は付かない', async ({ page }) => {
    await boot(page);
    await go(page, '#/bookshelf/shelf-a');
    await expect(cards(page)).toHaveCount(40);
    await still(page);
    // 40冊の本棚から60冊の「すべて」へ＝増えた20冊だけ
    expect(await moved(page, async () => { await openAll(page); await expect(cards(page)).toHaveCount(60); }), 'すべての本を開く').toBe(20);
    await still(page);
    expect(await moved(page, async () => {
        await go(page, '#/');
        await expect(page.locator('body')).toHaveClass(/app-view-main/);
        await openAll(page);
    }), 'ホームへ行って戻る').toBe(0);
});

test('開いた直後に並び順を替えると、動きは付かない。段階描画の残りも、置いた時の扱いのまま', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page, { n: 900 });
    await go(page, '#/bookshelf/shelf-a');
    await expect(cards(page)).toHaveCount(40);
    const plain = () => page.evaluate(() => document.querySelectorAll('#bookshelf > .book-item:not(.bk-settled)').length);
    await openAll(page);
    await expect(cards(page)).toHaveCount(900);
    expect(await plain(), '開いた時に新しく置いた本 (後から足した残りも)').toBe(860);
    await page.locator('#toggle-display').click();
    await page.locator('#sort-order').selectOption('title');
    await expect(cards(page)).toHaveCount(900);
    expect(await plain(), '並び順を替えた後').toBe(0);
    await page.locator('#view-seg [data-view="list"]').click();
    await expect(cards(page)).toHaveCount(900);
    expect(await plain(), '表示を替えた後').toBe(0);
});

test('動きを減らす設定の時は、本棚を開いても動きが付かず、本は見えている', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await boot(page);
    await go(page, '#/bookshelf/shelf-a');
    await expect(cards(page)).toHaveCount(40);
    expect(await moved(page, async () => { await openAll(page); await expect(cards(page)).toHaveCount(60); })).toBe(0);
    expect(await cards(page).evaluateAll((l) => l.filter((e) => getComputedStyle(e).opacity !== '1').length)).toBe(0);
});

// ===== 「最新のデータを確認中」の行 =====
const row = (page) => page.locator('#app-status-bar > .status-checking');
// 開き直して、保存先の返事を止める。確認中の行が出たまま、画面は使える。返す関数を呼ぶと返事が届く
async function reloadHeld(page, { fail = false } = {}) {
    let release, failing = fail;
    const gate = new Promise((ok) => { release = ok; });
    await page.route(`${PLUGIN_STORE_HUB}/**`, async (route) => {
        await gate;
        try { await (failing ? route.abort('internetdisconnected') : route.fallback()); } catch (_) { /* 閉じた後に届いた物 */ }
    });
    await page.reload();
    await expect(row(page)).toBeVisible();
    await expect(page.locator('#loading')).toBeHidden();
    return { release, heal: () => { failing = false; } };
}
// 画面の頭と、その下の初めの物の上端・画面の中での位置
const places = (page) => page.evaluate(() => {
    const shelf = document.body.classList.contains('app-view-bookshelf');
    const top = (e) => e && +e.getBoundingClientRect().top.toFixed(2);
    const head = document.querySelector(shelf ? '.bookshelf-view-header' : '.dashboard-toolbar');
    return { head: top(head), headBottom: +head.getBoundingClientRect().bottom.toFixed(2),
        first: top(document.querySelector(shelf ? '#bookshelf > .book-item' : '.dashboard-grid')), scroll: document.getElementById(shelf ? 'view-bookshelf' : 'view-main').scrollTop };
});
const rowTop = (page) => row(page).evaluate((e) => +e.getBoundingClientRect().top.toFixed(2));

for (const width of [390, 1280]) {
    for (const where of ['本棚', '条件の帯が出ている本棚', 'ホーム']) {
        test(`幅${width}・${where}：確認中の行は頭のすぐ下に重なり、出る前・出ている時・消えた後の位置の差は0`, async ({ page }) => {
            await boot(page, { width });
            const show = async () => {
                if (where === 'ホーム') { await expect(page.locator('body')).toHaveClass(/app-view-main/); return; }
                await openAll(page);
                await expect(cards(page).first()).toBeVisible();
                if (where !== '本棚') {
                    if (!(await page.locator('#search-input').isVisible())) await page.locator('#toggle-search').click();
                    await page.locator('#search-input').fill('見本');
                    await page.keyboard.press('Escape');
                    await expect(page.locator('#shelf-cond')).toBeVisible();
                }
                await still(page);
            };
            await show();
            await expect(row(page)).toHaveCount(0);
            const before = await places(page);
            const { release } = await reloadHeld(page);
            await show();
            const during = await places(page);
            expect(during, '出る前と、出ている時').toEqual(before);
            await expect.poll(() => rowTop(page), { message: '行の上端は、頭の下端' }).toBe(during.headBottom);
            if (where !== 'ホーム') {
                // 重なっている所を押しても、下の本に届く
                const hit = await row(page).evaluate((e) => { const q = e.getBoundingClientRect(); return !!document.elementFromPoint(q.left + 60, q.bottom - 2)?.closest('#view-bookshelf'); });
                expect(hit, '行は押す物を奪わない').toBe(true);
            }
            release();
            await expect(row(page)).toHaveCount(0);
            await still(page);
            expect(await places(page), '出ている時と、消えた後').toEqual(during);
        });
    }
}

test('確認中の行は、本棚とホームを行き来しても、帯が出入りしても、頭のすぐ下に付いてくる', async ({ page }) => {
    await boot(page, { width: 390 });
    const { release } = await reloadHeld(page);
    const fits = async (label) => expect.poll(async () => (await rowTop(page)) - (await places(page)).headBottom, { message: label }).toBe(0);
    await fits('ホーム');
    await openAll(page);
    await fits('本棚へ移った後');
    await page.locator('#toggle-search').click();
    await page.locator('#search-input').fill('見本');
    await expect(page.locator('#shelf-cond')).toBeVisible();
    await fits('条件の帯が出た後');
    // 面は行より前に出る
    const over = await page.locator('#search-input').evaluate((e) => { const q = e.getBoundingClientRect(); return document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2) === e; });
    expect(over).toBe(true);
    await page.keyboard.press('Escape');
    await go(page, '#/');
    await expect(page.locator('body')).toHaveClass(/app-view-main/);
    await fits('ホームへ戻った後');
    // ホームの頭は送ると上へ抜ける＝行は画面の上端で止まる
    await page.evaluate(() => { document.getElementById('dashboard').style.minHeight = '3000px'; document.getElementById('view-main').scrollTop = 600; });
    await expect.poll(async () => (await rowTop(page)) - await page.evaluate(() => document.getElementById('view-main').getBoundingClientRect().top)).toBe(0);
    release();
    await expect(row(page)).toHaveCount(0);
});

test('読み込みに失敗した行は、これまでどおり画面の上に出て、押せる', async ({ page }) => {
    await boot(page, { width: 390 });
    const { release, heal } = await reloadHeld(page, { fail: true });
    release();
    const failed = page.locator('#app-status-bar > [data-load-failure]');
    await expect(failed).toBeVisible({ timeout: 20_000 });
    await expect(row(page)).toHaveCount(0);
    const gap = await failed.evaluate((e) => document.getElementById('view-main').getBoundingClientRect().top - e.getBoundingClientRect().bottom);
    expect(Math.abs(gap), '行の下から画面が始まる').toBeLessThan(1);
    heal();
    await failed.locator('.status-btn').click();
    await expect(failed).toHaveCount(0, { timeout: 20_000 });
});
