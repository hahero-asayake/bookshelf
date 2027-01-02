// イシュー#892: 面を閉じた時の go(-k) の着地 (popstate) が、すぐ後に開き直した面の push より遅れて届いても、
// 開き直した面を閉じない (js/nav-state.js の着地待ちの印 _goInFlight)。
// 遅れて届く形を毎回作る: history.go を一度だけ預かり、次の pushState の直後に本物の go(n-1) を出す
// (= 行き先は go を出した時点のエントリ・着地は push の後。WebKit・Chromium で実測した逆順と同じ履歴の形)。
// イシュー#1128: 閉じた時の go(-k) の着地の前に、もう1つ閉じる・起動が終わって URL を読む、の2つの順でも、閉じた設定を開き直さない。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, HUB_BASE } from './helpers/gate-hub.js';
import { devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

const { defaultBrowserType: _ignored, ...iphone13 } = devices['iPhone 13'];
test.use(iphone13);

async function boot(page) {
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        // 遅れて届く着地を作る仕掛け (armed の間の最初の go だけ預かる)
        const s = window.__late892 = { armed: false, held: null, fired: 0 };
        const H = window.history;
        const og = H.go.bind(H), ops = H.pushState.bind(H);
        H.go = (n) => { if (s.armed && s.held == null) { s.held = n; return; } og(n); };
        H.pushState = (st, t, url) => {
            ops(st, t, url);
            if (s.armed && s.held != null) { const n = s.held - 1; s.held = null; s.armed = false; s.fired++; og(n); }
        };
    }, [UD, LIB]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData && window.bookshelf.nav))).toBe(true);
    await page.evaluate(() => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([['private/publish/articles.json', { articles: [] }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
    });
}

const list = (page) => page.locator('#publish-pages-modal');
const staleCount = (page) => page.evaluate(() => window.bookshelf.nav.log.filter((x) => x.type === 'popstate' && x.op === 'stale-go').length);

async function openList(page) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(list(page)).toHaveClass(/show/);
    await page.waitForTimeout(300);
}

// 遅れた着地の後: 一覧は開いたまま・stale-go が1回・戻る1回で一覧が閉じてホーム・進むで開き直す (段が二重にならない)
async function expectKeptThenBackForward(page) {
    await expect.poll(() => page.evaluate(() => window.__late892.fired)).toBe(1);
    await page.waitForTimeout(400); // 遅れた着地が処理されるまで
    await expect(list(page)).toHaveClass(/show/);
    expect(await staleCount(page)).toBe(1);
    expect(await page.evaluate(() => location.hash)).toBe('#/publish');
    expect(await page.evaluate(() => window.bookshelf.nav.state.faces.map((f) => f.id))).toEqual(['publish-pages-modal']);

    await page.evaluate(() => history.back());
    await expect(list(page)).not.toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
    expect(await page.evaluate(() => window.bookshelf.nav.state.faces)).toEqual([]);
    expect(await page.evaluate(() => history.state)).toBeNull();

    await page.evaluate(() => history.forward());
    await expect(list(page)).toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/publish');
    // 進む先はもう無い (積み直した段の上に古い段が残っていない)
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(300);
    await expect(list(page)).toHaveClass(/show/);
    expect(await page.evaluate(() => location.hash)).toBe('#/publish');
}

test.describe('イシュー#892 遅れて届く閉じた時の戻るで、開き直した公開の一覧を閉じない', () => {
    test('① 一覧を閉じてすぐ開き直す (closePublishPagesModal → openPublishPagesModal)', async ({ page }) => {
        await boot(page);
        await openList(page);
        await page.evaluate(async () => {
            window.__late892.armed = true;
            window.bookshelf.closePublishPagesModal();
            await window.bookshelf.openPublishPagesModal();
        });
        await expectKeptThenBackForward(page);
    });
});

// 設定の面が閉じた後に、もう一度開いた回数を数える (chromium は途中で開き直しても最後は閉じるので、終わりの形だけでは分からない)
const watchReopen = (page) => page.evaluate(() => {
    const el = document.querySelector('#settings-modal');
    const w = window.__settings1128 = { closed: 0, reopened: 0 };
    let shown = el.classList.contains('show');
    new MutationObserver(() => {
        const s = el.classList.contains('show');
        if (s !== shown) { shown = s; if (s) w.reopened++; else w.closed++; }
    }).observe(el, { attributes: true, attributeFilter: ['class'] });
});
async function expectSettingsStayedClosed(page) {
    // 戻るが全部着地した形 = 起動の時のエントリ (ホーム・段なし)
    await expect.poll(() => page.evaluate(() => [location.hash, history.state])).toEqual(['', null]);
    await expect(page.locator('#settings-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__settings1128)).toEqual({ closed: 1, reopened: 0 });
    expect(await page.evaluate(() => window.bookshelf.nav.state.faces)).toEqual([]);
}

test.describe('イシュー#1128 閉じた時の戻るが着地する前に次の事が起きても、閉じた設定を開き直さない', () => {
    test('① 「本を手動で追加」を×で閉じ、着地の前に Esc で設定を閉じる', async ({ page }) => {
        await boot(page);
        await openSettingsByClick(page, 'library-section');
        await page.locator('#add-book-manually').click();
        await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
        await watchReopen(page);
        await page.evaluate(async () => {
            document.querySelector('#add-book-modal-close').click();
            await Promise.resolve(); await Promise.resolve(); // 1つ目の go は microtask で出る。着地 (popstate) はまだ来ない
            // 1回目で節から一覧へ、2回目で設定を閉じる (イシュー#1147)
            for (let i = 0; i < 2; i++) (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        await expectSettingsStayedClosed(page);
    });

    test('② 端末にデータの無い起動で、設定を閉じた戻るの着地の前に起動が終わる', async ({ page }) => {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        // 起動の終わりの直前 (プラグインの一覧の応答) で止める。蔵書はもう読めていて、画面は押せる
        let release, reached;
        const held = new Promise((r) => { release = r; });
        const atPlugins = new Promise((r) => { reached = r; });
        await page.route((url) => url.origin === HUB_BASE && url.pathname === '/data/plugins', async (route) => {
            if (route.request().method() === 'GET') { reached(); await held; }
            return route.fallback();
        });
        // 閉じた時の go を預かり、後で出す (着地が起動の終わりより遅い形を毎回作る)
        await page.addInitScript(() => {
            const s = window.__go1128 = { hold: false, held: [] };
            const og = window.history.go.bind(window.history);
            window.history.go = (n) => { if (s.hold) s.held.push(n); else og(n); };
            s.release = () => { s.hold = false; s.held.splice(0).forEach((n) => og(n)); };
        });
        await page.goto('index.html');
        await atPlugins;
        await openSettingsByClick(page, 'library-section');
        await watchReopen(page);
        await expect(page.locator('#loading')).toBeVisible(); // まだ起動の途中
        await page.evaluate(() => { window.__go1128.hold = true; });
        await page.keyboard.press('Escape'); // 節 → 一覧 (イシュー#1147)
        await page.keyboard.press('Escape'); // 一覧 → 閉じる
        await expect(page.locator('#settings-modal')).toBeHidden();
        expect(await page.evaluate(() => [window.__go1128.held.length, location.hash])).toEqual([1, '#/settings']);
        release();
        await expect(page.locator('#loading')).toBeHidden(); // 起動の終わり = URL を読んだ後
        await page.evaluate(() => window.__go1128.release());
        await expectSettingsStayedClosed(page);
    });
});
