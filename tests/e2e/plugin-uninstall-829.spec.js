// イシュー#829: プラグインの削除で確認が2回出ていた不具合の回帰。
// 設定 → プラグイン の一覧（#plugin-list-section）で削除を押した時の、確認の回数・OK/キャンセル・失敗の動きを
// 人の操作（クリック）の経路で確かめる。確認は uninstallPluginById の中の1か所だけで出す。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const PID = 'csv-export';
const PREFIX = `plugins/${PID}/`;

/** 標準でないプラグインを1つ置いて起動し、確認の回数と削除の送信の回数を数える用意をしてプラグインの画面を開く */
async function setup(page) {
    const files = {
        [`${PREFIX}manifest.json`]: JSON.stringify({ id: PID, name: 'CSV エクスポート', version: '0.1.0' }),
        [`${PREFIX}index.js`]: 'export function activate() {}\n',
    };
    const mock = await bootWithPluginStore(page, { files });
    await waitForHubStartupForTest(page);
    // 削除の送信＝保存先へのまとめ書き込みのうち plugins/csv-export/ を消すもの
    const deletes = [];
    page.on('request', (req) => {
        if (req.method() !== 'POST' || !req.url().startsWith(`${PLUGIN_STORE_HUB}/data/batch`)) return;
        const body = req.postData() || '';
        if (body.includes(`"op":"delete"`) && body.includes(PREFIX)) deletes.push(req.url());
    });
    await page.evaluate(() => {
        window.__cfm829 = 0;
        const orig = window.confirmDialog;
        window.confirmDialog = function () { window.__cfm829++; return orig.apply(this, arguments); };
    });
    await openSettingsByClick(page, 'plugins-section');
    return { ...mock, deletes };
}

const cardOf = (page) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${PID}"]`);
const delBtn = (page) => page.locator('#plugin-page-body [data-act="delete"]');
const confirmCount = (page) => page.evaluate(() => window.__cfm829);
const storedFiles = (store) => [...store.keys()].filter(k => k.startsWith(PREFIX)).sort();

test.describe('#829 プラグインの削除の確認は1回', () => {
    test('(a) 削除を押す → 確認が1つ → OK でカードが消え、保存先からも消える', async ({ page }) => {
        const { store, deletes } = await setup(page);
        const card = cardOf(page);
        await expect(card).toBeVisible();
        // #835: ボタンの名前・確認の題・本文・OK の字は「削除」にそろえ、保存先を問わない言い方にする
        await card.locator('.plugin-row-open').click();
        await expect(delBtn(page)).toHaveText('削除');
        await delBtn(page).click();
        const cfm = page.locator('.cfm-overlay');
        await expect(cfm).toHaveCount(1);
        await expect(cfm.locator('.cfm-title')).toHaveText('プラグイン「CSV エクスポート」を削除しますか？');
        await expect(cfm.locator('.cfm-message')).toHaveText(`保存先にあるファイル（plugins/${PID}/）も削除されます。取り消せません。`);
        await expect(cfm.locator('.cfm-ok')).toHaveText('削除する');
        await expect(cfm).not.toContainText('同期フォルダ');
        await expect(cfm).not.toContainText('アンインストール');
        await cfm.locator('.cfm-ok').click();
        await expect(card).toHaveCount(0);
        await expect(cfm).toHaveCount(0);
        expect(await confirmCount(page)).toBe(1);
        await expect.poll(() => storedFiles(store)).toEqual([]);
        expect(deletes).toHaveLength(1);
    });

    test('(b) 確認の間にもう一度押しても確認は1つ → キャンセルで残り、ボタンが戻る', async ({ page }) => {
        const { store, deletes } = await setup(page);
        const card = cardOf(page);
        const btn = delBtn(page);
        await card.locator('.plugin-row-open').click();
        await btn.click();
        const cfm = page.locator('.cfm-overlay');
        await expect(cfm).toHaveCount(1);
        await btn.dispatchEvent('click'); // #518: 確認待ちの連打で二重に出さない・消さない
        await expect(cfm).toHaveCount(1);
        await cfm.locator('.cfm-cancel').click();
        await expect(cfm).toHaveCount(0);
        await expect(btn).toBeEnabled();
        await page.locator('#plugins-page-back').click();
        await expect(card).toBeVisible();
        expect(await confirmCount(page)).toBe(1);
        expect(storedFiles(store)).toEqual([`${PREFIX}index.js`, `${PREFIX}manifest.json`]);
        expect(deletes).toHaveLength(0);
    });

    test('(c) キャンセルの後にもう一度押すと、また確認が1つ出て OK で消える', async ({ page }) => {
        const { store, deletes } = await setup(page);
        const card = cardOf(page);
        const btn = delBtn(page);
        const cfm = page.locator('.cfm-overlay');
        await card.locator('.plugin-row-open').click();
        await btn.click();
        await expect(cfm).toHaveCount(1);
        await cfm.locator('.cfm-cancel').click();
        await expect(cfm).toHaveCount(0);
        await expect(btn).toBeEnabled();
        await btn.click();
        await expect(cfm).toHaveCount(1);
        await cfm.locator('.cfm-ok').click();
        await expect(card).toHaveCount(0);
        await expect(cfm).toHaveCount(0);
        expect(await confirmCount(page)).toBe(2);
        await expect.poll(() => storedFiles(store)).toEqual([]);
        expect(deletes).toHaveLength(1);
    });

    test('(d) 削除の送信が失敗すると「削除できませんでした」が出て、カードは残りボタンは押せる', async ({ page }) => {
        const { store } = await setup(page);
        // 削除の送信を1回だけ落とす（後から足した route が先に当たる）
        let failed = 0;
        await page.route(`${PLUGIN_STORE_HUB}/data/batch`, async (route) => {
            const body = route.request().postData() || '';
            if (failed === 0 && route.request().method() === 'POST' && body.includes(PREFIX)) {
                failed++;
                return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ error: 'plugin-uninstall-829: 落とす' }) });
            }
            return route.fallback();
        });
        const card = cardOf(page);
        const btn = delBtn(page);
        await card.locator('.plugin-row-open').click();
        await btn.click();
        const cfm = page.locator('.cfm-overlay');
        await expect(cfm).toHaveCount(1);
        await cfm.locator('.cfm-ok').click();
        await expect(page.locator('.toast', { hasText: '削除できませんでした（' })).toBeVisible();
        await expect(cfm).toHaveCount(0);
        expect(failed).toBe(1);
        expect(await confirmCount(page)).toBe(1);
        await expect(btn).toBeEnabled();
        await page.locator('#plugins-page-back').click();
        await expect(cardOf(page)).toBeVisible();
        expect(storedFiles(store)).toEqual([`${PREFIX}index.js`, `${PREFIX}manifest.json`]);
    });
});
