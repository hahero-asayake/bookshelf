// 「本を手動で追加」で1冊足した後の確かめ (イシュー#1181)。足した後は小窓が開いたまま、知らせが出て欄が空になる。
import { expect } from './test-base.js';

/** 足した知らせが出るまで待つ。題まで見る＝前の1冊の知らせを拾わない。読み直しを知らせの直後に当てる試験はこちらだけを使う */
export async function expectManualAddToast(page, title, { shelf = '' } = {}) {
    const text = shelf ? `「${title}」を「${shelf}」に追加しました。` : `「${title}」を追加しました。`;
    await expect(page.locator('.toast-success').getByText(text, { exact: true })).toBeVisible();
}

/** 知らせと、端末に保存した蔵書の中身の両方で見る */
export async function expectManualAdded(page, asin, title) {
    await expectManualAddToast(page, title);
    await expect.poll(() => page.evaluate((a) => (JSON.parse(localStorage.getItem('virtualBookshelf_library') || '{}').books || [])
        .filter((b) => b.asin === a).map((b) => b.title), asin), { message: `端末の蔵書に ${asin} が1冊だけ入る` }).toEqual([title]);
}
