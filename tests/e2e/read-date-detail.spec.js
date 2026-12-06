// 本の詳細の読了日の行 (題の下の1行): 見る・直す・消す。書くのは saveReadDate の1か所 (イシュー#866)。
// 保存先はハブの模擬。日付は端末の暦 (timezoneId を固定)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';

test.use({ timezoneId: 'Asia/Tokyo' });

const READ_NO_STAR = 'B0PS000002'; // Kindle の READ・★なし＝読了だが日付不明 (型C)
const UNREAD = 'B0PS000003';       // 読了でない本
const notesOf = (store) => JSON.parse(store.get('private/notes.json') || '{"notes":{}}').notes;
const row = (page) => page.locator('#book-detail-pane .bd-readdate');

async function boot(page) {
    const mock = await bootWithPluginStore(page, { books: PLUGIN_STORE_BOOKS });
    await page.waitForFunction(() => window.bookshelf && (window.bookshelf.books || []).length === 5);
    return mock;
}
async function openDetail(page, asin) {
    await page.evaluate((a) => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === a)); }, asin);
    await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
}
const today = (page) => page.evaluate(() => window.NoteFields.today());
const label = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return `${y}年${m}月${d}日`; };
const readYear = (page, asin) => page.evaluate((a) => {
    const r = window.bookshelfAPI.forPlugin('readdate-e2e').getReadState(a);
    return r.readAt ? new Date(r.readAt).getFullYear() : null;
}, asin);

test('日付不明の読了に日付を入れる → 保存先に入る → 読み込み直しても残る → 消すと不明へ戻る', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, READ_NO_STAR);
    await expect(row(page)).toBeVisible();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('不明');
    await row(page).getByRole('button', { name: '日付を入れる' }).click();
    const input = row(page).locator('input[type="date"]');
    await expect(input).toBeFocused();
    await input.fill('2025-06-15');
    await row(page).getByRole('button', { name: '決定' }).click();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('2025年6月15日');
    await expect(row(page).locator('.bd-readdate-src')).toHaveText('（手で入れた日）');
    await expect.poll(() => (notesOf(mock.store)[READ_NO_STAR] || {}).readDate, { timeout: 15000 }).toBe('2025-06-15');

    await page.reload();
    await page.waitForFunction(() => window.bookshelf && (window.bookshelf.books || []).length === 5);
    await openDetail(page, READ_NO_STAR);
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('2025年6月15日');
    expect(await readYear(page, READ_NO_STAR)).toBe(2025);

    // 消す → ★を付けた日が無いので不明へ戻る
    await row(page).getByRole('button', { name: '直す' }).click();
    await row(page).getByRole('button', { name: '消す' }).click();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('不明');
    await expect.poll(() => (notesOf(mock.store)[READ_NO_STAR] || {}).readDate ?? '(なし)', { timeout: 15000 }).toBe('(なし)');
});

test('読了でない本は行を出さない → ★を付けると★を付けた日が出る → 去年へ直すと今年に数えない → 消すと★を付けた日へ戻る', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, UNREAD);
    await expect(row(page)).toBeHidden();

    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    const t = await today(page);
    await expect(row(page)).toBeVisible();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(label(t));
    await expect(row(page).locator('.bd-readdate-src')).toHaveText('（★を付けた日）');
    const thisYear = Number(t.slice(0, 4));
    expect(await readYear(page, UNREAD)).toBe(thisYear);

    // キーボードだけで直す (Enter で決定)
    await row(page).getByRole('button', { name: '直す' }).click();
    const input = row(page).locator('input[type="date"]');
    await input.fill(`${thisYear - 1}-12-31`);
    await input.press('Enter');
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(`${thisYear - 1}年12月31日`);
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readDate, { timeout: 15000 }).toBe(`${thisYear - 1}-12-31`);
    expect(await readYear(page, UNREAD)).toBe(thisYear - 1);
    // 年間読書目標と同じ読み方 (readAt の年) で今年の数が1減る
    const countThisYear = () => page.evaluate((y) => window.bookshelf.books.filter((b) => {
        const r = window.bookshelfAPI.forPlugin('readdate-e2e').getReadState(b.asin);
        return r.readAt && new Date(r.readAt).getFullYear() === y;
    }).length, thisYear);
    expect(await countThisYear()).toBe(0);

    // 消す → ★を付けた日へ戻る (今年に数える)
    await row(page).getByRole('button', { name: '直す' }).click();
    await row(page).getByRole('button', { name: '消す' }).click();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(label(t));
    await expect(row(page).locator('.bd-readdate-src')).toHaveText('（★を付けた日）');
    expect(await countThisYear()).toBe(1);

    // ★を外すと読了でなくなり、行が消える
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    await expect(row(page)).toBeHidden();
});

test('Esc は直すのだけをやめて本の詳細は閉じない・今日より後の日は書かずに知らせる', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, READ_NO_STAR);
    await row(page).getByRole('button', { name: '日付を入れる' }).click();
    const input = row(page).locator('input[type="date"]');
    await input.fill('2999-01-01');
    await input.press('Enter');
    await expect(row(page).getByRole('alert')).toHaveText('1900年1月1日から今日までの日付を入れてください。');
    expect((notesOf(mock.store)[READ_NO_STAR] || {}).readDate).toBeUndefined();
    await expect(input).toBeFocused();
    await input.press('Escape');
    await expect(row(page).getByRole('button', { name: '日付を入れる' })).toBeFocused();
    await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
});
