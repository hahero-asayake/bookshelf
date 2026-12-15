// イシュー#935 (U-6a): キーで届かなかったホームの面とメニューを、キーボードだけで通す。
//
// 決まり (keyboard-only-paths.spec.js と同じ):
// - 起動と見本の用意の後は page.keyboard だけで操作する。click・tap・locator.focus()・evaluate での操作は使わない。evaluate は状態を読むだけ。
// - 待ちは expect.poll か toBeVisible。
// - 幅と入力の形は PC (1280×800・マウス)。webkit の project は iPhone 相当なので、webkit の時だけ UA を Mac の Safari にする。
// - 道と期待は「フォーカスがどこにあるか」を見る。
//
// 見る事:
// - 「ウィジェットを追加」の面・ウィジェットの設定の面 (role=dialog aria-modal=true) は、開くと中へ入り、Tab が背後へ漏れず、閉じると開いたボタンへ戻る
// - role=menu のメニュー (重なり管理役の menuKeys) は、開くと先頭の項目へ入り、↑↓・Home/End で移り、Tab で閉じて開いたボタンへ戻る
import { test as base, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { focusDesc, focusIn, tabTo, expectFocusIn } from './helpers/keys.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const test = base.extend({
    userAgent: async ({ userAgent, browserName }, use) => { await use(browserName === 'webkit' ? MAC_SAFARI : userAgent); },
});
test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

// 保存先はメモリ上の Map (keyboard-only-paths.spec.js の boot と同じ作り・公開は使わない)
async function boot(page) {
    await page.addInitScript(([userData, library]) => {
        if (sessionStorage.getItem('kf-booted')) return;
        sessionStorage.setItem('kf-booted', '1');
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([library, notes]) => {
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
        mem.set('private/bookshelves/all.json', { books: library.books.map((b) => b.asin) });
        mem.set('private/notes.json', { notes });
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        adapter.readText = async (path) => (mem.has(path) ? mem.get(path) : null);
        adapter.writeText = async (path, text) => { mem.set(path, text); };
        window.bookshelf.flushSync = async () => {};
    }, [JSON.parse(fixtureLibrary), JSON.parse(fixtureUserData).notes]);
    await mockSyncReady(page, true);
    await stubScheduleSync(page);
    await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
}

const widgetCount = (page) => page.evaluate(() => document.querySelectorAll('#dashboard-grid .dashboard-widget').length);
const menuOpen = (page, id) => page.evaluate((i) => !!document.getElementById(i), id);

// key を n 回押し、毎回フォーカスが selector の中にあるかを確かめる (背後へ漏れない)
async function expectTabStaysIn(page, selector, n, label) {
    let prevBody = false;
    for (const [key, times] of [['Tab', n], ['Shift+Tab', 4]]) {
        for (let i = 1; i <= times; i++) {
            await page.keyboard.press(key);
            // 面の端では BODY (文書の外) に1回止まって面の頭へ戻る＝背後を inert にした面の決まり (#855)。背後の要素に止まったら落とす
            const d = await focusDesc(page);
            if (d === 'BODY' && prevBody) throw new Error(`${label}: ${key} の ${i} 回目も BODY (面へ戻らない)`);
            prevBody = d === 'BODY';
            if (!prevBody && !(await focusIn(page, selector))) throw new Error(`${label}: ${key} の ${i} 回目でフォーカスが面の外へ出た (${d})`);
        }
    }
}

test('ホームの操作: メニューを矢印で移り、「ウィジェットを追加」の面に入り、Tab が背後へ漏れず、Esc で元のボタンへ戻る', async ({ page }) => {
    await boot(page);
    await tabTo(page, '#dashboard-home-menu-btn', { max: 40, exact: true, label: '「ホームの操作」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#dashboard-menu-add', 'メニューの先頭「ウィジェットを追加」');
    await page.keyboard.press('ArrowDown');
    await expectFocusIn(page, '#dashboard-menu-reset', '↓ で「最初の並びに戻す」');
    await page.keyboard.press('ArrowUp');
    await expectFocusIn(page, '#dashboard-menu-add', '↑ で「ウィジェットを追加」');
    await page.keyboard.press('End');
    await expectFocusIn(page, '#dashboard-menu-reset', 'End で末尾');
    await page.keyboard.press('Home');
    await expectFocusIn(page, '#dashboard-menu-add', 'Home で先頭');
    await page.keyboard.press('Enter');
    await expect(page.locator('#widget-picker-overlay')).toBeVisible();
    await expectFocusIn(page, '#widget-picker-overlay .widget-picker-item', '追加の面の最初の部品');
    await expectTabStaysIn(page, '#widget-picker-overlay', 24, '追加の面');
    await page.keyboard.press('Escape');
    await expect(page.locator('#widget-picker-overlay')).toHaveCount(0);
    await expectFocusIn(page, '#dashboard-home-menu-btn', '閉じた後の「ホームの操作」');
});

test('ウィジェットを追加: 面の部品を Enter で置くと、置いたカードの「…」へ入る', async ({ page }) => {
    await boot(page);
    const before = await widgetCount(page);
    await tabTo(page, '#dashboard-home-menu-btn', { max: 40, exact: true, label: '「ホームの操作」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#dashboard-menu-add', 'メニューの先頭');
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#widget-picker-overlay .widget-picker-item', '追加の面の最初の部品');
    await page.keyboard.press('Enter');
    await expect(page.locator('#widget-picker-overlay')).toHaveCount(0);
    await expect.poll(() => widgetCount(page)).toBe(before + 1);
    await expect.poll(() => page.evaluate(() => {
        const ae = document.activeElement;
        const card = ae && ae.closest('.dashboard-widget');
        return !!(ae && ae.classList.contains('widget-menu-btn') && card && Number(card.dataset.widgetIndex) === document.querySelectorAll('#dashboard-grid .dashboard-widget').length - 1);
    })).toBe(true);
});

test('カードの「…」: Tab でメニューが閉じて「…」へ戻る／「後ろに追加」の面に入り Esc で「…」へ戻る', async ({ page }) => {
    await boot(page);
    const btn = '#dashboard-grid .dashboard-widget[data-widget-index="0"] .widget-menu-btn';
    await tabTo(page, btn, { max: 40, exact: true, label: '最初のカードの「…」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#widget-op-menu [role="menuitem"]', 'メニューの先頭の項目');
    await page.keyboard.press('Tab');
    await expect.poll(() => menuOpen(page, 'widget-op-menu')).toBe(false);
    await expectFocusIn(page, btn, 'Tab で閉じた後の「…」');
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#widget-op-menu .widget-insert-btn, #widget-op-menu .widget-settings-btn', 'もう一度開いたメニュー');
    await tabTo(page, '#widget-op-menu .widget-insert-btn', { max: 3, key: 'ArrowDown', exact: true, label: '「後ろに追加」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#widget-picker-overlay')).toBeVisible();
    await expectFocusIn(page, '#widget-picker-overlay .widget-picker-item', '追加の面の最初の部品');
    await page.keyboard.press('Escape');
    await expect(page.locator('#widget-picker-overlay')).toHaveCount(0);
    await expectFocusIn(page, btn, '閉じた後の「…」');
});

test('ウィジェットの設定の面: 中へ入り、Tab が背後へ漏れず、Esc でカードの「…」へ戻る', async ({ page }) => {
    await boot(page);
    const btn = '#dashboard-grid .dashboard-widget[data-widget-id^="bookshelf-highlights"] .widget-menu-btn';
    await tabTo(page, btn, { max: 60, exact: true, label: '「本棚ハイライト」の「…」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#widget-op-menu .widget-settings-btn', 'メニューの先頭「設定」');
    await page.keyboard.press('Enter');
    await expect(page.locator('.widget-settings-overlay')).toBeVisible();
    await expectFocusIn(page, '.widget-settings-overlay', '設定の面の中');
    await expectTabStaysIn(page, '.widget-settings-overlay', 16, '設定の面');
    await page.keyboard.press('Escape');
    await expect(page.locator('.widget-settings-overlay')).toHaveCount(0);
    await expectFocusIn(page, btn, '閉じた後の「…」');
});

test('左ナビの本棚の「…」: role=menu を名乗り、先頭の項目へ入り、↓ で移り、Tab で閉じて「…」へ戻る', async ({ page }) => {
    await boot(page);
    const shelf = await page.evaluate(() => window.bookshelf.userData.bookshelves.find((b) => !b.isSpecial && b.id !== 'all').id);
    const hidden = await page.evaluate((id) => !document.querySelector(`#sidebar-bookshelf-tree [data-bookshelf-id="${id}"]`), shelf);
    if (hidden) {
        await tabTo(page, '#sidebar-bookshelf-tree .tree-toggle', { max: 30, exact: true, label: '左ナビの「展開」' });
        await page.keyboard.press('Enter');
    }
    const more = `#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${shelf}"] .tree-more`;
    await tabTo(page, more, { max: 30, exact: true, label: '本棚の「…」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#tree-node-menu[role="menu"]')).toBeVisible();
    await expectFocusIn(page, '#tree-node-menu [data-act="edit"]', '先頭の「編集」');
    await page.keyboard.press('ArrowDown');
    await expectFocusIn(page, '#tree-node-menu [data-act="add-child"]', '↓ で「子本棚を追加」');
    await page.keyboard.press('End');
    await expectFocusIn(page, '#tree-node-menu [data-act="delete"]', 'End で「削除」');
    await page.keyboard.press('Tab');
    await expect.poll(() => menuOpen(page, 'tree-node-menu')).toBe(false);
    await expectFocusIn(page, more, 'Tab で閉じた後の「…」');
});
