// イシュー#1000 step1: プラグインのウィジェットがカードの「…」のメニューに項目を足す口 (registerWidget の menuItems) と、
// 出るかを聞く口 (api.widgetMenuAvailable)。経路を通す: 試しのプラグインを保存先に入れて起動 → カードの「…」を押す →
// 項目を押す (マウス・↑↓と Enter) → onSelect に、閉じて描き直した後の今のカードの host と行の config の写しが届く。
// 同じ部品を2枚置いて押した方の host が届く・Esc で閉じて「…」へ戻る・onSelect の例外と拒否は握る・切り替え '0' では出ない。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForAppLoaded } from './helpers/app-misc.js';

const PROBE = {
    'manifest.json': JSON.stringify({ id: 'menuprobe', name: '試しのメニュー', version: '0.0.1', description: '試し', icon: 'box', publishable: false, categories: ['widget'], files: ['index.js'], dependencies: [] }),
    'index.js': `export default function (api) {
        window.__mp = { hits: [], renders: 0 };
        window.__mpAvail = (el) => api.widgetMenuAvailable(el);
        const rec = (name) => ({ host, config }) => {
            window.__mp.hits.push({ name, connected: host.isConnected, isBody: host.classList.contains('widget-body'),
                uid: host.closest('.dashboard-widget') && host.closest('.dashboard-widget').dataset.widgetId,
                mark: host.dataset.mark, config, active: document.activeElement && document.activeElement.className });
        };
        api.registerWidget({ id: 'menuprobe-w', label: '試しのメニュー', icon: 'box', defaultSpan: 6, allowedSizes: ['md', 'lg'],
            menuItems: [
                { id: 'hit', label: '試しの項目', icon: 'pencil', onSelect: rec('hit') },
                { id: 'boom', label: '投げる', onSelect: (ctx) => { rec('boom')(ctx); throw new Error('menuprobe boom'); } },
                { id: 'rej', label: '拒む', onSelect: async (ctx) => { rec('rej')(ctx); throw new Error('menuprobe rej'); } },
            ],
            render: (el, app, config) => {
                window.__mp.renders += 1;
                el.dataset.mark = String(window.__mp.renders);
                el.innerHTML = '<p class="menuprobe-body">試し ' + (config && config.n) + '</p>';
            } });
    }`,
};
const W = [{ id: 'menuprobe-w', span: 6, config: { n: 1 } }, { id: 'menuprobe-w', span: 6, config: { n: 2 } }];

async function boot(page, { width = 1280, height = 900 } = {}) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.setViewportSize({ width, height });
    await bootWithPluginStore(page, { plugins: { menuprobe: PROBE }, files: { 'private/main.json': JSON.stringify({ home: { widgets: W } }) } });
    await waitForAppLoaded(page, { minBooks: 1 });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['menuprobe']));
    await page.evaluate(() => { location.hash = '#'; });
    if (await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(width - 8, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
    await expect(page.locator('.menuprobe-body')).toHaveCount(2);
    return errors;
}
const cards = (page) => page.locator('#dashboard-grid .dashboard-widget:has(.menuprobe-body)');
const menu = (page) => page.locator('#widget-op-menu');
const hits = (page) => page.evaluate(() => window.__mp.hits);

for (const V of [{ name: '1280', width: 1280, height: 900 }, { name: '390', width: 390, height: 844 }]) {
    test.describe(`カードの「…」にプラグインの項目 (イシュー#1000) ${V.name}`, () => {
        test('項目は本体の項目の前に申告の順・「外す」は一番下・押すと閉じて今のカードの host と config が届く・同じ部品の2枚目は2枚目の host', async ({ page }) => {
            const errors = await boot(page, V);
            for (const i of [0, 1]) {
                const card = cards(page).nth(i);
                const uid = await card.getAttribute('data-widget-id');
                await card.locator('.widget-menu-btn').click();
                await expect(menu(page)).toBeVisible();
                const items = menu(page).locator('button[role="menuitem"]');
                await expect(items).toHaveText(['試しの項目', '投げる', '拒む', '後ろに追加', '外す']);
                await expect(items.first()).toHaveAttribute('data-item-id', 'hit');
                await expect(items.first().locator('svg, .lucide, i')).toHaveCount(1);
                await items.first().click();
                await expect(menu(page)).toHaveCount(0);
                await expect.poll(() => hits(page).then(h => h.length)).toBe(i + 1);
                const h = (await hits(page))[i];
                // 渡る host は閉じて描き直した後の今の1枚 (最新の描画の印・DOM に在る)
                const nowMark = await cards(page).nth(i).locator('.widget-body').getAttribute('data-mark');
                expect(h).toMatchObject({ name: 'hit', connected: true, isBody: true, uid, mark: nowMark, config: { n: i + 1 } });
                // 描き直しの後に「…」へフォーカスが戻っている (onSelect の時点で既に)
                expect(h.active).toContain('widget-menu-btn');
                await expect(cards(page).nth(i).locator('.widget-menu-btn')).toBeFocused();
            }
            // config は写し (書き換えても行に響かない)
            const cfg = await page.evaluate(() => window.bookshelf.dashboard.getLayout().filter(w => w.id === 'menuprobe-w').map(w => w.config));
            expect(cfg).toEqual([{ n: 1 }, { n: 2 }]);
            expect(errors).toEqual([]);
        });

        test('↑↓で項目を移り Enter で押せる・Esc で閉じて「…」へ戻る', async ({ page }) => {
            await boot(page, V);
            const card = cards(page).nth(1);
            const btn = card.locator('.widget-menu-btn');
            await btn.focus();
            await page.keyboard.press('Enter');
            await expect(menu(page)).toBeVisible();
            await expect(menu(page).locator('[data-item-id="hit"]')).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(menu(page).locator('[data-item-id="boom"]')).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await expect(menu(page).locator('[data-item-id="hit"]')).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(menu(page)).toHaveCount(0);
            await expect.poll(() => hits(page).then(h => h.map(x => [x.name, x.config.n]))).toEqual([['hit', 2]]);
            await expect(cards(page).nth(1).locator('.widget-menu-btn')).toBeFocused();
            // Esc
            await page.keyboard.press('Enter');
            await expect(menu(page)).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(menu(page)).toHaveCount(0);
            await expect(cards(page).nth(1).locator('.widget-menu-btn')).toBeFocused();
            expect((await hits(page)).length).toBe(1);
        });

        test('onSelect の例外・Promise の拒否は握る (メニューは閉じ・画面は止まらず・次も押せる)', async ({ page }) => {
            const consoleErrors = [];
            page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
            const errors = await boot(page, V);
            for (const id of ['boom', 'rej']) {
                await cards(page).first().locator('.widget-menu-btn').click();
                await menu(page).locator(`[data-item-id="${id}"]`).click();
                await expect(menu(page)).toHaveCount(0);
            }
            await expect.poll(() => consoleErrors.join('\n')).toMatch(/menuprobe rej/);
            expect(consoleErrors.join('\n')).toMatch(/menuprobe boom/);
            await cards(page).first().locator('.widget-menu-btn').click();
            await menu(page).locator('[data-item-id="hit"]').click();
            await expect.poll(() => hits(page).then(h => h.map(x => x.name))).toEqual(['boom', 'rej', 'hit']);
            expect(errors).toEqual([]);
        });

        test('widgetMenuAvailable: 「…」が出る形で true・切り替え 0 と編集モード中は false (項目も出ない)・カードの外は false', async ({ page }) => {
            await boot(page, V);
            const avail = () => page.evaluate(() => window.__mpAvail(document.querySelector('#dashboard-grid .menuprobe-body')));
            expect(await avail()).toBe(true);
            expect(await page.evaluate(() => window.__mpAvail(document.body))).toBe(false);
            await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
            await expect(page.locator('.menuprobe-body')).toHaveCount(2);
            await expect(cards(page).first().locator('.widget-menu-btn')).toHaveCount(0);
            expect(await avail()).toBe(false);
            await page.evaluate(() => { window.bookshelf.dashboard.editMode = true; window.bookshelf.dashboard.render(); });
            expect(await avail()).toBe(false);
            await expect(page.locator('[data-item-id="hit"]')).toHaveCount(0);
            await page.evaluate(() => { localStorage.removeItem('bookshelf.flag.homeLayoutOps'); window.bookshelf.dashboard.editMode = false; window.bookshelf.dashboard.render(); });
            expect(await avail()).toBe(true);
        });
    });
}
