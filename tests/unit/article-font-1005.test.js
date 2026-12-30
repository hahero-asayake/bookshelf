// イシュー#1005: 記事の字 (書体・行間) は読む場の /top と同じ値の写しを generator が持つ。
// ここは写しの値が記事の CSS に入っている事を見る。/top の値との突き合わせは、読む場 (サーバ) の側の検査に置く。
// イシュー#1093: 題と見出しは書体を指定せず、本文から継承する (明朝をやめた)。
import { describe, it, expect } from 'vitest';

await import('../../js/publish-article-generator.js');
const T = globalThis.ARTICLE_TYPE;

describe('記事の字＝/top の写し (イシュー#1005)', () => {
    it('写しの値 (変える時は読む場の側と組で変える)', () => {
        expect(T.sans).toBe('system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif');
        expect(T.lineHeight).toBe('1.7');
    });
    it('記事の CSS に写しの値が入っている (本文 p の行間が /top と同じ)', () => {
        const css = T.baseCss;
        expect(css).toContain(`body{font-family:${T.sans};font-size:16px;line-height:${T.lineHeight};`);
        expect(css).toContain(`.blk-text p,.blk-text ul,.blk-text ol{font-size:16px;line-height:${T.lineHeight};`);
        expect(css).not.toContain('Hiragino Kaku Gothic ProN');
    });
    it('題と見出しは本文の書体を継承する (書体の指定は body の1つだけ・明朝の並びが無い)', () => {
        expect(T).not.toHaveProperty('serif');
        expect(T.baseCss.match(/font-family:/g)).toHaveLength(1);
        expect(T.baseCss).toContain(`body{font-family:${T.sans};`);
        expect(T.baseCss).not.toMatch(/Noto Serif|Mincho|(?<!sans-)serif/i);
    });
});
