// イシュー#1103: 使い始めの人の点検で見つかった不具合5件の再発防止。幅1280 と 390 の両方で、画面の操作で見る。
//   72 本棚の選び … 画面の印・「N冊を選択中」・操作の対象が合う (検索や絞り込みで隠れた本も選びに残り、消す確かめに何冊かを書く)
//   18 確かめの箱 … 消す確かめは［キャンセル］から始まり、開いてそのままの Enter では消えない
//   79 「すべて見る」… プラグインが絞った一覧は、「すべての本」を開き直すと外れる
//   59 取り込みの数 … 届いた本・まだ取り込んでいない本が、貼ったデータの中の冊数になる (字は #1211)
//   98 長文メモ … 全画面のまま閉じた後の Esc でエラーが出ない
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';
import { openBookMemoInAppEditor } from './helpers/book-memo.js';
import { openImportPage, openImportData } from './helpers/import.js';

const TOTAL = 40;
const books = Array.from({ length: TOTAL }, (_, i) => ({
    asin: `B0FX${String(i).padStart(6, '0')}`, title: i < 6 ? `巻もの ${i + 1}` : i < 9 ? `青い本 ${i}` : i < 12 ? `赤い本 ${i}` : `見本の本 ${i}`,
    authors: '見本の著者', acquiredTime: 1700000000000 + (TOTAL - i) * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000
}));
const EXCLUDED = 'B0FXEXCL01';
const today = () => { const d = new Date(); return `${d.getFullYear()}-01-01`; };

async function boot(page, width, { widgetPack = samplePlugin('widget-pack') } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const notes = {};
    books.slice(12, 20).forEach((b) => { notes[b.asin] = { memo: 'めも' }; });
    books.slice(20, 25).forEach((b) => { notes[b.asin] = { readDate: today() }; });
    await bootWithPluginStore(page, {
        books,
        plugins: { 'widget-pack': widgetPack, 'series-grouping': samplePlugin('series-grouping') },
        files: {
            'private/main.json': JSON.stringify({ home: { widgets: ['memo-books', 'unshelved', 'unread', 'year-goal'].map((id) => ({ id, span: 12 })) } }),
            'private/notes.json': JSON.stringify({ notes }),
            'private/exclusions.json': JSON.stringify({ excludedASINs: [EXCLUDED] }),
            'private/bookshelves.json': JSON.stringify({ bookshelves: [{ internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true }, { internalId: 'fx1103s1', slug: 'shelf-a', name: '見本の本棚' }] }),
            'private/bookshelves/shelf-a.json': JSON.stringify({ books: books.slice(0, 10).map((b) => b.asin) })
        }
    });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['widget-pack', 'series-grouping']));
    return errors;
}

const phone = (page) => page.viewportSize().width < 700;
const cards = (page) => page.locator('#bookshelf .book-item');
const marked = (page) => page.locator('#bookshelf .book-item.selected');
const card = (page, i) => page.locator(`#bookshelf .book-item[data-asin="${books[i].asin}"]`);
const pick = async (page, i) => { await card(page, i).click({ position: { x: 40, y: 60 } }); };

async function goHome(page) {
    await page.locator(phone(page) ? '[data-mobile-nav="home"]' : '.sidebar-brand').click();
    await expect(page.locator('body')).toHaveClass(/app-view-main/);
}
async function openShelf(page, name) {
    if (phone(page)) await page.locator('[data-mobile-nav="shelves"]').click();
    await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: name }).first().click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
}
const openAll = (page) => openShelf(page, 'すべて');
async function search(page, text) {
    const box = page.locator('#search-input');
    if (!await box.isVisible()) await page.locator('#toggle-search').click();
    await box.fill(text);
}
// 画面の印の数と「N冊を選択中」(0冊の時は「0冊」)。hidden = 選んだ中の、いま見えていない冊数
async function expectSelection(page, { marks, hidden = 0 }) {
    await expect(marked(page)).toHaveCount(marks);
    const n = marks + hidden;
    await expect(page.locator('#bulk-count')).toHaveText(n ? `${n}冊を選択中` : '0冊');
}
const cfm = (page) => page.locator('.cfm-overlay');
const HIDDEN_NOTE = 'いま見えていない本を';

for (const width of [1280, 390]) {
    test.describe(`幅${width}`, () => {
        test('72 ホームへ行って戻っても、選んだ印と冊数と除外される本が合う', async ({ page }) => {
            await boot(page, width);
            await openAll(page);
            await page.locator('#toggle-select-mode').click();
            await pick(page, 0);
            await expectSelection(page, { marks: 1 });
            await goHome(page);
            await openAll(page);
            await expectSelection(page, { marks: 1 });
            await expect(card(page, 0)).toHaveClass(/selected/);
            await pick(page, 2);
            await expectSelection(page, { marks: 2 });
            await page.locator('#bulk-exclude').click();
            await expect(cfm(page).locator('.cfm-message')).toContainText('選択した2冊');
            await expect(cfm(page).locator('.cfm-message')).not.toContainText(HIDDEN_NOTE);
            await cfm(page).locator('.cfm-ok').click();
            await expect(cards(page)).toHaveCount(TOTAL - 2);
            await expect(card(page, 0)).toHaveCount(0);
            await expect(card(page, 2)).toHaveCount(0);
            await expectSelection(page, { marks: 0 });
        });

        test('72 検索で隠れた本も選びに残り、消す確かめに何冊かを書く', async ({ page }) => {
            await boot(page, width);
            await openAll(page);
            await page.locator('#toggle-select-mode').click();
            await search(page, '青い本');
            await expect(cards(page)).toHaveCount(3);
            await pick(page, 6); await pick(page, 7);
            await expectSelection(page, { marks: 2 });
            // 別の語で検索して選んだ物は足し合わさる
            await search(page, '赤い本');
            await expect(card(page, 9)).toBeVisible();
            await expectSelection(page, { marks: 0, hidden: 2 });
            await pick(page, 9);
            await expectSelection(page, { marks: 1, hidden: 2 });
            await page.locator('#bulk-exclude').click();
            await expect(cfm(page).locator('.cfm-message')).toContainText('選択した3冊');
            await expect(cfm(page).locator('.cfm-message')).toContainText('いま見えていない本を2冊含みます。');
            await page.keyboard.press('Escape');
            await expect(cfm(page)).toHaveCount(0);
            // 検索を消すと印が戻り、見えない本が無いので1行も出ない
            await search(page, '');
            await expect(cards(page)).toHaveCount(TOTAL);
            await expectSelection(page, { marks: 3 });
            await page.locator('#bulk-exclude').click();
            await expect(cfm(page).locator('.cfm-message')).toContainText('選択した3冊');
            await expect(cfm(page).locator('.cfm-message')).not.toContainText(HIDDEN_NOTE);
            await page.keyboard.press('Escape');
        });

        test('72 別の本棚を開くと前の選びは外れる・本棚から外す確かめにも見えない冊数を書く', async ({ page }) => {
            await boot(page, width);
            await openAll(page);
            await page.locator('#toggle-select-mode').click();
            await pick(page, 0); await pick(page, 1);
            await openShelf(page, '見本の本棚');
            await expect(cards(page)).toHaveCount(10);
            await expectSelection(page, { marks: 0 });
            await pick(page, 6); await pick(page, 0);
            await search(page, '青い本');
            await expect(cards(page)).toHaveCount(3);
            await expectSelection(page, { marks: 1, hidden: 1 });
            await page.locator('#bulk-remove-shelf').click();
            await expect(cfm(page).locator('.cfm-message')).toContainText('選択した2冊');
            await expect(cfm(page).locator('.cfm-message')).toContainText('いま見えていない本を1冊含みます。');
            await cfm(page).locator('.cfm-ok').click();
            await expectSelection(page, { marks: 0 });
            await search(page, '');
            await expect(cards(page)).toHaveCount(8);
            // 元の本棚へ戻っても、前の選びは戻らない
            await openAll(page);
            await expect(cards(page)).toHaveCount(TOTAL);
            await expectSelection(page, { marks: 0 });
        });

        test('72 選んだ本が蔵書から無くなったら、選びからも外れる', async ({ page }) => {
            await boot(page, width);
            await openAll(page);
            await page.locator('#toggle-select-mode').click();
            await pick(page, 0); await pick(page, 1);
            await page.evaluate((asin) => { window.bookshelf.excludeBook(asin); }, books[0].asin);
            await cfm(page).locator('.cfm-ok').click();
            await expect(cards(page)).toHaveCount(TOTAL - 1);
            await expectSelection(page, { marks: 1 });
            await expect(card(page, 1)).toHaveClass(/selected/);
        });

        test('72 並び替えの後は印と冊数が残り、「先頭へ移動」の後は0冊に戻って選択の状態が続く', async ({ page }) => {
            await boot(page, width);
            await openShelf(page, '見本の本棚');
            await page.locator('#toggle-select-mode').click();
            await pick(page, 3);
            await page.locator('#sort-order').evaluate((s) => { s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); });
            await expect(page.locator('#bookshelf')).toHaveClass(/is-custom-order/);
            await expectSelection(page, { marks: 1 });
            await goHome(page); await openShelf(page, '見本の本棚');
            await page.locator('#bulk-move-front').click();
            await expect(cards(page).first()).toHaveAttribute('data-asin', books[3].asin);
            await expectSelection(page, { marks: 0 }); // イシュー#1125: 4つの操作の後は0冊 (設計書24 K-2)
            await expect(page.locator('#bulk-bar')).toBeVisible();
        });

        test('18 消す確かめは［キャンセル］から始まり、そのままの Enter では消えない', async ({ page }) => {
            await boot(page, width);
            await openAll(page);
            await page.locator('#toggle-select-mode').click();
            await pick(page, 0);
            await page.locator('#bulk-exclude').focus();
            await page.keyboard.press('Enter');
            await expect(cfm(page)).toBeVisible();
            await page.keyboard.press('Enter');
            await expect(cfm(page)).toHaveCount(0);
            await expect(cards(page)).toHaveCount(TOTAL);
            await expectSelection(page, { marks: 1 });
            // 自分で赤いボタンへ移って押した Enter は「はい」
            await page.locator('#bulk-exclude').click();
            await expect(cfm(page).locator('.cfm-cancel')).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(cfm(page).locator('.cfm-ok')).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(cfm(page)).toHaveCount(0);
            await expect(cards(page)).toHaveCount(TOTAL - 1);
        });

        test('79 「すべて見る」の後で「すべての本」を開くと、全部の本が出る', async ({ page }) => {
            const errors = await boot(page, width);
            // 種類ごとの冊数: メモ8・本棚に無い 40-10・今年読み終えた5・読んでいない 40-5
            for (const [kind, n] of [['memo', 8], ['unshelved', 30], ['read-this-year', 5], ['unread', 35]]) {
                await goHome(page);
                await page.locator(`.wp-more[data-kind="${kind}"]`).first().click();
                await expect(cards(page), kind).toHaveCount(n);
                // 本の詳細を開いて戻った時は絞ったまま
                await cards(page).first().click();
                await expect(page).toHaveURL(/#\/?book\//);
                await page.goBack();
                await expect(page).toHaveURL(/#\/bookshelf\/all$/);
                await expect(cards(page), kind).toHaveCount(n);
                await goHome(page);
                await openAll(page);
                await expect(cards(page), kind).toHaveCount(TOTAL);
            }
            // 絞った一覧に居るまま押しても、全部の本が出る
            await goHome(page);
            await page.locator('.wp-more[data-kind="memo"]').first().click();
            await expect(cards(page)).toHaveCount(8);
            await openAll(page);
            await expect(cards(page)).toHaveCount(TOTAL);
            expect(errors).toEqual([]);
        });

        test('79 自分で入れた検索とシリーズまとめは、ホームから戻っても切れない', async ({ page }) => {
            await boot(page, width);
            await openAll(page);
            const toggle = page.locator('[data-header-item="plugin:series-grouping-toggle-btn"] .plugin-ui-button').first();
            await toggle.evaluate((el) => el.click()); // 狭い幅では引き出しの中に在る
            await expect(cards(page)).not.toHaveCount(TOTAL);
            const grouped = await cards(page).count();
            await goHome(page); await openAll(page);
            await expect(cards(page)).toHaveCount(grouped);
            // 「すべて見る」を挟んでも、まとめは切れない
            await goHome(page);
            await page.locator('.wp-more[data-kind="memo"]').first().click();
            await expect(cards(page)).not.toHaveCount(grouped);
            await openAll(page);
            await expect(cards(page)).toHaveCount(grouped);
            await search(page, '青い本');
            await expect(cards(page)).not.toHaveCount(grouped);
            const found = await cards(page).count();
            await goHome(page); await openAll(page);
            await expect(cards(page)).toHaveCount(found);
            await expect(page.locator('#search-input')).toHaveValue('青い本');
        });

        test('79 保存先に残る古い版のウィジェットでも、全部の本が出る', async ({ page }) => {
            const old = (name) => readFileSync(fileURLToPath(new URL(`../fixtures/widget-pack-0.5.0/${name}`, import.meta.url)), 'utf8');
            await boot(page, width, { widgetPack: { 'manifest.json': old('manifest.json'), 'index.js': old('index.js') } });
            await page.locator('.wp-more[data-kind="memo"]').first().click();
            await expect(cards(page)).toHaveCount(8);
            await goHome(page);
            await openAll(page);
            await expect(cards(page)).toHaveCount(TOTAL);
        });

        test('59 取り込みの「届いた本・まだ取り込んでいない本」は、貼ったデータの中の冊数', async ({ page }) => {
            await boot(page, width);
            const b = (asin, title) => ({ title, authors: '見本の著者', acquiredTime: 1700000004000, readStatus: 'UNKNOWN', asin, productImage: '' });
            const fresh = [b('B0FXNEW001', '新しい本A'), b('B0FXNEW002', '新しい本B')];
            const paste = async (list) => {
                await openImportPage(page);
                await openImportData(page);
                await page.locator('#kindle-paste-input').fill(JSON.stringify(list));
                await page.locator('#import-from-paste').click();
            };
            const stats = page.locator('#book-list-stats');
            await paste(fresh);
            await expect(stats).toContainText('届いた本は2冊です。まだ取り込んでいない本は2冊です。');
            await page.locator('#cancel-import').click(); // 閉じても一覧は残るので (#1211)、先に取り込み方の一覧へ戻る
            // × は無い (#1180)。狭い幅は「←」・パソコンは Esc で閉じる
            if (await page.locator('#import-page-back').isVisible()) await page.locator('#import-page-back').click();
            else await page.keyboard.press('Escape');
            await expect(page.locator('#import-modal')).not.toHaveClass(/show/);
            await paste([...fresh, b(books[0].asin, books[0].title), b(EXCLUDED, '除外した本')]);
            await expect(stats).toContainText('届いた本は4冊です。まだ取り込んでいない本は2冊です。');
            await page.getByLabel('取り込み済みの本も表示する').check();
            await expect(page.locator('#book-list .existing-book')).toHaveCount(1);
            await expect(page.locator('#book-list .excluded-book')).toHaveCount(1);
        });

        test('98 長文メモを全画面のまま閉じた後、Esc を押してもエラーが出ない', async ({ page }) => {
            const errors = await boot(page, width);
            await openBookMemoInAppEditor(page, books[0].asin);
            const face = page.locator('#book-memo-modal');
            const cm = face.locator('.CodeMirror');
            await expect(cm).toBeVisible();
            // 狭い幅は道具の列に全画面のボタンが無い＝つないだキーボードの F11 で入る
            if (phone(page)) { await cm.click(); await page.keyboard.press('F11'); }
            else await face.locator('.editor-toolbar button.fullscreen').click();
            await expect(cm).toHaveClass(/CodeMirror-fullscreen/);
            await page.evaluate(() => document.activeElement.blur());
            await page.keyboard.press('Escape');
            await expect(face).not.toHaveClass(/show/);
            await page.keyboard.press('Escape');
            await page.keyboard.press('Escape');
            expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
            await expect(page.getByText('予期しないエラー')).toHaveCount(0);
            expect(errors).toEqual([]);
        });
    });
}
