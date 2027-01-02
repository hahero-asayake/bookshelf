// イシュー#1212: 題を変えた後のまとめ保存 (0.8秒後) の途中で題をもう一度変えると、読書ノートが今の題で読めなくなり、字が途中の題のファイルに残っていた。
// 画面の操作だけで通す。題の変え方・失敗の仕方の組は tests/unit/book-memo-rename-in-batch-1212.test.js。
import { test, expect } from './helpers/test-base.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { setBookMemoValue, getBookMemoValue, closeBookMemo } from './helpers/book-memo.js';
import { ASIN, TITLE, NEW_TITLE, PATH, NEW_PATH, OLD, STORES, pendingSync, pendingMoves, openDetail, rename, openMemo, holdMoveBatch } from './helpers/book-memo-rename.js';

test.use({ viewport: { width: 1280, height: 800 } });

const NEW = 'まとめ保存の途中に書いた新しい字';
const THIRD = 'さらに変えた題';
const FOURTH = 'もっと変えた題';
const fileOf = (title) => (title === TITLE ? PATH : `private/books/${ASIN}__${title}.md`);
const synced = (page) => expect.poll(() => pendingSync(page), { timeout: 15_000, message: 'まとめ保存が済む' }).toBeNull();
const stopClock = async (page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000)); // 先の時刻でないと止められない

/** 題を変え、その移動を載せたまとめ保存を途中で止める */
async function renameAndHold(page, boot, when) {
    const read = await boot(page);
    await synced(page);
    await openDetail(page);
    await stopClock(page);
    const hold = await holdMoveBatch(page, when);
    await rename(page, NEW_TITLE);
    await page.clock.runFor(2_000); // 0.8秒後のまとめ保存が始まる
    await expect.poll(hold.held, { message: 'まとめ保存の途中' }).toBe(true);
    return { read, hold };
}
/** 詳細と読書ノートの画面に text が出て、今の題のファイルだけに在る。読み直した後も同じ */
async function expectText(page, read, title, text) {
    const shown = async (when) => {
        await openDetail(page);
        await expect.soft(page.locator('#book-detail-pane'), `${when}: 詳細に出る`).toContainText(text);
        await openMemo(page);
        expect.soft(await getBookMemoValue(page), `${when}: 読書ノートの画面`).toBe(text);
        await closeBookMemo(page);
    };
    await shown('そのまま');
    await synced(page);
    await expect.poll(() => read(fileOf(title)), { timeout: 15_000, message: '今の題のファイルに字が在る' }).toBe(text);
    await expect.poll(async () => JSON.parse(await pendingMoves(page)), { timeout: 15_000, message: '記録が残らない' }).toEqual([]);
    for (const other of [PATH, NEW_PATH, fileOf(THIRD), fileOf(FOURTH)].filter((p) => p !== fileOf(title))) expect.soft(await read(other), `${other} が残らない`).toBeNull();
    await page.reload();
    await waitForHubStartupForTest(page);
    await shown('読み直した後');
    await expect(page.locator('#memo-conflict-dialog, #sync-conflict-dialog, #load-conflict-dialog')).toHaveCount(0);
}

for (const [store, boot] of Object.entries(STORES)) {
    test.describe(`まとめ保存の途中に題を変える: ${store} (イシュー#1212)`, () => {
        test.skip(({ browserName }) => store === '端末のフォルダ' && browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');
        test.beforeEach(() => test.slow()); // 起動を2回通す

        for (const [what, titles] of [['別の題にする', [THIRD]], ['元へ戻す', [TITLE]], ['2回続けて変える', [THIRD, FOURTH]]]) {
            test(`${what}: 読書ノートが今の題で見え、途中の題のファイルが残らない`, async ({ page }) => {
                const { read, hold } = await renameAndHold(page, boot, 'before');
                for (const t of titles) await rename(page, t);
                await hold.end();
                await page.clock.resume();
                await expectText(page, read, titles.at(-1), OLD);
            });
        }

        for (const [what, title] of [['別の題にする', THIRD], ['元へ戻す', TITLE]]) test(`${what}・まとめ保存の間ずっと読書ノートを開いていて、閉じる: 閉じた後に移動が送られる`, async ({ page }) => {
            const { read, hold } = await renameAndHold(page, boot, 'before');
            await rename(page, title);
            await openMemo(page);
            await hold.end();
            await page.clock.resume();
            await expect.poll(() => read(NEW_PATH), { timeout: 15_000 }).toBe(OLD); // 止めていた分が届く
            await synced(page); // 開いている間の保存が、移動を見送って終わる
            expect(JSON.parse(await pendingMoves(page)), '開いている間は移さない').toHaveLength(1);
            await closeBookMemo(page);
            await expect.poll(async () => JSON.parse(await pendingMoves(page)), { timeout: 15_000, message: '閉じた後に移動を送る' }).toEqual([]);
            await expectText(page, read, title, OLD);
        });

        for (const gap of [300, 2_000]) test(`欄を続けて3回直す (間${gap / 1000}秒): 読書ノートが最後の題で見え、途中の題のファイルが残らない`, async ({ page }) => {
            const read = await boot(page);
            await synced(page);
            for (const t of [NEW_TITLE, THIRD, FOURTH]) { await rename(page, t); await page.waitForTimeout(gap); }
            // 間0.3秒の時は、送る前に読書ノートを開く (開いている間の移動は見送られ、閉じた後に送る)
            await expectText(page, read, FOURTH, OLD);
        });

        test('題を直した直後に読み直す: 読書ノートが直した題で見える', async ({ page }) => {
            test.setTimeout(60_000);
            const read = await boot(page);
            await synced(page);
            page.on('dialog', (d) => d.accept().catch(() => {}));
            await rename(page, THIRD); // 保存先の版をそろえる (見本の library.json には日時が無い)
            await synced(page);
            await rename(page, NEW_TITLE);
            await page.reload({ waitUntil: 'domcontentloaded' });
            await waitForHubStartupForTest(page);
            await expectText(page, read, NEW_TITLE, OLD);
        });

        test('読書ノートを書いて閉じ、その字を送り終わる前に題をもう一度変える: 新しい字が今の題で見える', async ({ page }) => {
            const { read, hold } = await renameAndHold(page, boot, 'before');
            await openMemo(page);
            expect(await getBookMemoValue(page)).toBe(OLD);
            await setBookMemoValue(page, NEW);
            await closeBookMemo(page); // 送る字は、止まっているまとめ保存の後ろに並ぶ
            await rename(page, THIRD);
            await hold.end();
            await page.clock.resume();
            await expectText(page, read, THIRD, NEW);
        });

        test('保存先に届いた後・応答が来る前に読み直し、それから題を変える: 読書ノートが今の題で見える', async ({ page }) => {
            const { read } = await renameAndHold(page, boot, 'after');
            expect(await read(NEW_PATH), '途中の題のファイルに届いている').toBe(OLD);
            expect(await read(PATH)).toBeNull();
            page.on('dialog', (d) => d.accept().catch(() => {})); // 保存の途中で離れる時の確かめ
            await page.clock.resume();
            await page.reload({ waitUntil: 'domcontentloaded' });
            await waitForHubStartupForTest(page);
            await openDetail(page);
            await stopClock(page); // 片付ける保存が走る前に変える
            await rename(page, THIRD);
            await page.clock.resume();
            await expectText(page, read, THIRD, OLD);
        });
    });
}
