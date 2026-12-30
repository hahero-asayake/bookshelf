// 左の列の「＋」→「本棚を追加」で、本棚を足す小窓を開く (イシュー#1111 で「＋」は3つから選ぶメニューになった)
export async function pressAddShelf(page) {
    await page.locator('#sidebar-add-bookshelf').click();
    await page.locator('#sidebar-add-menu [data-act="shelf"]').click();
}
