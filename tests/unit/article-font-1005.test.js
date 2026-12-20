// イシュー#1005: 記事の字を読む場の /top に揃える (generator は cf-worker と別に配る＝値の写しを持つ)。
// 写しと /top・ハブの頭の値を字のまま突き合わせる＝片方だけ変えたら赤。上の帯 (配る時に差し込む) もここで見る。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { HUB_ENTRY_CSS } from '../../cf-worker/hub-chrome.js';
import { withReadsBand, readsBandEtag, READS_BAND_HEAD, READS_BAND_LABEL } from '../../cf-worker/article-band.js';

await import('../../js/publish-article-generator.js');
const T = globalThis.ARTICLE_TYPE;
const norm = (s) => s.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();

const topSrc = readFileSync(path.resolve(process.cwd(), 'cf-worker/top-page.js'), 'utf8');
const topBody = topSrc.match(/\n\s*body \{ margin: 0; font-family: ([^;]+); [^}]*line-height: ([\d.]+); \}/);

describe('記事の字＝/top の写し (イシュー#1005)', () => {
    it('本文の書体は /top の body と同じ', () => {
        expect(topBody).toBeTruthy();
        expect(norm(T.sans)).toBe(norm(topBody[1]));
    });
    it('行間は /top の body と同じ', () => {
        expect(T.lineHeight).toBe(topBody[2]);
    });
    it('題と見出しの明朝は --hub-serif と同じ', () => {
        const serif = HUB_ENTRY_CSS.match(/--hub-serif: ([^;]+);/);
        expect(serif).toBeTruthy();
        expect(norm(T.serif)).toBe(norm(serif[1]));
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

describe('記事の上の「Asayake Reads」の帯 (イシュー#1005)', () => {
    const page = '<!doctype html><html><head><style>x</style></head><body class="a"><main>本文</main></body></html>';
    it('<body> の直後に1回だけ差し込み・/top への script 無しのリンク', () => {
        const out = withReadsBand(page);
        expect(out.indexOf('<body class="a">' + READS_BAND_HEAD)).toBeGreaterThan(0);
        expect(out).toContain(`href="/top"`);
        expect(out).toContain(`>${READS_BAND_LABEL}</a>`);
        expect(out).not.toMatch(/<script|on\w+=/i);
        expect(withReadsBand(out)).toBe(out);
    });
    it('body の開きが無い・2つある時は素通し', () => {
        expect(withReadsBand('<p>x</p>')).toBe('<p>x</p>');
        const two = '<body><body>';
        expect(withReadsBand(two)).toBe(two);
    });
    it('ETag は帯の有無で分ける', () => {
        expect(readsBandEtag('"abc.lk1"')).toBe('"abc.lk1.rb1"');
    });
});
