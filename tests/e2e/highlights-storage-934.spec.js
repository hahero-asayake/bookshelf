// イシュー#934: ハイライト (private/highlights.json・約3MB・1万件) を GitHub の保存先の模擬へ書いて読み直す。
// 模擬は本物の GitHub と同じく 1MB を超える物を encoding 'none' で返す (git/blobs/{sha} で取り直す道を通す)。
// 端末の控え (VersionCache・localStorage) に大きな本文が入らないことも見る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';

test('GitHub の保存先: 約3MB のハイライトを書き、控えを捨てて読み直すと 1MB 超の道 (git/blobs) で同じ物が読める (#934)', async ({ page }) => {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    // 保存先がつながるまでは読みが例外 (未接続) になる＝null が返れば読める状態
    await expect.poll(() => page.evaluate(() => window.bookshelf.highlights.info().then((v) => v === null, () => false)), { timeout: 30_000 }).toBe(true);
    const r = await page.evaluate(async () => {
        const t = 'あ漢字カナabc、。'.repeat(10);
        const books = {};
        for (let b = 0; b < 300; b++) {
            books['B0X' + String(b).padStart(7, '0')] = { title: '本の題', author: '著者', items: Array.from({ length: 34 }, (_, i) => ({ text: t, location: String(i) })) };
        }
        return window.bookshelf.highlights.replaceAll({ books });
    });
    expect(r.stats.items).toBe(300 * 34);
    const saved = readGitHubFileForTest(gh, 'private/highlights.json');
    expect(Buffer.byteLength(saved, 'utf8')).toBeGreaterThan(3_000_000);
    const before = gh.largeReads || 0;
    await page.evaluate(() => window.bookshelf.highlights.invalidate());
    const info = await page.evaluate(async () => (await window.bookshelf.highlights.info()).stats);
    expect(info).toEqual({ books: 300, items: 300 * 34, limitedBooks: 0 });
    expect(gh.largeReads || 0).toBeGreaterThan(before);
    // 端末の控えに3MB が入っていない (localStorage の合計が 1MB 未満)
    const lsChars = await page.evaluate(() => Object.keys(localStorage).reduce((a, k) => a + (localStorage.getItem(k) || '').length, 0));
    expect(lsChars).toBeLessThan(1_000_000);
});
