// イシュー#943: プラグインの専用ページ (#/plugins・面 plugins-page・親は設定の一覧)。
// 経路を通す形で確かめる (行を押す・URL を直に開く・再読み込み・ESC・←・戻る・⌘K)。
// 公式の物の id と数は helpers/standard-plugins.js から読む (spec に直書きしない＝公式は増えうる)。
import { createHash } from 'node:crypto';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, openPluginAdd } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { expectFocusIn } from './helpers/keys.js';
import { STANDARD_IDS } from './helpers/standard-plugins.js';

const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.2.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2);

// 説明の長いプラグイン (畳んだ説明を開いた時に崩れないか)。csv-export は説明が空
const LONG_DESC = '年の目標を立てて、読み終えた冊数を数えます。'.repeat(8) + 'とても長い英字の続きAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// 保存先の模擬: 公式の物を全部置き、末尾の1つだけ中身を古くする (＝更新が1件)。own=true で自分で入れた物を2つ足す
function storeFiles({ own, update = true }) {
    const files = {};
    STANDARD_IDS.forEach((id, k) => {
        const d = samplePlugin(id);
        const idx = (update && k === STANDARD_IDS.length - 1) ? d['index.js'] + '\n// old\n' : d['index.js'];
        files[`plugins/${id}/manifest.json`] = d['manifest.json'];
        files[`plugins/${id}/index.js`] = idx;
        files[`plugins/${id}/.seed`] = seedOf(d['manifest.json'], idx);
    });
    if (own) {
        files['plugins/reading-goal/manifest.json'] = JSON.stringify({ id: 'reading-goal', name: '読書目標', version: '0.1.0', description: LONG_DESC });
        files['plugins/reading-goal/index.js'] = 'export function activate() {}\n';
        files['plugins/csv-export/manifest.json'] = JSON.stringify({ id: 'csv-export', name: 'CSV エクスポート', version: '0.1.0' });
        files['plugins/csv-export/index.js'] = 'export function activate() {}\n';
    }
    return files;
}

async function boot(page, { width = 390, own = true, update = true } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await bootWithPluginStore(page, { files: storeFiles({ own, update }) });
    await waitForAppLoaded(page);
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    return errors;
}

const row = (page) => page.locator('#settings-master .settings-cat[data-cat="plugins-section"]');

async function openPageFromRow(page) {
    await openSettingsByClick(page);
    // openSettingsByClick は一覧で止まる (targetId 無し)。行を押してページへ
    if (!(await page.locator('#plugins-page.show').count())) await row(page).click();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
    await expect(page.locator('[data-plugin-group="official"] .plugin-row').first()).toBeVisible({ timeout: 15_000 });
}

for (const width of [390, 1280]) {
    test(`設定の行から開き、ESC・← で設定の一覧に戻る (${width})`, async ({ page }) => {
        const errors = await boot(page, { width });
        await openPageFromRow(page);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/plugins');
        await expectFocusIn(page, '#plugins-page');
        // ESC: ページだけ閉じて設定の一覧
        await page.keyboard.press('Escape');
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/settings');
        // ←: 同じく設定の一覧
        await row(page).click();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        await page.locator('#plugins-page-back').click();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/settings');
        expect(errors).toEqual([]);
    });

    test(`#/plugins を直に開く・再読み込みで同じ画面・戻るで設定の一覧 (${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto('index.html#/plugins');
        await waitForAppLoaded(page);
        await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await page.reload();
        await waitForAppLoaded(page);
        await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
        expect(await page.evaluate(() => location.hash)).toBe('#/plugins');
        // 戻る (スマホの戻る＝履歴): 行から開き直して1段戻ると設定の一覧
        await page.locator('#plugins-page-back').click();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await row(page).click();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

}

test('設定の行の件数: 更新が1件の時は「更新 1件」', async ({ page }) => {
    await boot(page, { width: 390 });
    await openSettingsByClick(page);
    await expect(row(page).locator('.settings-cat-ds')).toHaveText('更新 1件'); // 件数は行の2段目の字 (イシュー#1113)
});

test('更新が0件の時は、設定の行の件数も「更新あり」も出ない (390)', async ({ page }) => {
    const errors = await boot(page, { width: 390, update: false });
    await openSettingsByClick(page);
    await expect(row(page).locator('.settings-cat-ds')).toHaveText('追加・削除・有効化');
    await row(page).click();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/);
    await expect(page.locator('.plugin-row').first()).toBeVisible();
    await expect(page.locator('.plugin-update-badge')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('⌘K の「プラグインを開く」で専用ページが開く (1280)', async ({ page }) => {
    const errors = await boot(page, { width: 1280 });
    await page.keyboard.press('Control+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type('プラグインを開く');
    await expect(page.locator('#cmdk-results')).toContainText('プラグインを開く');
    await page.keyboard.press('Enter');
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/plugins');
    expect(errors).toEqual([]);
});

test('保存先なしで専用ページを開くと、公式の箱と絞り込みは出ず、「プラグインを追加」の行は出る (390)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('index.html#/plugins');
    await waitForAppLoaded(page);
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
    await expect(page.locator('#plugin-list-section')).toContainText('保存先', { timeout: 15_000 });
    await expect(page.locator('[data-plugin-group="official"]')).toBeHidden();
    await expect(page.locator('#plugin-search-row')).toBeHidden();
    await expect(page.locator('#plugin-add-open')).toBeVisible();
    expect(errors).toEqual([]);
});

// イシュー#990: 保存先が無い間は URL から入れる欄と［追加］が押せない形 (aria-disabled) で、理由の1行が横に出る。押すと同じ意味の toast
for (const width of [390, 1280]) {
    test(`保存先なし: URL の欄と［追加］は aria-disabled・理由の1行が出る・押すと toast で止まる (${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto('index.html#/plugins');
        await waitForAppLoaded(page);
        await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
        await expect(page.locator('#plugin-list-section')).toContainText('保存先', { timeout: 15_000 });
        await openPluginAdd(page);
        await expect(page.locator('#plugin-repo-url')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#install-plugin-btn')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#plugin-install-reason')).toBeVisible();
        await expect(page.locator('#plugin-install-reason')).toHaveText('先に「同期」で保存先を選びます。');
        // aria-disabled は Playwright が押せない物として待つ＝force で押す (人の指は届く・押すと理由を知らせる)
        await page.locator('#install-plugin-btn').click({ force: true });
        await expect(page.locator('.toast', { hasText: '先に「同期」で保存先を選んでください。' })).toBeVisible();
        const docW = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(docW).toBeLessThanOrEqual(width);
    });
}

test('保存先あり: URL の欄と［追加］は押せる形で、理由の1行は出ない (390)', async ({ page }) => {
    await boot(page, { width: 390 });
    await openPageFromRow(page);
    await openPluginAdd(page);
    await expect(page.locator('#install-plugin-btn')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#plugin-repo-url')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#plugin-install-reason')).toBeHidden();
});
