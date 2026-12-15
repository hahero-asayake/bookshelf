// イシュー#830 step3: プラグインのウィジェットの大きさ・空きへの追加・切っている間の配置の保持を、起動から通す。
// 試験用プラグイン w830 (plugins-sample には足さない) を保存先 (helpers/plugin-store.js の模擬ハブ) に置く。
// 大きさは旧い形 allowedSpans [4, 8] で渡す＝写し (sm・lg) が効くかも見る。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STD } from './helpers/standard-plugins.js';

const ID = 'w830';
const plugin = () => ({
    [ID]: {
        'manifest.json': JSON.stringify({ id: ID, name: '試験 830', version: '0.0.1', files: ['index.js'], dependencies: [] }),
        'index.js': `export function activate(api) {
    api.registerWidget({ id: 'w830', label: '試験ウィジェット830', icon: 'flask-conical', defaultSpan: 4, allowedSpans: [4, 8],
        render(host) { host.innerHTML = '<p class="w830-body">試験830</p>'; } });
}`,
    },
});
const homeWidgets = (mock) => {
    const t = mock.store.get('private/main.json');
    return t ? (JSON.parse(t).home?.widgets || []).map(w => w.id) : [];
};
const titles = (page) => page.locator('#dashboard .dashboard-widget .widget-title').allTextContents();

async function boot(page, { widgets, disabled = [] }) {
    await page.setViewportSize({ width: 1280, height: 900 });
    const files = { 'private/main.json': JSON.stringify({ home: { widgets } }) };
    if (disabled.length) files['private/settings.json'] = JSON.stringify({ disabledPlugins: disabled });
    const mock = await bootWithPluginStore(page, { plugins: plugin(), files });
    const want = [...STD, ...(disabled.includes(ID) ? [] : [ID])].sort();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(want);
    await page.evaluate(() => { location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
    return mock;
}

test('大きさの選択が出て変えられ、再読込で残る', async ({ page }) => {
    const mock = await boot(page, { widgets: [{ id: ID, span: 4 }, { id: 'counter-total', span: 3 }] });
    // 前の形(編集モード)を見る＝切り替えを0にして描き直してから入る
    await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
    await page.locator('#dashboard-edit-toggle').click();
    const card = page.locator('.dashboard-widget', { has: page.locator('.w830-body') });
    const sel = card.locator('.widget-size-select');
    await expect(sel).toBeVisible();
    expect(await sel.locator('option').allTextContents()).toEqual(['小', '大']);
    await sel.selectOption('9');
    await page.locator('#dashboard-edit-done').click();
    await expect.poll(() => JSON.parse(mock.store.get('private/main.json')).home.widgets[0].span).toBe(9);
    await page.reload();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain(ID);
    // 前の形(編集モード)を見る＝切り替えを0にして描き直してから入る
    await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
    await page.locator('#dashboard-edit-toggle').click();
    await expect(page.locator('.dashboard-widget', { has: page.locator('.w830-body') }).locator('.widget-size-select')).toHaveValue('9');
});

test('空きの「ここに追加」の一覧に出て、置ける', async ({ page }) => {
    await boot(page, { widgets: [{ id: 'recent-books', span: 9 }, { id: 'today-pick', span: 6 }, { id: 'bookshelf-highlights', span: 12 }] });
    // 前の形(編集モード)を見る＝切り替えを0にして描き直してから入る
    await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
    await page.locator('#dashboard-edit-toggle').click();
    const hole = page.locator('.widget-hole').first();
    await expect(hole).toBeVisible();
    await hole.click();
    const item = page.locator(`#widget-picker-overlay .widget-picker-item[data-wid="${ID}"]`);
    await expect(item).toBeVisible();
    await item.click();
    await expect(page.locator('#dashboard .w830-body')).toBeVisible();
});

test('切る→別のカードを外す・並べ替える→戻すで、元の位置に戻る', async ({ page }) => {
    const widgets = [{ id: 'counter-total', span: 3 }, { id: ID, span: 4 }, { id: 'counter-shelves', span: 3 }, { id: 'recent-books', span: 9 }];
    const mock = await boot(page, { widgets, disabled: [ID] });
    await expect.poll(() => titles(page)).toEqual(['蔵書数', '本棚数', '最近追加した本']);
    // 前の形(編集モード)を見る＝切り替えを0にして描き直してから入る
    await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
    await page.locator('#dashboard-edit-toggle').click();
    await page.locator('.dashboard-widget', { hasText: '本棚数' }).locator('.widget-remove-btn').click();
    await expect.poll(() => homeWidgets(mock)).toEqual(['counter-total', ID, 'recent-books']);
    const grip = page.locator('.dashboard-widget', { hasText: '最近追加した本' }).locator('.widget-grip');
    await grip.focus();
    await page.keyboard.press('ArrowUp');
    await page.locator('#dashboard-edit-done').click();
    await expect.poll(() => homeWidgets(mock)).toEqual(['recent-books', 'counter-total', ID]);
    // 有効に戻す (保存先の settings を書き換えて再読込)
    mock.store.set('private/settings.json', JSON.stringify({ disabledPlugins: [] }));
    await page.reload();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain(ID);
    await expect.poll(() => titles(page)).toEqual(['最近追加した本', '蔵書数', '試験ウィジェット830']);
});

// ピン留めメモ (pinned-memo) は #932 で本体から標準機能 widget-pack へ移した。この起動では widget-pack が読まれるので
// 10個とも出る。移した後もピン留めメモの選択肢が前と同じ (中,大,全幅) ことも合わせて見る
test('本体の9個と widget-pack のピン留めメモの大きさの選択肢は前と同じ (1280)', async ({ page }) => {
    const all = ['heading', 'counter-total', 'counter-shelves', 'counter-this-month', 'counter-unrated', 'recent-books', 'today-pick', 'bookshelf-highlights', 'reading-stats', 'pinned-memo'];
    await boot(page, { widgets: all.map(id => ({ id, span: 12 })) });
    // 前の形(編集モード)を見る＝切り替えを0にして描き直してから入る
    await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
    await page.locator('#dashboard-edit-toggle').click();
    await expect(page.locator('#dashboard .dashboard-widget')).toHaveCount(10);
    const got = await page.locator('#dashboard .dashboard-widget').evaluateAll(cs => cs.map(c =>
        [c.dataset.widgetId.split('#')[0], [...c.querySelectorAll('.widget-size-select option')].map(o => o.textContent).join(',')]));
    expect(Object.fromEntries(got)).toEqual({
        heading: '', 'counter-total': '小,中', 'counter-shelves': '小,中', 'counter-this-month': '小,中', 'counter-unrated': '小,中',
        'recent-books': '中,大,全幅', 'today-pick': '小,中', 'bookshelf-highlights': '中,大,全幅', 'reading-stats': '中,大,全幅', 'pinned-memo': '中,大,全幅',
    });
});
