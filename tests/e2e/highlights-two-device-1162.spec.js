// イシュー#1162: ハイライトの取り込みの確認を出した後に、別の端末が別の本のハイライトを取り込んでいても、
// 「取り込む」で取り込めて、相手の本も保存先に残る。前は「他の場所で更新されています」で止まり、何回押しても抜けられなかった。
// 保存先は模擬のハブ (If-Match を本物と同じく比べる)。相手の取り込みは、模擬の保存先の中身を直に書き換えて作る
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const PATH = 'private/highlights.json';
const [A1, B1] = ['B000000001', 'B000000002'];
const book = (...texts) => ({ title: '見本の本', author: '見本', items: texts.map((text) => ({ text })) });

test('取り込みの確認を出した後に別の端末が別の本を取り込んでも、「取り込む」で取り込めて、両方の本が残る (#1162)', async ({ page }) => {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const theyImport = (importedAt, books) => {
        hub.seq += 1;
        const items = Object.values(books).reduce((n, b) => n + b.items.length, 0);
        hub.files.set(PATH, { content: JSON.stringify({ version: 1, source: 'kindle-notebook', importedAt, stats: { books: Object.keys(books).length, items, limitedBooks: 0 }, books }, null, 2), etag: `"v${hub.seq}"` });
    };
    const saved = () => JSON.parse(hub.files.get(PATH).content).books;
    theyImport('2026-12-01T00:00:00.000Z', { [A1]: book('前からの文') });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);

    await page.evaluate(() => window.bookshelf.showImportModal());
    await page.locator('#import-method-data').evaluate((d) => { d.open = true; });
    await page.locator('#kindle-paste-input').fill(JSON.stringify({ type: 'kindleHighlightsExport', items: [{ asin: A1, ...book('前からの文', 'この端末が足した文') }] }));
    await page.locator('#import-from-paste').click();
    const confirm = page.locator('#hl-import-confirm');
    await expect(confirm).toContainText('1冊・2件のハイライトを取り込みます。');
    await expect(confirm).toContainText('の取り込みは置き換わります。'); // 前回の分を読み終えている

    theyImport('2026-12-02T00:00:00.000Z', { [A1]: book('前からの文'), [B1]: book('別の端末が足した文') });
    await page.locator('#hl-import-apply').click();
    await expect(page.locator('#hl-import-result')).toContainText('時点のハイライトを取り込みました（2冊・3件）。');
    await expect(page.locator('.toast-error')).toHaveCount(0);
    expect(saved()).toEqual({ [A1]: book('前からの文', 'この端末が足した文'), [B1]: book('別の端末が足した文') });
});
