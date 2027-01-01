// イシュー#1147 (ADR-273 決定1): 設定は、どの幅でも「項目の一覧 → 項目のページ」の2段。戻り先と、閉じた後の URL を見る。
// 画面の操作だけで書く。390 の Esc は、スマホやタブレットにキーボードをつないだ時の動き。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { createHubStateForTest, resetHubStateForTest, seedHubLoginForTest, mockHubForTest, mockBillingPagesForTest, seedHubDataForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const hub = createHubStateForTest();
const SHELF = '#/bookshelf/all';
const CATS = { account: 'アカウント', sync: '同期', library: '蔵書', display: '表示', longmemo: 'Kindle・読書ノート', guide: 'ヘルプ・開発資料', about: 'アプリ情報' };

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`設定の2段 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        const T = (page, id) => page.locator(`#${id}`);
        const modal = (page) => T(page, 'settings-modal');
        const cat = (page, id) => page.locator(`#settings-master .settings-cat[data-cat="${id}-section"]`);
        const faces = (page) => page.evaluate(() => ((history.state && history.state.nav && history.state.nav.faces) || []).map((f) => f.id));
        const urlIs = (page, hash) => expect.poll(() => new URL(page.url()).hash).toBe(hash);
        const settingsButton = (page) => page.locator(phone ? '[data-mobile-nav="settings"]' : '#sidebar-settings');
        const BACKS = {
            '「←」': (page) => T(page, 'settings-back').click(),
            'ブラウザの戻る': (page) => page.goBack(),
            'Esc': (page) => page.keyboard.press('Escape'),
        };

        async function start(page, hash = SHELF) {
            resetHubStateForTest(hub, {});
            seedHubDataForTest(hub);
            await seedHubLoginForTest(page, hub, { method: 'hub' });
            await mockHubForTest(page, hub);
            await mockBillingPagesForTest(page, hub);
            await page.goto(`index.html${hash}`);
            await waitForAppLoaded(page);
            await waitForHubStartupForTest(page);
        }
        async function expectList(page, { landed = false } = {}) {
            await expect(cat(page, 'account')).toBeVisible();
            await expect(T(page, 'settings-detail')).toBeHidden();
            await expect(T(page, 'settings-back')).toBeHidden();
            await expect(T(page, 'settings-md-title')).toHaveText('設定');
            await expect(T(page, 'settings-md-title').locator('.h-icon')).toHaveAttribute('data-icon', 'settings');
            await urlIs(page, '#/settings');
            if (!landed) await expect.poll(() => faces(page)).toEqual(['settings-modal']);
        }
        async function expectDetail(page, id) {
            await expect(T(page, `${id}-section`)).toBeVisible();
            await expect(T(page, 'settings-master')).toBeHidden();
            await expect(T(page, 'settings-back')).toBeVisible();
            await expect(T(page, 'settings-md-title')).toHaveText(CATS[id]);
            await expect(T(page, 'settings-md-title').locator('.h-icon')).not.toHaveAttribute('data-icon', 'settings');
            await urlIs(page, '#/settings');
        }
        async function expectShelf(page) {
            await expect(modal(page)).toBeHidden();
            await urlIs(page, SHELF);
            await expect.poll(() => faces(page)).toEqual([]);
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
        }
        async function openDetail(page, id) {
            await settingsButton(page).click();
            await expectList(page);
            await cat(page, id).click();
            await expectDetail(page, id);
        }

        // ===== (a) 一覧 → 項目 → 一覧 =====
        for (const how of Object.keys(BACKS)) {
            test(`一覧から8つの項目へ入り、${how}で一覧に着く`, async ({ page }) => {
                await start(page);
                await settingsButton(page).click();
                await expectList(page);
                await expect(page.locator('#settings-master .settings-cat:visible')).toHaveCount(8);
                for (const id of Object.keys(CATS)) {
                    await cat(page, id).click();
                    await expectDetail(page, id);
                    await expect.poll(() => faces(page)).toEqual(['settings-modal', 'settings-cat']);
                    await BACKS[how](page);
                    await expectList(page);
                }
                // プラグインは専用のページ。着く所だけを見る
                await cat(page, 'plugins').click();
                await expect(T(page, 'plugins-page')).toBeVisible();
                if (how === '「←」') await T(page, 'plugins-page-back').click(); else await BACKS[how](page);
                await expect(T(page, 'plugins-page')).toBeHidden();
                await expectList(page);
                // 8回行き来しても段が溜まらない: 戻る1回で元の本棚
                await page.goBack();
                await expectShelf(page);
            });
        }

        // ===== (b) 項目のページへ直に入る =====
        const DIRECT = {
            '絞り込みの［表示項目を選択］': ['display', async (page) => { await T(page, 'toggle-filter').click(); await T(page, 'filter-items-open').click(); }],
        };
        // 左下のアカウント名は、390 では引き出しの中に在る。引き出しの段は設定の段へ引き継がれる
        DIRECT['左下のアカウント名'] = ['account', async (page) => {
            if (phone) { await page.locator('[data-mobile-nav="shelves"]').click(); await expect(page.locator('body')).toHaveClass(/drawer-open/); }
            await T(page, 'sidebar-account').click();
        }];
        for (const [name, [id, enter]] of Object.entries(DIRECT)) {
            for (const how of Object.keys(BACKS)) {
                test(`${name}から直に入り、${how}で前の本棚に着く (読み直した後も同じ)`, async ({ page }) => {
                    await start(page);
                    for (const reload of [false, true]) {
                        await enter(page);
                        await expectDetail(page, id);
                        if (reload) { await page.reload(); await waitForAppLoaded(page); await expectDetail(page, id); }
                        await BACKS[how](page);
                        await expectShelf(page);
                    }
                });
            }
        }

        test('直に入った項目のページで Esc を続けて2回押しても、前の本棚より前へは戻らない', async ({ page }) => {
            await start(page, '');
            await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
            await DIRECT['絞り込みの［表示項目を選択］'][1](page);
            await expectDetail(page, 'display');
            await page.evaluate(() => { for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
            await expectShelf(page);
            await page.waitForTimeout(500);
            await expectShelf(page);
        });

        // ===== (c)(d) URL を直に開く・読み直し =====
        test('設定の URL を直に開くと一覧。項目のページは読み直しても残り、「←」と Esc は一覧に着く', async ({ page }) => {
            await start(page, '#/settings');
            await expectList(page, { landed: true });
            for (const how of ['「←」', 'Esc']) {
                await cat(page, 'display').click();
                await expectDetail(page, 'display');
                await page.reload();
                await waitForAppLoaded(page);
                await expectDetail(page, 'display');
                await BACKS[how](page);
                await expectList(page, { landed: true });
            }
        });

        // ===== (e) 項目のページで「設定」を押す =====
        test('項目のページで「設定」を押すと一覧に着き、段が残らない', async ({ page }) => {
            await start(page);
            await openDetail(page, 'display');
            await settingsButton(page).click();
            await expectList(page);
            await page.goBack();
            await expectShelf(page);
            // 直に入った時も一覧に着く。読み直しても一覧のまま
            await DIRECT['絞り込みの［表示項目を選択］'][1](page);
            await expectDetail(page, 'display');
            await settingsButton(page).click();
            await expectList(page);
            await page.reload();
            await waitForAppLoaded(page);
            await expectList(page);
        });

        // ===== (f) 閉じた後の URL =====
        test('本棚から開いた設定の一覧を Esc で閉じると、URL も開く前の本棚に戻る (読み直した後も同じ)', async ({ page }) => {
            await start(page, '');
            await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
            for (const reload of [false, true]) {
                await settingsButton(page).click();
                await expectList(page);
                if (reload) { await page.reload(); await waitForAppLoaded(page); await expectList(page); }
                await page.keyboard.press('Escape');
                await expectShelf(page);
            }
            // 同じ本棚の段が2つ並ばない: 戻る1回でホーム
            await page.goBack();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
        });

        test('ホームから開いた設定の一覧を Esc で閉じるとホームに戻る', async ({ page }) => {
            await start(page, '');
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await settingsButton(page).click();
            await expectList(page);
            await page.keyboard.press('Escape');
            await expect(modal(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await expect.poll(() => new URL(page.url()).hash).toMatch(/^(#\/?)?$/);
        });

        // ===== (g) 上に開いた物の Esc =====
        test('項目のページで、確認の箱・選ぶ欄・ユーザー名の入力を開いている時の Esc は、上の物だけを閉じる', async ({ page }) => {
            await start(page);
            await openDetail(page, 'account');
            // 確認の箱
            await page.locator('#account-section .ui-row', { hasText: 'ログアウト' }).getByRole('button').click();
            await expect(page.locator('.cfm-overlay')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expectDetail(page, 'account');
            // ユーザー名の入力
            await T(page, 'account-username-edit').click();
            await expect(T(page, 'account-username-input')).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(T(page, 'account-username-form')).toBeHidden();
            await expect(T(page, 'account-username-edit')).toBeFocused();
            await expectDetail(page, 'account');
            await page.keyboard.press('Escape');
            await expectList(page);
            // 選ぶ欄
            await cat(page, 'display').click();
            await expectDetail(page, 'display');
            await page.locator('#display-section select:visible').first().click();
            await page.keyboard.press('Escape');
            await page.waitForTimeout(300);
            await expectDetail(page, 'display');
            await page.keyboard.press('Escape');
            await expectList(page);
        });
    });
}
