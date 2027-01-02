// イシュー#1211: 番号 (ASIN) が同じで題が違う2冊 (上巻・下巻) が、保存と読み直しを繰り返しても2冊のまま残る事。
// 前は、まとめ保存 (js/bookshelf.js syncToObsidianFolder) が library.json を番号ごとに1冊にまとめて書いていたので、保存のたびに
// 保存先から片方が消え、読み直すと1冊になった。保存先はハブ・GitHub・端末のフォルダの3つとも見る (フォルダは Chromium だけ)。
// 並び (all.json) は番号で持つ決まりなので、同じ番号は1つだけ入る。
import { test, expect } from './helpers/test-base.js';
import { PC_USE, LIB, USER, PENDING, openImport, addByHand, reopen } from './helpers/import-select.js';
import { createHubStateForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest, seedGitHubLoginForTest, mockGitHubForTest } from './helpers/gate-github.js';
import { stubFolderPickerForTest, connectLocalFolderForTest, touchLocalFileForTest } from './helpers/gate-local.js';
import { bootAppForTest } from './helpers/gate-setup.js';

test.use(PC_USE);
const DUP = 'B00I8AT186';
const book = (asin, title, t, o = {}) => ({ asin, title, authors: `${title}の著者`, acquiredTime: t, readStatus: 'UNKNOWN', productImage: '', source: 'kindle_import', addedDate: t + 7, ...o });
const PAIR = [
    book(DUP, '上巻', 1700000000000, { originType: 'Ku', statusFromPlatformSearch: 'Active', lendingType: 'KU', lendingStatus: 'OnLoan' }),
    book(DUP, '下巻', 1700000900000, { readStatus: 'READ', originType: 'Purchase', statusFromPlatformSearch: 'Revoked' }),
];
const ONE = book('B0SOLO0001', '単独の本', 1700000500000), TWO = book('B0SOLO0002', '単独の本2', 1700000600000);
const NOTES = { [DUP]: { memo: '上下巻の感想', rating: 4 } };
const metas = [{ internalId: 'dupall1211', slug: 'all', name: 'すべての本', isSpecial: true }, { internalId: 'dupmine1211', slug: 'mine', name: '自分の本棚', parent: 'dupall1211' }];
/** 保存先の中身。「すべての本」の並びには、2冊の番号をわざと入れない (読込と保存が、番号を1つだけ足す所を見る) */
const files = (excluded) => ({
    'private/library.json': { exportDate: '2026-02-01T00:00:00.000Z', books: [ONE, ...PAIR, TWO] },
    'private/exclusions.json': { excludedASINs: excluded },
    'private/notes.json': { notes: NOTES },
    'private/bookshelves.json': { bookshelves: metas },
    'private/bookshelves/all.json': { internalId: 'dupall1211', books: [TWO.asin, ONE.asin] },
    'private/bookshelves/mine.json': { internalId: 'dupmine1211', books: [DUP, ONE.asin] },
});

/** 保存先を用意して開く。返すのは、保存先のファイルを読む関数 (保存先なしは null) */
const STORES = {
    async 'ハブ'(page, seed) {
        const state = createHubStateForTest();
        for (const [p, d] of Object.entries(seed)) { state.seq += 1; state.files.set(p, { content: JSON.stringify(d), etag: `"v${state.seq}"` }); }
        await seedHubLoginForTest(page, state, { method: 'hub', library: false });
        await mockHubForTest(page, state);
        await page.goto('index.html');
        return (p) => JSON.parse(state.files.get(p).content);
    },
    async 'GitHub'(page, seed) {
        const state = createMockGitHubForTest();
        putGitHubFilesForTest(state, Object.fromEntries(Object.entries(seed).map(([p, d]) => [p, JSON.stringify(d, null, 2)])));
        await seedGitHubLoginForTest(page, state);
        await mockGitHubForTest(page, state);
        await page.goto('index.html');
        return (p) => JSON.parse(readGitHubFileForTest(state, p));
    },
    async '端末のフォルダ'(page, seed) {
        await stubFolderPickerForTest(page, 'dup-1211');
        await bootAppForTest(page);
        for (const [p, d] of Object.entries(seed)) await touchLocalFileForTest(page, 'write', p, JSON.stringify(d, null, 2), 'dup-1211');
        await connectLocalFolderForTest(page);
        return async (p) => JSON.parse(await touchLocalFileForTest(page, 'read', p, null, 'dup-1211'));
    },
    async '保存先なし'(page, seed) {
        const excluded = seed['private/exclusions.json'].excludedASINs, all = seed['private/library.json'].books;
        const shown = all.filter((b) => !excluded.includes(b.asin));
        await page.addInitScript(([lib, user, l, u]) => {
            if (localStorage.getItem('dup1211')) return;
            localStorage.setItem('dup1211', '1');
            localStorage.setItem(lib, l); localStorage.setItem(user, u);
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        }, [LIB, USER, JSON.stringify({ books: shown, metadata: { totalBooks: shown.length } }), JSON.stringify({
            bookshelves: [{ id: 'all', internalId: 'dupall1211', name: 'すべての本', isSpecial: true, books: [TWO.asin, ONE.asin] }], notes: NOTES, settings: {}, bookOrder: { all: [TWO.asin, ONE.asin] },
            _storage: { exclusions: excluded, excludedBooks: all.filter((b) => excluded.includes(b.asin)) },
        })]);
        await page.goto('index.html');
        return null;
    },
};
const ofPair = (books) => books.filter((b) => b.asin === DUP);
const times = (list) => list.filter((a) => a === DUP).length;
// 起動の途中 (利用者データがまだ無い間) は空を返す
const inApp = (page) => page.evaluate(() => { const b = window.bookshelf; return b && b.userData ? JSON.parse(JSON.stringify({ books: b.books || [], order: (b.userData.bookOrder || {}).all || [] })) : { books: [], order: [] }; });
/** 送り終わるまで待つ (未反映の印が消える) */
const sent = (page, read) => (read ? expect.poll(() => page.evaluate((k) => localStorage.getItem(k), PENDING), { timeout: 20_000, message: '保存が終わる' }).toBeNull() : page.waitForTimeout(300));
async function addOne(page, read, n) {
    await openImport(page, 'manual');
    await addByHand(page, `B0HAND000${n}`, `手で足した本${n}`);
    if (read) await expect.poll(async () => (await read('private/library.json')).books.map((b) => b.asin), { timeout: 20_000 }).toContain(`B0HAND000${n}`);
    await sent(page, read);
}

for (const where of ['ハブ', 'GitHub', '端末のフォルダ']) {
    test(`保存先＝${where}: 保存と読み直しを4回くり返しても、上巻と下巻は2冊のまま、値も変わらない`, async ({ page, browserName }) => {
        test.skip(where === '端末のフォルダ' && browserName !== 'chromium', '端末のフォルダは Chromium だけ');
        test.slow();
        const read = await STORES[where](page, files([]));
        await expect.poll(async () => (await inApp(page)).books.length, { timeout: 20_000 }).toBe(4);
        await reopen(page, { hub: true });
        for (let n = 1; n <= 4; n++) {
            await addOne(page, read, n);
            const lib = await read('private/library.json');
            expect(ofPair(lib.books), `${n}回目の保存: 保存先の2冊`).toEqual(PAIR);
            expect(lib.books, `${n}回目の保存: 保存先の冊数`).toHaveLength(4 + n);
            expect(times((await read('private/bookshelves/all.json')).books), `${n}回目の保存: 並びの番号は1つ`).toBe(1);
            expect((await read('private/bookshelves/mine.json')).books).toEqual([DUP, ONE.asin]);
            expect((await read('private/notes.json')).notes[DUP]).toMatchObject(NOTES[DUP]);
            await reopen(page, { hub: true });
            const app = await inApp(page);
            expect(ofPair(app.books), `${n}回目の読み直し: 2冊`).toEqual(PAIR);
            expect(app.books).toHaveLength(4 + n);
            expect(times(app.order), `${n}回目の読み直し: 並びの番号は1つ`).toBe(1);
        }
    });
}

for (const where of ['ハブ', 'GitHub', '端末のフォルダ', '保存先なし']) {
    test(`${where}: 除外した上巻と下巻は、保存と読み直しの後も2冊とも残り、戻すと2冊とも戻る。もう一度除外しても同じ`, async ({ page, browserName }) => {
        test.skip(where === '端末のフォルダ' && browserName !== 'chromium', '端末のフォルダは Chromium だけ');
        test.slow();
        const read = await STORES[where](page, files([DUP]));
        const again = () => reopen(page, { hub: !!read });
        const shown = async () => ofPair((await inApp(page)).books);
        await expect.poll(async () => (await inApp(page)).books.length, { timeout: 20_000 }).toBe(2);
        await again();
        await addOne(page, read, 1);
        if (read) expect(ofPair((await read('private/library.json')).books), '除外したまま保存').toEqual(PAIR);
        for (let n = 1; n <= 2; n++) {
            await again();
            expect(await shown()).toEqual([]);
            await page.evaluate(() => window.bookshelf.showExclusionsModal());
            await page.locator(`.unexclude-btn[data-asin="${DUP}"]`).click();
            await expect.poll(shown, { message: `${n}回目に戻した直後` }).toEqual(PAIR);
            await sent(page, read);
            if (read) expect(ofPair((await read('private/library.json')).books), '戻して保存').toEqual(PAIR);
            await again();
            expect(await shown(), '戻して読み直した後').toEqual(PAIR);
            expect(times((await inApp(page)).order)).toBe(1);
            const done = page.evaluate((a) => window.bookshelf.excludeBook(a), DUP);
            await page.locator('.cfm-overlay .cfm-ok').click();
            await done;
            expect(await shown()).toEqual([]);
            await sent(page, read);
            if (read) expect(ofPair((await read('private/library.json')).books), '除外し直して保存').toEqual(PAIR);
        }
    });
}
