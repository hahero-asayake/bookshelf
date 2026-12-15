// イシュー#943: プラグインの専用ページ (#/plugins・面 plugins-page・親は設定の一覧)。
// 経路を通す形で確かめる (行を押す・URL を直に開く・再読み込み・ESC・←・戻る・⌘K)。
// 公式の物の id と数は helpers/standard-plugins.js から読む (spec に直書きしない＝公式は増えうる)。
import { createHash } from 'node:crypto';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { expectFocusIn } from './helpers/keys.js';
import { STANDARD_IDS } from './helpers/standard-plugins.js';

const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.2.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2);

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
        files['plugins/reading-goal/manifest.json'] = JSON.stringify({ id: 'reading-goal', name: '読書目標', version: '0.1.0', description: '年の目標' });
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
    await expect(page.locator('[data-plugin-group="official"] .plugin-card-v2').first()).toBeVisible({ timeout: 15_000 });
}

// ページの本文の下端からはみ出した量 (＝そこまで送る量 px)
async function sendTo(page, sel) {
    return page.evaluate((s) => {
        const body = document.getElementById('plugins-page-body');
        const el = document.querySelector(s);
        if (!body || !el) return null;
        return Math.max(0, Math.round(el.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom));
    }, sel);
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

    test(`更新が1件の時、ページの見出しの横と設定の行に出る (${width})`, async ({ page }) => {
        const errors = await boot(page, { width });
        await openSettingsByClick(page);
        const badge = row(page).locator('.settings-cat-badge');
        await expect(badge).toBeVisible();
        await expect(badge).toContainText('1');
        await row(page).click();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        const link = page.locator('[data-plugin-group="official"] [data-jump-update]');
        await expect(link).toBeVisible();
        await expect(link).toContainText('1');
        // 押すと更新のあるカードへ送る
        await link.click();
        await expect(page.locator('.plugin-card-update').first()).toBeInViewport();
        expect(errors).toEqual([]);
    });
}

test('更新が0件の時は、設定の行の札も見出しの横の知らせも出ない (390)', async ({ page }) => {
    const errors = await boot(page, { width: 390, update: false });
    await openSettingsByClick(page);
    await expect(row(page).locator('.settings-cat-badge')).toBeHidden();
    await row(page).click();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/);
    await expect(page.locator('[data-jump-update]')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('390: 公式の物が全部並び、「更新する」と「URL から入れる」までの送る量が step3 の数を超えない', async ({ page }) => {
    const errors = await boot(page, { width: 390 });
    await openPageFromRow(page);
    // 公式の群に公式の物が全部、拡張の群に自分で入れた物が並ぶ
    const officialIds = await page.locator('[data-plugin-group="official"] .plugin-card-v2').evaluateAll((els) => els.map((e) => e.dataset.pluginId).sort());
    expect(officialIds).toEqual([...STANDARD_IDS].sort());
    await expect(page.locator('[data-plugin-group="own"] .plugin-card-v2')).toHaveCount(2);
    // 「更新する」: 本文を送って届く量 (step3 の実測 402px＋公式が1つ増えた時の1枚分の余裕)。見出しの横のリンクなら 0
    const upd = await sendTo(page, '.plugin-card-update');
    expect(upd).not.toBeNull();
    expect(upd).toBeLessThanOrEqual(402 + 260);
    expect(await sendTo(page, '[data-jump-update]')).toBe(0);
    // 「URL から入れる」: 頭の1行は送らずに見え、押すと畳みが開いて URL の欄まで送る
    expect(await sendTo(page, '#plugin-install-jump')).toBe(0);
    await page.locator('#plugin-install-jump').click();
    await expect(page.locator('#plugin-add-advanced')).toHaveAttribute('open', '');
    await expect(page.locator('#plugin-repo-url')).toBeInViewport();
    // 横のはみ出し 0
    expect(await page.evaluate(() => { const b = document.getElementById('plugins-page-body'); return b.scrollWidth - b.clientWidth; })).toBe(0);
    expect(errors).toEqual([]);
});

test('既定で畳む所が畳まれている (入れる道・カードの「詳しく」)', async ({ page }) => {
    const errors = await boot(page, { width: 390 });
    await openPageFromRow(page);
    await expect(page.locator('#plugin-add-advanced')).not.toHaveAttribute('open', '');
    await expect(page.locator('#plugin-repo-url')).toBeHidden();
    const more = page.locator('#plugins-page-body .pcard-more');
    expect(await more.count()).toBeGreaterThan(0);
    for (const open of await more.evaluateAll((els) => els.map((e) => e.open === true))) expect(open).toBe(false);
    expect(errors).toEqual([]);
});

test('自分で入れた物が0個の時は、拡張の群に文1行だけを出す', async ({ page }) => {
    const errors = await boot(page, { width: 390, own: false });
    await openPageFromRow(page);
    await expect(page.locator('[data-plugin-group="own"] .plugin-card-v2')).toHaveCount(0);
    await expect(page.locator('[data-plugin-group="own"] .plugin-group-empty')).toHaveText('入れた拡張はまだありません。');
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

test('切り替え bookshelf.flag.pluginsPage=0 の時は、行を押すと今の設定の節が開く', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pluginsPage', '0'); } catch (_) { /* no-op */ } });
    const errors = await boot(page, { width: 1280 });
    await openSettingsByClick(page);
    await row(page).click();
    await expect(page.locator('#plugins-section')).toHaveJSProperty('open', true);
    await expect(page.locator('#plugins-section #plugin-list-section')).toBeVisible();
    await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
    expect(errors).toEqual([]);
});
