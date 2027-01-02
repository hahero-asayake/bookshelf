// イシュー#1127: 本棚の、効いている条件の帯と検索のそろえ方 (設計書24 K-3・ADR-270)。chromium と webkit (iPhone 相当) の両方で流す。
//   位置   … 帯の出し入れで見ていた本が動かない・全部外したら効かせる前の位置へ戻る・人が動かしたら戻すのをやめる
//   収まり … 幅320・390・1280 × 条件1つ・4つ・入りきらない数で、高さ45・左右の切れ0
//   解除   … × はその条件だけ・［すべて解除］は検索まで・シリーズまとめだけの時は帯が出ない
//   検索   … 空白と全角・半角を区別しない
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';

const asin = (i) => `B0FB${String(i).padStart(6, '0')}`;
// 本の高さがそろわないように、題の長さとひとことの有無を変える (高さの見積もりと本当の高さの差が出る並び)
const makeBooks = (n) => Array.from({ length: n }, (_, i) => ({
    asin: asin(i), title: i % 3 ? `見本の本 ${i}` : `見本の本 ${i} とても長い題が付いていて2行になる本`,
    authors: i % 10 === 4 && i < 60 ? '霧島 透' : `著者 ${i % 17}`,
    acquiredTime: new Date(2025, 0, 1).getTime() + (n - i) * 1000, readStatus: 'UNKNOWN', productImage: '',
    source: i % 5 ? 'fixture' : 'manual_add', addedDate: 1700000000000,
}));
const makeNotes = (books) => Object.fromEntries(books.map((b, i) => [b.asin, {
    ...(i % 4 === 1 ? { memo: '夜の場面がよい。'.repeat(1 + (i % 5)) } : {}), ...(i % 2 ? { rating: 1 + (i % 5) } : {}),
}]));

async function boot(page, { width, n = 60, noAnchor = false }) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const books = makeBooks(n);
    await bootWithPluginStore(page, { books, files: {
        'private/notes.json': JSON.stringify({ notes: makeNotes(books) }),
        'private/bookshelves.json': JSON.stringify({ bookshelves: [
            { internalId: 'fball001', slug: 'all', name: 'すべて', isSpecial: true }, { internalId: 'fb1127s1', slug: 'shelf-a', name: '見本の本棚' }] }),
        'private/bookshelves/shelf-a.json': JSON.stringify({ books: books.slice(0, 40).map((b) => b.asin) }),
    } });
    // ブラウザの自動の位置合わせを切る (Safari は 27 から有る。26 までと同じ形)
    if (noAnchor) await page.addStyleTag({ content: '#view-bookshelf, #view-bookshelf * { overflow-anchor: none !important; }' });
    await openShelf(page, 'すべて');
    await expect(cards(page)).toHaveCount(n);
    return errors;
}
async function openShelf(page, name) {
    if (page.viewportSize().width < 700) await page.locator('[data-mobile-nav="shelves"]').click();
    await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: name }).first().click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    // 引き出しが画面の外へ出切るまで待つ (滑っている間は帯の上に重なる)
    if (page.viewportSize().width < 700) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
}
const cards = (page) => page.locator('#bookshelf .book-item');
const band = (page) => page.locator('#shelf-cond');
const tags = (page) => page.locator('#shelf-cond .sc-tag');
const count = (page) => page.locator('#shelf-cond-count');
const clearAll = (page) => page.locator('#shelf-cond .sc-all');

async function search(page, text) {
    const input = page.locator('#search-input');
    if (!(await input.isVisible())) await page.locator('#toggle-search').click();
    await input.fill(text);
}
async function closePopovers(page) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.bookshelf-toolbar .popover:visible')).toHaveCount(0);
}
async function pick(page, item, value) {
    const sec = page.locator(`#filter-popover [data-filter-item="${item}"]`);
    if (!(await sec.evaluate((d) => d.open))) await sec.locator(':scope > summary').click();
    await sec.locator(`.rseg[data-value="${value}"], .rseg[data-kindle="${value}"], .rseg[data-preset="${value}"]`).click();
}
// 効かせる順に並べた条件。先頭から n 個を画面の操作で効かせる
const CONDS = [
    (page) => search(page, '見本'),
    (page) => page.locator('#rating-seg .rseg[data-rating="4"]').click(),
    (page) => pick(page, 'read', 'unread'),
    (page) => pick(page, 'memo', 'none'),
    (page) => pick(page, 'source', 'kindle'),
    (page) => pick(page, 'kindle', 'purchase'),
    (page) => pick(page, 'shelf', 'none'),
];
async function applyConds(page, n) {
    await CONDS[0](page);
    if (n > 1) { await closePopovers(page); await page.locator('#toggle-filter').click(); }
    for (const f of CONDS.slice(1, n)) await f(page);
    await closePopovers(page);
}

// 途中まで送り、描き終わるのを待つ
async function scrollTo(page, top) {
    await page.evaluate((t) => { document.getElementById('view-bookshelf').scrollTop = t; }, top);
    await settled(page);
}
// 本の出てくる動きと、位置の合わせ直しが終わるまで待つ
const settled = (page) => page.evaluate(async () => {
    const sc = document.getElementById('view-bookshelf');
    const moving = () => document.getElementById('bookshelf').getAnimations({ subtree: true }).some((a) => a.playState === 'running');
    let still = 0, last = null;
    for (let i = 0; i < 300 && still < 25; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = `${sc.scrollTop}/${sc.scrollHeight}/${sc.style.overflowAnchor}`;
        still = now === last && !sc.style.overflowAnchor && !moving() ? still + 1 : 0;
        last = now;
    }
});
// 頭のすぐ下に見えている本と、その画面の中の高さ
const firstBook = (page) => page.evaluate(() => {
    const base = document.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom;
    const el = [...document.querySelectorAll('#bookshelf .book-item')].find((e) => e.getBoundingClientRect().bottom > base + 1);
    return { asin: el.dataset.asin, y: el.getBoundingClientRect().top };
});
const yOf = (page, a) => page.evaluate((x) => document.querySelector(`#bookshelf .book-item[data-asin="${x}"]`).getBoundingClientRect().top, a);
const near = (a, b) => expect(Math.abs(a - b), `${a} と ${b} の差`).toBeLessThanOrEqual(0.5);

for (const width of [390, 1280]) {
    for (const noAnchor of [false, true]) {
        test(`幅${width}・${noAnchor ? '自動の位置合わせを切る' : 'そのまま'}：帯の出し入れで本が動かず、全部外すと元の位置へ戻る`, async ({ page }) => {
            const errors = await boot(page, { width, noAnchor });
            for (const top of [700, 1700]) {
                // 全部の本に当たる検索＝一覧は同じまま、帯だけが出入りする
                await scrollTo(page, top);
                await page.locator('#toggle-search').click();
                const before = await firstBook(page);
                await search(page, '見本');
                await expect(band(page)).toBeVisible();
                await settled(page);
                near(await yOf(page, before.asin), before.y);
                await search(page, '');
                await expect(band(page)).toBeHidden();
                await settled(page);
                near(await yOf(page, before.asin), before.y);
                // 6冊まで絞ってから外す＝一覧が作り直される
                await search(page, '霧島');
                await expect(cards(page)).toHaveCount(6);
                await settled(page);
                await closePopovers(page);
                await clearAll(page).click();
                await expect(cards(page)).toHaveCount(60);
                await settled(page);
                near(await yOf(page, before.asin), before.y);
            }
            expect(errors).toEqual([]);
        });
    }
}

test('一番上で帯を出し入れすると、一番上のまま', async ({ page }) => {
    await boot(page, { width: 390 });
    const top = () => page.evaluate(() => document.getElementById('view-bookshelf').scrollTop);
    await search(page, '霧島');
    await expect(cards(page)).toHaveCount(6);
    expect(await top()).toBe(0);
    await search(page, '');
    await settled(page);
    expect(await top()).toBe(0);
});

test('900冊：下の方まで送ってから絞り、全部外すと元の本へ戻る', async ({ page }, info) => {
    test.setTimeout(90_000);
    await boot(page, { width: 390, n: 900, noAnchor: true });
    await scrollTo(page, 60_000);
    const before = await firstBook(page);
    await search(page, '霧島');
    await expect(cards(page)).toHaveCount(6);
    await settled(page);
    await closePopovers(page);
    // 押してから、位置の合わせ直しが終わるまで
    const ms = await page.evaluate(async () => {
        const sc = document.getElementById('view-bookshelf');
        const t0 = performance.now();
        document.querySelector('#shelf-cond .sc-all').click();
        const sync = performance.now() - t0;
        while (sc.style.overflowAnchor) await new Promise((r) => requestAnimationFrame(r));
        return { sync: Math.round(sync), all: Math.round(performance.now() - t0) };
    });
    info.annotations.push({ type: '戻るまでの時間', description: JSON.stringify(ms) });
    await expect(cards(page)).toHaveCount(900);
    await settled(page);
    near(await yOf(page, before.asin), before.y);
});

// 1700 まで送って6冊に絞り、［すべて解除］を押せる所まで進める。絞る直前に見えていた本 (アプリが覚える位置と同じ時) を返す。
// 先に測っておいた値と比べない＝送った後に 1px 動く回が在り、送り直すと測った時と位置が変わる
async function narrowed(page, top = 1700) {
    await scrollTo(page, top);
    const seen = await firstBook(page);
    await search(page, '霧島');
    await expect(cards(page)).toHaveCount(6);
    await settled(page);
    await closePopovers(page);
    return seen;
}

// 送った数 (scrollTop) でなく、送った先に見えている本の画面の上の位置で見る (イシュー#1130)。
// 本が出てくる動きの途中で自動の位置合わせを戻すと、WebKit が動きの分を並びのずれと読み違えて、送った先から動かしていた。
// 今は描き直した本に動きが付かない (イシュー#1132)。動いている本が0な事と、送った先から動かない事の両方を見る。
// after ＝ 何コマ経ってから送るか。14 は、位置の合わせ直し (6コマ続けて同じなら終わり) が済んだ後
for (const n of [60, 900]) {
    for (const [name, after] of [['すぐ', 1], ['少し経ってから', 14]]) {
        test(`${n}冊：全部外した直後に人が送る・触る・押す・打つと、合わせ直しをやめて送った先から動かない（${name}）`, async ({ page }) => {
            test.setTimeout(90_000);
            await boot(page, { width: 390, n });
            for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
                await narrowed(page);
                const r = await page.evaluate(async ({ type, after }) => {
                    const sc = document.getElementById('view-bookshelf'), list = document.getElementById('bookshelf');
                    const frame = () => new Promise((ok) => requestAnimationFrame(ok));
                    document.querySelector('#shelf-cond .sc-all').click();
                    const begun = sc.style.overflowAnchor;
                    for (let i = 0; i < after; i++) await frame();
                    const anims = list.getAnimations({ subtree: true }).filter((a) => a.animationName === 'fadeInUp').length;
                    sc.dispatchEvent(new Event(type, { bubbles: true }));
                    const now = sc.style.overflowAnchor;
                    sc.scrollTop = 300; // 人が送った先
                    const base = document.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom;
                    const el = [...list.children].find((e) => e.getBoundingClientRect().bottom > base + 1);
                    const y = el.getBoundingClientRect().top;
                    let moved = Math.abs(sc.scrollTop - 300);
                    for (let i = 0; i < 30; i++) { await frame(); moved = Math.max(moved, Math.abs(el.getBoundingClientRect().top - y)); }
                    return { begun, anims, now, moved };
                }, { type, after });
                expect.soft([r.begun, r.anims, r.now], `${type}: 外した直後の overflow-anchor・動いている本・合図の直後の overflow-anchor`).toEqual(['none', 0, '']);
                expect.soft(r.moved, `${type}: 送った先の本が画面の上で動いた px`).toBeLessThanOrEqual(0.5);
            }
        });
    }
}

test('戻した後の見張りは、戻す本が無い・消えた・一番上の時でも残らない', async ({ page }) => {
    await boot(page, { width: 390 });
    await page.evaluate(() => window.bookshelf.pluginAPI.forPlugin('test-hide').registerBookFilter((books) => books.filter((b) => b.asin !== window.__hide)));
    await scrollTo(page, 1700);
    const base = (await firstBook(page)).asin;
    for (const [kind, top] of [['そのまま', 1700], ['本が無い', 1700], ['先頭', 0], ['打つ', 1700], ['要素が消えた', 1700]]) {
        await narrowed(page, top);
        const r = await page.evaluate(async ({ k, base }) => {
            const sc = document.getElementById('view-bookshelf'), frame = () => new Promise((ok) => requestAnimationFrame(ok));
            window.__hide = k === '本が無い' ? base : null; // 覚えた本だけが、戻る時に一覧から無くなっている
            document.querySelector('#shelf-cond .sc-all').click();
            const during = sc.style.overflowAnchor;
            await frame();
            if (k === '要素が消えた') document.getElementById('bookshelf').replaceChildren();
            if (k === '打つ') sc.dispatchEvent(new Event('keydown', { bubbles: true }));
            let frames = 0;
            for (; sc.style.overflowAnchor && frames < 200; frames++) await frame();
            window.__hide = null;
            return { during, frames };
        }, { k: kind, base });
        expect(r.during, kind).toBe('none');
        if (kind === '打つ') expect(r.frames, kind).toBe(0);
        else expect(r.frames, kind).toBeLessThanOrEqual(45); // 合わせ直しの上限は40コマ
    }
});

test('全部外した直後に、本の下端の近くを押しても、隣でなく押した本が開く', async ({ page, hasTouch }) => {
    await boot(page, { width: 390 });
    await scrollTo(page, 1700);
    // 左の端から16の所を押す。表紙の下の端の右側は★で、押すと詳細でなく★が付く (イシュー#1215 で★の押せる範囲が広がった)。
    // 位置を合わせ直す前の並びでは、同じ高さに表紙の下の端が来る (イシュー#1231)
    const { x, y } = await page.evaluate(() => {
        const q = [...document.querySelectorAll('#bookshelf .book-item')].map((e) => e.getBoundingClientRect())
            .find((r) => r.left < 90 && r.right > 90 && r.bottom > 250 && r.bottom < 640);
        return { x: q.left + 16, y: q.bottom - 12 };
    });
    await narrowed(page);
    await page.evaluate(() => {
        const at = (e) => e.target.closest?.('.book-item')?.dataset.asin || '本の外';
        document.querySelector('#shelf-cond .sc-all').click();
        window.addEventListener('pointerdown', (e) => { window.__press = { down: at(e), star: !!e.target.closest?.('.star') }; }, { capture: true, once: true });
        window.addEventListener('click', (e) => { window.__press.click = at(e); }, { capture: true, once: true });
    });
    if (hasTouch) await page.touchscreen.tap(x, y);
    else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r)); }); // 人は押してすぐには離さない
        await page.mouse.up();
    }
    await expect.poll(() => page.evaluate(() => window.__press?.click)).toBeTruthy();
    const press = await page.evaluate(() => window.__press);
    expect(press.down).not.toBe('本の外');
    expect(press.star, '★の上を押していない').toBe(false);
    expect(press.click).toBe(press.down);
    await expect(page.locator(`#book-detail-pane [data-asin="${press.down}"]`).first()).toBeAttached();
});

test('戻している途中で別の本棚へ移る・もう一度絞ると、合わせ直しは終わり、前の位置へ引き戻さない', async ({ page }) => {
    await boot(page, { width: 1280 });
    // 押す・打つの合図を出さずに移る (「戻る」や、ほかの所からの描き直しと同じ形)。移った後にアプリが送った量を書いた数を見る
    const leave = (what) => page.evaluate(async (w) => {
        const sc = document.getElementById('view-bookshelf'), frame = () => new Promise((ok) => requestAnimationFrame(ok));
        document.querySelector('#shelf-cond .sc-all').click();
        for (let i = 0; i < 2; i++) await frame();
        const during = sc.style.overflowAnchor;
        if (w === '本棚') [...document.querySelectorAll('#sidebar-bookshelf-tree .tree-node')].find((e) => e.textContent.includes('見本の本棚')).click();
        else { const i = document.getElementById('search-input'); i.value = '霧島'; i.dispatchEvent(new Event('input', { bubbles: true })); }
        while (document.querySelectorAll('#bookshelf .book-item').length === 60) await frame();
        const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
        let wrote = 0;
        Object.defineProperty(sc, 'scrollTop', { configurable: true, get: () => d.get.call(sc), set: (v) => { wrote++; d.set.call(sc, v); } });
        for (let i = 0; i < 30; i++) await frame();
        delete sc.scrollTop;
        return { during, wrote, left: sc.style.overflowAnchor };
    }, what);
    const before = await narrowed(page);
    expect(await leave('絞る')).toEqual({ during: 'none', wrote: 0, left: '' });
    await expect(cards(page)).toHaveCount(6);
    // 戻している途中でまた絞った時も、全部外せば初めの本へ戻る
    await clearAll(page).click();
    await expect(cards(page)).toHaveCount(60);
    await settled(page);
    // 戻る高さは整数で測るので、1px 未満の端数は残ることがある (見ていた本が同じかを見る)
    const back = await firstBook(page);
    expect(back.asin).toBe(before.asin);
    expect(Math.abs(back.y - before.y)).toBeLessThan(1);
    await narrowed(page);
    expect(await leave('本棚')).toEqual({ during: 'none', wrote: 0, left: '' });
    await expect(cards(page)).toHaveCount(40);
});

test('覚えた本が除外で無くなっていても、近い所へ戻って終わる', async ({ page }) => {
    const errors = await boot(page, { width: 1280 });
    await scrollTo(page, 1700);
    const before = await firstBook(page);
    const title = await page.locator(`#bookshelf .book-item[data-asin="${before.asin}"] .book-title`).first().textContent();
    await search(page, title.trim());
    await expect(cards(page).first()).toHaveAttribute('data-asin', before.asin);
    await closePopovers(page);
    await page.locator('#toggle-select-mode').click();
    await cards(page).first().click({ position: { x: 40, y: 60 } });
    await page.locator('#bulk-bar .sb-op', { hasText: 'すべての本から除外' }).click();
    await page.locator('.cfm-overlay button', { hasText: '除外' }).click();
    await expect(page.locator(`#bookshelf .book-item[data-asin="${before.asin}"]`)).toHaveCount(0);
    await clearAll(page).click();
    await expect(cards(page)).toHaveCount(59);
    await settled(page);
    const top = await page.evaluate(() => document.getElementById('view-bookshelf').scrollTop);
    expect(Math.abs(top - 1700)).toBeLessThan(120);
    expect(errors).toEqual([]);
});

test('別の本棚へ移ると条件は外れ、前の本棚の位置を持ち込まない', async ({ page }) => {
    await boot(page, { width: 1280 });
    await scrollTo(page, 1700);
    await search(page, '霧島');
    await settled(page);
    await closePopovers(page);
    await openShelf(page, '見本の本棚');
    await expect(cards(page)).toHaveCount(40);
    await expect(band(page)).toBeHidden();
    await settled(page);
    expect(await page.evaluate(() => document.getElementById('view-bookshelf').scrollTop)).toBe(0);
});

for (const width of [320, 390, 1280]) {
    test(`幅${width}：条件が1つ・4つ・入りきらない数でも、高さ45で左右が切れない`, async ({ page }) => {
        await boot(page, { width });
        for (const n of [1, 4, CONDS.length]) {
            await applyConds(page, n);
            const r = await page.evaluate(() => {
                const b = document.getElementById('shelf-cond').getBoundingClientRect();
                const parts = [...document.querySelectorAll('#shelf-cond .sc-count, #shelf-cond .sc-tag, #shelf-cond .sc-x, #shelf-cond .sc-more, #shelf-cond .sc-all')].map((e) => e.getBoundingClientRect());
                const box = document.getElementById('shelf-cond-tags').getBoundingClientRect();
                const inBox = [...document.querySelectorAll('#shelf-cond-tags > *')].map((e) => e.getBoundingClientRect());
                // 上に何も重ならず、左右の端まで押せるか (押せない時は、重なっている物を書き出す)
                const hit = [...document.querySelectorAll('#shelf-cond button')].flatMap((e) => {
                    const c = e.getBoundingClientRect();
                    return [c.left + 2, c.right - 2].map((x) => document.elementFromPoint(x, c.top + c.height / 2))
                        .filter((o) => !e.contains(o)).map((o) => `${e.className} の上に ${o ? o.outerHTML.slice(0, 80) : '何も無い'}`);
                });
                return { h: b.height, left: b.left, right: b.right, parts: parts.map((p) => [p.left, p.right]), box: [box.left, box.right],
                    inBox: inBox.map((p) => [p.left, p.right]), hit, small: parts.filter((p) => p.height && p.width < 24).length,
                    tags: document.querySelectorAll('#shelf-cond .sc-tag').length, more: document.querySelector('#shelf-cond .sc-more')?.textContent || '' };
            });
            const label = `条件${n}: ${JSON.stringify(r)}`;
            expect(r.h, label).toBe(45);
            for (const [l, rr] of r.parts) { expect(l, label).toBeGreaterThanOrEqual(r.left); expect(rr, label).toBeLessThanOrEqual(r.right); }
            for (const [l, rr] of r.inBox) { expect(l, label).toBeGreaterThanOrEqual(r.box[0] - 0.5); expect(rr, label).toBeLessThanOrEqual(r.box[1] + 0.5); }
            expect(r.right, label).toBeLessThanOrEqual(width);
            expect(r.left, label).toBeGreaterThanOrEqual(0);
            expect(r.hit, label).toEqual([]);
            expect(r.small, label).toBe(0);
            // 広い幅は4つまで並ぶ。入らない時は1つ目と「ほかN件」
            const all = n === 1 || (n === 4 && width === 1280);
            expect([r.tags, r.more], label).toEqual(all ? [n, ''] : [1, `ほか${n - 1}件`]);
            await clearAll(page).click();
            await expect(band(page)).toBeHidden();
        }
    });
}

test('1つ目の札が長い時は字だけを切り、×・ほかN件・すべて解除は見えたまま押せる', async ({ page }) => {
    await boot(page, { width: 320 });
    await search(page, '見本の本 とても長い題が付いていて2行になる本');
    await closePopovers(page);
    await page.locator('#toggle-filter').click();
    await page.locator('#rating-seg .rseg[data-rating="0"]').click();
    await closePopovers(page);
    const label = page.locator('#shelf-cond .sc-label');
    expect(await label.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
    await expect(label).toHaveAttribute('title', '検索「見本の本 とても長い題が付いていて2行になる本」');
    await expect(page.locator('#shelf-cond .sc-more')).toHaveText('ほか1件');
    await expect(clearAll(page)).toBeInViewport({ ratio: 1 });
    await page.locator('#shelf-cond .sc-more').click();
    await expect(page.locator('#filter-popover')).toBeVisible();
    await closePopovers(page);
    await page.locator('#shelf-cond .sc-x').click(); // 1つ目 (検索) だけ外れる
    await expect(tags(page)).toHaveText(['評価 未評価']);
});

test('× はその条件だけを外し、フォーカスは次の × へ。帯が消えたら元のボタンへ', async ({ page }) => {
    const errors = await boot(page, { width: 1280 });
    await expect(page.locator('#toggle-search')).not.toHaveClass(/has-active-filter/);
    await applyConds(page, 4);
    await expect(tags(page)).toHaveText(['検索「見本」', '評価 4', '読了・未読 未読', 'ひとこと・読書ノート なし']);
    await expect(page.locator('#toggle-search')).toHaveClass(/has-active-filter/);
    await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
    await expect(count(page)).toHaveText(`${await cards(page).count()}冊／60冊`);
    await page.getByRole('button', { name: '評価 4を解除' }).click();
    await expect(tags(page)).toHaveText(['検索「見本」', '読了・未読 未読', 'ひとこと・読書ノート なし']);
    await expect(page.getByRole('button', { name: '読了・未読 未読を解除' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(tags(page)).toHaveText(['検索「見本」', 'ひとこと・読書ノート なし']);
    await page.getByRole('button', { name: '検索「見本」を解除' }).click();
    await expect(tags(page)).toHaveText(['ひとこと・読書ノート なし']);
    await expect(page.locator('#toggle-search')).not.toHaveClass(/has-active-filter/);
    await expect(page.locator('#search-input')).toHaveValue('');
    await page.keyboard.press('Enter');
    await expect(band(page)).toBeHidden();
    await expect(page.locator('#toggle-filter')).toBeFocused();
    await expect(cards(page)).toHaveCount(60);
    expect(errors).toEqual([]);
});

test('［すべて解除］は、帯・絞り込みの面・0件の画面のどれでも検索まで外す', async ({ page }) => {
    await boot(page, { width: 1280 });
    const cleared = async () => {
        await expect(band(page)).toBeHidden();
        await expect(cards(page)).toHaveCount(60);
        await expect(page.locator('#search-input')).toHaveValue('');
        await expect(page.locator('#rating-seg .rseg.on')).toHaveCount(0);
    };
    await applyConds(page, 3);
    await clearAll(page).click();
    await cleared();
    await applyConds(page, 3);
    await page.locator('#toggle-filter').click();
    await page.locator('#filter-reset-all').click();
    await cleared();
    // 検索だけが効いている時も、面から外せる
    await closePopovers(page);
    await search(page, '見本');
    await closePopovers(page);
    await page.locator('#toggle-filter').click();
    await page.locator('#filter-reset-all').click();
    await cleared();
    await closePopovers(page);
    await applyConds(page, 2);
    await search(page, 'どの本にも無い字');
    await closePopovers(page);
    await page.locator('.bookshelf-empty button', { hasText: 'すべて解除' }).click();
    await cleared();
});

test('シリーズまとめのような表示の切り替えだけの時は帯を出さず、［すべて解除］でも切らない', async ({ page }) => {
    await boot(page, { width: 390 });
    await page.evaluate(() => {
        window.__grouping = true;
        const api = window.bookshelf.pluginAPI.forPlugin('test-grouping');
        api.registerBookFilter((books) => (window.__grouping ? books.filter((_, i) => i % 2 === 0) : books));
        api.registerActiveFilter({ isActive: () => window.__grouping, reset: () => { window.__grouping = false; } });
        return api.refreshUI();
    });
    await expect(cards(page)).toHaveCount(30);
    await expect(band(page)).toBeHidden();
    await search(page, '見本');
    await expect(count(page)).toHaveText('30冊／60冊'); // まとめた後の数
    await closePopovers(page);
    await clearAll(page).click();
    await expect(band(page)).toBeHidden();
    await expect(cards(page)).toHaveCount(30);
    expect(await page.evaluate(() => window.__grouping)).toBe(true);
});

test('著者名は、空白なし・全角の空白・半角の空白のどれで打っても同じ6冊。空白だけは検索なしと同じ', async ({ page }) => {
    await boot(page, { width: 390 });
    for (const q of ['霧島透', '霧島　透', '霧島 透']) {
        await search(page, q);
        await expect(cards(page)).toHaveCount(6);
        await expect(tags(page)).toHaveText([`検索「${q}」`]);
        await expect(count(page)).toHaveText('6冊／60冊');
    }
    await search(page, '　');
    await expect(cards(page)).toHaveCount(60);
    await expect(band(page)).toBeHidden();
});
