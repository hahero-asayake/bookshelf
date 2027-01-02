// イシュー#1186 (設計書24 の P-6): 設定のスマホの左右の余白。設定の一覧・全部の項目のページ・プラグインの3つのページの白い箱が、
// 同じ実行の中で測った本棚管理の箱と同じ左端・同じ幅に並ぶ。スマホ (390) は左16・幅358。
// 項目は画面に出ている行から集める (後から項目が増えても、ここを直さずに見る)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openSettingsByClick, openPluginAdd, pluginRow } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin } from './helpers/plugin-store.js';

const read = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const HUB = 'https://mockhub.test';

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`設定の左右の余白 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        // 見えている白い箱の [左, 幅]。入れ子の時は外の箱だけ。同じ値は1つにまとめる
        const boxes = (page, root) => page.locator(root).evaluate((el) => {
            const all = [...el.querySelectorAll('.ui-box, .settings-cat-group')].filter((b) => b.offsetWidth && !b.parentElement.closest('.ui-box, .settings-cat-group'));
            return [...new Set(all.map((b) => { const r = b.getBoundingClientRect(); return JSON.stringify([r.left, r.width].map((v) => Math.round(v * 10) / 10)); }))].map((s) => JSON.parse(s));
        });
        async function shelvesBox(page) {
            if (phone) await page.locator('[data-mobile-nav="shelves"]').click();
            await page.locator('#sidebar-manage-bookshelves').click();
            await expect(page.locator('#shelves-page .shelf-row').first()).toBeVisible();
            const [box, ...rest] = await boxes(page, '#shelves-page');
            expect(rest).toEqual([]);
            if (phone) expect(box).toEqual([16, 358]);
            await page.goBack();
            await expect(page.locator('#shelves-page')).toBeHidden();
            return box;
        }

        test('設定の一覧と、全部の項目のページの箱が、本棚管理の箱と同じ左端・同じ幅', async ({ page }) => {
            // 管理者の項目も出るように、管理者でログインした人にする
            await page.route(`${HUB}/**`, (route) => {
                const path = new URL(route.request().url()).pathname;
                if (path === '/usage') return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576, isAdmin: true } });
                if (path === '/admin/reports') return route.fulfill({ json: { reports: [], hidden: [] } });
                return route.fulfill({ status: 404, json: {} });
            });
            await page.addInitScript(([u, l, hub]) => {
                localStorage.setItem('virtualBookshelf_userData', u);
                localStorage.setItem('virtualBookshelf_library', l);
                localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true, hub: { key: 'hk_test', apiBase: hub, email: 'admin@example.com', plan: 'free', isAdmin: true, siteId: 'sid' } }));
            }, [read('fixture-userdata.json'), read('fixture-library.json'), HUB]);
            await page.goto('index.html#/home');
            await waitForAppLoaded(page);
            const want = await shelvesBox(page);

            await openSettingsByClick(page);
            const cats = page.locator('#settings-master .settings-cat:visible');
            await expect(cats.filter({ hasText: '管理者' })).toBeVisible();
            expect(await boxes(page, '#settings-master'), '設定の一覧').toEqual([want]);
            const ids = (await cats.evaluateAll((els) => els.map((e) => e.dataset.cat))).filter((id) => id !== 'plugins-section'); // プラグインは別のページ＝次の試験
            expect(ids).toHaveLength(8);
            for (const id of ids) {
                await page.locator(`#settings-master .settings-cat[data-cat="${id}"]`).click();
                await expect(page.locator(`#${id}`)).toHaveClass(/pane-active/);
                expect.soft(await boxes(page, `#${id}`), id).toEqual([want]);
                await page.goBack();
                await expect(page.locator('#settings-master')).toBeVisible();
            }
        });

        test('プラグインの一覧・1件のページ・追加のページの箱も、本棚管理の箱と同じ左端・同じ幅', async ({ page }) => {
            await bootWithPluginStore(page, { plugins: { 'widget-pack': samplePlugin('widget-pack') } });
            const want = await shelvesBox(page);
            await openSettingsByClick(page, 'plugins-section');
            await expect(pluginRow(page, 'widget-pack')).toBeVisible();
            expect.soft(await boxes(page, '#plugins-page-body'), 'プラグインの一覧').toEqual([want]);
            await pluginRow(page, 'widget-pack').locator('.plugin-row-open').click();
            await expect(page.locator('#plugin-page-body [data-plugin-box="info"]')).toBeVisible();
            expect.soft(await boxes(page, '#plugin-page-body'), '1件のページ').toEqual([want]);
            await page.goBack();
            await openPluginAdd(page);
            expect.soft(await boxes(page, '#plugin-add-body'), '追加のページ').toEqual([want]);
        });
    });
}
