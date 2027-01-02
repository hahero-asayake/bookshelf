// 本の詳細の編集の［本棚に追加］から小窓を開き、本棚を1つ押す (イシュー#1215)
import { expect } from '@playwright/test';

export const detailAdd = (page) => page.locator('#book-detail-pane .bd-shelf-add');
export const shelfPicker = (page) => page.locator('#bulk-shelf-popover');

/** shelf = 本棚の slug か名前 */
export async function addByDetailPicker(page, shelf) {
    const key = await page.evaluate((s) => window.bookshelf.userData.bookshelves.find((b) => b.id === s || b.name === s)?.internalId, shelf);
    await detailAdd(page).click();
    await expect(shelfPicker(page)).toBeVisible();
    await shelfPicker(page).locator(`[data-bs-internal="${key}"]`).click();
    await expect(shelfPicker(page)).toBeHidden();
}

/** 本の詳細の［本棚に追加］の小窓に出ている本棚の字。読んだら Esc で閉じる */
export async function detailPickerNames(page) {
    await detailAdd(page).click();
    await expect(shelfPicker(page)).toBeVisible();
    const names = await shelfPicker(page).locator('#bulk-shelf-list .bs-popover-name').evaluateAll((els) => els.map((e) => e.querySelector('.shelf-path')?.getAttribute('title') || e.textContent.trim()));
    await page.keyboard.press('Escape');
    await expect(shelfPicker(page)).toBeHidden();
    return names;
}
