// イシュー#1188: ウィジェットを全部外したら、空のホームのままにする (設計書24 R-2・ADR-282)。
// 空の並び [] は「全部外した人」だけの形。自分で外していない人のホームが [] になったり、切っているプラグインの行が消えたりしない事も見る。
import { test, expect } from './helpers/test-base.js';
import { STORES, STORE_LABEL, createHomeStore, openHome, reopen, startupDone, savedHome, savedBooks, shownIds, cards, removeWidget, resetHome, pressUndo, addByHand, emptyText, emptyAdd } from './helpers/home-stores.js';

const WIDTHS = [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const ONE = { widgets: [{ id: 'counter-total', span: 6, spanMobile: 'full' }] };
const OFF = { id: 'plugin-that-is-off', span: 6, config: { keep: '残す' } };
const EMPTY = JSON.stringify({ widgets: [] });
const skipNoFolder = (kind, browserName) => test.skip(kind === 'local' && browserName === 'webkit', '端末のフォルダは Chrome・Edge だけの機能 (WebKit には無い)');
const isEmptyHome = async (page) => {
    await expect(emptyText(page)).toBeVisible();
    await expect(emptyAdd(page)).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
};

for (const W of WIDTHS) {
    test.describe(`空のホーム ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, hasTouch: W.width <= 900 });

        for (const kind of STORES) {
            test(`(1) 最後の1つを外すと空の形が出て、読み直しても空のまま・保存した形は [] (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                const store = createHomeStore(kind, { home: ONE });
                await openHome(page, store);
                await expect.poll(() => shownIds(page)).toEqual(['counter-total']);
                await removeWidget(page, 'counter-total');
                await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(EMPTY);
                await isEmptyHome(page);
                await addByHand(page, 'B0EM118801', '手で足した本');   // ほかの保存が来ても [] が残る
                await expect.poll(async () => (await savedBooks(store)).some((b) => b.asin === 'B0EM118801')).toBe(true);
                expect(JSON.stringify(await savedHome(store))).toBe(EMPTY);
                await reopen(page);
                await isEmptyHome(page);
            });
        }

        test('(2) 全部外した人が別の端末で開いても空のまま。1つ足すと、その1つだけが保存される', async ({ page }) => {
            const store = createHomeStore('hub', { home: { widgets: [] } });   // 前の端末で外した後の保存先を、新しい端末で開く
            await openHome(page, store);
            await isEmptyHome(page);
            await emptyAdd(page).click();
            const face = page.getByRole('dialog', { name: 'ウィジェットを追加' });
            await expect(face).toBeVisible();
            await face.locator('[data-add-id="counter-shelves"], [data-widget-add="counter-shelves"]').or(face.getByRole('button', { name: /本棚数/ })).first().click();
            await expect.poll(async () => ((await savedHome(store))?.widgets || []).map((w) => w.id)).toEqual(['counter-shelves']);
            await expect.poll(() => shownIds(page)).toEqual(['counter-shelves']);
            await expect(emptyText(page)).toHaveCount(0);
        });

        test('(3) 最後の1つを外して［元に戻す］を押すと、元の1つに戻る (10個にならない)', async ({ page }) => {
            const store = createHomeStore('hub', { home: ONE });
            await openHome(page, store);
            await removeWidget(page, 'counter-total');
            await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(EMPTY);
            await pressUndo(page);
            await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(JSON.stringify(ONE));
            await expect.poll(() => shownIds(page)).toEqual(['counter-total']);
        });

        test('(4) 全部外した人が［最初の並びに戻す］→［元に戻す］を押すと、空のホームと [] に戻る', async ({ page }) => {
            const store = createHomeStore('hub', { home: { widgets: [] } });
            await openHome(page, store);
            await resetHome(page);
            await expect.poll(async () => ((await savedHome(store))?.widgets || []).length).toBeGreaterThan(0);
            await pressUndo(page);
            await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(EMPTY);
            await isEmptyHome(page);
        });

        test('(5) 切っているプラグインの行だけが残る時も空の形が出て、その行は消えない', async ({ page }) => {
            const store = createHomeStore('hub', { home: { widgets: [ONE.widgets[0], OFF] } });
            await openHome(page, store);
            await removeWidget(page, 'counter-total');
            await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(JSON.stringify({ widgets: [OFF] }));
            await isEmptyHome(page);
            await reopen(page);
            await isEmptyHome(page);
        });

        test('(6) ピン留めメモだけを置いた人に、標準機能を読み終える前の空の形が一度も見えない', async ({ page }) => {
            const store = createHomeStore('hub', { home: { widgets: [{ id: 'pinned-memo', span: 12, config: { memo: 'main' } }] } });
            // 画面が変わるたびに、空の形の文と、自分で置いていないウィジェットが見えたかを控える
            await page.addInitScript(() => {
                window.__seen1188 = { empty: 0, others: [] };
                const look = () => {
                    const d = document.getElementById('dashboard');
                    if (!d) return;
                    if (d.textContent.includes('ウィジェットはありません。')) window.__seen1188.empty++;
                    d.querySelectorAll('#dashboard-grid .dashboard-widget').forEach((e) => { const id = e.dataset.widgetId.split('#')[0]; if (id !== 'pinned-memo' && !window.__seen1188.others.includes(id)) window.__seen1188.others.push(id); });
                };
                new MutationObserver(look).observe(document, { childList: true, subtree: true });
            });
            await openHome(page, store);
            await expect.poll(() => shownIds(page)).toEqual(['pinned-memo']);
            await reopen(page);                                                                // 端末の控えから先に描く2回目の起動
            await expect.poll(() => shownIds(page)).toEqual(['pinned-memo']);
            expect((await page.evaluate(() => window.__seen1188)).empty).toBe(0);
        });

        test('(7) 標準機能を読み終える前に見えている物を全部外しても、後から出るピン留めメモの行は消えない', async ({ page }) => {
            const MEMO = { id: 'pinned-memo', span: 12, config: { memo: 'main' } };
            const store = createHomeStore('hub', { home: { widgets: [ONE.widgets[0], MEMO] } });
            await openHome(page, store);
            let release;
            const gate = new Promise((ok) => { release = ok; });
            await page.route((u) => u.hostname === 'mockhub.test' && decodeURIComponent(u.href).includes('plugins/'), async (r) => { await gate; return r.fallback(); });
            await page.reload();
            await expect.poll(() => shownIds(page)).toEqual(['counter-total']);
            await removeWidget(page, 'counter-total');
            await expect(cards(page)).toHaveCount(0);
            await expect(emptyText(page)).toHaveCount(0);   // まだ読み終えていないので、空の形は出さない
            release();
            await startupDone(page);
            await expect.poll(() => shownIds(page)).toEqual(['pinned-memo']);
            await expect.poll(async () => JSON.stringify(await savedHome(store))).toBe(JSON.stringify({ widgets: [MEMO] }));
        });

        for (const scheme of ['light', 'dark']) {
            test(`(8) 空の形は中央の1文と青いボタン1つで、字が読める濃さ (${scheme})`, async ({ page }) => {
                if (scheme === 'dark') await page.addInitScript(() => localStorage.setItem('plugin-dark-theme:on', '1'));
                const store = createHomeStore('hub', { home: { widgets: [] } });
                await openHome(page, store);
                await isEmptyHome(page);
                await expect(page.locator('body.plugin-dark')).toHaveCount(scheme === 'dark' ? 1 : 0);
                const m = await page.evaluate(() => {
                    const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
                    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
                    const solid = (e) => { for (let n = e; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(c)) return c; } return 'rgb(255, 255, 255)'; };
                    const box = (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, cx: r.left + r.width / 2 }; };
                    const el = document.querySelector('#dashboard-grid .dashboard-empty'), t = el.querySelector('p'), b = el.querySelector('button'), g = box(document.getElementById('dashboard-grid'));
                    return { grid: g.cx, text: box(t), btn: box(b), buttons: el.querySelectorAll('button').length, textRatio: ratio(getComputedStyle(t).color, solid(t)), btnRatio: ratio(getComputedStyle(b).color, solid(b)), wide: document.documentElement.scrollWidth <= innerWidth };
                });
                expect(Math.abs(m.text.cx - m.grid)).toBeLessThanOrEqual(1);
                expect(Math.abs(m.btn.cx - m.grid)).toBeLessThanOrEqual(1);
                expect(m.buttons).toBe(1);
                expect(m.btn.h).toBeGreaterThanOrEqual(35);
                expect(m.textRatio).toBeGreaterThanOrEqual(4.5);
                expect(m.btnRatio).toBeGreaterThanOrEqual(4.5);
                expect(m.wide).toBe(true);
                if (process.env.SHOT_DIR_1188) { await page.screenshot({ path: `${process.env.SHOT_DIR_1188}/empty-${W.name}-${scheme}-${test.info().project.name}.png` }); console.log(JSON.stringify({ scheme, w: W.name, ...m })); }
            });
        }
    });
}
