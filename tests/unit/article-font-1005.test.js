// イシュー#1005: 記事の字 (書体・行間・明朝の題) は読む場の /top と同じ値の写しを generator が持つ。
// ここは写しの値が記事の CSS に入っている事を見る。/top の値との突き合わせは、読む場 (サーバ) の側の検査に置く。
import { describe, it, expect } from 'vitest';

await import('../../js/publish-article-generator.js');
const T = globalThis.ARTICLE_TYPE;

describe('記事の字＝/top の写し (イシュー#1005)', () => {
    it('写しの値 (変える時は読む場の側と組で変える)', () => {
        expect(T.sans).toBe('system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif');
        expect(T.serif).toBe('"Noto Serif JP", "Noto Serif CJK JP", "Hiragino Mincho ProN", "Yu Mincho", serif');
        expect(T.lineHeight).toBe('1.7');
    });
    it('記事の CSS に写しの値が入っている (題 h1・見出し h2・h3 が明朝・本文 p の行間が /top と同じ)', () => {
        const css = T.baseCss;
        expect(css).toContain(`body{font-family:${T.sans};font-size:16px;line-height:${T.lineHeight};`);
        expect(css).toContain(`.article>h1{font-family:${T.serif};`);
        expect(css).toContain(`.blk-text h2,.blk-text h3{font-family:${T.serif}}`);
        expect(css).toContain(`.blk-text p,.blk-text ul,.blk-text ol{font-size:16px;line-height:${T.lineHeight};`);
        expect(css).not.toContain('Hiragino Kaku Gothic ProN');
    });
});
