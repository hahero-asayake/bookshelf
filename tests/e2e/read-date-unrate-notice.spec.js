// ★を外して読了日が無くなる時だけ「元に戻す」付きで知らせる (イシュー#866・ハヘロ決裁 W2)。
// ★を押す口は rateFromUi の1か所 (一覧のカード・本の詳細)。出す場面2つ・出さない場面3つ・元に戻すで3つの値が戻る・
// 幅390で知らせが下のナビ・状態バーに隠れない。保存先はハブの模擬。日付は端末の暦 (timezoneId を固定)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';

test.use({ timezoneId: 'Asia/Tokyo' });

const READ_A = 'B0PS000002'; // Kindle の READ
const READ_B = 'B0PS000004'; // Kindle の READ
const UNREAD_A = 'B0PS000003'; // 読了でない本
const UNREAD_B = 'B0PS000005'; // 読了でない本
const notesOf = (store) => JSON.parse(store.get('private/notes.json') || '{"notes":{}}').notes;
const notice = (page) => page.locator('.toast', { hasText: '読了日' });
const ISO = /^\d{4}-\d{2}-\d{2}T/;

async function boot(page) {
    const mock = await bootWithPluginStore(page, { books: PLUGIN_STORE_BOOKS });
    await page.waitForFunction(() => window.bookshelf && (window.bookshelf.books || []).length === 5);
    return mock;
}
async function openDetail(page, asin) {
    await page.evaluate((a) => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === a)); }, asin);
    await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
}
const detailStar = (page, n) => page.locator(`#book-detail-pane .star-rating .star[data-rating="${n}"]`).first();
const cardStar = (page, asin, n) => page.locator(`.star-rating[data-asin="${asin}"] .star[data-rating="${n}"]`).first();
const stored = (mock, a) => notesOf(mock.store)[a] || {};
const pick = (n) => ({ rating: n.rating || 0, ratedAt: n.ratedAt ?? null, readDate: n.readDate ?? null });

test('一覧のカード: ★を付けた日しか無い READ でない本の★を外す → 読了日も消えたと知らせる → 元に戻すで★と★を付けた日が戻り保存先にも戻る', async ({ page }) => {
    const mock = await boot(page);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    const star = cardStar(page, UNREAD_A, 4);
    await expect(star).toBeVisible({ timeout: 15000 });
    await star.click(); // ★を付ける＝知らせない
    await expect.poll(() => stored(mock, UNREAD_A).ratedAt || '', { timeout: 15000 }).toMatch(ISO);
    const before = pick(stored(mock, UNREAD_A));
    const label = await page.evaluate((a) => {
        const d = new Date(window.bookshelf.userData.notes[a].ratedAt);
        return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    }, UNREAD_A);
    await expect(notice(page)).toHaveCount(0);

    await star.click(); // ★を外す
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText(`★を外しました。読了日（${label}）も消えました。`);
    await expect.poll(() => JSON.stringify(pick(stored(mock, UNREAD_A))), { timeout: 15000 })
        .toBe(JSON.stringify({ rating: 0, ratedAt: null, readDate: null }));

    await notice(page).getByRole('button', { name: '元に戻す' }).click();
    await expect(notice(page)).toHaveCount(0);
    await expect.poll(() => JSON.stringify(pick(stored(mock, UNREAD_A))), { timeout: 15000 }).toBe(JSON.stringify(before));
    await expect(page.locator(`.star-rating[data-asin="${UNREAD_A}"]`).first()).toHaveAttribute('data-current-rating', '4');
});

test('本の詳細: READ の本で★を付けた日しか無い★を外す → 不明に戻ったと知らせる → 元に戻すで★を付けた日が戻る', async ({ page }) => {
    const mock = await boot(page);
    await openDetail(page, READ_A);
    await detailStar(page, 3).click();
    await expect.poll(() => stored(mock, READ_A).ratedAt || '', { timeout: 15000 }).toMatch(ISO);
    const before = pick(stored(mock, READ_A));
    const label = await page.evaluate((a) => {
        const d = new Date(window.bookshelf.userData.notes[a].ratedAt);
        return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    }, READ_A);
    await expect(notice(page)).toHaveCount(0);

    await detailStar(page, 3).click(); // ★を外す
    await expect(notice(page)).toContainText(`★を外しました。読了日（${label}）は不明に戻りました。`);
    await expect(page.locator('#book-detail-pane .bd-readdate .bd-readdate-v')).toHaveText('不明');
    await expect.poll(() => stored(mock, READ_A).ratedAt ?? null, { timeout: 15000 }).toBe(null);

    await notice(page).getByRole('button', { name: '元に戻す' }).click();
    await expect.poll(() => JSON.stringify(pick(stored(mock, READ_A))), { timeout: 15000 }).toBe(JSON.stringify(before));
    await expect(page.locator('#book-detail-pane .bd-readdate .bd-readdate-v')).toHaveText(label);
});

test('出さない: ★の付け直し・READ で手で入れた日が在る本の★を外す・READ でない本で手で入れた日が在る★を外す・日付不明の★を外す', async ({ page }) => {
    const mock = await boot(page);
    // 付け直し (★3→★5)：読了日は動かない
    await openDetail(page, UNREAD_B);
    await detailStar(page, 3).click();
    await expect.poll(() => stored(mock, UNREAD_B).ratedAt || '', { timeout: 15000 }).toMatch(ISO);
    const t = stored(mock, UNREAD_B).ratedAt;
    await detailStar(page, 5).click();
    await expect.poll(() => stored(mock, UNREAD_B).rating, { timeout: 15000 }).toBe(5);
    expect(stored(mock, UNREAD_B).ratedAt).toBe(t);
    expect(await notice(page).count()).toBe(0); // 知らせは自動で消える (6秒) ので場面ごとにすぐ見る

    // READ で手で入れた日が在る：★を外しても読了日はそのまま
    await openDetail(page, READ_B);
    expect((await page.evaluate((a) => window.bookshelf.saveReadDate(a, '2024-02-03'), READ_B)).ok).toBe(true);
    await detailStar(page, 2).click();
    await expect.poll(() => stored(mock, READ_B).rating, { timeout: 15000 }).toBe(2);
    await detailStar(page, 2).click();
    await expect.poll(() => stored(mock, READ_B).rating || 0, { timeout: 15000 }).toBe(0);
    expect(stored(mock, READ_B).readDate).toBe('2024-02-03');
    await expect(page.locator('#book-detail-pane .bd-readdate .bd-readdate-v')).toHaveText('2024年2月3日');
    expect(await notice(page).count()).toBe(0);

    // READ でない本で手で入れた日が在る：★を外しても読了日はそのまま (イシュー#899＝読了のまま)
    await openDetail(page, UNREAD_B);
    expect((await page.evaluate((a) => window.bookshelf.saveReadDate(a, '2025-06-15'), UNREAD_B)).ok).toBe(true);
    await detailStar(page, 5).click(); // ★5 (付け直しで付いている) を外す
    await expect.poll(() => stored(mock, UNREAD_B).rating || 0, { timeout: 15000 }).toBe(0);
    expect(stored(mock, UNREAD_B).readDate).toBe('2025-06-15');
    await expect(page.locator('#book-detail-pane .bd-readdate .bd-readdate-v')).toHaveText('2025年6月15日');
    expect(await notice(page).count()).toBe(0);

    // 日付不明の★ (前から付いていた★＝ratedAt が無い) を一覧のカードで外す
    await page.evaluate((a) => {
        const b = window.bookshelf;
        b.userData.notes[a] = { memo: '', rating: 4 };
        b._applyRatingEverywhere(a, 4);
    }, UNREAD_A);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    const star = cardStar(page, UNREAD_A, 4);
    await expect(star).toBeVisible({ timeout: 15000 });
    await star.click();
    await expect.poll(() => page.evaluate((a) => window.bookshelf.userData.notes[a]?.rating || 0, UNREAD_A)).toBe(0);
    await expect.poll(() => stored(mock, UNREAD_A).rating || 0, { timeout: 15000 }).toBe(0);

    // 知らせは★を押した時に同期で出る＝保存先を確かめた後なら、出ていればもう在る
    expect(await notice(page).count()).toBe(0);
});

test.describe('幅390', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test('知らせが下のナビ・状態バーに隠れない (矩形)', async ({ page }) => {
        const mock = await boot(page);
        await openDetail(page, UNREAD_A);
        await detailStar(page, 4).click();
        await expect.poll(() => stored(mock, UNREAD_A).ratedAt || '', { timeout: 15000 }).toMatch(ISO);
        await detailStar(page, 4).click();
        await expect(notice(page)).toBeVisible();
        const rects = await page.evaluate(() => {
            const r = (el) => { if (!el) return null; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || el.hidden) return null; const b = el.getBoundingClientRect(); return b.width && b.height ? { top: b.top, bottom: b.bottom, left: b.left, right: b.right } : null; };
            const t = [...document.querySelectorAll('.toast')].find((x) => x.textContent.includes('読了日'));
            return { toast: r(t), nav: r(document.getElementById('mobile-bottom-nav')), status: r(document.getElementById('app-status-bar')), vw: innerWidth, vh: innerHeight };
        });
        expect(rects.toast).not.toBeNull();
        expect(rects.toast.left).toBeGreaterThanOrEqual(0);
        expect(rects.toast.right).toBeLessThanOrEqual(rects.vw);
        expect(rects.toast.bottom).toBeLessThanOrEqual(rects.vh);
        const overlap = (a, b) => !!(a && b) && a.top < b.bottom && b.top < a.bottom && a.left < b.right && b.left < a.right;
        expect(overlap(rects.toast, rects.nav)).toBe(false);
        expect(overlap(rects.toast, rects.status)).toBe(false);
        await expect.poll(() => stored(mock, UNREAD_A).rating || 0, { timeout: 15000 }).toBe(0);
        // 元に戻すが押せる (上に重なる物が無い)
        const btn = notice(page).getByRole('button', { name: '元に戻す' });
        await btn.click();
        await expect.poll(() => stored(mock, UNREAD_A).rating || 0, { timeout: 15000 }).toBe(4);
    });
});
