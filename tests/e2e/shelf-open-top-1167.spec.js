// イシュー#1167: 本棚を開いた時の位置。一覧の入れ物は全部の本棚で1つなので、何もしないと前の本棚で送った量のまま次の本棚が出る。
//   利用者が開いた時 (左の列・⌘K・ホーム) … 1冊目から
//   「戻る」「進む」で別の本棚へ着いた時   … その本棚を離れた時に見えていた所
//   本の詳細・ホームから戻った時           … 動かさない
// 位置は送った数 (scrollTop) でなく、頭のすぐ下に見えている本と、その画面の上の高さで、離れる前と比べる
// (画面の外の本の高さは見積もりで、描かれた時に替わる。上の本の高さが替わると、同じ所を見ていても送った数は変わる)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { openCommandPalette, openDrawer, navigateHome } from './helpers/nav.js';

const BOOKS = Array.from({ length: 80 }, (_, i) => ({
    asin: `B0OT${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: i % 10 === 4 ? '霧島 透' : `著者 ${i % 7}`,
    acquiredTime: 1700000000000 - i * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const ALL = 'すべて', A = '18冊の本棚', B = '40冊の本棚';
const SIZE = { [ALL]: 80, [A]: 18, [B]: 40 };
const narrow = (page) => page.viewportSize().width < 700;
const cards = (page) => page.locator('#bookshelf > .book-item');

async function boot(page, width) {
    await page.setViewportSize({ width, height: 844 });
    await bootWithPluginStore(page, { books: BOOKS, files: {
        'private/bookshelves.json': JSON.stringify({ bookshelves: [
            { internalId: 'ot1167all', slug: 'all', name: ALL, isSpecial: true },
            { internalId: 'ot1167a', slug: 'shelf-a', name: A }, { internalId: 'ot1167b', slug: 'shelf-b', name: B }] }),
        'private/bookshelves/shelf-a.json': JSON.stringify({ books: BOOKS.slice(0, 18).map((b) => b.asin) }),
        'private/bookshelves/shelf-b.json': JSON.stringify({ books: BOOKS.slice(20, 60).map((b) => b.asin) }),
    } });
    // 立ち上げ直後の webkit は描画のコマが進まない。続けて描かれるようになってから始める (イシュー#1154)
    await page.evaluate(async () => { for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r)); });
}
async function arrived(page, name) {
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('#current-bookshelf-title')).toHaveText(name);
    await expect(cards(page)).toHaveCount(SIZE[name]);
    await settled(page);
}
// 本の出てくる動きと、位置の合わせ直しが終わるまで待つ
const settled = (page) => page.evaluate(async () => {
    const sc = document.getElementById('view-bookshelf');
    const moving = () => document.getElementById('bookshelf').getAnimations({ subtree: true }).some((a) => a.playState === 'running');
    let still = 0, last = null;
    for (let i = 0; i < 300 && still < 15; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = `${sc.scrollTop}/${sc.scrollHeight}`;
        still = now === last && !sc.style.overflowAnchor && !moving() ? still + 1 : 0;
        last = now;
    }
});
const OPEN = {
    async 左の列(page, name) {
        if (narrow(page)) await openDrawer(page);
        await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: name }).first().click();
        if (narrow(page)) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
    },
    async '⌘K'(page, name) {
        await openCommandPalette(page);
        await page.locator('#cmdk-input').fill(name);
        await expect(page.locator('#command-palette .cmdk-item').first()).toContainText(name);
        await page.keyboard.press('Enter');
    },
    async ホーム(page, name) {
        await goHome(page);
        const card = page.locator('.bookshelf-preview', { hasText: name }).first();
        await card.scrollIntoViewIfNeeded();
        await card.click();
    },
};
async function open(page, name, by = '左の列') { await OPEN[by](page, name); await arrived(page, name); }
async function goHome(page) {
    if (narrow(page)) await navigateHome(page);
    else await page.locator('.sidebar-brand').click();
    await expect(page.locator('body')).toHaveClass(/app-view-main/);
}
async function back(page, name) { await page.goBack(); await arrived(page, name); }
async function forward(page, name) { await page.goForward(); await arrived(page, name); }

// 途中まで送り、その時に頭のすぐ下に見えている本と高さを返す
async function scrollTo(page, top) {
    await page.evaluate((t) => { document.getElementById('view-bookshelf').scrollTop = t; }, top);
    await settled(page);
    const s = await seen(page);
    expect(s.asin, '1冊目が隠れる所まで送れている').not.toBe(BOOKS[0].asin);
    return s;
}
const seen = (page) => page.evaluate(() => {
    const base = document.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom;
    const el = [...document.querySelectorAll('#bookshelf > .book-item')].find((e) => e.getBoundingClientRect().bottom > base + 1);
    return { asin: el.dataset.asin, y: el.getBoundingClientRect().top };
});
async function expectSame(page, before, what) {
    const now = await seen(page);
    expect(now.asin, `${what}: 見えている本`).toBe(before.asin);
    expect(Math.abs(now.y - before.y), `${what}: 画面の上の高さの差`).toBeLessThanOrEqual(1);
}
// 1冊目が、頭に隠れずに画面の中に在る
async function expectTop(page, what) {
    const r = await page.evaluate(() => {
        const q = document.querySelector('#bookshelf > .book-item').getBoundingClientRect();
        return { top: q.top, head: document.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom, bottom: window.innerHeight };
    });
    expect(r.top, `${what}: 1冊目の上端は頭より下`).toBeGreaterThanOrEqual(r.head - 1);
    expect(r.top, `${what}: 1冊目の上端は画面の中`).toBeLessThan(r.bottom - 60);
}

for (const width of [390, 1280]) {
    test.describe(`本棚を開いた時の位置 幅${width}`, () => {
        test.use({ hasTouch: width === 390 });

        for (const by of Object.keys(OPEN)) {
            test(`${by}から開くと、1冊目から出る`, async ({ page }) => {
                await boot(page, width);
                await open(page, ALL);
                await scrollTo(page, 1200);
                await open(page, A, by);
                await expectTop(page, `${by} → ${A}`);
                // 開いた事のある本棚を、もう1回自分で開いた時も1冊目から
                await scrollTo(page, 600);
                await open(page, ALL, by);
                await expectTop(page, `${by} → ${ALL}`);
            });
        }

        test('本棚をのぞいてすぐ「戻る」と、前に見ていた所へ着く。のぞいた先を送ってからでも同じ', async ({ page }) => {
            await boot(page, width);
            await open(page, ALL);
            const all = await scrollTo(page, 1100);
            await open(page, A);
            await back(page, ALL);
            await expectSame(page, all, 'すぐ戻る');
            await open(page, A);
            const a = await scrollTo(page, 500);
            await back(page, ALL);
            await expectSame(page, all, '送ってから戻る');
            await forward(page, A);
            await expectSame(page, a, '進む');
        });

        test('本棚A → 本棚B →「戻る」→「進む」で、それぞれ離れた時の所へ着く', async ({ page }) => {
            await boot(page, width);
            await open(page, A);
            const a = await scrollTo(page, 500);
            await open(page, B);
            const b = await scrollTo(page, 1300);
            await back(page, A);
            await expectSame(page, a, '戻って A');
            await forward(page, B);
            await expectSame(page, b, '進んで B');
        });

        test('本の詳細とホームから「戻る」と、前に見ていた所のまま', async ({ page }) => {
            await boot(page, width);
            await open(page, B);
            const at = await scrollTo(page, 700);
            await page.locator(`#bookshelf > .book-item[data-asin="${at.asin}"]`).evaluate((e) => e.nextElementSibling.nextElementSibling.nextElementSibling.dataset.asin)
                .then((asin) => page.locator(`#bookshelf > .book-item[data-asin="${asin}"]`).click());
            await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
            await back(page, B);
            await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
            await settled(page);
            await expectSame(page, at, '本の詳細から');
            await goHome(page);
            await back(page, B);
            await expectSame(page, at, 'ホームから');
        });

        test('本の詳細を開いたまま別の本棚へ移り、「戻る」を2回押しても、前に見ていた所へ着く', async ({ page }) => {
            await boot(page, width);
            await open(page, A);
            const a = await scrollTo(page, 500);
            await page.locator(`#bookshelf > .book-item[data-asin="${a.asin}"] ~ .book-item`).nth(2).click();
            await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
            await settled(page);
            await open(page, B);
            await expectTop(page, '詳細を開いたまま B');
            await scrollTo(page, 1300);
            await back(page, A); // 本の詳細の段
            await back(page, A);
            await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
            await settled(page);
            await expectSame(page, a, '2回戻って A');
        });

        for (const [name, after] of [['すぐ', 1], ['少し経ってから', 14]]) {
            test(`「戻る」の後に人が送ると、送った先から動かない（${name}）`, async ({ page }) => {
                await boot(page, width);
                await open(page, ALL);
                await scrollTo(page, 1700);
                await open(page, A);
                const r = await page.evaluate(async ({ after, touch }) => {
                    const sc = document.getElementById('view-bookshelf'), list = document.getElementById('bookshelf');
                    const frame = () => new Promise((ok) => requestAnimationFrame(ok));
                    history.back();
                    for (let i = 0; i < 300 && list.children.length !== 80; i++) await frame();
                    for (let i = 0; i < after; i++) await frame();
                    const anims = list.getAnimations({ subtree: true }).filter((a) => a.animationName === 'fadeInUp').length;
                    sc.dispatchEvent(new Event(touch ? 'touchstart' : 'wheel', { bubbles: true }));
                    sc.scrollTop = 300; // 人が送った先
                    const base = document.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom;
                    const el = [...list.children].find((e) => e.getBoundingClientRect().bottom > base + 1), y = el.getBoundingClientRect().top;
                    let moved = 0;
                    for (let i = 0; i < 50; i++) { await frame(); moved = Math.max(moved, Math.abs(el.getBoundingClientRect().top - y)); }
                    return { books: list.children.length, anims, moved, left: sc.style.overflowAnchor };
                }, { after, touch: width === 390 });
                expect([r.books, r.anims, r.left], '冊数・動いている本・残った止め').toEqual([80, 0, '']);
                expect(r.moved, '送った先の本が画面の上で動いた px').toBeLessThanOrEqual(0.5);
            });
        }

        test('戻る先の本が減っていた時は、届く所で止まる', async ({ page }) => {
            await boot(page, width);
            await page.evaluate(() => window.bookshelf.pluginAPI.forPlugin('test-hide').registerBookFilter((books) => (window.__few ? books.slice(0, 12) : books)));
            await open(page, B);
            await scrollTo(page, 2500);
            await open(page, A);
            await page.evaluate(() => { window.__few = true; });
            await page.goBack();
            await expect(page.locator('#current-bookshelf-title')).toHaveText(B);
            await expect(cards(page)).toHaveCount(12);
            await settled(page);
            await expect(cards(page).last()).toBeInViewport();
            expect(await page.evaluate(() => document.getElementById('view-bookshelf').style.overflowAnchor)).toBe('');
        });

        test('絞り込みの帯が出ている時・選択の途中で本棚を替えても、帯は画面の中に在り、1冊目から出る', async ({ page }) => {
            await boot(page, width);
            await open(page, ALL);
            const all = await scrollTo(page, 1100);
            // 選択の途中
            await page.locator('#toggle-select-mode').click();
            await page.locator(`#bookshelf > .book-item[data-asin="${all.asin}"] ~ .book-item`).nth(2).click({ position: { x: 40, y: 60 } });
            await expect(page.locator('#bulk-bar')).toBeInViewport({ ratio: 1 });
            await open(page, A);
            await expectTop(page, '選択の途中');
            await expect(page.locator('#bulk-bar')).toBeInViewport({ ratio: 1 });
            await page.locator('#bulk-end').click();
            await expect(page.locator('#bulk-bar')).toBeHidden();
            // 帯が出ている時。条件は本棚を替えると外れる (今までどおり)。移った先で絞ると、帯はまた画面の中に出る
            const narrowBy = async (n) => {
                const input = page.locator('#search-input');
                if (!(await input.isVisible())) await page.locator('#toggle-search').click();
                await input.fill('著者');
                await expect(cards(page)).toHaveCount(n);
                await page.keyboard.press('Escape');
                await settled(page);
                await expect(page.locator('#shelf-cond')).toBeInViewport({ ratio: 1 });
            };
            await open(page, B);
            await scrollTo(page, 900);
            await narrowBy(36);
            await scrollTo(page, 900);
            await open(page, A);
            await expectTop(page, '帯が出ている時');
            await expect(page.locator('#shelf-cond')).toBeHidden();
            await scrollTo(page, 400);
            await narrowBy(16);
        });
    });
}
