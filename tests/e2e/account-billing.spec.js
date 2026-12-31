// アカウント画面の課金ボタン ([hidden] 罠の根本対処, イシュー#227/#231)
//  - #account-manage-billing (プラン変更・支払い・解約) は Free/comp (管理者付与Plus)/stale では
//    非表示、実際に Stripe サブスクがある (billingManaged) ときだけ表示 (ADR-039)。
//  - 従来は `.btn-small` の display:flex が UA の [hidden] を上書きし、非表示のはずが表示されて
//    しまうバグがあった (docs/ui-standards/implementation.md, 4回目の再発)。css/bookshelf.css の
//    `[hidden]{display:none !important}` で構造的に直したため、ここでは attribute でなく
//    getComputedStyle().display を実測して検証する (attribute だけ見るテストだと今回のバグを検出できない)。
//  - あわせて、B案 (グローバル !important) の副作用調査で見つかった hub-goto-account
//    (`style.display` による個別回避を `el.hidden` へ書き換えた箇所) の回帰も確認する。
//  - comp と stale はどちらも billingManaged=false で返るため、hub.planSource (イシュー#248・
//    ADR-038/039) で文言を出し分ける。旧 hub (planSource 未指定) は今まで通り comp 側の文言を保つ
//    (s6-plus-stale-link・#231 で見つかった既知制約への対処)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openSettingsByClick } from './helpers/settings.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

async function bootApp(page, hubOverrides = {}, settingsOverrides = {}) {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    const seededHub = {
        apiBase: 'https://hub.example.test', key: 'hk_test', uid: 'u1', siteId: 's1', email: 'taro@example.com',
        plan: 'free', quotaBytes: 100000000, usedBytes: 0, username: null, bookshelfBase: null,
        ...hubOverrides
    };
    // 起動時にプランを取り直す (イシュー#604) ので、/usage は入れた接続情報と同じ中身を返す (実ハブへ出さない)
    await page.route('https://hub.example.test/usage', (route) => route.fulfill({ json: seededHub }));
    await page.addInitScript(([userDataJson, library, hub, settingsOv]) => {
        const userData = JSON.parse(userDataJson);
        Object.assign(userData.settings, settingsOv);
        localStorage.setItem('virtualBookshelf_userData', JSON.stringify(userData));
        localStorage.setItem('virtualBookshelf_library', library);
        // 同期方式 (データの保存先) はローカルのまま、アカウント (ハブ) 接続だけ設定する
        // (account-username.spec.js と同じ理由: 同期=hub にすると起動時に実ハブへ fetch しにいく)。
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub }));
    }, [fixtureUserData, fixtureLibrary, seededHub, settingsOverrides]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
    });
    return errors;
}

// attribute の hidden ではなく実際の computed display を見る (今回のバグは属性はあるのに
// CSS が上書きして見えてしまう、という attribute だけでは検出できない種類のため)。
function getDisplay(page, id) {
    return page.evaluate((id) => getComputedStyle(document.getElementById(id)).display, id);
}

test.describe('アカウント画面: プラン変更・支払い・解約ボタンの表示 (イシュー#227/#231)', () => {
    test('Free では非表示・comp説明もstale説明もpast_due警告も出ない', async ({ page }) => {
        const errors = await bootApp(page, { plan: 'free' });
        await openSettingsByClick(page, 'account-section');
        expect(await getDisplay(page, 'account-manage-billing')).toBe('none');
        expect(await getDisplay(page, 'account-comp-notice')).toBe('none');
        expect(await getDisplay(page, 'account-stale-notice')).toBe('none');
        expect(await getDisplay(page, 'account-past-due-notice')).toBe('none');
        expect(errors).toEqual([]);
    });

    test('comp (管理者付与 Plus, planSource:comp) では非表示・代わりに説明行が見える', async ({ page }) => {
        const errors = await bootApp(page, { plan: 'plus', billingManaged: false, planSource: 'comp' });
        await openSettingsByClick(page, 'account-section');
        expect(await getDisplay(page, 'account-manage-billing')).toBe('none');
        expect(await getDisplay(page, 'account-comp-notice')).not.toBe('none');
        await expect(page.locator('#account-comp-notice')).toContainText('運営が付与した Plus プラン');
        expect(await getDisplay(page, 'account-stale-notice')).toBe('none');
        expect(await getDisplay(page, 'account-past-due-notice')).toBe('none');
        expect(errors).toEqual([]);
    });

    test('stale (Stripe リンク残骸, planSource:stale・s6-plus-stale-link) では管理ボタンとcomp説明が隠れ、stale説明が見える', async ({ page }) => {
        const errors = await bootApp(page, { plan: 'plus', billingManaged: false, planSource: 'stale', interval: 'month', subStatus: 'active' });
        await openSettingsByClick(page, 'account-section');
        expect(await getDisplay(page, 'account-manage-billing')).toBe('none');
        expect(await getDisplay(page, 'account-comp-notice')).toBe('none');
        expect(await getDisplay(page, 'account-stale-notice')).not.toBe('none');
        await expect(page.locator('#account-stale-notice')).toContainText('支払い情報を確認できません');
        expect(await getDisplay(page, 'account-past-due-notice')).toBe('none');
        expect(errors).toEqual([]);
    });

    test('旧 hub (planSource 未指定, billingManaged=false) では今まで通り comp 説明を表示する (回帰防止)', async ({ page }) => {
        const errors = await bootApp(page, { plan: 'plus', billingManaged: false });
        await openSettingsByClick(page, 'account-section');
        expect(await getDisplay(page, 'account-manage-billing')).toBe('none');
        expect(await getDisplay(page, 'account-comp-notice')).not.toBe('none');
        expect(await getDisplay(page, 'account-stale-notice')).toBe('none');
        expect(errors).toEqual([]);
    });

    test('active (Stripe サブスクあり, billingManaged=true) では表示される', async ({ page }) => {
        const errors = await bootApp(page, { plan: 'plus', billingManaged: true, planSource: 'stripe', subStatus: 'active' });
        await openSettingsByClick(page, 'account-section');
        expect(await getDisplay(page, 'account-manage-billing')).not.toBe('none');
        expect(await getDisplay(page, 'account-comp-notice')).toBe('none');
        expect(await getDisplay(page, 'account-stale-notice')).toBe('none');
        expect(await getDisplay(page, 'account-past-due-notice')).toBe('none');
        expect(errors).toEqual([]);
    });

    test('past_due (支払い遅延) ではボタンは表示のまま警告も出る', async ({ page }) => {
        const errors = await bootApp(page, { plan: 'plus', billingManaged: true, planSource: 'stripe', subStatus: 'past_due' });
        await openSettingsByClick(page, 'account-section');
        expect(await getDisplay(page, 'account-manage-billing')).not.toBe('none');
        expect(await getDisplay(page, 'account-past-due-notice')).not.toBe('none');
        expect(await getDisplay(page, 'account-comp-notice')).toBe('none');
        expect(await getDisplay(page, 'account-stale-notice')).toBe('none');
        expect(errors).toEqual([]);
    });
});

test.describe('ハブ未接続の誘導ボタン (hub-goto-account): B案の副作用回帰 (イシュー#231)', () => {
    // 元々 `gotoBtn.style.display` で個別に回避していた箇所 (「[hidden] が効かない」というコメント
    // 付き)。グローバル [hidden]{display:none !important} を入れる際に el.hidden へ書き換えたため、
    // 意図通り出し分けられるかを固定する。イシュー#1113 からログインする所は「アカウント」の1か所だけなので、
    // 規約に同意済みでも誘導の行を出し、隠すのはログイン中の時だけ。
    test('規約未同意なら表示される', async ({ page }) => {
        const errors = await bootApp(page, { key: '', apiBase: '' });
        await openSettingsByClick(page, 'sync-method-select');
        await page.locator('#sync-method-select').selectOption('hub');
        expect(await getDisplay(page, 'hub-goto-account')).not.toBe('none');
        expect(errors).toEqual([]);
    });

    test('規約同意済みでも、未ログインなら表示され、押すとアカウントでログインできる', async ({ page }) => {
        const errors = await bootApp(page, { key: '', apiBase: '' }, { ackTermsPrivacy: { at: '2026-01-01T00:00:00.000Z', v: 'v1.0' } });
        await openSettingsByClick(page, 'sync-method-select');
        await page.locator('#sync-method-select').selectOption('hub');
        expect(await getDisplay(page, 'hub-goto-account')).not.toBe('none');
        await page.locator('#hub-goto-account').click();
        await expect(page.locator('#account-consent-check')).toBeChecked();
        expect(await getDisplay(page, 'account-gsi-button')).not.toBe('none');
        expect(await getDisplay(page, 'account-login-locked')).toBe('none');
        expect(errors).toEqual([]);
    });

    test('ログイン中なら非表示になる', async ({ page }) => {
        const errors = await bootApp(page);
        await openSettingsByClick(page, 'sync-method-select');
        await page.locator('#sync-method-select').selectOption('hub');
        await expect(page.locator('#hub-use-row')).toBeVisible();
        expect(await getDisplay(page, 'hub-goto-account')).toBe('none');
        expect(errors).toEqual([]);
    });
});
