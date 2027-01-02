// 本を取り込むページ (#/import・イシュー#1180) を開く手と、畳んだ行を開く手。行は押して開く (details.open を書き換えない)
import { expect } from '@playwright/test';

/** 取り込みのページを開く (どの入口から開くかを見る試験では使わない。入口の試験は import-page-1180.spec.js) */
export async function openImportPage(page) {
    await page.evaluate(() => window.bookshelf.showImportModal());
    await expect(page.locator('#import-modal')).toHaveClass(/show/);
}

async function openRow(page, id) {
    const row = page.locator(id);
    await expect(row).toBeVisible();
    if (!(await row.evaluate((d) => d.open))) await row.locator(':scope > summary').click();
    await expect(row).toHaveJSProperty('open', true);
}

/** 「取り込みデータを渡す」の行を開く (スマホは初めから開いている) */
export const openImportData = (page) => openRow(page, '#import-method-data');

/** 「Kindle のハイライトを取り込む」の行を開く (パソコンだけに在る) */
export const openImportHighlights = (page) => openRow(page, '#import-hl-lane');

/** 届いた時に、新しい本 (選べる行) の全部に印が付いている事を見る (イシュー#1211。［すべて選択］は押さない＝押すと全部外れる) */
export async function expectAllPicked(page) {
    await expect(page.locator('#book-selection')).toBeVisible();
    await expect(page.locator('#book-list input[type="checkbox"]:not(:disabled):not(:checked)')).toHaveCount(0);
    await expect(page.locator('#selected-count')).toHaveText(String(await page.locator('#book-list input[type="checkbox"]:checked').count()));
}
