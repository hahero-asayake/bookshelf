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
