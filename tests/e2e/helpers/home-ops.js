// ホームのウィジェットを、画面の道だけで足す・動かす・大きさを変える操作 (イシュー#1205)。保存先と起動は home-stores.js。
import { expect } from './test-base.js';

export const cardOf = (page, id) => page.locator(`#dashboard-grid .dashboard-widget[data-widget-id^="${id}#"]`).first();
export const labelOf = (page, id) => cardOf(page, id).locator('.widget-title').first().textContent();
/** ［元に戻す］の付いた知らせ (消えていく途中の物は数えない) */
export const undoToasts = (page) => page.locator('.toast:not(.toast-out)', { has: page.locator('.toast-action', { hasText: '元に戻す' }) });
export const toastText = (page) => undoToasts(page).last().locator('.toast-message');
/** 足す窓の中の1つ */
export const slotOf = (page, id) => page.locator(`#widget-picker-overlay .widget-picker-item[data-wid="${id}"]`);

async function centerOf(loc) {
    const b = await loc.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
/** 見出し横の「…」→ウィジェットを追加 */
export async function addByWindow(page, id) {
    await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-add').click();
    await slotOf(page, id).click();
}
/** ウィジェットの「…」→後ろに追加 */
export async function addAfter(page, at, id) {
    await cardOf(page, at).locator('.widget-menu-btn').click();
    await page.locator('#widget-op-menu .widget-insert-btn').click();
    await slotOf(page, id).click();
}
/** 前の編集モード (bookshelf.flag.homeLayoutOps='0') に入る */
export async function enterEditMode(page) {
    await page.locator('#dashboard-edit-toggle').click();
    await expect(page.locator('#dashboard-grid')).toHaveClass(/is-edit-mode/);
}
export async function addInHole(page, id) {
    await page.locator('.widget-hole').first().click();
    await slotOf(page, id).click();
}
export async function pick(page, id) {
    await cardOf(page, id).locator('.widget-grip').click();
    await expect(page.locator('#dashboard-grid')).toHaveClass(/is-picking/);
}
/** つまみを押して選び、target の前に置く */
export async function pickAndPlace(page, id, target) {
    await pick(page, id);
    await cardOf(page, target).click({ position: { x: 20, y: 60 } });
    await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-picking/);
}
export async function pickToHole(page, id) {
    await pick(page, id);
    await page.locator('.widget-hole').first().click();
    await expect(page.locator('#dashboard-grid')).not.toHaveClass(/is-picking/);
}
/** つまみを引いて target の上で離す (マウス) */
export async function dragTo(page, id, target) {
    const from = await centerOf(cardOf(page, id).locator('.widget-grip'));
    const to = await centerOf(cardOf(page, target));
    await grab(page, from);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.waitForTimeout(100);
    await page.mouse.move(to.x, to.y);
    await page.waitForTimeout(80);
    await page.mouse.up();
}
/** つまみを押したまま少し引いて、並べ替えを始める */
export async function grab(page, from) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 8, { steps: 3 });
}
export async function moveByKey(page, id, key) {
    await cardOf(page, id).locator('.widget-grip').focus();
    await page.keyboard.press(key);
}
/** 右下の角を左へ引いて、1段より大きく縮める */
export async function resizeByCorner(page, id) {
    const card = cardOf(page, id);
    await card.locator('.widget-resize').scrollIntoViewIfNeeded();
    const from = await centerOf(card.locator('.widget-resize'));
    const b = await card.boundingBox();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.45, from.y, { steps: 8 });
    await page.mouse.up();
}
export async function resizeBySelect(page, id, value) {
    await cardOf(page, id).locator('.widget-size-select').selectOption(value);
}
