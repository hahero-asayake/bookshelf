// 本の一覧のキー (js/ui/key-nav.js の rove)。決まりの正本は docs/ui-standards/KB.md の KB-06。
// - Tab では一覧に1回だけ止まる (tabindex=0 は1冊だけ)・←→ で前後・↓↑ で上下の段・Home/End
// - 描き直し (評価を付けた後) でフォーカスの本 (ASIN) を保つ
// - 選択モードの Space は選ぶ/外す (詳細は開かない)
// - 300冊で矢印を押し続けても固まらない (同じ実行の中の最初と最後の押下の時間の比で見る)
// 起動と見本の用意の後は page.keyboard で操作する。evaluate は読むだけ (選択モードに入る所だけ evaluate で切り替える)。
import { test as base, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// webkit の project は iPhone 相当なので、webkit の時だけ UA を Mac の Safari にする (PC の形で流す)
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const test = base.extend({
    userAgent: async ({ userAgent, browserName }, use) => { await use(browserName === 'webkit' ? MAC_SAFARI : userAgent); },
});
test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const here = dirname(fileURLToPath(import.meta.url));
const baseUser = JSON.parse(readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8'));
const baseLib = JSON.parse(readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8'));

function makeData(n) {
    const t = baseLib.books[0];
    const books = Array.from({ length: n }, (_, i) => ({ ...t, asin: `K${String(i).padStart(9, '0')}`, title: `キーの本 ${i + 1}`, authors: `著者${i % 7}` }));
    const lib = { ...baseLib, books };
    const user = JSON.parse(JSON.stringify(baseUser));
    user.bookshelves = user.bookshelves.filter((b) => b.isSpecial);
    user.bookshelves[0].books = books.map((b) => b.asin);
    user.notes = {};
    user.bookOrder = {};
    return { lib, user };
}

async function boot(page, n) {
    const { lib, user } = makeData(n);
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('kl-booted')) return;
        sessionStorage.setItem('kl-booted', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
    }, [JSON.stringify(user), JSON.stringify(lib)]);
    await page.goto('index.html#/bookshelf/all');
    await expect.poll(() => page.evaluate(() => document.querySelectorAll('#bookshelf .book-item').length), { timeout: 15000 }).toBe(n);
}

const focusedAsin = (page) => page.evaluate(() => document.activeElement?.closest?.('.book-item')?.dataset.asin || document.activeElement?.tagName || null);
const tabStops = (page) => page.evaluate(() => document.querySelectorAll('#bookshelf .book-item[tabindex="0"]').length);

async function tabIntoList(page) {
    for (let i = 0; i < 40; i++) {
        if (await page.evaluate(() => !!document.activeElement?.matches?.('#bookshelf .book-item'))) return;
        await page.keyboard.press('Tab');
    }
    throw new Error('Tab で一覧に届かない');
}

test('Tab で一覧に1回だけ止まり、矢印・Home/End で動き、Tab で一覧の外へ出る', async ({ page }) => {
    await boot(page, 24);
    expect(await tabStops(page)).toBe(1);
    await tabIntoList(page);
    expect(await focusedAsin(page)).toBe('K000000000');
    await page.keyboard.press('ArrowRight');
    expect(await focusedAsin(page)).toBe('K000000001');
    await page.keyboard.press('ArrowLeft');
    expect(await focusedAsin(page)).toBe('K000000000');
    // ↓ は段の数だけ進む (列の数は画面の並びから取る)
    const cols = await page.evaluate(() => {
        const it = [...document.querySelectorAll('#bookshelf .book-item')];
        const top = it[0].getBoundingClientRect().top;
        return it.filter((e) => Math.abs(e.getBoundingClientRect().top - top) <= 2).length;
    });
    await page.keyboard.press('ArrowDown');
    expect(await focusedAsin(page)).toBe(`K${String(cols).padStart(9, '0')}`);
    await page.keyboard.press('End');
    expect(await focusedAsin(page)).toBe('K000000023');
    await page.keyboard.press('Home');
    expect(await focusedAsin(page)).toBe('K000000000');
    expect(await tabStops(page)).toBe(1);
    await page.keyboard.press('End');
    await page.keyboard.press('Tab');
    const after = await focusedAsin(page);
    expect(after === null || !String(after).startsWith('K')).toBe(true); // 一覧の中の次の本ではなく外へ
});

test('評価を付けて描き直しても、フォーカスは同じ本に残る', async ({ page }) => {
    await boot(page, 12);
    await tabIntoList(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(await focusedAsin(page)).toBe('K000000002');
    // 描き直しを起こす (評価の保存は画面の経路を通す＝一覧の描き直しが走る)
    await page.evaluate(() => { window.bookshelf.saveRating('K000000002', 4); window.__oldCard = document.querySelector('[data-asin="K000000002"]'); window.bookshelf.updateDisplay(); });
    await expect.poll(() => focusedAsin(page)).toBe('K000000002');
    expect(await tabStops(page)).toBe(1);
    console.log('[book-list-keys] 描き直しでカードが作り直されたか=', await page.evaluate(() => !window.__oldCard.isConnected));
    // 表示形式を ⌘K で変える (全部のカードが作り直される)。閉じた後は同じ本へ戻る
    await page.keyboard.press('Control+k');
    await expect(page.locator('#command-palette')).toBeVisible();
    await page.keyboard.type('表示形式: リスト');
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText('リスト');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.bookshelf.currentView)).toBe('list');
    await expect.poll(() => focusedAsin(page)).toBe('K000000002');
    await page.keyboard.press('ArrowRight'); // リスト表示でも動く
    expect(await focusedAsin(page)).toBe('K000000003');
    expect(await tabStops(page)).toBe(1);
});

test('選択モードの Space は選ぶ/外す (詳細は開かない)', async ({ page }) => {
    await boot(page, 6);
    // 選択モードは一覧の上の「選択」ボタンを Enter で入れる
    for (let i = 0; i < 40; i++) {
        if (await page.evaluate(() => document.activeElement?.id === 'toggle-select-mode')) break;
        await page.keyboard.press('Tab');
    }
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('toggle-select-mode');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.bookshelf.selectMode)).toBe(true);
    await tabIntoList(page);
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => [...(window.bookshelf.selectedAsins || [])])).toEqual(['K000000000']);
    await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => [...(window.bookshelf.selectedAsins || [])])).toEqual([]);
});

test('300冊で矢印を押し続けても固まらない', async ({ page }, info) => {
    await boot(page, 300);
    await tabIntoList(page);
    const times = [];
    for (let i = 0; i < 120; i++) {
        const t0 = Date.now();
        await page.keyboard.press(i % 3 === 2 ? 'ArrowDown' : 'ArrowRight');
        times.push(Date.now() - t0);
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const head = avg(times.slice(0, 20));
    const tail = avg(times.slice(-20));
    info.annotations.push({ type: 'key-timing', description: `head=${head.toFixed(1)}ms tail=${tail.toFixed(1)}ms max=${Math.max(...times)}ms` });
    console.log(`[book-list-keys] 300冊 head=${head.toFixed(1)}ms tail=${tail.toFixed(1)}ms max=${Math.max(...times)}ms`);
    expect(tail).toBeLessThan(Math.max(head * 3, head + 30)); // 後ろほど重くならない
    expect(await focusedAsin(page)).not.toBe('K000000000');
    expect(await tabStops(page)).toBe(1);
});

test('本の詳細の星は Tab で止まり、矢印で数を変える', async ({ page }) => {
    await boot(page, 4);
    await tabIntoList(page);
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    for (let i = 0; i < 30; i++) {
        if (await page.evaluate(() => !!document.activeElement?.matches?.('#app-detail .star-rating[role="slider"]'))) break;
        await page.keyboard.press('Tab');
    }
    expect(await page.evaluate(() => document.activeElement?.matches?.('#app-detail .star-rating[role="slider"]'))).toBe(true);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => window.bookshelf.userData.notes.K000000000?.rating || 0)).toBe(3);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => page.evaluate(() => window.bookshelf.userData.notes.K000000000?.rating || 0)).toBe(2);
    await expect(page.locator('#app-detail .star-rating')).toHaveAttribute('aria-valuenow', '2');
});

test('ホームの本棚の見本は Tab で止まり、Enter で本棚の本の一覧へ入る', async ({ page }) => {
    await boot(page, 4);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { location.hash = '#/'; });
    await expect(page.locator('.bookshelf-preview').first()).toBeVisible();
    for (let i = 0; i < 40; i++) {
        if (await page.evaluate(() => !!document.activeElement?.matches?.('.bookshelf-preview'))) break;
        await page.keyboard.press('Tab');
    }
    expect(await page.evaluate(() => document.activeElement?.matches?.('.bookshelf-preview'))).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest?.('#bookshelf .book-item'))).toBe(true);
});
