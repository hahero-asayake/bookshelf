// 前の版で使っていた端末を、この版で初めて開いた時 (イシュー#1166): 閉じている間に別の端末で変えた並び順・設定・本が、聞かれずにそのまま入る。
// 前の版の端末にも「最後に合わせた保存先」の印 (virtualBookshelf_syncBase) は在るが、この版で足した鍵は無い。
// 前の版そのもので端末を作る時は、環境変数 OLD_APP_URL に前の版の配信先を渡す。無い時は、この版で作ってから足した鍵を消す。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { createHubStateForTest, seedHubLoginForTest, mockHubForTest, mockHubSessionForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { fillAccount, filesOf, asinOf, addBook, settle, star, ADDED } from './helpers/login-destination.js';

test.setTimeout(120_000);
const WAIT = { timeout: 30_000 };
const ALL = [1, 2, 3, 4, 5].map((i) => asinOf('A', i));
const MOVED = [ALL[3], ALL[0], ALL[1], ALL[2], ALL[4]]; // 4番目を先頭へ
const NEW_KEYS = ['bookshelf_keysOwner_v1', 'bookshelf_pluginIds_v1'];
const IMAGE_NAME = '別の端末で付けた名前';

/** 保存先ごとの作り方。どちらも中身は同じ (本5冊・自分で作った本棚・ひとこと・読書ノート) */
const KINDS = {
    hub: () => {
        const hub = createHubStateForTest({ uid: 'uid-a', siteId: 's-a', key: 'hk_a', email: 'a@example.com' });
        fillAccount(hub, 'A', 5);
        return {
            connect: async (page) => { await seedHubLoginForTest(page, hub, { method: 'hub', library: false }); await mockHubForTest(page, hub); await mockHubSessionForTest(page, hub); },
            read: (path) => (hub.files.get(path) || {}).content || null
        };
    },
    github: () => {
        const src = createHubStateForTest();
        fillAccount(src, 'A', 5);
        const gh = createMockGitHubForTest();
        putGitHubFilesForTest(gh, Object.fromEntries(filesOf(src)));
        return {
            connect: async (page) => { await seedGitHubLoginForTest(page, gh); await mockGitHubForTest(page, gh); },
            read: (path) => readGitHubFileForTest(gh, path)
        };
    }
};

const openAll = async (page) => {
    await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible(WAIT);
};
// 並び方 (端末ごとの好み) を「自分で決めた順」にする。選ぶ欄は絞り込みの面の中で畳まれているので、選んだ知らせを直に送る
const customOrder = (page) => page.evaluate(() => { const s = document.getElementById('sort-order'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); });
const shown = (page) => page.locator('#bookshelf > .book-item').evaluateAll((els) => els.map((e) => e.dataset.asin));

for (const vp of [{ name: 'スマホ 390', viewport: { width: 390, height: 844 }, hasTouch: true }, { name: 'パソコン 1280', viewport: { width: 1280, height: 800 }, hasTouch: false }]) {
    test.describe(vp.name, () => {
        test.describe.configure({ mode: 'parallel' });
        test.use({ viewport: vp.viewport, hasTouch: vp.hasTouch });

        for (const [kind, label] of [['hub', 'Asayake アカウント'], ['github', 'GitHub']]) {
            test(`${label}: 前の版で使っていた端末を開くと、別の端末で変えた並び順・設定・本が聞かれずに入る`, async ({ page, browser, baseURL }) => {
                const dest = KINDS[kind]();
                const rating = () => (JSON.parse(dest.read('private/notes.json')).notes[ALL[1]] || {}).rating;
                const old = process.env.OLD_APP_URL;
                // 1. 前の版で使う: 保存先を読み、星を付けて保存する
                const appFiles = `${new URL(baseURL).origin}/**`;
                if (old) await page.route(appFiles, async (route) => { const u = new URL(route.request().url()); await route.fulfill({ response: await route.fetch({ url: old + u.pathname + u.search }) }); });
                await dest.connect(page);
                await bootAppForTest(page);
                await settle(page);
                if (old) expect(await page.evaluate(() => typeof window.DeviceKeys), '前の版で開いている').toBe('undefined');
                await star(page, ALL[1]);
                await expect.poll(rating, WAIT).toBe(4);
                expect(await shown(page)).toHaveLength(5);
                const mark = await page.evaluate(() => localStorage.getItem('virtualBookshelf_syncBase'));
                expect(JSON.parse(mark).exportDate, '前の版が書く印').toBeTruthy();
                await page.goto('about:blank');
                if (old) await page.unroute(appFiles);

                // 2. 別の端末で、本を並べ替え・設定を変え・本を足す
                const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
                await blockExternalForTest(context);
                const other = await context.newPage();
                await dest.connect(other);
                await bootAppForTest(other);
                await settle(other);
                await openAll(other);
                await customOrder(other);
                await expect.poll(() => shown(other), WAIT).toEqual(ALL);
                const from = other.locator(`#bookshelf > .book-item[data-asin="${ALL[3]}"]`);
                await from.hover();
                await from.locator('.drag-handle').dragTo(other.locator(`#bookshelf > .book-item[data-asin="${ALL[0]}"]`), { targetPosition: { x: 8, y: 40 } });
                await expect.poll(() => shown(other), WAIT).toEqual(MOVED);
                await other.locator('#setting-ogp-site-name').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, IMAGE_NAME);
                await addBook(other);
                await expect.poll(() => dest.read('private/library.json'), WAIT).toContain(ADDED);
                await expect.poll(() => dest.read('private/settings.json'), WAIT).toContain(IMAGE_NAME);
                const order = JSON.parse(dest.read('private/bookshelves/all.json')).books;
                expect(order.filter((a) => a !== ADDED)).toEqual(MOVED);
                await context.close();

                // 3. この版で開き直す
                await page.addInitScript((keys) => {
                    if (sessionStorage.getItem('upgraded1166')) return;
                    sessionStorage.setItem('upgraded1166', '1');
                    keys.forEach((k) => localStorage.removeItem(k));
                }, NEW_KEYS);
                await bootAppForTest(page);
                await settle(page);
                expect(await page.evaluate(() => typeof window.DeviceKeys), 'この版で開いている').not.toBe('undefined');
                await expect(page.locator('.load-conflict-dialog, #load-conflict-dialog, .cfm-overlay')).toHaveCount(0);
                await openAll(page);
                await customOrder(page);
                await expect.poll(() => shown(page), WAIT).toEqual(order);
                expect(await page.evaluate(() => window.bookshelf.userData.settings.ogpSiteName)).toBe(IMAGE_NAME);
                // 開いただけで、保存先を古い手元に戻していない
                expect(JSON.parse(dest.read('private/bookshelves/all.json')).books).toEqual(order);
                expect(dest.read('private/settings.json')).toContain(IMAGE_NAME);
                expect(rating()).toBe(4);
            });
        }
    });
}
