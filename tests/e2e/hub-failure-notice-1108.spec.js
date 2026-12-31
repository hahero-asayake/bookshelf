// Plus の申し込み・支払いの管理・Google ログインに失敗した時の知らせ (イシュー#1108)。
//  - 応答の JSON の error が日本語の文なら、その文だけを出す (状態の番号・かっこ・前置きを出さない)
//  - それ以外 (英語の符号・JSON でない本文・空・通信の失敗) は、アプリの側の読める文にする
//  - 準備中 (503) の知らせは今までどおり
// アカウントの削除の失敗は account-delete-failure-1107.spec.js。ハブと Google は模擬 (helpers/gate-hub.js)。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, resetHubStateForTest, plusStateForTest, seedHubLoginForTest, mockHubForTest, mockGoogleSignInForTest, HUB_BASE, HUB_LOGIN_BASE } from './helpers/gate-hub.js';
import { openSettingsByClick } from './helpers/settings.js';

// 応答で返る文の見本 (200字を超える。先頭で切ってから JSON を読むと壊れる長さ)
const LONG_SENTENCE = 'ただいま混み合っているため、受け付けられませんでした。'
    + '入力した内容と保存したデータは、そのまま残っています。'.repeat(7)
    + '時間をおいて、もう一度お試しください。';
const RELOGIN = 'Asayake アカウントのログインが切れました。ログインし直してください。';
const HTML = { contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' };

/** どの入口でも同じ、失敗の応答と出る文。what = 「何が起きたか」の1文 */
const casesOf = (what) => [
    ['JSON の error が日本語の文', { status: 500, json: { error: LONG_SENTENCE } }, LONG_SENTENCE],
    ['error が英語の符号', { status: 500, json: { error: 'internal error' } }, `${what}時間をおいて、もう一度お試しください。`],
    ['JSON でない本文 (HTML)', { status: 502, ...HTML }, `${what}時間をおいて、もう一度お試しください。`],
    ['空の本文', { status: 500, body: '' }, `${what}時間をおいて、もう一度お試しください。`],
    ['通ったが JSON でない本文', { status: 200, ...HTML }, `${what}時間をおいて、もう一度お試しください。`],
    ['通信の失敗', 'abort', `${what}通信を確かめて、もう一度お試しください。`],
];
const answer = (route, reply) => (reply === 'abort' ? route.abort('connectionfailed') : route.fulfill(reply));
const notice = (page) => page.locator('.toast-error .toast-message');

const BILLING = [
    { name: 'Plus の申し込み', path: '/billing/checkout', button: '#account-upgrade-monthly', state: { plan: 'free' }, what: 'Plus の申し込みへ進めませんでした。', preparing: 'Plus の決済は準備中です。' },
    { name: '支払いの管理', path: '/billing/portal', button: '#account-manage-billing', state: plusStateForTest('monthly'), what: '支払い管理を開けませんでした。', preparing: '支払い管理は現在準備中です。' },
];

/** ログインした状態で設定のアカウントを開く。b.path の POST には reply で答える */
async function openBilling(page, b, reply) {
    const hub = createHubStateForTest();
    resetHubStateForTest(hub, b.state);
    await seedHubLoginForTest(page, hub);
    await mockHubForTest(page, hub);
    await page.route(`${HUB_BASE}${b.path}`, (route) => answer(route, reply));
    await bootAppForTest(page);
    await openSettingsByClick(page, 'account-section');
}

for (const b of BILLING) {
    for (const [name, reply, text] of [...casesOf(b.what), ['ログインが切れている', { status: 401, json: { error: 'invalid key' } }, RELOGIN]]) {
        test(`${b.name}の失敗の知らせは読める文だけ: ${name}`, async ({ page }) => {
            await openBilling(page, b, reply);
            await page.locator(b.button).click();
            await expect(notice(page)).toHaveText(text);
            await expect(page.locator(b.button)).toBeEnabled();   // 続けてやり直せる
        });
    }

    test(`${b.name}が準備中 (503) の知らせは今までどおり`, async ({ page }) => {
        await openBilling(page, b, { status: 503, json: { error: 'not ready' } });
        await page.locator(b.button).click();
        await expect(page.locator('.toast-warn .toast-message')).toHaveText(b.preparing);
        await expect(notice(page)).toHaveCount(0);
    });
}

/** 未ログインでアカウントを開き、規約に同意して、Google のボタン (模擬) を押す。from = 'sync' の時は、同期の「ログイン」の行から来る */
async function pressGoogle(page, reply, from) {
    // Google のボタンはアカウントの1か所だけ (イシュー#1113)。同期からは「ログイン」の行でここへ来る
    if (from !== 'sync') await page.addInitScript(() => localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true })));
    await mockGoogleSignInForTest(page);
    await page.route(`${HUB_LOGIN_BASE}/session`, (route) => answer(route, reply));
    await bootAppForTest(page);
    if (from === 'sync') {
        await openSettingsByClick(page, 'sync-section');
        await page.locator('#sync-method-select').selectOption('hub');
        await page.locator('#hub-goto-account').click();
    } else await openSettingsByClick(page, 'account-section');
    await page.locator('#account-consent-check').check();
    await page.locator('#account-gsi-button button').click();
}

for (const [name, reply, text] of casesOf('ログインできませんでした。')) {
    test(`Google ログインの失敗の知らせは読める文だけ: ${name}`, async ({ page }) => {
        await pressGoogle(page, reply);
        await expect(notice(page)).toHaveText(text);
        await expect(page.locator('#account-connected')).toBeHidden();
    });
}

test('同期の「ログイン」の行から来てログインに失敗した時も、同じ文だけが出る', async ({ page }) => {
    await pressGoogle(page, { status: 500, json: { error: 'internal error' } }, 'sync');
    await expect(notice(page)).toHaveText('ログインできませんでした。時間をおいて、もう一度お試しください。');
});

test('Google のログインの部品を読み込めない時は、ボタンの所に文が出るだけ (同じ文の知らせを重ねない)', async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(window, 'google', { configurable: true, get: () => undefined, set: () => {} }); });
    await page.route('https://accounts.google.com/gsi/client', (route) => route.abort('connectionfailed'));
    await bootAppForTest(page);
    await openSettingsByClick(page, 'account-section');
    await page.locator('#account-consent-check').check();
    await expect(page.locator('#account-gsi-button')).toHaveText('Google ログインを読み込めませんでした。通信を確かめてください。');
    await expect(page.locator('.toast-error')).toHaveCount(0);
});
