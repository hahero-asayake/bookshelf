// イシュー#1207: 読書ノートを閉じてから保存先に届くまでの間に本の題を変えると、古い中身が見えていた (新しい字は、途中の題のファイルに残ったまま)。
// 題の大文字・小文字だけを変えて元と同じ字へ打ち直すと、区別しないフォルダ (Windows・Mac) でファイルが消えていた。
// 画面の操作だけで通す。題の変え方・まとめ保存との順番の組は tests/unit/book-memo-rename-while-sending-1207.test.js。
// 題を変えた後のまとめ保存 (0.8秒後) の番を決めるため、題を変える前から page.clock を止める。
import { test, expect } from './helpers/test-base.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { touchLocalFileForTest } from './helpers/gate-local.js';
import { setBookMemoValue, getBookMemoValue, closeBookMemo } from './helpers/book-memo.js';
import { ASIN, TITLE, NEW_TITLE, PATH, NEW_PATH, OLD, STORES, pendingSync, pendingMoves, openDetail, stopClock, rename, openMemo, holdNewTitleWrite } from './helpers/book-memo-rename.js';

test.use({ viewport: { width: 1280, height: 800 } });

const NEW = '題を変えた後に書いた新しい字';
const THIRD = 'さらに変えた題';
const fileOf = (title) => `private/books/${ASIN}__${title}.md`;
const TO = [['元へ戻す', TITLE, PATH], ['別の題にする', THIRD, fileOf(THIRD)]];
const synced = (page) => expect.poll(() => pendingSync(page), { timeout: 15_000, message: 'まとめ保存が済む' }).toBeNull();
const noDialog = (page) => expect(page.locator('#memo-conflict-dialog, #sync-conflict-dialog, #load-conflict-dialog')).toHaveCount(0);

/** 題を変えて読書ノートを書いて閉じ、変えた題のファイルへ送っている途中で止め、題を title に変える */
async function renameWhileSending(page, store, boot, title) {
    const read = await boot(page);
    await synced(page);
    await openDetail(page);
    await stopClock(page);
    await rename(page, NEW_TITLE);
    await openMemo(page);
    expect(await getBookMemoValue(page), '題を変えても元の中身から書き始める').toBe(OLD);
    await setBookMemoValue(page, NEW);
    const hold = await holdNewTitleWrite(page, store);
    await closeBookMemo(page);
    await expect.poll(hold.held, { message: '送っている途中' }).toBe(true);
    await rename(page, title);
    return { read, hold };
}
/** 今の題のファイルだけに新しい字が在る */
async function expectOnlyNew(page, read, file) {
    await expect.poll(() => read(file), { timeout: 15_000, message: '今の題のファイルに新しい字' }).toBe(NEW);
    await expect.poll(async () => JSON.parse(await pendingMoves(page)), { timeout: 15_000, message: '記録が残らない' }).toEqual([]);
    // 端末のフォルダで書き込みが失敗すると、作った直後の0文字のファイルが残る (前からの動き)
    expect.soft(await read(NEW_PATH) || null, '途中の題のファイルに字が残らない').toBeNull();
    if (file !== PATH) expect.soft(await read(PATH), '元の題のファイルが残らない').toBeNull();
}
async function expectShown(page, text, when) {
    await openMemo(page);
    expect.soft(await getBookMemoValue(page), when).toBe(text);
    await closeBookMemo(page);
}

for (const [store, boot] of Object.entries(STORES)) {
    test.describe(`読書ノートを送っている途中に題を変える: ${store} (イシュー#1207)`, () => {
        test.skip(({ browserName }) => store === '端末のフォルダ' && browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');

        for (const [what, title, file] of TO) {
            for (const how of ['ok', 'fail']) {
                test(`${what}・${how === 'ok' ? '届いた' : '届かなかった'}: 新しい字が見える。読み直した後も同じ`, async ({ page }) => {
                    test.slow(); // 起動を2回通す
                    const { read, hold } = await renameWhileSending(page, store, boot, title);
                    await hold.end(how);
                    if (how === 'ok') await expect.poll(() => read(NEW_PATH), { message: '途中の題のファイルに届く' }).toBe(NEW);
                    else {
                        const again = page.getByRole('button', { name: 'もう一度保存' }).first();
                        await expect(again).toBeVisible();
                        expect(await read(PATH), '届かなかった時、元の中身は在る').toBe(OLD);
                        await again.click();
                        await expect.poll(() => read(file), { message: '送り直すと今の題のファイルに届く' }).toBe(NEW);
                    }
                    await page.clock.resume();
                    await synced(page);
                    await expectShown(page, NEW, 'そのまま開く');
                    await page.reload();
                    await waitForHubStartupForTest(page);
                    await expectShown(page, NEW, '読み直して開く');
                    await expectOnlyNew(page, read, file);
                    await noDialog(page);
                });
            }

            test(`${what}・遅い通信で、送っている間にまとめ保存の番が来る: 何もしなくても保存先の今の題のファイルに新しい字が入る`, async ({ page }) => {
                test.slow();
                const { read, hold } = await renameWhileSending(page, store, boot, title);
                await page.clock.runFor(2_000); // 0.8秒後のまとめ保存が、送っている途中に始まる
                await hold.end('ok'); // 待っていたまとめ保存がすぐ続くので、途中の題のファイルが在る間は見ない (一瞬で移る事が在る)
                await page.clock.resume();
                await expectOnlyNew(page, read, file);
                await synced(page);
                await expectShown(page, NEW, '開く');
                await noDialog(page);
            });
        }

        test('別の題にする・届く前に読み直した: 端末の書きかけから、今の題のファイルに新しい字が入る', async ({ page }) => {
            test.slow();
            const { read } = await renameWhileSending(page, store, boot, THIRD);
            page.on('dialog', (d) => d.accept().catch(() => {})); // 保存の途中で離れる時の確かめ
            await page.clock.resume();
            await page.reload({ waitUntil: 'domcontentloaded' });
            await waitForHubStartupForTest(page);
            // 題の変更もまだ保存先に無いので、読み直すと食い違いの箱が出る (前からの動き)。端末の方を選んで、変えた題のまま続ける
            await page.locator('#load-conflict-dialog').getByRole('button', { name: 'この端末の内容で保存先を上書き' }).click();
            // 書きかけを送り直すのは、最後に打ってから20秒 (ほかのタブが打っている途中でない) より後
            await expect.poll(async () => { await page.clock.fastForward(10_000); return read(fileOf(THIRD)); }, { timeout: 30_000, intervals: [500], message: '今の題のファイルに新しい字' }).toBe(NEW);
            await expectShown(page, NEW, '開く');
            await expectOnlyNew(page, read, fileOf(THIRD));
            await noDialog(page);
            await page.unrouteAll({ behavior: 'ignoreErrors' }); // 止めたままの通信を残して終わらない
        });
    });
}

test.describe('題の大文字・小文字だけを変えて、元と同じ字へ打ち直す (イシュー#1207)', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');
    for (const caseInsensitive of [true, false]) {
        test(`${caseInsensitive ? '区別しない' : '区別する'}フォルダ: 字が残る`, async ({ page }) => {
            test.slow();
            // 区別しないフォルダ: 大文字・小文字だけ違う名前のファイルが在れば、それを指す
            if (caseInsensitive) await page.addInitScript(() => {
                const proto = FileSystemDirectoryHandle.prototype;
                const same = async (dir, name) => {
                    for await (const [k, h] of dir.entries()) if (h.kind === 'file' && k !== name && k.toLowerCase() === String(name).toLowerCase()) return k;
                    return name;
                };
                for (const m of ['getFileHandle', 'removeEntry']) {
                    const real = proto[m];
                    proto[m] = async function (name, ...args) { return real.call(this, await same(this, name), ...args); };
                }
            });
            const read = await STORES['端末のフォルダ'](page);
            await synced(page);
            await rename(page, 'Abc');
            await expect.poll(() => read(fileOf('Abc')), { timeout: 15_000 }).toBe(OLD);
            await synced(page);
            await stopClock(page);
            await rename(page, 'ABC');
            for (const text of [NEW, OLD]) {
                await openMemo(page);
                await setBookMemoValue(page, text);
                await closeBookMemo(page);
                await expect.poll(() => read(fileOf('ABC'))).toBe(text);
            }
            await page.clock.resume();
            await synced(page);
            await expectShown(page, OLD, 'そのまま開く');
            await page.reload();
            await waitForHubStartupForTest(page);
            await expectShown(page, OLD, '読み直して開く');
            expect.soft(await read(fileOf('ABC')), 'ファイルが在る').toBe(OLD);
            if (!caseInsensitive) expect.soft(await read(fileOf('Abc')), '古い写しが残らない').toBeNull();
            expect.soft(JSON.parse(await pendingMoves(page)), '記録が残らない').toEqual([]);
        });
    }
});

// 時計を止めた試験で、試験の読みがアプリの書いている途中に当たると、読みが返らず、字が届いていないように見えていた (試験の補助の側・イシュー#1231)。
// 読みと書きを必ずぶつける: アプリが書き終える直前で止めておき、試験がファイルを手に取った所で書き終えさせる (手に取ったファイルは読めなくなる)
test('時計を止めたまま、読書ノートを書いている途中のファイルを読んでも、読み直して新しい字が返る (イシュー#1231)', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');
    test.slow();
    await page.addInitScript((asin) => {
        const proto = FileSystemFileHandle.prototype;
        const { createWritable, getFile } = proto;
        const race = window.__race = { on: false, hits: 0 };
        let release = null;
        let closed = null;
        proto.createWritable = async function (...args) {
            const w = await createWritable.apply(this, args);
            if (!race.on || !this.name.startsWith(`${asin}__`)) return w;
            const close = w.close.bind(w);
            w.close = async () => {
                let done;
                closed = new Promise((r) => { done = r; });
                await new Promise((r) => { release = r; });
                try { return await close(); } finally { done(); }
            };
            return w;
        };
        proto.getFile = async function (...args) {
            const f = await getFile.apply(this, args);
            if (release && !/local-fs-adapter/.test(new Error().stack)) { // アプリの読みは止めない
                const go = release;
                release = null;
                go();
                await closed;
                race.hits += 1;
            }
            return f;
        };
    }, ASIN);
    const read = await STORES['端末のフォルダ'](page);
    await synced(page);
    await openDetail(page);
    await stopClock(page);
    await page.evaluate(() => { window.__race.on = true; });
    // 読む口は2つ (storage-fakes.js の readText と gate-local.js の touchLocalFileForTest)
    for (const [i, [text, readNow]] of [[NEW, read], [`${NEW}・2回目`, (path) => touchLocalFileForTest(page, 'read', path)]].entries()) {
        await openMemo(page);
        await setBookMemoValue(page, text);
        await closeBookMemo(page);
        await expect.poll(() => readNow(PATH), { message: `${i + 1}つめの口で読む` }).toBe(text);
        expect(await page.evaluate(() => window.__race.hits), '書いている途中に当たった回数').toBe(i + 1);
    }
    await page.evaluate(() => { window.__race.on = false; });
    await page.clock.resume();
    await synced(page);
    await expectShown(page, `${NEW}・2回目`, 'そのまま開く');
    await page.reload();
    await waitForHubStartupForTest(page);
    await expectShown(page, `${NEW}・2回目`, '読み直して開く');
    expect(await read(PATH), 'ファイルの字').toBe(`${NEW}・2回目`);
});
