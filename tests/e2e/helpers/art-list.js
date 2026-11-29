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
    await expect(item).toHaveAttribute('data-act', act === 'republish' || act === 'publish' ? act : /.*/);
    await item.click();
}

// 公開記事の一覧から「公開の設定」を開く。格子の時は見出しの ⋯ の中の「設定」、前の形では［公開の設定］
export async function openArtSettingsFromList(page) {
    const direct = page.locator('#art-settings-open');
    if (await direct.isVisible()) { await direct.click(); return; }
    await page.locator('#art-head-more').click();
    await expect(page.locator('#art-head-menu')).toBeVisible();
    await page.locator('#art-head-menu [data-head-act="settings"]').click();
}

// 行の公開ページの URL のリンク。格子のカードでは ⋯ を開いた中の「公開ページを開く」(出ていない時は 0 件)、前の形では行の URL の行
export async function artRowUrlLink(row) {
    const isCard = await row.evaluate(el => el.classList.contains('pp-card'));
    if (!isCard) return row.locator('.pp-row-url a');
    const page = row.page();
    const menu = page.locator('#art-row-menu');
    if (!(await menu.isVisible())) {
        await row.locator('.pp-row-more').click();
        await expect(menu).toBeVisible();
    }
    return menu.locator('a[data-row-act="open"]:not([hidden])');
}

// 行の ⋯ を閉じる (開いていなければ何もしない)
export async function closeArtRowMenu(page) {
    const menu = page.locator('#art-row-menu');
    if (await menu.isVisible()) { await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); }
}
