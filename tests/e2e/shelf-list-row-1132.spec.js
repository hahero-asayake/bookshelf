// イシュー#1132: リスト表示の行・カスタム順のつまみ・長い題の巻の字 (設計書24 K-5 の目51・候81・目7)。
// chromium と webkit (iPhone 相当) の両方で流す。値 (余白8・表紙45×60・行78) は確定した物。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';

const LONG = '引っ越しの前の夜に段ボールの間に座って読み返した海と港と灯台が出てくる物語';
const NAMES = '見本 長い名前の書き手・見本 とても長い名前の翻訳者・見本 監修者';
// 0: 長い題と札2つ・1: 長い題と札1つ・2: 長い題とメモ・3〜: 短い題
const books = Array.from({ length: 60 }, (_, i) => ({
    asin: `B0LR${String(i).padStart(6, '0')}`,
    title: i === 0 ? `${LONG}（上）` : i === 1 ? `${LONG}（下）` : i === 2 ? `${LONG} 第3巻 (見本文庫)` : `見本の本 ${i}`,
    authors: i < 3 ? NAMES : `著者 ${i % 7}`,
    ...(i === 0 ? { originType: 'Ku', statusFromPlatformSearch: 'Revoked' } : i === 1 ? { originType: 'Prime' } : {}),
    acquiredTime: 1700000000000 - i * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const asinOf = (i) => books[i].asin;
const plain = books.map((b, i) => (i < 3 ? { ...b, title: `見本の短い本 ${i}`, authors: '著者', originType: undefined, statusFromPlatformSearch: undefined } : b));

async function boot(page, { width = 390, height = 844, list = books, memo = true, view = 'list', order = 'custom' } = {}) {
    await page.setViewportSize({ width, height });
    await bootWithPluginStore(page, { books: list, files: {
        'private/notes.json': JSON.stringify({ notes: memo ? { [asinOf(2)]: { memo: '見本のメモ。' } } : {} }),
    } });
    await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
    await expect(cards(page).first()).toBeVisible();
    await setShow(page, { view, order });
}
const cards = (page) => page.locator('#bookshelf > .book-item');
const card = (page, i) => page.locator(`#bookshelf > .book-item[data-asin="${asinOf(i)}"]`);
// 「表示」の面から、表示形式と並び順を選ぶ
async function setShow(page, { view, order }) {
    await page.locator('#toggle-display').click();
    await expect(page.locator('#display-popover')).toBeVisible();
    if (order) await page.locator('#sort-order').selectOption(order);
    if (view) await page.locator(`#view-seg [data-view="${view}"]`).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#display-popover')).toBeHidden();
    if (view) await expect(page.locator('#bookshelf')).toHaveClass(new RegExp(`view-${view}\\b`));
    await settle(page);
}
const settle = async (page) => {
    await expect(page.locator('.status-checking')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.animationName === 'fadeInUp' && a.playState === 'running').length)).toBe(0);
    // 表示を替えた最初のコマは、見えている行も見積もりの高さ (メモ付きの行も78) で並び、次のコマで本当の高さになる。
    // 測ってから押すまでの間に行がずれないように、並びが5コマ続けて同じになるまで待つ
    await page.evaluate(async () => {
        const tops = () => [...document.querySelectorAll('#bookshelf > .book-item')].slice(0, 12).map((e) => e.getBoundingClientRect().top).join();
        for (let same = 0, last = '', n = 0; same < 5 && n < 300; n++) {
            await new Promise((r) => requestAnimationFrame(r));
            const now = tops();
            same = now === last ? same + 1 : 0;
            last = now;
        }
    });
};
const rowOf = (page, i) => card(page, i).evaluate((el) => {
    const r = (s) => { const e = el.querySelector(s); if (!e) return null; const q = e.getBoundingClientRect(); return { l: q.left, r: q.right, t: q.top, b: q.bottom, w: q.width, h: q.height }; };
    const q = el.getBoundingClientRect();
    return { row: { l: q.left, r: q.right, t: q.top, b: q.bottom, h: q.height }, cover: r('.book-cover-container'), title: r('.book-title'), author: r('.book-author'),
        stars: r('.book-info > .book-rating'), badges: r('.book-badges'), memo: r('.book-info > .book-memo'), handle: r('.drag-handle'), info: r('.book-info'),
        authorCut: ((e) => !!e && (e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight + 1))(el.querySelector('.book-author')), // 著者が「…」で切れている
        over: document.documentElement.scrollWidth - window.innerWidth };
});
const mid = (q) => ({ x: (q.l + q.r) / 2, y: (q.t + q.b) / 2 });

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test(`リスト表示は1画面に8冊 (${width}×${height})。行は78・表紙は45×60で、まだ見ていない行の見積もりも同じ高さ`, async ({ page }) => {
        await boot(page, { width, height, list: plain, memo: false });
        const m = await page.evaluate(() => {
            const top = document.querySelector('.bookshelf-view-header').getBoundingClientRect().bottom;
            const nav = document.querySelector('#mobile-bottom-nav');
            const bottom = nav && nav.getClientRects().length ? nav.getBoundingClientRect().top : window.innerHeight;
            const all = [...document.querySelectorAll('#bookshelf > .book-item')].map((e) => e.getBoundingClientRect());
            return { n: all.filter((q) => q.top >= top && q.bottom <= bottom).length, first: all[0].height, far: all[55].height };
        });
        expect(m.n).toBe(8);
        expect(m.first).toBeCloseTo(78, 0);
        expect(m.far).toBeCloseTo(78, 0);
        const r = await rowOf(page, 0);
        expect([r.cover.w, r.cover.h]).toEqual([45, 60]);
    });
}

for (const [width, height] of [[320, 568], [390, 844], [920, 800], [1280, 800]]) {
    test(`長い題・長い著者名・札・メモでも重ならず、横にはみ出さない (幅${width})`, async ({ page }) => {
        await boot(page, { width, height });
        for (const i of [0, 1, 2]) {
            await card(page, i).scrollIntoViewIfNeeded();
            const r = await rowOf(page, i);
            const at = `${i}冊目 ${JSON.stringify(r)}`;
            expect(r.over, at).toBeLessThanOrEqual(0);
            // 題は全幅の1行。次の行に 著者→星
            expect(r.title.w, at).toBeGreaterThan(r.info.w - 17);
            expect(r.title.h, at).toBeLessThan(24);
            expect(r.author.t, at).toBeGreaterThanOrEqual(r.title.b);
            expect(Math.abs(mid(r.author).y - mid(r.stars).y), at).toBeLessThan(2);
            expect(r.author.r, at).toBeLessThanOrEqual(r.stars.l);
            expect(r.author.w, at).toBeGreaterThan(48); // 著者の名前が読める幅が残る
            // 著者が切れている行では、行の右に使っていない幅を残さない (札の字の幅は書体で変わるので、幅の数だけでは見つからない・イシュー#1231)
            const end = Math.max(r.stars.r, r.badges && r.badges.t < r.stars.b - 1 ? r.badges.r : 0);
            if (r.authorCut) expect(r.title.r - end, `行の右の余り ${at}`).toBeLessThan(1);
            for (const k of ['title', 'stars', 'badges', 'memo']) if (r[k]) expect(r[k].r, `${k} ${at}`).toBeLessThanOrEqual(r.row.r);
            if (i < 2) {
                const below = r.badges.t >= r.stars.b - 1;
                expect(below || (r.stars.r <= r.badges.l && Math.abs(mid(r.badges).y - mid(r.stars).y) < 2), at).toBe(true);
                // 札を次の行へ送るのは、著者の幅が足りない時だけ
                expect(below, at).toBe(i === 0 ? width !== 1280 : width === 320);
                if (below) expect(r.badges.l, at).toBeCloseTo(r.author.l, 0);
            } else {
                expect(r.memo.t, at).toBeGreaterThanOrEqual(r.stars.b);
                expect(r.memo.w, at).toBeCloseTo(r.title.w, 0);
            }
        }
    });
}

test('幅を少しずつ変えても、著者の名前が読める幅が残る (イシュー#1231)', async ({ page }) => {
    await boot(page);
    // ★を詰める境 (300)・札を次の行へ送る境 (344) のすぐ上が、いちばん狭い
    for (const width of [320, 329, 330, 335, 360, 369, 372, 373, 374, 375, 380, 390]) {
        await page.setViewportSize({ width, height: 844 });
        for (const i of [0, 1, 2]) await expect.poll(async () => (await rowOf(page, i)).author.w, { message: `幅${width} ${i}冊目の著者` }).toBeGreaterThan(48);
    }
});

test('390で開いてから320へ狭めても、行と星が画面の中に収まる', async ({ page }) => {
    await boot(page);
    await page.setViewportSize({ width: 320, height: 844 });
    for (const i of [0, 1, 2]) {
        await expect.poll(async () => (await rowOf(page, i)).row.r).toBeLessThanOrEqual(320);
        const r = await rowOf(page, i);
        expect(r.stars.r).toBeLessThanOrEqual(r.row.r);
        expect(r.over).toBeLessThanOrEqual(0);
    }
});

test.describe('つまみ', () => {
    for (const view of ['covers', 'images', 'list']) {
        test(`カスタム順の間はいつも見え、ほかの順では見えず、その場所を押すと詳細が開く (${view})`, async ({ page }) => {
            await boot(page, { view });
            await page.mouse.move(0, 0);
            for (const i of [3, 4, 5]) await expect(card(page, i).locator('.drag-handle')).toBeVisible();
            const r = await rowOf(page, 3);
            const p = mid(r.handle);
            if (view === 'list') {
                expect(r.handle.l).toBeGreaterThanOrEqual(r.cover.r);
                expect(r.handle.r).toBeLessThanOrEqual(r.title.l);
                expect([r.handle.w, r.handle.h]).toEqual([24, 60]);
            }
            // 押しただけでは詳細を開かない
            await page.mouse.click(p.x, p.y);
            await page.waitForTimeout(300);
            await expect(page).not.toHaveURL(/#book\//);

            await setShow(page, { order: 'acquiredTime' });
            await expect(card(page, 3).locator('.drag-handle')).toBeHidden();
            const q = mid((await rowOf(page, 3)).handle);
            await page.mouse.click(q.x, q.y);
            await expect(page).toHaveURL(new RegExp(`${asinOf(3)}$`));
        });
    }

    test('選択モードの間は、どの表示でもつまみを出さない', async ({ page }) => {
        await boot(page, { view: 'covers' });
        for (const view of ['covers', 'images', 'list']) {
            await setShow(page, { view });
            await expect(card(page, 3).locator('.drag-handle')).toBeVisible();
            await page.locator('#toggle-select-mode').click();
            await expect(page.locator('body')).toHaveClass(/select-mode/);
            await expect(page.locator('#bookshelf .drag-handle:visible')).toHaveCount(0);
            await page.locator('#toggle-select-mode').click();
            await expect(page.locator('body')).not.toHaveClass(/select-mode/);
        }
    });

    test('リストで、つまみのすぐ隣の表紙と題を押すと詳細が開く', async ({ page }) => {
        await boot(page);
        for (const side of ['cover', 'title']) {
            const r = await rowOf(page, 3);
            const p = side === 'cover' ? { x: r.cover.r - 3, y: mid(r.cover).y } : { x: r.title.l + 3, y: mid(r.title).y };
            await page.mouse.click(p.x, p.y);
            await expect(page).toHaveURL(new RegExp(`${asinOf(3)}$`));
            await page.goBack();
            await expect(page).not.toHaveURL(new RegExp(`${asinOf(3)}$`));
            await settle(page);
        }
    });

    test.describe('指', () => {
        test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
        for (const view of ['covers', 'images', 'list']) {
            test(`指でつまみを運ぶと並びが変わり、詳細は開かない (${view})`, async ({ page, browserName }) => {
                await boot(page, { view });
                const order = () => cards(page).evaluateAll((els) => els.slice(0, 8).map((e) => e.dataset.asin));
                const before = await order();
                const from = mid((await rowOf(page, 3)).handle);
                const to = mid((await rowOf(page, 0)).cover);
                if (browserName === 'chromium') { // 本物のタッチの道
                    const cdp = await page.context().newCDPSession(page);
                    const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] });
                    await send('touchStart', from);
                    for (let k = 1; k <= 6; k++) await send('touchMove', { x: from.x + (to.x - from.x) * k / 6, y: from.y + (to.y - from.y) * k / 6 });
                    await send('touchEnd');
                } else { // WebKit には CDP が無い。指の PointerEvent を、押した所の要素へ送る
                    await page.evaluate(([a, b]) => {
                        const h = document.elementFromPoint(a.x, a.y).closest('.drag-handle');
                        h.setPointerCapture = () => {};
                        const ev = (t, p) => h.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: p.x, clientY: p.y }));
                        ev('pointerdown', a);
                        for (let k = 1; k <= 6; k++) ev('pointermove', { x: a.x + (b.x - a.x) * k / 6, y: a.y + (b.y - a.y) * k / 6 });
                        ev('pointerup', b);
                    }, [from, to]);
                }
                await expect.poll(order).not.toEqual(before);
                expect((await order()).indexOf(asinOf(3))).toBeLessThan(2);
                await expect(page).not.toHaveURL(/#book\//);
            });
        }
    });
});

test.describe('長い題の巻の字', () => {
    // 巻の字が、題の箱の最後の行の右に見えているか
    const tail = (loc) => loc.evaluate((el) => {
        const t = el.querySelector('.vol-tail');
        const b = el.getBoundingClientRect();
        const q = t && t.getClientRects().length ? t.getBoundingClientRect() : null;
        // 題の字が見えている行 (上・右の端)。巻の字だけが残って題が消えていないかを見る
        const r = document.createRange();
        r.selectNodeContents(el.lastChild);
        const rows = [...r.getClientRects()].filter((c) => c.width > 1 && c.top >= b.top - 2 && c.bottom <= b.bottom + 2);
        const lastTop = Math.max(...rows.map((c) => c.top));
        return { cut: el.classList.contains('vol-cut'), rows: new Set(rows.map((c) => Math.round(c.top))).size, head: rows.length ? rows[0].top - b.top : null,
            gap: q && q.left - Math.max(...rows.filter((c) => c.top > lastTop - 2).map((c) => c.right)), em: parseFloat(getComputedStyle(el).fontSize), text: el.textContent, h: b.height, lh: parseFloat(getComputedStyle(el).lineHeight),
            vol: q && { text: t.dataset.vol, inside: q.right <= b.right + 0.5 && q.bottom <= b.bottom + 1 && q.top >= b.top - 1, last: b.bottom - q.bottom < 3, w: q.width } };
    });
    async function expectTail(loc, vol, lines) {
        await expect.poll(async () => (await tail(loc)).cut).toBe(true);
        const m = await tail(loc);
        expect(m.vol, JSON.stringify(m)).toMatchObject({ text: vol, inside: true, last: true });
        expect(m.vol.w).toBeGreaterThan(8);
        // 題は1行目の頭から出て、決めた行数を使い切り、最後の行は巻の字のすぐ左まで続く (重ならない)
        expect(m.head, JSON.stringify(m)).toBeLessThan(4);
        expect(m.rows, JSON.stringify(m)).toBe(lines);
        expect(m.gap, JSON.stringify(m)).toBeGreaterThanOrEqual(-0.5);
        expect(m.gap, JSON.stringify(m)).toBeLessThan(m.em * 2);
        expect(m.h, JSON.stringify(m)).toBeLessThanOrEqual(m.lh * lines + 1);
    }

    for (const [width, height] of [[390, 844], [1280, 800]]) {
        test(`⌘K で、同じシリーズの（上）と（下）を見分けられる (幅${width})`, async ({ page }) => {
            await boot(page, { width, height });
            await page.keyboard.press('Control+k');
            await page.locator('#cmdk-input').fill('引っ越し');
            const rows = page.locator('#cmdk-results .cmdk-book .cmdk-item-title');
            await expect(rows).toHaveCount(3);
            const seen = [];
            for (let i = 0; i < 3; i++) {
                const m = await tail(rows.nth(i));
                expect(m.h, JSON.stringify(m)).toBeLessThanOrEqual(m.lh * 2 + 1);
                if (width === 390) await expectTail(rows.nth(i), ['（上）', '（下）', '第3巻'][i], 2);
                else expect(m.cut).toBe(false); // 2行に全部入る
                seen.push(m.text);
            }
            expect(seen).toEqual(books.slice(0, 3).map((b) => b.title));
        });
    }

    test('表紙は2行・リストは1行で切れ、巻の字が最後の行に残る。短い題は変えない', async ({ page }) => {
        await boot(page, { view: 'covers' });
        for (const [view, lines] of [['covers', 2], ['list', 1]]) {
            if (view === 'list') await setShow(page, { view });
            await expectTail(card(page, 0).locator('.book-title'), '（上）', lines);
            await expectTail(card(page, 1).locator('.book-title'), '（下）', lines);
            const s = await tail(card(page, 3).locator('.book-title'));
            expect(s.cut).toBe(false);
            expect(s.vol).toBeNull();
        }
    });

    // 題の箱は 1280 で600px・390 で250px。字の幅は環境の書体で変わる (LONG の40字は585〜648px) ので、
    // 書体が違っても 1280 では1行に入り、390 では入らない長さの題を使う (この29字は、確かめた4つの環境で428〜469px)
    test('画面の幅を変えると測り直す', async ({ page }) => {
        const title = '港の灯台から海を見て暮らした家族の長い物語を読み返す（下）';
        await boot(page, { width: 1280, height: 800, list: books.map((b, i) => (i === 1 ? { ...b, title } : b)) });
        const t = card(page, 1).locator('.book-title');
        await expect.poll(async () => (await tail(t)).cut, { message: '1280 では題が1行に入る' }).toBe(false);
        await page.setViewportSize({ width: 390, height: 844 });
        await expectTail(t, '（下）', 1);
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect.poll(async () => (await tail(t)).cut, { message: '1280 へ戻すと、題が元の形に戻る' }).toBe(false);
    });

    test('題は読み上げで1回だけ読まれる', async ({ page }) => {
        await boot(page);
        await expectTail(card(page, 1).locator('.book-title'), '（下）', 1);
        const count = (s, w) => s.split(w).length - 1;
        expect(count(await card(page, 1).locator('.book-info').ariaSnapshot(), '（下）')).toBe(1);
        expect(count(await card(page, 1).getAttribute('aria-label'), '（下）')).toBe(1);
        await page.keyboard.press('Control+k');
        await page.locator('#cmdk-input').fill('引っ越し');
        const row = page.locator('#cmdk-results .cmdk-book').nth(1);
        await expectTail(row.locator('.cmdk-item-title'), '（下）', 2);
        expect(count(await row.ariaSnapshot(), '（下）')).toBe(1);
    });
});
