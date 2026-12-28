// イシュー#941: ホームのウィジェットの設定の面 (狭い幅の下から出る面) で、スマホのキーボードが出た時に
// 欄・題・×がキーボードに隠れないこと、打ったまま閉じても値が失われないことを確かめる。
// 本物のキーボードは出ない＝visualViewport を偽物に替えて縮める (tests/e2e/art-publish-sheet.spec.js と同じ作り)。
// 経路を通す: 画面の「…」→「設定」で開き、欄に打つ。px は絶対値で比べず、同じ実行の可視域の端と比べる。
import { test, expect } from './helpers/test-base.js';
import { PLUGIN_STORE_HUB, bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { shortenSyncRetryForTest } from './helpers/gate-sync-retry.js';
import { waitForAppLoaded } from './helpers/app-misc.js';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const BOOKS = Array.from({ length: 4 }, (_, i) => ({
    asin: `B0WS${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: '見本の著者',
    acquiredTime: 1700000000000 + i * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const SHELVES = [{ internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
    { internalId: 'novel001', slug: 'novel', name: '小説' }];

// 欄を8つ宣言した試しのプラグイン (高い面)
const PROBE8 = {
    'manifest.json': JSON.stringify({ id: 'probe8', name: '試し8', version: '0.0.1', description: '試し', icon: 'box', publishable: false, categories: ['widget'], files: ['index.js'], dependencies: [] }),
    'index.js': `export default function (api) {
        api.registerWidget({ id: 'probe8w', label: '試しの欄8つ', icon: 'box', defaultSpan: 6, allowedSizes: ['md', 'lg'],
            render: (el) => { el.textContent = '試し'; },
            settings: { fields: [
                { key: 'a', type: 'text', label: '欄1 文字', maxLength: 40, help: '説明の文。' },
                { key: 'b', type: 'number', label: '欄2 数', min: 1, max: 100, unit: '冊', allowEmpty: true },
                { key: 'c', type: 'text', label: '欄3 文字', maxLength: 40 },
                { key: 'd', type: 'number', label: '欄4 数', min: 1, max: 100, allowEmpty: true, help: '説明の文。' },
                { key: 'e', type: 'text', label: '欄5 文字', maxLength: 40 },
                { key: 'f', type: 'number', label: '欄6 数', min: 1, max: 100, allowEmpty: true },
                { key: 'g', type: 'text', label: '欄7 文字', maxLength: 40, help: '説明の文。' },
                { key: 'h', type: 'number', label: '欄8 数', min: 1, max: 100, allowEmpty: true, unit: '冊' },
            ] } });
    }`,
};
const W = [
    { id: 'heading', span: 12, config: { text: '読書の記録' } },
    { id: 'year-goal', span: 6 },
    { id: 'probe8w', span: 6 },
];

// chromium と webkit (playwright.config の webkit の一覧に載せた) の両方で流す
test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', hasTouch: true, userAgent: IPHONE_UA });
{
    test.describe('設定の面とキーボード (イシュー#941)', () => {

        async function boot(page, { width = 390, height = 844, fakeVV = true } = {}) {
            await page.clock.setFixedTime(new Date('2026-07-01T12:00:00+09:00'));
            await page.setViewportSize({ width, height });
            await page.addInitScript((fake) => {
                if (fake === 'none') { Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true }); return; }
                class FakeVisualViewport extends EventTarget {
                    constructor() { super(); this.height = window.innerHeight; this.offsetTop = 0; this.width = window.innerWidth; this.offsetLeft = 0; this.pageTop = 0; this.scale = 1; }
                }
                Object.defineProperty(window, 'visualViewport', { value: new FakeVisualViewport(), configurable: true });
            }, fakeVV ? 'fake' : 'none');
            const files = {
                'private/main.json': JSON.stringify({ home: { widgets: W } }),
                'private/bookshelves.json': JSON.stringify({ bookshelves: SHELVES }),
            };
            for (const s of SHELVES) files[`private/bookshelves/${s.slug}.json`] = JSON.stringify({ books: s.isSpecial ? BOOKS.map(b => b.asin) : [BOOKS[0].asin] });
            const mock = await bootWithPluginStore(page, { books: BOOKS, plugins: { 'widget-pack': samplePlugin('widget-pack'), probe8: PROBE8 }, files });
            await waitForAppLoaded(page, { books: BOOKS.length });
            await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['widget-pack', 'probe8']));
            await page.evaluate(() => { location.hash = '#'; });
            await expect(page.locator('#dashboard')).toBeVisible();
            if (await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
                await page.mouse.click(width - 8, 400);
                await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
            }
            await expect(page.locator('#dashboard-grid .dashboard-widget')).toHaveCount(W.length);
            // イシュー#1053: 起動の終わりにホームがもう1回描かれ、カードが作り直される。その前に押すとカードが外れて落ちる
            await waitForHubStartupForTest(page);
            return mock;
        }
        const cardOf = (page, id) => page.locator(`#dashboard-grid .dashboard-widget[data-widget-id^="${id}"]`).first();
        const dialog = (page) => page.getByRole('dialog', { name: /の設定/ });
        async function openSettings(page, id) {
            const card = cardOf(page, id);
            await card.scrollIntoViewIfNeeded();
            await card.locator('.widget-menu-btn').click();
            await page.locator('#widget-op-menu').getByRole('menuitem', { name: '設定' }).click();
            await expect(dialog(page)).toBeVisible();
        }
        // 可視域を kb だけ縮める (top=offsetTop・ブラウザが先に寄せた形)
        const setVV = (page, kb, top = 0) => page.evaluate(([kb, top]) => {
            const vv = window.visualViewport; vv.height = window.innerHeight - kb; vv.offsetTop = top; vv.dispatchEvent(new Event('resize'));
        }, [kb, top]);
        const geo = (page, fieldSel) => page.evaluate((fieldSel) => {
            const r = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; };
            const vv = window.visualViewport;
            const visTop = vv ? vv.offsetTop : 0, visBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
            const ov = document.getElementById('widget-settings-overlay');
            const p = ov.querySelector('.widget-settings-panel');
            const inside = (x) => x.top >= visTop - 0.5 && x.bottom <= visBottom + 0.5;
            const pr = r(p), hr = r(ov.querySelector('.wst-title')), cr = r(ov.querySelector('.widget-settings-close')), fr = r(document.querySelector(fieldSel));
            return { visTop, visBottom, panelBottom: pr.bottom, panelH: pr.bottom - pr.top, panelTop: pr.top,
                head: inside(hr), close: inside(cr), field: inside(fr), panelIn: pr.bottom <= visBottom + 0.5 };
        }, fieldSel);
        // --- 保存の失敗の帯 (イシュー#1053)。変数や印を直に置くと、アプリの次の更新で消える＝本物の帯を出して見る ---
        const BAND = '#app-status-bar .status-urgent .status-row[data-sync-failure]';
        /** 書き込みだけを失敗させる口。boot の後に張る (後から張った route が先に呼ばれる)。止める・戻すは on で切り替える (unroute しない・イシュー#999) */
        const failWrites = async (page) => {
            const ctl = { on: false };
            await page.route(`${PLUGIN_STORE_HUB}/**`, async (route) => {
                if (ctl.on && ['PUT', 'POST', 'DELETE'].includes(route.request().method())) {
                    return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: 'fail' });
                }
                return route.fallback();
            });
            return ctl;
        };
        /** 面と帯を同じ1回の読みで測る (帯の下端は端末の字幅で変わるので、定数で持たない) */
        const underBand = (page, fieldSel) => page.evaluate((fieldSel) => {
            const vv = window.visualViewport;
            const visBottom = vv.offsetTop + vv.height;
            const ov = document.getElementById('widget-settings-overlay');
            const panel = ov.querySelector('.widget-settings-panel').getBoundingClientRect();
            const field = document.querySelector(fieldSel).getBoundingClientRect();
            const band = document.querySelector('#app-status-bar .status-urgent');
            const onTop = (el) => { const b = el.getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e && el.contains(e); };
            return {
                band: !!band,
                panelAboveKeyboard: panel.bottom <= visBottom + 0.5,
                fieldVisible: field.top >= vv.offsetTop - 0.5 && field.bottom <= visBottom + 0.5,
                panelBelowBand: !!band && panel.top >= band.getBoundingClientRect().bottom - 0.5,
                titleOnTop: onTop(ov.querySelector('.wst-title')),
                closeOnTop: onTop(ov.querySelector('.widget-settings-close')),
            };
        }, fieldSel);
        const UNDER_BAND = { band: true, panelAboveKeyboard: true, fieldVisible: true, panelBelowBand: true, titleOnTop: true, closeOnTop: true };
        const config = (mock, id) => {
            const main = JSON.parse(mock.store.get('private/main.json') || '{}');
            return (main.home?.widgets || []).find(w => w.id === id)?.config || {};
        };

        test('K1/K4: 年間読書目標の欄にフォーカスして可視域を縮めると、面がキーボードの上に載り、戻すと元に戻る', async ({ page }) => {
            await boot(page);
            await openSettings(page, 'year-goal');
            const input = dialog(page).locator('input').first();
            await expect(input).toBeFocused();
            const before = await geo(page, '#wst-f0');
            await setVV(page, 336);
            await expect.poll(async () => { const g = await geo(page, '#wst-f0'); return [g.panelIn, g.head, g.close, g.field]; }).toEqual([true, true, true, true]);
            await input.fill('30');
            // K4: 可視域を戻すと、面の下端・高さは開いた時と同じ
            await setVV(page, 0);
            await expect.poll(async () => { const g = await geo(page, '#wst-f0'); return [Math.round(g.panelBottom - before.panelBottom), Math.round(g.panelH - before.panelH)]; }).toEqual([0, 0]);
            await page.locator('.widget-settings-close').click();
            await expect(dialog(page)).toHaveCount(0);
            // 閉じた後に印・変数・購読が残らない (縮めても何も付かない)
            await setVV(page, 336);
            expect(await page.evaluate(() => document.querySelectorAll('[data-kb-aware], [data-kb-open]').length)).toBe(0);
        });

        test('K2: ブラウザが先に寄せた形 (offsetTop が 0 でない) でも、欄・題・×が可視域の中', async ({ page }) => {
            await boot(page);
            await openSettings(page, 'year-goal');
            await setVV(page, 336, 120);
            await expect.poll(async () => { const g = await geo(page, '#wst-f0'); return [g.panelIn, g.head, g.close, g.field]; }).toEqual([true, true, true, true]);
        });

        test('K3: 欄8つの高い面で最後の欄にフォーカスしても題と×が残り、欄は面の中で送られて見える', async ({ page }) => {
            await boot(page);
            await openSettings(page, 'probe8');
            await setVV(page, 336);
            await dialog(page).locator('#wst-f7').focus();
            await expect.poll(async () => { const g = await geo(page, '#wst-f7'); return [g.panelIn, g.head, g.close, g.field]; }).toEqual([true, true, true, true]);
        });

        test('K3c: 窓ごと縮む形 (Android) でも、最後の欄は面の中で送られて見える', async ({ page }) => {
            await boot(page);
            await openSettings(page, 'probe8');
            await dialog(page).locator('#wst-f7').focus();
            await page.setViewportSize({ width: 390, height: 508 });
            await page.evaluate(() => { const vv = window.visualViewport; vv.height = window.innerHeight; vv.offsetTop = 0; vv.dispatchEvent(new Event('resize')); });
            await expect.poll(async () => { const g = await geo(page, '#wst-f7'); return [g.panelIn, g.head, g.close, g.field]; }).toEqual([true, true, true, true]);
        });

        test('K3b: 保存の失敗の帯が先に出ている時、設定を開いてキーボードを出しても、題と×は帯の下に残る', async ({ page }) => {
            await shortenSyncRetryForTest(page);
            await boot(page);
            const writes = await failWrites(page);
            writes.on = true;
            await openSettings(page, 'year-goal');
            const input = dialog(page).locator('input').first();
            await input.fill('31');
            await input.press('Enter');
            await page.locator('.widget-settings-close').click();
            await expect(dialog(page)).toHaveCount(0);
            await expect(page.locator(BAND)).toHaveCount(1, { timeout: 20_000 });
            await openSettings(page, 'probe8');
            await setVV(page, 336);
            await dialog(page).locator('#wst-f7').focus();
            await expect.poll(() => underBand(page, '#wst-f7')).toEqual(UNDER_BAND);
        });

        test('K3d: 設定を開いてキーボードも出た後に保存の失敗の帯が出ても、何も触らずに題と×が帯の下に残る', async ({ page }) => {
            await shortenSyncRetryForTest(page);
            await boot(page);
            const writes = await failWrites(page);
            await openSettings(page, 'probe8');
            await setVV(page, 336);
            writes.on = true;
            await dialog(page).locator('#wst-f0').fill('abc');
            await dialog(page).locator('#wst-f7').focus(); // 欄1 を離れると保存が走り、失敗する。この後は何も触らない
            await expect(page.locator(BAND)).toHaveCount(1, { timeout: 20_000 });
            await expect.poll(() => underBand(page, '#wst-f7')).toEqual(UNDER_BAND);
            // 自動の再試行が尽きると行の文が替わり、「確認」が付いて帯が高くなる (iPhone の字幅)。その後も同じ
            await expect(page.locator(BAND).getByRole('button', { name: '確認', exact: true })).toBeVisible({ timeout: 20_000 });
            await expect.poll(() => underBand(page, '#wst-f7')).toEqual(UNDER_BAND);
        });

        test('K3e: 帯が自動の再試行で消えたら、何も触らずに面が元の高さへ戻る', async ({ page }) => {
            await shortenSyncRetryForTest(page, [1500, 1500, 1500]);
            await boot(page);
            const writes = await failWrites(page);
            await openSettings(page, 'probe8');
            await setVV(page, 336);
            await dialog(page).locator('#wst-f0').fill('abc');
            const size = () => page.locator('.widget-settings-panel').evaluate((el) => { const b = el.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height)]; });
            const before = await size();
            writes.on = true;
            await dialog(page).locator('#wst-f7').focus();
            await expect(page.locator(BAND)).toHaveCount(1, { timeout: 20_000 });
            await expect.poll(() => underBand(page, '#wst-f7')).toEqual(UNDER_BAND);
            writes.on = false;
            await expect(page.locator(BAND)).toHaveCount(0, { timeout: 20_000 });
            await expect.poll(size).toEqual(before);
        });

        test('K5: 1280 では何も変わらない (印が付かない・カードの下の置き場のまま)', async ({ page }) => {
            await boot(page, { width: 1280, height: 900 });
            await openSettings(page, 'year-goal');
            const ov = page.locator('#widget-settings-overlay');
            await expect(ov).toHaveClass(/is-anchored/);
            const top0 = await page.locator('.widget-settings-panel').evaluate(el => el.getBoundingClientRect().top);
            await setVV(page, 336);
            await expect(ov).not.toHaveAttribute('data-kb-aware', '');
            expect(await page.locator('.widget-settings-panel').evaluate(el => el.getBoundingClientRect().top)).toBe(top0);
        });

        test('K6: visualViewport が無い形でも開閉と保存ができる', async ({ page }) => {
            const mock = await boot(page, { fakeVV: false });
            await openSettings(page, 'year-goal');
            const input = dialog(page).locator('input').first();
            await input.fill('41');
            await input.press('Enter');
            await page.locator('.widget-settings-close').click();
            await expect(dialog(page)).toHaveCount(0);
            await expect.poll(() => config(mock, 'year-goal').goal).toBe(41);
        });

        // 論点ロ: 打ったまま (change の前に) 閉じても値が入る。どの道でも
        for (const way of ['Esc', '戻る', '×', '枠外']) {
            test(`論点ロ: 打ったまま ${way} で閉じても値が入る`, async ({ page }) => {
                const mock = await boot(page);
                await openSettings(page, 'year-goal');
                const input = dialog(page).locator('input').first();
                await input.pressSequentially('37');
                if (way === 'Esc') await page.keyboard.press('Escape');
                else if (way === '戻る') await page.goBack();
                else if (way === '×') await page.locator('.widget-settings-close').click();
                else await page.mouse.click(195, 40);
                await expect(dialog(page)).toHaveCount(0);
                await expect.poll(() => config(mock, 'year-goal').goal).toBe(37);
            });
        }
    });
}
