// イシュー#815: 標準機能の更新 (知らせて、押したら入る・07 L563「標準も明示同意」・ハヘロ決裁 2026-12-01「2イ」)。
// 起動の読込から通す: 保存先に古い版の標準機能を置いて起動 → 設定の入口に件数 → プラグインの一覧に「更新あり」と「更新する」
// → 押す (書き換えたか分からない・書き換えた物は確かめ) → 保存先が配布と同じになり .seed が付く。
// 判定と受け入れの中身は tests/unit/plugin-standard-update-815.test.js。保存先はハブの模擬 (helpers/plugin-store.js)・
// (g) だけ GitHub の模擬 (helpers/gate-github.js)。
import { createHash } from 'node:crypto';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, pressOnPluginPage } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin, loadedPluginIds, PINNED_MEMO_PRESENT } from './helpers/plugin-store.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import {
    createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest,
    putGitHubFilesForTest, readGitHubFileForTest
} from './helpers/gate-github.js';
import { STANDARD_IDS as STD } from './helpers/standard-plugins.js';

const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.2.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2);
const OLD_LINE = '\n// 古い版 (イシュー#815 の見本)\n';
const DEFAULT_DESC = '追加・削除・有効化';

// 標準機能を配布と同じ形で置き、over で id ごとに差し替える。標準でない物 (reading-goal・昔のサンプル) も置く
function storeFiles(over = {}) {
    const files = {};
    for (const id of STD) {
        const d = samplePlugin(id);
        const v = over[id] || { 'manifest.json': d['manifest.json'], 'index.js': d['index.js'], '.seed': seedOf(d['manifest.json'], d['index.js']) };
        for (const [rel, text] of Object.entries(v)) if (text != null) files[`plugins/${id}/${rel}`] = text;
    }
    files['plugins/author-grouping/data/state.json'] = '{"mine":1}';
    Object.assign(files, PINNED_MEMO_PRESENT); // 前から使っている人の保存先＝ピン留めメモのファイルはもう在る (初めの本文の書き込みが起きない)
    files['plugins/reading-goal/manifest.json'] = JSON.stringify({ id: 'reading-goal', name: '読書目標', version: '0.1.0' });
    files['plugins/reading-goal/index.js'] = 'export function activate() {}\n';
    files['plugins/csv-export/manifest.json'] = JSON.stringify({ id: 'csv-export', name: 'CSV エクスポート', version: '0.1.0' });
    files['plugins/csv-export/index.js'] = 'export function activate() {}\n';
    return files;
}
// .seed 無し・古い版 (ハヘロの保存先と同じ形)
const oldNoSeed = (id) => { const d = samplePlugin(id); return { 'manifest.json': d['manifest.json'], 'index.js': d['index.js'] + OLD_LINE }; };
// .seed 在り・未編集・配布が新しい
const oldSeeded = (id) => { const d = samplePlugin(id); const i = d['index.js'] + OLD_LINE; return { 'manifest.json': d['manifest.json'], 'index.js': i, '.seed': seedOf(d['manifest.json'], i) }; };
// .seed 在り・編集済み
const edited = (id) => { const d = samplePlugin(id); const i = d['index.js'] + OLD_LINE; return { 'manifest.json': d['manifest.json'], 'index.js': i + '// 自分の書き換え\n', '.seed': seedOf(d['manifest.json'], i) }; };

async function boot(page, files) {
    const mock = await bootWithPluginStore(page, { files });
    await waitForHubStartupForTest(page);
    // 起動の判定 (待たない) が終わるまで
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    return mock;
}
const card = (page, id) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${id}"]`);
const hint = (page) => page.locator('#settings-master .settings-cat[data-cat="plugins-section"] .settings-cat-ds');
const snapshot = (store, skipId) => Object.fromEntries([...store.entries()].filter(([p]) => !p.startsWith(`plugins/${skipId}/`)));

async function openPluginList(page) {
    await openSettingsByClick(page, 'plugins-section');
    await expect(card(page, 'author-grouping')).toBeVisible();
}

test('(a)(f)(h) .seed 無し・古い版: 入口に件数→一覧に印→押す→確かめ→保存先が配布と同じで .seed が付く・他は変わらない', async ({ page }) => {
    const { store } = await boot(page, storeFiles({ 'dark-theme': oldNoSeed('dark-theme') }));
    // (h) 起動だけで入口に件数が出る
    await openSettingsByClick(page);
    await expect(hint(page)).toHaveText('更新 1件');
    await page.locator('#settings-master .settings-cat[data-cat="plugins-section"]').click();
    await expect(card(page, 'author-grouping')).toBeVisible();

    await expect(page.locator('#plugin-list-section .plugin-update-badge')).toHaveCount(1);
    await expect(card(page, 'dark-theme').locator('.plugin-update-badge')).toHaveText('更新あり');
    // (f) 標準でない物には印が出ず、削除ボタンが出る
    for (const id of ['reading-goal', 'csv-export']) {
        await expect(card(page, id).locator('.plugin-update-badge')).toHaveCount(0);
        await card(page, id).locator('.plugin-row-open').click();
        await expect(page.locator('#plugin-page-body [data-act="delete"]')).toBeVisible();
        await expect(page.locator('#plugin-page-body [data-act="update"]')).toHaveCount(0);
        await page.locator('#plugins-page-back').click();
    }
    const before = snapshot(store, 'dark-theme');

    await pressOnPluginPage(page, 'dark-theme', 'update');
    const cfm = page.locator('.cfm-overlay');
    await expect(cfm).toBeVisible();
    await expect(cfm.locator('.cfm-title')).toContainText('を更新しますか？');
    await expect(cfm).toContainText('書き換えた所は消えます');
    await cfm.locator('.cfm-ok').click();
    await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();

    const d = samplePlugin('dark-theme');
    await expect.poll(() => store.get('plugins/dark-theme/index.js')).toBe(d['index.js']);
    expect(store.get('plugins/dark-theme/manifest.json')).toBe(d['manifest.json']);
    expect(JSON.parse(store.get('plugins/dark-theme/.seed')).files).toEqual({ 'manifest.json': sha(d['manifest.json']), 'index.js': sha(d['index.js']) });
    expect(snapshot(store, 'dark-theme'), '他の id と data/ は変わらない').toEqual(before);
    await expect(page.locator('#plugin-list-section .plugin-update-badge')).toHaveCount(0);
    // (h) 受け入れ後に入口の件数が消える
    await expect(hint(page)).toHaveText(DEFAULT_DESC);
    await expect.poll(() => loadedPluginIds(page)).toContain('dark-theme');
});

test('(b) .seed 在り・未編集・配布が新しい: 確かめ無しで入る', async ({ page }) => {
    const { store } = await boot(page, storeFiles({ 'highlights-builtin': oldSeeded('highlights-builtin') }));
    await openPluginList(page);
    await pressOnPluginPage(page, 'highlights-builtin', 'update');
    await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
    await expect(page.locator('.cfm-overlay')).toHaveCount(0);
    await expect.poll(() => store.get('plugins/highlights-builtin/index.js')).toBe(samplePlugin('highlights-builtin')['index.js']);
});

test('(c) .seed 在り・編集済み: 確かめが出て、キャンセルなら保存先に1バイトも書かない', async ({ page }) => {
    const { store, writes } = await boot(page, storeFiles({ 'series-grouping': edited('series-grouping') }));
    await openPluginList(page);
    const before = Object.fromEntries(store);
    const w0 = writes.length;
    await pressOnPluginPage(page, 'series-grouping', 'update');
    const cfm = page.locator('.cfm-overlay');
    await expect(cfm).toBeVisible();
    await cfm.locator('.cfm-cancel').click();
    await expect(cfm).toHaveCount(0);
    expect(writes.slice(w0).filter((w) => w.path.startsWith('plugins/'))).toEqual([]);
    expect(Object.fromEntries(store)).toEqual(before);
    await expect(page.locator('#plugin-page-body [data-act="update"]')).toBeVisible();
    await page.locator('#plugins-page-back').click();
    await expect(card(page, 'series-grouping').locator('.plugin-update-badge')).toBeVisible();
});

test('(d) 全部同じ: 印0・入口は元の説明', async ({ page }) => {
    await boot(page, storeFiles());
    await openPluginList(page);
    await expect(page.locator('#plugin-list-section .plugin-update-badge')).toHaveCount(0);
    await expect(hint(page)).toHaveText(DEFAULT_DESC);
});

test('(e) 無効の標準にも印が出て、受け入れ後も無効のまま', async ({ page }) => {
    const files = storeFiles({ 'memo-templates': oldNoSeed('memo-templates') });
    files['private/settings.json'] = JSON.stringify({ disabledPlugins: ['memo-templates'] });
    const { store } = await boot(page, files);
    await openPluginList(page);
    await expect(card(page, 'memo-templates').locator('.plugin-update-badge')).toBeVisible();
    await pressOnPluginPage(page, 'memo-templates', 'update');
    await page.locator('.cfm-overlay .cfm-ok').click();
    await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
    await expect.poll(() => store.get('plugins/memo-templates/index.js')).toBe(samplePlugin('memo-templates')['index.js']);
    await expect(card(page, 'memo-templates').locator('[data-toggle-plugin]')).not.toBeChecked();
    expect(await loadedPluginIds(page)).not.toContain('memo-templates');
    expect(await page.evaluate(() => window.bookshelf.userData.settings.disabledPlugins)).toContain('memo-templates');
});

test('(g) GitHub の保存先: .seed 無し・古い版を押して入れると、リポジトリが配布と同じになる', async ({ page }) => {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    putGitHubFilesForTest(gh, storeFiles({ 'dark-theme': oldNoSeed('dark-theme') }));
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    await openPluginList(page);
    await expect(page.locator('#plugin-list-section .plugin-update-badge')).toHaveCount(1);
    await pressOnPluginPage(page, 'dark-theme', 'update');
    await page.locator('.cfm-overlay .cfm-ok').click();
    await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
    const d = samplePlugin('dark-theme');
    await expect.poll(() => readGitHubFileForTest(gh, 'plugins/dark-theme/index.js'), { timeout: 20_000 }).toBe(d['index.js']);
    expect(readGitHubFileForTest(gh, 'plugins/dark-theme/manifest.json')).toBe(d['manifest.json']);
    expect(JSON.parse(readGitHubFileForTest(gh, 'plugins/dark-theme/.seed')).files['index.js']).toBe(sha(d['index.js']));
    expect(readGitHubFileForTest(gh, 'plugins/author-grouping/data/state.json')).toBe('{"mine":1}');
});
