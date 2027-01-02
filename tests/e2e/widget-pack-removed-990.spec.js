// イシュー#990: 外したピン留めメモを戻す入口と「削除する」。
// 経路を通す: 本文が空のカードの「外したメモが N 件あります」→ 一覧 →「元に戻す」(行の鍵の付け替え) /「削除する」(確認の箱の後)。
// 保存先はハブの模擬 (tests/e2e/helpers/plugin-store.js)。本番へ通信しない。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const DIR = 'plugins/widget-pack/data/';
const MAIN_FILE = `${DIR}pinned-memo.json`;
const fileOf = (key) => (key === 'main' ? MAIN_FILE : `${DIR}pinned-memo-${key}.json`);
const memoFile = (text) => JSON.stringify({ v: 1, text, at: '2026-12-19T00:00:00.000Z' });
const remoteText = (mock, key) => { const t = mock.store.get(fileOf(key)); return t ? JSON.parse(t).text : null; };
const memoKeys = (mock) => JSON.parse(mock.store.get('private/main.json')).home.widgets.filter((w) => w.id === 'pinned-memo').map((w) => w.config?.memo ?? null);
const cardsOf = (page) => page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]');
// 主に本文・2枚目 (m3) は空・m2 は並びに無い (外したメモ)
const FILES = {
    'private/main.json': JSON.stringify({ home: { widgets: [{ id: 'pinned-memo', span: 6, config: { memo: 'main' } }, { id: 'pinned-memo', span: 6, config: { memo: 'm3' } }] } }),
    [MAIN_FILE]: memoFile('主の本文'),
    [fileOf('m2')]: memoFile('外した二枚目の本文'),
};

async function goHome(page) {
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
    await expect(cardsOf(page)).toHaveCount(2, { timeout: 20_000 });
}

test.use({ viewport: { width: 1280, height: 900 } });

test('空のカードに入口 →「元に戻す」で本文が出て、行の鍵が付け替わり、再読み込みで残る。主と本文の在るカードには入口が出ない', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...FILES } });
    await goHome(page);
    const empty = cardsOf(page).nth(1);
    const entry = empty.locator('.wp-pm-removed');
    await expect(entry).toBeVisible({ timeout: 20_000 });
    await expect(entry).toHaveText('外したメモが 1 件あります');
    // 本文の在るカード (主) には出ない: 起動の直後は端末が空でも、保存先から本文を取った後に入口を残さない
    await expect(cardsOf(page).first().locator('.wp-pm-view')).toContainText('主の本文');
    await page.waitForTimeout(1000);
    await expect(cardsOf(page).first().locator('.wp-pm-removed')).toBeHidden();
    await entry.click();
    const rows = empty.locator('.wp-pm-removed-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('外した二枚目の本文');
    await expect(rows.first()).not.toContainText('主の本文'); // 主は一覧に出ない
    await rows.first().locator('.wp-pm-restore').click();
    await expect(empty.locator('.wp-pm-view')).toContainText('外した二枚目の本文');
    await expect(empty.locator('.wp-pm-removed')).toBeHidden();
    await expect.poll(() => memoKeys(mock), { timeout: 15_000 }).toEqual(['main', 'm2']);
    expect(await page.evaluate(() => localStorage.getItem('bookshelf_pinnedMemo_v1:m3'))).toBeNull();
    await page.reload();
    await goHome(page);
    await expect(cardsOf(page).nth(1).locator('.wp-pm-view')).toContainText('外した二枚目の本文', { timeout: 20_000 });
    expect(remoteText(mock, 'm2')).toBe('外した二枚目の本文');
});

test('「削除する」→ 確認で取り消すと残る → もう一度「削除する」→ 確かめるとファイルと端末の値が無くなり、入口が消える', async ({ page }) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem('s990')) { sessionStorage.setItem('s990', '1'); localStorage.setItem('bookshelf_pinnedMemo_v1:m2', '外した二枚目の本文'); localStorage.setItem('bookshelf_pinnedMemo_sync_v1:m2', JSON.stringify({ v: 1, base: '外した二枚目の本文' })); } });
    const mock = await bootWithPluginStore(page, { files: { ...FILES } });
    await goHome(page);
    const empty = cardsOf(page).nth(1);
    await empty.locator('.wp-pm-removed').click();
    const row = empty.locator('.wp-pm-removed-row').first();
    await row.locator('.wp-pm-delete').click();
    await expect(page.locator('.cfm-box')).toContainText('外した二枚目の本文');
    await page.locator('.cfm-cancel').click();
    await expect(page.locator('.cfm-overlay')).toHaveCount(0);
    expect(mock.store.has(fileOf('m2'))).toBe(true);
    await row.locator('.wp-pm-delete').click();
    await page.locator('.cfm-ok').click();
    await expect.poll(() => mock.store.has(fileOf('m2')), { timeout: 15_000 }).toBe(false);
    await expect(empty.locator('.wp-pm-removed')).toBeHidden();
    expect(await page.evaluate(() => [localStorage.getItem('bookshelf_pinnedMemo_v1:m2'), localStorage.getItem('bookshelf_pinnedMemo_sync_v1:m2')])).toEqual([null, null]);
    expect(remoteText(mock, 'main')).toBe('主の本文');
});

test('一覧を読めない (未接続・読めない時と同じ＝listPluginFiles が例外) 本体では入口が出ない', async ({ page }) => {
    await page.addInitScript(() => {
        const patch = () => { const C = window.BookshelfPluginAPI; if (!C) { setTimeout(patch, 0); return; } C.prototype.listPluginFiles = async () => { throw new Error('未接続'); }; };
        patch();
    });
    await bootWithPluginStore(page, { files: { ...FILES } });
    await goHome(page);
    const empty = cardsOf(page).nth(1);
    await expect(empty.locator('.wp-pm-write')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await expect(empty.locator('.wp-pm-removed')).toBeHidden();
});

test('面を開けない・一覧の口が無い本体 (openMarkdownEditor が null) でも、欄の姿で入口は出さない', async ({ page }) => {
    await page.addInitScript(() => {
        const patch = () => { const C = window.BookshelfPluginAPI; if (!C) { setTimeout(patch, 0); return; } C.prototype.listPluginFiles = undefined; };
        patch();
    });
    await bootWithPluginStore(page, { files: { ...FILES } });
    await goHome(page);
    await page.waitForTimeout(1500);
    await expect(cardsOf(page).nth(1).locator('.wp-pm-removed')).toBeHidden();
});
