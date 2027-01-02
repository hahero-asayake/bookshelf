// イシュー#1165: プラグイン1件のページ (面 plugin-page・設計書24 の M-3)。設定の窓は無くなり、このページに替わった。
// 起動の読込から通す (保存先＝ハブの模擬・helpers/plugin-store.js)。一覧の行 → ページ → 操作 → 保存先と画面を見る。
import { createHash } from 'node:crypto';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { STANDARD_IDS } from './helpers/standard-plugins.js';

const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.1.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } });
const OLD_LINE = '\n// 古い版\n';
const OWN = {
    'manifest.json': JSON.stringify({ id: 'my-note', name: '自分のメモ', version: '1.2.3', description: '自分で作ったプラグインです。', about: 'ページに出す全文です。', whenOff: 'オフの間、自分のメモは表示されません。' }),
    'index.js': 'export function activate(api) { api.registerSettings((host) => { host.innerHTML = \'<input type="text" class="mine" aria-label="自分の設定">\'; }); }\n',
};
const BROKEN = { 'manifest.json': JSON.stringify({ id: 'broken-one', name: '壊れた物', version: '0.0.1' }), 'index.js': 'export function activate() { throw new Error("boom-internal"); }\n' };

// old: 中身を古くする公式の id (配布と違う＝更新あり)
function storePlugins({ old = [], own = true } = {}) {
    const out = {};
    for (const id of STANDARD_IDS) {
        const d = samplePlugin(id);
        const m = old.includes(id) ? JSON.stringify({ ...JSON.parse(d['manifest.json']), version: '0.0.9' }) : d['manifest.json'];
        const i = old.includes(id) ? d['index.js'] + OLD_LINE : d['index.js'];
        out[id] = { 'manifest.json': m, 'index.js': i, '.seed': seedOf(m, i) };
    }
    if (own) { out['my-note'] = OWN; out['broken-one'] = BROKEN; }
    return out;
}

async function boot(page, { width = 1280, hash = '', ...opts } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const mock = await bootWithPluginStore(page, { plugins: opts.store || storePlugins(opts), failGet: opts.failGet });
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    if (hash) await page.evaluate((h) => { location.hash = h; }, hash);
    return { ...mock, errors };
}
const body = (page) => page.locator('#plugin-page-body');
const title = (page) => page.locator('#plugins-page-title');
const card = (page, id) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${id}"]`);
const box = (page, key) => body(page).locator(`[data-plugin-box="${key}"]`);
const act = (page, name) => body(page).locator(`[data-act="${name}"]`);
const stack = (page) => page.evaluate(() => ((history.state && history.state.nav && history.state.nav.faces) || []).map((f) => f.id));
const switchOf = (page, name) => body(page).locator('.toggle-switch', { has: page.locator(`[data-act="${name}"]`) });

async function openItem(page, id) {
    if (!(await page.locator('#plugins-page.show').count())) await openSettingsByClick(page, 'plugins-section');
    await card(page, id).locator('.plugin-row-open').click();
    await expect(box(page, 'info')).toBeVisible();
}

for (const width of [1280, 390]) {
    test(`箱と行の順・字・下のメニュー。窓は DOM に出来ない (${width})`, async ({ page }) => {
        const { errors } = await boot(page, { width });
        await openItem(page, 'my-note');
        await expect(title(page)).toHaveText('自分のメモ');
        await expect(page.locator('#plugins-page-back')).toHaveAttribute('aria-label', '前の画面へ戻る');
        expect((await page.locator('#plugins-page-back').innerText()).trim()).toBe('');
        await expect(body(page).locator('.ui-group-title')).toHaveText(['機能', '情報']);
        await expect(box(page, 'feature').locator('.ui-row-name')).toHaveText(['説明', '有効']);
        await expect(box(page, 'feature').locator('.ui-row-desc')).toHaveText(['ページに出す全文です。', 'オフの間、自分のメモは表示されません。']);
        await expect(box(page, 'feature').locator('.plugin-page-custom input.mine')).toBeVisible();
        await expect(box(page, 'info').locator('.ui-row-name')).toHaveText(['バージョン', '削除']);
        await expect(box(page, 'info').locator('.ui-row-desc')).toHaveText('1.2.3');
        // URL は一覧と同じ・窓は無い・一覧は隠れている
        expect(await page.evaluate(() => location.hash)).toBe('#/plugins');
        await expect(page.locator('#plugins-page-body')).toBeHidden();
        await expect(page.locator('#plugin-settings-modal, .plugin-settings-modal')).toHaveCount(0);
        if (width === 390) await expect(page.locator('#mobile-bottom-nav')).toBeInViewport({ ratio: 1 });
        // 横にはみ出さない
        expect(await body(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
        // 公式の物: 削除は出ない・whenOff が無い時の文
        await page.locator('#plugins-page-back').click();
        await openItem(page, 'author-grouping');
        await expect(act(page, 'delete')).toHaveCount(0);
        await expect(box(page, 'button')).toHaveCount(0);
        expect(errors).toEqual([]);
    });

    test(`「←」・「戻る」・Esc は1段ずつ (1件 → 一覧 → 設定の一覧)・読み直しても同じページ (${width})`, async ({ page }) => {
        const { errors } = await boot(page, { width });
        await openSettingsByClick(page, 'plugins-section');
        for (const how of ['button', 'back', 'esc']) {
            await openItem(page, 'dark-theme');
            expect(await stack(page)).toEqual(['settings-modal', 'plugins-page', 'plugin-page']);
            if (how === 'button') await page.locator('#plugins-page-back').click();
            else if (how === 'back') await page.goBack();
            else await page.keyboard.press('Escape');
            await expect(page.locator('#plugins-page-body'), how).toBeVisible();
            await expect(title(page), how).toHaveText('プラグイン');
            await expect.poll(() => stack(page), how).toEqual(['settings-modal', 'plugins-page']);
        }
        // 進むで同じページ
        await openItem(page, 'dark-theme');
        await page.goBack();
        await expect(page.locator('#plugins-page-body')).toBeVisible();
        await page.goForward();
        await expect(title(page)).toHaveText('ダークテーマ');
        await expect(box(page, 'info')).toBeVisible();
        // 読み直し
        await page.reload();
        await waitForAppLoaded(page);
        await expect(title(page)).toHaveText('ダークテーマ', { timeout: 15_000 });
        await expect(box(page, 'info')).toBeVisible({ timeout: 15_000 });
        await expect(body(page).getByText('読み込めませんでした')).toHaveCount(0);
        for (const want of [['settings-modal', 'plugins-page'], ['settings-modal'], []]) {
            await page.keyboard.press('Escape');
            await expect.poll(() => stack(page)).toEqual(want);
        }
        await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test(`設定のメニューを押すと、1件のページから設定の一覧へ1回で着く (${width})`, async ({ page }) => {
        const { errors } = await boot(page, { width });
        await openItem(page, 'dark-theme');
        await page.locator(width === 390 ? '[data-mobile-nav="settings"]' : '#sidebar-settings').click();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect.poll(() => stack(page)).toEqual(['settings-modal']);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/settings');
        expect(errors).toEqual([]);
    });
}

test('有効: 切るとボタンが消え、入れると戻る。「自動の本棚」を開いたまま切っても画面は閉じず、閉じると「すべての本」', async ({ page }) => {
    const { store, errors } = await boot(page, { hash: '#/bookshelf/~favorites' });
    await expect(page.locator('.tree-node-smart')).toHaveCount(1);
    await openItem(page, 'smart-shelves');
    await switchOf(page, 'enable').click();
    await expect(page.locator('.tree-node-smart')).toHaveCount(0);
    await expect(act(page, 'enable')).not.toBeChecked();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/);
    await expect(title(page)).toHaveText('自動の本棚');
    await expect.poll(() => JSON.parse(store.get('private/settings.json') || '{}').disabledPlugins).toEqual(['smart-shelves']);
    await expect.poll(() => stack(page)).toEqual(['settings-modal', 'plugins-page', 'plugin-page']);
    for (const want of [2, 1, 0]) { await page.keyboard.press('Escape'); await expect.poll(async () => (await stack(page)).length).toBe(want); }
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/bookshelf/all');
    await openItem(page, 'smart-shelves');
    await switchOf(page, 'enable').click();
    await expect(page.locator('.tree-node-smart')).toHaveCount(1);
    await expect(act(page, 'enable')).toBeChecked();
    // 開いたまま切って、同じ画面で入れ直した時は、閉じると元の自動の本棚
    for (const want of [2, 1, 0]) { await page.keyboard.press('Escape'); await expect.poll(async () => (await stack(page)).length).toBe(want); }
    await page.evaluate(() => { location.hash = '#/bookshelf/~favorites'; });
    await expect(page.locator('#current-bookshelf-title')).toContainText('お気に入り');
    await openItem(page, 'smart-shelves');
    await switchOf(page, 'enable').click();
    await expect(page.locator('.tree-node-smart')).toHaveCount(0);
    await switchOf(page, 'enable').click();
    await expect(page.locator('.tree-node-smart')).toHaveCount(1);
    for (const want of [2, 1, 0]) { await page.keyboard.press('Escape'); await expect.poll(async () => (await stack(page)).length).toBe(want); }
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/bookshelf/~favorites');
    await expect(page.locator('#current-bookshelf-title')).toContainText('お気に入り');
    expect(errors).toEqual([]);
});

test('更新: 今の版と新しい版が出て、押すと［更新中］→ 保存先が配布と同じになる。途中で「←」で出ても残らない', async ({ page }) => {
    const { store, errors } = await boot(page, { old: ['dark-theme', 'widget-pack'] });
    const dist = samplePlugin('dark-theme');
    await openItem(page, 'dark-theme');
    await expect(box(page, 'info').locator('.ui-row-desc')).toHaveText(`今の版 0.0.9・新しい版 ${JSON.parse(dist['manifest.json']).version}`);
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route(`${PLUGIN_STORE_HUB}/data/batch`, async (route) => { if (/dark-theme|widget-pack/.test(route.request().postData() || '')) await gate; await route.fallback(); });
    await act(page, 'update').click();
    await expect(act(page, 'update')).toHaveText('更新中');
    await expect(act(page, 'update')).toHaveAttribute('aria-disabled', 'true');
    await page.locator('#plugins-page-back').click();
    await expect(page.locator('#plugins-page-body')).toBeVisible();
    await openItem(page, 'dark-theme'); // 走っている間に戻ると、まだ［更新中］
    await expect(act(page, 'update')).toHaveText('更新中');
    release();
    await expect(page.locator('.toast', { hasText: '「ダークテーマ」を更新しました。' })).toBeVisible();
    await expect(act(page, 'update')).toHaveCount(0);
    await expect(box(page, 'info').locator('.ui-row-desc')).toHaveText(JSON.parse(dist['manifest.json']).version);
    expect(store.get('plugins/dark-theme/index.js')).toBe(dist['index.js']);
    expect(errors).toEqual([]);
});

test('更新・削除が失敗した時は赤い知らせが出て、ボタンは元の字に戻る', async ({ page }) => {
    const { store, errors } = await boot(page, { old: ['dark-theme'] });
    await page.route(`${PLUGIN_STORE_HUB}/data/batch`, (route) => (/plugins\//.test(route.request().postData() || '') ? route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' }) : route.fallback()));
    await openItem(page, 'dark-theme');
    await act(page, 'update').click();
    await expect(page.locator('.toast-error', { hasText: '更新できませんでした' })).toBeVisible({ timeout: 20_000 });
    await expect(act(page, 'update')).toHaveText('更新');
    await expect(act(page, 'update')).not.toHaveAttribute('aria-disabled', 'true');
    await page.locator('#plugins-page-back').click();
    await openItem(page, 'my-note');
    await act(page, 'delete').click();
    await expect(page.locator('.cfm-message')).toContainText('取り消せません。');
    await page.locator('.cfm-ok').click();
    await expect(page.locator('.toast-error', { hasText: '削除できませんでした' })).toBeVisible({ timeout: 20_000 });
    await expect(act(page, 'delete')).toHaveText('削除');
    await expect(title(page)).toHaveText('自分のメモ');
    await expect(body(page).locator('input.mine')).toBeVisible(); // 動いたまま
    expect(store.has('plugins/my-note/manifest.json')).toBe(true);
    expect(errors).toEqual([]);
});

test('削除: 確認でやめると残り、消すと一覧へ戻って知らせが出る。消した物の「進む」は一覧', async ({ page }) => {
    const { store, errors } = await boot(page);
    await openItem(page, 'my-note');
    await act(page, 'delete').click();
    await page.locator('.cfm-cancel').click();
    await expect(title(page)).toHaveText('自分のメモ');
    await act(page, 'delete').click();
    await page.locator('.cfm-ok').click();
    await expect(page.locator('.toast', { hasText: 'プラグイン「自分のメモ」を削除しました。' })).toBeVisible();
    await expect(page.locator('#plugins-page-body')).toBeVisible();
    await expect(card(page, 'my-note')).toHaveCount(0);
    expect([...store.keys()].filter((p) => p.startsWith('plugins/my-note/'))).toEqual([]);
    await expect.poll(() => stack(page)).toEqual(['settings-modal', 'plugins-page']);
    await page.goForward();
    await expect(page.locator('#plugins-page-body')).toBeVisible();
    await expect.poll(() => stack(page)).toEqual(['settings-modal', 'plugins-page']);
    expect(errors).toEqual([]);
});

const shownButtons = (page) => page.locator('#header-controls .plugin-ui-label').allTextContents();
for (const [name, width, icon, words] of [['縦', 1280, false, ['上', '上へ', '下へ']], ['横・絵だけ', 1280, true, ['左', '左へ', '右へ']], ['横・引き出し', 390, false, ['左', '左へ', '右へ']]]) {
    test(`左の列の下のボタンの順番 (${name})・「ボタンを表示」で消して戻す`, async ({ page }) => {
        const { errors } = await boot(page, { width });
        if (icon) {
            await openSettingsByClick(page, 'display-section');
            await page.locator('#setting-plugin-button-label').selectOption('icon');
            await page.keyboard.press('Escape');
            await page.locator('#settings-master .settings-cat[data-cat="plugins-section"]').click();
        }
        await openItem(page, 'dark-theme');
        const before = await shownButtons(page);
        expect(before).toHaveLength(2);
        const at = before.indexOf('ダークテーマ');
        const order = box(page, 'button').locator('[data-order-rows] .ui-row');
        await expect(body(page).locator('.ui-group-title')).toHaveText(['機能', '左の列の下のボタン', '情報']);
        await expect(order.locator('.ui-row-name')).toHaveText('「ダークテーマ」の順番');
        await expect(order.locator('.ui-row-desc')).toHaveText(`2個のうち${words[0]}から${at + 1}番目`);
        await expect(order.locator('.btn')).toHaveText([words[1], words[2]]);
        await expect(order.locator('.btn').nth(at)).toHaveAttribute('aria-disabled', 'true');
        await order.locator('.btn').nth(1 - at).click();
        await expect.poll(() => shownButtons(page)).toEqual([...before].reverse());
        await expect(order.locator('.ui-row-desc')).toHaveText(`2個のうち${words[0]}から${2 - at}番目`);
        // 隠すと順番の行も消える。機能は動いたまま・同じ所から戻せる
        await switchOf(page, 'show-button').click();
        await expect.poll(() => shownButtons(page)).toEqual(['シリーズまとめ']);
        await expect(order).toHaveCount(0);
        await expect(act(page, 'enable')).toBeChecked();
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_deviceSettings') || '{}').hiddenPluginButtons)).toEqual(['dark-theme']);
        await expect(switchOf(page, 'show-button')).toBeVisible();
        await switchOf(page, 'show-button').click();
        await expect(order.locator('.ui-row-name')).toHaveText('「ダークテーマ」の順番');
        await expect.poll(() => shownButtons(page)).toHaveLength(2);
        expect(errors).toEqual([]);
    });
}

test('ページを開いたままボタンの並びが横から縦に替わると、順番の字も「左から」から「上から」に替わる', async ({ page }) => {
    const { errors } = await boot(page);
    await page.addStyleTag({ content: '#header-controls .plugin-button-item { flex: 0 0 auto; width: 40%; overflow: hidden; }' });
    await openItem(page, 'dark-theme');
    const order = box(page, 'button').locator('[data-order-rows] .ui-row');
    await expect(order.locator('.ui-row-desc')).toContainText('左から');
    await order.locator('.btn').nth(1).focus();
    await page.addStyleTag({ content: '#header-controls .plugin-button-item { width: 100%; }' });
    await expect(order.locator('.ui-row-desc')).toContainText('上から');
    await expect(order.locator('.btn')).toHaveText(['上へ', '下へ']);
    await expect(order.locator('.btn').nth(1)).toBeFocused();
    expect(errors).toEqual([]);
});

test('読み込めない時: 一番上に理由と［再読み込み］。元の英語の文は出さない。読めるようになると消える', async ({ page }) => {
    let down = true;
    const { errors } = await boot(page, { width: 390, failGet: (p) => down && p === 'plugins/my-note/index.js' });
    await openItem(page, 'my-note');
    await expect(box(page, 'feature').locator('.ui-row-name')).toHaveText(['読み込めませんでした', '説明', '有効']);
    await expect(box(page, 'feature').locator('.ui-row-desc.is-error')).toHaveText('通信の状態を確認し、もう一度読み込んでください。');
    await act(page, 'reload').click();
    await expect(page.locator('.toast-error', { hasText: '読み込めませんでした' })).toBeVisible();
    await expect(act(page, 'reload')).toHaveText('再読み込み');
    down = false;
    await act(page, 'reload').click();
    await expect(act(page, 'reload')).toHaveCount(0);
    await expect(body(page).locator('input.mine')).toBeVisible();
    // 中身の誤り
    await page.locator('#plugins-page-back').click();
    await openItem(page, 'broken-one');
    await expect(box(page, 'feature').locator('.ui-row-desc.is-error')).toHaveText('プラグインの中身に誤りがあります。');
    await expect(body(page)).not.toContainText('boom-internal');
    expect(errors).toEqual([]);
});

test('メモテンプレート: 「読書ノートのテンプレート」の行からテンプレートのページへ。戻ると同じ1件のページ', async ({ page }) => {
    const { errors } = await boot(page, { width: 390 });
    await openItem(page, 'memo-templates');
    await expect(box(page, 'feature').locator('.ui-row-name')).toHaveText(['説明', '有効', '読書ノートのテンプレート']);
    await act(page, 'templates').click();
    await expect(page.locator('#book-memo-tpl-page')).toHaveClass(/show/);
    const back = page.locator('#book-memo-tpl-page-back');
    await expect(back).toHaveAttribute('aria-label', '前の画面へ戻る');
    expect((await back.innerText()).trim()).toBe('');
    await back.click();
    await expect(page.locator('#book-memo-tpl-page')).not.toHaveClass(/show/);
    await expect(title(page)).toHaveText('メモテンプレート');
    await expect.poll(() => stack(page)).toEqual(['settings-modal', 'plugins-page', 'plugin-page']);
    expect(errors).toEqual([]);
});

test('読み直しの間に消えた id は一覧を出し、段も残らない', async ({ page }) => {
    const { store, errors } = await boot(page);
    await openItem(page, 'my-note');
    for (const k of [...store.keys()].filter((p) => p.startsWith('plugins/my-note/'))) store.delete(k);
    await page.reload();
    await waitForAppLoaded(page);
    await expect(page.locator('#plugins-page-body')).toBeVisible({ timeout: 15_000 });
    await expect(title(page)).toHaveText('プラグイン');
    await expect.poll(() => stack(page)).toEqual(['settings-modal', 'plugins-page']);
    expect(errors).toEqual([]);
});

test('端末に残った履歴の写しに旧い窓の段 (plugin-settings-modal) が在っても、読み直しは例外にならず操作できる', async ({ page }) => {
    const { errors } = await boot(page);
    await openSettingsByClick(page, 'plugins-section');
    await expect(card(page, 'dark-theme')).toBeVisible();
    await page.evaluate(() => {
        const s = JSON.parse(JSON.stringify(history.state));
        s.nav.faces.push({ id: 'plugin-settings-modal', extra: { pluginId: 'dark-theme' } });
        history.pushState(s, '', location.href);
    });
    await page.reload();
    await waitForAppLoaded(page);
    await openItem(page, 'dark-theme');
    await expect(title(page)).toHaveText('ダークテーマ');
    expect(errors).toEqual([]);
});

// 値は設計書24 の M-3 と確定した絵。差は1px 以内
for (const [width, want] of [[1280, { headH: 52, titleL: 276, boxL: 370, boxW: 760, boxT: 106.5 }], [390, { headH: 52, titleL: 56, boxL: 16, boxW: 358, boxT: 98.5 }], [320, { headH: 52, titleL: 56, boxL: 16, boxW: 288, boxT: 98.5 }]]) {
    test(`1件のページの位置と大きさ (${width})`, async ({ page }, ti) => {
        await boot(page, { width, old: ['dark-theme'] });
        await openItem(page, 'dark-theme');
        await expect(act(page, 'update')).toBeVisible();
        const got = await page.evaluate(() => {
            const r = (s) => document.querySelector(s).getBoundingClientRect();
            const b = r('#plugin-page-body .ui-box'), t = r('#plugin-page-body .toggle-switch'), u = r('#plugin-page-body [data-act="update"]');
            const gap = [...document.querySelectorAll('#plugin-page-body .ui-group')].map((e) => e.getBoundingClientRect());
            return {
                headH: r('#plugins-page .plugins-page-header').height, titleL: r('#plugins-page-title').left, boxL: b.left, boxW: b.width, boxT: b.top,
                sw: t.width, sh: t.height, endR: b.right - t.right, btnH: u.height, btnEnd: b.right - u.right, groupGap: gap[1].top - gap[0].bottom,
                infoH: r('#plugin-page-body [data-plugin-box="info"] .ui-row').height,
                over: document.documentElement.scrollWidth - innerWidth, bodyOver: (() => { const e = document.getElementById('plugin-page-body'); return e.scrollWidth - e.clientWidth; })(),
            };
        });
        const all = { ...want, sw: 38, sh: 22, endR: 17, btnH: 36, btnEnd: 17, groupGap: 24, infoH: 58, over: 0, bodyOver: 0 };
        for (const [k, v] of Object.entries(all)) expect(Math.abs(got[k] - v), `${k}: ${got[k]} (決めは ${v})`).toBeLessThanOrEqual(1);
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${ti.project.name}-${width}.png` });
    });
}

// 07 の L1340: 設定を開いたまま URL を #/plugins に替えると、「戻る」が1回何も起きなかった
for (const width of [1280, 390]) {
    for (const from of ['list', 'cat']) {
        test(`設定 (${from}) を開いたまま URL を #/plugins に替えても、「戻る」は1回ずつ前の画面へ着く (${width})`, async ({ page }) => {
            const { errors } = await boot(page, { width, hash: '#/bookshelf/all' });
            await expect(page.locator('#current-bookshelf-title')).toBeVisible();
            await openSettingsByClick(page, from === 'cat' ? 'display-section' : undefined);
            const before = await stack(page);
            await page.evaluate(() => { location.hash = '#/plugins'; });
            await expect(page.locator('#plugins-page')).toHaveClass(/show/);
            await expect.poll(() => stack(page)).toEqual([...before, 'plugins-page']);
            await page.goBack();
            await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
            await expect.poll(() => stack(page)).toEqual(before);
            await expect(page.locator('#settings-back')).toBeVisible({ visible: from === 'cat' });
            if (from === 'cat') { await page.goBack(); await expect.poll(() => stack(page)).toEqual(['settings-modal']); }
            await page.goBack();
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
            await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/bookshelf/all');
            expect(errors).toEqual([]);
        });
    }
}

// ===== 一覧 (「公式」「拡張」の箱と行) =====
const LONG = '同じ著者の本と、同じシリーズの本と、同じ出版社の本をまとめて表示するプラグイン（古い本と新しい本の両方）';
const DESC8 = ['記事で選べる配色を12色追加', '本の詳細に同じ著者の本を表示', '暗い配色に切り替えるボタンを追加', '本の詳細に、線を引いた文を表示', '読書ノートに入れる定型文を登録', 'シリーズの本を第1巻だけ表示', '★5 の本が自動で入る本棚を追加', 'ホームに置ける読書目標などを追加'];
const openList = async (page) => { await openSettingsByClick(page, 'plugins-section'); await expect(card(page, 'widget-pack')).toBeVisible(); };
const group = (page, key) => page.locator(`[data-plugin-group="${key}"]`);
// 保存先の8個は説明と版が前の物。うち3個は中身 (index.js) も古い＝「更新あり」は3個だけで、画面の説明は8個とも配布の字
const OLD_TEXT = { version: '0.0.9', description: '前の説明です (registerDetailSection)。', about: undefined, whenOff: undefined };
function storeWithDesc(edit = {}) {
    const out = storePlugins({ old: ['dark-theme', 'highlights-builtin', 'widget-pack'], own: false });
    STANDARD_IDS.forEach((id) => {
        out[id]['manifest.json'] = JSON.stringify({ ...JSON.parse(out[id]['manifest.json']), ...OLD_TEXT, ...(edit[id] || {}) });
        out[id]['.seed'] = seedOf(out[id]['manifest.json'], out[id]['index.js']);
    });
    return out;
}

for (const width of [1280, 390, 320]) {
    test(`一覧の位置と大きさ・押せる範囲 (${width})`, async ({ page }, ti) => {
        const { errors } = await boot(page, { width, store: storeWithDesc() });
        await openList(page);
        await expect(page.locator('.plugin-update-badge')).toHaveCount(3);
        expect(await group(page, 'official').locator('.ui-row-desc').allTextContents()).toEqual(DESC8);
        await expect(group(page, 'official').locator('.plugin-row')).toHaveCount(8);
        expect(await group(page, 'official').locator('.plugin-row').evaluateAll((els) => els.map((e) => e.dataset.pluginId))).toEqual(STANDARD_IDS.slice().sort());
        await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.plugin-row-icon svg text')].length), '絵が字の代わりのまま残らない').toBe(0);
        await page.mouse.move(0, 0);
        const got = await page.evaluate(() => {
            const r = (e) => (typeof e === 'string' ? document.querySelector(e) : e).getBoundingClientRect();
            const rows = [...document.querySelectorAll('[data-plugin-group="official"] .plugin-row')];
            const b = r('[data-plugin-group="official"] .ui-box');
            const uniq = (f) => [...new Set(rows.map((x) => Math.round(f(x) * 10) / 10))];
            const hit = rows.map((row) => {
                const t = row.querySelector('.toggle-switch'), o = row.querySelector('.plugin-row-open');
                const scroller = document.getElementById('plugins-page-body');
                row.scrollIntoView({ block: 'center' });
                const tb = r(t), rb = r(row);
                const at = (x, y) => document.elementFromPoint(x, y);
                const corners = [[tb.left + 1, tb.top + 1], [tb.right - 1, tb.top + 1], [tb.left + 1, tb.bottom - 1], [tb.right - 1, tb.bottom - 1], [(tb.left + tb.right) / 2, (tb.top + tb.bottom) / 2]].every(([x, y]) => t.contains(at(x, y)));
                const rest = [];
                for (let x = rb.left + 12; x < rb.right - 11; x += 9) for (const y of [rb.top + 2, (rb.top + rb.bottom) / 2, rb.bottom - 2]) if (x < tb.left - 1 || x > tb.right + 1) rest.push(o.contains(at(x, y)) ? '' : `${row.dataset.pluginId} ${Math.round(x - rb.left)},${Math.round(y - rb.top)}`);
                return { corners, miss: rest.filter(Boolean), n: rest.length, w: tb.width, h: tb.height, sc: !!scroller };
            });
            document.getElementById('plugins-page-body').scrollTop = 0;
            const g = [...document.querySelectorAll('#plugin-list-section .ui-group')].map((e) => r(e));
            return {
                headH: r('#plugins-page .plugins-page-header').height, boxL: b.left, boxW: b.width, boxT: r('[data-plugin-group="official"] .ui-box').top, groupGap: g[1].top - g[0].bottom,
                rowH: uniq((x) => r(x).height), iconL: uniq((x) => r(x.querySelector('svg')).left), iconW: uniq((x) => r(x.querySelector('svg')).width), nameL: uniq((x) => r(x.querySelector('.ui-row-name')).left),
                badgeGap: rows.filter((x) => x.querySelector('.plugin-update-badge')).map((x) => { const n = document.createRange(); n.selectNodeContents(x.querySelector('.ui-row-name > span')); const b = r(x.querySelector('.plugin-update-badge')); return b.top > r(x).top + 24 ? 8 : b.left - n.getBoundingClientRect().right; }), togR: uniq((x) => r(x.querySelector('.toggle-switch-track')).right), togW: uniq((x) => r(x.querySelector('.toggle-switch-track')).width), togH: uniq((x) => r(x.querySelector('.toggle-switch-track')).height), chevR: uniq((x) => r(x.querySelector('.ui-row-end svg')).right), chevW: uniq((x) => r(x.querySelector('.ui-row-end svg')).width),
                descH: uniq((x) => r(x.querySelector('.ui-row-desc')).height), cut: rows.filter((x) => { const d = x.querySelector('.ui-row-desc'); return d.scrollWidth > d.clientWidth; }).map((x) => x.dataset.pluginId),
                addH: r('#plugin-add-open').height, addDescH: r('#plugin-add-open .ui-row-desc').height, over: document.documentElement.scrollWidth - innerWidth, bodyOver: (() => { const e = document.getElementById('plugins-page-body'); return e.scrollWidth - e.clientWidth; })(), hit,
            };
        });
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/list-${ti.project.name}-${width}.png` });
        const L = width === 1280 ? 370 : 16, W = width === 1280 ? 760 : width - 32;
        const want = { headH: 52, boxL: L, boxW: W, boxT: width === 1280 ? 106.5 : 98.5, groupGap: 24, iconL: L + 17, iconW: 20, nameL: L + 49, badgeGap: 8, togR: L + W - 45, togW: 38, togH: 22, chevR: L + W - 17, chevW: 16, descH: 19.5, over: 0, bodyOver: 0 };
        if (width !== 320) Object.assign(want, { rowH: 58, addH: 58 + (got.addDescH > 30 ? 19.5 : 0) }); // 追加の行の説明は、字の幅が広い書体 (CI) では390で2行に折れる
        for (const [k, v] of Object.entries(want)) for (const x of [].concat(got[k])) expect(Math.abs(x - v), `${k}: ${x} (決めは ${v})`).toBeLessThanOrEqual(1);
        if (width !== 320) expect(got.cut, '説明は1行に入る').toEqual([]);
        for (const h of got.hit) { expect(h.corners).toBe(true); expect(h.miss).toEqual([]); expect(h.n).toBeGreaterThan(30); expect(h.w).toBeGreaterThanOrEqual(44); expect(h.h).toBeGreaterThanOrEqual(44); }
        if (width !== 1280) {
            await expect(page.locator('#mobile-bottom-nav')).toBeInViewport({ ratio: 1 });
            await expect(page.locator('[data-mobile-nav="settings"]')).toHaveClass(/is-active/);
        }
        expect(errors).toEqual([]);
    });
}

// イシュー#1165: 説明の字だけが前の物なら「更新あり」にせず、配布の字を出す。配布を読めない時は保存先の字
for (const broken of [false, true]) {
    test(`公式の説明と「有効」の文は${broken ? '、配布を読めない時は保存先の字' : '配布の字'}`, async ({ page }) => {
        if (broken) await page.route('**/plugins-sample/**/manifest.json', (route) => route.fulfill({ status: 503, body: '' }));
        const { store, errors } = await boot(page, { width: 390, store: storeWithDesc() });
        const before = store.get('plugins/author-grouping/manifest.json');
        await openList(page);
        const dist = JSON.parse(samplePlugin('author-grouping')['manifest.json']);
        await expect(card(page, 'author-grouping').locator('.ui-row-desc')).toHaveText(broken ? '前の説明です。' : dist.description);
        await openItem(page, 'author-grouping');
        const desc = box(page, 'feature').locator('.ui-row-desc');
        await expect(desc).toHaveText(broken ? ['前の説明です。', 'オフの間、このプラグインの機能は使えません。'] : [dist.about, dist.whenOff]);
        await expect(box(page, 'info').locator('.ui-row-desc')).toHaveText('0.0.9');
        await expect(act(page, 'update')).toHaveCount(0);
        expect(store.get('plugins/author-grouping/manifest.json')).toBe(before); // 開いただけでは書かない
        expect(errors).toEqual([]);
    });
}

test('切り替えを押すとその場で替わり、ページは開かない。キーでも行 → 切り替えの順に届く', async ({ page }) => {
    const { store, errors } = await boot(page, { own: false });
    await openList(page);
    const off = () => JSON.parse(store.get('private/settings.json') || '{}').disabledPlugins || [];
    const sw = card(page, 'dark-theme').locator('[data-toggle-plugin]');
    await card(page, 'dark-theme').locator('.toggle-switch').click();
    await expect(sw).not.toBeChecked();
    await expect.poll(off).toEqual(['dark-theme']);
    await expect(page.locator('#plugin-page-body')).toBeHidden();
    expect(await stack(page)).toEqual(['settings-modal', 'plugins-page']);
    await expect(sw).toBeFocused(); // 描き直しても同じ切り替えに居る
    await page.keyboard.press('Space');
    await expect(sw).toBeChecked();
    await expect.poll(off).toEqual([]);
    await expect(sw).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(card(page, 'dark-theme').locator('.plugin-row-open')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(sw).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText('ダークテーマ');
    await page.keyboard.press('Escape');
    await expect(card(page, 'dark-theme').locator('.plugin-row-open')).toBeFocused();
    expect(errors).toEqual([]);
});

for (const width of [1280, 390]) {
    test(`長い名前・更新あり・読み込めない物・自分で追加した物が1個でも崩れない (${width})`, async ({ page }, ti) => {
        const store = storeWithDesc({ 'author-grouping': { name: LONG } });
        store['broken-one'] = BROKEN;
        store['dark-theme']['index.js'] = BROKEN['index.js'];
        const { errors } = await boot(page, { width, store });
        await openList(page);
        await expect(card(page, 'author-grouping').locator('.ui-row-name')).toContainText(LONG);
        for (const id of ['broken-one', 'dark-theme']) {
            await expect(card(page, id).locator('.ui-row-desc')).toHaveText('読み込めませんでした');
            await expect(card(page, id).locator('.ui-row-desc')).toHaveClass(/is-error/);
        }
        await expect(group(page, 'own').locator('.plugin-row')).toHaveCount(1);
        const geo = await page.evaluate(() => [...document.querySelectorAll('.plugin-row')].map((e) => {
            const r = (x) => x.getBoundingClientRect(), b = r(e), t = r(e.querySelector('.toggle-switch-track')), n = [...e.querySelectorAll('.ui-row-name > span')].map(r);
            return { id: e.dataset.pluginId, h: b.height, mid: Math.abs((t.top + t.bottom) / 2 - (b.top + b.bottom) / 2), nameOver: Math.max(...n.map((x) => x.right)) - t.left, cut: e.querySelector('.ui-row-name').scrollWidth - e.querySelector('.ui-row-name').clientWidth };
        }));
        for (const g of geo) {
            expect(g.mid, g.id).toBeLessThanOrEqual(1);
            expect(g.nameOver, g.id).toBeLessThanOrEqual(0);
            expect(g.cut, g.id).toBe(0);
            if (g.id === 'author-grouping') expect(g.h).toBeGreaterThan(75); else expect(Math.abs(g.h - 58), g.id).toBeLessThanOrEqual(1);
        }
        expect(await page.evaluate(() => { const e = document.getElementById('plugins-page-body'); return e.scrollWidth - e.clientWidth; })).toBe(0);
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/edge-${ti.project.name}-${width}.png` });
        expect(errors).toEqual([]);
    });
}

test('自分で追加した物が0個の時: 拡張の箱は「プラグインを追加」の行だけで、絞り込みの欄は出ない', async ({ page }) => {
    await boot(page, { own: false });
    await openList(page);
    await expect(group(page, 'own').locator('.ui-row-name')).toHaveText(['プラグインを追加']);
    await expect(group(page, 'own').locator('.ui-row-desc')).toHaveText(['GitHub の URL かフォルダから追加（開発者向け）']);
    await expect(page.locator('#plugin-search')).toBeHidden();
});

test('絞り込み: 自分で追加した物だけが絞られ、× と0件のボタンで字が消える', async ({ page }) => {
    await boot(page);
    await openList(page);
    const own = group(page, 'own').locator('.plugin-row:visible');
    const q = page.locator('#plugin-search');
    await expect(own).toHaveCount(2);
    await expect(page.locator('#plugin-search-clear')).toBeHidden();
    await q.fill('メモ');
    await expect(own).toHaveCount(1);
    await expect(group(page, 'official').locator('.plugin-row:visible')).toHaveCount(8);
    await page.locator('#plugin-search-clear').click();
    await expect(own).toHaveCount(2);
    await expect(q).toBeFocused();
    await q.fill('ない字');
    await expect(own).toHaveCount(0);
    await expect(group(page, 'own')).toContainText('該当なし');
    await page.getByRole('button', { name: '検索の語を消去' }).last().click();
    await expect(own).toHaveCount(2);
    await expect(q).toHaveValue('');
    await expect(q).toBeFocused();
    await expect(group(page, 'own')).not.toContainText('該当なし');
});

for (const width of [1280, 390]) {
    test(`「プラグインを追加」のページ: 中身・空で押した時の理由・戻り方・読み直し (${width})`, async ({ page }, ti) => {
        const { errors } = await boot(page, { width });
        await openList(page);
        const add = page.locator('#plugin-add-body');
        for (const how of ['button', 'back', 'esc']) {
            await page.locator('#plugin-add-open').click();
            await expect(title(page)).toHaveText('プラグインを追加');
            expect(await stack(page)).toEqual(['settings-modal', 'plugins-page', 'plugin-page']);
            if (how === 'button') await page.locator('#plugins-page-back').click();
            else if (how === 'back') await page.goBack();
            else await page.keyboard.press('Escape');
            await expect(add, how).toBeHidden();
            await expect(page.locator('#plugin-add-open'), how).toBeFocused();
            await expect.poll(() => stack(page), how).toEqual(['settings-modal', 'plugins-page']);
        }
        await page.locator('#plugin-add-open').click();
        await page.locator('#install-plugin-btn').click();
        await expect(page.locator('#plugin-install-error')).toHaveText('プラグインがある GitHub の場所（URL）を入力してください。');
        await expect(page.locator('#plugin-repo-url')).toBeFocused();
        await expect(add.locator('a[href*="plugin-dev.md"]')).toBeVisible();
        await expect(add).toContainText('plugins/<プラグインid>/');
        expect(await add.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/add-${ti.project.name}-${width}.png` });
        await page.reload();
        await waitForAppLoaded(page);
        await expect(title(page)).toHaveText('プラグインを追加', { timeout: 15_000 });
        await expect(add).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(add).toBeHidden();
        expect(errors).toEqual([]);
    });
}

test('無くした設定の保存データ: 並び順と、プラグインの絵の変更だけが起動で消え、ほかのボタンの分は残る', async ({ page }) => {
    await page.addInitScript(() => {
        if (sessionStorage.getItem('seeded1165')) return;
        sessionStorage.setItem('seeded1165', '1');
        localStorage.setItem('pluginOrderV1', '["widget-pack","dark-theme"]');
        localStorage.setItem('bookshelf_headerIconOverrides_v1', JSON.stringify({ 'plugin:dark-theme': 'star', 'view-toggle:list': 'list' }));
    });
    const { errors } = await boot(page);
    expect(await page.evaluate(() => [localStorage.getItem('pluginOrderV1'), localStorage.getItem('bookshelf_headerIconOverrides_v1')])).toEqual([null, '{"view-toggle:list":"list"}']);
    await openList(page);
    expect(await group(page, 'official').locator('.plugin-row').evaluateAll((els) => els.map((e) => e.dataset.pluginId))).toEqual(STANDARD_IDS.slice().sort());
    expect(errors).toEqual([]);
});

test('暗い配色: 箱・字・印の色が配色に付いてくる', async ({ page }, ti) => {
    await boot(page, { width: 390, store: storeWithDesc() });
    await page.evaluate(() => document.querySelector('#header-controls [data-header-item^="plugin:dark"] button').click());
    await openList(page);
    const c = await page.evaluate(() => {
        const s = (q) => getComputedStyle(document.querySelector(q));
        const v = (n) => { const d = document.createElement('i'); d.style.color = `var(${n})`; document.body.append(d); const x = getComputedStyle(d).color; d.remove(); return x; };
        return { box: s('[data-plugin-group="official"] .ui-box').backgroundColor === v('--panel'), body: s('.plugins-page-content').backgroundColor === v('--bg'), name: s('.plugin-row .ui-row-name').color === v('--fg'), desc: s('.plugin-row .ui-row-desc').color === v('--muted'), icon: s('.plugin-row-icon').color === v('--accent'), badge: s('.plugin-update-badge').color === v('--accent-strong'), dark: v('--panel') !== 'rgb(255, 255, 255)' };
    });
    expect(c).toEqual({ box: true, body: true, name: true, desc: true, icon: true, badge: true, dark: true });
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/dark-${ti.project.name}-390.png` });
});
