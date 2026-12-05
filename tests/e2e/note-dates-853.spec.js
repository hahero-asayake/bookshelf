// イシュー#853: ★を付けた時刻 (ratedAt)・短文メモを書いた時刻 (memoAt) と「読了」の決まり (getReadState) を、
// 利用者と同じ画面の口 (一覧のカードの★・本の詳細の★・短文メモの欄・長文メモの完了) から通して、保存先3種
// (ハブの模擬・GitHub の模擬・この端末のフォルダ) で保存→再読み込みの後も残る事を確かめる。
// 見本の notes.json は今の形 (日付の欄が無い)＝1冊だけ変えて保存しても、他の本に日付が入らない (勝手に今日の日付を入れない)。
// プラグインの口は、保存先の plugins/ に置いた試験のプラグインが受け取った api で読む。
// 判定の中身 (付け直し・合わせ・境目) は tests/unit/note-dates-853.test.js。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { stubFolderPickerForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './helpers/gate-local.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { waitForBookMemoEditor, setBookMemoValue } from './helpers/book-memo.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const PROBE = {
    'manifest.json': JSON.stringify({ id: 'probe853', name: 'probe853', version: '0.1.0', files: ['index.js'], dependencies: [] }),
    'index.js': 'export function activate(api) { window.__rs853 = api; }\n'
};
// 今の形の notes.json (日付の欄が無い・既にある★とメモ)
const seedNotes = (asins) => ({ notes: { [asins[0]]: { rating: 5, memo: '前からの★' }, [asins[1]]: { memo: '前からのメモ' } } });

const parse = (t) => { try { return JSON.parse(t); } catch (_) { return null; } };

/** 保存先ごとの起動・読み・再読み込み。返り値 { asins, notes: async () => {asin: note}, file: async (path) => text|null, reload } */
const BACKENDS = {
    async hub(page) {
        const books = (await import('./helpers/plugin-store.js')).PLUGIN_STORE_BOOKS;
        const asins = books.map((b) => b.asin);
        const mock = await bootWithPluginStore(page, { books, plugins: { probe853: PROBE }, files: { 'private/notes.json': JSON.stringify(seedNotes(asins)) } });
        return {
            asins,
            notes: async () => (parse(mock.store.get('private/notes.json')) || {}).notes || {},
            files: async (prefix) => [...mock.store.keys()].filter((k) => k.startsWith(prefix)).map((k) => mock.store.get(k)),
        };
    },
    async github(page) {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh, { exportDate: '2026-11-01T00:00:00.000Z' });
        const asins = JSON.parse(readGitHubFileForTest(gh, 'private/library.json')).books.map((b) => b.asin);
        putGitHubFilesForTest(gh, {
            'private/notes.json': JSON.stringify(seedNotes(asins), null, 2),
            'plugins/probe853/manifest.json': PROBE['manifest.json'],
            'plugins/probe853/index.js': PROBE['index.js'],
        });
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        await bootAppForTest(page);
        return {
            asins,
            notes: async () => (parse(readGitHubFileForTest(gh, 'private/notes.json')) || {}).notes || {},
            files: async (prefix) => {
                // main の tree の中から prefix の下を読む (模擬の中身: commit → tree → blob)
                const tree = gh.trees.get(gh.commits.get(gh.head).tree);
                return [...tree.keys()].filter((p) => p.startsWith(prefix)).map((p) => readGitHubFileForTest(gh, p));
            },
        };
    },
    async local(page, testInfo) {
        const dirName = `n853-${testInfo.workerIndex}-${Date.now()}`;
        await stubFolderPickerForTest(page, dirName);
        await bootAppForTest(page);
        await seedLocalFolderForTest(page, dirName);
        const readJSON = (path) => page.evaluate(async ([name, p]) => {
            try {
                let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
                const parts = p.split('/');
                for (const q of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(q);
                return await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).text();
            } catch (_) { return null; }
        }, [dirName, path]);
        const asins = JSON.parse(await readJSON('private/library.json')).books.map((b) => b.asin);
        await page.evaluate(async ([name, entries]) => {
            const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
            for (const [p, text] of entries) {
                const parts = p.split('/');
                let dir = root;
                for (const q of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(q, { create: true });
                const w = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
                await w.write(text); await w.close();
            }
        }, [dirName, [['private/notes.json', JSON.stringify(seedNotes(asins), null, 2)], ['plugins/probe853/manifest.json', PROBE['manifest.json']], ['plugins/probe853/index.js', PROBE['index.js']]]]);
        await connectLocalFolderForTest(page);
        // フォルダの plugins/ は起動の後半で読む＝つないだ後に1回開き直して、フォルダから起動した状態にする
        await expect.poll(() => page.evaluate(() => (window.bookshelf.books || []).length), { timeout: 30000 }).toBe(asins.length);
        await page.reload();
        return {
            asins,
            notes: async () => (parse(await readJSON('private/notes.json')) || {}).notes || {},
            files: async (prefix) => page.evaluate(async ([name, pre]) => {
                const parts = pre.split('/').filter(Boolean);
                try {
                    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
                    for (const q of parts) dir = await dir.getDirectoryHandle(q);
                    const out = [];
                    for await (const [, h] of dir.entries()) if (h.kind === 'file') out.push(await (await h.getFile()).text());
                    return out;
                } catch (_) { return []; }
            }, [dirName, prefix]),
        };
    },
};

const waitBooted = async (page, n) => {
    await expect.poll(() => page.evaluate(() => (window.bookshelf && window.bookshelf.books || []).length), { timeout: 30000 }).toBe(n);
    await expect.poll(() => page.evaluate(() => !!window.__rs853), { timeout: 30000 }).toBe(true);
};
const readState = (page, asin) => page.evaluate((a) => window.__rs853.getReadState(a), asin);

for (const kind of Object.keys(BACKENDS)) {
    test(`${kind}: 画面の口で付けた★・短文メモの時刻が保存→再読み込みで残り、他の本に日付は入らず、プラグインから読了と日付が読める`, async ({ page }, testInfo) => {
        test.setTimeout(180000);
        const be = await BACKENDS[kind](page, testInfo);
        const [A0, A1, A2, A3, A4] = be.asins;
        await waitBooted(page, be.asins.length);
        const stored = async (a) => (await be.notes())[a] || {};
        const noDates = (n) => ({ ratedAt: n.ratedAt, memoAt: n.memoAt });
        const readStatusOf = (a) => page.evaluate((x) => (window.bookshelf.books.find((b) => b.asin === x) || {}).readStatus, a);

        // 一覧のカードの★
        await page.evaluate(() => window.__rs853.openBookshelf('all'));
        const cardStar = page.locator(`.star-rating[data-asin="${A2}"] .star[data-rating="4"]`).first();
        await expect(cardStar).toBeVisible({ timeout: 15000 });
        await cardStar.click();
        await expect.poll(async () => (await stored(A2)).ratedAt || '', { timeout: 20000 }).toMatch(ISO);
        const t2 = (await stored(A2)).ratedAt;
        expect(await readState(page, A2)).toEqual({ read: true, readAt: t2, source: 'ratedAt' });

        // 1冊だけ変えて保存しても、日付の無い見本の本に日付は入らない
        expect(noDates(await stored(A0))).toEqual({ ratedAt: undefined, memoAt: undefined });
        expect(noDates(await stored(A1))).toEqual({ ratedAt: undefined, memoAt: undefined });
        expect((await stored(A0)).rating).toBe(5);
        expect(await readState(page, A0)).toEqual({ read: true, readAt: null, source: null }); // 前からの★＝読了・日付不明

        // ★を外すと日付も消えて読了でなくなり、同じ起動の間に付け直すと元の時刻に戻る
        await cardStar.click();
        await expect.poll(async () => JSON.stringify(noDates(await stored(A2))), { timeout: 20000 }).toBe('{}');
        if ((await readStatusOf(A2)) !== 'READ') expect((await readState(page, A2)).read).toBe(false);
        await cardStar.click();
        await expect.poll(async () => (await stored(A2)).ratedAt || '', { timeout: 20000 }).toBe(t2);

        // 本の詳細の★と短文メモ
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, A3);
        const dStar = page.locator('#book-detail-pane .star-rating .star[data-rating="3"]').first();
        await expect(dStar).toBeVisible({ timeout: 15000 });
        await dStar.click();
        await expect.poll(async () => (await stored(A3)).ratedAt || '', { timeout: 20000 }).toMatch(ISO);
        const memoBox = page.locator('#book-detail-pane .note-textarea').first();
        await memoBox.fill('読み終えた感想');
        await expect.poll(async () => (await stored(A3)).memoAt || '', { timeout: 20000 }).toMatch(ISO);
        const s3 = await stored(A3);
        expect(s3.memo).toBe('読み終えた感想');

        // 長文メモ: 日付の写しは notes に持たない (本文の frontmatter が持つ)。保存しても他の本・この本の notes に日付は入らない
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, A4);
        await page.locator('#book-detail-pane .memo-file-btn').click();
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await waitForBookMemoEditor(page);
        await setBookMemoValue(page, '## 感想\n\n長文の感想\n');
        await page.locator('#book-memo-fs-done').click();
        await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
        await expect.poll(async () => !!(await stored(A4)).hasDetailMemo, { timeout: 20000 }).toBe(true);
        expect(noDates(await stored(A4))).toEqual({ ratedAt: undefined, memoAt: undefined });
        await expect.poll(async () => (await be.files('private/books/')).some((t) => t && t.includes('長文の感想') && /\nupdated:/.test(t)), { timeout: 20000 }).toBe(true);
        expect(noDates(await stored(A0))).toEqual({ ratedAt: undefined, memoAt: undefined });

        // 再読み込みの後も残る (メモリ・プラグインの口の両方)
        await page.reload();
        await waitBooted(page, be.asins.length);
        const mem = await page.evaluate((as) => as.map((a) => window.bookshelf.userData.notes[a] || null), [A0, A2, A3]);
        expect(noDates(mem[0])).toEqual({ ratedAt: undefined, memoAt: undefined });
        expect(mem[1].ratedAt).toBe(t2);
        expect({ ratedAt: mem[2].ratedAt, memoAt: mem[2].memoAt }).toEqual({ ratedAt: s3.ratedAt, memoAt: s3.memoAt });
        expect(await readState(page, A2)).toEqual({ read: true, readAt: t2, source: 'ratedAt' });
        expect(await readState(page, A3)).toEqual({ read: true, readAt: s3.ratedAt, source: 'ratedAt' });
        expect(await readState(page, A0)).toEqual({ read: true, readAt: null, source: null });
        // A1 は★が無い＝Kindle で読み終えた本 (READ) だけが読了・日付不明 (手に入れた日は使わない)
        const r1 = await readState(page, A1);
        expect(r1).toEqual((await readStatusOf(A1)) === 'READ' ? { read: true, readAt: null, source: null } : { read: false, readAt: null, source: null });
        expect(await page.evaluate(() => window.__rs853.getReadState('NO_SUCH_ASIN'))).toBe(null);
    });
}
