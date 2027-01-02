// 本棚を消す・まとめて外す・まとめて除外、の後の［元に戻す］で、保存したファイルの中身まで前の姿に戻り、後から消えない (イシュー#1220)。
// 保存先3つ × 押す時9つ × 3つの操作。幅は 1280。390 は環境変数 UNDO_WIDTH=390。
// ふだんは、押す時ごとに操作を1つか2つだけ流す (CI の時間のため)。組み合わせの全部は UNDO_ALL=1。
import { test, expect } from './helpers/test-base.js';
import { touchLocalFileForTest } from './helpers/gate-local.js';
import { closeOtherDeviceForTest } from './helpers/gate-device.js';
import { addByDetailPicker } from './helpers/shelf-picker.js';
import { SLOW, DIR, undo, memoBox, openDetail, shelfOps, saved as readSaved, pending, startStore, reopen, holdWrite, cut, otherDevice, rateElsewhere } from './helpers/undo-stores.js';

const WIDTH = Number(process.env.UNDO_WIDTH || 1280);
const ASIN = 'B000000002';
const OTHER = 'B000000003'; // 別の端末が直す本
const ADDED = 'B000000004'; // 本棚に入れていない本
const SPARE = 'B000000005';
const SHELVES = ['mae', 'fixshelf', 'child', 'mago', 'ato'];
const LIST = { mae: [ADDED], fixshelf: ['B000000001', ASIN, OTHER], child: [OTHER, ASIN, 'B000000001'], mago: [ASIN], ato: [OTHER] };
const meta = (slug, name, parent, more = {}) => ({ internalId: `id-${slug}`, slug, name, iconName: 'library', parent, appliedPlugins: [], ...more });
const FILES = {
    'private/notes.json': { notes: { B000000001: { rating: 5 }, [ASIN]: { memo: '元のひとこと', rating: 5, ratedAt: '2026-05-05T03:00:00.000Z' }, [OTHER]: { rating: 3 } } },
    'private/bookshelves.json': { bookshelves: [
        { internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }, meta('mae', '前の本棚', null),
        meta('fixshelf', 'テスト本棚', null, { iconName: 'star', description: '本棚の説明' }), meta('child', '子の本棚', 'id-fixshelf', { iconName: 'heart' }), meta('mago', '孫の本棚', 'id-child'), meta('ato', '後の本棚', null)] },
    ...Object.fromEntries(SHELVES.map((s) => [`private/bookshelves/${s}.json`, { books: LIST[s] }])),
};
const OPS = shelfOps('fixshelf', ['B000000001', ASIN]);
const saved = (store) => readSaved(store, SHELVES, SPARE);

/** 送る物が無くなり、ファイルが want と同じになるまで待つ。少し待ってもそのまま (後から消えない) */
async function expectSaved(page, store, want) {
    await expect.poll(() => saved(store).catch(() => null), SLOW).toEqual(want);
    await expect.poll(() => pending(page), SLOW).toBe(null);
    await page.waitForTimeout(1500);
    expect(await saved(store)).toEqual(want);
    await expect(page.locator('.conflict-dialog')).toHaveCount(0);
}
/** 操作が保存先に届いた所まで待つ (本棚を消した時は、本棚のファイルも消えた所まで) */
async function landed(page, store, name, before) {
    await expect.poll(async () => JSON.stringify(await saved(store)), SLOW).not.toBe(JSON.stringify(before));
    await expect.poll(() => pending(page), SLOW).toBe(null);
    if (name === '本棚を消す') { const n = await saved(store); expect([n.fixshelf, n.child, n.mago, n.一覧.length]).toEqual([null, null, null, 3]); }
}
const press = (page) => undo(page).click({ timeout: 8_000 });
/** 別の端末の直しを、操作の前の姿に足した形 */
const withElsewhere = (before, now) => ({ ...structuredClone(before), notes: { ...before.notes, [OTHER]: now.notes[OTHER] } });

const WHEN = {
    // まとめ保存が始まる前。保存先は操作の前の姿のまま
    送る前: async ({ page, store, before, run }) => {
        await page.evaluate(() => { window.__slowSave = true; });
        await run(page);
        await press(page);
        expect(await saved(store), '押した時、まだ何も送っていない').toEqual(before);
        return before;
    },
    送り終わった後: async ({ page, name, store, before, run }) => {
        await run(page);
        await landed(page, store, name, before);
        await press(page);
        return before;
    },
    送っている途中: async ({ page, kind, before, run }) => {
        const hold = await holdWrite(page, kind);
        await run(page);
        await expect.poll(() => hold.held(), SLOW).toBe(true);
        await press(page);
        await page.waitForTimeout(1200); // 戻した分の次の保存が、送っている間に予約される所まで
        await hold.end();
        return before;
    },
    つながらない時: async ({ page, kind, before, run }) => {
        const net = await cut(page, kind);
        await run(page);
        await expect.poll(() => net.hits(), SLOW).toBeGreaterThan(0);
        await press(page);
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
        await landed(page, store, name, before);
        await rateElsewhere(page, kind, store, OTHER);
        const now = await saved(store);
        await press(page);
        return withElsewhere(before, now);
    },
    '送っている途中に、別の端末の直しと合わさる時': async ({ page, kind, store, before, run }) => {
        await rateElsewhere(page, kind, store, OTHER);
        const now = await saved(store);
        const hold = await holdWrite(page, kind);
        await run(page);
        await expect.poll(() => hold.held(), SLOW).toBe(true);
        await press(page);
        await page.waitForTimeout(1200);
        await hold.end();
        return withElsewhere(before, now);
    },
    // 消す記録が端末に残ったまま読み直しても、後から消す側だけが送られない
    '送り終わった後に押して、送る前に読み直した時': async ({ page, name, store, before, run }) => {
        await run(page);
        await landed(page, store, name, before);
        await press(page);
        expect(await pending(page)).toBe('1');
        await reopen(page);
        return before;
    },
    '送っている途中に押して読み直し、送っていた分は届かなかった時': async ({ page, kind, before, run }) => {
        const hold = await holdWrite(page, kind);
        await run(page);
        await expect.poll(() => hold.held(), SLOW).toBe(true);
        await press(page);
        expect(await pending(page)).toBe('1');
        await page.goto('about:blank');
        await hold.drop();
        await reopen(page);
        return before;
    },
    // 返事を受け取る前にページが無くなる。開き直した画面は、消した後の姿の保存先を読む
    '送っている途中に押して読み直し、送っていた分は届いていた時': async ({ page, kind, store, before, run }) => {
        const hold = await holdWrite(page, kind);
        await run(page);
        await expect.poll(() => hold.held(), SLOW).toBe(true);
        await press(page);
        await page.goto('about:blank');
        await hold.end();
        if (kind === 'hub') await expect.poll(async () => JSON.stringify(await saved(store)), SLOW).not.toBe(JSON.stringify(before)); // GitHub は何回かに分けて送るので、ここでは1回目だけが届く
        await reopen(page);
        return before;
    },
};
// ふだん流す組
const USUAL = {
    送る前: ['本棚を消す'], 送り終わった後: ['本棚を消す', 'まとめて除外'], 送っている途中: ['本棚を消す'], つながらない時: ['まとめて外す'], 間に別の端末が直した時: ['本棚を消す'],
    '送っている途中に、別の端末の直しと合わさる時': ['まとめて外す'], '送り終わった後に押して、送る前に読み直した時': ['本棚を消す'], '送っている途中に押して読み直し、送っていた分は届かなかった時': ['本棚を消す'], '送っている途中に押して読み直し、送っていた分は届いていた時': ['本棚を消す'],
};

for (const kind of ['hub', 'github', 'local']) {
    test.describe(`［元に戻す］と保存したファイル ${kind}・幅${WIDTH}`, () => {
        test.use({ viewport: { width: WIDTH, height: WIDTH < 800 ? 844 : 900 }, timezoneId: 'Asia/Tokyo' });
        test.skip(({ browserName }) => kind === 'local' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        test.setTimeout(90_000);

        for (const [when, act] of Object.entries(WHEN)) for (const [name, run] of Object.entries(OPS)) {
            if (!process.env.UNDO_ALL && !USUAL[when].includes(name)) continue;
            test(`${when}・${name}`, async ({ page }) => {
                const store = await startStore(page, kind, { files: FILES, spare: SPARE, read: saved });
                const before = await saved(store);
                expect(SHELVES.map((s) => before[s].books)).toEqual(SHELVES.map((s) => LIST[s]));
                expect(before.一覧.map((s) => s.slug)).toEqual(['all', ...SHELVES]);
                const want = await act({ page, kind, name, store, before, run });
                await expectSaved(page, store, want);
            });
        }

        test('本棚の一覧を別の端末も変えていた時は、選ぶ箱が出て、選ぶまで保存先は変わらない', async ({ page }) => {
            const store = await startStore(page, kind, { files: FILES, spare: SPARE, read: saved });
            const before = await saved(store);
            await OPS.本棚を消す(page);
            await landed(page, store, '本棚を消す', before);
            if (kind === 'local') {
                const p = 'private/bookshelves.json'; const s = JSON.parse(await store.text(p));
                s.bookshelves.at(-1).name = '直した名前';
                await touchLocalFileForTest(page, 'write', p, JSON.stringify(s, null, 2), DIR);
            } else {
                const other = await otherDevice(page, store);
                await other.evaluate(() => { const b = window.bookshelf; b.bookshelfManager.update('id-ato', { name: '直した名前' }); return b.saveUserData(); });
                await expect.poll(async () => (await saved(store)).一覧.at(-1).name, SLOW).toBe('直した名前');
                await expect.poll(() => pending(other), SLOW).toBe(null);
                await closeOtherDeviceForTest(other);
            }
            const theirs = await saved(store);
            await press(page);
            await expect(page.locator('#sync-conflict-dialog')).toBeVisible(SLOW);
            await page.waitForTimeout(1500);
            expect(await saved(store)).toEqual(theirs);
            expect(await page.evaluate(() => window.bookshelf.userData.bookshelves.map((s) => s.id))).toEqual(['all', ...SHELVES]);
        });

        // 別の端末が、操作と同じファイルを変えていた時。エラーにも黙った上書きにもならず、選ぶ箱が出る
        const SAME = {
            まとめて外す: { what: '同じ本棚へ別の端末が本を足していた', file: 'private/bookshelves/fixshelf.json', edit: (s) => ({ ...s, books: [...s.books, ADDED] }),
                elsewhere: async (other) => { await openDetail(other, ADDED); await other.locator('#app-detail .edit-mode-btn').click(); await addByDetailPicker(other, 'fixshelf'); },
                seen: (n) => n.fixshelf.books.includes(ADDED) },
            まとめて除外: { what: '除外の一覧を別の端末も変えていた', file: 'private/exclusions.json', edit: (s) => ({ ...s, excludedASINs: [...s.excludedASINs, ADDED] }),
                elsewhere: (other) => shelfOps('mae', [ADDED]).まとめて除外(other), seen: (n) => n.exclusions.includes(ADDED) },
        };
        for (const [name, { what, file, edit, elsewhere, seen }] of Object.entries(SAME)) {
            if (!process.env.UNDO_ALL) continue;
            test(`${what}時は、選ぶ箱が出て、選ぶまで保存先は変わらない・${name}`, async ({ page }) => {
                const store = await startStore(page, kind, { files: FILES, spare: SPARE, read: saved });
                const before = await saved(store);
                await OPS[name](page);
                await landed(page, store, name, before);
                if (kind === 'local') await touchLocalFileForTest(page, 'write', file, JSON.stringify(edit(JSON.parse(await store.text(file))), null, 2), DIR);
                else {
                    const other = await otherDevice(page, store);
                    await elsewhere(other);
                    await expect.poll(async () => seen(await saved(store)), SLOW).toBe(true);
                    await expect.poll(() => pending(other), SLOW).toBe(null);
                    await closeOtherDeviceForTest(other);
                }
                const theirs = await saved(store);
                await press(page);
                await expect(page.locator('#sync-conflict-dialog')).toBeVisible(SLOW);
                await page.waitForTimeout(1500);
                expect(await saved(store)).toEqual(theirs);
            });
        }

        test('触っていない本棚へ別の端末が本を足していた時は、足した本が残る (ハブは黙って両方・ほかは選ぶ箱)', async ({ page }) => {
            const store = await startStore(page, kind, { files: FILES, spare: SPARE, read: saved });
            const before = await saved(store);
            await OPS.本棚を消す(page);
            await landed(page, store, '本棚を消す', before);
            if (kind === 'local') {
                const p = 'private/bookshelves/ato.json'; const s = JSON.parse(await store.text(p));
                await touchLocalFileForTest(page, 'write', p, JSON.stringify({ ...s, books: [...s.books, ADDED] }, null, 2), DIR);
            } else {
                const other = await otherDevice(page, store);
                await openDetail(other, ADDED);
                await other.locator('#app-detail .edit-mode-btn').click();
                await addByDetailPicker(other, 'ato');
                await expect.poll(async () => (await saved(store)).ato.books, SLOW).toContain(ADDED);
                await expect.poll(() => pending(other), SLOW).toBe(null);
                await closeOtherDeviceForTest(other);
            }
            const theirs = await saved(store);
            await press(page);
            if (kind === 'hub') { await expectSaved(page, store, { ...before, ato: theirs.ato }); return; } // ハブは、変わったファイルだけを送る
            await expect(page.locator('#sync-conflict-dialog')).toBeVisible(SLOW);
            await page.waitForTimeout(1500);
            expect(await saved(store)).toEqual(theirs);
        });
    });
}
