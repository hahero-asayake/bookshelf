// イシュー#853: notes の欄 (知らない欄・hideMemo・hideDetailMemo・★の日付) が保存→再読み込みで落ちない事を、
// GitHub の保存先の模擬を通して確かめる (直す前は memo・rating・hasDetailMemo の3つ以外が全冊分消えていた)。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './helpers/gate-github.js';

const seedNote = { memo: 'm1', rating: 5, hasDetailMemo: true, ratedAt: '2026-01-02T03:04:05.000Z', memoAt: '2026-02-03T04:05:06.000Z', hideMemo: true, hideDetailMemo: true, zzFuture: 1 };

test('notes の欄は保存→再読み込みで落ちず、★を付けた本には時刻が入り、「公開しない」の短文メモは公開に出ない', async ({ page }) => {
    test.setTimeout(120000);
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh, { exportDate: '2026-11-01T00:00:00.000Z' });
    const lib = JSON.parse(readGitHubFileForTest(gh, 'private/library.json'));
    const a1 = lib.books[0].asin;
    const a2 = lib.books[1].asin;
    putGitHubFilesForTest(gh, { 'private/notes.json': JSON.stringify({ notes: { [a1]: seedNote } }, null, 2) });
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await expect.poll(() => page.evaluate(() => (window.bookshelf.books || []).length), { timeout: 30000 }).toBe(lib.books.length);
    await expect.poll(() => page.evaluate((a) => window.bookshelf.userData.notes[a], a1)).toEqual(seedNote);

    // 別の本に★を付け、「公開しない」の印を付ける (notes.json を丸ごと書き直す口)
    await page.evaluate(async (a) => {
        const b = window.bookshelf;
        await b.saveRating(a, 4);
        await b.saveNote(a, '公開しないメモ');
        await b._toggleAllNoteFlag(a, 'hideMemo', true);
        if (b.flushSync) await b.flushSync();
    }, a2);
    const storedA2 = () => { try { return JSON.parse(readGitHubFileForTest(gh, 'private/notes.json')).notes[a2] || null; } catch (_) { return null; } };
    await expect.poll(() => storedA2() && storedA2().hideMemo, { timeout: 20000 }).toBe(true);
    const stored = JSON.parse(readGitHubFileForTest(gh, 'private/notes.json')).notes;
    expect(stored[a1]).toEqual(seedNote);
    expect(stored[a2].rating).toBe(4);
    expect(stored[a2].ratedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    await page.reload();
    await expect.poll(() => page.evaluate(() => window.bookshelf && (window.bookshelf.books || []).length), { timeout: 30000 }).toBe(lib.books.length);
    await expect.poll(() => page.evaluate((a) => window.bookshelf.userData.notes[a], a1)).toEqual(seedNote);
    const n2 = await page.evaluate((a) => window.bookshelf.userData.notes[a], a2);
    expect(n2.hideMemo).toBe(true);
    expect(n2.ratedAt).toBe(stored[a2].ratedAt);

    // 公開の記事は保存先 (loadAll) の notes から本の短文メモを解く＝「公開しない」の印が保存先に在るのでメモは出ない
    const pub = await page.evaluate(async (a) => {
        const b = window.bookshelf;
        const raw = await b.storage.loadAll();
        const state = { library: raw.library, exclusions: raw.exclusions || { excludedASINs: [] }, notes: raw.notes || {} };
        const d = b.publishArticleGenerator._resolveBookData(a, PublishArticleGenerator.publishableLibMap(state), state, {});
        return { shortMemo: d.shortMemo, hideMemo: (raw.notes[a] || {}).hideMemo };
    }, a2);
    expect(pub).toEqual({ shortMemo: '', hideMemo: true });
});
