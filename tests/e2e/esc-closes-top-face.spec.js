// Esc は一番上の面から1枚ずつ閉じる。
// a. PC 幅で本の詳細を開いたまま、設定→プラグイン→プラグインの設定を開いた時、下の本の詳細が先に閉じない
// b. ⌘K のコマンドで開いた面は、出た直後の Esc 1回で閉じる (閉じたパレットの入力欄が Esc を取らない)
// 試験用のプラグインは保存先に置き、起動の読込から動かす。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, pluginsPageOn } from './helpers/settings.js';
import { openCommandPalette } from './helpers/nav.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';

const PROBE_JS = `
export function activate(api) {
  api.registerCommand({ id: 'probe-overlay', title: 'Probe 面を開く', run() {
    const d = document.createElement('p'); d.className = 'probe-ov'; d.textContent = 'probe';
    api.openOverlay({ title: 'Probe', content: d });
  } });
  // プラグインの設定の面 (Esc の順の場面で開く。#911 で widget-pack は設定のページの欄を持たなくなった)
  api.registerSettings((host) => { host.textContent = 'probe settings'; });
}
`;
const FILES = {
    'plugins/probe/manifest.json': JSON.stringify({ id: 'probe', name: 'Probe', version: '0.1.0', files: ['index.js'] }),
    'plugins/probe/index.js': PROBE_JS
};

async function boot(page) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await bootWithPluginStore(page, { files: FILES, plugins: { 'widget-pack': samplePlugin('widget-pack') } });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['probe', 'widget-pack']));
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
}

const faces = (page) => page.evaluate(() => ({
    pluginSettings: !!document.querySelector('#plugin-settings-modal.show'),
    settings: !!document.querySelector('#settings-modal.show'),
    bookDetail: document.body.classList.contains('book-detail-pinned'),
}));

test('本の詳細を開いたまま開いたプラグインの設定は、Esc で上から1枚ずつ閉じる', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { location.hash = '#book/B0PS000001'; });
    await expect(page.locator('#book-detail-pane .star-rating').first()).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => faces(page)).toEqual({ pluginSettings: false, settings: false, bookDetail: true });

    await openSettingsByClick(page, 'plugins-section');
    await page.locator('#plugin-list-section .plugin-card-v2[data-plugin-id="probe"] [data-settings-plugin]').click();
    await expect(page.locator('#plugin-settings-modal')).toHaveClass(/show/);
    await expect.poll(() => faces(page)).toEqual({ pluginSettings: true, settings: true, bookDetail: true });

    await page.keyboard.press('Escape');
    await expect.poll(() => faces(page)).toEqual({ pluginSettings: false, settings: true, bookDetail: true });
    // イシュー#943: プラグインの専用ページ (設定の上に積む面) も1枚として閉じ、設定の一覧へ戻る
    if (await pluginsPageOn(page)) {
        await expect(page.locator('#plugins-page')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#plugins-page')).toBeHidden();
        await expect.poll(() => faces(page)).toEqual({ pluginSettings: false, settings: true, bookDetail: true });
    }
    await page.keyboard.press('Escape');
    await expect.poll(() => faces(page)).toEqual({ pluginSettings: false, settings: false, bookDetail: true });
    await page.keyboard.press('Escape');
    await expect.poll(() => faces(page)).toEqual({ pluginSettings: false, settings: false, bookDetail: false });
});

test('⌘K のコマンドで開いた面は、出た直後の Esc 1回で閉じる (10回)', async ({ page }) => {
    await boot(page);
    for (let i = 0; i < 10; i++) {
        await openCommandPalette(page);
        await page.locator('#cmdk-input').fill('Probe');
        await expect(page.locator('#cmdk-results')).toContainText('Probe 面を開く');
        await page.keyboard.press('Enter');
        await expect(page.locator('#cmdk-input')).toBeHidden();
        await expect(page.locator('.probe-ov')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.locator('.probe-ov'), `${i + 1}回目`).toHaveCount(0, { timeout: 2_000 });
    }
});
