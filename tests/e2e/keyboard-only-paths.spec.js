// キーボードだけで主な道を通せるか (本を選ぶ→長文メモを開く→書く／公開する／⌘K の最近使ったもの)。
//
// 決まり (このファイルの全テスト):
// - 起動と見本の用意 (保存先の模擬・記事の作成) の後は page.keyboard だけで操作する。
//   click・tap・locator.focus()・evaluate での操作は使わない。evaluate は状態を読むだけ。
// - 待ちは expect.poll か toBeVisible (waitForFunction(async) は待たずに通るので使わない)。
// - 幅と入力の形は PC (1280×800・マウス)。webkit の project は iPhone 相当なので、webkit の時だけ UA を Mac の Safari にする。
// - 道と期待は「フォーカスがどこにあるか」を見る (画面が開いた事だけでは通さない)。
import { test as base, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { focusDesc, focusIn, tabTo, expectFocusIn } from './helpers/keys.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { enterArtEdit } from './helpers/art-editor.js';

const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const test = base.extend({
    userAgent: async ({ userAgent, browserName }, use) => { await use(browserName === 'webkit' ? MAC_SAFARI : userAgent); },
});
test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';

// 保存先はメモリ上の Map (window.__kbMem)。公開先はハブの模擬 (公開の要求を hub.publishes に数える)。
async function boot(page, { keepStorage = false } = {}) {
    const hub = { publishes: [] };
    await page.route(`${HUB}/**`, async (route) => {
        const url = route.request().url();
        // 公開したファイルを読む口 (GET /publish/file) は、まだ何も公開していない＝無い
        if (url.includes('/publish/file')) return route.fulfill({ status: 404, json: { error: 'not found' } });
        // 公開の状態の口 (GET /publish/articles)。本物の hub には在る＝空の一覧を返す
        if (url.includes('/publish/articles')) return route.fulfill({ json: { autoPublish: false, gate: { ok: true }, articles: [] } });
        if (url.includes('/publish')) {
            hub.publishes.push(url);
            return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/` } });
        }
        if (url.includes('/usage')) return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } });
        return route.fulfill({ status: 404, json: {} });
    });
    await page.addInitScript(([userData, library, hubBase, keep]) => {
        if (keep && sessionStorage.getItem('kb-booted')) return;
        sessionStorage.setItem('kb-booted', '1');
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: {
                key: 'hk_test', apiBase: hubBase, email: 'test@example.com', plan: 'free',
                publicBase: `${hubBase}/public/sid/`, siteId: 'sid',
                username: 'tester', bookshelfBase: 'https://bookshelf.example.test/tester/'
            },
            publish: { target: 'hub' }
        }));
    }, [fixtureUserData, fixtureLibrary, HUB, keepStorage]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await prepareStore(page);
    return hub;
}

async function prepareStore(page) {
    await page.evaluate(([library, notes]) => {
        window.HubAuth.renderSignInButton = () => {};
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
        mem.set('private/bookshelves/all.json', { books: library.books.map((b) => b.asin) });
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
}

const savedTexts = (page) => page.evaluate(() => [...window.__kbMem.values()].filter((v) => typeof v === 'string'));
const firstShelf = (page) => page.evaluate(() => {
    const s = window.bookshelf.userData.bookshelves.find((b) => !b.isSpecial && b.id !== 'all');
    return { id: s.id, name: s.name };
});

async function logUa(page) {
    console.log('[keyboard-only] userAgent=', await page.evaluate(() => navigator.userAgent));
}

// ⌘K (Ctrl+K) を開き、q を打ち、最初の行に want が出てから Enter
async function paletteRun(page, q, want = q) {
    await page.keyboard.press('Control+k');
    await expect(page.locator('#command-palette')).toBeVisible();
    await expect(page.locator('#cmdk-input')).toBeFocused();
    if (q) await page.keyboard.type(q);
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText(want);
    await page.keyboard.press('Enter');
}

// 詳細の中から「長文メモ」→本文に打つ→Esc で保存して閉じる→フォーカスは「長文メモ」のボタン
async function memoFromDetail(page) {
    await tabTo(page, '#app-detail .memo-file-btn', { max: 8, label: '詳細の「長文メモ」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#book-memo-modal')).toBeVisible();
    await expectFocusIn(page, '#book-memo-modal .CodeMirror', '長文メモの本文');
    await page.keyboard.type('kbtyped');
    await page.keyboard.press('Escape');
    await expect(page.locator('#book-memo-modal')).toBeHidden();
    await expect.poll(async () => (await savedTexts(page)).some((t) => t.includes('kbtyped')), { message: '打った字が保存されていない' }).toBe(true);
    await expectFocusIn(page, '#app-detail .memo-file-btn', '「長文メモ」のボタン');
}

test('本棚から: ⌘K で本棚へ→矢印で本を選ぶ→Enter で詳細→長文メモに書いて Esc で戻る', async ({ page }) => {
    await boot(page);
    await logUa(page);
    const shelf = await firstShelf(page);
    await paletteRun(page, shelf.name);
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expectFocusIn(page, '#bookshelf .book-item', '本の一覧の本');
    const first = await page.evaluate(() => document.activeElement.closest('.book-item').dataset.asin);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => document.activeElement.closest('.book-item')?.dataset.asin || null)).not.toBe(first);
    const picked = await page.evaluate(() => document.activeElement.closest('.book-item').dataset.asin);
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await expect.poll(() => page.evaluate(() => window.bookshelf.currentBook?.asin || document.querySelector('#app-detail .memo-file-btn')?.dataset.asin)).toBe(picked);
    await expectFocusIn(page, '#app-detail', '本の詳細');
    await memoFromDetail(page);
});

test('本棚から: Tab だけで左ナビの本棚の行→Enter→本の一覧へ入る', async ({ page }) => {
    await boot(page);
    const shelf = await firstShelf(page);
    // 本棚が畳まれた親の下にあれば、親の「展開」を Enter で開く (開いた後もフォーカスは同じ開閉ボタン)
    const hidden = await page.evaluate((id) => !document.querySelector(`#sidebar-bookshelf-tree [data-bookshelf-id="${id}"]`), shelf.id);
    if (hidden) {
        await tabTo(page, '#sidebar-bookshelf-tree .tree-toggle', { max: 30, exact: true, label: '左ナビの「展開」' });
        await page.keyboard.press('Enter');
        await expectFocusIn(page, '#sidebar-bookshelf-tree .tree-toggle', '開いた後の開閉ボタン');
    }
    await tabTo(page, `#sidebar-bookshelf-tree [data-bookshelf-id="${shelf.id}"]`, { max: 30, exact: true, label: '左ナビの本棚の行' });
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await tabTo(page, '#bookshelf .book-item', { max: 6, label: '本の一覧の本' });
});

test('⌘K から: 題を打って Enter→フォーカスは詳細の中→Tab が効く→長文メモに書いて Esc で戻る', async ({ page }) => {
    await boot(page);
    await logUa(page);
    const title = await page.evaluate(() => window.bookshelf.books[0].title);
    await paletteRun(page, title.slice(0, 6));
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await expectFocusIn(page, '#app-detail', '本の詳細');
    const before = await focusDesc(page);
    await page.keyboard.press('Tab');
    const after = await focusDesc(page);
    expect(after, '次の Tab でフォーカスが動かない').not.toBe(before);
    expect(after).not.toBe('BODY');
    await memoFromDetail(page);
});

test('公開: 左ナビの「公開」→記事の行→エディタ→公開パネル→公開する→元のボタンへ戻る', async ({ page }) => {
    test.setTimeout(90_000);
    const hub = await boot(page);
    await logUa(page);
    await page.evaluate(async () => {
        const all = window.bookshelf.userData.bookshelves.find((b) => b.id === 'all' || b.isSpecial);
        const asin = window.bookshelf.books[0].asin;
        await window.bookshelf.publishArticleStore.create({
            title: 'キーで公開する記事', sourceShelfId: all ? (all.internalId || all.id) : 'fixall001',
            blocks: [{ type: 'text', markdown: '本文' }, { type: 'shelf', shelfId: all ? (all.internalId || all.id) : 'fixall001', items: [{ asin }] }],
        });
    });
    await tabTo(page, '#sidebar-publish', { max: 20, exact: true, label: '左ナビの「公開」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
    await expectFocusIn(page, '#art-list .pp-card', '記事の一覧の最初の行');
    await page.keyboard.press('Enter');
    await enterArtEdit(page);
    await tabTo(page, '#art-mode-edit', { max: 10, exact: true, label: '「編集」' });
    await page.keyboard.press('Enter');
    // 押した「編集」は消える＝同じ場所の「完了」へ移る。「公開」は頭の行でその左＝Shift+Tab で戻る
    await expectFocusIn(page, '#art-mode-done', '「完了」(押した「編集」の同じ場所)');
    await tabTo(page, '#art-publish-header', { max: 5, key: 'Shift+Tab', exact: true, label: '「公開」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    await expectFocusIn(page, '#art-publish-modal', '公開パネル');
    await expect(page.locator('#art-pub-go')).toBeEnabled();
    await tabTo(page, '#art-pub-go', { max: 20, exact: true, label: '公開パネルの主ボタン' });
    await page.keyboard.press('Enter');
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) {
            if (await focusIn(page, '.cfm-box')) await page.keyboard.press('Enter');
            else return 'confirm-without-focus:' + await focusDesc(page);
        }
        return hub.publishes.length;
    }, { message: '公開の要求が1回届かない', timeout: 15000 }).toBe(1);
    await expect(page.locator('.toast-success', { hasText: 'pushしました' })).toBeVisible();
    if (await page.locator('#art-publish-modal.show').isVisible()) await page.keyboard.press('Escape');
    await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
    await expectFocusIn(page, '#art-publish-header', '元の「公開」ボタン');
    expect(hub.publishes.length).toBe(1);
});

test('⌘K の最近使ったもの: 空で開くと一番上に新しい順で出て、再読込しても残る', async ({ page }) => {
    await boot(page, { keepStorage: true });
    const book = await page.evaluate(() => ({ asin: window.bookshelf.books[0].asin, title: window.bookshelf.books[0].title }));
    const shelf = await firstShelf(page);
    await paletteRun(page, book.title.slice(0, 6));
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await page.keyboard.press('Escape');
    await paletteRun(page, shelf.name);
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await paletteRun(page, '設定を開く');
    await expect(page.locator('#settings-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-modal')).toBeHidden();

    const readPalette = () => page.evaluate(() => {
        const out = [];
        let group = null;
        document.querySelectorAll('#cmdk-results > *').forEach((el) => {
            if (el.classList.contains('cmdk-group')) { group = { name: el.textContent.trim(), items: [] }; out.push(group); }
            else if (el.classList.contains('cmdk-item') && group) group.items.push(el.textContent.trim().replace(/\s+/g, ' '));
        });
        return out;
    });
    // 新しい順に並ぶ。使い直した物は先頭へ移る (同じ物は1行)
    const checkRecent = async (order) => {
        await page.keyboard.press('Control+k');
        await expect(page.locator('#command-palette')).toBeVisible();
        await expect(page.locator('#cmdk-input')).toBeFocused();
        const groups = await readPalette();
        expect(groups.map((g) => g.name).slice(0, 3)).toEqual(['最近使ったもの', 'コマンド', '本棚']);
        const recent = groups[0].items;
        expect(recent.length).toBe(order.length);
        order.forEach((want, i) => expect(recent[i]).toContain(want));
    };
    await checkRecent(['設定を開く', shelf.name, book.title.slice(0, 6)]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await expect(page.locator('#app-detail')).toContainText(book.title.slice(0, 6));

    await page.reload();
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await prepareStore(page);
    await checkRecent([book.title.slice(0, 6), '設定を開く', shelf.name]);
});

test('⌘K のコマンド: 「この本の長文メモを開く」は詳細が開いている時だけ出て、「記事エディタを開く」は左ナビの「記事エディタ」と同じ一覧を開く', async ({ page }) => {
    await boot(page);
    const book = await page.evaluate(() => ({ title: window.bookshelf.books[0].title }));
    // 詳細が開いていない時は出ない
    await page.keyboard.press('Control+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type('長文メモ');
    await expect(page.locator('#cmdk-results')).not.toContainText('この本の長文メモを開く');
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-palette')).toBeHidden();

    await paletteRun(page, book.title.slice(0, 6));
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await paletteRun(page, '長文メモ', 'この本の長文メモを開く');
    await expect(page.locator('#book-memo-modal')).toBeVisible();
    await expect(page.locator('#book-memo-modal')).toContainText(book.title.slice(0, 6));
    await page.keyboard.press('Escape');
    await expect(page.locator('#book-memo-modal')).toBeHidden();

    await paletteRun(page, '記事エディタ', '記事エディタを開く');
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
});
