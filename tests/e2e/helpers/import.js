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
