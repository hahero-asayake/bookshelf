// 日本語入力の変換中のキーの判定 (Surface.isComposing・js/ui/surface.js) と、変換中の Esc を Esc と見ない事 (イシュー#1041)。
// 欄ごとの打鍵は tests/e2e/ime-enter-1041.spec.js。
import { describe, it, expect } from 'vitest';

await import('../../js/ui/surface.js');

const S = window.Surface;

describe('Surface.isComposing', () => {
    it.each([
        ['変換中 (isComposing:true)', { key: 'Enter', isComposing: true, keyCode: 13 }, true],
        ['Safari の確定の後 (isComposing:false・keyCode 229)', { key: 'Enter', isComposing: false, keyCode: 229 }, true],
        ['素の Enter', { key: 'Enter', isComposing: false, keyCode: 13 }, false],
        ['素の ↓', { key: 'ArrowDown', isComposing: false, keyCode: 40 }, false],
        ['isComposing の無いイベント', { key: 'Enter' }, false],
        ['null', null, false],
        ['undefined', undefined, false],
    ])('%s', (_name, e, expected) => {
        expect(S.isComposing(e)).toBe(expected);
    });
});

describe('Surface.isEsc は変換を取り消す Esc を Esc と見ない', () => {
    it.each([
        ['素の Esc', { key: 'Escape', isComposing: false, keyCode: 27 }, true],
        ['変換中の Esc (isComposing:true)', { key: 'Escape', isComposing: true, keyCode: 27 }, false],
        ['変換中の Esc (keyCode 229)', { key: 'Escape', isComposing: false, keyCode: 229 }, false],
        ['Esc でないキー', { key: 'Enter', isComposing: false, keyCode: 13 }, false],
        ['null', null, false],
    ])('%s', (_name, e, expected) => {
        expect(S.isEsc(e)).toBe(expected);
    });
});
