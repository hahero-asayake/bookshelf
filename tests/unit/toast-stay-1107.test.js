// toast の「閉じるまで残す」指定 (duration: Infinity・イシュー#1107) と、既定の消える時間が変わっていない事。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

await import('../../js/ui-feedback.js');

const shown = () => document.querySelectorAll('.toast').length;

describe('toast の消え方', () => {
    beforeEach(() => { document.body.innerHTML = ''; vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it.each([['error', 6000, true], ['success', 4000, false], ['info', 4000, false], ['warn', 4000, false]])(
        '既定: %s は %i ミリ秒で消え、「閉じる」は error にだけ付く', (type, ms, hasClose) => {
            const el = window.toast('見本', { type });
            expect(!!el.querySelector('.toast-close')).toBe(hasClose);
            vi.advanceTimersByTime(ms - 1);
            expect(el.classList.contains('toast-out')).toBe(false);
            vi.advanceTimersByTime(1 + 180);
            expect(shown()).toBe(0);
        });

    it('duration の数の指定は今までどおり効く', () => {
        window.toast('見本', { type: 'error', duration: 8000 });
        vi.advanceTimersByTime(7999);
        expect(shown()).toBe(1);
        vi.advanceTimersByTime(1 + 180);
        expect(shown()).toBe(0);
    });

    it.each(['error', 'info'])('duration: Infinity は、%s でも自動で消えず、「閉じる」で消える', (type) => {
        const el = window.toast('見本', { type, duration: Infinity });
        vi.advanceTimersByTime(60 * 60 * 1000);
        expect(shown()).toBe(1);
        expect(el.classList.contains('toast-out')).toBe(false);
        el.querySelector('.toast-close').click();
        vi.advanceTimersByTime(180);
        expect(shown()).toBe(0);
    });
});
