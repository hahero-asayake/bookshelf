// イシュー#952 (U-6a①): 記事のメニュー2つ (ブロックの⋯ #art-blk-menu・一覧の行の⋯ #art-row-menu) を、
// 重なり管理役のメニューのキー (menuKeys) に載せる。
//
// 決まり (keyboard-faces-935.spec.js と同じ):
// - 起動と見本の用意の後は page.keyboard だけで操作する (「⋯を2回押す」「枠の外」だけはマウスの操作そのものを見るので click)。
//   evaluate は状態を読むだけ。待ちは expect.poll か toBeVisible。
// - 幅は PC (1280×800・マウス)。webkit の project は iPhone 相当なので、webkit の時だけ UA を Mac の Safari にする。
//
// 見る事:
// - 開くと先頭の押せる項目へ入り、↑↓・Home/End で移る。押せない項目 (disabled)・隠れた項目は飛ぶ
// - Tab・Esc で閉じて開いた⋯へ戻る。閉じた後に hidden・重なりの段 (overlays) が残らない
// - 一覧の行の⋯: Esc は⋯のメニューだけを閉じ、一覧は残る。⋯をもう一度押すと閉じる (開き直さない)。枠の外を押しても閉じる
import { test as base, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { tabTo, expectFocusIn } from './helpers/keys.js';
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

// 保存先はメモリ上の Map (keyboard-faces-935.spec.js の boot と同じ作り)
async function boot(page, blocks = [{ type: 'text', markdown: '本文1' }, { type: 'text', markdown: '本文2' }]) {
    await page.addInitScript(([userData, library]) => {
        if (sessionStorage.getItem('kam-booted')) return;
        sessionStorage.setItem('kam-booted', '1');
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
    await page.evaluate(async (bl) => {
        const all = window.bookshelf.userData.bookshelves.find((b) => b.id === 'all' || b.isSpecial);
        const sid = all ? (all.internalId || all.id) : 'fixall001';
        const blocks = bl.map((b) => (b.type === 'shelf' ? Object.assign({ shelfId: sid }, b) : b));
        await window.bookshelf.publishArticleStore.create({ title: 'キーで開く記事', sourceShelfId: sid, blocks });
    }, blocks);
}

// 左ナビの「公開」→ 記事の一覧 (キーだけ)
async function openList(page) {
    await tabTo(page, '#sidebar-publish', { max: 20, exact: true, label: '左ナビの「公開」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
    await expectFocusIn(page, '#art-list .pp-card', '記事の一覧の最初の行');
}

// 閉じた後に残っていない事: hidden・overlays の段・台帳の段
const leftovers = (page, id) => page.evaluate((i) => {
    const el = document.getElementById(i);
    const nav = window.bookshelf && window.bookshelf.nav;
    return {
        hidden: !!(el && el.hidden),
        overlay: !!(window.overlays && window.overlays.has(i)),
        nav: !!(nav && typeof nav.hasFace === 'function' && nav.hasFace(i)),
    };
}, id);
const CLOSED = { hidden: true, overlay: false, nav: false };

const frameFocus = (page) => page.evaluate(() => {
    const fr = document.getElementById('art-canvas-frame');
    if (!fr || document.activeElement !== fr) return 'top:' + (document.activeElement ? document.activeElement.tagName + '#' + (document.activeElement.id || '') : '');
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
const blkAct = (page) => page.evaluate(() => (document.activeElement && document.activeElement.dataset.blkAct) || ('?' + document.activeElement?.tagName));
const rowAct = (page) => page.evaluate(() => (document.activeElement && document.activeElement.dataset.rowAct) || ('?' + document.activeElement?.tagName));

test('記事のブロックの⋯: 先頭の押せる項目へ入り、↑↓・Home/End で移り (押せない「上へ」は飛ぶ)、Tab・Esc で閉じて同じブロックの⋯へ戻る', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page);
    await openList(page);
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-mode-edit')).toBeVisible();
    await tabTo(page, '#art-mode-edit', { max: 10, exact: true, label: '「編集」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-mode-done', '「完了」');
    const fr = page.frameLocator('#art-canvas-frame');
    await expect(fr.locator('section.art-cv-blk').nth(1)).toBeVisible();
    await frameTabTo(page, 'frame:文章ブロックの操作|0');

    // ① Tab で閉じる。先頭のブロックは「上へ」が押せない = 編集 → 下へ → 削除 (End) → 編集 (Home)
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await expect.poll(() => blkAct(page)).toBe('edit');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => blkAct(page)).toBe('down');
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => blkAct(page)).toBe('edit');
    await page.keyboard.press('End');
    await expect.poll(() => blkAct(page)).toBe('delete');
    await page.keyboard.press('Home');
    await expect.poll(() => blkAct(page)).toBe('edit');
    await page.keyboard.press('ArrowUp'); // 先頭で↑は動かない (回り込まない)
    await expect.poll(() => blkAct(page)).toBe('edit');
    await page.keyboard.press('Tab');
    await expect(page.locator('#art-blk-menu')).toBeHidden();
    await expect.poll(() => leftovers(page, 'art-blk-menu')).toEqual(CLOSED);
    await expect.poll(() => frameFocus(page), { timeout: 5000 }).toBe('frame:文章ブロックの操作|0');

    // ② 2つ目のブロック: 「下へ」が押せない。Esc で閉じて同じブロックの⋯へ
    await page.keyboard.press('Tab');
    await frameTabTo(page, 'frame:文章ブロックの操作|1');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await expect.poll(() => blkAct(page)).toBe('edit');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => blkAct(page)).toBe('up');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => blkAct(page)).toBe('delete');
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-blk-menu')).toBeHidden();
    await expect.poll(() => leftovers(page, 'art-blk-menu')).toEqual(CLOSED);
    await expect.poll(() => frameFocus(page), { timeout: 5000 }).toBe('frame:文章ブロックの操作|1');
    // 編集の画面は閉じていない
    await expect(page.locator('#art-mode-done')).toBeVisible();
    // ブロックは2つのまま (閉じただけで何も実行していない)
    await expect(fr.locator('section.art-cv-blk')).toHaveCount(2);
});

test('記事の一覧の行の⋯: Enter で先頭の項目へ入り、↑↓・End で移り、Tab・Esc で閉じて⋯へ戻る。Esc は一覧を閉じない。⋯を2回押すと閉じる・枠の外でも閉じる', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page);
    await openList(page);
    const more = '#art-list .pp-card .pp-row-more';
    await tabTo(page, more, { max: 10, exact: true, label: 'カードの⋯' });

    // ① Tab で閉じる。格子のカード = push → 削除 (間の複製・公開ページを開く・公開を取り消す・管理画面で開くは隠れていて飛ぶ)
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-row-menu')).toBeVisible();
    await expect.poll(() => rowAct(page)).toBe('publish');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => rowAct(page)).toBe('del');
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => rowAct(page)).toBe('publish');
    await page.keyboard.press('End');
    await expect.poll(() => rowAct(page)).toBe('del');
    await page.keyboard.press('Home');
    await expect.poll(() => rowAct(page)).toBe('publish');
    await page.keyboard.press('End');
    await expect.poll(() => rowAct(page)).toBe('del');
    await page.keyboard.press('Tab');
    await expect(page.locator('#art-row-menu')).toBeHidden();
    await expect.poll(() => leftovers(page, 'art-row-menu')).toEqual(CLOSED);
    await expectFocusIn(page, more, 'カードの⋯');
    await expect(page.locator(more).first()).toHaveAttribute('aria-expanded', 'false');

    // ② Esc は⋯のメニューだけを閉じる (一覧は残る・overlays の esc が二重に働かない)
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-row-menu')).toBeVisible();
    await expect.poll(() => rowAct(page)).toBe('publish');
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-row-menu')).toBeHidden();
    await expect.poll(() => leftovers(page, 'art-row-menu')).toEqual(CLOSED);
    await expectFocusIn(page, more, 'カードの⋯');
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();

    // ③ ⋯を2回押すと閉じる (開き直さない)
    await page.locator(more).first().click();
    await expect(page.locator('#art-row-menu')).toBeVisible();
    await page.locator(more).first().click();
    await expect(page.locator('#art-row-menu')).toBeHidden();
    await expect.poll(() => leftovers(page, 'art-row-menu')).toEqual(CLOSED);

    // ④ 枠の外を押すと閉じる (一覧は残る)
    await page.locator(more).first().click();
    await expect(page.locator('#art-row-menu')).toBeVisible();
    await page.mouse.click(5, 790);
    await expect(page.locator('#art-row-menu')).toBeHidden();
    await expect.poll(() => leftovers(page, 'art-row-menu')).toEqual(CLOSED);
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
});

// ---- U-6a②: 本の引き出し (#art-drawer・Surface 'art-sheet') は Esc で自分だけ閉じ、開いたボタンへ戻る ----
async function openEditor(page) {
    await openList(page);
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-mode-edit')).toBeVisible();
    await tabTo(page, '#art-mode-edit', { max: 10, exact: true, label: '「編集」' });
    await page.keyboard.press('Enter');
    await expectFocusIn(page, '#art-mode-done', '「完了」');
}

test('本の引き出し: 本棚ブロックの「このブロックに追加」から開き、Esc で引き出しだけ閉じて、そのボタンへ戻る', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page, [{ type: 'shelf', items: [] }]);
    await openEditor(page);
    await expect(page.frameLocator('#art-canvas-frame').locator('.art-cv-more').first()).toBeVisible();
    await frameTabTo(page, 'frame:本棚ブロックの操作|0');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await expect.poll(() => blkAct(page)).toBe('edit');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    const add = '#art-blocks .art-shelf-add';
    await tabTo(page, add, { max: 30, exact: true, label: '「このブロックに追加」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    await expect.poll(() => leftovers(page, 'art-sheet').then((x) => x.overlay)).toBe(false);
    await expectFocusIn(page, add, '「このブロックに追加」');
});

// ---- U-6a③: ブロックの⋯→削除の後の行き先 ----
test('ブロックの⋯→削除: 真ん中のブロックを消すと直前のブロックの「操作」へ、先頭を消すとその位置の「ここに追加」へ', async ({ page }) => {
    test.setTimeout(90_000);
    await boot(page, [{ type: 'text', markdown: '本文A' }, { type: 'text', markdown: '本文B' }, { type: 'text', markdown: '本文C' }]);
    await openEditor(page);
    const fr = page.frameLocator('#art-canvas-frame');
    await expect(fr.locator('section.art-cv-blk')).toHaveCount(3);
    // 真ん中 (位置1) を消す → 直前 (位置0) の操作へ
    await frameTabTo(page, 'frame:文章ブロックの操作|1');
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await page.keyboard.press('End');
    await expect.poll(() => blkAct(page)).toBe('delete');
    await page.keyboard.press('Enter');
    await expect(fr.locator('section.art-cv-blk')).toHaveCount(2);
    await expect(fr.locator('section.art-cv-blk').nth(1)).toContainText('本文C');
    await expect.poll(() => frameFocus(page), { timeout: 5000 }).toBe('frame:文章ブロックの操作|0');
    // 先頭 (位置0) を消す → その位置 (0) の「ここに追加」へ
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await page.keyboard.press('End');
    await expect.poll(() => blkAct(page)).toBe('delete');
    await page.keyboard.press('Enter');
    await expect(fr.locator('section.art-cv-blk')).toHaveCount(1);
    await expect(fr.locator('section.art-cv-blk').first()).toContainText('本文C');
    await expect.poll(() => frameFocus(page), { timeout: 5000 }).toMatch(/^frame:(?!文章ブロックの操作).*\|0$/);
    expect(await page.evaluate(() => document.getElementById('art-canvas-frame').contentDocument.activeElement.classList.contains('art-cv-ins-btn'))).toBe(true);
});
