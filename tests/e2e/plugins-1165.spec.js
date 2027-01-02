// イシュー#1165: プラグイン1件のページ (面 plugin-page・設計書24 の M-3)。設定の窓は無くなり、このページに替わった。
// 起動の読込から通す (保存先＝ハブの模擬・helpers/plugin-store.js)。一覧の札の［設定］→ ページ → 操作 → 保存先と画面を見る。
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
    const mock = await bootWithPluginStore(page, { plugins: storePlugins(opts), failGet: opts.failGet });
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    if (hash) await page.evaluate((h) => { location.hash = h; }, hash);
    return { ...mock, errors };
}
const body = (page) => page.locator('#plugin-page-body');
const title = (page) => page.locator('#plugins-page-title');
const card = (page, id) => page.locator(`#plugin-list-section .plugin-card-v2[data-plugin-id="${id}"]`);
const box = (page, key) => body(page).locator(`[data-plugin-box="${key}"]`);
const act = (page, name) => body(page).locator(`[data-act="${name}"]`);
const stack = (page) => page.evaluate(() => ((history.state && history.state.nav && history.state.nav.faces) || []).map((f) => f.id));
const switchOf = (page, name) => body(page).locator('.toggle-switch', { has: page.locator(`[data-act="${name}"]`) });

async function openItem(page, id) {
    if (!(await page.locator('#plugins-page.show').count())) await openSettingsByClick(page, 'plugins-section');
    await card(page, id).locator('[data-settings-plugin]').click();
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
