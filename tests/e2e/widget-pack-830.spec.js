// イシュー#830 step4: ホームのウィジェットのまとめ (plugins-sample/widget-pack) を、保存先に実物を置いて起動から通す。
// 入っているのは unshelved (本棚に入っていない本) と memo-books (メモを書いた本)。#853 で year-goal・unread を足した (widget-pack-853.spec.js)。
// 件数が多い時 (5,000冊) の数の書き方・一覧の上限・描くまでの時間も見る。
// step5 で標準 (STANDARD_PLUGIN_IDS) に足した＝種まき・切る/消す・更新の道を、起動の読込から通す (下の describe)。
// GitHub の保存先で種が書かれる事は github-standard-plugins.spec.js が STANDARD_PLUGIN_IDS から読んだ列で見る。
import { test, expect } from './helpers/test-base.js';
import { createHash } from 'node:crypto';
import { openSettingsByClick, pressOnPluginPage } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { SORTED_STANDARD_IDS as STD } from './helpers/standard-plugins.js';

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

async function boot(page, { width = 1280, books, shelfAsins, memoAsins, widgets, extraPlugins = {}, waitStartup }) {
    await page.setViewportSize({ width, height: 900 });
    const mock = await bootWithPluginStore(page, {
        books,
        plugins: { 'widget-pack': samplePlugin('widget-pack'), ...extraPlugins },
        files: storeFiles({ books, shelfAsins, memoAsins, widgets }),
        waitStartup,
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
    await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-add').click();
    for (const wid of ['unshelved', 'memo-books']) {
        await expect(page.locator(`#widget-picker-overlay .widget-picker-item[data-wid="${wid}"]`)).toBeVisible();
    }
    await page.locator('#widget-picker-overlay .widget-picker-item[data-wid="unshelved"]').click();
    const c = card(page, UNSHELVED);
    await expect(c).toBeVisible();
    // 右下の角を格子の右端まで引いて全幅 (12列) にする
    const h = await c.locator('.widget-resize').boundingBox();
    const gb = await page.locator('#dashboard-grid').boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await page.mouse.down();
    await page.mouse.move(gb.x + gb.width - 2, h.y + h.height / 2, { steps: 8 }); await page.mouse.up();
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
    await expect(card(page, MEMO).locator('.wp-empty')).toContainText('ひとことを書くと');
    expect(errors).toEqual([]);
});

for (const width of [1280, 390]) {
    test(`5,000冊: 数は桁区切りで枠に収まり、一覧は上限まで・描くまでの時間を測る (幅${width})`, async ({ page }, info) => {
        const books = mkBooks(5000);
        const t0 = Date.now();
        // 起動から数が出るまでの時間を測るので、起動の終わりは待たせない (測った後で待つ・イシュー#1061)
        await boot(page, { waitStartup: false, width, books, shelfAsins: books.slice(0, 1766).map(b => b.asin), memoAsins: books.filter((_, i) => i % 2).map(b => b.asin),
            widgets: [{ id: 'unshelved', span: 12 }, { id: 'memo-books', span: 3 }, { id: 'counter-total', span: 3 }] });
        await expect(card(page, UNSHELVED).locator('.wp-num')).toHaveText('3,234');
        await expect(card(page, MEMO).locator('.wp-num')).toHaveText('2,500');
        const bootMs = Date.now() - t0;
        await waitForHubStartupForTest(page);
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
    // 単体の reading-goal は #853 で退役した (plugins-sample から外した)。保存先に残った昔の物の形だけを置く
    const legacy = {
        'manifest.json': JSON.stringify({ id: 'reading-goal', name: '読書目標', version: '1.0.0', files: ['index.js'] }),
        'index.js': "export function activate(api) { api.registerWidget({ id: 'reading-goal', label: '年間読書目標', icon: 'target', defaultSpan: 3, render(h) { h.innerHTML = '<div class=\"rg-head\">0 / 50</div>'; } }); }\n",
    };
    await boot(page, { books, extraPlugins: { 'reading-goal': legacy },
        widgets: [{ id: 'reading-goal', span: 3 }, { id: 'unshelved', span: 6 }] });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...new Set([...STD, 'reading-goal', 'widget-pack'])].sort());
    await expect(page.locator('.dashboard-widget', { has: page.locator('.rg-head') })).toHaveCount(1);
    await expect(card(page, UNSHELVED).locator('.wp-num')).toHaveText('5');
    expect(errors).toEqual([]);
});


// ===== step5: 標準に足した後の道 (種まき・最初のホーム・切る/消す・更新あり) =====
const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const pluginCard = (page, id) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${id}"]`);
const DEFAULT_HOME_COUNT = 6; // js/dashboard.js の DEFAULT_LAYOUT の4個＋widget-pack が既定の並びへ申告する年間読書目標・ピン留めメモ (#978・#1188・today-pick の後ろ)

test.describe('標準に足した widget-pack (#830 step5)', () => {
    test('新しい利用者: 起動だけで保存先に manifest・index.js・.seed が書かれ、有効になり、追加の一覧に出る。最初のホームは既定の4個＋年間読書目標・ピン留めメモ', async ({ page }) => {
        const mock = await bootWithPluginStore(page, { books: mkBooks(5) });
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(STD);
        const d = samplePlugin('widget-pack');
        expect(mock.store.get('plugins/widget-pack/manifest.json')).toBe(d['manifest.json']);
        expect(mock.store.get('plugins/widget-pack/index.js')).toBe(d['index.js']);
        expect(JSON.parse(mock.store.get('plugins/widget-pack/.seed')).files)
            .toEqual({ 'manifest.json': sha(d['manifest.json']), 'index.js': sha(d['index.js']) });

        await page.evaluate(() => { location.hash = '#'; });
        await expect(page.locator('#dashboard')).toBeVisible();
        await expect(page.locator('#dashboard .dashboard-widget')).toHaveCount(DEFAULT_HOME_COUNT);
        const homeIds = await page.locator('#dashboard .dashboard-widget').evaluateAll((cs) => cs.map((c) => String(c.dataset.widgetId || '').split('#')[0]));
        expect(homeIds.slice(homeIds.indexOf('today-pick') + 1, homeIds.indexOf('today-pick') + 3)).toEqual(['year-goal', 'pinned-memo']);
        await expect(card(page, UNSHELVED)).toHaveCount(0);
        await expect(card(page, MEMO)).toHaveCount(0);
        await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-add').click();
        for (const wid of ['unshelved', 'memo-books']) {
            await expect(page.locator(`#widget-picker-overlay .widget-picker-item[data-wid="${wid}"]`)).toBeVisible();
        }
    });

    test('保存先から消しても次の起動で戻る。設定で切ると次の起動でも切れたまま (切った物は種で戻さない)', async ({ page }) => {
        const mock = await bootWithPluginStore(page, { books: mkBooks(5) });
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(STD);
        const startupDone = () => expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);

        // 保存先から消す (別の端末で消した形) → 次の起動の種で戻り、有効になる
        for (const k of [...mock.store.keys()]) if (k.startsWith('plugins/widget-pack/')) mock.store.delete(k);
        await page.reload();
        await expect.poll(() => mock.store.get('plugins/widget-pack/index.js'), { timeout: 30_000 }).toBe(samplePlugin('widget-pack')['index.js']);
        expect(mock.store.has('plugins/widget-pack/.seed')).toBe(true);
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(STD);

        // 設定で切る → 保存先の settings.json に残り、次の起動でも切れたまま (ファイルは残る)
        await openSettingsByClick(page, 'plugins-section');
        const pc = pluginCard(page, 'widget-pack');
        await expect(pc).toBeVisible();
        await pc.locator('.plugin-row-open').click();
        await expect(page.locator('#plugin-page-body [data-act="enable"]')).toBeChecked();
        await expect(page.locator('#plugin-page-body [data-act="delete"]'), '標準は削除を出さない').toHaveCount(0);
        await page.locator('#plugins-page-back').click();
        await pc.locator('.toggle-switch').click();
        await expect(pc.locator('[data-toggle-plugin]')).not.toBeChecked();
        await expect.poll(() => JSON.parse(mock.store.get('private/settings.json') || '{}').disabledPlugins || [], { timeout: 15_000 })
            .toContain('widget-pack');
        await page.reload();
        await startupDone();
        await expect.poll(() => loadedPluginIds(page)).toEqual(STD.filter(id => id !== 'widget-pack'));
        expect(mock.store.has('plugins/widget-pack/index.js'), '切っても保存先には残る').toBe(true);
    });

    test('保存先に .seed 付きの古い版が在る → 設定に「更新あり」→ 押すと配布と同じになる', async ({ page }) => {
        const d = samplePlugin('widget-pack');
        const oldIndex = d['index.js'] + '\n// 古い版 (イシュー#830 の見本)\n';
        const mock = await bootWithPluginStore(page, { books: mkBooks(5), plugins: { 'widget-pack': {
            'manifest.json': d['manifest.json'], 'index.js': oldIndex,
            '.seed': JSON.stringify({ version: '0.1.0', files: { 'manifest.json': sha(d['manifest.json']), 'index.js': sha(oldIndex) } }, null, 2),
        } } });
        await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
        expect(mock.store.get('plugins/widget-pack/index.js'), '在る物は起動の種で書き換えない').toBe(oldIndex);
        await openSettingsByClick(page, 'plugins-section');
        const pc = pluginCard(page, 'widget-pack');
        await expect(pc.locator('.plugin-update-badge')).toHaveText('更新あり');
        await pressOnPluginPage(page, 'widget-pack', 'update');
        // 種のまま (書き換えていない) なので確かめは出さずに入る (#815 の (b) と同じ)
        await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await expect.poll(() => mock.store.get('plugins/widget-pack/index.js')).toBe(d['index.js']);
        expect(mock.store.get('plugins/widget-pack/manifest.json')).toBe(d['manifest.json']);
        expect(JSON.parse(mock.store.get('plugins/widget-pack/.seed')).files)
            .toEqual({ 'manifest.json': sha(d['manifest.json']), 'index.js': sha(d['index.js']) });
        await expect(pc.locator('.plugin-update-badge')).toHaveCount(0);
        await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    });
});

test('プラグインのウィジェットも、編集モードに入らずに角で大きさを変え・「…」から外せる (ホームの置き方 案A)', async ({ page }) => {
    const books = mkBooks(5);
    const mock = await boot(page, { books, widgets: [{ id: 'counter-total', span: 3 }, { id: 'unshelved', span: 6 }] });
    const c = card(page, UNSHELVED);
    await expect(c).toBeVisible();
    await expect(page.locator('#dashboard-edit-toggle')).toHaveCount(0);
    await c.scrollIntoViewIfNeeded();
    const gw = (await page.locator('#dashboard-grid').boundingBox()).width;
    const h = await c.locator('.widget-resize').boundingBox();
    const cb = await c.boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(cb.x + gw * 11.5 / 12, h.y, { steps: 8 });
    await expect(c).toHaveClass(/span-12/);
    await page.mouse.up();
    await expect.poll(() => (JSON.parse(mock.store.get('private/main.json')).home.widgets.find(w => w.id === 'unshelved') || {}).span).toBe(12);
    await c.locator('.widget-menu-btn').click();
    await page.locator('#widget-op-menu .widget-remove-btn').click();
    await expect(card(page, UNSHELVED)).toHaveCount(0);
});
