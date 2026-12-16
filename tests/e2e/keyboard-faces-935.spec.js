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
import { openArtPreview } from './helpers/art-editor.js';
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
    await expectFocusIn(page, '#tree-node-menu [data-act="add-child"]', '↓ で「子の本棚を追加」');
    await page.keyboard.press('End');
    await expectFocusIn(page, '#tree-node-menu [data-act="delete"]', 'End で「削除」');
    await page.keyboard.press('Tab');
    await expect.poll(() => menuOpen(page, 'tree-node-menu')).toBe(false);
    await expectFocusIn(page, more, 'Tab で閉じた後の「…」');
});

// ---- 長文メモのテンプレート (#935 step3) ----
// 本文の Tab は字下げ (変えない) なので、ヘッダーの「テンプレート」へは ⌘K のコマンド「長文メモにテンプレートを入れる」で行く。
// 起動は memo-template-819 と同じハブの模擬 (memo-templates が入る)。本の詳細→長文メモを開くまでは用意 (click)。その後はキーだけ。
test.describe('長文メモのテンプレートにキーで届く (#935)', () => {
    const NEW_ASIN = 'B0PS000004';
    async function bootMemo(page) {
        const { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS } = await import('./helpers/plugin-store.js');
        const { SORTED_STANDARD_IDS } = await import('./helpers/standard-plugins.js');
        const { waitForBookMemoEditor } = await import('./helpers/book-memo.js');
        await bootWithPluginStore(page, {});
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...SORTED_STANDARD_IDS].sort());
        await page.waitForFunction(() => {
            const loading = document.getElementById('loading');
            return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
        });
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, NEW_ASIN);
        await expect(page.locator('#book-detail-pane')).toContainText(PLUGIN_STORE_BOOKS.find((b) => b.asin === NEW_ASIN).title);
        await page.locator('#book-detail-pane .memo-file-btn').click();
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await waitForBookMemoEditor(page);
        await expectFocusIn(page, '#book-memo-modal .CodeMirror', '開いた直後の本文');
    }
    const bodyValue = async (page) => (await import('./helpers/book-memo.js')).getBookMemoValue(page);
    async function paletteTpl(page) {
        await page.keyboard.press('Control+k');
        await expect(page.locator('#cmdk-input')).toBeFocused();
        await page.keyboard.type('テンプレート');
        await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText('長文メモにテンプレートを入れる');
        await page.keyboard.press('Enter');
        await expect(page.locator('#book-memo-tpl-modal')).toHaveClass(/show/);
        await expectFocusIn(page, '#book-memo-tpl-modal .book-memo-tpl-row', 'シートを開いた直後の最初の行');
    }

    test('本文の中で ⌘K→「長文メモにテンプレートを入れる」→最初の行→Enter で入って本文へ', async ({ page }) => {
        await bootMemo(page);
        await page.keyboard.type('あ');
        const before = await bodyValue(page);
        await paletteTpl(page);
        await page.keyboard.press('Enter');
        await expect(page.locator('#book-memo-tpl-modal')).not.toHaveClass(/show/);
        await expectFocusIn(page, '#book-memo-modal .CodeMirror', 'Enter の後の本文');
        await expect.poll(() => bodyValue(page)).not.toBe(before);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
    });

    test('シートは Esc で自分だけ閉じ、長文メモは残って本文へ戻る', async ({ page }) => {
        await bootMemo(page);
        const before = await bodyValue(page);
        await paletteTpl(page);
        await page.keyboard.press('Escape');
        await expect(page.locator('#book-memo-tpl-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await expectFocusIn(page, '#book-memo-modal', 'Esc の後の長文メモ');
        expect(await bodyValue(page)).toBe(before);
    });

    test('長文メモが開いていない時はコマンドが出ない', async ({ page }) => {
        await bootMemo(page);
        await page.keyboard.press('Escape');
        await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
        await page.keyboard.press('Control+k');
        await expect(page.locator('#cmdk-input')).toBeFocused();
        await page.keyboard.type('テンプレート');
        await expect(page.locator('#cmdk-results')).toBeVisible();
        await expect(page.locator('#cmdk-results .cmdk-item', { hasText: '長文メモにテンプレートを入れる' })).toHaveCount(0);
    });
});

// ---- 記事エディタのブロック (#935 step3) ----
// 文章の編集を Esc で閉じた後・⋯メニューの「上へ」の後は、描き直したキャンバス (iframe) の中の同じブロックの「◯◯ブロックの操作」へ戻る。
// 記事は用意 (publishArticleStore.create)。その後はキーだけ。iframe の中のフォーカスは contentDocument.activeElement で読む。
const frameFocus = (page) => page.evaluate(() => {
    const fr = document.getElementById('art-canvas-frame');
    if (!fr || document.activeElement !== fr) return 'top:' + (document.activeElement ? document.activeElement.tagName + '#' + (document.activeElement.id || '') + '.' + String(document.activeElement.className || '').slice(0, 30) : '');
    const a = fr.contentDocument.activeElement;
    if (!a || a === fr.contentDocument.body) return 'frame:BODY';
    return 'frame:' + (a.getAttribute('aria-label') || a.textContent.trim().slice(0, 20)) + '|' + (a.dataset.blkIdx ?? a.dataset.insIndex ?? '');
});
async function frameTabTo(page, prefix, { max = 30 } = {}) {
    const seen = [];
    for (let i = 0; i <= max; i++) {
        const f = await frameFocus(page);
        seen.push(f);
        if (f.startsWith(prefix)) return i;
        await page.keyboard.press('Tab');
    }
    expect(false, `${prefix} に Tab ${max} 回で届かない:\n  ${seen.join('\n  ')}`).toBe(true);
}

test('記事エディタ: ここに追加→文章→打つ→Esc でそのブロックの「操作」へ戻り、次の Tab が続きから動く。「上へ」の後も動いたブロックへ', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page);
    await page.evaluate(async () => {
        const all = window.bookshelf.userData.bookshelves.find((b) => b.id === 'all' || b.isSpecial);
        const sid = all ? (all.internalId || all.id) : 'fixall001';
        await window.bookshelf.publishArticleStore.create({ title: 'キーで書く記事', sourceShelfId: sid, blocks: [{ type: 'text', markdown: '本文1' }] });
    });
    await tabTo(page, '#sidebar-publish', { max: 20, exact: true, label: '左ナビの「公開」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
    await expectFocusIn(page, '#art-list .pp-card', '記事の一覧の最初の行');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-mode-edit')).toBeVisible();
    await tabTo(page, '#art-mode-edit', { max: 10, exact: true, label: '「編集」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-mode-done', '「完了」');
    const fr = page.frameLocator('#art-canvas-frame');
    await expect(fr.locator('.art-cv-ins-btn').first()).toBeVisible();
    // 先頭の「ここに追加」(位置0) → 文章
    await expect.poll(async () => { await page.keyboard.press('Tab'); return frameFocus(page); }, { timeout: 15_000 }).toMatch(/^frame:.*\|0$/);
    expect(await frameFocus(page)).not.toContain('ブロックの操作');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-add-sheet')).toBeVisible();
    await tabTo(page, '#art-add-sheet [data-block-type="text"]', { max: 6, exact: true, label: '「文章」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-edit-view .CodeMirror').first()).toBeVisible();
    await expectFocusIn(page, '#art-edit-view .CodeMirror', '文章の本文');
    await page.keyboard.type('キーで書いた');
    await page.keyboard.press('Escape');
    await expect.poll(() => frameFocus(page), { timeout: 5000 }).toBe('frame:文章ブロックの操作|0');
    await expect(fr.locator('section.art-cv-blk').first()).toContainText('キーで書いた');
    // 次の Tab は続き (BODY や頭へ飛ばない)
    await page.keyboard.press('Tab');
    expect(await frameFocus(page)).toMatch(/^frame:/);
    expect(await frameFocus(page)).not.toBe('frame:BODY');
    // 2つ目のブロック (元の「本文1」) の⋯→「上へ」→ 動いた先 (位置0) の「操作」へ
    await frameTabTo(page, 'frame:文章ブロックの操作|1');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    // イシュー#952: メニューの中は ↑↓ で移る (Tab はメニューを閉じて⋯へ戻る)
    await tabTo(page, '#art-blk-menu [data-blk-act="up"]', { max: 4, key: 'ArrowDown', exact: true, label: '「上へ」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeHidden();
    await expect(fr.locator('section.art-cv-blk').first()).toContainText('本文1');
    await expect.poll(() => frameFocus(page), { timeout: 5000 }).toBe('frame:文章ブロックの操作|0');
});

// step4 の差し戻し: 文章の編集を閉じた後の戻し先 (描き直しの後に入れる) が、後から開いた面 (プレビュー等) の下の
// キャンバスへフォーカスを奪うと、Esc が上の面へ届かない (exclude-article-publish #669 が落ちた)。
// 戻し先は一番上の面の外なら移さない＝記事エディタから開く面は、文章を書いた後でも Esc で閉じる。
test('記事エディタ: 文章を書いて Esc で戻った後も、「その他の操作」とプレビューは Esc で閉じ、フォーカスは面の中にある', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page);
    await page.evaluate(async () => {
        const all = window.bookshelf.userData.bookshelves.find((b) => b.id === 'all' || b.isSpecial);
        const sid = all ? (all.internalId || all.id) : 'fixall001';
        await window.bookshelf.publishArticleStore.create({ title: '面を重ねる記事', sourceShelfId: sid, blocks: [{ type: 'text', markdown: '本文1' }] });
    });
    await tabTo(page, '#sidebar-publish', { max: 20, exact: true, label: '左ナビの「公開」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-list .pp-card', '記事の一覧の最初の行');
    await page.keyboard.press('Enter');
    await tabTo(page, '#art-mode-edit', { max: 10, exact: true, label: '「編集」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-mode-done', '「完了」');
    await expect(page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').first()).toBeVisible();
    await expect.poll(async () => { await page.keyboard.press('Tab'); return frameFocus(page); }, { timeout: 15_000 }).toMatch(/^frame:.*\|0$/);
    await page.keyboard.press('Enter');
    await tabTo(page, '#art-add-sheet [data-block-type="text"]', { max: 6, exact: true, label: '「文章」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-edit-view .CodeMirror', '文章の本文');
    await page.keyboard.type('重ねる前に書いた');
    // イシュー#952 (U-6a④): 描き直しの後に入れる戻し先 (overlays.handoffFocus の after) を、プレビューの面が開くまで止めておく
    // ＝「描き直しが面を開いた後に来る」形を毎回決まって作る (止めないと速い時は面を開く前に済み、直しを外しても通っていた)。
    // ここだけは順番を作るために evaluate で差し込む (操作はキーのまま)
    await page.evaluate(() => {
        const ov = window.overlays;
        const orig = ov.handoffFocus.bind(ov);
        window.__heldHandoffs = [];
        ov.handoffFocus = (root, to, opts) => {
            if (opts && opts.after && !window.__releaseHandoffs) { window.__heldHandoffs.push(() => orig(root, to, opts)); return; }
            return orig(root, to, opts);
        };
    });
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => window.__heldHandoffs.length), { message: '描き直しの戻し先が止まっている' }).toBeGreaterThan(0);
    await openArtPreview(page);
    await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true)).toBe(true);
    await expectFocusIn(page, '#pp-preview-modal', 'プレビューの面');
    // 面が開いた後に、止めていた戻し先を流す。一番上の面 (プレビュー) の外なので移さない
    await page.evaluate(() => { window.__releaseHandoffs = true; window.__heldHandoffs.splice(0).forEach((f) => f()); });
    await page.waitForTimeout(700); // handoffFocus が見える行き先を待つ上限 (50ms×10) を超えるまで
    await expectFocusIn(page, '#pp-preview-modal', 'プレビューの面 (戻し先を流した後)');
    await page.keyboard.press('Escape');
    await expect(page.locator('#pp-preview-modal')).not.toHaveClass(/show/);
    // その他の操作 (art-more-menu)
    await page.click('#art-more-btn');
    await expect(page.locator('#art-more-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-more-menu')).toBeHidden();
    await expect(page.locator('#art-mode-done')).toBeVisible();
});
