// 保存先の容量が足りない時に拡張を足すと、途中の物が残らず、理由が日本語で出る (イシュー#1208・設計書24 の M-8 の順3)。
// アカウントと GitHub は1回で全部か0か。フォルダは1つずつ書くので、失敗したら前の中身へ戻す。
import { test, expect } from './helpers/test-base.js';
import { toastsOf, closeSettings } from './helpers/login-destination.js';
import { bootAccount, recordNotices, stubPicker, pickFolder, applyFolder, folderFiles, fillFolder } from './helpers/relogin.js';
import { failHubWritesForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openSettingsByClick, openPluginAdd } from './helpers/settings.js';
import { settle, logout } from './helpers/login-destination.js';

test.setTimeout(90_000);
test.use({ viewport: { width: 1280, height: 800 } });
const ID = 'quota-1208';
const CORS = { 'access-control-allow-origin': '*' };
const FAILED = { hub: '追加できませんでした。Asayake アカウントの容量がいっぱいです。不要なデータを消してください。', local: '追加できませんでした。フォルダの空き容量が足りません。' };
const files = (v) => ({ 'manifest.json': JSON.stringify({ id: ID, name: '容量の試験', version: v, description: '説明', files: ['index.js', 'data/extra.txt'] }), 'index.js': `/* ${v} */ export function activate(){}`, 'data/extra.txt': `extra ${v}` });

/** 配布元の模擬。source.version を変えると、次は新しい版が来る */
async function mockSource(page) {
    const source = { version: '1.0.0' };
    await page.route('https://raw.githubusercontent.com/**', (route) => {
        const body = files(source.version)[route.request().url().split('/main/')[1]];
        return route.fulfill(body ? { status: 200, headers: CORS, contentType: 'text/plain', body } : { status: 404, headers: CORS, body: '' });
    });
    return source;
}
async function add(page) {
    await closeSettings(page);
    await openSettingsByClick(page, 'plugins-section');
    await openPluginAdd(page);
    await page.locator('#plugin-repo-url').fill('https://github.com/example/quota');
    await page.locator('#install-plugin-btn').click();
    await page.locator('.cfm-overlay .cfm-ok').click();
}
const row = (page) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${ID}"]`);
const added = (page) => expect.poll(async () => (await toastsOf(page)).some((t) => t.includes('を追加しました')), { timeout: 15_000 }).toBe(true);
const failed = async (page) => { await expect.poll(async () => (await toastsOf(page)).find((t) => t.startsWith('追加できませんでした')) || '', { timeout: 15_000 }).not.toBe(''); return (await toastsOf(page)).find((t) => t.startsWith('追加できませんでした')); };
const only = (all) => Object.fromEntries(Object.entries(all).filter(([p]) => p.startsWith(`plugins/${ID}/`)).map(([p, v]) => [p.slice(`plugins/${ID}/`.length), v]));
/** 読み直して一覧を見る。失敗した後は「プラグインを追加」のページのままなので、読み直した後も同じページが開く。先に Esc で一覧へ戻る */
async function reopenList(page) { await page.reload(); await settle(page); if (await page.locator('#plugin-repo-url').isVisible()) { await page.keyboard.press('Escape'); await page.locator('#plugin-repo-url').waitFor({ state: 'hidden' }); } await closeSettings(page); await openSettingsByClick(page, 'plugins-section'); await page.waitForTimeout(1000); }

for (const over of [false, true]) test(`アカウント・${over ? '同じ拡張を上書きで足す' : '新しく足す'}: 途中の物が残らず、理由が出る`, async ({ page }) => {
    await recordNotices(page);
    const { hub } = await bootAccount(page, { own: 3 });
    const source = await mockSource(page);
    if (over) { await add(page); await added(page); source.version = '2.0.0'; }
    failHubWritesForTest(hub, undefined, { status: 413 });
    await add(page);
    expect(await failed(page)).toBe(FAILED.hub);
    expect(only(Object.fromEntries([...hub.files].map(([p, v]) => [p, v.content])))).toEqual(over ? files('1.0.0') : {});
    await reopenList(page);
    await expect(row(page)).toHaveCount(over ? 1 : 0);
});

test('GitHub・新しく足す: 途中の物が残らず、英語の文を出さない', async ({ page }) => {
    await recordNotices(page);
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await settle(page);
    await mockSource(page);
    await page.context().route(/api\.github\.com\/.*git\/(blobs|trees)/, (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 422, json: { message: 'Repository size limit exceeded' } }) : r.fallback()));
    await add(page);
    expect(await failed(page)).not.toMatch(/[A-Za-z]{4,} [A-Za-z]{4,}/);
    for (const f of Object.keys(files('1.0.0'))) expect(readGitHubFileForTest(gh, `plugins/${ID}/${f}`)).toBeNull();
});

test.describe('フォルダ', () => {
    test.skip(({ browserName }) => browserName === 'webkit', 'フォルダの保存先は WebKit では選べない');
    async function bootFolder(page) {
        await recordNotices(page);
        await stubPicker(page);
        await bootAccount(page, { own: 0 });
        await logout(page);
        await fillFolder(page, 'X', 'A', 3);
        await pickFolder(page, 'X');
        if (await applyFolder(page).isVisible()) await applyFolder(page).click();
        await page.waitForTimeout(2500);
        await settle(page);
    }
    /** name のファイルを書く時だけ、空きが足りない事にする */
    const noSpaceFor = (page, name) => page.evaluate((n) => {
        const P = FileSystemFileHandle.prototype, open = P.createWritable;
        P.createWritable = async function (...args) {
            const w = await open.apply(this, args);
            if (this.name !== n) return w;
            await w.abort();
            throw new DOMException('The operation failed because it would cause the application to exceed its storage quota.', 'QuotaExceededError');
        };
    }, name);

    for (const broken of ['index.js', 'extra.txt', 'manifest.json']) for (const over of [false, true]) test(`${over ? '同じ拡張を上書きで足す' : '新しく足す'}・${broken} で止まる: ${over ? '前の版へ戻り' : '途中の物が残らず'}、理由が出る`, async ({ page }) => {
        await bootFolder(page);
        const source = await mockSource(page);
        if (over) { await add(page); await added(page); source.version = '2.0.0'; }
        await noSpaceFor(page, broken);
        await add(page);
        expect(await failed(page)).toBe(FAILED.local);
        expect(only(await folderFiles(page, 'X'))).toEqual(over ? files('1.0.0') : {});
        await reopenList(page);
        await expect(row(page)).toHaveCount(over ? 1 : 0);
    });

    test('公式のプラグインの更新が途中で止まった時も、新しい manifest と前の index.js が混ざらない', async ({ page }) => {
        await bootFolder(page);
        await page.reload(); // 公式のプラグインは、つないだ次に開いた時にフォルダへ入る
        await settle(page);
        await page.evaluate(async () => {
            const dir = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('X')).getDirectoryHandle('plugins')).getDirectoryHandle('widget-pack');
            const read = async (n) => (await (await dir.getFileHandle(n)).getFile()).text();
            const write = async (n, t) => { const w = await (await dir.getFileHandle(n)).createWritable(); await w.write(t); await w.close(); };
            await write('manifest.json', JSON.stringify({ ...JSON.parse(await read('manifest.json')), version: '0.0.1' }));
            await write('index.js', `/* 前の版 */\n${await read('index.js')}`);
        });
        await page.reload();
        await settle(page);
        const pack = async () => Object.fromEntries(Object.entries(await folderFiles(page, 'X')).filter(([p]) => /^plugins\/widget-pack\/(manifest\.json|index\.js|\.seed)$/.test(p)));
        const before = await pack();
        await noSpaceFor(page, 'index.js');
        expect(await page.evaluate(() => window.bookshelf.pluginLoader.acceptStandardUpdate('widget-pack').then(() => 'ok', () => 'failed'))).toBe('failed');
        expect(await pack()).toEqual(before);
    });
});
