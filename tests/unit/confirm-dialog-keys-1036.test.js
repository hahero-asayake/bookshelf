// 確認の箱 (window.confirmDialog・js/ui-feedback.js) のキーの受け方 (イシュー#1036)。
// Enter の返事はフォーカスの在る所で決まり、[キャンセル] の上では「いいえ」になる。変換を確定する Enter と
// 押しっぱなしの続きは返事にしない。本物のキー入力での確かめは tests/e2e/confirm-enter-1036.spec.js
// (ここのイベントは合成なので、ブラウザがボタンを押す元の動きは起きない = 止めたかは defaultPrevented で見る)。
import { describe, it, expect, afterEach } from 'vitest';

await import('../../js/ui/surface.js');
await import('../../js/ui-feedback.js');

const box = () => document.querySelector('.cfm-overlay');
const cancelBtn = () => document.querySelector('.cfm-cancel');
const okBtn = () => document.querySelector('.cfm-ok');

// 箱を開き、返事を answers に溜める (返事が無い = 空のまま)
function openBox(opts = {}) {
    const answers = [];
    window.confirmDialog({ message: '消しますか？', okLabel: '消す', ...opts }).then((v) => answers.push(v));
    return answers;
}

// フォーカスの在る所でキーを押す。keyCode は init で受けない環境があるので後から入れる
async function press(key, { keyCode, ...init } = {}) {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    if (keyCode !== undefined) Object.defineProperty(e, 'keyCode', { value: keyCode });
    document.activeElement.dispatchEvent(e);
    await Promise.resolve();   // 返事の then を流す
    return e;
}

describe('確認の箱のキー', () => {
    afterEach(async () => {
        if (box()) await press('Escape');   // 残した箱を閉じ、document に付けた受け口も外す
        expect(box()).toBeNull();
    });

    it('Esc と枠の外は dismissValue を返す (イシュー#1212)。渡さなければ [キャンセル] と同じ false', async () => {
        for (const [opts, want] of [[{}, false], [{ dismissValue: null }, null]]) {
            const answers = openBox(opts);
            await press('Escape');
            expect(answers).toEqual([want]);
            const outside = openBox(opts);
            box().dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await Promise.resolve();
            expect(outside).toEqual([want]);
            const cancel = openBox(opts);
            cancelBtn().click();
            await Promise.resolve();
            expect(cancel).toEqual([false]);
        }
    });

    it('(a) [キャンセル] にフォーカス + Enter → いいえ・ボタンの元の動きは止める', async () => {
        const answers = openBox();
        cancelBtn().focus();
        expect(document.activeElement).toBe(cancelBtn());
        const e = await press('Enter');
        expect(answers).toEqual([false]);
        expect(e.defaultPrevented).toBe(true);
        expect(box()).toBeNull();
    });

    it('(b) 開いた時のまま [OK] + Enter → はい', async () => {
        const answers = openBox();
        expect(document.activeElement).toBe(okBtn());
        await press('Enter');
        expect(answers).toEqual([true]);
        expect(box()).toBeNull();
    });

    it('(c) ボタンの外 (body) にフォーカス + Enter → はい', async () => {
        const answers = openBox();
        okBtn().blur();
        expect(document.activeElement).toBe(document.body);
        await press('Enter');
        expect(answers).toEqual([true]);
    });

    it('(d) Esc → いいえ', async () => {
        const answers = openBox();
        await press('Escape');
        expect(answers).toEqual([false]);
        expect(box()).toBeNull();
    });

    it('(e) cancelLabel:null (ボタン1つの知らせる箱) + Enter → はい', async () => {
        const answers = openBox({ cancelLabel: null });
        expect(cancelBtn()).toBeNull();
        await press('Enter');
        expect(answers).toEqual([true]);
        expect(box()).toBeNull();
    });

    it('(f) 変換中 (isComposing) の Enter は返事にせず、既定の動きも止めない', async () => {
        const answers = openBox();
        const e = await press('Enter', { isComposing: true });
        expect(e.isComposing).toBe(true);
        expect(answers).toEqual([]);
        expect(e.defaultPrevented).toBe(false);
        expect(box()).not.toBeNull();
    });

    it('(g) keyCode 229 の Enter (確定の後に届く形) も同じ', async () => {
        const answers = openBox();
        const e = await press('Enter', { keyCode: 229 });
        expect(e.keyCode).toBe(229);
        expect(answers).toEqual([]);
        expect(e.defaultPrevented).toBe(false);
        expect(box()).not.toBeNull();
    });

    it('(h) 押しっぱなしの続き (repeat) の Enter は返事にせず、ボタンの元の動きも止める', async () => {
        const answers = openBox();
        const e = await press('Enter', { repeat: true });
        expect(answers).toEqual([]);
        expect(e.defaultPrevented).toBe(true);
        expect(box()).not.toBeNull();
        await press('Enter');   // 離して押し直した Enter は返事になる
        expect(answers).toEqual([true]);
    });

    // ---- 消す・捨てる確かめ (イシュー#1103) ----
    for (const [name, opts] of [['danger', { danger: true }], ['startOnCancel', { startOnCancel: true }]]) {
        it(`(i) ${name}: [キャンセル] から始まり、そのままの Enter → いいえ`, async () => {
            const answers = openBox(opts);
            expect(document.activeElement).toBe(cancelBtn());
            await press('Enter');
            expect(answers).toEqual([false]);
        });
        it(`(j) ${name}: [OK] へ移った Enter → はい・ボタンの外 (body) の Enter → いいえ`, async () => {
            const yes = openBox(opts);
            okBtn().focus();
            await press('Enter');
            expect(yes).toEqual([true]);
            const outside = openBox(opts);
            cancelBtn().blur();
            expect(document.activeElement).toBe(document.body);
            await press('Enter');
            expect(outside).toEqual([false]);
        });
    }

    it('(k) startOnCancel は [OK] の色を変えない・danger でも startOnCancel:false なら [OK] から始まる', () => {
        openBox({ startOnCancel: true });
        expect(okBtn().classList.contains('btn-primary')).toBe(true);
        cancelBtn().click();
        openBox({ danger: true, startOnCancel: false });
        expect(document.activeElement).toBe(okBtn());
    });

    it('(l) danger + cancelLabel:null (ボタン1つ) は [OK] から始まり、Enter → はい', async () => {
        const answers = openBox({ danger: true, cancelLabel: null });
        expect(document.activeElement).toBe(okBtn());
        await press('Enter');
        expect(answers).toEqual([true]);
    });
});
