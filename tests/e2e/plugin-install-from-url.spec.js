// 設定の「URL から入れる」(GitHub のリポジトリの URL からプラグインを入れる道) の E2E。
// 分担: 手引きの見本どおりに入れて動くか＝plugin-dev-examples.spec.js（3章）／同じ URL から入れ直す＝plugin-runtime-contract.spec.js。
// ここで確かめるのは、再読込の後も残って起動の読込から動く・確認でやめると入らない・入らない時の知らせ・URL の形と取りに行く先・
// files が複数の時に全部が同じ中身で保存先に残る・保存先が GitHub の時も同じに動く、の穴。
// 外のネットには出ない: raw.githubusercontent.com は page.route で模擬する (保存先はハブの模擬と GitHub の模擬)。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, escapeOutOfSettings, openPluginAdd } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';

const ID = 'url-install-probe';
const INDEX_JS = `
export function activate(api, manifest) {
  const P = window.__urlInstallProbe = window.__urlInstallProbe || { act: [] };
  P.act.push(manifest.version);
}
`;
const EXTRA = '追加のファイル\n2行目';
const FILES = { 'index.js': INDEX_JS, 'data/extra.txt': EXTRA };
const H = { 'access-control-allow-origin': '*' };
const MANIFEST = { id: ID, name: 'URL試験', version: '1.0.0', description: '説明文', files: ['index.js', 'data/extra.txt'] };
const REPO = 'https://github.com/example/plugin-repo';
const RAW = 'https://raw.githubusercontent.com/example/plugin-repo/';

async function boot(page) {
    const mock = await bootWithPluginStore(page, {});
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(STANDARD_IDS);
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}
// base の下だけ答える (base が null なら末尾の名前だけで答える)。manifest が null なら manifest.json は 404。files に無い物は 404
async function mockRaw(page, base, { manifest = MANIFEST, files = FILES } = {}) {
    const reqs = [];
    await page.unroute('https://raw.githubusercontent.com/**').catch(() => {});
    await page.route('https://raw.githubusercontent.com/**', (route) => {
        const u = route.request().url();
        reqs.push(u);
        const rel = (base === null) ? u.split('/').pop() : (u.startsWith(base) ? u.slice(base.length) : null);
        if (rel === 'manifest.json' && manifest) return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: JSON.stringify(manifest) });
        if (rel !== null && Object.prototype.hasOwnProperty.call(files, rel)) return route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers: H, body: files[rel] });
        return route.fulfill({ status: 404, headers: H, body: '' });
    });
    return reqs;
}
async function openUrlInstall(page) {
    await openSettingsByClick(page, 'plugins-section');
    await openPluginAdd(page);
}
async function submitUrl(page, url) {
    await page.locator('#plugin-repo-url').fill(url);
    await page.locator('#install-plugin-btn').click();
}
const storedPluginPaths = (mock) => [...mock.store.keys()].filter((p) => p.startsWith('plugins/' + ID + '/')).sort();
const activations = (page) => page.evaluate(() => window.__urlInstallProbe.act);

test('URL から入れる → 同じ起動で動く → 保存先に残る → 再読込の後も起動の読込から動く', async ({ page }) => {
    const mock = await boot(page);
    const base = RAW + 'dev/sub/dir/';
    const reqs = await mockRaw(page, base);
    await openUrlInstall(page);
    await submitUrl(page, REPO + '/tree/dev/sub/dir');
    const cfm = page.locator('.cfm-overlay');
    await expect(cfm).toBeVisible();
    await expect(cfm).toContainText('id: ' + ID);
    await expect(cfm).toContainText('version: 1.0.0');
    // 確認の前は、保存先に何も書かず、読み込みもしない
    expect(storedPluginPaths(mock)).toEqual([]);
    expect(await loadedPluginIds(page)).not.toContain(ID);
    await cfm.locator('.cfm-ok').click();
    await expect(page.locator('.toast', { hasText: 'URL試験 v1.0.0 をインストールしました' })).toBeVisible();

    // 同じ起動で読み込まれる
    await expect.poll(() => loadedPluginIds(page)).toContain(ID);
    expect(await activations(page)).toEqual(['1.0.0']);
    await expect(page.locator('#plugin-list-section')).toContainText('URL試験');
    await expect(page.locator('#plugin-list-section'), '追加できたら一覧へ戻る').toBeVisible();
    await openPluginAdd(page);
    await expect(page.locator('#plugin-repo-url')).toHaveValue('');
    await page.locator('#plugins-page-back').click();
    // 保存先に manifest と files の全部が同じ中身で残る
    expect(storedPluginPaths(mock)).toEqual([`plugins/${ID}/data/extra.txt`, `plugins/${ID}/index.js`, `plugins/${ID}/manifest.json`]);
    expect(JSON.parse(mock.store.get(`plugins/${ID}/manifest.json`))).toEqual(MANIFEST);
    expect(mock.store.get(`plugins/${ID}/index.js`)).toBe(INDEX_JS);
    expect(mock.store.get(`plugins/${ID}/data/extra.txt`)).toBe(EXTRA);
    // URL の tree/<枝>/<下の場所> がそのまま取りに行く先になる
    expect([...new Set(reqs)].sort()).toEqual([base + 'data/extra.txt', base + 'index.js', base + 'manifest.json']);

    // 再読込: GitHub へは取りに行かず、保存先から起動の読込で動く
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    const n = reqs.length;
    await page.reload();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain(ID);
    expect(await activations(page)).toEqual(['1.0.0']);
    expect(reqs.length).toBe(n);
    expect(await loadedPluginIds(page)).toEqual([...STANDARD_IDS, ID].sort());
    await openUrlInstall(page);
    await expect(page.locator('#plugin-list-section')).toContainText('URL試験');
});

test('URL の形ごとに取りに行く先が決まり、確認でやめると入らない', async ({ page }) => {
    const mock = await boot(page);
    await openUrlInstall(page);
    const cases = [
        [REPO, RAW + 'main/manifest.json'],
        [REPO + '.git', RAW + 'main/manifest.json'],
        [REPO + '/tree/dev', RAW + 'dev/manifest.json']
    ];
    for (const [url, want] of cases) {
        const reqs = await mockRaw(page, null);
        await submitUrl(page, url);
        const cfm = page.locator('.cfm-overlay');
        await expect(cfm).toBeVisible();
        expect(reqs, url).toEqual([want]);
        await cfm.locator('.cfm-cancel').click();
        await expect(cfm).toBeHidden();
        expect(reqs, url + ' やめた後に取りに行かない').toEqual([want]);
    }
    expect(storedPluginPaths(mock)).toEqual([]);
    expect(await loadedPluginIds(page)).toEqual(STANDARD_IDS);
    await expect(page.locator('.toast', { hasText: 'をインストールしました' })).toHaveCount(0);
});

test('入らない時は理由を知らせ、保存先に何も書かない', async ({ page }) => {
    const mock = await boot(page);
    await openUrlInstall(page);
    const base = RAW + 'main/';
    const toast = (t) => expect(page.locator('.toast', { hasText: t }).first()).toBeVisible();

    await submitUrl(page, '');
    await expect(page.locator('#plugin-install-error')).toHaveText('プラグインがある GitHub の場所（URL）を入力してください。');
    await page.locator('#plugin-repo-url').fill('x');
    await expect(page.locator('#plugin-install-error')).toBeHidden();

    await mockRaw(page, base);
    await submitUrl(page, 'https://gitlab.com/example/plugin-repo');
    await toast('インストールできませんでした（GitHub の repo の URL ではありません）');

    await mockRaw(page, base, { manifest: null });
    await submitUrl(page, REPO);
    await toast('インストールできませんでした（manifest.json を読めませんでした（HTTP 404');

    await mockRaw(page, base, { manifest: { name: 'id が無い', version: '1.0.0' } });
    await submitUrl(page, REPO);
    await toast('manifest.json に "id" がありません');

    // files の1つが取れない: 確認の後で止まり、途中まで書かない
    await mockRaw(page, base, { files: { 'index.js': INDEX_JS } });
    await submitUrl(page, REPO);
    await page.locator('.cfm-overlay .cfm-ok').click();
    await toast('インストールできませんでした（data/extra.txt を読めませんでした（HTTP 404））');

    expect(storedPluginPaths(mock)).toEqual([]);
    expect(await loadedPluginIds(page)).toEqual(STANDARD_IDS);
});

test('GitHub の保存先: URL から入れる → 同じ起動で動く → リポジトリに残る → 再読込の後も起動の読込から動く', async ({ page }) => {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    const reqs = await mockRaw(page, RAW + 'main/');

    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(STANDARD_IDS);

    await openUrlInstall(page);
    await submitUrl(page, REPO);
    await page.locator('.cfm-overlay .cfm-ok').click({ timeout: 10_000 });
    await expect(page.locator('.toast', { hasText: 'URL試験 v1.0.0 をインストールしました' })).toBeVisible();

    await expect.poll(() => loadedPluginIds(page)).toContain(ID);
    expect(await activations(page)).toEqual(['1.0.0']);
    await expect(page.locator('#plugin-list-section')).toContainText('URL試験');
    // リポジトリ (main) に manifest と files の全部が同じ中身で残る
    expect(JSON.parse(readGitHubFileForTest(gh, `plugins/${ID}/manifest.json`))).toEqual(MANIFEST);
    expect(readGitHubFileForTest(gh, `plugins/${ID}/index.js`)).toBe(INDEX_JS);
    expect(readGitHubFileForTest(gh, `plugins/${ID}/data/extra.txt`)).toBe(EXTRA);

    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    const n = reqs.length;
    await page.reload();
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STANDARD_IDS, ID].sort());
    expect(await activations(page)).toEqual(['1.0.0']);
    expect(reqs.length).toBe(n);
});

// イシュー#990: 入れた直後の知らせに、種類ごとの行き先を1文足す (登録した拡張点から読む)。種類が読めない時は今の字のまま (上の件)
test('ウィジェットを足すプラグインを入れると、知らせに「ホームの「ウィジェットを追加」から使えます。」が付く', async ({ page }) => {
    await boot(page);
    const base = RAW + 'main/';
    const WIDGET_JS = `
export function activate(api) {
  api.registerWidget({ id: 'probe-w', label: '試験', icon: 'star', render(host) { host.textContent = 'w'; } });
}
`;
    await mockRaw(page, base, { manifest: { ...MANIFEST, name: 'URL試験W', files: ['index.js'] }, files: { 'index.js': WIDGET_JS } });
    await openUrlInstall(page);
    await submitUrl(page, REPO);
    await page.locator('.cfm-overlay .cfm-ok').click();
    await expect(page.locator('.toast', { hasText: 'URL試験W v1.0.0 をインストールしました。ホームの「ウィジェットを追加」から使えます。' })).toBeVisible();
});
