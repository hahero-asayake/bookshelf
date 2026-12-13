// キーの一覧 (#shortcut-help-modal): どの画面でもキー1つで開き、その画面のキーが出る。文字の欄で打っている時は開かない。
//
// - 幅と入力の形は PC (1280×800・マウス)。webkit の project は iPhone 相当なので、webkit の時だけ UA を Mac の Safari・
//   navigator.platform を MacIntel にする (Mod は ⌘＝Meta で押す)。chromium は Ctrl。
// - 期待する行の id はこの spec に手で並べる (js/ui/shortcuts.js の表から期待値を作らない＝同語反復にしない)。
// - 文字の欄にいる画面 (長文メモ・記事エディタ・⌘K) は Mod+/、ほかは「?」で開く。
import { test as base, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { focusDesc, tabTo, expectFocusIn } from './helpers/keys.js';
import { openSettingsByClick } from './helpers/settings.js';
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

const GLOBAL_IDS = ['palette.toggle', 'help.open', 'surface.close'];

async function boot(page, browserName) {
    if (browserName === 'webkit') {
        await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true }); });
    }
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: { key: 'hk_test', apiBase: 'https://mockhub.test', email: 'test@example.com', plan: 'free', username: 'tester' },
        }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.route('https://mockhub.test/**', (route) => route.fulfill({ status: 404, json: {} }));
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([library, notes]) => {
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/notes.json', { notes });
        window.__kbMem = mem;
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        adapter.readText = async (path) => (mem.has(path) ? mem.get(path) : null);
        adapter.writeText = async (path, text) => { mem.set(path, text); };
        window.bookshelf.flushSync = async () => {};
    }, [JSON.parse(fixtureLibrary), JSON.parse(fixtureUserData).notes]);
    await mockSyncReady(page, true);
    await stubScheduleSync(page);
    return browserName === 'webkit' ? 'Meta' : 'Control';
}

const modal = (page) => page.locator('#shortcut-help-modal');
const ids = (page, group) => page.locator(`#shortcut-help-modal [data-shortcut-group="${group}"] [data-shortcut-id]`)
    .evaluateAll((els) => els.map((e) => e.dataset.shortcutId));

// 開く→この画面の行・どの画面でもの行を見る→Esc で閉じてフォーカスが戻る
async function expectHelp(page, key, screenIds, label) {
    const before = await focusDesc(page);
    await page.keyboard.press(key);
    await expect(modal(page), `${label}: ${key} で一覧が開かない`).toHaveClass(/show/);
    const local = await ids(page, 'screen');
    for (const id of screenIds) expect(local, `${label}: この画面の群に ${id} が無い`).toContain(id);
    const global = await ids(page, 'global');
    for (const id of GLOBAL_IDS) expect(global, `${label}: どの画面でもの群に ${id} が無い`).toContain(id);
    await page.keyboard.press('Escape');
    await expect(modal(page)).not.toHaveClass(/show/);
    await expect.poll(() => focusDesc(page), { message: `${label}: Esc の後にフォーカスが元へ戻らない` }).toBe(before);
}

async function openShelf(page) {
    const shelf = await page.evaluate(() => window.bookshelf.userData.bookshelves.find((b) => !b.isSpecial && b.id !== 'all').name);
    await page.keyboard.press(page.__mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type(shelf);
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText(shelf);
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expectFocusIn(page, '#bookshelf .book-item', '本の一覧の本');
}

test('8つの画面でキー1つで開き、その画面のキーが出る・Esc で閉じてフォーカスが戻る', async ({ page, browserName }) => {
    test.setTimeout(120_000);
    const mod = await boot(page, browserName);
    page.__mod = mod;

    // ホーム
    await expectHelp(page, '?', ['card.open', 'widget.move'], 'ホーム');

    // 本の一覧
    await openShelf(page);
    await expectHelp(page, '?', ['list.move', 'list.ends', 'list.open', 'list.space'], '本の一覧');

    // 本の詳細 (一覧の本で Enter)
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await expectFocusIn(page, '#app-detail', '本の詳細');
    await expectHelp(page, '?', ['rating.step', 'rating.ends', 'detail.shelfInput'], '本の詳細');

    // 長文メモ (本文は文字の欄＝Mod+/)
    await tabTo(page, '#app-detail .memo-file-btn', { max: 8, label: '詳細の「長文メモ」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#book-memo-modal')).toBeVisible();
    await expectFocusIn(page, '#book-memo-modal .CodeMirror', '長文メモの本文');
    await expectHelp(page, `${mod}+/`, ['md.bold', 'md.italic', 'md.ul'], '長文メモ');
    await page.keyboard.press('Escape');
    await expect(page.locator('#book-memo-modal')).toBeHidden();

    // ⌘K (検索欄は文字の欄＝Mod+/)
    await page.keyboard.press(mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await expectHelp(page, `${mod}+/`, ['palette.move', 'palette.run'], '⌘K');
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-palette')).toBeHidden();

    // 設定
    await openSettingsByClick(page);
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.evaluate(() => { if (document.activeElement && document.activeElement.matches('input,textarea,select')) document.activeElement.blur(); });
    await expectHelp(page, '?', ['settings.username'], '設定');
});

test('公開と記事エディタで開く (記事エディタはキャンバスの外=Mod+/、題の欄で「?」は字が入る)', async ({ page, browserName }) => {
    test.setTimeout(120_000);
    const mod = await boot(page, browserName);
    await page.evaluate(async () => {
        const all = window.bookshelf.userData.bookshelves.find((b) => b.id === 'all' || b.isSpecial);
        await window.bookshelf.publishArticleStore.create({
            title: 'キーの一覧の記事', sourceShelfId: all ? (all.internalId || all.id) : 'fixall001',
            blocks: [{ type: 'text', markdown: '本文' }],
        });
    });
    await tabTo(page, '#sidebar-publish', { max: 20, exact: true, label: '左ナビの「公開」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
    await expectFocusIn(page, '#art-list .pp-card', '記事の一覧の最初の行');
    await expectHelp(page, '?', ['profile.linkAdd'], '公開');

    await page.keyboard.press('Enter');
    await expect(page.locator('#art-mode-edit')).toBeVisible();
    await tabTo(page, '#art-mode-edit', { max: 10, exact: true, label: '「編集」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-mode-done', '「完了」');
    await expectHelp(page, `${mod}+/`, ['art.blockMove', 'art.tagAdd'], '記事エディタ');

    // 題の欄で「?」は字が入り、一覧は開かない
    const title = page.locator('#art-title');
    if (await title.isVisible()) {
        await title.focus();
        await page.keyboard.press('End');
        await page.keyboard.type('?');
        await expect(title).toHaveValue(/\?$/);
        await expect(modal(page)).not.toHaveClass(/show/);
    }
});

test('入力中は「?」で開かない: ⌘K の検索欄・長文メモの本文・設定の文字の欄・変換中', async ({ page, browserName }) => {
    test.setTimeout(90_000);
    const mod = await boot(page, browserName);

    // ⌘K の検索欄
    await page.keyboard.press(mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type('?');
    await expect(page.locator('#cmdk-input')).toHaveValue('?');
    await expect(modal(page)).not.toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-palette')).toBeHidden();

    // 長文メモの本文
    const asin = await page.evaluate(() => window.bookshelf.books[0].asin);
    await page.evaluate((a) => window.bookshelf.openOrCreateBookMemo(a), asin);
    await expect(page.locator('#book-memo-modal')).toBeVisible();
    await expectFocusIn(page, '#book-memo-modal .CodeMirror', '長文メモの本文');
    await page.keyboard.type('q?');
    await expect.poll(() => page.evaluate(() => document.querySelector('#book-memo-modal .CodeMirror').CodeMirror.getValue())).toContain('q?');
    await expect(modal(page)).not.toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#book-memo-modal')).toBeHidden();

    // 設定の文字の欄
    await openSettingsByClick(page, 'account-section');
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    // 設定の中で今見えている文字の欄を1つ選ぶ (どれでもよい)
    await expect.poll(() => page.evaluate(() => {
        const el = [...document.querySelectorAll('#settings-modal input, #settings-modal textarea')]
            .find((i) => /^(text|search|url|email|)$/.test(i.type === 'textarea' ? '' : (i.getAttribute('type') || '')) && i.getClientRects().length > 0 && !i.disabled && !i.readOnly);
        if (el) el.setAttribute('data-sh-field', '1');
        return !!el;
    }), { message: '設定に見えている文字の欄が無い' }).toBe(true);
    const field = page.locator('[data-sh-field="1"]');
    await field.focus();
    await page.keyboard.type('?');
    await expect(field).toHaveValue(/\?/);
    await expect(modal(page)).not.toHaveClass(/show/);

    // 変換中 (isComposing・keyCode 229) の keydown では開かない
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await page.evaluate(() => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '?', isComposing: true, bubbles: true }));
        const e = new KeyboardEvent('keydown', { key: '?', bubbles: true });
        Object.defineProperty(e, 'keyCode', { get: () => 229 });
        document.body.dispatchEvent(e);
    });
    await expect(modal(page)).not.toHaveClass(/show/);
});

test('390px: ⌘K のコマンド「キーボードショートカット」から一覧が開く', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', '390px は chromium だけで見る');
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, browserName);
    await page.locator('[data-mobile-nav="search"]').click();
    await expect(page.locator('#cmdk-input')).toBeVisible();
    await page.locator('#cmdk-input').fill('ショートカット');
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText('キーボードショートカット');
    await page.locator('#cmdk-results .cmdk-item').first().click();
    await expect(modal(page)).toHaveClass(/show/);
    expect(await ids(page, 'global')).toContain('help.open');
    await page.locator('#shortcut-help-close').click();
    await expect(modal(page)).not.toHaveClass(/show/);
});
