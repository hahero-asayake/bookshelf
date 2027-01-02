// 使用量の帯 (イシュー#1216・設計書24 の M-6 の「使用量の帯の値」と U044b)。
// 形: 80%・95%・超過の3段とも、高さ・× の位置・ボタンの字が同じ。
// 閉じた段階: この端末だけが覚える。読み直しても同じ段階では出ず、上の段階で出る。80%を下回ったら忘れる。別の人には効かない。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { HUB_BASE } from './helpers/gate-hub.js';
import { bootAccount, openGatedTab } from './helpers/relogin.js';
import { login, logout, settle, switchToB } from './helpers/login-destination.js';

test.setTimeout(90_000);
const MB = 1024 * 1024;
const KEY = 'bookshelf_usageAlertClosed_v1';
const LEVELS = { '80%': 85, '95%': 96, '超過': 150 };
const band = (page) => page.locator('#usage-alert-banner');
const closeBand = (page) => page.locator('#usage-alert-close');
const kept = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const boot = (page, used) => bootAccount(page, { own: 3, arrange: (hub) => { hub.usedBytes = used * MB; } });
/** 使用量を変えて読み直し、起動の取り直しが済むまで待つ */
async function reloadWith(page, hub, used) {
    hub.usedBytes = used * MB;
    await page.reload();
    await settle(page);
}
const refresh = async (page) => {
    await openSettingsByClick(page, 'account-section');
    await page.locator('#account-usage-refresh').click();
    await expect(page.locator('.toast-message', { hasText: '使用量を更新しました。' })).toBeVisible();
};
const rect = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });

for (const [width, height, H, R] of [[390, 844, 101, 386], [1280, 800, 53, 1276]]) test.describe(`幅${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 900 });
    for (const [level, used] of Object.entries(LEVELS)) test(`形 ${width}・${level}: 高さ${H}・× の右端${R}・字14・ボタン36`, async ({ page }) => {
        await boot(page, used);
        await expect(band(page)).toBeVisible();
        const b = await rect(band(page));
        expect.soft(b.height, '帯の高さ').toBeCloseTo(H, 0);
        const x = await rect(closeBand(page));
        expect.soft([Math.round(x.width), Math.round(x.height)], '× の大きさ').toEqual([36, 36]);
        expect.soft(Math.round(x.right), '× の右端').toBe(R);
        const xi = await rect(closeBand(page).locator('svg'));
        expect.soft(Math.abs((xi.left + xi.right) - (x.left + x.right)) / 2, '× の絵はボタンの真ん中').toBeLessThan(0.6);
        expect.soft(await closeBand(page).evaluate((el) => { const t = document.createElement('i'); t.style.color = 'var(--muted)'; el.append(t); const c = [getComputedStyle(el.querySelector('svg')).color, getComputedStyle(t).color]; t.remove(); return c[0] === c[1]; }), '× は灰色').toBe(true);
        const m = await page.locator('#usage-alert-msg').evaluate((el) => { const s = getComputedStyle(el); const r = document.createRange(); r.selectNodeContents(el); const t = r.getBoundingClientRect(); return { size: s.fontSize, left: Math.round(t.left), lines: Math.round(t.height / parseFloat(s.lineHeight)) }; });
        expect.soft(m.size, '字の大きさ').toBe('14px');
        expect.soft(m.left, '字の左端').toBe(16);
        expect.soft(m.lines, '行の数').toBeLessThanOrEqual(width < 900 ? 2 : 1);
        const up = page.locator('#usage-alert-upgrade');
        await expect.soft(up).toHaveText('Plus プランを見る');
        const shown = await page.locator('#usage-alert-banner .usage-alert-actions .btn').evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { h: Math.round(r.height), left: r.left, right: r.right, top: r.top }; }));
        expect.soft(shown.map((s) => s.h), 'ボタンの高さ').toEqual(level === '超過' ? [36, 36] : [36]);
        for (const s of shown) {
            expect.soft(s.right, 'ボタンが画面に収まる').toBeLessThanOrEqual(width);
            if (width < 900) expect.soft(s.top, 'ボタンは文の下の段').toBeGreaterThanOrEqual(x.bottom);
            else expect.soft(s.right, 'ボタンは × の左').toBeLessThanOrEqual(x.left);
        }
        if (width < 900) expect.soft(Math.round(shown[0].left), 'ボタンの左端').toBe(16);
        // × の押せる範囲は44 (見た目の36より4ずつ外も × に当たる)
        const hit = await page.evaluate(([cx, cy]) => [[-21, 0], [21, 0], [0, -21], [0, 21]].map(([dx, dy]) => !!document.elementFromPoint(Math.min(innerWidth - 1, cx + dx), cy + dy)?.closest('#usage-alert-close')), [(x.left + x.right) / 2, (x.top + x.bottom) / 2]);
        expect.soft(hit, '× の押せる範囲').toEqual([true, true, true, true]);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横にはみ出さない').toBe(true);
    });

    test(`閉じた段階 ${width}: 読み直しても同じ段階では出ず、次の段階では出る。その段階も閉じれば出ない`, async ({ page }) => {
        const { hub } = await boot(page, 85);
        await closeBand(page).click();
        await expect(band(page)).toBeHidden();
        await reloadWith(page, hub, 88);
        await expect(band(page), '同じ段階').toBeHidden();
        await reloadWith(page, hub, 96);
        await expect(band(page), '次の段階').toBeVisible();
        await closeBand(page).click();
        await reloadWith(page, hub, 97);
        await expect(band(page)).toBeHidden();
        await reloadWith(page, hub, 85);
        await expect(band(page), '下の段階に戻っても出ない').toBeHidden();
        await reloadWith(page, hub, 150);
        await expect(band(page), '超過').toBeVisible();
    });
});

test.describe('幅320', () => {
    test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });
    test('超過の帯のボタン2つと × が、画面からはみ出さない', async ({ page }) => {
        await boot(page, 150);
        await expect(band(page)).toBeVisible();
        for (const id of ['#usage-alert-export', '#usage-alert-upgrade', '#usage-alert-close']) {
            const r = await rect(page.locator(id));
            expect.soft(r.left, id).toBeGreaterThanOrEqual(0);
            expect.soft(r.right, id).toBeLessThanOrEqual(320);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
});

test.describe('幅1280', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('80%を下回ったら忘れる: もう一度80%に達した時に出る', async ({ page }) => {
        const { hub } = await boot(page, 85);
        await closeBand(page).click();
        await reloadWith(page, hub, 85);
        await expect(band(page)).toBeHidden();
        await reloadWith(page, hub, 70);
        await expect(band(page)).toBeHidden();
        expect(await kept(page), '下回ったら控えを消す').toBeNull();
        await reloadWith(page, hub, 85);
        await expect(band(page)).toBeVisible();
    });

    test('使用量を読めない間は忘れない', async ({ page }) => {
        const { hub } = await boot(page, 85);
        await closeBand(page).click();
        await page.route(`${HUB_BASE}/usage`, (r) => r.fulfill({ status: 500, body: '' }));
        await reloadWith(page, hub, 85);
        await expect(band(page)).toBeHidden();
        await page.unroute(`${HUB_BASE}/usage`);
        await reloadWith(page, hub, 86);
        await expect(band(page)).toBeHidden();
    });

    test('ログアウトして同じ人が戻っても、同じ段階では出ない。ログアウトの間は帯が無い', async ({ page }) => {
        const { hub } = await boot(page, 85);
        await closeBand(page).click();
        await logout(page);
        await expect(band(page)).toBeHidden();
        await login(page);
        await settle(page);
        await expect(band(page)).toBeHidden();
        await reloadWith(page, hub, 96);
        await expect(band(page)).toBeVisible();
    });

    test('別のアカウントで入ると、同じ段階でも出る', async ({ page }) => {
        const { hub } = await boot(page, 85);
        await closeBand(page).click();
        await reloadWith(page, hub, 85);
        await expect(band(page), '閉じた人には出ない').toBeHidden();
        await logout(page);
        switchToB(hub, 'empty');
        await login(page);
        await settle(page);
        await expect(band(page), '別の人には出る').toBeVisible();
    });

    test('控えには利用者の名前もメールも入れず、アカウントを削除すると消える', async ({ page }) => {
        const { hub } = await boot(page, 85);
        await closeBand(page).click();
        const rec = await kept(page);
        expect(rec, '控えが在る').toBeTruthy();
        expect(rec).not.toContain(hub.email);
        expect(JSON.parse(rec)).toMatchObject({ rank: 1 });
        await openSettingsByClick(page, 'account-section');
        const loaded = page.waitForEvent('load');
        await page.locator('#account-delete-btn').click();
        await page.locator('.cfm-overlay .cfm-ok').click();
        await loaded;
        await settle(page);
        expect(await kept(page)).toBeNull();
    });

    test('同じ端末の別のタブでも、閉じた事が効く', async ({ page }) => {
        const w = await boot(page, 85);
        const tab = await openGatedTab(page, w);
        await expect(band(tab)).toBeVisible();
        await closeBand(page).click();
        await refresh(tab);
        await expect(band(tab)).toBeHidden();
    });

    test('端末に書けない時も、このページの間は閉じたまま', async ({ page }) => {
        await page.addInitScript((k) => {
            const put = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, v) { if (key === k) throw new DOMException('full', 'QuotaExceededError'); return put.call(this, key, v); };
        }, KEY);
        await boot(page, 85);
        await closeBand(page).click();
        await refresh(page);
        await expect(band(page)).toBeHidden();
    });

    test('［Plus プランを見る］で、設定の「アカウント」に着く', async ({ page }) => {
        await boot(page, 85);
        await page.getByRole('button', { name: 'Plus プランを見る' }).click();
        await expect(page.locator('#account-section')).toBeVisible();
    });
});
