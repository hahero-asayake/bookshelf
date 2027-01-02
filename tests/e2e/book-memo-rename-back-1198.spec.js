// イシュー#1198: 本の題を変えて読書ノートを書き、まとめ保存の前に題を元へ戻すと、古い中身が見えていた (新しい字は、変えた題のファイルに残ったまま見えない)。
// 画面の操作だけで通し、本を開いた時と読み直した後に新しい字が見える事 (空にした時は空のままな事) を、3つの保存先で見る。
// 題の変え方・ほかの端末が書いた場合の組は tests/unit/book-memo-rename-back-1198.test.js。
// 題を変えた後のまとめ保存 (0.8秒後) が先に走ると古いファイルが消えて起きないので、題を変える前から戻すまで page.clock を止める。
import { test, expect } from './helpers/test-base.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { setBookMemoValue, getBookMemoValue, closeBookMemo } from './helpers/book-memo.js';
import { TITLE, NEW_TITLE, PATH, NEW_PATH, OLD, STORES, pendingSync, pendingMoves, openDetail, rename, openMemo } from './helpers/book-memo-rename.js';

test.use({ viewport: { width: 1280, height: 800 } });

for (const [store, boot] of Object.entries(STORES)) {
    test.describe(`題を変えて読書ノートを書き、まとめ保存の前に題を戻す: ${store} (イシュー#1198)`, () => {
        test.skip(({ browserName }) => store === '端末のフォルダ' && browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');

        for (const [what, text] of [['新しい字を書いた時、本を開くと新しい字が見える', '題を変えた後に書いた新しい字'], ['空にした時、空のまま。古い中身が戻らない', '']]) {
            test(`${what}。読み直した後も同じ`, async ({ page }) => {
                test.slow(); // 起動を2回通す
                const read = await boot(page);
                await expect.poll(() => pendingSync(page), { timeout: 15_000, message: '起動の後の保存が済む' }).toBeNull();
                await openDetail(page);

                await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000)); // 先の時刻でないと止められない (間に積まれた予定はここで流れる)
                await rename(page, NEW_TITLE);
                await openMemo(page);
                expect(await getBookMemoValue(page), '題を変えても元の中身から書き始める').toBe(OLD);
                await setBookMemoValue(page, text);
                await closeBookMemo(page);
                await expect.poll(() => read(NEW_PATH), { message: '変えた題のファイルに届く' }).toBe(text);
                expect(await read(PATH), 'まとめ保存はまだ走っていない').toBe(OLD);
                await rename(page, TITLE);

                await page.clock.resume();
                await expect.poll(() => pendingSync(page), { timeout: 15_000, message: 'まとめ保存が済む' }).toBeNull();
                expect(JSON.parse(await pendingMoves(page)), '移動待ちの記録が残らない').toEqual([]);

                for (const when of ['そのまま開く', '読み直して開く']) {
                    if (when === '読み直して開く') {
                        await page.reload();
                        await waitForHubStartupForTest(page); // 読み直しの後の読み込みが済むまで (どの保存先でも同じ2つの表示で見る)。途中で押すと描き直しで閉じる
                    }
                    await openMemo(page);
                    const shown = await getBookMemoValue(page);
                    expect.soft(shown, `${when}: 古い中身が見えない`).not.toContain(OLD);
                    if (text) expect.soft(shown, `${when}: 新しい字が見える`).toBe(text);
                    await closeBookMemo(page);
                }
                expect.soft(await read(PATH), '元の題のファイルに、書いた中身が在る').toBe(text);
                expect.soft(await read(NEW_PATH), '変えた題のファイルが残らない').toBeNull();
                await expect(page.locator('#memo-conflict-dialog, #sync-conflict-dialog, #load-conflict-dialog')).toHaveCount(0);
            });
        }
    });
}
