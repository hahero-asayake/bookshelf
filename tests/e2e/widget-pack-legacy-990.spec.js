// イシュー#990: 前の字の初めの本文 (0.5.0〜0.6.0 が入れていた字) を新しい字へ。主だけ・行ごとに照らし、1字も違わない行だけ替える。
// 経路を通す: 保存先 (ハブの模擬) に前の字を置いて開く → 画面と保存先のファイルが新しい字。本人が手を入れた本文のファイルは1バイトも変わらない。
// 保存先はハブの模擬 (tests/e2e/helpers/plugin-store.js)。本番へ通信しない。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { PINNED_MEMO_STARTER_TEXT as V050_STARTER } from '../fixtures/widget-pack-0.5.0/index.js';
import { PINNED_MEMO_STARTER_TEXT as NEW_STARTER } from '../../plugins-sample/widget-pack/index.js';

const MAIN_FILE = 'plugins/widget-pack/data/pinned-memo.json';
const memoFile = (text) => JSON.stringify({ v: 1, text, at: '2026-12-19T00:00:00.000Z' });
const remoteText = (mock) => { const t = mock.store.get(MAIN_FILE); return t ? JSON.parse(t).text : null; };
const LAYOUT = { 'private/main.json': JSON.stringify({ home: { widgets: [{ id: 'pinned-memo', span: 6, config: { memo: 'main' } }] } }) };
const OLD_LINK = V050_STARTER.split('\n')[2];
const NEW_LINK = NEW_STARTER.split('\n')[2];
const card = (page) => page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first();

async function goHome(page) {
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
}

test.use({ viewport: { width: 1280, height: 900 } });

test('保存先が前の字の全文 → 画面とファイルが新しい字になり、再読み込みでも新しい字', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...LAYOUT, [MAIN_FILE]: memoFile(V050_STARTER) } });
    await goHome(page);
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe(NEW_STARTER);
    await expect(card(page).locator('.wp-pm-view')).toContainText('ほかの人が公開した記事を見る');
    await expect(card(page).locator('.wp-pm-view')).not.toContainText('新着の記事を見る');
    await page.reload();
    await goHome(page);
    await expect(card(page).locator('.wp-pm-view')).toContainText('ほかの人が公開した記事を見る', { timeout: 20_000 });
    expect(remoteText(mock)).toBe(NEW_STARTER);
});

test('保存先がリンクの行だけ (1行目を本人が消した形) → その行だけ新しい字になる', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...LAYOUT, [MAIN_FILE]: memoFile(OLD_LINK) } });
    await goHome(page);
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe(NEW_LINK);
    await expect(card(page).locator('.wp-pm-view a')).toHaveText('ほかの人が公開した記事を見る');
    // 書くのは置き換えの1回だけ: 2回目の起動では書かない (ファイルの at も含めて1バイトも変わらない)
    const once = mock.store.get(MAIN_FILE);
    await page.waitForTimeout(1500);
    expect(mock.store.get(MAIN_FILE)).toBe(once);
    await page.reload();
    await goHome(page);
    await expect(card(page).locator('.wp-pm-view a')).toHaveText('ほかの人が公開した記事を見る', { timeout: 20_000 });
    await page.waitForTimeout(1500);
    expect(mock.store.get(MAIN_FILE)).toBe(once);
});

test('本人が手を入れた本文 (前の字の行に1字足した) のファイルは1バイトも変わらない', async ({ page }) => {
    const text = `自分のメモ\n\n${OLD_LINK} `;
    const raw = memoFile(text);
    const mock = await bootWithPluginStore(page, { files: { ...LAYOUT, [MAIN_FILE]: raw } });
    await goHome(page);
    await expect(card(page).locator('.wp-pm-view')).toContainText('自分のメモ', { timeout: 20_000 });
    await page.waitForTimeout(1500); // 読んで突き合わせた後も書かない事を確かめる
    expect(mock.store.get(MAIN_FILE)).toBe(raw);
    expect(await page.evaluate(() => localStorage.getItem('bookshelf_pinnedMemo_v1'))).toBe(text);
});
