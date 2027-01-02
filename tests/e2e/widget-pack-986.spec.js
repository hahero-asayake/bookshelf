// イシュー#986: ピン留めメモを置いた1枚ごとに別の本文にする (widget-pack 0.6.0)。既定の並びと初めの本文の字。
// 保存先はハブの模擬 (tests/e2e/helpers/plugin-store.js)。リンク先は context.route で止め、本番へ通信しない。
// 行の鍵は行の config.memo。主 (main) は前のファイル pinned-memo.json・端末の鍵 bookshelf_pinnedMemo_v1 のまま、
// ほかは plugins/widget-pack/data/pinned-memo-<鍵>.json と bookshelf_pinnedMemo_v1:<鍵>。
// (1) 2枚が別々の本文になり、保存先にも別々のファイルで入る
// (2) 移行: 鍵の無い2枚の並び → 先頭に今の本文・2枚目は空・行に main と m2・pinned-memo.json は1バイトも変わらない
// (3) 再読み込みで保たれ、並びの順を入れ替えても本文は行に付いて動く
// (4) 別の端末 (新しい context・端末の記憶は空) で2枚とも同じ本文が出る
// (5) 古い版 0.5.0 の端末と並ぶ: 古い版が主に書いても2枚目のファイルと本文は残り、新しい版で開くと2枚とも出る
// (6) 外して足し直す・「元に戻す」
// (7) 既定の並び (空の保存先): PC は recent-books と today-pick が同じ行・ピン留めメモは全幅。スマホの位置は1件にまとめる
// (8) 初めの本文の字とリンク (/top が新しいタブ)
// 古い版の見本は tests/fixtures/widget-pack-0.5.0/ (0e4b7232 の plugins-sample/widget-pack をそのまま固めた物)。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { writePinnedMemo } from './helpers/pinned-memo.js';

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const OLD = {
    'manifest.json': readFileSync(here('../fixtures/widget-pack-0.5.0/manifest.json'), 'utf8'),
    'index.js': readFileSync(here('../fixtures/widget-pack-0.5.0/index.js'), 'utf8'),
};
const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const OLD_PACK = { ...OLD, '.seed': JSON.stringify({ version: '0.5.0', files: { 'manifest.json': sha(OLD['manifest.json']), 'index.js': sha(OLD['index.js']) } }, null, 2) };

const MAIN_FILE = 'plugins/widget-pack/data/pinned-memo.json';
const fileOf = (key) => (key === 'main' ? MAIN_FILE : `plugins/widget-pack/data/pinned-memo-${key}.json`);
const MEMO_KEY = 'bookshelf_pinnedMemo_v1';
const TOP = 'https://bookshelf.asayake.org/top';
const STARTER = `Asayake Reads で、ほかの人の記事を読めます。\n\n[ほかの人が公開した記事を見る](${TOP})`;

const cardsOf = (page) => page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo#"]');
const boxOf = (page, i) => cardsOf(page).nth(i).locator('textarea.widget-pinned-memo');
const viewOf = (page, i) => cardsOf(page).nth(i).locator('.wp-pm-view.md-body');
const remoteText = (mock, key) => { const t = mock.store.get(fileOf(key)); return t ? JSON.parse(t).text : null; };
const storedRows = (mock) => (JSON.parse(mock.store.get('private/main.json') || '{}').home || {}).widgets || [];
const memoKeys = (mock) => storedRows(mock).filter((w) => w.id === 'pinned-memo').map((w) => w.config?.memo ?? null);
const startupDone = (page) => expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
const layoutFiles = (widgets) => ({ 'private/main.json': JSON.stringify({ home: { widgets } }) });
const memoFile = (text) => JSON.stringify({ v: 1, text, at: '2026-12-19T00:00:00.000Z' });
/** 1枚の本文を読む: 読む表示が出ていれば「編集」を押さずに欄の値を見る (欄は隠れていても値を持つ) */
const textOf = (page, i) => boxOf(page, i).inputValue();

async function goHome(page) {
    await waitForHubStartupForTest(page);
    await startupDone(page);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
}
async function fillMemo(page, i, text) {
    // 0.7.0 は面 (#md-face) で書く・古い版はカードの中の欄 (イシュー#990)
    await writePinnedMemo(page, cardsOf(page).nth(i), text);
}
/** 保存先の写し (別の端末へ渡す) */
const snapshot = (mock) => Object.fromEntries([...mock.store.entries()].filter(([p]) => p.startsWith('private/main.json') || p.startsWith('plugins/widget-pack/data/')));

const TWO = [{ id: 'counter-total', span: 3 }, { id: 'pinned-memo', span: 6 }, { id: 'today-pick', span: 3 }, { id: 'pinned-memo', span: 6 }];

test.use({ viewport: { width: 1280, height: 900 } });

test('(2)(1)(3) 鍵の無い2枚の並び: 先頭に今の本文・2枚目は空・行に main と m2。打つと別々のファイルに入り、再読み込みと並べ替えで本文は行に付いて動く', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const before = memoFile('前からの本文');
    await page.addInitScript(([k, t]) => { if (!sessionStorage.getItem('seeded986')) { sessionStorage.setItem('seeded986', '1'); localStorage.setItem(k, t); } }, [MEMO_KEY, '前からの本文']);
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(TWO), [MAIN_FILE]: before } });
    await goHome(page);
    await expect(cardsOf(page)).toHaveCount(2, { timeout: 20_000 });

    // (2) 移行
    await expect.poll(() => textOf(page, 0), { timeout: 20_000 }).toBe('前からの本文');
    expect(await textOf(page, 1)).toBe('');
    await expect.poll(() => memoKeys(mock), { timeout: 20_000 }).toEqual(['main', 'm2']);
    expect(mock.store.get(MAIN_FILE)).toBe(before);
    expect(mock.store.has(fileOf('m2'))).toBe(false);
    expect(await page.evaluate((k) => localStorage.getItem(k), MEMO_KEY)).toBe('前からの本文');

    // (1) 2枚目にだけ打つ → 1枚目は変わらず、別のファイルに入る
    await fillMemo(page, 1, '二枚目の本文');
    await expect.poll(() => remoteText(mock, 'm2'), { timeout: 20_000 }).toBe('二枚目の本文');
    expect(await textOf(page, 0)).toBe('前からの本文');
    expect(mock.store.get(MAIN_FILE)).toBe(before);
    expect(await page.evaluate((k) => localStorage.getItem(k + ':m2'), MEMO_KEY)).toBe('二枚目の本文');

    // (3) 再読み込みで保たれる
    await page.reload();
    await goHome(page);
    await expect(cardsOf(page)).toHaveCount(2, { timeout: 20_000 });
    await expect.poll(() => textOf(page, 0), { timeout: 20_000 }).toBe('前からの本文');
    await expect.poll(() => textOf(page, 1), { timeout: 20_000 }).toBe('二枚目の本文');
    expect(memoKeys(mock)).toEqual(['main', 'm2']);

    // (3) 並べ替え: 保存先の並びで m2 を先頭へ動かして開き直すと、本文は行に付いて動く
    const rows = storedRows(mock);
    const m2 = rows.find((w) => w.config?.memo === 'm2');
    const reordered = [m2, ...rows.filter((w) => w !== m2)];
    const mainJson = JSON.parse(mock.store.get('private/main.json'));
    mainJson.home.widgets = reordered;
    mock.store.set('private/main.json', JSON.stringify(mainJson));
    await page.reload();
    await goHome(page);
    await expect(cardsOf(page)).toHaveCount(2, { timeout: 20_000 });
    await expect.poll(() => textOf(page, 0), { timeout: 20_000 }).toBe('二枚目の本文');
    await expect.poll(() => textOf(page, 1), { timeout: 20_000 }).toBe('前からの本文');
    expect(memoKeys(mock)).toEqual(['m2', 'main']);
    expect(errors).toEqual([]);
});

test('(4) 別の端末 (端末の記憶は空) でも2枚とも同じ本文が出る', async ({ page, browser }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(TWO), [MAIN_FILE]: memoFile('主の本文') } });
    await goHome(page);
    await expect.poll(() => memoKeys(mock), { timeout: 20_000 }).toEqual(['main', 'm2']);
    await fillMemo(page, 1, '二枚目の本文');
    await expect.poll(() => remoteText(mock, 'm2'), { timeout: 20_000 }).toBe('二枚目の本文');

    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await blockExternalForTest(ctx2);
    const p2 = await ctx2.newPage();
    try {
        await bootWithPluginStore(p2, { files: snapshot(mock) });
        await goHome(p2);
        await expect(cardsOf(p2)).toHaveCount(2, { timeout: 20_000 });
        await expect.poll(() => textOf(p2, 0), { timeout: 20_000 }).toBe('主の本文');
        await expect.poll(() => textOf(p2, 1), { timeout: 20_000 }).toBe('二枚目の本文');
    } finally {
        await ctx2.close();
    }
});

test('(5) 古い版 0.5.0 の端末が主に書いても2枚目のファイルと本文は残り、新しい版で開くと2枚とも出る', async ({ page, browser }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(TWO), [MAIN_FILE]: memoFile('主の本文') } });
    await goHome(page);
    await expect.poll(() => memoKeys(mock), { timeout: 20_000 }).toEqual(['main', 'm2']);
    await fillMemo(page, 1, '二枚目の本文');
    await expect.poll(() => remoteText(mock, 'm2'), { timeout: 20_000 }).toBe('二枚目の本文');
    const m2Before = mock.store.get(fileOf('m2'));

    // 古い版の端末: 鍵の入った並びを開くと、全部の行に主の本文が出る。主に書く
    const ctxOld = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await blockExternalForTest(ctxOld);
    const old = await ctxOld.newPage();
    let oldMock;
    try {
        oldMock = await bootWithPluginStore(old, { plugins: { 'widget-pack': OLD_PACK }, files: snapshot(mock) });
        await goHome(old);
        await expect(cardsOf(old)).toHaveCount(2, { timeout: 20_000 });
        await expect.poll(() => textOf(old, 0), { timeout: 20_000 }).toBe('主の本文');
        expect(await textOf(old, 1)).toBe('主の本文');
        await fillMemo(old, 0, '古い版で書いた主');
        await expect.poll(() => remoteText(oldMock, 'main'), { timeout: 20_000 }).toBe('古い版で書いた主');
        // 古い版は2枚目のファイルにも行の鍵にも触らない
        expect(oldMock.store.get(fileOf('m2'))).toBe(m2Before);
        expect(memoKeys(oldMock)).toEqual(['main', 'm2']);
    } finally {
        await ctxOld.close();
    }

    // 新しい版の端末で開き直す (古い版が書いた後の保存先)
    const ctxNew = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await blockExternalForTest(ctxNew);
    const neo = await ctxNew.newPage();
    try {
        await bootWithPluginStore(neo, { files: snapshot(oldMock) });
        await goHome(neo);
        await expect(cardsOf(neo)).toHaveCount(2, { timeout: 20_000 });
        await expect.poll(() => textOf(neo, 0), { timeout: 20_000 }).toBe('古い版で書いた主');
        await expect.poll(() => textOf(neo, 1), { timeout: 20_000 }).toBe('二枚目の本文');
    } finally {
        await ctxNew.close();
    }
});

async function removeMemo(page, i) {
    await cardsOf(page).nth(i).locator('.widget-menu-btn').click();
    await expect(page.locator('#widget-op-menu')).toBeVisible();
    await page.locator('#widget-op-menu .widget-remove-btn').click();
}
async function addMemo(page) {
    await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-add').click();
    await page.locator('#widget-picker-overlay .widget-picker-item[data-wid="pinned-memo"]').click();
}

test('(6) 1枚だけの人は外して足し直すと同じ本文・「元に戻す」でも同じ本文。main が在る所へ足した行は空', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles([{ id: 'today-pick', span: 6 }, { id: 'pinned-memo', span: 6 }]), [MAIN_FILE]: memoFile('ひとつの本文') } });
    await goHome(page);
    await expect.poll(() => textOf(page, 0), { timeout: 20_000 }).toBe('ひとつの本文');
    await expect.poll(() => memoKeys(mock), { timeout: 20_000 }).toEqual(['main']);

    // 外して「元に戻す」
    await removeMemo(page, 0);
    await expect(cardsOf(page)).toHaveCount(0);
    await page.locator('.toast').getByRole('button', { name: '元に戻す' }).click();
    await expect(cardsOf(page)).toHaveCount(1);
    await expect.poll(() => textOf(page, 0), { timeout: 10_000 }).toBe('ひとつの本文');
    await expect.poll(() => memoKeys(mock), { timeout: 20_000 }).toEqual(['main']);

    // 外して「ウィジェット追加」で足し直す (1枚だけ＝主)
    await removeMemo(page, 0);
    await expect(cardsOf(page)).toHaveCount(0);
    await addMemo(page);
    await expect(cardsOf(page)).toHaveCount(1, { timeout: 10_000 });
    await expect.poll(() => textOf(page, 0), { timeout: 10_000 }).toBe('ひとつの本文');
    await expect.poll(() => memoKeys(mock), { timeout: 20_000 }).toEqual(['main']);

    // main が在る所へもう1枚足す → 空の別の鍵
    await addMemo(page);
    await expect(cardsOf(page)).toHaveCount(2, { timeout: 10_000 });
    await expect.poll(() => memoKeys(mock).length, { timeout: 20_000 }).toBe(2);
    const keys = memoKeys(mock);
    expect(keys).toContain('main');
    const other = keys.find((k) => k !== 'main');
    expect(other).toMatch(/^x[a-z0-9]{8}$/);
    const idx = keys.indexOf(other);
    expect(await textOf(page, idx)).toBe('');
    expect(await textOf(page, keys.indexOf('main'))).toBe('ひとつの本文');
    expect(mock.store.get(MAIN_FILE)).toBe(memoFile('ひとつの本文'));
});

/** カードの位置 (id ごと・並びの順) */
const boxes = (page) => page.locator('#dashboard-grid .dashboard-widget').evaluateAll((cs) => cs.map((c) => {
    const r = c.getBoundingClientRect();
    return { id: String(c.dataset.widgetId || '').split('#')[0], x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
}));

test('(7)(8) 空の保存先・幅1280: recent-books と today-pick が同じ行・ピン留めメモは年間読書目標の右に半分ずつ並ぶ (イシュー#1188)。初めの本文の字とリンクが /top を新しいタブで開く', async ({ page, context }) => {
    const opened = [];
    await context.route('https://bookshelf.asayake.org/**', (route) => { opened.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>top</title>' }); });
    const mock = await bootWithPluginStore(page, {});
    await goHome(page);
    await expect(viewOf(page, 0)).toBeVisible({ timeout: 20_000 });
    const bs = await boxes(page);
    const rb = bs.find((b) => b.id === 'recent-books');
    const tp = bs.find((b) => b.id === 'today-pick');
    const pm = bs.find((b) => b.id === 'pinned-memo');
    expect(rb.y).toBe(tp.y);
    expect(tp.x).toBeGreaterThan(rb.x);
    const grid = await page.locator('#dashboard-grid').evaluate((g) => { const r = g.getBoundingClientRect(); const s = getComputedStyle(g); return { x: Math.round(r.left + parseFloat(s.paddingLeft)), w: Math.round(r.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) }; });
    const yg = bs.find((b) => b.id === 'year-goal');
    expect(Math.abs(pm.x + pm.w - (grid.x + grid.w))).toBeLessThanOrEqual(2);
    expect(Math.abs(yg.x - grid.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(pm.w - yg.w)).toBeLessThanOrEqual(1);
    expect(bs.filter((b) => b.id !== 'pinned-memo' && b.y < pm.y + pm.h && b.y + b.h > pm.y).map((b) => b.id)).toEqual(['year-goal']);
    expect(storedRows(mock).length === 0 || memoKeys(mock).every((k) => k === 'main')).toBe(true);

    // (8) 字とリンク
    await expect(viewOf(page, 0)).toContainText('Asayake Reads で、ほかの人の記事を読めます。');
    const link = viewOf(page, 0).locator('a');
    await expect(link).toHaveText('ほかの人が公開した記事を見る');
    await expect(link).toHaveAttribute('href', TOP);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect.poll(() => remoteText(mock, 'main'), { timeout: 20_000 }).toBe(STARTER);
    const [tab] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await tab.waitForLoadState('domcontentloaded');
    expect(tab.url()).toBe(TOP);
    expect(opened).toContain(TOP);
});

test.describe('幅390', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    // スマホの既定の位置はこの1件だけが見る (step5 で形が変わったらここだけ直す)
    test('(7) 空の保存先・幅390: ピン留めメモは全幅で横に他のカードが無く、today-pick は recent-books の下 (縦に積む・#990)', async ({ page }) => {
        await bootWithPluginStore(page, {});
        await goHome(page);
        await expect(viewOf(page, 0)).toBeVisible({ timeout: 20_000 });
        const bs = await boxes(page);
        const rb = bs.find((b) => b.id === 'recent-books');
        const tp = bs.find((b) => b.id === 'today-pick');
        const pm = bs.find((b) => b.id === 'pinned-memo');
        expect(tp.y).toBeGreaterThanOrEqual(rb.y + rb.h);
        expect(Math.abs(tp.w - rb.w)).toBeLessThanOrEqual(1);
        expect(bs.filter((b) => b.id !== 'pinned-memo' && b.y < pm.y + pm.h && b.y + b.h > pm.y)).toEqual([]);
        const docW = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(docW).toBeLessThanOrEqual(390);
    });
});
