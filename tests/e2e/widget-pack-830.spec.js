// イシュー#830 step4: ホームのウィジェットのまとめ (plugins-sample/widget-pack) を、保存先に実物を置いて起動から通す。
// 入っているのは unshelved (本棚に入っていない本) と memo-books (メモを書いた本) の2つ。
// 件数が多い時 (5,000冊) の数の書き方・一覧の上限・描くまでの時間も見る。標準にはまだ足していない (step5)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';

const STD = ['author-grouping', 'dark-theme', 'highlights-builtin', 'memo-templates', 'series-grouping'];
const SHOTS = process.env.WIDGET_PACK_SHOTS || '';

const mkBooks = (n) => Array.from({ length: n }, (_, i) => ({
    asin: `B0WP${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: '見本の著者',
    acquiredTime: 1700000000000 + (n - i) * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000
}));

/** 本棚1つ (shelfAsins を入れる)・メモ (memoAsins に書く)・ホームの並びを保存先に置く */
function storeFiles({ books, shelfAsins = [], memoAsins = [], widgets }) {
    const files = {
        'private/main.json': JSON.stringify({ home: { widgets } }),
        'private/notes.json': JSON.stringify({ notes: Object.fromEntries(memoAsins.map(a => [a, { memo: `見本のメモ ${a}` }])) }),
    };
    if (books.length) {
        files['private/bookshelves.json'] = JSON.stringify({ bookshelves: [
            { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
            { internalId: 'wp830s01', slug: 'shelf-a', name: '見本の本棚' },
        ] });
        files['private/bookshelves/shelf-a.json'] = JSON.stringify({ books: shelfAsins });
    }
    return files;
}

async function boot(page, { width = 1280, books, shelfAsins, memoAsins, widgets, extraPlugins = {} }) {
    await page.setViewportSize({ width, height: 900 });
    const mock = await bootWithPluginStore(page, {
        books,
        plugins: { 'widget-pack': samplePlugin('widget-pack'), ...extraPlugins },
        files: storeFiles({ books, shelfAsins, memoAsins, widgets }),
    });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
    return mock;
}
const card = (page, wid) => page.locator('.dashboard-widget', { has: page.locator(`.widget-title:text-is("${wid}")`) });
const UNSHELVED = '本棚に入っていない本';
const MEMO = 'メモを書いた本';

test('追加の一覧に2つが並び、置いて大きさを変えると再読込でも残る', async ({ page }) => {
    const books = mkBooks(30);
    const mock = await boot(page, { books, shelfAsins: books.slice(0, 10).map(b => b.asin), memoAsins: books.slice(0, 3).map(b => b.asin),
        widgets: [{ id: 'counter-total', span: 3 }] });
    await page.locator('#dashboard-edit-toggle').click();
    await page.locator('#add-widget-card').click();
    for (const wid of ['unshelved', 'memo-books']) {
        await expect(page.locator(`#widget-picker-overlay .widget-picker-item[data-wid="${wid}"]`)).toBeVisible();
    }
    await page.locator('#widget-picker-overlay .widget-picker-item[data-wid="unshelved"]').click();
    const c = card(page, UNSHELVED);
    await expect(c).toBeVisible();
    await c.locator('.widget-size-select').selectOption('12');
    await page.locator('#dashboard-edit-done').click();
    await expect.poll(() => (JSON.parse(mock.store.get('private/main.json')).home.widgets.find(w => w.id === 'unshelved') || {}).span).toBe(12);
    // xl = 10件・残りは「ほか N冊」(30冊のうち本棚に10冊 → 20冊)
    await expect(card(page, UNSHELVED).locator('.wp-num')).toHaveText('20');
    await expect(card(page, UNSHELVED).locator('.wp-book')).toHaveCount(10);
    await expect(card(page, UNSHELVED).locator('.wp-rest')).toHaveText('ほか 10冊');
    await page.reload();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(card(page, UNSHELVED).locator('.wp-book')).toHaveCount(10);
    // 並びは手に入れた順 (新しい順) = 本棚に入れていない最初の本が先頭
    await expect(card(page, UNSHELVED).locator('.wp-book').first()).toHaveText('見本の本 11');
});

test('本0冊でも崩れず、空の時の文が出て、エラーが出ない', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await boot(page, { books: [], widgets: [{ id: 'unshelved', span: 6 }, { id: 'memo-books', span: 6 }] });
    await expect(card(page, UNSHELVED).locator('.wp-empty')).toContainText('本を登録すると');
    await expect(card(page, MEMO).locator('.wp-empty')).toContainText('短文メモを書くと');
    expect(errors).toEqual([]);
});

for (const width of [1280, 390]) {
    test(`5,000冊: 数は桁区切りで枠に収まり、一覧は上限まで・描くまでの時間を測る (幅${width})`, async ({ page }, info) => {
        const books = mkBooks(5000);
        const t0 = Date.now();
        await boot(page, { width, books, shelfAsins: books.slice(0, 1766).map(b => b.asin), memoAsins: books.filter((_, i) => i % 2).map(b => b.asin),
            widgets: [{ id: 'unshelved', span: 12 }, { id: 'memo-books', span: 3 }, { id: 'counter-total', span: 3 }] });
        await expect(card(page, UNSHELVED).locator('.wp-num')).toHaveText('3,234');
        await expect(card(page, MEMO).locator('.wp-num')).toHaveText('2,500');
        const bootMs = Date.now() - t0;
        // ホームだけ描き直す時間 (集計＋描画)
        const renderMs = await page.evaluate(() => { const t = performance.now(); window.bookshelf.dashboard.render(); return performance.now() - t; });
        info.annotations.push({ type: 'timing', description: `幅${width}: 起動から2つの数が出るまで ${bootMs}ms・ホームの描き直し ${renderMs.toFixed(1)}ms` });
        console.log(`[830 timing] 幅${width}: 起動から2つの数が出るまで ${bootMs}ms・ホームの描き直し ${renderMs.toFixed(1)}ms`);
        expect(renderMs).toBeLessThan(1500);
        await expect(card(page, UNSHELVED).locator('.wp-big')).toHaveAttribute('title', '3,234冊');
        // PC は xl(12列) = 10件、スマホの全幅 = 5件。sm(3列)・スマホの半分は数だけ
        const limit = width === 1280 ? 10 : 5;
        await expect(card(page, UNSHELVED).locator('.wp-book')).toHaveCount(limit);
        await expect(card(page, UNSHELVED).locator('.wp-rest')).toHaveText(`ほか ${(3234 - limit).toLocaleString('ja-JP')}冊`);
        await expect(card(page, MEMO).locator('.wp-book')).toHaveCount(0);
        await expect(card(page, MEMO).locator('.wp-sub')).toHaveText('並び：手に入れた順');
        // 数字の箱がカードからはみ出さない
        for (const name of [UNSHELVED, MEMO]) {
            const [big, box] = await Promise.all([card(page, name).locator('.wp-big').boundingBox(), card(page, name).boundingBox()]);
            expect(big.x + big.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
        }
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/widget-pack-5000-${width}.png`, fullPage: false });
    });
}

test('すべて見るで「すべての本」が絞られて開き、解除で戻る', async ({ page }) => {
    const books = mkBooks(30);
    await boot(page, { books, shelfAsins: books.slice(0, 10).map(b => b.asin), memoAsins: books.slice(0, 4).map(b => b.asin),
        widgets: [{ id: 'unshelved', span: 6 }, { id: 'memo-books', span: 6 }] });
    await card(page, MEMO).locator('.wp-more').click();
    await expect.poll(() => page.evaluate(() => (window.bookshelf.filteredBooks || []).length)).toBe(4);
    // 解除のボタンは頭のプラグインのボタンの欄に出る (PC の頭とスマホのメニューの2か所・頭の並びの設定で隠れていても DOM には在る)
    const off = page.locator('[data-header-item="plugin:widget-pack-filter-btn"] .plugin-ui-button');
    await expect.poll(() => off.count()).toBeGreaterThan(0);
    await off.first().evaluate(el => el.click());
    await expect.poll(() => page.evaluate(() => (window.bookshelf.filteredBooks || []).length)).toBe(30);
    // 頭に並べた写しも消える (removeUIButton が頭を描き直す・#830)
    await expect(off).toHaveCount(0);
    expect(await page.evaluate(() => window.bookshelf.pluginAPI._uiButtons.some(b => b.id === 'widget-pack-filter-btn'))).toBe(false);
});

test('昔の単体 reading-goal が有効で残っていても、エラーが出ず年間読書目標のカードは1つ', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const books = mkBooks(5);
    await boot(page, { books, extraPlugins: { 'reading-goal': samplePlugin('reading-goal') },
        widgets: [{ id: 'reading-goal', span: 3 }, { id: 'unshelved', span: 6 }] });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STD, 'reading-goal', 'widget-pack'].sort());
    await expect(page.locator('.dashboard-widget', { has: page.locator('.rg-head') })).toHaveCount(1);
    await expect(card(page, UNSHELVED).locator('.wp-num')).toHaveText('5');
    expect(errors).toEqual([]);
});
