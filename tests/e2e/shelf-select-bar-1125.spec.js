// イシュー#1125: 本棚の画面で本を選択している状態の動き (設計書24 K-2・ADR-267・ADR-270)。どれも画面の操作で通す。
//   終わり方 … 終了・Esc・戻る・入口をもう一度、のどれでも選択だけが終わり、URL と画面は同じ
//   対象     … ［すべて選択］は表示している本だけ (まだ描いていない下の方の本も入る)
//   後始末   … 4つの操作の後は0冊で、選択の状態は続く。並びを動かしたら［元に戻す］
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const OLD = 5; // 題に「古い」が付く本の数
const makeBooks = (total) => Array.from({ length: total }, (_, i) => ({
    asin: `B0SB${String(i).padStart(6, '0')}`, title: i < OLD ? `古い本 ${i}` : `見本の本 ${i}`, authors: '見本の著者',
    acquiredTime: 1700000000000 + (total - i) * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000
}));
const IN_SHELF = 12;

async function boot(page, { width = 1280, total = 30, shelf = 'all' } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const books = makeBooks(total);
    await bootWithPluginStore(page, {
        books,
        files: {
            'private/bookshelves.json': JSON.stringify({ bookshelves: [
                { internalId: 'sball001', slug: 'all', name: 'すべて', isSpecial: true },
                { internalId: 'sb1125s1', slug: 'shelf-a', name: '見本の本棚' }, { internalId: 'sb1125s2', slug: 'shelf-b', name: '別の本棚' }] }),
            'private/bookshelves/shelf-a.json': JSON.stringify({ books: books.slice(0, IN_SHELF).map((b) => b.asin) }),
            'private/bookshelves/shelf-b.json': JSON.stringify({ books: [] })
        }
    });
    await openShelf(page, shelf === 'all' ? 'すべて' : '見本の本棚');
    return errors;
}
const phone = (page) => page.viewportSize().width < 700;
const cards = (page) => page.locator('#bookshelf .book-item');
const marked = (page) => page.locator('#bookshelf .book-item.selected');
const pick = async (page, ...is) => { for (const i of is) await cards(page).nth(i).click({ position: { x: 40, y: 60 } }); };
const hash = (page) => page.evaluate(() => location.hash);
const selected = (page) => page.evaluate(() => [...window.bookshelf.selectedAsins]);
const order = (page) => cards(page).evaluateAll((els) => els.map((e) => e.dataset.asin));

async function openShelf(page, name) {
    if (phone(page)) await page.locator('[data-mobile-nav="shelves"]').click();
    await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: name }).first().click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
}
async function goHome(page) {
    await page.locator(phone(page) ? '[data-mobile-nav="home"]' : '.sidebar-brand').click();
    await expect(page.locator('body')).toHaveClass(/app-view-main/);
}
const start = async (page) => { await page.locator('#toggle-select-mode').click(); await expect(page.locator('#bulk-bar')).toBeVisible(); };
async function expectCount(page, n) {
    await expect(page.locator('#bulk-bar')).toBeVisible();
    await expect(page.locator('#bulk-count')).toHaveText(n ? `${n}冊を選択中` : '0冊');
}
async function expectEnded(page, url) {
    await expect(page.locator('#bulk-bar')).toBeHidden();
    await expect(marked(page)).toHaveCount(0);
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    expect(await hash(page)).toBe(url);
}

for (const width of [1280, 390]) {
    test.describe(`幅${width}・終わり方`, () => {
        test('終了・Esc・戻る・入口のどれでも選択だけが終わり、もう1回の戻るで前の画面', async ({ page }) => {
            const errors = await boot(page, { width });
            const url = await hash(page);
            const ways = [() => page.locator('#bulk-end').click(), () => page.keyboard.press('Escape'), () => page.goBack(), () => page.locator('#toggle-select-mode').click()];
            for (const end of ways) {
                await start(page);
                await pick(page, 0, 1);
                await expectCount(page, 2);
                await end();
                await expectEnded(page, url);
            }
            await page.goBack();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            expect(errors).toEqual([]);
        });

        test('別の本棚へ移ると0冊で続き、戻るは移った先の本棚のまま選択だけを終える', async ({ page }) => {
            await boot(page, { width });
            const from = await hash(page);
            await start(page);
            await pick(page, 0, 1);
            await openShelf(page, '見本の本棚');
            await expectCount(page, 0);
            const to = await hash(page);
            expect(to).not.toBe(from);
            await expect(cards(page)).toHaveCount(IN_SHELF);
            await pick(page, 0);
            await page.goBack();
            await expectEnded(page, to);
            await expect(cards(page)).toHaveCount(IN_SHELF);
            await page.goBack();
            await expect.poll(() => hash(page)).toBe(from);
            await expect(page.locator('#bulk-bar')).toBeHidden();
        });

        test('ホームへ行って戻ると印が残り、戻るは選択だけを終える', async ({ page }) => {
            await boot(page, { width });
            const url = await hash(page);
            await start(page);
            await pick(page, 0, 2);
            await goHome(page);
            await page.goBack();
            await expectCount(page, 2);
            await expect(marked(page)).toHaveCount(2);
            await goHome(page);
            await openShelf(page, 'すべて');
            await expectCount(page, 2);
            await expect(marked(page)).toHaveCount(2);
            await page.goBack();
            await expectEnded(page, url);
        });

        test('設定を重ねた時は、戻るで設定が先に閉じ、選択は残る', async ({ page }) => {
            await boot(page, { width });
            const url = await hash(page);
            await start(page);
            await pick(page, 0);
            await page.evaluate(() => window.bookshelf._openSettingsModal());
            await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            await page.goBack();
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
            await expectCount(page, 1);
            await page.goBack();
            await expectEnded(page, url);
        });
    });
}

test.describe('Esc は1回で1つ', () => {
    test('小窓 → 絞り込みの面 → 選択の状態', async ({ page }) => {
        await boot(page);
        const url = await hash(page);
        await start(page);
        await pick(page, 0);
        await page.locator('#bulk-add-shelf').click();
        await expect(page.locator('#bulk-shelf-popover')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#bulk-shelf-popover')).toBeHidden();
        await expectCount(page, 1);
        await page.locator('#toggle-filter').click();
        await expect(page.locator('#filter-popover')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#filter-popover')).toBeHidden();
        await expectCount(page, 1);
        await page.locator('#sidebar-add-bookshelf').click();
        await page.keyboard.press('Escape');
        await expect(page.locator('#sidebar-add-menu')).toHaveCount(0);
        await expectCount(page, 1);
        await page.keyboard.press('Escape');
        await expectEnded(page, url);
    });

    test('後から開いた本の詳細が先に閉じ、次の Esc で選択が終わる', async ({ page }) => {
        await boot(page);
        const url = await hash(page);
        await start(page);
        await pick(page, 0);
        await page.evaluate(() => { const b = window.bookshelf; b.showBookDetail(b.books[3]); });
        await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
        await expectCount(page, 1);
        await page.keyboard.press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
        await expectCount(page, 1);
        await page.keyboard.press('Escape');
        await expectEnded(page, url);
    });

    test('先に開いた本の詳細は残り、選択が先に終わる', async ({ page }) => {
        await boot(page);
        await cards(page).nth(3).click({ position: { x: 40, y: 60 } });
        await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
        const url = await hash(page);
        await start(page);
        await pick(page, 0);
        await page.keyboard.press('Escape');
        await expectEnded(page, url);
        await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
        await page.keyboard.press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
    });
});

const sortBy = async (page, value) => {
    await page.locator('#toggle-display').click();
    await page.locator('#sort-order').selectOption(value);
    await page.keyboard.press('Escape');
    await expect(page.locator('#display-popover')).toBeHidden();
};
async function search(page, text) {
    const box = page.locator('#search-input');
    if (!await box.isVisible()) await page.locator('#toggle-search').click();
    await box.fill(text);
}
const toastOf = (page, text) => page.locator('.toast', { hasText: text });
// 操作の後: 0冊に戻り、選択の状態は続き、フォーカスは帯の中
async function expectAfterOp(page) {
    await expectCount(page, 0);
    await expect(marked(page)).toHaveCount(0);
    expect(await selected(page)).toEqual([]);
    await expect(page.locator('#bulk-add-shelf')).toBeDisabled();
    await expect(page.locator('#bulk-all')).toBeFocused();
}
const exclude = async (page) => {
    if (await page.locator('#bulk-more').isVisible()) { await page.locator('#bulk-more').click(); await page.locator('#bulk-more-menu [data-act="bulk-exclude"]').click(); }
    else await page.locator('#bulk-exclude').click();
};

test.describe('すべて選択の対象', () => {
    test('絞り込み中に［すべて選択］→除外で、見えていない本は入らない', async ({ page }) => {
        await boot(page);
        await start(page);
        await search(page, '古い本');
        await expect(cards(page)).toHaveCount(OLD);
        await page.locator('#bulk-all').click();
        await expectCount(page, OLD);
        await expect(page.locator('#bulk-all')).toHaveText('選択をすべて解除');
        await search(page, '');
        await expect(cards(page)).toHaveCount(30);
        await expect(page.locator('#bulk-all')).toHaveText('すべて選択');
        await expectCount(page, OLD);
        await search(page, '古い本');
        await expect(page.locator('#bulk-all')).toHaveText('選択をすべて解除');
        await exclude(page);
        await page.locator('.cfm-overlay .cfm-ok').click();
        await expect(cards(page)).toHaveCount(0);
        await expectCount(page, 0);
        await expect(page.locator('#bulk-all')).toBeDisabled();
        await search(page, '');
        await expect(cards(page)).toHaveCount(30 - OLD);
        const left = await page.evaluate(() => window.bookshelf.books.map((b) => b.title));
        expect(left.filter((t) => t.startsWith('古い本'))).toEqual([]);
        expect(left).toHaveLength(30 - OLD);
    });

    test('まだ描いていない下の方の本も入る', async ({ page }) => {
        const total = 600;
        await boot(page, { total });
        await sortBy(page, 'acquiredTime');
        await expect(cards(page)).toHaveCount(total);
        await start(page);
        // 並びを逆にした直後＝先頭だけを描いて、残りをまだ置いていない間に押す
        const drawn = await page.evaluate(() => {
            document.getElementById('sort-direction').click();
            const n = document.querySelectorAll('#bookshelf .book-item').length;
            document.getElementById('bulk-all').click();
            return n;
        });
        expect(drawn).toBeLessThan(total);
        await expectCount(page, total);
        await expect(marked(page)).toHaveCount(total);
        await page.locator('#bulk-all').click();
        await expectCount(page, 0);
        await expect(marked(page)).toHaveCount(0);
    });
});

for (const width of [1280, 390]) {
    test.describe(`幅${width}・操作の後`, () => {
        test('本棚に追加・先頭へ移動・本棚から外す・除外の後は0冊で、選択の状態が続く', async ({ page }) => {
            const errors = await boot(page, { width, shelf: 'own' });
            await sortBy(page, 'custom');
            await start(page);
            await pick(page, 0, 1);
            await page.locator('#bulk-add-shelf').click();
            await page.locator('#bulk-shelf-list [data-bs-internal="sb1125s2"]').click();
            await expect(page.locator('#bulk-shelf-popover')).toBeHidden();
            await expectAfterOp(page);
            await pick(page, 2);
            await page.locator('#bulk-move-front').click();
            await expect(toastOf(page, '1冊を先頭へ移動しました')).toBeVisible();
            await expectAfterOp(page);
            await pick(page, 0, 1);
            await page.locator('#bulk-remove-shelf').click();
            await page.locator('.cfm-overlay .cfm-ok').click();
            await expect(cards(page)).toHaveCount(IN_SHELF - 2);
            await expectAfterOp(page);
            await pick(page, 0);
            await exclude(page);
            await page.locator('.cfm-overlay .cfm-ok').click();
            await expect(cards(page)).toHaveCount(IN_SHELF - 3);
            await expectAfterOp(page);
            await page.keyboard.press('Escape');
            await expect(page.locator('#bulk-bar')).toBeHidden();
            expect(errors).toEqual([]);
        });
    });
}

test.describe('並びを動かす', () => {
    for (const shelf of ['all', 'own']) {
        const name = shelf === 'all' ? 'すべての本' : '自分の本棚';
        test(`先頭へ移動は［元に戻す］で戻る (${name})`, async ({ page }) => {
            await boot(page, { shelf });
            await sortBy(page, 'custom');
            const before = await order(page);
            const state = () => page.evaluate((k) => { const b = window.bookshelf; return [b.userData.bookOrder[k], b.userData.bookshelves.find((s) => s.id === k).books, b.sortOrder]; }, shelf === 'all' ? 'all' : 'shelf-a');
            const was = await state();
            await start(page);
            await pick(page, 3, 5);
            await page.locator('#bulk-move-front').click();
            await expect.poll(async () => (await order(page)).slice(0, 2)).toEqual([before[3], before[5]]);
            await toastOf(page, '2冊を先頭へ移動しました').locator('button', { hasText: '元に戻す' }).click();
            await expect.poll(() => order(page)).toEqual(before);
            expect(await state()).toEqual(was);
            await expectCount(page, 0);
        });

        test(`先頭へ移動した並びは、保存して読み直しても残る (${name})`, async ({ page }) => {
            await boot(page, { shelf });
            await sortBy(page, 'custom');
            const before = await order(page);
            await start(page);
            await pick(page, 3, 5);
            await page.locator('#bulk-move-front').click();
            const want = [before[3], before[5], ...before.filter((_, i) => i !== 3 && i !== 5)];
            await expect.poll(() => order(page)).toEqual(want);
            await page.evaluate(() => window.bookshelf.flushSync());
            await page.reload();
            await waitForHubStartupForTest(page);
            await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
            await expect.poll(() => order(page)).toEqual(want);
        });
    }

    test('知らせが出ている間に本棚へ足した本は、［元に戻す］の後も残る', async ({ page }) => {
        await boot(page, { shelf: 'own' });
        await sortBy(page, 'custom');
        const before = await order(page);
        await start(page);
        await pick(page, 3);
        await page.locator('#bulk-move-front').click();
        await expect.poll(async () => (await order(page))[0]).toBe(before[3]);
        const added = await page.evaluate(async () => { const b = window.bookshelf, a = b.books[20].asin; b.bookshelfManager.addBookToBookshelf('sb1125s1', a); await b.saveUserData(); return a; });
        await toastOf(page, '1冊を先頭へ移動しました').locator('button', { hasText: '元に戻す' }).click();
        await expect.poll(async () => (await order(page)).filter((a) => a !== added)).toEqual(before);
        expect(await order(page)).toContain(added);
    });

    test('つまみで動かした後の［元に戻す］', async ({ page }) => {
        await boot(page, { shelf: 'own' });
        await sortBy(page, 'custom');
        const before = await order(page);
        await cards(page).nth(4).hover();
        const grip = await cards(page).nth(4).locator('.drag-handle').boundingBox();
        const to = await cards(page).nth(0).boundingBox();
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
        await page.mouse.down();
        await page.mouse.move(to.x + 40, to.y + 60, { steps: 8 });
        await page.mouse.up();
        await expect.poll(async () => (await order(page))[0]).toBe(before[4]);
        await toastOf(page, '本を移動しました').locator('button', { hasText: '元に戻す' }).click();
        await expect.poll(() => order(page)).toEqual(before);
    });
});
