// 本の詳細の読了日の行 (題の下の1行): 見る・直す・消す。書くのは saveReadDate の1か所 (イシュー#866)。
// ★の無い本にも出し、読了日を入れたら読了に数える (イシュー#899)。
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
const radio = (page, name) => row(page).getByRole('radio', { name: new RegExp(`^${name}`) });
const src = (page) => row(page).locator('.bd-readdate-src');
const val = (page) => row(page).locator('.bd-readdate-v');
const reloadApp = async (page) => {
    await page.reload();
    await page.waitForFunction(() => window.bookshelf && (window.bookshelf.books || []).length === 5);
};
/** 年間読書目標・まだ読んでいない本と同じ読み方 (getReadState の1か所) */
const counts = (page, y) => page.evaluate((yy) => {
    const api = window.bookshelfAPI.forPlugin('readdate-e2e');
    let year = 0, unread = 0;
    for (const b of window.bookshelf.books) {
        const r = api.getReadState(b.asin);
        if (!r.read) unread++;
        else if (r.readAt && new Date(r.readAt).getFullYear() === yy) year++;
    }
    return { year, unread };
}, y);
/** 直す → 3択の1つを選ぶ (日付は欄に打つ) → 決定 */
async function choose(page, name, ymd) {
    await row(page).getByRole('button', { name: '直す' }).click();
    if (ymd !== undefined) await row(page).locator('input[type="date"]').fill(ymd);
    else await radio(page, name).check();
    await row(page).getByRole('button', { name: '決定' }).click();
}
const readYear = (page, asin) => page.evaluate((a) => {
    const r = window.bookshelfAPI.forPlugin('readdate-e2e').getReadState(a);
    return r.readAt ? new Date(r.readAt).getFullYear() : null;
}, asin);

test('日付不明の読了に日付を入れる → 保存先に入る → 読み込み直しても残る → 消すと不明へ戻る', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, READ_NO_STAR);
    await expect(row(page)).toBeVisible();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('不明');
    await row(page).getByRole('button', { name: '直す' }).click();
    const input = row(page).locator('input[type="date"]');
    // 読了で日付が無い本は「不明」を選んで開く (focus もそこ)。日付の欄に打てば「日付」を選んだ状態になる
    await expect(radio(page, '不明')).toBeFocused();
    await expect(radio(page, '不明')).toBeChecked();
    await input.fill('2025-06-15');
    await expect(radio(page, '日付')).toBeChecked();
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

test('★無し・READ でない本に「なし」の行 → 日付を入れると読了に数える → 読み込み直しても残る → ★を付けて外しても残る → 消すと読了でない (イシュー#899)', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, UNREAD);
    await expect(row(page)).toBeVisible();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('なし');
    await expect(row(page).locator('.bd-readdate-src')).toHaveCount(0);
    const thisYear = Number((await today(page)).slice(0, 4));
    // 年間読書目標・まだ読んでいない本と同じ読み方 (getReadState の1か所・上の counts と同じ)
    const counts = () => page.evaluate((y) => {
        const api = window.bookshelfAPI.forPlugin('readdate-e2e');
        let year = 0, unread = 0;
        for (const b of window.bookshelf.books) {
            const r = api.getReadState(b.asin);
            if (!r.read) unread++;
            else if (r.readAt && new Date(r.readAt).getFullYear() === y) year++;
        }
        return { year, unread };
    }, thisYear);
    const before = await counts();

    // 日付を入れる (読了でない本の編集には「消す」を出さない)
    await row(page).getByRole('button', { name: '直す' }).click();
    const input = row(page).locator('input[type="date"]');
    await expect(radio(page, 'なし')).toBeFocused();
    await expect(row(page).getByRole('button', { name: '消す' })).toHaveCount(0);
    const day = `${thisYear}-01-02`;
    await input.fill(day);
    await row(page).getByRole('button', { name: '決定' }).click();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(label(day));
    await expect(row(page).locator('.bd-readdate-src')).toHaveText('（手で入れた日）');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readDate, { timeout: 15000 }).toBe(day);
    expect(await counts()).toEqual({ year: before.year + 1, unread: before.unread - 1 });

    await page.reload();
    await page.waitForFunction(() => window.bookshelf && (window.bookshelf.books || []).length === 5);
    await openDetail(page, UNREAD);
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(label(day));
    expect(await readYear(page, UNREAD)).toBe(thisYear);

    // ★を付けて外しても、手で入れた日は残る
    const star = page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first();
    await star.click();
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).rating || 0, { timeout: 15000 }).toBe(4);
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(label(day));
    await star.click();
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).rating || 0, { timeout: 15000 }).toBe(0);
    await expect(row(page).locator('.bd-readdate-v')).toHaveText(label(day));
    await expect(row(page).locator('.bd-readdate-src')).toHaveText('（手で入れた日）');
    expect((notesOf(mock.store)[UNREAD] || {}).readDate).toBe(day);

    // 消す → 読了でない (行は「なし」のまま出る)
    await row(page).getByRole('button', { name: '直す' }).click();
    await row(page).getByRole('button', { name: '消す' }).click();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('なし');
    await expect(row(page).getByRole('button', { name: '直す' })).toBeVisible();
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readDate ?? '(なし)', { timeout: 15000 }).toBe('(なし)');
    expect(await counts()).toEqual(before);
});

test('★を付けた日しか無い本: ★を付けた日が出る → 去年へ直すと今年に数えない → 消すと★を付けた日へ戻る → ★を外すと「なし」', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, UNREAD);
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    const t = await today(page);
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

    // ★を外すと読了でなくなり、行は「なし」になる
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    await expect(row(page).locator('.bd-readdate-v')).toHaveText('なし');
});

test('Esc は直すのだけをやめて本の詳細は閉じない・今日より後の日は書かずに知らせる', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, READ_NO_STAR);
    await row(page).getByRole('button', { name: '直す' }).click();
    const input = row(page).locator('input[type="date"]');
    await input.fill('2999-01-01');
    await input.press('Enter');
    await expect(row(page).getByRole('alert')).toHaveText('1900年1月1日から今日までの日付を入れてください。');
    expect((notesOf(mock.store)[READ_NO_STAR] || {}).readDate).toBeUndefined();
    await expect(input).toBeFocused();
    await input.press('Escape');
    await expect(row(page).getByRole('button', { name: '直す' })).toBeFocused();
    await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
});

// ===== 手で選ぶ「なし」「不明」(notes の readMark・イシュー#903) =====

test('⑧ READ・★なしの本で「なし」を選ぶ → 読了に数えない → 読み込み直しても残る → 消すと自動の「不明」へ戻る', async ({ page }) => {
    const mock = await boot(page);
    const y = Number((await today(page)).slice(0, 4));
    await openDetail(page, READ_NO_STAR);
    const before = await counts(page, y);
    await row(page).getByRole('button', { name: '直す' }).click();
    // 3択は fieldset (読了日) の中・日付の欄の名前は「読了日の日付」
    await expect(row(page).getByRole('group', { name: '読了日' })).toBeVisible();
    await expect(row(page).getByRole('radio')).toHaveCount(3);
    await expect(row(page).getByLabel('読了日の日付')).toBeVisible();
    // 手で入れた物が無い本には「消す」とその説明を出さない
    await expect(row(page).getByRole('button', { name: '消す' })).toHaveCount(0);
    await expect(row(page).locator('.bd-readdate-note')).toHaveCount(0);
    await radio(page, 'なし').check();
    await row(page).getByRole('button', { name: '決定' }).click();
    await expect(val(page)).toHaveText('なし');
    await expect(src(page)).toHaveText('（手で選んだ）');
    await expect.poll(() => (notesOf(mock.store)[READ_NO_STAR] || {}).readMark, { timeout: 15000 }).toBe('none');
    expect((notesOf(mock.store)[READ_NO_STAR] || {}).readDate).toBeUndefined();
    expect(await counts(page, y)).toEqual({ year: before.year, unread: before.unread + 1 });

    await reloadApp(page);
    await openDetail(page, READ_NO_STAR);
    await expect(val(page)).toHaveText('なし');
    await expect(src(page)).toHaveText('（手で選んだ）');

    // 消す (説明の1行つき) → ★・Kindle の記録から決める＝READ なので不明 (出どころ無し)
    await row(page).getByRole('button', { name: '直す' }).click();
    await expect(radio(page, 'なし')).toBeChecked();
    await expect(radio(page, 'なし')).toBeFocused();
    await expect(row(page).locator('.bd-readdate-note')).toHaveText('消すと、★や Kindle の読了の記録から決めます。');
    await row(page).getByRole('button', { name: '消す' }).click();
    await expect(val(page)).toHaveText('不明');
    await expect(src(page)).toHaveCount(0);
    await expect.poll(() => (notesOf(mock.store)[READ_NO_STAR] || {}).readMark ?? '(なし)', { timeout: 15000 }).toBe('(なし)');
    expect(await counts(page, y)).toEqual(before);
});

test('⑨ 読了でない本で「不明」を選ぶ → 読了・日付不明 (今年に数えない) → 読み込み直しても残る', async ({ page }) => {
    const mock = await boot(page);
    const y = Number((await today(page)).slice(0, 4));
    await openDetail(page, UNREAD);
    const before = await counts(page, y);
    await choose(page, '不明');
    await expect(val(page)).toHaveText('不明');
    await expect(src(page)).toHaveText('（手で選んだ）');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readMark, { timeout: 15000 }).toBe('unknown');
    const st = await page.evaluate((a) => window.bookshelfAPI.forPlugin('readdate-e2e').getReadState(a), UNREAD);
    expect(st).toMatchObject({ read: true, readAt: null });
    expect(await counts(page, y)).toEqual({ year: before.year, unread: before.unread - 1 });

    await reloadApp(page);
    await openDetail(page, UNREAD);
    await expect(val(page)).toHaveText('不明');
    await expect(src(page)).toHaveText('（手で選んだ）');
    expect(await counts(page, y)).toEqual({ year: before.year, unread: before.unread - 1 });
});

test('⑩ ★を付けた本で「なし」を選ぶ → ★と★を付けた日はそのまま・読了に数えない → ★を付け直しても外しても「なし」のまま・知らせは出ない', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, UNREAD);
    const star = (n) => page.locator(`#book-detail-pane .star-rating .star[data-rating="${n}"]`).first();
    await star(4).click();
    await expect(src(page)).toHaveText('（★を付けた日）');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).ratedAt || '', { timeout: 15000 }).not.toBe('');
    const ratedAt = notesOf(mock.store)[UNREAD].ratedAt;
    await choose(page, 'なし');
    await expect(val(page)).toHaveText('なし');
    await expect(src(page)).toHaveText('（手で選んだ）');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readMark, { timeout: 15000 }).toBe('none');
    expect(notesOf(mock.store)[UNREAD]).toMatchObject({ rating: 4, ratedAt });
    const read = () => page.evaluate((a) => window.bookshelfAPI.forPlugin('readdate-e2e').getReadState(a).read, UNREAD);
    expect(await read()).toBe(false);
    // ★を付け直す (4→2)
    await star(2).click();
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).rating || 0, { timeout: 15000 }).toBe(2);
    await expect(val(page)).toHaveText('なし');
    await expect(src(page)).toHaveText('（手で選んだ）');
    // ★を外す (rateFromUi) → 読了日は元から無いので知らせない
    await star(2).click();
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).rating || 0, { timeout: 15000 }).toBe(0);
    await expect(page.getByText(/★を外しました。読了日/)).toHaveCount(0);
    await expect(val(page)).toHaveText('なし');
    expect(notesOf(mock.store)[UNREAD].readMark).toBe('none');
    expect(await read()).toBe(false);
});

test('⑪ 日付→不明→なし→日付と替えても readDate と readMark は同時に残らない・「日付」で空のまま決定すると書かずに知らせる', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, READ_NO_STAR);
    const n = () => notesOf(mock.store)[READ_NO_STAR] || {};
    const both = () => { const x = n(); return [x.readDate ?? null, x.readMark ?? null]; };
    await choose(page, '日付', '2024-04-01');
    await expect.poll(both, { timeout: 15000 }).toEqual(['2024-04-01', null]);
    await choose(page, '不明');
    await expect.poll(both, { timeout: 15000 }).toEqual([null, 'unknown']);
    await choose(page, 'なし');
    await expect.poll(both, { timeout: 15000 }).toEqual([null, 'none']);
    await choose(page, '日付', '2023-03-03');
    await expect.poll(both, { timeout: 15000 }).toEqual(['2023-03-03', null]);
    await expect(val(page)).toHaveText('2023年3月3日');
    await expect(src(page)).toHaveText('（手で入れた日）');

    // 「日付」を選んで欄を空にして決定 → 書かずに知らせる (日付の欄に focus・「日付」のまま)
    await row(page).getByRole('button', { name: '直す' }).click();
    const input = row(page).locator('input[type="date"]');
    await expect(input).toBeFocused();
    await input.fill('');
    await row(page).getByRole('button', { name: '決定' }).click();
    await expect(row(page).getByRole('alert')).toHaveText('日付を入れてください。');
    await expect(radio(page, '日付')).toBeChecked();
    await expect(row(page).locator('input[type="date"]')).toBeFocused();
    expect(both()).toEqual(['2023-03-03', null]);
});

test('⑫ Kindle の再取込で同じ本を READ で入れ直しても、手で選んだ「なし」は残る', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, UNREAD);
    await choose(page, 'なし');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readMark, { timeout: 15000 }).toBe('none');
    const b = PLUGIN_STORE_BOOKS.find((x) => x.asin === UNREAD);
    const items = [{ title: b.title, authors: b.authors, acquiredTime: b.acquiredTime, readStatus: 'READ', asin: UNREAD, productImage: '', originType: 'Purchase', statusFromPlatformSearch: 'Active' }];
    // 取込の「取込データを直接渡す」経路 (kindle-reimport-merge.spec.js の importViaPaste と同じ実DOM操作)
    await page.evaluate(() => window.bookshelf.showImportModal());
    const dataDetails = page.locator('#import-method-data');
    if (!(await dataDetails.evaluate((el) => el.open))) await dataDetails.locator('summary').click();
    await page.locator('#kindle-paste-input').fill(JSON.stringify(items));
    await page.locator('#import-from-paste').click();
    await expect(page.locator('#book-selection')).toBeVisible();
    await page.locator('#select-all-books').click();
    await expect(page.locator('#import-selected-books')).toBeEnabled();
    await page.locator('#import-selected-books').click();
    await expect(page.locator('#import-results')).toBeVisible();
    expect(await page.evaluate((a) => window.bookshelf.userData.notes[a].readMark, UNREAD)).toBe('none');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readMark, { timeout: 15000 }).toBe('none');

    await reloadApp(page);
    await openDetail(page, UNREAD);
    await expect(val(page)).toHaveText('なし');
    await expect(src(page)).toHaveText('（手で選んだ）');
    expect(await page.evaluate((a) => window.bookshelfAPI.forPlugin('readdate-e2e').getReadState(a).read, UNREAD)).toBe(false);
});

test('⑬ radio に focus がある時も Esc は直すのだけをやめる (本の詳細は閉じない)・Enter は radio でも決定', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, UNREAD);
    await row(page).getByRole('button', { name: '直す' }).click();
    await expect(radio(page, 'なし')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(row(page).getByRole('button', { name: '直す' })).toBeFocused();
    await expect(row(page).getByRole('radio')).toHaveCount(0);
    await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
    // 矢印で「不明」へ移って Enter で決定
    await row(page).getByRole('button', { name: '直す' }).click();
    await expect(radio(page, 'なし')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(radio(page, '不明')).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(val(page)).toHaveText('不明');
    await expect(src(page)).toHaveText('（手で選んだ）');
    await expect.poll(() => (notesOf(mock.store)[UNREAD] || {}).readMark, { timeout: 15000 }).toBe('unknown');
});
