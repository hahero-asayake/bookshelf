// イシュー#1000: ピン留めメモ (widget-pack 0.8.0) の「編集」はカードの「…」のメニューの中 (本体の口 menuItems・widgetMenuAvailable)。
// 経路を通す: カードの「…」→「編集」→ 本体の Markdown の面 → 打つ → 完了 → 読む表示・保存先のファイル。
// 読む表示に「編集」のボタンは無く、本文を押しても面は開かない (リンクだけ動く)。「…」が出ない形 (切り替え '0') は前の「編集」のボタン。
// 保存先はハブの模擬 (tests/e2e/helpers/plugin-store.js)。リンク先は context.route で止め、本番へ通信しない。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { openPinnedMemoMenuEdit } from './helpers/pinned-memo.js';

const MAIN_FILE = 'plugins/widget-pack/data/pinned-memo.json';
const fileOf = (key) => (key === 'main' ? MAIN_FILE : `plugins/widget-pack/data/pinned-memo-${key}.json`);
const memoFile = (text) => JSON.stringify({ v: 1, text, at: '2026-12-19T00:00:00.000Z' });
const remoteText = (mock, key) => { const t = mock.store.get(fileOf(key)); return t ? JSON.parse(t).text : null; };
const layoutFiles = (widgets) => ({ 'private/main.json': JSON.stringify({ home: { widgets } }) });
const cardsOf = (page) => page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]');
const face = (page) => page.locator('#md-face');
const ONE = [{ id: 'pinned-memo', span: 12, config: { memo: 'main' } }];
const TWO = [{ id: 'pinned-memo', span: 6, config: { memo: 'main' } }, { id: 'pinned-memo', span: 6, config: { memo: 'm2' } }];
const LINK = 'https://example.com/pm-1000';

async function goHome(page) {
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
    const vw = page.viewportSize().width;
    if (vw <= 900 && await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(vw - 8, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
}
const faceValue = (page) => page.evaluate(() => document.querySelector('#md-face .CodeMirror')?.CodeMirror?.getValue() ?? null);
// 今フォーカスの在る所 (面を閉じた後の行き先を記録する)
const activeDesc = (page) => page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'body';
    const card = a.closest('.dashboard-widget');
    return `${a.tagName.toLowerCase()}.${[...a.classList].join('.')}${card ? ` in ${card.dataset.widgetId}` : ''}`;
});

for (const V of [{ name: '1280', width: 1280, height: 900 }, { name: '390', width: 390, height: 844 }]) {
    test.describe(`ピン留めメモの「…」の「編集」(0.8.0) ${V.name}`, () => {
        test.use({ viewport: { width: V.width, height: V.height } });

        test('①⑥「…」→「編集」→ 面 → 打つ → 完了: 読む表示と保存先に入る・閉じた後は「…」へフォーカスが戻る', async ({ page }) => {
            const errors = [];
            page.on('pageerror', (e) => errors.push(e.message));
            const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile('前の行') } });
            await goHome(page);
            const card = cardsOf(page).first();
            await expect(card.locator('.wp-pm-view')).toContainText('前の行', { timeout: 20_000 });
            await expect(card.locator('.wp-pm-toggle')).toBeHidden();
            await expect(card.locator('.wp-pm')).toHaveClass(/wp-pm--menu/);
            // メニューの並び: プラグインの「編集」が本体の項目の前・「外す」は一番下
            await card.locator('.widget-menu-btn').click();
            await expect(page.locator('#widget-op-menu button[role="menuitem"]')).toHaveText(['編集', '後ろに追加', '外す']);
            await page.keyboard.press('Escape');
            await expect(page.locator('#widget-op-menu')).toHaveCount(0);
            await openPinnedMemoMenuEdit(page, card);
            await expect(face(page)).toHaveClass(/show/);
            expect(await faceValue(page)).toBe('前の行');
            await page.evaluate(() => { const cm = document.querySelector('#md-face .CodeMirror').CodeMirror; cm.focus(); cm.setCursor(cm.lineCount(), 0); });
            await page.keyboard.press('Enter');
            await page.keyboard.type('足した行');
            await page.locator('#md-face-fs-done').click();
            await expect(face(page)).not.toHaveClass(/show/);
            await expect(card.locator('.wp-pm-view')).toContainText('足した行');
            await expect(card.locator('.wp-pm-toggle')).toBeHidden();
            await expect.poll(() => remoteText(mock, 'main'), { timeout: 15_000 }).toBe('前の行\n足した行');
            // ⑥ 面を閉じた後のフォーカスの行き先
            const where = await activeDesc(page);
            test.info().annotations.push({ type: 'focus-after-face', description: where });
            await expect(card.locator('.widget-menu-btn')).toBeFocused();
            expect(errors).toEqual([]);
        });

        test('② 読む表示に「編集」のボタンは無く、本文を押しても面は開かない・本文のリンクは動く', async ({ page, context }) => {
            const opened = [];
            await context.route(`${LINK}**`, (route) => { opened.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }); });
            await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile(`一行目\n\n[リンク](${LINK})`) } });
            await goHome(page);
            const card = cardsOf(page).first();
            const view = card.locator('.wp-pm-view');
            await expect(view.locator('a')).toHaveText('リンク', { timeout: 20_000 });
            await expect(card.locator('.wp-pm-toggle')).toBeHidden();
            await view.locator('p').first().click();
            await page.waitForTimeout(500);
            await expect(page.locator('#md-face.show')).toHaveCount(0);
            await expect(card.locator('textarea.widget-pinned-memo')).toBeHidden();
            const [tab] = await Promise.all([context.waitForEvent('page'), view.locator('a').click()]);
            await expect.poll(() => opened.length).toBeGreaterThan(0);
            expect(opened[0]).toContain(LINK);
            await tab.close();
            await expect(page.locator('#md-face.show')).toHaveCount(0);
        });

        test('③ 空の時は「メモを書く」の1行のまま・「…」の「編集」でも面が開く', async ({ page }) => {
            const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE) } });
            await goHome(page);
            const card = cardsOf(page).first();
            await expect(card.locator('.wp-pm-write')).toBeVisible({ timeout: 20_000 });
            await expect(card.locator('.wp-pm-toggle')).toBeHidden();
            await openPinnedMemoMenuEdit(page, card);
            await expect(face(page)).toHaveClass(/show/);
            expect(await faceValue(page)).toBe('');
            await face(page).locator('.CodeMirror').click();
            await page.keyboard.type('はじめ');
            await page.locator('#md-face-fs-done').click();
            await expect(card.locator('.wp-pm-view')).toContainText('はじめ');
            await expect.poll(() => remoteText(mock, 'main'), { timeout: 15_000 }).toBe('はじめ');
        });

        test('④ 「…」が出ない形 (切り替え 0) では前の「編集」のボタンで面が開く', async ({ page }) => {
            await page.addInitScript(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); });
            await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile('前の行') } });
            await goHome(page);
            const card = cardsOf(page).first();
            await expect(card.locator('.wp-pm-view')).toContainText('前の行', { timeout: 20_000 });
            await expect(card.locator('.widget-menu-btn')).toHaveCount(0);
            await expect(card.locator('.wp-pm')).not.toHaveClass(/wp-pm--menu/);
            await expect(card.locator('.wp-pm-toggle')).toHaveText('編集');
            await card.locator('.wp-pm-toggle').click();
            await expect(face(page)).toHaveClass(/show/);
            expect(await faceValue(page)).toBe('前の行');
        });

        test('⑤ 2枚置いて、2枚目の「…」の「編集」で書くと2枚目だけ変わる', async ({ page }) => {
            const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(TWO), [MAIN_FILE]: memoFile('一枚目'), [fileOf('m2')]: memoFile('二枚目') } });
            await goHome(page);
            await expect(cardsOf(page)).toHaveCount(2, { timeout: 20_000 });
            const second = cardsOf(page).nth(1);
            await expect(second.locator('.wp-pm-view')).toContainText('二枚目', { timeout: 20_000 });
            await openPinnedMemoMenuEdit(page, second);
            await expect(face(page)).toHaveClass(/show/);
            expect(await faceValue(page)).toBe('二枚目');
            await page.evaluate(() => { const cm = document.querySelector('#md-face .CodeMirror').CodeMirror; cm.setValue('二枚目を変えた'); cm.focus(); });
            await page.locator('#md-face-fs-done').click();
            await expect(face(page)).not.toHaveClass(/show/);
            await expect(second.locator('.wp-pm-view')).toHaveText('二枚目を変えた');
            await expect(cardsOf(page).first().locator('.wp-pm-view')).toHaveText('一枚目');
            await expect.poll(() => remoteText(mock, 'm2'), { timeout: 15_000 }).toBe('二枚目を変えた');
            expect(remoteText(mock, 'main')).toBe('一枚目');
        });
    });
}
