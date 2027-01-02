// サイドバーの見出しと「記事エディタ」の名前 (イシュー#984・ハヘロ決裁 2026-12-20)。
// - 並びは変えず、見出し「記事」「アプリ」を足す。上から 記事(記事エディタ) → アプリ(検索・設定) → 本棚。
// - 画面の名前は 入口 (左ナビ)・題・⌘K で同じ字「記事エディタ」。左ナビの行はアプリの中で一覧を開く (新しいタブを開かない)。
// - スマホ (幅390) は下の並び (ホーム・本棚・検索・設定) を変えず、引き出しの中身は PC と同じ。
import { test, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

const NAME = '記事エディタ';

async function boot(page) {
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await mockSyncReady(page, true);
    await stubScheduleSync(page);
}

// サイドバーの見出しと行を、上から見える順に読む (見出しは「# 字」・行は字)
const sidebarOrder = (page) => page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('#sidebar-nav .sidebar-section-title > span:first-child, #sidebar-nav .sidebar-nav-item .nav-label')) {
        if (!el.getClientRects().length) continue;
        out.push({ text: (el.closest('.sidebar-section-title') ? '# ' : '') + el.textContent.trim(), y: el.getBoundingClientRect().top });
    }
    return out.sort((a, b) => a.y - b.y).map((o) => o.text);
});

const ORDER = ['# 記事', NAME, 'Asayake Reads', '# アプリ', '検索', '設定', '# 本棚'];

async function expectNameSame(page) {
    // 入口 (左ナビ) の字と title
    await expect(page.locator('#sidebar-publish .nav-label')).toHaveText(NAME);
    await expect(page.locator('#sidebar-publish')).toHaveAttribute('title', new RegExp(NAME));
    // 入口から開く＝アプリの中 (新しいタブを開かない)・題が同じ字
    const pagesBefore = page.context().pages().length;
    await page.locator('#sidebar-publish').click();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#publish-pages-modal .modal-header h2')).toHaveText(NAME);
    expect(page.context().pages().length, '左ナビの行は新しいタブを開かない').toBe(pagesBefore);
    await page.keyboard.press('Escape');
    await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
    // ⌘K の項目も同じ字で、同じ画面を開く
    await page.keyboard.press('Control+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type(NAME);
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText(`${NAME}を開く`);
    await page.keyboard.press('Enter');
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#publish-pages-modal .modal-header h2')).toHaveText(NAME);
}

test.describe('PC 幅1280', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
    test('見出し「記事」「アプリ」と並び・名前が入口・題・⌘K で同じ', async ({ page }) => {
        await boot(page);
        expect(await sidebarOrder(page)).toEqual(ORDER);
        await expectNameSame(page);
    });

    // イシュー#1154: 蔵書0では記事をまだ書けないので、手順3に記事の入口は置かない。入口の名前は左の列のまま
    test('蔵書0の時のホームの手順の箱に、記事の入口のボタンは無く、左の列には同じ名前で在る', async ({ page }) => {
        await page.goto('index.html');
        await expect(page.locator('#dashboard-welcome')).toBeVisible();
        await expect(page.locator('#dashboard-welcome .dw-step').nth(2).locator('button')).toHaveCount(0);
        await expect(page.locator('#sidebar-publish')).toContainText(NAME);
    });
});

test.describe('スマホ 幅390', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    test('下の並びは変えず、引き出しの中身は PC と同じ並び', async ({ page }) => {
        await boot(page);
        const nav = page.locator('#mobile-bottom-nav button');
        await expect(nav).toHaveText(['ホーム', '本棚', '検索', '設定']);
        await page.locator('[data-mobile-nav="shelves"]').click();
        await expect(page.locator('#sidebar-publish')).toBeVisible();
        expect(await sidebarOrder(page)).toEqual(ORDER);
        await expect(page.locator('#sidebar-publish .nav-label')).toHaveText(NAME);
        await page.locator('#sidebar-publish').click();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#publish-pages-modal .modal-header h2')).toHaveText(NAME);
    });
});
