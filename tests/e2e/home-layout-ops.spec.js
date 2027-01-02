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

// 初めの並びに無い数だけのウィジェット (イシュー#1188 で初めの並びから外した) は、置いた人の並びとして保存済みの形で始める
const COUNTERS_HOME = { main: { home: { widgets: [
    { id: 'counter-total', span: 3 }, { id: 'counter-shelves', span: 3 }, { id: 'counter-this-month', span: 3 }, { id: 'counter-unrated', span: 3 },
    { id: 'recent-books', span: 9, spanMobile: 'full' }, { id: 'today-pick', span: 3, spanMobile: 'full' }, { id: 'bookshelf-highlights', span: 12 }, { id: 'reading-stats', span: 12 },
] } } };
const WITH_COUNTERS = { ...userData, _storage: COUNTERS_HOME };

async function bootApp(page, { flag, ud = userData } = {}) {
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
    }, [JSON.stringify(ud), JSON.stringify(library), flag ?? null]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await mockSyncRouteAndMobileCompat(page);
    await page.waitForSelector('#dashboard-grid .dashboard-widget');
    // 900px 以下では上の補助が左の引き出しを開く (ホームの操作の前に閉じる)
    const vw = page.viewportSize().width;
    if (vw <= 900 && await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(vw - 8, 400); // 引き出しの外 (暗い幕) を押して閉じる
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
        // 引き出しは 0.25 秒かけて滑って消える。class が外れた時はまだ画面に在り、左端のつまみに重なる (押すと引き出しに当たる)
        await expect(page.locator('#app-sidebar')).not.toBeInViewport({ ratio: 0.01 });
    }
    // 画面のどこかで起きた pointercancel を数える (送りに取られてドラッグが切れた印)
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
            // 820 の初めの並びは3番目のカードが画面の下に出るので、小さいカードの並びで始める
            const errors = await bootApp(page, W.width === 820 ? { ud: WITH_COUNTERS } : {});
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
            const errors = await bootApp(page, { ud: WITH_COUNTERS });
            const before = await ids(page);
            const n = before.length;
            expect(n).toBeGreaterThanOrEqual(5);
            const from = n - 2, to = n - 4;
            // 置き先のカードが画面の上の方に来るまで送る (送る箱は幅で違うので、格子の上端の動きで見る)
            // 上の端の60px の中で止めるとホームが送られる (イシュー#1205) ので、置き先は端から離しておく
            const gridTop = () => page.locator('#dashboard-grid').evaluate(el => el.getBoundingClientRect().top);
            const top0 = await gridTop();
            await page.locator('#dashboard-grid .dashboard-widget').nth(to).evaluate(el => { el.style.scrollMarginTop = '80px'; el.scrollIntoView({ block: 'start' }); });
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
        const errors = await bootApp(page, { ud: WITH_COUNTERS });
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

// ===== 足す・大きさ・外す・残る・最初の並びに戻す (T3〜T6)。編集モードに入らず、「…」と右下の角から =====
const FIRST = ['recent-books', 'today-pick', 'reading-stats', 'bookshelf-highlights']; // 標準機能の無い端末の初めの並び
const cardOf = (page, wid) => page.locator(`#dashboard-grid .dashboard-widget[data-widget-id^="${wid}#"]`);
const savedRows = (page) => page.evaluate(() => (window.bookshelf.userData._storage?.main?.home?.widgets || []).map(w => ({ ...w })));
async function openMenu(page, wid) {
    await cardOf(page, wid).first().locator('.widget-menu-btn').click();
    // イシュー#926 Q3=案Y: カードの中の欄ではなく、本棚の木の「…」と同じ浮くメニュー
    await expect(page.locator('#widget-op-menu')).toBeVisible();
}

for (const W of WIDTHS) {
    test.describe(`ホームの置き方 案A 足す・大きさ・外す ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, ...(W.touch ? { hasTouch: true } : {}) });

        test(`${W.name}: 上の行は「…」1つだけ (中に「ウィジェットを追加」「最初の並びに戻す」・レイアウト編集・完了は無い)`, async ({ page }) => {
            const errors = await bootApp(page, { ud: WITH_COUNTERS });
            // イシュー#926 Q2=案ア: 見出し横の入口は「…」1つ
            await expect(page.locator('.dashboard-toolbar-actions button')).toHaveCount(1);
            await expect(page.locator('#dashboard-home-menu-btn')).toBeVisible();
            await expect(page.locator('#dashboard-reset-layout')).toHaveCount(0);
            await expect(page.locator('#dashboard-add-widget')).toHaveCount(0);
            await page.locator('#dashboard-home-menu-btn').click();
            await expect(page.locator('#dashboard-home-menu [role="menuitem"]')).toHaveText(['ウィジェットを追加', '最初の並びに戻す']);
            await page.keyboard.press('Escape');
            await expect(page.locator('#dashboard-home-menu')).toHaveCount(0);
            await expect(page.locator('#dashboard-edit-toggle')).toHaveCount(0);
            await expect(page.locator('#dashboard-edit-done')).toHaveCount(0);
            // 操作欄は「…」で開くまで出ない・Esc で閉じる
            await expect(page.locator('#widget-op-menu')).toHaveCount(0);
            await openMenu(page, 'counter-total');
            await page.keyboard.press('Escape');
            await expect(page.locator('#widget-op-menu')).toHaveCount(0);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 蔵書数の「…」→この後ろに追加 で、小の隣に小を足せる (T3)`, async ({ page }) => {
            const errors = await bootApp(page, { ud: WITH_COUNTERS });
            await openMenu(page, 'counter-total');
            await page.locator('#widget-op-menu .widget-insert-btn').click();
            await page.locator('#widget-picker-overlay .widget-picker-item[data-wid="counter-unrated"]').click();
            await expect.poll(async () => (await ids(page)).slice(0, 2)).toEqual(['counter-total', 'counter-unrated']);
            await expect.poll(async () => (await savedIds(page)).slice(0, 2)).toEqual(['counter-total', 'counter-unrated']);
            await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-edit-mode/);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 「…」の中は「後ろに追加」「外す」だけ (大きさのプルダウンは無い)・マウスの幅は本棚の木の「…」と同じ高さ・タッチの幅で44px以上、開いている間カウンターは反転しない`, async ({ page }) => {
            const errors = await bootApp(page, { ud: WITH_COUNTERS });
            await openMenu(page, 'counter-total');
            const card = cardOf(page, 'counter-total').first();
            const menu = page.locator('#widget-op-menu');
            await expect(menu.locator('.widget-size-select')).toHaveCount(0);
            // マウスの幅は本棚の木の「…」と同じ高さ (同じ定義・同じ実行の中で比べる)・タッチの幅で44px以上
            const treeRowH = await page.evaluate(() => { const m = document.createElement('div'); m.className = 'tree-node-menu'; m.innerHTML = '<button type="button">外す</button>'; document.body.appendChild(m); const h = m.querySelector('button').getBoundingClientRect().height; m.remove(); return h; });
            for (const sel of ['.widget-insert-btn', '.widget-remove-btn']) {
                const b = await menu.locator(sel).boundingBox();
                if (W.width <= 900) expect(Math.min(b.width, b.height), sel).toBeGreaterThanOrEqual(44);
                else expect(Math.abs(b.height - treeRowH), sel).toBeLessThanOrEqual(1);
            }
            await expect(menu.locator('.widget-insert-btn')).toContainText('後ろに追加');
            await expect(menu.locator('.widget-remove-btn')).toContainText('外す');
            // 「…」に焦点があり、カードの上にポインタがあっても、青い反転 (accent の背景) にならない
            await card.hover();
            const bg = await card.evaluate(el => getComputedStyle(el).backgroundColor);
            const accent = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--accent)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
            expect(bg).not.toBe(accent);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 今日の一冊の大きさを右下の角を引いて1段変える (T4)`, async ({ page }) => {
            // スマホの既定は全幅 (イシュー#990・ハヘロ 2026-12-20 07:31「縦に積む」)。半分の幅から始まる並びを置いて、角を引いて全幅へ1段変わる事を見る
            const errors = await bootApp(page, { ud: { ...userData, _storage: { main: { home: { widgets: [{ id: 'recent-books', span: 9, spanMobile: 'half' }, { id: 'today-pick', span: 3, spanMobile: 'half' }] } } } } });
            await expect.poll(async () => (await savedRows(page)).find(w => w.id === 'today-pick')?.spanMobile).toBe('half');
            const card = cardOf(page, 'today-pick').first();
            await card.scrollIntoViewIfNeeded();
            const h = await card.locator('.widget-resize').boundingBox();
            const from = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
            const gb = await page.locator('#dashboard-grid').boundingBox();
            const cb = await card.boundingBox();
            // スマホ (2列) は右端まで引いて全幅へ。PC (12列) は今の段 (3/6) の他方へ引く
            // (#986 で既定の today-pick が 6→3 になった。既定の幅に依らないよう、始めの class から行き先を決める)
            const startSpan = /\bspan-3\b/.test(await card.getAttribute('class')) ? 3 : 6;
            const pcTarget = startSpan === 3 ? 6 : 3;
            const to = W.width <= 900 ? { x: gb.x + gb.width - 4, y: from.y } : { x: cb.x + gb.width * (pcTarget === 3 ? 2.6 : 6.2) / 12, y: from.y };
            if (W.touch) {
                const cdp = await page.context().newCDPSession(page);
                const pt = (p) => [{ x: Math.round(p.x), y: Math.round(p.y), id: 1 }];
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from) });
                for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt({ x: from.x + (to.x - from.x) * i / 10, y: from.y }) }); await page.waitForTimeout(16); }
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await cdp.detach();
            } else {
                await page.mouse.move(from.x, from.y); await page.mouse.down();
                await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
            }
            const rows = () => savedRows(page).then(r => r.find(w => w.id === 'today-pick'));
            if (W.width <= 900) await expect.poll(async () => (await rows())?.spanMobile).toBe('full');
            else await expect.poll(async () => (await rows())?.span).toBe(pcTarget);
            expect(await page.evaluate(() => window.__hloCancels)).toBe(0);
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 外して「元に戻す」で元の位置へ・並べ替えは保存の行に入る (T5・T6)`, async ({ page }) => {
            const errors = await bootApp(page);
            const before = await ids(page);
            await openMenu(page, 'today-pick');
            await page.locator('#widget-op-menu .widget-remove-btn').click();
            await expect(cardOf(page, 'today-pick')).toHaveCount(0);
            await page.locator('.toast-action', { hasText: '元に戻す' }).last().click();
            await expect.poll(() => ids(page)).toEqual(before);
            // T6: 動かして再読込しても並びが残る
            await page.locator('#dashboard-grid .dashboard-widget').nth(2).locator('.widget-grip').click();
            await expect(page.locator('#dashboard-grid')).toHaveClass(/is-picking/);
            await page.locator('#dashboard-grid .dashboard-widget').nth(0).locator('.widget-body').click();
            const want = [before[2], ...before.filter((_, i) => i !== 2)];
            await expect.poll(() => savedIds(page)).toEqual(want);
            await expect.poll(() => ids(page)).toEqual(want);
            // 保存先へ書いた物が再読込で戻る事は、保存先を模擬する widget-pack-830.spec.js の再読込の行で見る
            expect(errors).toEqual([]);
        });

        test(`${W.name}: 「最初の並びに戻す」は確認を1回出し、戻した後に「元に戻す」で1段戻せる`, async ({ page }) => {
            const errors = await bootApp(page, { ud: WITH_COUNTERS });
            await openMenu(page, 'counter-total');
            await page.locator('#widget-op-menu .widget-remove-btn').click();
            await expect(cardOf(page, 'counter-total')).toHaveCount(0);
            const moved = await savedRows(page);
            // 取り消すと何も変わらない
            await page.locator('#dashboard-home-menu-btn').click();
            await page.locator('#dashboard-menu-reset').click();
            await expect(page.locator('.cfm-title')).toHaveText('ホームを最初の並びに戻しますか？');
            await page.locator('.cfm-cancel').click();
            expect(await savedRows(page)).toEqual(moved);
            // 戻す
            await page.locator('#dashboard-home-menu-btn').click();
            await page.locator('#dashboard-menu-reset').click();
            await expect(page.locator('.cfm-ok')).toHaveText('戻す');
            await page.locator('.cfm-ok').click();
            await expect.poll(() => ids(page)).toEqual(FIRST);
            await page.locator('.toast-action', { hasText: '元に戻す' }).last().click();
            await expect.poll(() => savedRows(page)).toEqual(moved);
            await expect(cardOf(page, 'counter-total')).toHaveCount(0);
            expect(errors).toEqual([]);
        });
    });
}

test.describe('ホームの置き方 案A 右下の角 (1280・マウス)', () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test('今日の一冊の角を右へ引くと、引いている間に選べる幅へ吸い付き、隣が並び直り、離すと保存される', async ({ page }) => {
        const errors = await bootApp(page);
        const card = cardOf(page, 'today-pick').first();
        await card.scrollIntoViewIfNeeded();
        const grid = page.locator('#dashboard-grid');
        const gw = (await grid.boundingBox()).width;
        const h = await card.locator('.widget-resize').boundingBox();
        const cb = await card.boundingBox();
        await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
        await page.mouse.down();
        // 12列の幅の 8 列分あたりまで引く → today-pick は sm/md だけ＝6 に吸い付く (選べる外へは広げない)
        await page.mouse.move(cb.x + gw * 8 / 12, h.y, { steps: 6 });
        await expect(card).toHaveClass(/span-6/);
        await expect(card).toHaveClass(/is-resizing/);
        // 指の位置までの枠が重なり、カード自身(吸い付いた大きさ＝離した後の大きさ)より広い
        const ghost = page.locator('.widget-resize-ghost');
        await expect(ghost).toHaveCount(1);
        expect((await ghost.boundingBox()).width).toBeGreaterThan((await card.boundingBox()).width);
        // #986: 既定の today-pick は 3 (recent-books 9 の隣)。6 に広がると次の行へ移るので、ここで一度離して保存を見て、
        // 移った先から左へ縮める2回目の引きで 3 への吸い付きを見る
        // 引いている間はまだ保存しない
        expect((await savedRows(page)).find(w => w.id === 'today-pick')?.span ?? 3).toBe(3);
        await page.mouse.up();
        await expect(card).not.toHaveClass(/is-resizing/);
        await expect(page.locator('.widget-resize-ghost')).toHaveCount(0);
        await expect.poll(async () => (await savedRows(page)).find(w => w.id === 'today-pick')?.span).toBe(6);

        await card.scrollIntoViewIfNeeded();
        const h2 = await card.locator('.widget-resize').boundingBox();
        const cb2 = await card.boundingBox();
        await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
        await page.mouse.down();
        await page.mouse.move(cb2.x + gw * 2.6 / 12, h2.y, { steps: 6 });
        await expect(card).toHaveClass(/span-3/);
        expect((await savedRows(page)).find(w => w.id === 'today-pick')?.span).toBe(6);
        await page.mouse.up();
        await expect(card).not.toHaveClass(/is-resizing/);
        await expect.poll(async () => (await savedRows(page)).find(w => w.id === 'today-pick')?.span).toBe(3);
        expect(errors).toEqual([]);
    });
});
