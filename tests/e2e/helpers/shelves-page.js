// 本棚管理のページ (#/shelves・イシュー#1114) を画面の操作で使うための口。
// 編集の欄 (.shelf-editor) は一覧の中に1つだけ開き、保存ボタンは無い (打つのが止まった時・欄やページを閉じる時に保存される)。
import { expect } from './test-base.js';

export const shelvesPage = (page) => page.locator('#shelves-page');
export const shelfEditor = (page) => page.locator('#shelves-page .shelf-editor');
export const shelfRow = (page, key) => page.locator(`#shelves-page .shelf-row[data-internal-id="${key}"]`);

// 編集の欄を閉じ (打った字はここで保存される)、本棚管理も閉じて、開く前の画面へ戻る
export async function leaveShelves(page) {
    await expect(shelvesPage(page)).toBeVisible();
    for (let i = 0; i < 2 && await shelvesPage(page).isVisible(); i++) {   // Esc は、欄が開いていれば欄だけ・次でページを閉じる
        await page.keyboard.press('Escape');
        await expect(shelfEditor(page)).toHaveCount(0);
    }
    await expect(shelvesPage(page)).toBeHidden();
}
