// ホームの置き方 案A (切り替え bookshelf.flag.homeLayoutOps・既定は入): 編集モードに入らずに、
// つまみからウィジェットを並べ替えられる事を、3つの幅で経路を通して確かめる。
// タッチは CDP の Input.dispatchTouchEvent (ブラウザのタッチ→ポインタの変換と、送り・引っぱって更新の
// 判定を通す) で送る。長押しは待たない (つまみは touch-action:none・6px 動いた所で始まる)。
import { test, expect } from './helpers/test-base.js';
import { mockSyncRouteAndMobileCompat } from './helpers/app-misc.js';

const BOOKS = [['B0FIX00001', '見本の本', '著者A']];
const library = {
    books: BOOKS.map(([asin, title, authors], i) => ({ asin, title, authors, acquiredTime: 1727000000000 + i, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1727000000000 })),
    metadata: { lastImportDate: 1727000000000, totalBooks: 1 },
};
const userData = {
    bookshelves: [
        { id: 'all', name: 'すべての本', books: [BOOKS[0][0]], isSpecial: true, internalId: 'all' },
        { id: 'novel', name: '小説', books: [BOOKS[0][0]], isSpecial: false, internalId: 'novel', parent: null },
    ],
    notes: {}, settings: {}, bookOrder: {}, stats: {}, version: 2,
};

async function bootApp(page, { flag } = {}) {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        if (/\[pluginLoader\] .+ 読み込み失敗/.test(msg.text())) return;
        errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.addInitScript(([u, l, f]) => {
        if (sessionStorage.getItem('hlo-booted')) {
            // 2回目以降の読み込み＝再読込が起きた印
            sessionStorage.setItem('hlo-reloads', String(Number(sessionStorage.getItem('hlo-reloads') || 0) + 1));
            return;
        }
        sessionStorage.setItem('hlo-booted', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        if (f !== null) localStorage.setItem('bookshelf.flag.homeLayoutOps', f);
        if (!('showDirectoryPicker' in window)) window.showDirectoryPicker = () => {};
    }, [JSON.stringify(userData), JSON.stringify(library), flag ?? null]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await mockSyncRouteAndMobileCompat(page);
    await page.waitForSelector('#dashboard-grid .dashboard-widget');
    // 900px 以下では起動の後に左の引き出しが開いていることがある (ホームの操作の前に閉じる)
    const vw = page.viewportSize().width;
    if (vw <= 900 && await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(vw - 8, 400); // 引き出しの外 (暗い幕) を押して閉じる
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
    // つまみの上で起きた pointercancel を数える (送りに取られてドラッグが切れた印)
    await page.evaluate(() => {
        window.__hloCancels = 0;
        document.addEventListener('pointercancel', () => { window.__hloCancels++; }, true);
    });
    // 起動の途中の読み込み直しは数えない (ここからの増えだけを見る)
    page.__hloReloadBase = await page.evaluate(() => Number(sessionStorage.getItem('hlo-reloads') || 0));
    return errors;
}

const ids = (page) => page.evaluate(() => [...document.querySelectorAll('#dashboard-grid .dashboard-widget')].map(c => c.dataset.widgetId.split('#')[0]));
const savedIds = (page) => page.evaluate(() => (window.bookshelf.userData._storage?.main?.home?.widgets || []).map(w => w.id));
const reloads = async (page) => (await page.evaluate(() => Number(sessionStorage.getItem('hlo-reloads') || 0))) - page.__hloReloadBase;

async function gripCenter(page, index) {
    const box = await page.locator('#dashboard-grid .dashboard-widget').nth(index).locator('.widget-grip').boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function cardPoint(page, index) {
    const box = await page.locator('#dashboard-grid .dashboard-widget').nth(index).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 40) };
}

// 長押しせずに、押してすぐ引く (CDP のタッチ)
async function touchDrag(page, from, to) {
    const cdp = await page.context().newCDPSession(page);
    const pt = (p) => [{ x: Math.round(p.x), y: Math.round(p.y), id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from) });
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
        const p = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(p) });
        await page.waitForTimeout(16);
    }
    await page.waitForTimeout(80);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(to) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
}

async function mouseDrag(page, from, to) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 8, { steps: 2 });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.waitForTimeout(80);
    await page.mouse.move(to.x, to.y);
    await page.waitForTimeout(80);
    await page.mouse.up();
}

const WIDTHS = [
    { name: '390', width: 390, height: 844, touch: true },
    { name: '820', width: 820, height: 1180, touch: true },
    { name: '1280', width: 1280, height: 900, touch: false },
];

for (const W of WIDTHS) {
    test.describe(`ホームの置き方 案A ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, ...(W.touch ? { hasTouch: true } : {}) });

        test(`${W.name}: 編集モードに入らずに、つまみで3番目を先頭へ動かせる (T1)`, async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', 'CDP のタッチは chromium だけ');
            const errors = await bootApp(page);
            await expect(page.locator('#dashboard-grid')).toHaveClass(/is-layout-ops/);
            await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-edit-mode/);
            const before = await ids(page);
            const drag = W.touch ? touchDrag : mouseDrag;
            await drag(page, await gripCenter(page, 2), await cardPoint(page, 0));
            await expect.poll(() => ids(page)).toEqual([before[2], ...before.filter((_, i) => i !== 2)]);
            await expect.poll(() => savedIds(page)).toEqual([before[2], ...before.filter((_, i) => i !== 2)]);
            expect(await page.evaluate(() => window.__hloCancels)).toBe(0);
            expect(await reloads(page)).toBe(0);
            await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-edit-mode/);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 画面を送った位置で、下の方のカードを2つ上へ動かせる (T2)`, async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', 'CDP のタッチは chromium だけ');
            const errors = await bootApp(page);
            const before = await ids(page);
            const n = before.length;
            expect(n).toBeGreaterThanOrEqual(5);
            const from = n - 2, to = n - 4;
            // 置き先のカードが画面の上の方に来るまで送る (送る箱は幅で違うので、格子の上端の動きで見る)
            const gridTop = () => page.locator('#dashboard-grid').evaluate(el => el.getBoundingClientRect().top);
            const top0 = await gridTop();
            await page.locator('#dashboard-grid .dashboard-widget').nth(to).evaluate(el => el.scrollIntoView({ block: 'start' }));
            await page.waitForTimeout(150);
            const scrolled = top0 - await gridTop();
            const g = await gripCenter(page, from);
            test.skip(g.y > W.height - 10, '動かすカードが画面に入らない並び');
            const drag = W.touch ? touchDrag : mouseDrag;
            await drag(page, g, await cardPoint(page, to));
            const want = [...before];
            const [m] = want.splice(from, 1);
            want.splice(to, 0, m);
            await expect.poll(() => ids(page)).toEqual(want);
            expect(await page.evaluate(() => window.__hloCancels)).toBe(0);
            expect(await reloads(page)).toBe(0);
            if (W.touch) expect(scrolled).toBeGreaterThan(0);
            expect(errors).toEqual([]);
        });
    });
}

test.describe('ホームの置き方 案A 390 の止まる所', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('390: 先頭のつまみを長押しせずに下へ引いても、再読込されない (引っぱって更新が働かない)', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'CDP のタッチは chromium だけ');
        const errors = await bootApp(page);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        const before = await ids(page);
        const g = await gripCenter(page, 0);
        await touchDrag(page, g, { x: g.x, y: g.y + 260 });
        await page.waitForTimeout(600);
        expect(await reloads(page)).toBe(0);
        expect(await page.evaluate(() => window.__hloCancels)).toBe(0);
        // 引いた先へ動いた (先頭が入れ替わった)
        await expect.poll(async () => (await ids(page))[0]).not.toBe(before[0]);
        expect(errors).toEqual([]);
    });
});

test.describe('ホームの置き方 切り替え', () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test("切り替えを '0' にすると前の形 (編集モードの外につまみが無い) に戻る", async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'chromium で見る');
        const errors = await bootApp(page, { flag: '0' });
        await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-layout-ops/);
        await expect(page.locator('#dashboard-grid .widget-grip')).toHaveCount(0);
        await page.click('#dashboard-edit-toggle');
        await expect(page.locator('#dashboard-grid')).toHaveClass(/is-edit-mode/);
        await expect.poll(() => page.locator('#dashboard-grid .widget-grip').count()).toBeGreaterThan(0);
        // 前の形のつまみは touch-action を持たない (送りが先に取る今までの動き)
        const ta = await page.locator('#dashboard-grid .widget-grip').first().evaluate(el => getComputedStyle(el).touchAction);
        expect(ta).not.toBe('none');
        expect(errors).toEqual([]);
    });
});
