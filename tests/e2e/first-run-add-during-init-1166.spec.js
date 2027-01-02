// 初めての人が、空の保存先で始めてすぐ (最初の読込が終わる前に) 本を足した時 (イシュー#1166):
// 自分で足したばかりの本を「保存しますか？」と聞かれて起動が止まらず、開き直さずに本が出て、保存先にも1冊だけ残る。
// 「すべての本」の id は3つのファイルで揃う (初期化が2回走ると食い違う・イシュー#643)。
import { test, expect } from './helpers/test-base.js';
import { HUB_BASE } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { recordNotices } from './helpers/relogin.js';
import { prepare, login, box, boxesOf, addBook, shownBooks, settle, filesOf, KEPT_FILE, ADDED } from './helpers/login-destination.js';

test.setTimeout(120_000);
const WAIT = { timeout: 30_000 };

/** 保存先への通信のうち match に当たる物を、放すまで止める。止めた数は held */
async function hold(page, url, match) {
    const gate = { held: 0 };
    const opened = new Promise((resolve) => { gate.release = resolve; });
    await page.route(url, async (route) => {
        if (match(route.request())) { gate.held += 1; await opened; }
        return route.fallback();
    });
    return gate;
}
const json = (text) => JSON.parse(text || 'null') || {};

/** 本が、開き直さずに画面に出て、保存先に1冊だけ残り、開き直しても同じ */
async function expectKeptOnce(page, read) {
    await settle(page);
    await expect(box(page)).toHaveCount(0);
    expect(await shownBooks(page), '開き直す前の画面').toEqual([ADDED]);
    const once = async () => {
        await expect.poll(() => (json(read('private/library.json')).books || []).map((b) => b.asin), WAIT).toEqual([ADDED]);
        await expect.poll(() => json(read('private/bookshelves/all.json')).books, WAIT).toEqual([ADDED]);
        const all = json(read('private/bookshelves/all.json')).internalId;
        expect(all).toBeTruthy();
        expect(json(read('private/bookshelves.json')).bookshelves.map((b) => b.internalId), '「すべての本」の id').toEqual([all]);
        expect(json(read('private/main.json')).bookshelves, '「すべての本」の id (main.json)').toEqual([all]);
    };
    await once();
    await page.reload();
    await settle(page);
    await expect(page.locator('.cfm-overlay')).toHaveCount(0);
    expect(await shownBooks(page), '開き直した後の画面').toEqual([ADDED]);
    await once();
}

for (const vp of [{ name: 'スマホ 390', viewport: { width: 390, height: 844 }, hasTouch: true }, { name: 'パソコン 1280', viewport: { width: 1280, height: 800 }, hasTouch: false }]) {
    test.describe(vp.name, () => {
        test.describe.configure({ mode: 'parallel' });
        test.use({ viewport: vp.viewport, hasTouch: vp.hasTouch });

        for (const [what, row] of [
            ['空のアカウント', { mark: 'none', account: 'empty' }],
            ['中身の無いアカウント', { mark: 'none', account: 'blank' }],
            ['空のアカウント・前に別の人が使った端末 (本は無い)', { mark: 'other', ownBooks: 0, account: 'empty' }]
        ]) {
            test(`Asayake アカウント (${what}): 最初の読込の間に足した本は、聞かれずに残る`, async ({ page }) => {
                const { hub } = await prepare(page, row);
                const before = (await boxesOf(page)).length; // 前の人がログアウトした時の確認
                // 空なら初期化の書き込みを、中身の無いデータが在るなら読込の終わりの1件を止める
                const gate = await hold(page, `${HUB_BASE}/data/**`, (r) => (row.account === 'empty' ? r.method() === 'PUT' : r.method() === 'GET' && r.url().includes('sync-stamp')));
                await login(page);
                await expect.poll(() => gate.held, WAIT).toBeGreaterThan(0);
                await addBook(page);
                gate.release();
                await expectKeptOnce(page, (path) => (hub.files.get(path) || {}).content);
                expect((await boxesOf(page)).slice(before), 'ログインの後に出た箱').toEqual([]);
                if (row.account === 'blank') expect(filesOf(hub).map(([p]) => p), 'アカウントに在ったファイル').toContain(KEPT_FILE);
            });
        }

        test('GitHub (空のリポジトリ): 最初の書き込みの間に足した本は、聞かれずに残る', async ({ page }) => {
            await recordNotices(page);
            const gh = createMockGitHubForTest();
            await seedGitHubLoginForTest(page, gh);
            await mockGitHubForTest(page, gh);
            const gate = await hold(page, 'https://api.github.com/**', (r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method()));
            await bootAppForTest(page);
            await expect.poll(() => gate.held, WAIT).toBeGreaterThan(0);
            await addBook(page);
            gate.release();
            await expectKeptOnce(page, (path) => readGitHubFileForTest(gh, path));
            expect(await boxesOf(page), '起動の後に出た箱').toEqual([]);
        });
    });
}
