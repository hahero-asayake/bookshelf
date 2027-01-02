// 門のE2E (イシュー#629)。観測点 J1-3「接続が完了したと分かる」・J1-4「再読込しても保存先が残る」の、保存先「Asayake アカウント」の分。
// 何も入っていない端末で、初回の案内の「保存先を選ぶ」からハブを選び、案内に従ってアカウントで規約に同意して
// Google でログインすると、接続済み (メールアドレスでログイン中) と分かること。保存先が決まって開き直した後も、
// 利用者が再読込した後も、保存先がハブでログイン中のままであることを確かめる。
// ハブと Google のログインは外部なので、前提の区間で模擬する (helpers/gate-hub.js。ログインの応答は本物の
// 本物の handleSession と同じく、記録の無い利用者を無料・空で作る)。
// 端末にもハブにも何も無い利用者には何も聞かず、ログインした時に保存先が決まる (イシュー#1166)。
// 書き方の決まりは tests/e2e/gate/README.md。
import { test, expect } from '../helpers/test-base.js';
import { bootAppForTest } from '../helpers/gate-setup.js';
import { createHubStateForTest, resetHubStateForTest, mockHubForTest, mockHubSessionForTest, mockGoogleSignInForTest } from '../helpers/gate-hub.js';

const EMAIL = 'taro@example.com';
// 模擬のハブの状態。同じ worker で繰り返し流しても前の回の中身が残らないよう、前提の区間で毎回作り直す
const hub = createHubStateForTest();
const methodSelect = (page) => page.locator('#sync-method-select');

// 下のナビの「設定」から「同期」を開く (利用者の操作だけ)
async function tapToSyncSettings(page) {
    await page.locator('[data-mobile-nav="settings"]').tap();
    await expect(page.locator('#settings-modal')).toBeVisible();
    await page.locator('#settings-master .settings-cat[data-cat="sync-section"]').tap();
    await expect(methodSelect(page)).toBeVisible();
}

// 再読込の後、ハブからの読み込みが済むまで待つ (読み込み中の覆いと「最新のデータを確認中」の行が消える)。
// 下のナビは起動の前から見えているので、済む前に押すと何も起きない
async function waitHubReady(page) {
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('.status-row.status-checking')).toHaveCount(0);
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('@gate J1-3 J1-4 スマホ幅で、初回の案内からハブを選び、規約に同意して Google でログインすると接続済みと分かり、使い始めた後も再読込の後も保存先はハブのまま', async ({ page }) => {
    await test.step('前提: 何も入っていない状態のアプリを開いておく (ハブと Google のログインは模擬・ハブはまだ空の新しい利用者)', async () => {
        resetHubStateForTest(hub);
        await mockHubForTest(page, hub);
        await mockHubSessionForTest(page, hub);
        await mockGoogleSignInForTest(page);
        await bootAppForTest(page);
    });

    await test.step('操作: ホームの案内の「保存先を選ぶ」をタップし、保存先を「Asayake アカウント」にする', async () => {
        await page.locator('#dashboard-welcome button[data-dw="sync"]').tap();
        await expect(methodSelect(page)).toBeVisible();
        await methodSelect(page).selectOption('hub');
    });

    await test.step('確認: まだログインしていないので、アカウントでログインするよう案内される', async () => {
        await expect(page.locator('#hub-goto-account')).toContainText('「アカウント」でログインします。');
        await expect(page.locator('#hub-goto-account')).toBeVisible();
    });

    await test.step('操作: 「ログイン」の行をタップし、規約に同意して、Google でログインする', async () => {
        await page.locator('#hub-goto-account').tap();
        await page.locator('#account-consent-check').check();
        await page.getByRole('button', { name: 'Google でログイン（模擬）' }).tap();
    });

    // 端末にもアカウントにも何も無いので、聞かずに保存先が決まる (設計書24 の N-3 の (a)・イシュー#1166)。アプリは開き直す
    await test.step('確認: 何も聞かれずに、保存先がアカウントになったと知らされる', async () => {
        await expect(page.locator('.toast', { hasText: '保存先を Asayake アカウントにしました。' })).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await waitHubReady(page);
    });

    await test.step('確認: アカウントに、ログインしたメールアドレスが出る (J1-3)', async () => {
        await expect(page.locator('#account-connected')).toBeVisible();
        await expect(page.locator('#account-email')).toHaveText(EMAIL);
    });

    // 保存先の選択肢は、保存先を決めていない端末でも「ハブ」を表示する (js/screens/settings.js の viewMethod)。
    // 保存先として使っていることは、選択肢ではなく、ログイン中のアカウントの行と「保存済」が出て「変更を適用」が消えている事で確かめる
    await test.step('確認: 開き直した後、同期の設定はハブを使っていて、ログイン中のまま (J1-4)', async () => {
        await tapToSyncSettings(page);
        await expect(methodSelect(page)).toHaveValue('hub');
        await expect(page.locator('#hub-connected-email')).toHaveText(EMAIL);
        await expect(page.locator('#hub-account-row')).toContainText('ログイン中のアカウント');
        await expect(page.locator('#hub-use-row')).toBeHidden();
        await expect(page.locator('#sync-state-row')).toContainText('保存済');
    });

    await test.step('操作: ページを再読込する', async () => {
        await page.reload();
        await waitHubReady(page);
    });

    await test.step('確認: 再読込の後も、初期化の確認は出ず、同期の設定はハブを使っていてログイン中のまま (J1-4)', async () => {
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await tapToSyncSettings(page);
        await expect(methodSelect(page)).toHaveValue('hub');
        await expect(page.locator('#hub-connected-email')).toHaveText(EMAIL);
        await expect(page.locator('#hub-account-row')).toContainText('ログイン中のアカウント');
        await expect(page.locator('#hub-use-row')).toBeHidden();
        await expect(page.locator('#sync-state-row')).toContainText('保存済');
    });
});
