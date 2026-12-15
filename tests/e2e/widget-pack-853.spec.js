// イシュー#853 step5: widget-pack の年間読書目標 (year-goal)・まだ読んでいない本 (unread)・メモを書いた本の並び。
// 読み終えたか・読み終えた日は api.getReadState (本体の NoteFields.readState) だけで決まる。
// 保存先 (ハブの模擬) に実物の widget-pack と notes を置き、起動から通す。時計は 2026-07-01 (Asia/Tokyo) に止める。
// 描くまでの時間 (5,000冊) は WIDGET_PACK_853_OUT が在ればそこへ書く (記録はリポジトリの外)。
import { test, expect } from './helpers/test-base.js';
import { writeFileSync } from 'node:fs';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';

test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const OUT = process.env.WIDGET_PACK_853_OUT || '';

const mkBooks = (n, over = () => ({})) => Array.from({ length: n }, (_, i) => ({
    asin: `B0YG${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: '見本の著者',
    acquiredTime: 1700000000000 + (n - i) * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
    ...over(i)
}));

async function boot(page, { width = 1280, books, notes = {}, widgets, now = '2026-07-01T12:00:00+09:00' }) {
    await page.clock.setFixedTime(new Date(now));
    await page.setViewportSize({ width, height: 900 });
    await bootWithPluginStore(page, {
        books,
        plugins: { 'widget-pack': samplePlugin('widget-pack') },
        files: {
            'private/main.json': JSON.stringify({ home: { widgets } }),
            'private/notes.json': JSON.stringify({ notes }),
        },
    });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
}
const card = (page, label) => page.locator('.dashboard-widget', { has: page.locator(`.widget-title:text-is("${label}")`) });
const GOAL = '年間読書目標';
const UNREAD = 'まだ読んでいない本';
const MEMO = 'メモを書いた本';
const W2 = [{ id: 'year-goal', span: 6 }, { id: 'unread', span: 6 }];

/** カードの中の数・注記・小さい字が、カードの枠の中に収まっているか (座標) */
async function overflowIn(page, label) {
    return card(page, label).evaluate((c) => {
        const r = c.getBoundingClientRect();
        return [...c.querySelectorAll('.wp-big, .wp-note, .wp-sub, .wp-cap')].filter((el) => {
            const b = el.getBoundingClientRect();
            return b.width > 0 && (b.left < r.left - 0.5 || b.right > r.right + 0.5 || b.top < r.top - 0.5 || b.bottom > r.bottom + 0.5 || el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
        }).map(el => el.className);
    });
}

/** 年間読書目標・まだ読んでいない本の大きさを替える (描き直しは呼ぶ側) */
const setSpans = (page, span) => page.evaluate((sp) => {
    window.bookshelf.userData._storage.main.home.widgets = [{ id: 'year-goal', span: sp }, { id: 'unread', span: sp }];
}, span);
/** 注記の字が横にはみ出していないか (scrollWidth が clientWidth 以下)・縦も4行の中に収まっているか */
const noteFits = (page, label) => card(page, label).locator('.wp-note').evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);

test('本0冊: 年間読書目標は0冊・注記なし、まだ読んでいない本は案内の文', async ({ page }) => {
    await boot(page, { books: [], widgets: W2 });
    await expect(card(page, GOAL).locator('.wp-num')).toHaveText('0');
    // イシュー#911: 目標が無い時は「目標を決める」(置いたウィジェットの設定を開く)
    await expect(card(page, GOAL).getByRole('button', { name: '目標を決める' })).toBeVisible();
    await expect(card(page, GOAL).locator('.wp-note')).toHaveCount(0);
    await expect(card(page, UNREAD).locator('.wp-empty')).toHaveText('本を登録すると、まだ読んでいない本がここに出ます');
});

test('★だけ (READ 0): ★を付けた日が今年の本だけ数え、まだ読んでいない本から外す。★を付けると両方がすぐ動く', async ({ page }) => {
    const books = mkBooks(10);
    const notes = {
        [books[0].asin]: { rating: 4, ratedAt: '2026-03-01T00:00:00.000Z' },
        [books[1].asin]: { rating: 2, ratedAt: '2025-12-01T00:00:00.000Z' }, // 去年の読了＝今年に数えない
    };
    await boot(page, { books, notes, widgets: W2 });
    await expect(card(page, GOAL).locator('.wp-num')).toHaveText('1');
    await expect(card(page, GOAL).locator('.wp-note')).toHaveCount(0); // 日付の分からない読了は無い
    await expect(card(page, GOAL).locator('.wp-book')).toHaveText(['見本の本 1']);
    await expect(card(page, UNREAD).locator('.wp-num')).toHaveText('8');
    await expect(card(page, UNREAD).locator('.wp-note')).toHaveCount(0); // 読了が在る人には出さない

    // 本の詳細で★を付ける → 今年の読了が1冊増え、まだ読んでいない本が1冊減る
    await page.evaluate((a) => { location.hash = `#book/${a}`; }, books[5].asin);
    await page.locator('#book-detail-pane .star-rating .star[data-rating="3"]').first().click();
    await page.evaluate(() => { location.hash = '#'; });
    await expect(card(page, GOAL).locator('.wp-num')).toHaveText('2');
    await expect(card(page, UNREAD).locator('.wp-num')).toHaveText('7');
});

test('読了0冊: まだ読んでいない本に「読了日を入れた本・★を付けた本は、読み終えた本として外れます」を出す', async ({ page }) => {
    await boot(page, { books: mkBooks(3), widgets: W2 });
    await expect(card(page, UNREAD).locator('.wp-num')).toHaveText('3');
    await expect(card(page, UNREAD).locator('.wp-note')).toHaveText('読了日を入れた本・★を付けた本は、読み終えた本として外れます');
    // イシュー#929: 一番小さい大きさ (3列) で、1280幅・390幅とも注記が枠からはみ出さない (px の値は比べない＝#890)
    await setSpans(page, 3);
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => window.bookshelf.dashboard.render());
        await expect(card(page, UNREAD).locator('.wp-note')).toBeVisible();
        expect(await noteFits(page, UNREAD), `幅${width}`).toBe(true);
        expect(await overflowIn(page, UNREAD), `幅${width}`).toEqual([]);
    }
});

// イシュー#929: 注記は今の読了の決まり (NoteFields.readState＝①読了日 ②手で選んだ不明・なし ③★・Kindle の READ) で数える
for (const width of [1280, 390]) {
    test(`手で選んだ不明・なしと読了日だけの本 (幅${width}): 読了日は今年に数え、不明は注記の冊数に入り、なしは★や READ が在っても読んでいない本`, async ({ page }) => {
        const books = mkBooks(5, (i) => ({ readStatus: i === 3 ? 'READ' : 'UNKNOWN' }));
        const notes = {
            [books[0].asin]: { readDate: '2026-05-10' },                                        // ★なし・読了日だけ＝今年
            [books[1].asin]: { readMark: 'unknown' },                                           // 手で選んだ不明＝読了・日付なし
            [books[2].asin]: { readMark: 'none', rating: 4, ratedAt: '2026-03-01T00:00:00.000Z' }, // ★と今年の★の日が在っても「なし」
            [books[3].asin]: { readMark: 'none' },                                              // Kindle の READ でも「なし」
        };
        await boot(page, { width, books, notes, widgets: W2 });
        await expect(card(page, GOAL).locator('.wp-num')).toHaveText('1');
        await expect(card(page, GOAL).locator('.wp-note')).toHaveText('日付の分からない読了 1冊は数えていません（読了日か★を付けた日から数えます）');
        await expect(card(page, UNREAD).locator('.wp-num')).toHaveText('3');
        await expect(card(page, UNREAD).locator('.wp-note')).toHaveCount(0); // 読了が在る (2冊) ので出さない
        if (width > 900) {
            await expect(card(page, GOAL).locator('.wp-book')).toHaveText(['見本の本 1']);
            await expect(card(page, UNREAD).locator('.wp-book')).toHaveText(['見本の本 3', '見本の本 4', '見本の本 5']);
        }
        // 一番小さい大きさ (3列) でも注記が枠からはみ出さない
        await setSpans(page, 3);
        await page.evaluate(() => window.bookshelf.dashboard.render());
        await expect(card(page, GOAL).locator('.wp-note')).toBeVisible();
        expect(await noteFits(page, GOAL)).toBe(true);
        expect(await overflowIn(page, GOAL)).toEqual([]);
        expect(await overflowIn(page, UNREAD)).toEqual([]);
    });
}

test('全部日付不明 (Kindle の READ と日付の無い★): 今年は0冊、注記に数えていない冊数を出す。全部読了なら未読は案内の文', async ({ page }) => {
    const books = mkBooks(6, (i) => ({ readStatus: i < 4 ? 'READ' : 'UNKNOWN' }));
    const notes = { [books[4].asin]: { rating: 5 }, [books[5].asin]: { rating: 3, memo: 'm' } };
    await boot(page, { books, notes, widgets: [...W2, { id: 'memo-books', span: 6 }] });
    await expect(card(page, GOAL).locator('.wp-num')).toHaveText('0');
    await expect(card(page, GOAL).locator('.wp-note')).toHaveText('日付の分からない読了 6冊は数えていません（読了日か★を付けた日から数えます）');
    await expect(card(page, UNREAD).locator('.wp-empty')).toHaveText('すべての本を読み終えています');
    await expect(card(page, MEMO).locator('.wp-sub')).toHaveText('並び：手に入れた順'); // メモの時刻が1冊も無い時だけ
});

test('メモを書いた本: メモを書いた時刻の新しい順、時刻の無い本は後ろ (その中は手に入れた順)。小さい字は出さない', async ({ page }) => {
    const books = mkBooks(5);
    const notes = {
        [books[0].asin]: { memo: 'a' },
        [books[1].asin]: { memo: 'b', memoAt: '2026-01-01T00:00:00.000Z' },
        [books[2].asin]: { memo: 'c' },
        [books[3].asin]: { memo: 'd', memoAt: '2026-06-01T00:00:00.000Z' },
    };
    await boot(page, { books, notes, widgets: [{ id: 'memo-books', span: 6 }] });
    await expect(card(page, MEMO).locator('.wp-book')).toHaveText(['見本の本 4', '見本の本 2', '見本の本 1', '見本の本 3']);
    await expect(card(page, MEMO).locator('.wp-sub')).toHaveCount(0);
});

test('年の変わり目 (Asia/Tokyo): 12/31 23:50 に付けた★は前の年、1/1 0:10 の★は今年', async ({ page }) => {
    const books = mkBooks(3);
    const notes = {
        [books[0].asin]: { rating: 4, ratedAt: '2026-12-31T14:50:00.000Z' }, // JST 2026-12-31 23:50
        [books[1].asin]: { rating: 4, ratedAt: '2026-12-31T15:10:00.000Z' }, // JST 2027-01-01 00:10
    };
    await boot(page, { books, notes, widgets: W2, now: '2027-01-01T09:00:00+09:00' });
    await expect(card(page, GOAL).locator('.wp-cap')).toHaveText('2027年に読み終えた本');
    await expect(card(page, GOAL).locator('.wp-num')).toHaveText('1');
    await expect(card(page, GOAL).locator('.wp-book')).toHaveText(['見本の本 2']);
});

test('目標を超えた後: 「目標を決める」で目標2を入れると「3 / 2冊」・棒は満ちたまま・「目標に届きました」', async ({ page }) => {
    const books = mkBooks(4);
    const notes = Object.fromEntries(books.slice(0, 3).map((b, i) => [b.asin, { rating: 4, ratedAt: `2026-0${i + 1}-10T00:00:00.000Z` }]));
    await boot(page, { books, notes, widgets: W2 });
    // イシュー#911: 目標はカードの「目標を決める」(＝「…」→「設定」と同じ面) で入れる。プラグインの設定のページには出ない
    await card(page, GOAL).getByRole('button', { name: '目標を決める' }).click();
    const dlg = page.getByRole('dialog', { name: '年間読書目標の設定' });
    await dlg.getByLabel('目標の冊数').fill('2');
    await dlg.getByLabel('目標の冊数').press('Tab');
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await expect(card(page, GOAL).locator('.wp-unit')).toHaveText('/ 2冊');
    await expect(card(page, GOAL).locator('.wp-num')).toHaveText('3');
    await expect(card(page, GOAL).locator('.wp-sub')).toHaveText('目標に届きました');
    const fill = await card(page, GOAL).locator('.wp-fill').evaluate(el => el.style.width);
    expect(fill).toBe('100%');
});

for (const width of [1280, 390]) {
    test(`5,000冊・大きさ4つ (幅${width}): 数と注記が枠からはみ出さず、描くまでの時間を測る`, async ({ page }) => {
        // 1,766冊を日付の無い READ (注記の数を大きく)・500冊を今年の★・残りは未読
        const books = mkBooks(5000, (i) => ({ readStatus: i < 1766 ? 'READ' : 'UNKNOWN' }));
        const notes = Object.fromEntries(books.slice(1766, 2266).map((b, i) => [b.asin, { rating: 3, ratedAt: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString() }]));
        await boot(page, { width, books, notes, widgets: [{ id: 'year-goal', span: 3 }, { id: 'unread', span: 6 }] });
        await expect(card(page, GOAL).locator('.wp-num')).toHaveText('500');
        await expect(card(page, GOAL).locator('.wp-note')).toHaveText('日付の分からない読了 1,766冊は数えていません（読了日か★を付けた日から数えます）');
        await expect(card(page, UNREAD).locator('.wp-num')).toHaveText('2,734');
        // 大きさ4つ: 年間目標・未読を sm/md/lg/xl に替えて、一覧の件数と収まりを見る
        const res = [];
        for (const [span, n] of [[3, 0], [6, 5], [9, 8], [12, 10]]) {
            const ms = await page.evaluate(async (sp) => {
                const d = window.bookshelf.dashboard;
                const t0 = performance.now();
                window.bookshelf.userData._storage.main.home.widgets = [{ id: 'year-goal', span: sp }, { id: 'unread', span: sp }];
                d.render();
                // 描いた後の1枚目の絵まで (カードの中身はその場で組む)
                await new Promise(r => requestAnimationFrame(() => r()));
                return performance.now() - t0;
            }, span);
            res.push({ width, span, ms: Math.round(ms) });
            const want = width <= 900 ? null : n;
            if (want !== null) {
                await expect(card(page, UNREAD).locator('.wp-book')).toHaveCount(want);
                await expect(card(page, GOAL).locator('.wp-book')).toHaveCount(want);
                if (want) await expect(card(page, UNREAD).locator('.wp-rest')).toHaveText(`ほか ${(2734 - want).toLocaleString('ja-JP')}冊`);
            }
            expect(await overflowIn(page, GOAL)).toEqual([]);
            expect(await overflowIn(page, UNREAD)).toEqual([]);
        }
        if (OUT) writeFileSync(`${OUT}/render-${width}.json`, JSON.stringify(res));
        console.log('[853 render]', JSON.stringify(res));
    });
}
