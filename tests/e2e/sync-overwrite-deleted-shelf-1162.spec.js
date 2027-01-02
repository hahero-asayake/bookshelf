// イシュー#1162: 保存先が GitHub で、別の端末が本棚を消した後に、この端末がその本棚を変えた時。
// 食い違いの箱で「この端末の内容で保存先を上書き」を選ぶと、本棚のファイルを作り直して送れ、箱は出直さない。
// 前は、消えたファイルの sha の控えが残って、選んでも選んでも同じ箱が出続けた。選ばずに閉じた時は、もう一度変えても送らない (#1157)。
// 相手の削除は、模擬のリポジトリの中身を直に書き換えて作る。食い違いは GitHub の模擬のまとめ保存の照合で起きる
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import {
    createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest,
    putGitHubFilesForTest, readGitHubFileForTest, removeGitHubPathsForTest
} from './helpers/gate-github.js';

const META = 'private/bookshelves.json';
const SHELF = 'private/bookshelves/manga.json';
const OTHER_SHELF = 'private/bookshelves/novel.json';
const OVERWRITE = 'この端末の内容で保存先を上書き';
const [B1, B2, B3] = ['B000000001', 'B000000002', 'B000000003'];
const ALL = { internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true };
const MANGA = { internalId: 'shelfmanga', slug: 'manga', name: '漫画', isSpecial: false };
const NOVEL = { internalId: 'shelfnovel', slug: 'novel', name: '小説', isSpecial: false };
const str = (o) => JSON.stringify(o, null, 2);

const syncBox = (page) => page.locator('#sync-conflict-dialog');
const loadBox = (page) => page.locator('#load-conflict-dialog');
const shelfBooks = (gh, path = SHELF) => { const t = readGitHubFileForTest(gh, path); return t === null ? null : JSON.parse(t).books; };
const shelfSlugs = (gh) => JSON.parse(readGitHubFileForTest(gh, META)).bookshelves.map((b) => b.slug);
// 保存先の private/ の下の全部 (起動の後半が書く plugins/ は見ない)
const privateFiles = (gh) => [...gh.trees.get(gh.commits.get(gh.head).tree)].filter(([p]) => p.startsWith('private/')).sort();
const pending = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'));

async function prepare(page) {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh, { exportDate: '2026-12-01T00:00:00.000Z' });
    putGitHubFilesForTest(gh, { [META]: str({ bookshelves: [ALL, MANGA, NOVEL] }), [SHELF]: str({ books: [B1, B2, B3] }), [OTHER_SHELF]: str({ books: [B3] }) });
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    return gh;
}

/** 別の端末が本棚「漫画」を消して保存した形 (本棚の一覧から外し、ファイルを消し、蔵書の版の日付を進める) */
function theyDeleteShelf(gh) {
    const lib = JSON.parse(readGitHubFileForTest(gh, 'private/library.json'));
    putGitHubFilesForTest(gh, { [META]: str({ bookshelves: [ALL, NOVEL] }), 'private/library.json': str({ ...lib, exportDate: '2026-12-02T00:00:00.000Z' }) });
    expect(removeGitHubPathsForTest(gh, SHELF)).toBe(1);
}

/** 本の詳細の編集で、本棚「漫画」からその本を外す */
async function takeOut(page, n) {
    await page.getByRole('button', { name: `フィクスチャの本 ${n}`, exact: true }).first().click();
    const row = page.locator('.bd-tree-row').filter({ hasText: MANGA.name, visible: true });
    await expect(row).toBeVisible();
    if (!(await row.locator('.remove-from-bookshelf').count())) await page.locator('.edit-mode-btn').filter({ visible: true }).first().click();
    await row.locator('.remove-from-bookshelf').click();
    await page.locator('.cfm-overlay .cfm-ok').click();
    await expect(row).toHaveCount(0);
}

test('相手が消した本棚をこの端末が変えた時、「上書き」を選ぶと箱が出直さず、保存先に本棚が作り直される。続けて変えても届く (#1162)', async ({ page }) => {
    const gh = await prepare(page);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    theyDeleteShelf(gh);

    await takeOut(page, 1);
    await expect(syncBox(page)).toBeVisible({ timeout: 20000 });
    expect(shelfBooks(gh)).toBeNull(); // まだ送っていない

    await syncBox(page).getByRole('button', { name: OVERWRITE }).click();
    await expect.poll(() => shelfBooks(gh), { timeout: 20000 }).toEqual([B2, B3]);
    expect(shelfSlugs(gh)).toContain('manga');
    await expect.poll(() => pending(page)).toBeNull();
    await expect(syncBox(page)).toHaveCount(0);

    await takeOut(page, 2);
    await expect.poll(() => shelfBooks(gh), { timeout: 20000 }).toEqual([B3]);
    await expect(syncBox(page)).toHaveCount(0);
});

test('選ばずに閉じた時は、もう一度変えても送らない (#1157 の止めを保つ)', async ({ page }) => {
    const gh = await prepare(page);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    theyDeleteShelf(gh);
    const before = privateFiles(gh);

    await takeOut(page, 1);
    await expect(syncBox(page)).toBeVisible({ timeout: 20000 });
    await page.keyboard.press('Escape');
    await expect(syncBox(page)).toHaveCount(0);

    await takeOut(page, 2);
    await page.waitForTimeout(3000); // 保存の予約 (800ms) を過ぎても送らない事を見る
    expect(privateFiles(gh)).toEqual(before);
    expect(shelfBooks(gh)).toBeNull();
    expect(await pending(page)).toBe('1');
});

// 読み込みの時の箱 (#load-conflict-dialog)。起動の読み込みが途中で落ちると、先に読めた本棚の控えだけが残る。
// その間に相手がその本棚を消し、読み込み直しで「両方が変わった」になって「上書き」を選んだ時
test('起動の読み込みが途中で落ちた後に相手が本棚を消していても、読み込みの箱で「上書き」を選べば、それ以上は箱が出ずに届く (#1162)', async ({ page }) => {
    const gh = await prepare(page);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);

    // 本棚「漫画」を変えたが、電波が無くて届いていない
    const cut = { all: true, novel: false };
    await page.context().route('https://api.github.com/**', (route) => (
        cut.all || (cut.novel && route.request().url().includes('/bookshelves/novel.json')) ? route.abort('internetdisconnected') : route.fallback()));
    await takeOut(page, 1);
    await expect.poll(() => pending(page)).toBe('1');

    // 開き直すと、「漫画」は読めて「小説」で落ちる (相手が「小説」を変えているので、端末の写しは使われず読みに行く)
    putGitHubFilesForTest(gh, { [SHELF]: str({ books: [B1, B2] }), [OTHER_SHELF]: str({ books: [B3, B2] }) });
    cut.all = false; cut.novel = true;
    await page.reload();
    const retry = page.locator('[data-status-action="retry-load"]').filter({ visible: true }).first();
    await expect(retry).toBeVisible({ timeout: 20000 });
    expect(await page.evaluate((p) => window.bookshelf.storage.adapter.getCachedSha(p), SHELF)).not.toBeNull(); // 「漫画」の控えは残っている

    theyDeleteShelf(gh);
    cut.novel = false;
    await retry.click();
    await expect(loadBox(page)).toBeVisible({ timeout: 20000 });
    // 電波が無くて確かめられない時は、何も書かずに知らせ、選び直せる
    cut.all = true;
    await loadBox(page).getByRole('button', { name: OVERWRITE }).click();
    await expect(page.getByText('保存先を読み込めず、上書きを止めました。')).toBeVisible({ timeout: 15000 });
    await expect(loadBox(page)).toBeVisible();
    expect(shelfBooks(gh)).toBeNull();
    cut.all = false;
    await loadBox(page).getByRole('button', { name: OVERWRITE }).click();
    await expect.poll(async () => shelfBooks(gh) || ((await syncBox(page).count()) ? '食い違いの箱が出た' : null), { timeout: 20000 }).toEqual([B2, B3]);
    await expect(syncBox(page)).toHaveCount(0);
});
