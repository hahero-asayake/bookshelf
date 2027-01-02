// イシュー#519: 起動時の初期化confirmDialog(initGitHubSync)が、GitHub同期で新規データ(空リポジトリ)
// の場合に出て、OKを押すと initEmpty() で初期化され、起動が完了して本棚が使える状態になることを、
// 起動経路を通して確認する (関数の直呼びではない)。
// クラウド同期(hub)側の同じ経路は tests/e2e/plugin-seed.spec.js の bootWithHub が既に検証済み
// (「新規ユーザー: 起動すると標準機能が...」のテストで、起動時confirmDialogにOKを押し、初期化後の
// ensureStandardPlugins が同じ起動サイクルで走ることまで確認している)。
import { test, expect } from './helpers/test-base.js';
import { seedOneBookForTest } from './helpers/gate-setup.js';
import { openSettingsByClick } from './helpers/settings.js';

const OWNER = 'o519', REPO = 'r519', BRANCH = 'main';

test('GitHub同期: 新規データ(空リポジトリ)で確認にOKを押すと初期化され、本棚が使える状態になる', async ({ page }) => {
    const store = new Map();
    await page.route('https://api.github.com/**', async (route) => {
        const url = new URL(route.request().url());
        const method = route.request().method();
        const m = url.pathname.match(new RegExp(`^/repos/${OWNER}/${REPO}/contents/(.+)$`));
        if (m) {
            const path = decodeURIComponent(m[1]);
            if (method === 'GET') return route.fulfill({ status: 404, json: { message: 'Not Found' } });
            if (method === 'PUT') {
                const body = JSON.parse(route.request().postData());
                store.set(path, body.content);
                return route.fulfill({ status: 201, json: { content: { sha: `sha${store.size}` } } });
            }
        }
        // installations確認等、このテストの関心外のリクエストは無害な既定応答 (preview-real-adapter.spec.js と同型)
        return route.fulfill({ status: 200, json: { installations: [], repositories: [] } });
    });
    await page.addInitScript(([owner, repo, branch]) => {
        // 最初の1回だけ (読み直しのたびに入れ直すと、「キャンセル」で戻した保存先を上書きする・イシュー#1150)
        if (sessionStorage.getItem('bootConfirmSeeded')) return;
        sessionStorage.setItem('bootConfirmSeeded', '1');
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'github',
            github: { owner, repo, branch, basePath: '', token: 'ghu_test_token' }
        }));
    }, [OWNER, REPO, BRANCH]);
    await seedOneBookForTest(page);
    await page.goto('index.html');

    const cfmOverlay = page.locator('.cfm-overlay');
    await cfmOverlay.waitFor({ state: 'visible' });
    await expect(cfmOverlay.locator('.cfm-message')).toContainText('に保存します。');
    await cfmOverlay.locator('.cfm-ok').click();
    await cfmOverlay.waitFor({ state: 'hidden' });

    // initEmpty() が private/ 配下の初期ファイル群を書き込み、起動が完了する
    await expect.poll(() => store.has('private/library.json')).toBe(true);
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#view-main')).toBeVisible();
});

test('GitHub同期: 新規データ(空リポジトリ)で確認にキャンセルを押すと初期化せず、保存先を未設定に戻して開き直す', async ({ page }) => {
    const store = new Map();
    await page.route('https://api.github.com/**', async (route) => {
        const url = new URL(route.request().url());
        const method = route.request().method();
        if (method !== 'GET') store.set(`${method} ${url.pathname}`, true); // 書き込みは、どの口でも数える
        const m = url.pathname.match(new RegExp(`^/repos/${OWNER}/${REPO}/contents/(.+)$`));
        if (m && method === 'GET') return route.fulfill({ status: 404, json: { message: 'Not Found' } });
        return route.fulfill({ status: 200, json: { installations: [], repositories: [] } });
    });
    await page.addInitScript(([owner, repo, branch]) => {
        // 最初の1回だけ (読み直しのたびに入れ直すと、「キャンセル」で戻した保存先を上書きする・イシュー#1150)
        if (sessionStorage.getItem('bootConfirmSeeded')) return;
        sessionStorage.setItem('bootConfirmSeeded', '1');
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'github',
            github: { owner, repo, branch, basePath: '', token: 'ghu_test_token' }
        }));
    }, [OWNER, REPO, BRANCH]);
    await seedOneBookForTest(page);
    await page.goto('index.html');

    const cfmOverlay = page.locator('.cfm-overlay');
    await cfmOverlay.waitFor({ state: 'visible' });
    const reloaded = page.waitForEvent('load'); // キャンセルの後、アプリは読み直す (イシュー#1150)
    await cfmOverlay.locator('.cfm-cancel').click();
    await reloaded;

    await expect(page.locator('#loading')).toBeHidden();
    await openSettingsByClick(page, 'sync-section');
    await expect(page.locator('#sync-method-select')).toHaveValue('hub'); // 未設定の時の選択肢 (GitHub のままではない)
    await expect(cfmOverlay).toHaveCount(0);
    expect([...store.keys()]).toEqual([]); // initEmpty() が呼ばれていない (書き込みが一切起きない)
});
