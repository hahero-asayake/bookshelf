// イシュー#1188: ホームに初めから並べるウィジェットは6つ (設計書24 R-2・ADR-282)。
// まだ並びを変えていない人 (保存した home の欄が無い) だけに出る。自分で変えた人の並びは1つも変わらない。
// 見る物は画面 (並びと幅) と、保存先のファイル (private/main.json の home) の2つ。保存先は模擬の物だけを使う。
import { test, expect } from './helpers/test-base.js';
import { STORES, STORE_LABEL, createHomeStore, openHome, reopen, savedHome, savedBooks, shownIds, shownSpans, cards, resetHome, pressUndo, addByHand, emptyText } from './helpers/home-stores.js';
import { seedLibraryForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const WIDTHS = [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const FIRST = ['recent-books', 'today-pick', 'year-goal', 'pinned-memo', 'reading-stats', 'bookshelf-highlights'];
const COLS = { 390: [2, 2, 2, 2, 2, 2], 1280: [9, 3, 6, 6, 12, 12] };
// 自分で変えた人: 数だけのウィジェット・大きさ・設定・スマホの大きさ・今は無いプラグインの行を含む
const MINE = { widgets: [
    { id: 'counter-unrated', span: 6 },
    { id: 'heading', span: 12, config: { text: 'わたしの棚' } },
    { id: 'counter-total', span: 3, spanMobile: 'full' },
    { id: 'plugin-that-is-off', span: 6, config: { keep: '残す' } },
    { id: 'bookshelf-highlights', span: 9, config: { shelves: ['fixall001'] } },
    { id: 'counter-this-month', span: 3 },
    { id: 'year-goal', span: 6, spanMobile: 'half', config: { goal: 24 } },
] };
const MINE_SHOWN = MINE.widgets.map((w) => w.id).filter((id) => id !== 'plugin-that-is-off');
const skipNoFolder = (kind, browserName) => test.skip(kind === 'local' && browserName === 'webkit', '端末のフォルダは Chrome・Edge だけの機能 (WebKit には無い)');

for (const W of WIDTHS) {
    test.describe(`初めの並び ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, hasTouch: W.width <= 900 });

        for (const kind of STORES) {
            test(`(1) まだ変えていない人: 6つがこの順と幅で出て、開いただけ・本を足しただけでは並びが保存されない (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                const store = createHomeStore(kind);
                await openHome(page, store);
                await expect.poll(() => shownIds(page)).toEqual(FIRST);
                expect(await shownSpans(page)).toEqual(FIRST.map((id, i) => [id, COLS[W.name][i]]));
                expect(await savedHome(store)).toBeUndefined();
                await addByHand(page, 'B0FL118801', '手で足した本');   // ほかの保存を1回起こす
                await expect.poll(async () => (await savedBooks(store)).some((b) => b.asin === 'B0FL118801')).toBe(true);
                expect(await savedHome(store)).toBeUndefined();
                await reopen(page);
                await expect.poll(() => shownIds(page)).toEqual(FIRST);
            });

            test(`(2) 変えた人: 開いて保存しても、並び・大きさ・設定が1文字も変わらない (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                const store = createHomeStore(kind, { home: MINE });
                await openHome(page, store);
                await expect.poll(() => shownIds(page)).toEqual(MINE_SHOWN);
                await addByHand(page, 'B0FL118801', '手で足した本');
                await expect.poll(async () => (await savedBooks(store)).some((b) => b.asin === 'B0FL118801')).toBe(true);
                expect(JSON.stringify(await savedHome(store))).toBe(JSON.stringify(MINE));
                await reopen(page);
                await expect.poll(() => shownIds(page)).toEqual(MINE_SHOWN);
                expect(JSON.stringify(await savedHome(store))).toBe(JSON.stringify(MINE));
            });
        }

        test('(3) 最初の並びに戻す: 新しい6つが保存され、［元に戻す］で、まだ変えていない人は欄の無い形へ戻る', async ({ page }) => {
            const store = createHomeStore('hub');
            await openHome(page, store);
            const before = await shownIds(page);
            await resetHome(page);
            await expect.poll(async () => ((await savedHome(store))?.widgets || []).map((w) => w.id)).toEqual(FIRST);
            await pressUndo(page);
            await expect.poll(() => savedHome(store)).toBeUndefined();
            expect(await shownIds(page)).toEqual(before);
            await reopen(page);
            await expect.poll(() => shownIds(page)).toEqual(before);
            await expect(emptyText(page)).toHaveCount(0);
        });

        test('(4) 最初の並びに戻す: ［元に戻す］で、変えた人は前の並び・大きさ・設定へ戻る (切っているプラグインの行も残る)', async ({ page }) => {
            const store = createHomeStore('hub', { home: MINE });
            await openHome(page, store);
            await resetHome(page);
            await expect.poll(async () => ((await savedHome(store))?.widgets || []).map((w) => w.id).filter((id) => id !== 'plugin-that-is-off')).toEqual(FIRST);
            expect((await savedHome(store)).widgets.some((w) => w.id === 'plugin-that-is-off')).toBe(true);
            await pressUndo(page);
            await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(JSON.stringify(MINE));
            await expect.poll(() => shownIds(page)).toEqual(MINE_SHOWN);
        });

        test('(5) 保存先を決める前: 標準機能の無い4つが出る', async ({ page }) => {
            await seedLibraryForTest(page);
            await page.goto('index.html');
            await waitForHubStartupForTest(page);
            await expect.poll(() => shownIds(page)).toEqual(FIRST.filter((id) => !['year-goal', 'pinned-memo'].includes(id)));
            await expect(emptyText(page)).toHaveCount(0);
        });

        test('(5b) 本が0冊: 手順の箱と、標準機能の無い4つが出る', async ({ page }) => {
            await page.goto('index.html');
            await waitForHubStartupForTest(page);
            await expect(page.locator('#dashboard-welcome')).toBeVisible();
            await expect.poll(() => shownIds(page)).toEqual(FIRST.filter((id) => !['year-goal', 'pinned-memo'].includes(id)));
            await expect(cards(page).first()).toBeAttached();
        });
    });
}
