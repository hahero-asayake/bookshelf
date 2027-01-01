// 公開記事の一覧の行の操作を押す共通ヘルパー (イシュー#785)
// 格子のカード (切り替え artListTools が on) では、公開｜再公開 (data-act=publish/republish) は ⋯ の中、
// edit は絵のボタン (.pp-card-art・data-act=edit)。前の形の行 (切り替え 0) では行のボタンをそのまま押す。
// 見ている事 (押した結果) は呼ぶ側のまま変えない。
import { expect } from '@playwright/test';

export async function clickArtRowAct(row, act) {
    const isCard = await row.evaluate(el => el.classList.contains('pp-card'));
    if (!isCard || act === 'edit') {
        await row.locator(`[data-act="${act}"]`).first().click();
        return;
    }
    const page = row.page();
    const menu = page.locator('#art-row-menu');
    await row.locator('.pp-row-more').click();
    await expect(menu).toBeVisible();
    const item = act === 'publish' || act === 'republish'
        ? menu.locator('[data-row-act="publish"]')
        : menu.locator(`[data-row-act="${act}"]`);
    if (act === 'publish' || act === 'republish') await expect(item).toHaveAttribute('data-act', act);
    await item.click();
}

// 行の ⋯ を開く (開いていれば何もしない)
export async function openArtRowMenu(row) {
    const menu = row.page().locator('#art-row-menu');
    if (await menu.isVisible()) return;
    await row.locator('.pp-row-more').click();
    await expect(menu).toBeVisible();
}

// 行の ⋯ を閉じる (開いていなければ何もしない)
export async function closeArtRowMenu(page) {
    const menu = page.locator('#art-row-menu');
    if (await menu.isVisible()) { await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); }
}

// イシュー#785 step5: 並び順・絞り込みは下から出る画面 #art-list-sheet で選ぶ (選ぶとすぐ効く・右上の × で閉じる)
export async function pickArtListOption(page, kind, value) {
    const sheet = page.locator('#art-list-sheet');
    if (!(await sheet.isVisible())) {
        // #1065: 新しい形のボタンは［並び順］の1つ (並び・絞り込み・まとめ方が同じ1枚)。前の形は［絞り込み］が別に在る
        const filterBtn = page.locator('#art-list-filter-btn');
        await (kind !== 'sort' && await filterBtn.isVisible() ? filterBtn : page.locator('#art-list-sort-btn')).click();
        await expect(sheet).toBeVisible();
    }
    await sheet.locator(`.art-ls-item[data-${kind}="${value}"]`).click();
    await expect(sheet.locator(`.art-ls-item[data-${kind}="${value}"]`)).toHaveAttribute('aria-checked', 'true');
    await sheet.locator('#art-list-sheet-close').click();
    await expect(sheet).toBeHidden();
}

// 今選ばれている並び順・絞り込みの値 (画面の印から読む＝閉じていても DOM にある)
export async function artListOptionValue(page, kind) {
    return page.locator(`#art-list-sheet .art-ls-item[data-${kind}][aria-checked="true"]`).getAttribute(`data-${kind}`);
}

// 絞り込みの各行の「名前（件数）」(③ の件数を見る)
export async function artListFilterTexts(page) {
    return page.locator('#art-list-sheet .art-ls-item[data-filter]').evaluateAll(els =>
        els.map(el => `${el.querySelector('.art-ls-name').textContent}（${el.querySelector('.art-ls-n').textContent}）`));
}

// #1065: 「タグごとに分ける」は［並び順］の1枚の中の行 (前の形は一覧の上の［タグ］のボタン)
const byTagItem = (page) => page.locator('#art-list-sheet .art-ls-item[data-group="tag"]');
export async function toggleArtListByTag(page) {
    const before = await byTagItem(page).getAttribute('aria-checked');
    await page.locator('#art-list-sort-btn').click();
    await byTagItem(page).click();
    await expect(byTagItem(page)).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
    await page.locator('#art-list-sheet-close').click();
    await expect(page.locator('#art-list-sheet')).toBeHidden();
}
export const expectArtListByTag = (page, on) => expect(byTagItem(page)).toHaveAttribute('aria-checked', on ? 'true' : 'false');
