// イシュー#942 (ADR-227): 自動の本棚 (registerSmartShelf) を左ナビから開く・★を変えると出入りする・URL と戻る。
// 起動の読込から通す (保存先＝ハブの模擬・helpers/plugin-store.js)。見本のプラグインは保存先の plugins/ に置く。
// 自動の本棚は保存先の bookshelves.json・all.json (bookOrder) に書かれない (K1) ことを、保存先の中身で確かめる。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openDrawer } from './helpers/nav.js';
import { openSettingsByClick } from './helpers/settings.js';

const PLUGIN = {
    'manifest.json': JSON.stringify({ id: 'fav-test', name: '見本の自動の本棚', version: '0.1.0', files: ['index.js'], dependencies: [] }),
    'index.js': `export function activate(api) {
    if (typeof api.registerSmartShelf !== 'function') return;
    api.registerSmartShelf({
        id: 'favorites', label: 'お気に入り', icon: 'heart',
        match: (book, note) => !!note && note.rating === 5,
        sort: (a, b) => String((b.note && b.note.ratedAt) || '').localeCompare(String((a.note && a.note.ratedAt) || '')),
        emptyText: '★5 を付けた本が、ここに自動で入ります。',
        description: '★5 を付けた本が自動で入ります'
    });
}
`
};

// ★5 は 1 と 4 (4 の方が新しく付けた)。2 は★3
const NOTES = {
    notes: {
        B0PS000001: { rating: 5, ratedAt: '2026-12-01T00:00:00.000Z' },
        B0PS000004: { rating: 5, ratedAt: '2026-12-10T00:00:00.000Z' },
        B0PS000002: { rating: 3, ratedAt: '2026-12-05T00:00:00.000Z' }
    }
};

const listedAsins = (page) => page.evaluate(() => [...document.querySelectorAll('#bookshelf .book-item[data-asin], #bookshelf [data-asin].book-item')].map((e) => e.dataset.asin));

async function boot(page) {
    const mock = await bootWithPluginStore(page, { plugins: { 'fav-test': PLUGIN }, files: { 'private/notes.json': JSON.stringify(NOTES) } });
    await waitForAppLoaded(page, { books: 5 });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('fav-test');
    return mock;
}

async function showTree(page, mobile) {
    if (mobile) await openDrawer(page);
    return page.locator('#sidebar-bookshelf-tree');
}

for (const mobile of [false, true]) {
    test.describe(`自動の本棚 (イシュー#942・${mobile ? 'スマホ 390' : 'PC 1280'})`, () => {
        test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 } });

        test('左ナビの行で開く→★5 だけ並ぶ→★を4にすると外れ、5に戻すと入る→再読込で同じ URL→戻る。保存先に書かれない', async ({ page }) => {
            const { store } = await boot(page);
            const tree = await showTree(page, mobile);
            const row = tree.locator('.tree-node[data-smart="1"]');
            await expect(row).toHaveCount(1);
            await expect(row).toContainText('お気に入り');
            await expect(row.locator('.bsr-count')).toHaveText('2');
            // 「すべての本」のすぐ下・⋯と開閉は無い
            const order = await tree.locator('.tree-node').evaluateAll((ns) => ns.map((n) => n.dataset.bookshelfId));
            expect(order.indexOf('~favorites')).toBe(1);
            await expect(row.locator('.tree-more')).toHaveCount(0);

            await row.click();
            await expect(page).toHaveURL(/#\/bookshelf\/~favorites$/);
            await expect(page.locator('#current-bookshelf-title')).toHaveText('お気に入り');
            // 題の下の説明はプラグインが渡した description (なぜこの本が入ったか)
            await expect(page.locator('#current-bookshelf-desc')).toHaveText('★5 を付けた本が自動で入ります');
            await expect.poll(() => listedAsins(page)).toEqual(['B0PS000004', 'B0PS000001']);
            // 記事を書く入口 (鉛筆) は出さない
            await expect(page.locator('#shelf-write-article')).toBeHidden();
            // カスタム順に切り替えても、ドラッグのつまみ (is-custom-order) は出さず、並びは自動の並び
            // (並び順の選びを UI で押す。既定がカスタム順なので、一度タイトル順にしてからカスタム順へ戻す)
            await page.click('#toggle-display');
            await expect(page.locator('#display-popover')).toBeVisible();
            await page.selectOption('#sort-order', 'title');
            await page.selectOption('#sort-order', 'custom');
            await expect.poll(() => page.evaluate(() => window.bookshelf.sortOrder)).toBe('custom');
            await page.keyboard.press('Escape');
            await expect(page.locator('#bookshelf')).not.toHaveClass(/is-custom-order/);
            await expect.poll(() => listedAsins(page)).toEqual(['B0PS000004', 'B0PS000001']);

            // ★を4にする→外れる (本の一覧の星を押す)
            await page.locator('#bookshelf .star-rating[data-asin="B0PS000001"] .star[data-rating="4"]').first().click();
            await expect.poll(() => listedAsins(page)).toEqual(['B0PS000004']);
            // 左ナビの冊数も描き直される
            await expect(row.locator('.bsr-count')).toHaveText('1');
            // ★を5に戻す→入る (★を外していない＝ratedAt は最初に付けた時のまま＝並びも元の位置)
            await page.evaluate(() => window.bookshelf.rateFromUi('B0PS000001', 5));
            await expect.poll(() => listedAsins(page)).toEqual(['B0PS000004', 'B0PS000001']);
            await expect(row.locator('.bsr-count')).toHaveText('2');

            // 保存先に自動の本棚が書かれていない (bookshelves.json・all.json＝bookOrder.all)
            await expect.poll(() => JSON.parse(store.get('private/notes.json')).notes.B0PS000001.rating, { timeout: 15_000 }).toBe(5);
            const shelves = store.get('private/bookshelves.json') || '';
            expect(shelves).not.toContain('~favorites');
            expect(shelves).not.toContain('お気に入り');
            for (const p of store.keys()) expect(p).not.toContain('~');
            expect(store.get('private/bookshelves/all.json') || '').not.toContain('~favorites');

            // 再読込で同じ URL に着く (router はプラグインの読込より先に走る＝控えて後で決める)
            await page.reload();
            await waitForAppLoaded(page, { books: 5 });
            await expect(page).toHaveURL(/#\/bookshelf\/~favorites$/);
            await expect(page.locator('#current-bookshelf-title')).toHaveText('お気に入り');
            await expect.poll(() => listedAsins(page)).toEqual(['B0PS000004', 'B0PS000001']);

            // 戻る＝元の画面 (再読込の前の段＝ホーム)
            await page.goBack();
            await expect(page).not.toHaveURL(/~favorites/);
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
        });

        test('⌘K の本棚に出て開ける・プラグインの getBookshelves() と本の詳細の所属本棚には出ない', async ({ page }) => {
            await boot(page);
            await page.keyboard.press('Control+k');
            await expect(page.locator('#cmdk-input')).toBeVisible();
            await page.locator('#cmdk-input').fill('お気に');
            const item = page.locator('#cmdk-results .cmdk-item', { hasText: 'お気に入り' });
            await expect(item).toHaveCount(1);
            await expect(item).toContainText('自動の本棚');
            await item.click();
            await expect(page.locator('#command-palette')).toBeHidden();
            await expect(page).toHaveURL(/#\/bookshelf\/~favorites$/);
            await expect(page.locator('#current-bookshelf-title')).toHaveText('お気に入り');
            // 「本棚」で全部出す時にも入る
            await page.keyboard.press('Control+k');
            await page.locator('#cmdk-input').fill('本棚');
            await expect(page.locator('#cmdk-results .cmdk-item', { hasText: 'お気に入り' })).toHaveCount(1);
            await page.keyboard.press('Escape');
            await expect(page.locator('#command-palette')).toBeHidden();

            // プラグインへ渡す手の本棚の一覧には入らない (K2)
            const ids = await page.evaluate(() => window.bookshelfAPI.forPlugin('probe-942').getBookshelves().map((b) => b.id));
            expect(ids.some((id) => String(id).startsWith('~'))).toBe(false);

            // 自動の本棚から本を開いても、本の詳細の所属本棚に「お気に入り」は出ない
            await page.locator('#bookshelf .book-item[data-asin="B0PS000004"]').first().click();
            const chips = page.locator('#current-bookshelves-B0PS000004');
            await expect(chips).toBeAttached();
            await expect(chips.locator('[data-bookshelf-id="~favorites"]')).toHaveCount(0);
            await expect(chips).not.toContainText('お気に入り');
        });

        test('自動の本棚の一括バーに「先頭に移動」「本棚から外す」は出ず、追加先・本の詳細の「本棚を追加」に自動の本棚は無い', async ({ page }) => {
            await boot(page);
            const tree = await showTree(page, mobile);
            await tree.locator('.tree-node[data-smart="1"]').click();
            await expect(page).toHaveURL(/#\/bookshelf\/~favorites$/);
            await expect.poll(() => listedAsins(page)).toEqual(['B0PS000004', 'B0PS000001']);
            // 一括 (既定のカスタム順のまま)
            await page.locator('#toggle-select-mode').click();
            await page.locator('#bookshelf .book-item[data-asin="B0PS000004"]').first().click();
            await expect(page.locator('#bulk-bar')).toBeVisible();
            await expect(page.locator('#bulk-move-front')).toBeHidden();
            await expect(page.locator('#bulk-remove-shelf')).toBeHidden();
            await page.locator('#bulk-add-shelf').click();
            await expect(page.locator('#bulk-shelf-list')).toBeVisible();
            await expect(page.locator('#bulk-shelf-list [data-bs-internal="~favorites"]')).toHaveCount(0);
            await expect(page.locator('#bulk-shelf-list')).not.toContainText('お気に入り');
            await page.keyboard.press('Escape');
            await page.locator('#toggle-select-mode').click();
            await expect(page.locator('body')).not.toHaveClass(/select-mode/);
            // 本の詳細の「本棚を追加...」の候補に自動の本棚は無い。この見本の手の本棚は「すべての本」だけ＝
            // 候補が0で欄そのものが出ない (自動の本棚が候補に入っていれば欄が出る)
            await page.locator('#bookshelf .book-item[data-asin="B0PS000004"]').first().click();
            await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
            await page.click('#book-detail-pane .edit-mode-btn');
            await expect(page.locator('#book-detail-pane')).toContainText('所属本棚');
            await expect(page.locator('#book-detail-pane .cancel-edit-btn')).toBeVisible();
            await expect(page.locator('#book-detail-pane .bd-add-bookshelf')).toHaveCount(0);
            await expect(page.locator('#book-detail-pane [data-bookshelf-id="~favorites"]')).toHaveCount(0);
        });

        test('本棚の管理の一覧と、新しい本棚の親の選びに自動の本棚は出ない', async ({ page }) => {
            await boot(page);
            await page.keyboard.press('Control+k');
            await page.locator('#cmdk-input').fill('本棚を管理');
            await page.locator('#cmdk-results .cmdk-item', { hasText: '本棚を管理' }).first().click();
            const list = page.locator('#bookshelves-list');
            await expect(list).toBeVisible();
            await expect(list).toContainText('すべて');
            await expect(list).not.toContainText('お気に入り');
            await expect(list.locator('[data-bookshelf-id="~favorites"]')).toHaveCount(0);
            await page.locator('#add-bookshelf').click();
            const parent = page.locator('#bookshelf-parent');
            await expect(parent).toBeAttached();
            const opts = await parent.locator('option').evaluateAll((os) => os.map((o) => `${o.value}|${o.textContent}`).join(' '));
            expect(opts).not.toContain('~favorites');
            expect(opts).not.toContain('お気に入り');
        });

        test('0冊の時は入れ方の文を出し、「追加できます」は出さない', async ({ page }) => {
            await bootWithPluginStore(page, { plugins: { 'fav-test': PLUGIN } });
            await waitForAppLoaded(page, { books: 5 });
            await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('fav-test');
            const tree = await showTree(page, mobile);
            const row = tree.locator('.tree-node[data-smart="1"]');
            await expect(row.locator('.bsr-count')).toHaveText('0');
            await row.click();
            const empty = page.locator('.bookshelf-empty');
            await expect(empty).toContainText('「お気に入り」にはまだ本がありません');
            await expect(empty).toContainText('★5 を付けた本が、ここに自動で入ります。');
            await expect(empty).not.toContainText('追加できます');
        });

        test('保存先なし (プラグインが読まれない) では左ナビに出ず、エラーも出ない', async ({ page }) => {
            const errors = [];
            page.on('pageerror', (e) => errors.push(String(e)));
            await page.goto('./');
            await waitForAppLoaded(page);
            const tree = await showTree(page, mobile);
            await expect(tree.locator('.tree-node').first()).toBeAttached();
            await expect(tree.locator('.tree-node[data-smart="1"]')).toHaveCount(0);
            await page.evaluate(() => { location.hash = '#/bookshelf/~favorites'; });
            await expect.poll(() => page.evaluate(() => document.body.classList.contains('app-view-main'))).toBe(true);
            expect(errors).toEqual([]);
        });

        test('設定でプラグインを切ると左ナビから消え、戻すと元どおり出る (ホームから)', async ({ page }) => {
            const errors = [];
            page.on('pageerror', (e) => errors.push(String(e)));
            await boot(page);
            const row = page.locator('#sidebar-bookshelf-tree .tree-node[data-smart="1"]');
            await expect(row).toHaveCount(1);
            await openSettingsByClick(page, 'plugins-section');
            const card = page.locator('#plugin-list-section .plugin-card-v2[data-plugin-id="fav-test"]');
            await expect(card.locator('.plugin-toggle-input')).toBeChecked();
            await card.locator('.toggle-switch').click();
            await expect(card.locator('.plugin-toggle-input')).not.toBeChecked();
            await expect.poll(() => loadedPluginIds(page)).not.toContain('fav-test');
            await expect(row).toHaveCount(0);
            // 戻す
            await card.locator('.toggle-switch').click();
            await expect(card.locator('.plugin-toggle-input')).toBeChecked();
            await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('fav-test');
            await expect(row).toHaveCount(1);
            await expect(row.locator('.bsr-count')).toHaveText('2');
            expect(errors).toEqual([]);
        });

        test('プラグインを切った後の URL はホームへ', async ({ page }) => {
            await bootWithPluginStore(page, { plugins: { 'fav-test': PLUGIN }, files: { 'private/settings.json': JSON.stringify({ disabledPlugins: ['fav-test'] }), 'private/notes.json': JSON.stringify(NOTES) } });
            await waitForAppLoaded(page, { books: 5 });
            await page.evaluate(() => { location.hash = '#/bookshelf/~favorites'; });
            await expect.poll(() => page.evaluate(() => document.body.classList.contains('app-view-main'))).toBe(true);
            await expect(page).not.toHaveURL(/~favorites/);
        });
    });
}
