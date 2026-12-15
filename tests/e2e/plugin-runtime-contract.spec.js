// プラグインの API の、動いている時の約束を画面の操作から確かめる。
// a. getCurrentBookshelf() の books は他の本棚の API と同じく除外した本を含まず、コアの配列を渡さない
// b. 画面の★で note:updated が出る (仕様: 短文メモ / 評価の更新)。公開の切り替えでは出さない
// c. 同じ URL から入れ直すと、古い版を止めてから新しい版を動かす
// 試験用のプラグインは保存先に置き、起動の読込から動かす (関数の直呼びで activate しない)。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';
import { openCommandPalette } from './helpers/nav.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';

const PROBE_JS = `
export function activate(api, manifest) {
  const P = window.__probe = window.__probe || { act: [], deact: [], ev: [], cmd: [] };
  P.act.push(manifest.version);
  window.__probeApi = api;
  api.on('note:updated', (p) => P.ev.push({ v: manifest.version, asin: p.asin, rating: p.note ? (p.note.rating || 0) : null }));
  let c = 'nofn';
  try { c = api.registerCommand({ id: 'probe-cmd', title: 'Probe ' + manifest.version, run() {} }); } catch (e) { c = 'ERR ' + e.message; }
  P.cmd.push(c === null ? 'null' : typeof c);
  return { deactivate() { P.deact.push(manifest.version); } };
}
`;
const FILES = {
    'private/bookshelves.json': JSON.stringify({ bookshelves: [
        { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
        { internalId: 'psmanga01', slug: 'manga', name: '漫画', parent: null }
    ] }),
    'private/bookshelves/manga.json': JSON.stringify({ books: ['B0PS000001', 'B0PS000002', 'B0PS000003'] }),
    'plugins/probe/manifest.json': JSON.stringify({ id: 'probe', name: 'Probe', version: '0.1.0', files: ['index.js'] }),
    'plugins/probe/index.js': PROBE_JS
};

async function boot(page) {
    const mock = await bootWithPluginStore(page, { files: FILES });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('probe');
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}
const probe = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__probe)));
const events = async (page) => (await probe(page)).ev;
const okIfAsked = async (page) => { try { await page.locator('.cfm-overlay .cfm-ok').click({ timeout: 2500 }); } catch (_) { /* 確認が出ない形でもよい */ } };

const shelfView = (page) => page.evaluate(() => {
    const api = window.__probeApi;
    const cur = api.getCurrentBookshelf();
    if (!cur) return null;
    const core = window.bookshelf.bookshelfManager.getById(cur.internalId);
    return {
        id: cur.internalId,
        cur: cur.books.slice(),
        byId: api.getBookshelf(cur.internalId).books.slice(),
        bySlug: api.getBookshelfBySlug('manga').books.slice(),
        sameArrayAsCore: cur.books === core.books,
    };
});

test('getCurrentBookshelf の books は除外した本を含まず、コアの配列とは別', async ({ page }) => {
    await boot(page);
    const ex = page.evaluate(() => window.bookshelf.excludeBook('B0PS000002'));
    await okIfAsked(page);
    await ex;

    await page.evaluate(() => window.__probeApi.openBookshelf('manga'));
    await expect.poll(() => page.evaluate(() => (window.__probeApi.getCurrentBookshelf() || {}).internalId)).toBe('psmanga01');
    const v = await shelfView(page);
    expect(v.cur).not.toContain('B0PS000002');
    expect(v.cur).toEqual(v.byId);
    expect(v.cur).toEqual(v.bySlug);
    expect(v.sameArrayAsCore).toBe(false);

    // 返った配列を書き換えても、コアの本棚は変わらない
    const coreAfter = await page.evaluate(() => {
        const cur = window.__probeApi.getCurrentBookshelf();
        cur.books.length = 0;
        cur.books.push('B0XXXXXXXX');
        return window.bookshelf.bookshelfManager.getById(cur.internalId).books.slice();
    });
    expect(coreAfter).toEqual(['B0PS000001', 'B0PS000002', 'B0PS000003']);

    // 除外を解除すると、また返る
    const un = page.evaluate(() => window.bookshelf.unexcludeBook('B0PS000002'));
    await okIfAsked(page);
    await un;
    await expect.poll(async () => (await shelfView(page)).cur).toContain('B0PS000002');
    const v2 = await shelfView(page);
    expect(v2.cur).toEqual(v2.byId);
});

test('画面の★で note:updated が1回ずつ出て、公開の切り替えでは出ない', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => window.__probeApi.openBookshelf('all'));
    const listStar = page.locator('.star-rating[data-asin="B0PS000001"] .star[data-rating="4"]').first();
    await expect(listStar).toBeVisible();

    // 一覧の★4
    await listStar.click();
    await expect.poll(() => page.evaluate(() => (window.__probeApi.getNote('B0PS000001') || {}).rating)).toBe(4);
    await expect.poll(() => events(page)).toEqual([{ v: '0.1.0', asin: 'B0PS000001', rating: 4 }]);

    // 同じ★をもう一度 = 解除
    await listStar.click();
    await expect.poll(() => events(page)).toEqual([
        { v: '0.1.0', asin: 'B0PS000001', rating: 4 },
        { v: '0.1.0', asin: 'B0PS000001', rating: 0 },
    ]);

    // 本の詳細の★3
    await page.evaluate(() => { location.hash = '#book/B0PS000003'; });
    const dStar = page.locator('#book-detail-pane .star-rating .star[data-rating="3"]').first();
    await expect(dStar).toBeVisible({ timeout: 10_000 });
    await dStar.click();
    await expect.poll(() => events(page)).toHaveLength(3);
    expect((await events(page))[2]).toEqual({ v: '0.1.0', asin: 'B0PS000003', rating: 3 });
});

test('本の詳細の「公開に出さない」の切り替えでは note:updated を出さない', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { location.hash = '#book/B0PS000003'; });
    // 切り替えは本の詳細の編集モードに出る
    const editBtn = page.locator('#book-detail-pane .edit-mode-btn').first();
    await expect(editBtn).toBeVisible({ timeout: 10_000 });
    await editBtn.click();
    const hideMemo = page.locator('#book-detail-pane .hide-memo-check').first();
    await expect(hideMemo).toBeVisible();
    await hideMemo.check();
    await expect.poll(() => page.evaluate(() => !!(window.__probeApi.getNote('B0PS000003') || {}).hideMemo)).toBe(true);
    // 次に短文メモを保存して、その間に何も出ていない事を確かめる (切り替えで出ていれば2件になる)
    await page.evaluate(() => window.bookshelf.saveNote('B0PS000003', '切り替えの後'));
    await expect.poll(async () => (await events(page)).length).toBeGreaterThan(0);
    expect((await events(page)).map((e) => e.asin)).toEqual(['B0PS000003']);
});

test('同じ URL から入れ直すと、古い版を止めてから新しい版が動く', async ({ page }) => {
    await boot(page);
    const H = { 'access-control-allow-origin': '*' };
    await page.route('https://raw.githubusercontent.com/**', (route) => {
        const u = route.request().url();
        if (u.endsWith('manifest.json')) return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: JSON.stringify({ id: 'probe', name: 'Probe', version: '0.2.0', files: ['index.js'] }) });
        if (u.endsWith('index.js')) return route.fulfill({ status: 200, contentType: 'text/plain', headers: H, body: PROBE_JS });
        return route.fulfill({ status: 404, headers: H, body: '' });
    });
    await openSettingsByClick(page, 'plugins-section');
    await page.locator('#plugin-add-advanced summary').click();
    await page.locator('#plugin-repo-url').fill('https://github.com/example/probe');
    await page.locator('#install-plugin-btn').click();
    await page.locator('.cfm-overlay .cfm-ok').click({ timeout: 10_000 });
    await expect.poll(async () => (await probe(page)).act).toEqual(['0.1.0', '0.2.0']);

    const after = await probe(page);
    expect(after.deact).toEqual(['0.1.0']);
    expect(after.cmd).toEqual(['object', 'object']);
    expect(await page.evaluate(() => window.bookshelf.pluginLoader.loaded.get('probe').manifest.version)).toBe('0.2.0');

    // ⌘K のコマンドは新しい版
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await openCommandPalette(page);
    await page.locator('#cmdk-input').fill('Probe');
    await expect(page.locator('#cmdk-results')).toContainText('Probe 0.2.0');
    await expect(page.locator('#cmdk-results')).not.toContainText('Probe 0.1.0');
    await page.keyboard.press('Escape');

    // 短文メモを1回保存すると、受けるのは新しい版だけ
    await page.evaluate(() => { window.__probe.ev.length = 0; });
    await page.evaluate(() => window.bookshelf.saveNote('B0PS000001', '入れ直しの後'));
    await expect.poll(async () => (await events(page)).length).toBeGreaterThan(0);
    expect((await events(page)).map((e) => e.v)).toEqual(['0.2.0']);
});
