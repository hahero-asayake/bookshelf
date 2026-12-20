// ピン留めメモ (widget-pack) の本文を画面の経路で書く (イシュー#990・#1000)。
// 0.7.0 以降は「編集」「メモを書く」で本体の Markdown の面 (#md-face) が開く。古い版・面を開けない本体はカードの中の欄。
// 0.8.0 は読む表示の「編集」をカードの「…」のメニューへ移した (「…」が出ない形・口の無い本体はカードの中の「編集」のまま)。
// 押せる入口 (メモを書く → カードの中の「編集」→「…」の「編集」) とどちらが出たかを見てから書く (古い版の端末と並ぶ spec でも同じ手)。
import { expect } from '@playwright/test';

/** 書く入口を押して、面 ('face') かカードの中の欄 ('box') のどちらが開いたかを返す */
export async function openPinnedMemoEditor(page, card) {
    const box = card.locator('textarea.widget-pinned-memo');
    if (await box.isHidden()) {
        const write = card.locator('.wp-pm-write');
        const toggle = card.locator('.wp-pm-toggle');
        if (await write.count() && await write.isVisible()) await write.click();
        else if (await toggle.count() && await toggle.isVisible()) await toggle.click();
        else await openPinnedMemoMenuEdit(page, card);
    }
    let kind = null;
    await expect.poll(async () => {
        if (await page.locator('#md-face.show').count()) kind = 'face';
        else if (await box.isVisible()) kind = 'box';
        return kind;
    }, { timeout: 10_000 }).not.toBeNull();
    return kind;
}

/** カードの「…」→「編集」を押す (0.8.0・イシュー#1000) */
export async function openPinnedMemoMenuEdit(page, card) {
    await card.locator('.widget-menu-btn').click();
    const item = page.locator('#widget-op-menu [data-item-id="edit"]');
    await expect(item).toBeVisible();
    await item.click();
}

/** 本文を text に置き換える。done=true なら面は「完了」で閉じる (欄はそのまま＝前と同じ) */
export async function writePinnedMemo(page, card, text, { done = true } = {}) {
    const kind = await openPinnedMemoEditor(page, card);
    if (kind === 'face') {
        await page.evaluate((t) => { const cm = document.querySelector('#md-face .CodeMirror').CodeMirror; cm.setValue(t); cm.focus(); }, text);
        if (done) {
            await page.locator('#md-face-fs-done').click();
            await expect(page.locator('#md-face')).not.toHaveClass(/show/);
        }
    } else {
        await card.locator('textarea.widget-pinned-memo').fill(text);
    }
    return kind;
}

/** カードの今の本文 (欄は隠れていても値を持つ) */
export const pinnedMemoText = (card) => card.locator('textarea.widget-pinned-memo').inputValue();
