// 外す・除外・読了日を消す・キーで★を外す、の後の［元に戻す］で、保存したファイルの中身まで前の姿に戻る (イシュー#1215)。
// 保存先3つ (模擬のハブ・模擬の GitHub・ブラウザの中の本物のフォルダ=chromium だけ) × 押す時 (送り終わった後・送っている途中・つながらない時・
// 間に別の端末が直した時・送っている途中に別の端末の直しと合わさる時) × 4つの操作。
// 別の端末は、ハブと GitHub では2つ目のコンテキストの本物のアプリ、フォルダではファイルの書き換え (外の同期の代わり)。
// 幅は 1280。390 で流す時は環境変数 UNDO_WIDTH=390。
// ふだんは、押す時ごとに操作を1つだけ流す (CI の時間のため)。組み合わせの全部は UNDO_ALL=1 (1つの幅で66件・worker 9つで約1分)。
import { test, expect } from './helpers/test-base.js';
import { touchLocalFileForTest } from './helpers/gate-local.js';
import { closeOtherDeviceForTest } from './helpers/gate-device.js';
import {
    ASIN, OTHER, ADDED, SPARE, SLOW, LIST, pane, memoBox, openDetail, star, saved, pending, expectSaved, start, holdWrite, cut, changeElsewhere, otherDevice,
} from './helpers/late-edit-stores.js';
import { addByDetailPicker } from './helpers/shelf-picker.js';

const WIDTH = Number(process.env.UNDO_WIDTH || 1280);
const ok = (page) => page.locator('.cfm-ok').last();
const undo = (page) => page.locator('.toast').getByRole('button', { name: '元に戻す' });
const edit = (page) => page.locator('#app-detail .edit-mode-btn').click();

const OPS = {
    外す: async (page) => { await edit(page); await pane(page).locator('.bd-tree-row[data-bookshelf-id="fixshelf"] .remove-from-bookshelf').click(); await ok(page).click(); },
    除外: async (page) => { await edit(page); await pane(page).locator('.exclude-btn').click(); await ok(page).click(); },
    読了日を消す: async (page) => { await pane(page).locator('.bd-readdate-edit').click(); await pane(page).locator('.bd-readdate-clear').click(); },
    'キーで★を外す': async (page) => { await pane(page).locator('.star-rating').focus(); for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft'); },
};

/** 別の端末の直しを、操作の前の姿 before に足した形 */
const withElsewhere = (before, now, same) => {
    const want = structuredClone(before);
    want.notes[OTHER] = now.notes[OTHER]; // ★を付けた日・読了日は、別の端末が付けた物
    if (same) Object.assign(want.notes[ASIN], { memo: '別の端末のひとこと', memoAt: now.notes[ASIN].memoAt });
    if (!want.notes[ASIN].memoAt) delete want.notes[ASIN].memoAt; // フォルダではファイルを書き換えるだけなので、時刻が付かない
    return want;
};

const WHEN = {
    送り終わった後: async ({ page, store, before, run }) => {
        await run(page);
        await expect.poll(async () => JSON.stringify(await saved(store)), SLOW).not.toBe(JSON.stringify(before));
        await expect.poll(() => pending(page), SLOW).toBe(null);
        await undo(page).click({ timeout: 10_000 });
        return before;
    },
    送っている途中: async ({ page, kind, store, before, run }) => {
        const hold = await holdWrite(page, kind);
        await run(page);
        await expect.poll(() => hold.held(), SLOW).toBe(true);
        await undo(page).click({ timeout: 10_000 });
        await page.waitForTimeout(1200); // 戻した分の次の保存が、送っている間に予約される所まで
        await hold.end();
        return before;
    },
    つながらない時: async ({ page, kind, before, run }) => {
        const net = await cut(page, kind);
        await run(page);
        await expect.poll(() => net.hits(), SLOW).toBeGreaterThan(0);
        await undo(page).click({ timeout: 10_000 });
        await page.waitForTimeout(1200);
        // 戻した後に書いた字が届く = 送り直しが起きた事の印
        await openDetail(page, SPARE);
        await memoBox(page).fill('つながる前に書いた字');
        await page.waitForTimeout(1200);
        await net.back();
        if (kind === 'local') await memoBox(page).fill('つながる前に書いた字。'); // フォルダには「つながった」の知らせが無い。次の保存で送り直す
        const want = structuredClone(before);
        want.notes[SPARE].memo = kind === 'local' ? 'つながる前に書いた字。' : 'つながる前に書いた字';
        return want;
    },
    間に別の端末が直した時: async ({ page, kind, name, store, before, run }) => {
        await run(page);
        await expect.poll(async () => JSON.stringify(await saved(store)), SLOW).not.toBe(JSON.stringify(before));
        await expect.poll(() => pending(page), SLOW).toBe(null);
        const same = name !== '除外'; // 除外した本は、別の端末の画面に無い
        await changeElsewhere(page, kind, store, { same });
        const now = await saved(store);
        await undo(page).click({ timeout: 10_000 });
        return withElsewhere(before, now, same);
    },
    '送っている途中に、別の端末の直しと合わさる時': async ({ page, kind, store, before, run }) => {
        await changeElsewhere(page, kind, store, { same: true });
        const now = await saved(store);
        const hold = await holdWrite(page, kind);
        await run(page);
        await expect.poll(() => hold.held(), SLOW).toBe(true);
        await undo(page).click({ timeout: 10_000 });
        await page.waitForTimeout(1200);
        await hold.end();
        return withElsewhere(before, now, true);
    },
};
// ふだん流す組。合わさる時は、★と本棚で保存の道が違うので2つ
const USUAL = { 送り終わった後: ['除外'], 送っている途中: ['外す'], つながらない時: ['読了日を消す'], 間に別の端末が直した時: ['外す'], '送っている途中に、別の端末の直しと合わさる時': ['キーで★を外す', '除外'] };
const noteFor = (name) => (name === '読了日を消す' ? { readDate: '2026-05-01' } : {});

for (const kind of ['hub', 'github', 'local']) {
    test.describe(`［元に戻す］と保存したファイル ${kind}・幅${WIDTH}`, () => {
        test.use({ viewport: { width: WIDTH, height: WIDTH < 800 ? 844 : 900 }, timezoneId: 'Asia/Tokyo' });
        test.skip(({ browserName }) => kind === 'local' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        test.setTimeout(90_000);

        for (const [when, act] of Object.entries(WHEN)) for (const [name, run] of Object.entries(OPS)) {
            if (!process.env.UNDO_ALL && !USUAL[when].includes(name)) continue;
            test(`${when}・${name}`, async ({ page }) => {
                const store = await start(page, kind, noteFor(name));
                const before = await saved(store);
                expect(before.fixshelf).toEqual(LIST.fixshelf);
                expect(before.child).toEqual(LIST.child);
                expect(before.notes[ASIN]).toMatchObject({ rating: 5, memo: '元のひとこと', hasDetailMemo: true, ...noteFor(name) });
                const want = await act({ page, kind, name, store, before, run });
                await expectSaved(page, store, want);
            });
        }

        test('［元に戻す］のすぐ後に付けた★と、同じ本棚へ足した本が残る', async ({ page }) => {
            const store = await start(page, kind, {});
            const before = await saved(store);
            await OPS.外す(page);
            await expect.poll(async () => (await saved(store)).child, SLOW).not.toContain(ASIN);
            await undo(page).click({ timeout: 10_000 });
            await star(page, 2);
            await openDetail(page, ADDED);
            await edit(page);
            await addByDetailPicker(page, 'fixshelf');
            await expect.poll(async () => (await saved(store)).fixshelf, SLOW).toContain(ADDED);
            await expect.poll(async () => (await saved(store)).notes[ASIN].rating, SLOW).toBe(2);
            const now = await saved(store);
            expect(now.fixshelf.filter((a) => a !== ADDED)).toEqual(before.fixshelf);
            expect(now.child).toEqual(before.child);
            expect({ ...now.notes[ASIN], rating: 5 }).toMatchObject({ rating: 5, memo: '元のひとこと', hasDetailMemo: true });
        });

        test('同じ本棚を別の端末も変えていた時は、選ぶ箱が出て、選ぶまで保存先は変わらない', async ({ page }) => {
            const store = await start(page, kind, {});
            await OPS.外す(page);
            await expect.poll(async () => (await saved(store)).child, SLOW).not.toContain(ASIN);
            await expect.poll(() => pending(page), SLOW).toBe(null);
            if (kind === 'local') {
                const p = 'private/bookshelves/fixshelf.json'; const s = JSON.parse(await store.text(p));
                await touchLocalFileForTest(page, 'write', p, JSON.stringify({ ...s, books: [...s.books, ADDED] }, null, 2), 'home-stores');
            } else {
                const other = await otherDevice(page, store);
                await openDetail(other, ADDED);
                await edit(other);
                await addByDetailPicker(other, 'fixshelf');
                await expect.poll(async () => (await saved(store)).fixshelf, SLOW).toContain(ADDED);
                await expect.poll(() => pending(other), SLOW).toBe(null);
                await closeOtherDeviceForTest(other);
            }
            const theirs = await saved(store);
            await undo(page).click({ timeout: 10_000 });
            await expect(page.locator('#sync-conflict-dialog')).toBeVisible(SLOW);
            await page.waitForTimeout(1500);
            expect(await saved(store)).toEqual(theirs);
            expect(await page.evaluate(() => window.bookshelf.userData.bookshelves.find((s) => s.id === 'child').books)).toEqual(LIST.child);
        });
    });
}
