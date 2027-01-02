// イシュー#1129: 0冊の本棚 (設計書24 K-4・候96・目46)。蔵書が0冊・自分の本棚が0冊・自動の本棚が0冊・絞り込みで0件の4通りを、
// スマホとパソコン・明るい配色と暗い配色で見る。SHOT_DIR を渡すと画面を撮る。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { openDrawer } from './helpers/nav.js';

const SHELVES = [
    { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
    { internalId: 'es1129a', slug: 'novel', name: '小説', parent: 'psall001' },
];
const files = { 'private/bookshelves.json': JSON.stringify({ bookshelves: SHELVES }), 'private/bookshelves/novel.json': JSON.stringify({ books: [] }) };
const NOTE = '本の追加が必要です';
const note = (page) => page.locator('#shelf-empty-note');
const empty = (page) => page.locator('#bookshelf .bookshelf-empty');
const buttons = (page) => empty(page).locator('.btn');
const TOOLS = { 'toggle-search': '#search-popover', 'toggle-filter': '#filter-popover', 'toggle-select-mode': '#bulk-bar' };

async function openShelf(page, id) {
    const narrow = page.viewportSize().width <= 900;
    if (narrow) await openDrawer(page);
    const node = page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${id}"]`);
    if (!(await node.isVisible())) await page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="all"] .tree-toggle').click();
    await node.locator('.bsr-label').click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    if (narrow) { await expect(page.locator('body')).not.toHaveClass(/drawer-open/); await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport(); }
}
// 3つのボタンが押せない形で、押しても何も出ない。表示は使える
async function expectLocked(page, reasonId) {
    await expectReadable(page);
    for (const [id, face] of Object.entries(TOOLS)) {
        const b = page.locator(`#${id}`);
        await expect(b).toHaveAttribute('aria-disabled', 'true');
        await expect(b).toHaveAttribute('aria-describedby', reasonId);
        await expect(b).toHaveCSS('opacity', '0.45');
        await b.click({ force: true });
        await expect(page.locator(face)).toBeHidden();
    }
    await expect(page.locator(`#${reasonId}`)).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/select-mode/);
    await page.locator('#toggle-display').click();
    await expect(page.locator('#display-popover')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#display-popover')).toBeHidden();
}
async function expectUsable(page) {
    await expect(note(page)).toBeHidden();
    for (const id of Object.keys(TOOLS)) await expect(page.locator(`#${id}`)).not.toHaveAttribute('aria-disabled', /.*/);
}
// 字の濃さ (親を遡って最初の不透明な地に対する比)
const ratio = (loc) => loc.evaluate((el) => {
    const rgb = (s) => s.match(/[\d.]+/g).map(Number);
    const lum = (c) => c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    let n = el, bg = [255, 255, 255];
    for (; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length < 4 || c[3] > 0) { bg = c; break; } }
    const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
});
const expectReadable = async (page) => { for (const c of ['.bse-title', '.bse-sub']) expect(await ratio(empty(page).locator(c)), c).toBeGreaterThanOrEqual(4.5); };
// 「本の追加が必要です」: 13px・右寄せ・ボタンのすぐ下・字の濃さ 4.5 以上
async function expectNote(page) {
    await expect(note(page)).toHaveText(NOTE);
    expect(await ratio(note(page))).toBeGreaterThanOrEqual(4.5);
    const m = await note(page).evaluate((el) => {
        const r = document.createRange(); r.selectNodeContents(el);
        const t = r.getBoundingClientRect(), more = document.getElementById('shelf-more').getBoundingClientRect();
        return { size: getComputedStyle(el).fontSize, gap: t.top - more.bottom, right: Math.abs(t.right - more.right), left: t.left };
    });
    expect(m.size).toBe('13px');
    expect(m.gap).toBeGreaterThanOrEqual(0);
    expect(m.gap).toBeLessThanOrEqual(14);
    expect(m.right).toBeLessThanOrEqual(1);
    expect(m.left).toBeGreaterThan(0);
}

for (const [size, vp] of [['スマホ390', { width: 390, height: 844 }], ['パソコン1280', { width: 1280, height: 800 }]]) {
    for (const dark of [false, true]) {
        test.describe(`${size}・${dark ? '暗い' : '明るい'}配色`, () => {
            const boot = async (page, opts) => {
                await page.setViewportSize(vp);
                if (dark) await page.addInitScript(() => localStorage.setItem('plugin-dark-theme:on', '1'));
                const mock = await bootWithPluginStore(page, opts);
                await expect(page.locator('#sidebar-bookshelf-tree .tree-node[data-smart="1"]')).toHaveCount(1);
                const bg = await page.locator('header.bookshelf-view-header').evaluate((e) => Number(getComputedStyle(e).backgroundColor.match(/\d+/)[0]));
                if (dark) expect(bg).toBeLessThan(80); else expect(bg).toBeGreaterThan(200);
                return mock;
            };
            const shot = async (page, name) => {
                if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${vp.width}-${dark ? 'dark' : 'light'}.png` });
            };

            test('蔵書が0冊', async ({ page, isMobile }) => {
                await boot(page, { books: [], files: { 'private/bookshelves.json': files['private/bookshelves.json'] } });
                await openShelf(page, 'all');
                await expect(empty(page).locator('.bse-title')).toHaveText('まだ本がありません');
                // 取り込みはパソコンだけ。スマホ (webkit の iPhone 相当) では、1冊ずつの登録だけを出す。分けは幅ではなく端末 (イシュー#1154)
                if (isMobile) {
                    await expect(empty(page).locator('.bse-sub')).toHaveText('1冊ずつ登録します。Kindle の本をまとめて取り込む時は、パソコンで開きます。');
                    await expect(buttons(page)).toHaveText(['本を手動で追加']);
                    await expect(buttons(page)).toHaveClass(/btn-primary/);
                } else {
                    await expect(empty(page).locator('.bse-sub')).toHaveText('Kindle から取り込むか、本を手動で追加します。');
                    await expect(buttons(page)).toHaveText(['本を取り込む', '本を手動で追加']);
                    await expect(buttons(page).nth(0)).toHaveClass(/btn-primary/);
                    await expect(buttons(page).nth(1)).toHaveClass(/btn-secondary/);
                    const [a, b] = await Promise.all([0, 1].map((i) => buttons(page).nth(i).boundingBox()));
                    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height); // 縦に並ぶ
                }
                await expectLocked(page, 'shelf-empty-note');
                await expectNote(page);
                await shot(page, 'library0');
                await buttons(page).last().click();
                await expect(page.locator('#add-book-modal')).toBeVisible();
                await page.locator('#manual-asin').fill('B0ES112900');
                await page.locator('#manual-title').fill('はじめの本');
                await page.locator('#add-manually').click();
                await expect(page.locator('.toast', { hasText: '「はじめの本」を追加しました。' })).toBeVisible();
                await page.locator('#add-book-modal-close').click();
                await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
                await expectUsable(page); // 1冊入ると押せる形に戻る
            });

            test('自分の本棚が0冊', async ({ page }) => {
                const { store } = await boot(page, { files });
                await openShelf(page, 'novel');
                await expect(empty(page).locator('.bse-title')).toHaveText('「小説」にはまだ本がありません');
                await expect(buttons(page)).toHaveText(['すべての本を見る', '本を手動で追加']);
                await expectLocked(page, 'shelf-empty-note');
                await expectNote(page);
                await shot(page, 'own0');
                await buttons(page).nth(1).click();
                await page.locator('#manual-asin').fill('B0ES112901');
                await page.locator('#manual-title').fill('小説の1冊目');
                await page.locator('#add-manually').click();
                await expect(page.locator('.toast', { hasText: '「小説の1冊目」を「小説」に追加しました。' })).toBeVisible();
                await page.locator('#add-book-modal-close').click();
                await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
                await expectUsable(page);
                await expect.poll(() => JSON.parse(store.get('private/bookshelves/novel.json')).books, { timeout: 15000 }).toEqual(['B0ES112901']);
            });

            test('自動の本棚が0冊', async ({ page }) => {
                await boot(page, { files });
                await openShelf(page, '~favorites');
                await expect(empty(page).locator('.bse-sub')).toHaveText('本に★5 を付けると、ここに自動で入ります。');
                await expect(buttons(page)).toHaveCount(0);
                await expect(note(page)).toBeHidden();
                await expectLocked(page, 'bookshelf-empty-sub');
                await shot(page, 'smart0');
                await openShelf(page, 'all'); // 本の在る本棚へ移ると押せる
                await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
                await expectUsable(page);
            });

            test('絞り込み・検索で0件の時は、今のまま押せる', async ({ page }) => {
                await boot(page, { files });
                await openShelf(page, 'all');
                await page.locator('#toggle-filter').click();
                await page.locator('#rating-seg .rseg[data-rating="5"]').click();
                await expect(empty(page).locator('.bse-title')).toHaveText('条件に合う本がありません');
                await expectUsable(page);
                await page.keyboard.press('Escape');
                await shot(page, 'filter0');
                await empty(page).locator('.btn', { hasText: 'すべて解除' }).click();
                await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
                await page.locator('#toggle-search').click();
                await page.locator('#search-input').fill('どこにも無い題');
                await expect(empty(page).locator('.bse-title')).toHaveText('条件に合う本がありません');
                await expectUsable(page);
            });
        });
    }
}
