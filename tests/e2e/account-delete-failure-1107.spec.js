// アカウントの削除に失敗した時の知らせ (イシュー#1107)。
//  - 応答の JSON の error が日本語の文なら、その文だけを出す (状態の番号・かっこを出さない)
//  - それ以外 (英語の符号・JSON でない本文・空・通信の失敗) は、アプリの側の読める文にする
//  - 自動では消えず、「閉じる」を押すまで残る。ほかのエラーの知らせは今までどおり自動で消える
// ハブは模擬 (helpers/gate-hub.js)。DELETE /account だけ、この spec で応答を差し替える。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubLoginForTest, mockHubForTest, HUB_BASE } from './helpers/gate-hub.js';
import { openSettingsByClick } from './helpers/settings.js';

// 応答で返る文の見本 (200字を超える。先頭で切ってから JSON を読むと壊れる長さ)
const LONG_SENTENCE = 'ただいま混み合っているため、アカウントを削除できませんでした。'
    + '保存したデータと公開したページは、そのまま残っています。'.repeat(6)
    + '時間をおいて、もう一度お試しください。';
const RETRY = 'アカウントを削除できませんでした。時間をおいて、もう一度お試しください。';
const RELOGIN = 'アカウントがもう無いか、ログインが切れています。ログインし直してお試しください。';
const OFFLINE = 'アカウントを削除できたか分かりません。通信を確かめて、もう一度お試しください。';

/** ログインした状態で設定のアカウントを開く。DELETE /account には reply() の返す物で答える ('abort' は通信の失敗) */
async function openAccount(page, reply) {
    const hub = createHubStateForTest();
    await seedHubLoginForTest(page, hub);
    await mockHubForTest(page, hub);
    await page.route(`${HUB_BASE}/account`, (route) => {
        if (route.request().method() !== 'DELETE') return route.fallback();
        const r = reply();
        return r === 'abort' ? route.abort('connectionfailed') : route.fulfill(r);
    });
    await bootAppForTest(page);
    await openSettingsByClick(page, 'account-section');
}

async function pressDelete(page) {
    await page.locator('#account-delete-btn').click();
    await page.locator('.cfm-overlay button', { hasText: '削除する' }).click();
}

const CASES = [
    ['JSON の error が日本語の文', { status: 503, json: { error: LONG_SENTENCE } }, LONG_SENTENCE],
    ['error が英語の符号', { status: 500, json: { error: 'internal error' } }, RETRY],
    ['error が英語の符号 (混み合い)', { status: 429, json: { error: 'too many requests' } }, RETRY],
    ['error が無い JSON', { status: 500, json: { ok: false } }, RETRY],
    ['JSON の null', { status: 500, contentType: 'application/json', body: 'null' }, RETRY],
    ['JSON でない本文 (HTML)', { status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' }, RETRY],
    ['空の本文', { status: 500, body: '' }, RETRY],
    ['ログインが切れている', { status: 401, json: { error: 'invalid key' } }, RELOGIN],
    ['通信の失敗', 'abort', OFFLINE],
];

for (const [name, reply, text] of CASES) {
    test(`削除の失敗の知らせは読める文だけ: ${name}`, async ({ page }) => {
        await openAccount(page, () => reply);
        await pressDelete(page);
        await expect(page.locator('.toast-error .toast-message')).toHaveText(text);
        await expect(page.locator('#account-delete-btn')).toBeEnabled();   // 続けてやり直せる
    });
}

test('削除の失敗の知らせは自動で消えず、「閉じる」で消える。ほかのエラーの知らせは自動で消える (幅390)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAccount(page, () => ({ status: 503, json: { error: LONG_SENTENCE } }));
    await pressDelete(page);
    const notice = page.locator('.toast-error', { hasText: 'ただいま混み合っているため' });
    await expect(notice).toBeVisible();
    // 後から出した、ふつうのエラーの知らせが先に消える
    const shownAt = Date.now();
    await page.evaluate(() => { window.toast('ふつうのエラーの見本です。', { type: 'error' }); });
    const other = page.locator('.toast-error', { hasText: 'ふつうのエラーの見本です。' });
    await expect(other).toBeVisible();
    await expect(other).toHaveCount(0, { timeout: 10_000 });
    expect(Date.now() - shownAt).toBeGreaterThan(5_500);   // 今までどおり約6秒
    await expect(notice).toBeVisible();
    await notice.getByRole('button', { name: '閉じる' }).click();
    await expect(notice).toHaveCount(0);
});

test('もう一度削除を押すと、前の失敗の知らせは片付く (重ならない)', async ({ page }) => {
    let n = 0;
    await openAccount(page, () => (++n === 1 ? { status: 503, json: { error: LONG_SENTENCE } } : { status: 500, json: { error: 'internal error' } }));
    await pressDelete(page);
    await expect(page.locator('.toast-error .toast-message')).toHaveText(LONG_SENTENCE);
    await page.locator('#account-delete-btn').click();
    await expect(page.locator('.cfm-overlay')).toContainText('アカウントを削除しますか');
    await expect(page.locator('.toast-error')).toHaveCount(0);   // 確かめの箱のボタンに重ならない
    await page.locator('.cfm-overlay button', { hasText: '削除する' }).click();
    await expect(page.locator('.toast-error .toast-message')).toHaveText(RETRY);
});
