// イシュー#951: プラグインのページ (#/plugins) の札に、injectCSS を使うだけの物へ「見た目」が誤って付かない。
// 札は manifest の categories が先・無ければ登録からの推定。推定は injectCSS を theme に数えない (js/plugin-api.js getPluginContributions)。
// 起動と保存先の模擬は plugins-page.spec.js と同じ形。公式の物の id は helpers/standard-plugins.js から読む。
import { createHash } from 'node:crypto';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { STANDARD_IDS } from './helpers/standard-plugins.js';

const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.2.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2);

function storeFiles() {
    const files = {};
    STANDARD_IDS.forEach((id) => {
        const d = samplePlugin(id);
        files[`plugins/${id}/manifest.json`] = d['manifest.json'];
        files[`plugins/${id}/index.js`] = d['index.js'];
        files[`plugins/${id}/.seed`] = seedOf(d['manifest.json'], d['index.js']);
    });
    // 外のプラグインの形: categories を書かず、自分の部品にだけ CSS を当てて設定を出す
    files['plugins/style-probe/manifest.json'] = JSON.stringify({ id: 'style-probe', name: '札の検査', version: '0.1.0', description: '自分の部品にだけ CSS を当てる' });
    files['plugins/style-probe/index.js'] = "export function activate(api) { api.injectCSS('p', '.style-probe{color:red}'); api.registerSettings((host) => { host.textContent = 'x'; }); }\n";
    return files;
}

const badges = (page, id) => page.locator(`#plugins-page .plugin-card-v2[data-plugin-id="${id}"] .plugin-cat-badge`);

test('札: injectCSS だけの物に「見た目」が付かず、宣言した物は宣言どおり', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await bootWithPluginStore(page, { files: storeFiles() });
    await waitForAppLoaded(page);
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);

    await openSettingsByClick(page);
    if (!(await page.locator('#plugins-page.show').count())) await page.locator('#settings-master .settings-cat[data-cat="plugins-section"]').click();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });

    // (a) 外の形: 推定の道で「設定」だけ (「見た目」が無い)
    await expect(badges(page, 'style-probe')).toHaveText(['設定'], { timeout: 15_000 });
    // (b) 本物のテーマ (categories で theme を宣言) は「見た目」「コマンド」のまま
    await expect(badges(page, 'dark-theme')).toHaveText(['見た目', 'コマンド']);
    // (c) memo-templates (injectCSS を使う) は「長文メモ」だけ
    await expect(badges(page, 'memo-templates')).toHaveText(['長文メモ']);
    // 推定そのものも theme を返さない
    expect(await page.evaluate(() => window.bookshelf.pluginAPI.getPluginContributions('style-probe'))).toEqual(['settings']);
    expect(errors).toEqual([]);
});
