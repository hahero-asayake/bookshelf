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
        near((await rect(page.locator('.settings-md-header'))).height, 52, '帯の高さ');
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
