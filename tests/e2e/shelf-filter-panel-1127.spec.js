// イシュー#1127: 絞り込みの面の置き方・行の開け閉め・検索の欄 (設計書24 K-3 と K-5 の 目1・目14・目24・目34・目35・候107・候111・外77)。
// chromium と webkit (iPhone 相当) の両方で流す。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';

const asin = (i) => `B0FP${String(i).padStart(6, '0')}`;
const makeBooks = (n) => Array.from({ length: n }, (_, i) => ({
    asin: asin(i), title: `見本の本 ${i}`, authors: `著者 ${i % 7}`, acquiredTime: new Date(2025, 0, 1).getTime() + i * 1000,
    readStatus: 'UNKNOWN', productImage: '', source: i % 5 ? 'fixture' : 'manual_add', addedDate: 1700000000000,
}));
async function boot(page, width, height = 844) {
    await page.setViewportSize({ width, height });
    await bootWithPluginStore(page, { books: makeBooks(30) });
    if (width <= 900) await page.locator('[data-mobile-nav="shelves"]').click();
    await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: 'すべて' }).first().click();
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(30);
    await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    if (width <= 900) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
}
const panel = (page) => page.locator('#filter-popover');
const sec = (page, id) => page.locator(`#filter-popover [data-filter-item="${id}"]`);
const row = (page, id) => sec(page, id).locator(':scope > summary');
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; });
const openPanel = async (page) => { await page.locator('#toggle-filter').click(); await expect(panel(page)).toBeVisible(); };

for (const width of [320, 390, 900, 920, 1280]) {
    test(`幅${width}：面が画面の中に収まり、値が決めのとおりで、中だけが送れる`, async ({ page }) => {
        await boot(page, width);
        await openPanel(page);
        await row(page, 'kindle').click();
        const p = await box(panel(page));
        if (width <= 900) { expect(p.x).toBeCloseTo(14, 0); expect(width - p.right).toBeCloseTo(14, 0); }
        else { expect(p.w).toBeCloseTo(340, 0); expect(p.x).toBeGreaterThanOrEqual(8); expect(p.right).toBeLessThanOrEqual(width - 8); }
        // 見えている点が本当に面の物か (一覧の箱や左右の列に切られていない)
        const cut = await panel(page).evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [[r.left + 6, r.top + 20], [r.right - 6, r.top + 20], [r.left + 14, r.bottom - 14], [r.right - 14, r.bottom - 14]]
                .filter(([x, y]) => !el.contains(document.elementFromPoint(x, y)));
        });
        expect(cut).toEqual([]);
        const css = await panel(page).evaluate((el) => {
            const s = (q, pseudo) => getComputedStyle(el.querySelector(q), pseudo);
            const btn = s('.fp-foot .btn'), mark = s('#kindle-seg .rseg', '::before');
            return { corner: getComputedStyle(el).borderRadius, btnH: btn.height, btnR: btn.borderRadius, btnLine: btn.borderTopColor, seg: s('#rating-seg').borderTopColor,
                font: s('#kindle-seg .rseg').fontSize, mark: [mark.width, mark.height, mark.borderRadius, mark.borderTopColor].join(' ') };
        });
        const LINE = 'rgb(125, 133, 148)'; // #7d8594
        expect(css).toEqual({ corner: '12px', btnH: '36px', btnR: '8px', btnLine: LINE, seg: LINE, font: '14px', mark: `20px 20px 5px ${LINE}` });
        // 選択肢は1行に1つ。字が切れない。1行に入らない時だけ折る
        const cells = await page.locator('#kindle-seg .rseg').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: r.y, h: r.height, cut: e.scrollWidth > e.clientWidth }; }));
        expect(new Set(cells.map((c) => c.y)).size).toBe(3);
        expect(cells.filter((c) => c.cut)).toEqual([]);
        expect(cells.slice(0, 2).map((c) => Math.round(c.h))).toEqual([36, 36]);
        if (width >= 390) expect(Math.round(cells[2].h)).toBe(36);
        else { expect(cells[2].h).toBeGreaterThanOrEqual(36); expect(cells[2].h).toBeLessThan(48); }
        // 面そのものは送れず、下の帯はいつも見える
        expect(await panel(page).evaluate((e) => [e.scrollWidth <= e.clientWidth, e.scrollHeight <= e.clientHeight])).toEqual([true, true]);
        await expect(page.locator('#filter-items-open')).toBeInViewport({ ratio: 1 });
        // 見出しは確定した絵の15。下の帯は、条件が効いて冊数が3桁でも右の余白12を残す (4桁でも面の外へ出ない)
        expect(await page.locator('#filter-popover .fp-section-title').first().evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight])).toEqual(['15px', '600']);
        await page.locator('#rating-seg .rseg[data-rating="0"]').click();
        await expect(page.locator('#filter-reset-all')).toBeVisible();
        const room = (text) => panel(page).evaluate((el, t) => { el.querySelector('.fp-result').textContent = t; return el.getBoundingClientRect().right - el.querySelector('#filter-items-open').getBoundingClientRect().right; }, text);
        expect(await room('999冊')).toBeGreaterThanOrEqual(12);
        expect(await room('9999冊')).toBeGreaterThanOrEqual(4);
    });
}

test('下は、スマホでは下のメニューの上まで・パソコンでは画面の下まで。開いている間に高さが変わると置き直す', async ({ page }) => {
    await boot(page, 390, 568);
    await openPanel(page);
    await row(page, 'acquired').click();
    const nav = await box(page.locator('#mobile-bottom-nav'));
    const bottom = async () => (await box(panel(page))).bottom;
    expect(Math.abs(nav.y - 8 - await bottom())).toBeLessThan(1);
    await page.setViewportSize({ width: 390, height: 500 });
    await expect.poll(async () => Math.abs((await box(page.locator('#mobile-bottom-nav'))).y - 8 - await bottom()) < 1).toBe(true);
    await page.setViewportSize({ width: 1280, height: 500 });
    await expect.poll(async () => { const p = await box(panel(page)); return [Math.round(p.w), Math.abs(500 - 8 - p.bottom) < 1, p.right <= 1272]; }).toEqual([340, true, true]);
});

test('項目を開くと、押した行は同じ高さに残る。送り切れない時は前の行を開いたままにする', async ({ page }) => {
    await boot(page, 390, 480); // 面の中を送る必要が在る高さ
    await openPanel(page);
    const body = page.locator('#filter-popover .fp-body');
    // 上の知らせの帯の有無で面の高さが変わるので、面の中の見える高さを360にそろえる
    const h = () => body.evaluate((e) => e.clientHeight);
    await row(page, 'kindle').click(); await row(page, 'kindle').click();
    await page.setViewportSize({ width: 390, height: 480 + 360 - await h() });
    await expect.poll(h).toBe(360);
    // 上に在る行を開いたまま下の行へ送り、下の行を開く＝畳まれた分だけ送られる
    await row(page, 'kindle').click();
    await body.evaluate((e) => { e.scrollTop = 140; });
    const y0 = (await box(row(page, 'memo'))).y;
    await row(page, 'memo').click();
    expect(Math.abs((await box(row(page, 'memo'))).y - y0)).toBeLessThanOrEqual(0.75);
    await expect(sec(page, 'memo')).toHaveAttribute('open', '');
    await expect(sec(page, 'kindle')).not.toHaveAttribute('open', '');
    // 上の行を開く時は、下の行が畳まれても押した行は動かない
    await body.evaluate((e) => { e.scrollTop = 60; });
    const y1 = (await box(row(page, 'read'))).y;
    await row(page, 'read').click();
    expect(Math.abs((await box(row(page, 'read'))).y - y1)).toBeLessThanOrEqual(0.75);
    await expect(sec(page, 'memo')).not.toHaveAttribute('open', '');
    // 送る余地が無い (一番上・中身が全部入る) 時: 前の行は開いたまま、押した行は動かない
    await page.setViewportSize({ width: 1280, height: 1000 });
    await expect.poll(async () => Math.round((await box(panel(page))).w)).toBe(340);
    await expect.poll(() => body.evaluate((e) => [e.scrollTop, e.scrollHeight <= e.clientHeight].join())).toBe('0,true'); // 面の高さは幅の後に決まる＝送った量が0に戻るまで待つ
    // 幅を変えた後は、上の知らせの帯が出入りして面ごと動く事が在る＝面の上端からの高さで比べる
    const inPanel = async () => (await box(row(page, 'source'))).y - (await box(panel(page))).y;
    const y2 = await inPanel();
    await row(page, 'source').click();
    expect(Math.abs(await inPanel() - y2)).toBeLessThanOrEqual(0.5);
    await expect(sec(page, 'read')).toHaveAttribute('open', '');
    await expect(sec(page, 'source')).toHaveAttribute('open', '');
    // もう一度押すと閉じる
    await row(page, 'source').click();
    await expect(sec(page, 'source')).not.toHaveAttribute('open', '');
});

test('開いた中身の下が切れる時は、見えるのに要る分だけ送る。面より高い中身は、押した行が上端に来る所まで', async ({ page }) => {
    await boot(page, 390, 640);
    await openPanel(page);
    const body = page.locator('#filter-popover .fp-body');
    const shown = async (id) => { const b = await box(body), s = await box(sec(page, id)); return { over: s.bottom - b.bottom, top: (await box(row(page, id))).y - b.y }; };
    await row(page, 'acquired').click();
    const a = await shown('acquired');
    expect(a.over).toBeLessThanOrEqual(0.5);
    expect(a.over).toBeGreaterThan(-1.5); // 要る分より多くは送らない
    expect(a.top).toBeGreaterThanOrEqual(-0.5);
    // 低い画面: カレンダーが面より高い
    await row(page, 'acquired').click();
    await page.setViewportSize({ width: 390, height: 420 });
    await row(page, 'acquired').scrollIntoViewIfNeeded();
    await row(page, 'acquired').click();
    const b = await shown('acquired');
    expect(Math.abs(b.top)).toBeLessThanOrEqual(1);
    expect(b.over).toBeGreaterThan(0);
});

test('1項目の解除は、名前が「評価を解除」など項目の名前で、大きさ24・開閉の印との間8。押しても行は開け閉めしない', async ({ page }) => {
    await boot(page, 390);
    await openPanel(page);
    await page.locator('#rating-seg [data-rating="4"]').click();
    await row(page, 'kindle').click();
    await page.locator('#kindle-seg [data-kindle="purchase"]').click();
    await row(page, 'read').click();
    await sec(page, 'read').locator('[data-value="unread"]').click();
    for (const name of ['評価を解除', 'Kindle区分を解除', '読了・未読を解除']) {
        const b = panel(page).getByRole('button', { name, exact: true });
        await expect(b).toHaveAttribute('title', name);
        const r = await box(b);
        expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(24);
    }
    // 開閉の印は回る動きが在るので、終わるまで待つ
    await expect.poll(async () => Math.round((await box(sec(page, 'read').locator('.fp-chev'))).x - (await box(sec(page, 'read').locator('.fp-reset'))).right)).toBe(8);
    await panel(page).getByRole('button', { name: '読了・未読を解除' }).click();
    await expect(sec(page, 'read')).toHaveAttribute('open', '');
    await expect(sec(page, 'read').locator('.rseg.on')).toHaveCount(0);
});

test('検索・絞り込み・表示のボタンは、開いている間だけ押した形になり、読み上げにも伝わる', async ({ page }) => {
    await boot(page, 1280);
    const st = (id) => page.locator(id).evaluate((e) => { const c = getComputedStyle(e); return [e.getAttribute('aria-expanded'), c.backgroundColor, c.borderTopColor].join('|'); });
    await page.locator('#bookshelf').hover();
    const idle = await st('#toggle-filter');
    expect(idle).toContain('false');
    for (const [btn, pop] of [['#toggle-search', '#search-popover'], ['#toggle-filter', '#filter-popover'], ['#toggle-display', '#display-popover']]) {
        await page.locator(btn).click();
        await expect(page.locator(pop)).toBeVisible();
        await expect.poll(() => st(btn)).toBe('true|rgb(238, 240, 255)|rgb(61, 82, 255)');
        await expect(page.locator('#bookshelf-toolbar [aria-expanded="true"]')).toHaveCount(1); // 別の面を開くと、前のは閉じた形へ
        expect(await page.locator(btn).evaluate((e) => getComputedStyle(e, '::after').content)).toBe('none'); // 効いている印 (点) は付かない
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#bookshelf-toolbar [aria-expanded="true"]')).toHaveCount(0);
    await page.locator('#toggle-filter').click();
    await page.locator('#current-bookshelf-title').click(); // 外を押して閉じる
    await expect(page.locator('#toggle-filter')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#toggle-filter').click();
    await page.locator('#filter-items-open').click(); // 設定へ移って閉じる
    await expect(page.locator('#toggle-filter')).toHaveAttribute('aria-expanded', 'false');
});

test('12月31日に「過去1年」を押すと、同じ期間の「今年」でなく押した方に印が付き、帯の札も同じ字になる', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 31, 12));
    await boot(page, 390);
    await openPanel(page);
    await row(page, 'acquired').click();
    const on = sec(page, 'acquired').locator('[aria-checked="true"]');
    await sec(page, 'acquired').locator('[data-preset="past-year"]').click();
    await expect(on).toHaveText('過去1年');
    await expect(page.locator('#shelf-cond-tags')).toContainText('購入日 過去1年');
    await expect(sec(page, 'acquired').locator('[data-filter-range-label]')).toHaveText('2026/1/1〜2026/12/31');
    await sec(page, 'acquired').locator('[data-preset="this-year"]').click();
    await expect(on).toHaveText('今年');
    await sec(page, 'acquired').locator('[data-preset="this-year"]').click();
    await expect(on).toHaveCount(0);
});

for (const width of [320, 1280]) {
    test(`幅${width}：検索の欄は「この本棚の本を検索」。字が在る間だけ × が出て、押すと消えて欄に残る`, async ({ page }) => {
        await boot(page, width);
        await page.locator('#toggle-search').click();
        const input = page.getByPlaceholder('この本棚の本を検索');
        const x = page.getByRole('button', { name: '検索の語を消去' });
        await expect(input).toBeFocused();
        const p = await box(page.locator('#search-popover'));
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.right).toBeLessThanOrEqual(width);
        await expect(x).toBeHidden();
        await input.fill('見本の本 7');
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
        await expect(x).toBeVisible();
        await x.click();
        await expect(input).toHaveValue('');
        await expect(input).toBeFocused();
        await expect(x).toBeHidden();
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(30);
        await expect(page.locator('#shelf-cond')).toBeHidden();
    });
}

test('本の詳細を開いたまま絞り込みの面を開くと、Esc 1回では面だけが閉じ、詳細は残る', async ({ page }) => {
    await boot(page, 1280);
    await page.locator('#bookshelf .book-item').first().click();
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await openPanel(page);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
});
