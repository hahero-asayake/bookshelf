// イシュー#1188: 「最近追加した本」と「今月追加」は、このアプリに入れた日 (addedDate) で並べる・数える (設計書24 R-2・ADR-282)。
// 1回で取り込んだ本の中は購入日 (acquiredTime) の新しい順。入れた日は、取り込み直しても、除外して戻しても変わらない。
// 本は画面から入れ (取り込みの貼り付け・手動で追加)、左からの並びと、保存したファイルの addedDate を見る。
import { test, expect } from './helpers/test-base.js';
import { createHomeStore, openHome, reopen, savedBooks, recentTitles, monthCount, importBooks, addByHand } from './helpers/home-stores.js';

const WIDTHS = [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const DAY = 86400000;
// 前から在る10冊。入れた日はどれも前の年で、購入日は今年に近い (購入日で並べると、古い本の取り込みが右へ埋もれる)
const OLD = Array.from({ length: 10 }, (_, i) => ({ asin: `B0RA10000${i}`, title: `前からの本 ${i}`, authors: '見本の著者', acquiredTime: 1750000000000 + i * DAY, readStatus: 'UNKNOWN', productImage: '', source: 'kindle_import', addedDate: 1750000000000 + i * DAY }));
const OLD_LINE = OLD.map((b) => b.title).reverse();
// 購入日の古い3冊。データの順と購入日の順は違えておく
const NEW3 = [['中', 1500000000000], ['新', 1600000000000], ['古', 1400000000000]].map(([k, t], i) => ({ asin: `B0RA20000${i}`, title: `買ったのが${k}の本`, authors: '見本の著者', acquiredTime: t, readStatus: 'UNKNOWN', productImage: '' }));
const NEW3_LINE = ['買ったのが新の本', '買ったのが中の本', '買ったのが古の本'];
const HOME = { widgets: [{ id: 'counter-this-month', span: 6, spanMobile: 'full' }, { id: 'recent-books', span: 12, spanMobile: 'full' }] };
const added = async (store, list) => { const m = new Map((await savedBooks(store)).map((b) => [b.asin, b.addedDate])); return list.map((b) => m.get(b.asin)); };
const arrived = (store, list) => expect.poll(async () => (await added(store, list)).every(Number.isFinite), { timeout: 20_000 }).toBe(true);

for (const W of WIDTHS) {
    test.describe(`入れた日の順 ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, hasTouch: W.width <= 900 });

        test('(1) 購入日の古い3冊を取り込むと、左から3つに購入日の新しい順で並び、「今月追加」が3冊になる', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: OLD });
            await openHome(page, store);
            expect(await monthCount(page)).toMatch(/^0\s*冊/);
            await importBooks(page, NEW3);
            await expect.poll(() => recentTitles(page)).toEqual([...NEW3_LINE, ...OLD_LINE]);
            expect(await monthCount(page)).toMatch(/^3\s*冊/);
            await arrived(store, NEW3);
            await reopen(page);
            await expect.poll(() => recentTitles(page)).toEqual([...NEW3_LINE, ...OLD_LINE]);
        });

        test('(2) 手動で足した本が先頭に来る (読了日を前の年にして足した本も)', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: OLD });
            await openHome(page, store);
            await addByHand(page, 'B0RA300001', '手で足した本');
            await expect.poll(async () => (await recentTitles(page))[0]).toBe('手で足した本');
            await page.waitForTimeout(2500);
            await addByHand(page, 'B0RA300002', '前に読んだ本', { readDate: '2020-05-01' });
            await expect.poll(async () => (await recentTitles(page)).slice(0, 3)).toEqual(['前に読んだ本', '手で足した本', OLD_LINE[0]]);
            expect(await monthCount(page)).toMatch(/^2\s*冊/);
        });

        test('(3) 初めて全部を取り込んだ時は、購入日の新しい順 (前と同じ並び)', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: [] });
            await openHome(page, store);
            const all = [...NEW3, ...OLD.map(({ source, addedDate, ...b }) => b)];
            await importBooks(page, all);
            await expect.poll(() => recentTitles(page)).toEqual([...OLD_LINE, ...NEW3_LINE]);
        });

        test('(4) 同じ本を取り込み直しても、入れた日と並びが変わらない', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: OLD });
            await openHome(page, store);
            await importBooks(page, NEW3);
            await arrived(store, NEW3);
            const dates = await added(store, [...NEW3, ...OLD]);
            // 持っている3冊 (1冊は貸し出しの状態が変わった) と、新しい1冊。入れた時が分かれるように間を空ける
            await page.waitForTimeout(2500);
            const again = [...NEW3.map((b, i) => ({ ...b, ...(i === 0 ? { lendingStatus: 'LOANED' } : {}) })), { ...NEW3[0], asin: 'B0RA400001', title: '後から買った本', acquiredTime: 1300000000000 }];
            await importBooks(page, again);
            await expect.poll(() => recentTitles(page)).toEqual(['後から買った本', ...NEW3_LINE, ...OLD_LINE]);
            await expect.poll(async () => (await savedBooks(store)).find((b) => b.asin === NEW3[0].asin)?.lendingStatus).toBe('LOANED');
            expect(await added(store, [...NEW3, ...OLD])).toEqual(dates);
        });

        test('(5) 除外して戻しても、入れた日と並びが変わらない', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: OLD });
            await openHome(page, store);
            await importBooks(page, NEW3);
            await arrived(store, NEW3);
            const dates = await added(store, [...NEW3, ...OLD]);
            const line = await recentTitles(page);
            expect(line.slice(0, 3)).toEqual(NEW3_LINE);
            const target = NEW3[0];
            const done = page.evaluate((a) => window.bookshelf.excludeBook(a), target.asin);
            await page.locator('.cfm-overlay .cfm-ok').click();
            await done;
            await expect.poll(() => recentTitles(page)).toEqual(line.filter((t) => t !== target.title));
            await page.evaluate(() => window.bookshelf.showExclusionsModal());
            await page.locator(`.unexclude-btn[data-asin="${target.asin}"]`).click();
            await expect(page.locator(`.unexclude-btn[data-asin="${target.asin}"]`)).toHaveCount(0);
            await page.locator('#exclusions-modal-close').click();
            await expect.poll(() => recentTitles(page)).toEqual(line);
            await expect.poll(() => added(store, [...NEW3, ...OLD])).toEqual(dates);
        });

        test('(6) 読了日を入れた本を続けて2冊足すと、後に足した方が先頭に来る (購入日は先に足した方が新しい)', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: OLD });
            await openHome(page, store);
            await addByHand(page, 'B0RA500001', '先に足した本', { readDate: '2021-05-01' });
            // 1秒以内に続けて足した本は一緒に入れた本とみなすので、それより空ける
            await page.waitForTimeout(1500);
            await addByHand(page, 'B0RA500002', '後に足した本', { readDate: '2020-05-01' });
            await expect.poll(async () => (await recentTitles(page)).slice(0, 3)).toEqual(['後に足した本', '先に足した本', OLD_LINE[0]]);
        });

        test('(7) 90冊を1回で取り込むと、購入日の新しい80冊だけが並ぶ', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOME, books: OLD });
            await openHome(page, store);
            // 購入日はデータの順と違えておく (7 と 90 は互いに素なので、0〜89日が1回ずつ出る)
            const many = Array.from({ length: 90 }, (_, i) => ({ asin: `B0RA6000${String(i).padStart(2, '0')}`, title: `まとめて入れた本 ${(i * 7) % 90}`, authors: '見本の著者', acquiredTime: 1500000000000 + ((i * 7) % 90) * DAY, readStatus: 'UNKNOWN', productImage: '' }));
            await importBooks(page, many);
            await expect.poll(() => recentTitles(page)).toEqual(Array.from({ length: 80 }, (_, i) => `まとめて入れた本 ${89 - i}`));
            expect(await monthCount(page)).toMatch(/^90\s*冊/);
        });

        test('(8) 「今月追加」は、入れた日が今月1日の0時からの本だけを数える', async ({ page }) => {
            // 月の変わり目で結果が変わらないよう、時計を2月1日の朝に止める。購入日は入れた日と逆の月にしておく
            await page.clock.setFixedTime(new Date(2027, 1, 1, 9, 0));
            const first = new Date(2027, 1, 1).getTime();
            const book = (n, title, addedDate, acquiredTime) => ({ ...OLD[0], asin: `B0RA70000${n}`, title, addedDate, acquiredTime });
            const store = createHomeStore('hub', { home: HOME, books: [
                book(1, '先月の終わりに入れた本', first - 1, first + 3600000),
                book(2, '今月の初めに入れた本', first, first - 40 * DAY),
                book(3, '今朝入れた本', first + 8 * 3600000, first - 400 * DAY),
            ] });
            await openHome(page, store);
            expect(await monthCount(page)).toMatch(/^2\s*冊/);
            await expect.poll(async () => (await recentTitles(page))[0]).toBe('今朝入れた本');
        });

        test('(9) 入れた日の無い本は後ろに購入日の順で並び、「今月追加」に数えない。開いただけでは値を入れない', async ({ page }) => {
            const now = Date.now();
            const undated = [['前', now - 2 * DAY], ['後', now - DAY]].map(([k, t], i) => ({ ...OLD[0], asin: `B0RA80000${i}`, title: `入れた日の無い${k}の本`, acquiredTime: t, addedDate: undefined }));
            const store = createHomeStore('hub', { home: HOME, books: [undated[0], ...OLD, undated[1]] });
            await openHome(page, store);
            await expect.poll(() => recentTitles(page)).toEqual([...OLD_LINE, '入れた日の無い後の本', '入れた日の無い前の本']);
            expect(await monthCount(page)).toMatch(/^0\s*冊/);
            expect(await added(store, undated)).toEqual([undefined, undefined]);
            // 保存すると、その時の時刻が入る (前からの決まり・イシュー#612)。ほかの本の入れた日は変わらない
            await addByHand(page, 'B0RA800009', '手で足した本');
            await arrived(store, undated);
            expect(await added(store, OLD)).toEqual(OLD.map((b) => b.addedDate));
        });
    });
}
