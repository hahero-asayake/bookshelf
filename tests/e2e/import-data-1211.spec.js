// イシュー#1211 (設計書24 の Q-9 順2・ADR-280): 取り込みで蔵書を壊さない。
// 取り込みの前と後で、画面の中・端末の控え・保存先 (模擬のハブ) の中身を丸ごと写し、「足した本・替わった4つの値・並びの頭」だけを
// 当てた物と比べる。ほかの所が1つでも変わったら、その所の名前を出して赤にする。始めの蔵書は helpers/import-select.js の見本
// (題を直した本・★・ひとこと・読了・自分の本棚・手で替えた並び・手で足した本・除外した本)。
import { test, expect } from './helpers/test-base.js';
import {
    LIB, USER, OLD, ENDED, PC_USE, row, rows, again, excludedRow, bootSelect, reopen, openImport, openLibrarySettings, addByHand, backToImport, hand, toPicked,
    items, box, blue, picker, done, toastOf, redToast, snapshot, stored, storedAsins, wanted, unexpected, changes,
} from './helpers/import-select.js';

test.use(PC_USE);
const FAILED = '取り込めませんでした';
const SAVE_MS = 2500; // 保存先への送信は操作の少し後にまとめて出る。「変わらない」を見る時は、それより長く待つ
const press = async (page) => { await blue(page).click(); await expect(done(page)).toBeVisible(); };
/** 取り込んだ後を丸ごと比べ、読み直した後も同じかを見る */
async function same(page, state, before, what) {
    const want = wanted(before, what);
    if (state) await expect.poll(() => unexpected({ 保存先: want.保存先 }, { 保存先: stored(state) }), { timeout: 15_000, message: '保存先' }).toEqual([]);
    expect(unexpected(want, await snapshot(page, state)), '取り込んだ直後').toEqual([]);
    await reopen(page, { hub: !!state });
    const after = await snapshot(page, state);
    const asins = (s) => s.画面の中.蔵書.books.map((b) => b.asin);
    expect(asins(after), '読み直した後の本').toEqual(asins(want));
    expect(after.画面の中.利用者.bookOrder.all, '読み直した後の並び').toEqual(want.画面の中.利用者.bookOrder.all);
    expect(unexpected({ 端末: { 蔵書: want.端末.蔵書, 利用者: { notes: want.端末.利用者.notes } } }, { 端末: { 蔵書: after.端末.蔵書, 利用者: { notes: after.端末.利用者.notes } } }), '読み直した後の端末').toEqual([]);
}
const ENDED_CHANGE = { B0OLD00001: { statusFromPlatformSearch: 'Revoked', lendingStatus: '' } };

for (const hub of [false, true]) {
    test.describe(hub ? '保存先＝模擬のハブ' : '保存先なし', () => {
        test.slow();
        const scene = (name, data, what) => test(name, async ({ page }) => {
            const state = await bootSelect(page, { hub });
            await toPicked(page, data);
            const before = await snapshot(page, state);
            await press(page);
            await same(page, state, before, what);
        });
        scene('新しい本だけ', rows(1, 3), { add: rows(1, 3) });
        scene('状態だけ', [again(1, ENDED), again(2), excludedRow()], { change: ENDED_CHANGE });
        scene('混ざり: 新しい本・状態が変わる本・同じままの本・除外した本', [row(1), again(1, ENDED), again(3), excludedRow(), row(2)], { add: rows(1, 2), change: ENDED_CHANGE });
        scene('200冊', rows(1, 200), { add: rows(1, 200) });
        scene('番号も題も同じ行が2つ: 1冊だけ入る', [row(1), row(1, { title: '　届いた本１ ' }), row(2)], { add: rows(1, 2) });
        scene('番号が同じで題が違う行: 2冊とも入り、読み直しても2冊', [row(1, { title: '上巻' }), row(1, { title: '下巻' }), row(2)], { add: [row(1, { title: '上巻' }), row(1, { title: '下巻' }), row(2)] });
        scene('番号の無い本は入らない', [row(1), row(7, { asin: undefined }), row(8, { asin: '' }), row(9, { asin: '  ' }), row(2)], { add: rows(1, 2) });
        scene('4つの値の欄が無いデータでは、在る本の値を消さない', [row(1), { asin: OLD[0].asin, title: '在る本1', authors: '在る著者1', acquiredTime: 1, readStatus: 'UNKNOWN', productImage: '' }], { add: [row(1)] });

        test('0冊: 在る本が同じ値で届いただけの時は、押せず、何も変わらない', async ({ page }) => {
            const state = await bootSelect(page, { hub });
            const before = await snapshot(page, state);
            await openImport(page);
            await hand(page, [again(1), again(2), excludedRow()]);
            await expect(picker(page)).toBeVisible();
            await expect(blue(page)).toBeDisabled();
            await page.waitForTimeout(hub ? SAVE_MS : 300);
            expect(changes(before, await snapshot(page, state))).toEqual([]);
        });

        test('受け取れないデータでは、何も変わらない', async ({ page }) => {
            const state = await bootSelect(page, { hub });
            const before = await snapshot(page, state);
            await openImport(page);
            for (const via of ['paste', 'file']) for (const data of ['{"a":1}', '[1,"x",null]', '[]', '{"items":[]}', 'こわれた字', [row(1, { asin: '' })]]) { await hand(page, data, via); await expect(picker(page), `${via} ${JSON.stringify(data)}`).toBeHidden(); }
            await page.waitForTimeout(hub ? SAVE_MS : 300);
            expect(changes(before, await snapshot(page, state))).toEqual([]);
        });

        test('2度押しても、入るのは1回分', async ({ page }) => {
            const state = await bootSelect(page, { hub });
            await toPicked(page, rows(1, 2));
            const before = await snapshot(page, state);
            await blue(page).evaluate((b) => { b.click(); b.click(); });
            await expect(done(page)).toBeVisible();
            await same(page, state, before, { add: rows(1, 2) });
        });

        test('番号が同じで題が違う2冊は、2度押し・読み直した後にもう1度渡しても3冊にならない', async ({ page }) => {
            const pair = [row(1, { title: '上巻' }), row(1, { title: '下巻' })];
            const state = await bootSelect(page, { hub });
            await toPicked(page, pair);
            const before = await snapshot(page, state);
            await blue(page).evaluate((b) => { b.click(); b.click(); });
            await expect(done(page)).toBeVisible();
            await same(page, state, before, { add: pair });
            await hand(page, pair);
            await expect(picker(page)).toBeVisible();
            await expect(blue(page)).toBeDisabled();
            expect((await snapshot(page)).画面の中.蔵書.books.filter((b) => b.asin === pair[0].asin).map((b) => b.title)).toEqual(['上巻', '下巻']);
        });

        // 端末へ書けない時。蔵書の書き込みで失敗する時と、蔵書は書けて利用者データの書き込みで失敗する時 (保存先が無い時だけ失敗に数える)
        for (const key of hub ? [LIB] : [LIB, USER]) {
            test(`失敗 (${key}): 何も変わらず、読み直しても同じ。空きができれば、もう1度押して入る`, async ({ page }) => {
                const state = await bootSelect(page, { hub });
                const data = [row(1), again(1, ENDED), row(2)];
                await toPicked(page, data);
                const before = await snapshot(page, state);
                await page.evaluate((k) => { window.failKeys[k] = 'QuotaExceededError'; }, key);
                await blue(page).click();
                await expect(toastOf(page, FAILED)).toBeVisible();
                await page.waitForTimeout(hub ? SAVE_MS : 300);
                expect(changes(before, await snapshot(page, state)), '失敗の直後 (並びの更新の時刻も同じ)').toEqual([]);
                await page.evaluate(() => { window.failKeys = {}; });
                // 別の保存が走っても、入らなかった本が混ざらない
                await openLibrarySettings(page);
                await page.locator('#add-book-manually').click();
                await addByHand(page, 'B0HAND0001', '後で手で足した本');
                const asins = [...OLD.map((b) => b.asin), 'B0HAND0001'];
                expect((await snapshot(page)).端末.蔵書.books.map((b) => b.asin), '別の保存の後の端末').toEqual(asins);
                if (hub) {
                    await expect.poll(() => storedAsins(state), { timeout: 15_000 }).toContain('B0HAND0001');
                    expect(storedAsins(state).filter((a) => a.startsWith('B0NEW')), '保存先に入らない').toEqual([]);
                }
                await backToImport(page);
                await expect(picker(page), '一覧が残る').toBeVisible();
                await expect(box(page, '届いた本1')).toBeChecked();
                const retry = await snapshot(page, state);
                await press(page);
                await same(page, state, retry, { add: rows(1, 2), change: ENDED_CHANGE });
            });
            test(`失敗 (${key}) の直後に読み直すと、押す前と同じ`, async ({ page }) => {
                const state = await bootSelect(page, { hub });
                await toPicked(page, [row(1), again(1, ENDED), row(2)]);
                const before = await snapshot(page, state);
                await page.evaluate((k) => { window.failKeys[k] = 'QuotaExceededError'; }, key);
                await blue(page).click();
                await expect(toastOf(page, FAILED)).toBeVisible();
                await reopen(page, { hub });
                const after = await snapshot(page, state);
                expect(changes(before.画面の中.蔵書.books, after.画面の中.蔵書.books), '本').toEqual([]);
                expect(after.画面の中.利用者.bookOrder, '並び').toEqual(before.画面の中.利用者.bookOrder);
                expect(after.画面の中.利用者.settings._updatedAt, '更新の時刻').toEqual(before.画面の中.利用者.settings._updatedAt);
            });
        }

        test('別のタブで保存先が替わった後は、何も書かず、一覧と印が残る', async ({ page }) => {
            const state = await bootSelect(page, { hub });
            await toPicked(page, rows(1, 2));
            const before = await snapshot(page, state);
            await page.evaluate(() => localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'github', methodChosen: true, github: { owner: 'x', repo: 'y', branch: 'main', basePath: '', token: 't' } })));
            await blue(page).click();
            await expect(page.locator('.toast').getByRole('button', { name: '読み直す' })).toBeVisible();
            await expect(done(page)).toBeHidden();
            await expect(items(page)).toHaveCount(2);
            await expect(box(page, '届いた本1')).toBeChecked();
            await page.waitForTimeout(hub ? SAVE_MS : 300);
            expect(changes(before, await snapshot(page, state))).toEqual([]);
        });
    });
}

test('保存先が500を返す間に取り込んでも本は端末に残り、直ると保存先にも1冊ずつ入る', async ({ page }) => {
    test.slow();
    const state = await bootSelect(page, { hub: true });
    await toPicked(page, [row(1), again(1, ENDED), row(2)]);
    const before = await snapshot(page, state);
    let broken = true;
    await page.route((u) => /\/data\//.test(u.pathname), (r) => (broken && !['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '' }) : r.fallback()));
    await press(page);
    await expect(redToast(page, FAILED), '保存先の失敗は、取り込みの失敗に数えない').toHaveCount(0);
    await page.waitForTimeout(SAVE_MS);
    expect(storedAsins(state), '直る前の保存先').toEqual(before.保存先.library.books.map((b) => b.asin));
    broken = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => storedAsins(state), { timeout: 30_000 }).toContain(row(2).asin);
    await same(page, state, before, { add: rows(1, 2), change: ENDED_CHANGE });
});
