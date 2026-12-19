// ピン留めメモ (widget-pack) の本文を画面の経路で書く (イシュー#990)。
// 0.7.0 以降は「編集」「メモを書く」で本体の Markdown の面 (#md-face) が開く。古い版・面を開けない本体はカードの中の欄。
// どちらが出たかを見てから書く (古い版の端末と並ぶ spec でも同じ手で書ける)。
import { expect } from '@playwright/test';

/** 書く入口を押して、面 ('face') かカードの中の欄 ('box') のどちらが開いたかを返す */
export async function openPinnedMemoEditor(page, card) {
    const box = card.locator('textarea.widget-pinned-memo');
    if (await box.isHidden()) {
        const write = card.locator('.wp-pm-write');
        if (await write.count() && await write.isVisible()) await write.click();
        else await card.locator('.wp-pm-toggle').click();
    }
    let kind = null;
    await expect.poll(async () => {
        if (await page.locator('#md-face.show').count()) kind = 'face';
        else if (await box.isVisible()) kind = 'box';
        return kind;
    }, { timeout: 10_000 }).not.toBeNull();
    return kind;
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
