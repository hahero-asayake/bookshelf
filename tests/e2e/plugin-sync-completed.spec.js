// プラグインへ出す sync:completed が「いつ出るか」の E2E (保存先＝ハブの模擬)。
// 出す所は全体の保存 (syncToObsidianFolder) の末尾の1か所で、保存先の種類に依らない。
// ここで約束するのは: 保存先に届いた後で出る・続けた変更はまとめて1回・保存が失敗した時は出ず、次に保存できた時に出る。
// 試験用のプラグインは保存先に置き、起動の読込から動かす (関数の直呼びで activate しない)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';
import { leaveShelves } from './helpers/shelves-page.js';

const ID = 'sync-completed-probe';
const PROBE_JS = `
export function activate(api) {
  const P = window.__syncCompletedProbe = { n: 0, payloads: [], api };
  api.on('sync:completed', (payload) => { P.n += 1; P.payloads.push(JSON.stringify(payload)); });
}
`;
const PLUGINS = { [ID]: { 'manifest.json': JSON.stringify({ id: ID, name: '同期の試験', version: '0.0.1', files: ['index.js'] }), 'index.js': PROBE_JS } };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT,POST,DELETE,HEAD,OPTIONS', 'access-control-expose-headers': 'ETag' };

async function boot(page) {
    const mock = await bootWithPluginStore(page, { plugins: PLUGINS });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain(ID);
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && window.__syncCompletedProbe && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}
const count = (page) => page.evaluate(() => window.__syncCompletedProbe.n);
const shelfNames = (mock) => JSON.parse(mock.store.get('private/bookshelves.json')).bookshelves.map((b) => b.name);
// コアの入口 (左ナビの「本棚を追加」と同じ showBookshelfForm。本棚管理のページで名前を打って閉じる)。plugin-contract-809.spec.js と同じ形
async function createShelf(page, name) {
    await page.evaluate(() => window.bookshelf.showBookshelfForm());
    await page.locator('#bookshelf-name').fill(name);
    await leaveShelves(page);
}

test('本棚を作ると、保存先に届いた後で sync:completed が出る', async ({ page }) => {
    const mock = await boot(page);
    const n0 = await count(page);
    expect(shelfNames(mock)).not.toContain('同期の本棚');
    await createShelf(page, '同期の本棚');
    await expect.poll(() => count(page), { timeout: 10_000 }).toBeGreaterThan(n0);
    // 出た時には、作った本棚が保存先に在る (待たずに読む)
    expect(shelfNames(mock)).toContain('同期の本棚');
    expect(await page.evaluate(() => { const P = window.__syncCompletedProbe; return P.payloads[P.payloads.length - 1]; })).toBe('{}');
});

test('続けて3回保存しても、まとめて1回だけ出る', async ({ page }) => {
    const mock = await boot(page);
    const n0 = await count(page);
    await page.evaluate(async () => {
        const api = window.__syncCompletedProbe.api;
        await api.updateNote('B0PS000001', { memo: '続けて1' });
        await api.updateNote('B0PS000002', { memo: '続けて2' });
        await api.updateNote('B0PS000003', { memo: '続けて3' });
    });
    await expect.poll(() => count(page), { timeout: 10_000 }).toBe(n0 + 1);
    const notes = String(mock.store.get('private/notes.json'));
    for (const t of ['続けて1', '続けて2', '続けて3']) expect(notes).toContain(t);
    // 次の保存の予約は無い＝待っても増えない
    await page.waitForTimeout(1500);
    expect(await count(page)).toBe(n0 + 1);
});

test('保存が失敗した時は出ず、次に保存できた時に出る', async ({ page }) => {
    const mock = await boot(page);
    const n0 = await count(page);
    let fail = true;
    await page.route(PLUGIN_STORE_HUB + '/data/batch', async (route) => {
        if (!fail || route.request().method() !== 'POST') return route.fallback();
        return route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: '{"error":"x"}' });
    });
    await createShelf(page, '失敗の本棚');
    // 失敗が利用者に見える所 (状態バーの保存の失敗の行・data-sync-failure) まで待ってから数える
    const row = page.locator('#app-status-bar .status-row[data-sync-failure]');
    await expect(row.first()).toBeVisible({ timeout: 15_000 });
    expect(await count(page)).toBe(n0);
    expect(shelfNames(mock)).not.toContain('失敗の本棚');
    // 書けるようになった後の、次の保存で出る
    fail = false;
    await page.evaluate(() => window.__syncCompletedProbe.api.updateNote('B0PS000001', { memo: '失敗の後' }));
    await expect.poll(() => count(page), { timeout: 15_000 }).toBeGreaterThan(n0);
    expect(shelfNames(mock)).toContain('失敗の本棚');
    await expect(row).toHaveCount(0);
});
