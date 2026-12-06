// イシュー#892: 面を閉じた時の go(-k) の着地 (popstate) が、すぐ後に開き直した面の push より遅れて届いても、
// 開き直した面を閉じない (js/nav-state.js の着地待ちの印 _goInFlight)。
// 遅れて届く形を毎回作る: history.go を一度だけ預かり、次の pushState の直後に本物の go(n-1) を出す
// (= 行き先は go を出した時点のエントリ・着地は push の後。WebKit・Chromium で実測した逆順と同じ履歴の形)。
import { test, expect } from './helpers/test-base.js';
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

    test('② 公開の設定を開いた状態で左ナビ「公開」(#sidebar-publish の click の手続き)', async ({ page }) => {
        await boot(page);
        await openList(page);
        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
        await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
        await page.waitForTimeout(300);
        // iPhone 幅では左ナビは引き出しの中 = 押す手続き (bookshelf.js の click の聞き手) をそのまま呼ぶ
        await page.evaluate(() => { window.__late892.armed = true; document.getElementById('sidebar-publish').click(); });
        await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/show/);
        await expectKeptThenBackForward(page);
    });
});
