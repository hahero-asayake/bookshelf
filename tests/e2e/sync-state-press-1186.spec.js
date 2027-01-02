// イシュー#1186: 保存の失敗の［再試行］を押している間に、別の道の再試行 (タブに戻った時) がまた失敗して状態が描き直されても、
// 押したボタンは残って効く (状態バーの #1128 と同じ形)。見る所は、設定の「保存状態」の行と、本棚管理の頭。
// 続けて、［再試行］の直後に「←」・「←」の直後に［再試行］を押しても、両方が効く。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, failHubWritesForTest } from './helpers/gate-hub.js';
import { shortenSyncRetryForTest } from './helpers/gate-sync-retry.js';
import { openSettingsByClick } from './helpers/settings.js';

const SECTION = 'sync-section';

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`保存の状態を押す 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        const rowRetry = (page) => page.locator('#sync-state-actions').getByRole('button', { name: '再試行', exact: true });
        const headRetry = (page) => page.locator('#shelves-save-state').getByRole('button', { name: '再試行', exact: true });
        const openManage = async (page) => {
            if (phone) await page.locator('[data-mobile-nav="shelves"]').click();
            await page.locator('#sidebar-manage-bookshelves').click();
            await expect(page.locator('#shelves-page')).toBeVisible();
        };

        // ハブへの書き込みを失敗させ、本棚管理で説明を直して保存を走らせる。自動の再試行が尽きて止まった所 (本棚管理の頭に［再試行］) で返す
        async function stopAtFailure(page) {
            const hub = createHubStateForTest();
            await shortenSyncRetryForTest(page);
            seedHubDataForTest(hub);
            await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
            await mockHubForTest(page, hub);
            await bootAppForTest(page);
            await waitForHubStartupForTest(page);
            await openManage(page);
            await page.locator('#add-bookshelf').click();
            await expect(page.locator('#bookshelf-name')).toBeFocused();
            failHubWritesForTest(hub);
            await page.locator('#bookshelf-description').fill('押している間の描き直しを見る本棚');
            await page.locator('#bookshelf-name').focus();
            await expect(headRetry(page)).toBeVisible({ timeout: 15_000 });
            return hub;
        }
        const writable = (hub) => { hub.failWrites = false; hub.failNextWrites = 0; };

        // ボタンを押したまま、タブに戻った時の再試行をもう1回失敗させ、書けるようにしてから指を離す
        async function pressThroughRedraw(page, hub, button) {
            // 描き直しの数は、設定の「保存状態」の行の説明が書き直された回数で見る (本棚管理を開いている間も、同じ時に描かれる)
            await page.evaluate(() => { window.__drawn = 0; new MutationObserver(() => { window.__drawn++; }).observe(document.querySelector('#sync-state-desc'), { childList: true }); });
            const box = await button.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down();
            const failed = page.waitForResponse((r) => r.request().method() !== 'GET' && r.status() >= 500);
            await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
            await failed;
            await expect.poll(() => page.evaluate(() => window.__drawn), { message: '押している間に、保存の状態が描き直された' }).toBeGreaterThan(0);
            await expect(button).toBeVisible();
            writable(hub);
            await page.mouse.up();
        }

        test('本棚管理の頭: 押している間に状態が描き直されても、［再試行］が効いて「保存済み」になる', async ({ page }) => {
            test.setTimeout(90_000);
            const hub = await stopAtFailure(page);
            await pressThroughRedraw(page, hub, headRetry(page));
            await expect(page.locator('#shelves-save-state')).toHaveText(/^保存済み/, { timeout: 15_000 });
        });

        test('設定の「保存状態」の行: 押している間に状態が描き直されても、［再試行］が効いて「保存済み」になる', async ({ page }) => {
            test.setTimeout(90_000);
            const hub = await stopAtFailure(page);
            await openSettingsByClick(page, SECTION);
            await expect(rowRetry(page)).toBeVisible();
            await pressThroughRedraw(page, hub, rowRetry(page));
            await expect(page.locator('#obsidian-sync-status')).toHaveText(/^保存済み/, { timeout: 15_000 });
        });

        for (const order of ['［再試行］→「←」', '「←」→［再試行］']) {
            test(`設定: ${order} を続けて押すと、保存され、一覧へ戻る`, async ({ page }) => {
                test.setTimeout(90_000);
                const hub = await stopAtFailure(page);
                await openSettingsByClick(page, SECTION);
                await expect(rowRetry(page)).toBeVisible();
                writable(hub);
                // 1つ目の動きが終わる前に2つ目を押す (間を空けない)
                await page.evaluate((retryFirst) => {
                    const b = [document.querySelector('#sync-state-actions button'), document.querySelector('#settings-back')];
                    (retryFirst ? b : b.reverse()).forEach((x) => x.click());
                }, order.startsWith('［'));
                await expect(page.locator('#settings-master')).toBeVisible();
                await expect(page.locator('#settings-back')).toBeHidden();
                await expect(page.locator(`#settings-master .settings-cat[data-cat="${SECTION}"] .settings-cat-ds`)).toContainText('保存済み', { timeout: 15_000 });
            });
        }
    });
}
