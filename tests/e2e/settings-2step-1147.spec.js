// イシュー#1147 (ADR-273 決定1): 設定は、どの幅でも「項目の一覧 → 項目のページ」の2段。戻り先と、閉じた後の URL を見る。
// 画面の操作だけで書く。390 の Esc は、スマホやタブレットにキーボードをつないだ時の動き。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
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
        test('項目のページで、確認の箱・選ぶ欄・ユーザー名の入力を開いている時の Esc は、上の物だけを閉じる', async ({ page, browserName }) => {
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
            // 選ぶ欄。Playwright の WebKit は、選ぶ物の一覧を開いても Esc がページへ届くので、ここでは見ない
            if (browserName === 'webkit') return;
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

// ===== パソコンの形 (値は設計書24 M-2)。並べて見る画面どうしは、同じ実行の中で測って比べる =====
test.describe('設定の形 幅1280×800', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    const cat = (page, id) => page.locator(`#settings-master .settings-cat[data-cat="${id}-section"]`);
    const rect = (loc) => loc.evaluate((e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; });
    const near = (got, want, name, tol = 1) => expect(Math.abs(got - want), `${name}: ${got} (決めは ${want})`).toBeLessThanOrEqual(tol);
    async function start(page) {
        resetHubStateForTest(hub, {});
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub' });
        await mockHubForTest(page, hub);
        await mockBillingPagesForTest(page, hub);
        await page.goto(`index.html${SHELF}`);
        await waitForAppLoaded(page);
        await waitForHubStartupForTest(page);
    }
    // つまみが四隅まで画面の中に在り、どこも他の物に隠れていないか
    const tabShown = (page) => page.locator('#sidebar-toggle-btn').evaluate((e) => {
        const b = e.getBoundingClientRect();
        const inside = b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && b.width > 0;
        const own = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && e.contains(t); };
        return inside && own(b.left + b.width / 2, b.top + b.height / 2) && own(b.left + 2, b.top + 10) && own(b.right - 2, b.top + 10) && own(b.left + 2, b.bottom - 10) && own(b.right - 2, b.bottom - 10);
    });

    test('箱の左端と幅が、一覧・項目のページ・プラグイン・本棚管理で同じ。一覧の8つは送らずに全部見える', async ({ page }) => {
        await start(page);
        await page.locator('#sidebar-settings').click();
        await expect(cat(page, 'account')).toBeVisible();
        const groups = page.locator('#settings-master .settings-cat-group');
        await expect(groups).toHaveCount(3);
        const boxes = { 一覧: await rect(groups.first()) };
        near(boxes.一覧.left, 370, '一覧の箱の左端'); near(boxes.一覧.width, 760, '一覧の箱の幅');
        near(boxes.一覧.top, 76, '一覧の初めの箱の上端');
        near((await rect(groups.last())).bottom, 594, '一覧の下端');
        const rows = page.locator('#settings-master .settings-cat:visible');
        await expect(rows).toHaveCount(8);
        for (let i = 0; i < 8; i++) { const b = await rect(rows.nth(i)); near(b.height, 58, `${i + 1}行目の高さ`); expect(b.bottom).toBeLessThanOrEqual(800); }
        expect(await page.locator('.settings-md-body').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
        near((await rect(page.locator('#settings-modal .settings-md-header'))).height, 52, '帯の高さ');
        near((await rect(page.locator('#settings-md-title'))).left, 236, '一覧の題の左端');

        for (const id of Object.keys(CATS)) {
            await cat(page, id).click();
            const box = page.locator(`#${id}-section .ui-box:visible`).first();
            await expect(box).toBeVisible();
            await expect(page.locator(`#${id}-section-title`)).toBeHidden(); // 名前は帯に出ている
            boxes[CATS[id]] = await rect(box);
            if (id === 'display') near(boxes[CATS[id]].top, 106.5, '項目のページの初めの箱の上端');
            near((await rect(page.locator('#settings-md-title'))).left, 276, '「←」の在るページの題の左端');
            await page.locator('#settings-back').click();
            await expect(cat(page, 'account')).toBeVisible();
        }
        await cat(page, 'plugins').click();
        await expect(page.locator('#plugins-page .plugin-group-grid').first()).toBeVisible();
        boxes.プラグイン = await rect(page.locator('#plugins-page .plugin-group-grid').first());
        await page.locator('#sidebar-manage-bookshelves').click();
        await expect(page.locator('#bookshelves-list')).toBeVisible();
        boxes.本棚管理 = await rect(page.locator('#bookshelves-list'));
        for (const [name, b] of Object.entries(boxes)) { near(b.left, boxes.一覧.left, `${name}の箱の左端`); near(b.width, boxes.一覧.width, `${name}の箱の幅`); }
    });

    test('左の列のつまみは、設定・プラグイン・本棚管理でも全部見えて押せる。上に開いた面より前には出ない', async ({ page }) => {
        await start(page);
        const tab = page.locator('#sidebar-toggle-btn');
        expect(await tabShown(page)).toBe(true); // 本棚の画面 (比べる元)
        const home = await rect(tab);
        await page.locator('#sidebar-settings').click();
        await expect(cat(page, 'account')).toBeVisible();
        expect(await tabShown(page)).toBe(true);
        expect(await rect(tab)).toEqual(home);
        // 押すと左の列が閉じ、設定は開いたまま。もう1回で元に戻る
        await tab.click();
        await expect(page.locator('body')).toHaveClass(/left-collapsed/);
        await expect(cat(page, 'account')).toBeVisible();
        await expect.poll(() => tabShown(page)).toBe(true);
        await tab.click();
        await expect(page.locator('body')).not.toHaveClass(/left-collapsed/);
        await expect.poll(() => rect(tab)).toEqual(home);
        // ⌘K
        await page.keyboard.press('Control+k');
        await expect(page.locator('#command-palette')).toBeVisible();
        expect(await tabShown(page)).toBe(false);
        await page.keyboard.press('Escape');
        await expect(page.locator('#command-palette')).toBeHidden();
        expect(await tabShown(page)).toBe(true);
        // 確認の箱
        await cat(page, 'account').click();
        await page.locator('#account-section .ui-row', { hasText: 'ログアウト' }).getByRole('button').click();
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        expect(await tabShown(page)).toBe(false);
        await page.keyboard.press('Escape');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await page.locator('#settings-back').click();
        // 窓 (本を取り込む)
        await cat(page, 'library').click();
        await page.locator('#library-section .ui-row', { hasText: '手動で追加' }).first().click();
        await expect(page.locator('#add-book-modal')).toBeVisible();
        expect(await tabShown(page)).toBe(false);
        await page.keyboard.press('Escape');
        await expect(page.locator('#add-book-modal')).toBeHidden();
        await page.locator('#settings-back').click();
        // プラグイン・本棚管理
        await cat(page, 'plugins').click();
        await expect(page.locator('#plugins-page')).toBeVisible();
        expect(await tabShown(page)).toBe(true);
        await page.locator('#sidebar-manage-bookshelves').click();
        await expect(page.locator('#shelves-page')).toBeVisible();
        expect(await tabShown(page)).toBe(true);
        // 全部閉じると、本棚の画面の元の重なりに戻る
        await page.locator('#sidebar-bookshelf-tree .tree-node').first().click();
        await expect(page.locator('#shelves-page')).toBeHidden();
        expect(await tab.evaluate((e) => getComputedStyle(e).zIndex)).toBe('60');
        expect(await tabShown(page)).toBe(true);
    });

    for (const id of [null, 'display']) {
        test(`窓の幅を変えても、${id ? '項目のページ' : '一覧'}が崩れず、開いている所が変わらない`, async ({ page }) => {
            await start(page);
            await page.locator('#sidebar-settings').click();
            await expect(cat(page, 'account')).toBeVisible();
            if (id) { await cat(page, id).click(); await expect(page.locator(`#${id}-section`)).toBeVisible(); }
            const box = id ? page.locator(`#${id}-section .ui-box`).first() : page.locator('#settings-master .settings-cat-group').first();
            const first = await rect(box);
            for (const width of [1280, 1000, 901, 900, 600, 390, 1280]) {
                await page.setViewportSize({ width, height: 800 });
                await expect(page.locator('#settings-md-title')).toHaveText(id ? CATS[id] : '設定');
                await expect(page.locator('#settings-master')).toBeVisible({ visible: !id });
                await expect(page.locator('#settings-detail')).toBeVisible({ visible: !!id });
                await expect.poll(() => page.evaluate((id) => {
                    const out = [], body = document.querySelector('.settings-md-body');
                    if (document.documentElement.scrollWidth > innerWidth) out.push('ページが横に送れる');
                    if (body.scrollWidth > body.clientWidth) out.push('設定が横に送れる');
                    const seen = (e) => e.getClientRects().length > 0;
                    const boxes = [...document.querySelectorAll(id ? `#${id}-section .ui-box` : '#settings-master .settings-cat-group')].filter(seen).map((e) => e.getBoundingClientRect());
                    const area = body.getBoundingClientRect();
                    boxes.forEach((b, i) => { if (b.left < area.left + 11 || b.right > area.right - 11) out.push(`箱${i + 1}が端に付いている`); if (i && b.top < boxes[i - 1].bottom) out.push(`箱${i + 1}が重なっている`); });
                    for (const row of document.querySelectorAll(id ? `#${id}-section .ui-row` : '#settings-master .settings-cat')) {
                        if (!seen(row)) continue;
                        const kids = [...row.children].filter(seen).map((e) => e.getBoundingClientRect());
                        const b = row.getBoundingClientRect();
                        if (kids.some((k) => k.left < b.left || k.right > b.right + 0.5)) out.push(`はみ出し: ${row.textContent.trim().slice(0, 20)}`);
                        for (let i = 1; i < kids.length; i++) if (kids[i].left < kids[i - 1].right - 0.5 && kids[i].top < kids[i - 1].bottom - 0.5) out.push(`重なり: ${row.textContent.trim().slice(0, 20)}`);
                    }
                    return out;
                }, id), { message: `幅${width}` }).toEqual([]);
            }
            await expect.poll(async () => JSON.stringify(await rect(box))).toBe(JSON.stringify(first));
            // 幅を戻した後も、左の列とつまみが押せる
            await expect.poll(() => tabShown(page)).toBe(true);
            await page.locator('#sidebar-settings').click();
            await expect(cat(page, 'account')).toBeVisible();
        });
    }

    test('狭い幅で設定を開いてから広げても、左の列とつまみが押せる。狭めると下のメニューが押せる', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 800 });
        await start(page);
        await page.locator('[data-mobile-nav="settings"]').click();
        await cat(page, 'display').click();
        await expect(page.locator('#display-section')).toBeVisible();
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect.poll(() => tabShown(page)).toBe(true);
        await page.locator('#sidebar-settings').click();
        await expect(cat(page, 'account')).toBeVisible();
        await page.setViewportSize({ width: 390, height: 800 });
        await page.locator('[data-mobile-nav="home"]').click();
        await expect(page.locator('#settings-modal')).toBeHidden();
    });

    test('窓が低くて一覧を下へ送った時、項目のページは上から出て、一覧は元の位置に戻る', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 420 });
        await start(page);
        await page.locator('#sidebar-settings').click();
        await expect(cat(page, 'account')).toBeVisible();
        const body = page.locator('.settings-md-body');
        const top = () => body.evaluate((e) => Math.round(e.scrollTop));
        await body.evaluate((e) => { e.scrollTop = 150; });
        await cat(page, 'display').click();
        await expect(page.locator('#display-section')).toBeVisible();
        expect(await top()).toBe(0);
        await body.evaluate((e) => { e.scrollTop = 90; });
        await page.locator('#settings-back').click();
        await expect(cat(page, 'account')).toBeVisible();
        expect(await top()).toBe(150);
    });
});

// ===== 表示の設定 (設計書24 M-5・M-6)。選べる物の数は画面の幅でなく、カーソルの有無で決まる =====
const DEVICE_KEY = 'virtualBookshelf_deviceSettings';
const deviceSaved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), DEVICE_KEY);
const touchOnly = (page) => page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches);
const optionsOf = (page, id) => page.locator(`#${id} option`).allTextContents();
const THREE = ['常に表示', 'カーソル位置の本のみ', '非表示'], TWO = ['常に表示', '非表示'];
const SELECTS = ['setting-star-visibility', 'setting-memo-visibility'];
async function openDisplay(page) {
    await page.locator(page.viewportSize().width < 901 ? '[data-mobile-nav="settings"]' : '#sidebar-settings').click();
    await page.locator('#settings-master .settings-cat[data-cat="display-section"]').click();
    await expect(page.locator('#display-section')).toBeVisible();
}
async function startWith(page, device) {
    resetHubStateForTest(hub, {});
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub' });
    await mockHubForTest(page, hub);
    await mockBillingPagesForTest(page, hub);
    // 最初の1回だけ入れる (読み直しで、選び替えた値を上書きしない)
    await page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('dev1147')) { sessionStorage.setItem('dev1147', '1'); localStorage.setItem(k, v); } }, [DEVICE_KEY, JSON.stringify(device)]);
    await page.goto(`index.html${SHELF}`);
    await waitForAppLoaded(page);
    await waitForHubStartupForTest(page);
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
}
const HOVER = { starVisibility: 'hover', memoVisibility: 'hover', defaultView: 'covers' };
const card2 = (page) => page.locator('#bookshelf .book-item[data-asin="B000000002"]'); // 星5・ひとこと「テストメモ」

test.describe('表示の設定 タッチだけの端末 (幅390)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('選べる物は2つ。「カーソル位置の本のみ」だった人は「常に表示」になり、保存した値は変わらない', async ({ page }) => {
        await startWith(page, HOVER);
        expect(await touchOnly(page)).toBe(true);
        await expect(card2(page).locator('.cover-stars-layer .star-rating')).toBeVisible();
        await expect(card2(page).locator('.book-memo')).toHaveText('テストメモ');
        await expect(card2(page).locator('.book-memo')).toBeVisible();
        await expect(page.locator('.card-hover-pop')).toHaveCount(0);
        await openDisplay(page);
        for (const id of SELECTS) {
            expect(await optionsOf(page, id)).toEqual(TWO);
            await expect(page.locator(`#${id}`)).toHaveValue('always');
        }
        // ほかの行を変えて保存が走っても、2つの値は hover のまま
        await page.locator('#setting-default-view').selectOption('list');
        await expect.poll(async () => (await deviceSaved(page)).defaultView).toBe('list');
        expect(await deviceSaved(page)).toMatchObject({ starVisibility: 'hover', memoVisibility: 'hover' });
    });

    test('「非表示」に替えて読み直すと残る', async ({ page }) => {
        await startWith(page, HOVER);
        await openDisplay(page);
        for (const id of SELECTS) await page.locator(`#${id}`).selectOption('hidden');
        await page.reload();
        await waitForAppLoaded(page);
        for (const id of SELECTS) await expect(page.locator(`#${id}`)).toHaveValue('hidden');
        expect(await deviceSaved(page)).toMatchObject({ starVisibility: 'hidden', memoVisibility: 'hidden' });
        await page.locator('#settings-back').click();
        await page.goBack();
        await expect(card2(page)).toBeVisible();
        await expect(card2(page).locator('.star-rating')).toHaveCount(0);
        await expect(card2(page).locator('.book-memo')).toHaveCount(0);
    });
});

test.describe('表示の設定 パソコン', () => {
    test.use({ hasTouch: false, isMobile: false });

    test('同じ保存データで選べる物は3つ。窓を390に狭めても、選べる物も値も変わらない', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await startWith(page, HOVER);
        expect(await touchOnly(page)).toBe(false);
        await expect(card2(page).locator('.card-hover-pop')).toHaveCount(1);
        await openDisplay(page);
        for (const width of [1280, 390, 1280]) {
            await page.setViewportSize({ width, height: 800 });
            for (const id of SELECTS) {
                expect(await optionsOf(page, id)).toEqual(THREE);
                await expect(page.locator(`#${id}`)).toHaveValue('hover');
            }
        }
        // 狭いまま読み直しても同じ
        await page.setViewportSize({ width: 390, height: 800 });
        await page.reload();
        await waitForAppLoaded(page);
        for (const id of SELECTS) { expect(await optionsOf(page, id)).toEqual(THREE); await expect(page.locator(`#${id}`)).toHaveValue('hover'); }
        expect(await deviceSaved(page)).toMatchObject({ starVisibility: 'hover', memoVisibility: 'hover' });
    });
});

const CUSTOM = { 'manifest.json': JSON.stringify({ id: 'my-tool', name: 'じぶんの道具', version: '1.0.0', icon: 'wrench' }),
    'index.js': "export function activate(api) { api.addUIButton({ id: 'my-tool-btn', label: 'じぶんの道具', title: '説明だけの字', iconName: 'star', onClick: () => { document.body.dataset.myTool = '1'; } }); }" };
for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`表示の設定 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone });

        test('星評価を「非表示」にすると、重ねる行が消え、戻すと出る。行の間の線は1本ずつ', async ({ page }) => {
            await startWith(page, {});
            await openDisplay(page);
            const row = page.locator('#display-section .ui-row', { hasText: '星評価を表紙に重ねて表示' });
            // 見えている行ごとの、上の線の有無と、行どうしのすき間
            const lines = () => page.locator('#display-section .ui-box').first().evaluate((box) => {
                const rows = [...box.children].filter((e) => e.getClientRects().length);
                return rows.map((e, i) => ({ line: getComputedStyle(e, '::before').borderTopWidth === '1px', gap: i ? Math.round(e.getBoundingClientRect().top - rows[i - 1].getBoundingClientRect().bottom) : 0 }));
            });
            const good = (n) => Array.from({ length: n }, (_, i) => ({ line: i > 0, gap: 0 }));
            await expect(row).toBeVisible();
            expect(await lines()).toEqual(good(4));
            await page.locator('#setting-star-visibility').selectOption('hidden');
            await expect(row).toBeHidden();
            expect(await lines()).toEqual(good(3));
            await page.reload();
            await waitForAppLoaded(page);
            await expect(page.locator('#display-section')).toBeVisible();
            await expect(row).toBeHidden();
            await page.locator('#setting-star-visibility').selectOption('always');
            await expect(row).toBeVisible();
            expect(await lines()).toEqual(good(4));
        });

        test('「本棚の表示形式」を替えると、今の本棚の表示も替わる', async ({ page }) => {
            await startWith(page, { defaultView: 'covers' });
            await expect(page.locator('#bookshelf')).toHaveClass(/view-covers/);
            await openDisplay(page);
            await page.getByLabel('本棚の表示形式', { exact: true }).selectOption('list');
            await page.locator('#settings-back').click();
            await expect(page.locator('#settings-master .settings-cat[data-cat="display-section"]')).toContainText('本棚の表示形式：リスト');
            await page.goBack();
            await expect(page.locator('#settings-modal')).toBeHidden();
            await expect(page.locator('#bookshelf')).toHaveClass(/view-list/);
        });

        test('左の列のプラグインのボタン: 「アイコンだけ」で字が消え、読み上げの名前・押す動き・押せる範囲44が残る', async ({ page }) => {
            await bootWithPluginStore(page, { plugins: { 'my-tool': CUSTOM } });
            const NAMES = ['ダークテーマ', 'シリーズまとめ', 'じぶんの道具'];
            const foot = page.locator('#header-controls');
            const btn = (name) => foot.getByRole('button', { name, exact: true });
            const labels = (px) => foot.locator('.plugin-ui-label').evaluateAll((els, min) => els.map((e) => (e.getBoundingClientRect().width > 1) === min), px);
            const openFoot = async () => { if (phone) { await page.locator('[data-mobile-nav="shelves"]').click(); await expect(page.locator('#app-sidebar')).toBeInViewport({ ratio: 0.99 }); } };
            const closeFoot = async () => { if (phone) { await page.goBack(); await expect(page.locator('#app-sidebar')).not.toBeInViewport({ ratio: 0.01 }); } };
            const choose = async (label) => {
                await openDisplay(page);
                await page.getByLabel('左の列のプラグインのボタン', { exact: true }).selectOption({ label });
                await page.locator('#settings-back').click();
                await page.goBack();
                await expect(page.locator('#settings-modal')).toBeHidden();
            };
            const check = async (shown) => {
                await openFoot();
                await expect(foot.getByRole('button')).toHaveCount(3);
                for (const n of NAMES) { await expect(btn(n)).toBeVisible(); await expect(btn(n).locator('.plugin-ui-icon svg')).toBeVisible(); }
                expect(await labels(true)).toEqual(shown ? [true, true, true] : [false, false, false]);
                // ボタンの見た目の左端は、どちらの形でも上のアカウントの箱とそろう
                const left = (loc) => loc.evaluate((e) => e.getBoundingClientRect().left);
                expect(Math.abs(await left(foot.getByRole('button').first()) - await left(page.locator('.sidebar-account-chip')))).toBeLessThanOrEqual(1);
            };
            await check(true);
            await closeFoot();
            await choose('アイコンだけ');
            await check(false);
            for (const n of NAMES) expect(await btn(n).getAttribute('title')).toContain(n);
            // 押せる範囲: 中心から上下左右21 (44の内側) が自分に当たり、隣の範囲と重ならない
            const hit = await foot.getByRole('button').evaluateAll((els) => els.map((e) => {
                const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
                const own = [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => { const t = document.elementFromPoint(x + dx, y + dy); return !!t && e.contains(t); });
                return { own, x, y };
            }));
            hit.forEach((a, i) => { expect(a.own, `${NAMES[i]}の押せる範囲`).toBe(true); hit.slice(i + 1).forEach((b) => expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(44)); });
            if (!phone) { // 並び替え: 左端の物を右端へ運ぶ
                const order = () => foot.locator('.plugin-ui-label').allTextContents();
                const before = await order();
                const from = await foot.getByRole('button').first().boundingBox(), to = await foot.getByRole('button').last().boundingBox();
                await page.mouse.move(from.x + 16, from.y + 16);
                await page.mouse.down();
                await page.mouse.move(to.x + 28, to.y + 16, { steps: 8 });
                await page.mouse.up();
                await expect.poll(order).toEqual([before[1], before[2], before[0]]);
            }
            await btn('じぶんの道具').click();
            await expect(page.locator('body')).toHaveAttribute('data-my-tool', '1');
            await btn('ダークテーマ').click();
            await expect(page.locator('body')).toHaveClass(/plugin-dark/);
            await expect(btn('ダークテーマ')).toHaveAttribute('aria-pressed', 'true');
            await expect(btn('ダークテーマ')).toHaveClass(/is-on/);
            await closeFoot();
            await page.reload();
            await waitForHubStartupForTest(page);
            expect((await deviceSaved(page)).pluginButtonLabel).toBe('icon');
            await check(false);
            await closeFoot();
            await choose('アイコンと名前');
            await check(true);
        });
    });
}
