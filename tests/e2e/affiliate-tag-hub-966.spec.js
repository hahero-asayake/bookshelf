// アソシエイトのタグを公開パネルの広告の節で保存すると、ハブへ POST /publish/settings で届く (イシュー#966・07「タグがハブへ届かない」)。
// 公開 (POST /publish) は空のタグを送らないので、空にした時もこの口で届くことを確かめる。保存先はハブ・Plus (欄が出る条件)。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, resetHubStateForTest, plusStateForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, HUB_BASE } from './helpers/gate-hub.js';
import { openPublishPanelOfNewArticle, openPublishTargetEdit } from './helpers/art-editor.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf-8');

// ハブの中の蔵書 (空のハブの確認を出さずに起動させる)。形は billing-portal-return.spec.js と同じ
function hubFilesForTest() {
    const library = JSON.parse(fixture('fixture-library.json'));
    const userData = JSON.parse(fixture('fixture-userdata.json'));
    return [
        ['private/library.json', JSON.stringify(library)],
        ['private/bookshelves.json', JSON.stringify({ bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] })],
        ['private/bookshelves/all.json', JSON.stringify({ books: library.books.map((b) => b.asin) })],
        ['private/notes.json', JSON.stringify({ notes: userData.notes || {} })]
    ];
}

test('ハブ: タグを入れて保存すると届き、空にして保存すると空が届く', async ({ page }) => {
    const hub = createHubStateForTest();
    resetHubStateForTest(hub, { ...plusStateForTest('monthly'), files: hubFilesForTest() });
    await seedHubLoginForTest(page, hub, { method: 'hub' });
    await mockHubForTest(page, hub);
    // 本物 (handlePublishSettings) と同じく、受けたタグを返す
    const sent = [];
    await page.route(`${HUB_BASE}/publish/settings`, async (route) => {
        const body = JSON.parse(route.request().postData() || '{}');
        sent.push({ auth: route.request().headers().authorization || '', body });
        return route.fulfill({ json: { ok: true, affiliateTag: body.affiliateTag } });
    });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);

    await openPublishPanelOfNewArticle(page);
    await openPublishTargetEdit(page); // #1065: 自分の ID の欄は「送り先の設定」の中
    const input = page.locator('#setting-affiliate-id');
    await expect(input).toBeVisible();

    await input.fill('mytag-22');
    await input.blur();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].body).toEqual({ affiliateTag: 'mytag-22' });
    expect(sent[0].auth).toMatch(/^Bearer /);

    await input.fill('');
    await input.blur();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].body).toEqual({ affiliateTag: '' });
    await expect.poll(() => page.evaluate(() => (window.bookshelf.userData.settings || {}).affiliateId)).toBe('');
});

test('ハブ: 送れなかった時は知らせを出し、アプリの設定は保存される', async ({ page }) => {
    const hub = createHubStateForTest();
    resetHubStateForTest(hub, { ...plusStateForTest('monthly'), files: hubFilesForTest() });
    await seedHubLoginForTest(page, hub, { method: 'hub' });
    await mockHubForTest(page, hub);
    let n = 0;
    await page.route(`${HUB_BASE}/publish/settings`, async (route) => { n += 1; return route.fulfill({ status: 500, json: { error: 'down' } }); });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);

    await openPublishPanelOfNewArticle(page);
    await openPublishTargetEdit(page); // #1065: 自分の ID の欄は「送り先の設定」の中
    const input = page.locator('#setting-affiliate-id');
    await input.fill('mytag-22');
    await input.blur();
    await expect.poll(() => n).toBe(1);
    await expect(page.getByText('タグを Asayake アカウントに保存できませんでした。').first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window.bookshelf.userData.settings || {}).affiliateId)).toBe('mytag-22');
});
