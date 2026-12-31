// 外の押しの共通の口 (js/ui/surface.js の onMissedClick / onOutside・イシュー#1115)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
await import('../../js/ui/surface.js');

// jsdom の PointerEvent の有無に頼らない
const send = (type, o = {}, el = document.getElementById('out')) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: o.x || 0, clientY: o.y || 0 });
    Object.defineProperties(e, { pointerType: { value: o.kind || 'touch' }, pointerId: { value: o.id || 1 }, isPrimary: { value: o.primary !== false }, timeStamp: { value: o.at || 0 } });
    el.dispatchEvent(e);
    return e;
};

describe('Surface.onOutside', () => {
    let fn, off;
    beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = '<h2 id="out">見出し</h2><div id="menu"><button id="in">項目</button></div>'; fn = vi.fn(); off = window.Surface.onOutside(fn); });
    afterEach(() => { off(); vi.useRealTimers(); delete window.visualViewport; });

    it('click はその場で1回渡す (後から2回目は来ない)', () => {
        send('pointerdown'); send('pointerup'); send('click');
        expect(fn).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1000);
        expect(fn).toHaveBeenCalledTimes(1);
    });
    it('click が来ないタップは、少し待ってから pointerup を渡す', () => {
        send('pointerdown'); const up = send('pointerup');
        vi.advanceTimersByTime(99);
        expect(fn).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(fn).toHaveBeenCalledTimes(1);
        expect(fn).toHaveBeenCalledWith(up);
        expect(window.Surface.isOutside(up, document.getElementById('menu'))).toBe(true);
    });
    it('画面を拡大している間は、遅れて来る click を待つ', () => {
        window.visualViewport = { scale: 2 };
        send('pointerdown'); send('pointerup');
        vi.advanceTimersByTime(350);
        send('click');
        vi.advanceTimersByTime(1000);
        expect(fn).toHaveBeenCalledTimes(1);
    });
    it.each([
        ['マウス', () => { send('pointerdown', { kind: 'mouse' }); send('pointerup', { kind: 'mouse' }); }],
        ['動かした指', () => { send('pointerdown'); send('pointerup', { y: 11 }); }],
        ['長い押し', () => { send('pointerdown', { at: 0 }); send('pointerup', { at: 501 }); }],
        ['スクロールになった指', () => { send('pointerdown'); send('pointercancel'); send('pointerup'); }],
        ['2本の指', () => { send('pointerdown', { id: 1 }); send('pointerdown', { id: 2, primary: false }); send('pointerup', { id: 1 }); send('pointerup', { id: 2, primary: false }); }],
    ])('%sでは渡さない', (_, act) => { act(); vi.advanceTimersByTime(1000); expect(fn).not.toHaveBeenCalled(); });
    it('外した後は渡さない', () => {
        send('pointerdown'); send('pointerup'); off();
        vi.advanceTimersByTime(1000);
        send('click');
        expect(fn).not.toHaveBeenCalled();
    });
});

it('js の中で document の click を直に張る所は、外の押しではない1か所だけ (浮くメニューは Surface.onOutside を通す)', () => {
    const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (n === 'vendor' ? [] : files(p)) : (n.endsWith('.js') ? [p] : []); });
    const hits = files(join(ROOT, 'js')).filter((p) => !p.endsWith('ui/surface.js')).flatMap((p) => readFileSync(p, 'utf-8').split('\n').filter((l) => /\bdocument\.addEventListener\(\s*['"]click['"]/.test(l)).map(() => relative(ROOT, p)));
    // 外の押しの判定ではない click だけを、理由を添えてここに足す
    const NOT_OUTSIDE = ['js/bookshelf.js']; // 編集の開始・終了のボタンの委譲
    expect(hits, 'document の click を直に張る所が増えた。浮くメニューの「外を押したら閉じる」なら、document.addEventListener(\'click\', fn) を window.Surface.onOutside(fn) に替える (iPhone は押す物でない所のタップで click が来ない・#1115。外す時は返り値を呼ぶ)。外の押しの判定ではない click なら、このテストの NOT_OUTSIDE に1行足す').toEqual(NOT_OUTSIDE);
});
