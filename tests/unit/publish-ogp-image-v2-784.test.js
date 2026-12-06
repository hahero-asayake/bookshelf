// PublishOgpImage の絵 版2 (イシュー#784 step2): 題 bold 68px・行送り 90／タグは 25px を基準に「必ず 1 行」。
//  - タグは tagFit (TAG_LIMITS) の内で先頭から入る分。実際の幅 (measure) が textW を超えたら 1px ずつ下げ (下限 20px)、
//    それでも入らなければ末尾から落とす。どの組でも 2 行にしない・右端 x=1120 を超えない。
//  - 入力キー = [版2, 題, tagFit の shown, 発行者名, サイト名, 4色]。measure の結果は入れない。
import { describe, it, expect } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-article-generator.js');
await import('../../js/publish-ogp-image.js');
const P = globalThis.PublishOgpImage;

const RIGHT = 1120;
const lay = (tags, o = {}, title = '題') => P.layout({ title, tags }, { color: 'aqua-white' }, o);
const pills = (plan) => plan.items.filter(i => i.kind === 'pill');
const tagTexts = (plan) => plan.items.filter(i => i.kind === 'text' && i.baseline === 'middle');
const rightEdge = (plan) => Math.max(96, ...pills(plan).map(p => p.x + p.w));
const zen = (n, c = 'あ') => c.repeat(n);
const oneRow = (plan) => new Set(pills(plan).map(p => `${p.y}/${p.h}`)).size <= 1;

describe('版2 の基本', () => {
    it('LAYOUT_VERSION は 3 (#896 で名前を外した)・plan.version も 3', () => {
        expect(P.LAYOUT_VERSION).toBe(3);
        expect(lay([]).version).toBe(3);
    });
});

describe('(1) 全角 30 字・5 個は 25px のまま 5 個とも出る', () => {
    const sets = [[10, 10, 4, 3, 3], [6, 6, 6, 6, 6], [10, 5, 5, 5, 5]];
    for (const ns of sets) {
        it(ns.join(','), () => {
            const tags = ns.map((n, i) => zen(n, '漢字本読書記事棚'[i]));
            const plan = lay(tags);
            expect(plan.tags).toEqual(tags);
            expect(plan.tagPx).toBe(25);
            expect(plan.tagsDropped).toBe(0);
            expect(rightEdge(plan)).toBeLessThanOrEqual(RIGHT);
            expect(oneRow(plan)).toBe(true);
            // 見積り (全角 1em) で 750 + 21*2*5 + 15*4 = 1020
            expect(rightEdge(plan) - 96).toBe(1020);
        });
    }
});

describe('(2) 半角 60 字 (既定の見積り 0.56em) は字が下がり 5 個とも 1 行', () => {
    it('12 半角 × 5 個 = 合計 60 半角 (30 字)', () => {
        const tags = Array(5).fill('abcdefghijkl');   // 12 半角 (6 字) × 5 = 60 半角 = 30 字
        expect(P.tagRoom(tags)).toMatchObject({ count: 5, total: 30, over: false });
        const plan = lay(tags);
        expect(plan.tags).toHaveLength(5);
        expect(plan.tagPx).toBeLessThan(25);
        expect(plan.tagPx).toBeGreaterThanOrEqual(20);
        expect(plan.tagPx).toBe(23);   // 計画の見込み (0.56em なら 23px)
        expect(rightEdge(plan)).toBeLessThanOrEqual(RIGHT);
        expect(oneRow(plan)).toBe(true);
    });
});

describe('(3) 幅を広く返す measure (1 字 0.9em) は下限 20px＋末尾が落ちる', () => {
    it('半角 60 字', () => {
        const wide = (text, font) => Array.from(String(text)).length * 0.9 * Number(/(\d+)px/.exec(font)[1]);
        const tags = Array(5).fill('WWWWWWWWWWWW');
        const plan = lay(tags, { measure: wide });
        expect(plan.tagPx).toBe(20);
        expect(plan.tags.length).toBeLessThan(5);
        expect(plan.tags.length).toBeGreaterThan(0);
        expect(plan.tagsDropped).toBe(5 - plan.tags.length);
        expect(plan.tags).toEqual(tags.slice(0, plan.tags.length));   // 落ちるのは末尾から
        expect(rightEdge(plan)).toBeLessThanOrEqual(RIGHT);
        expect(oneRow(plan)).toBe(true);
    });
});

describe('(4) 形: y と高さが全部同じ・間が式どおり・字が枠の縦の中央', () => {
    for (const px of [25, 23, 20]) {
        it(`${px}px`, () => {
            // 字の大きさを px に落とすため、25..px+1 では入らず px で入る幅を返す measure
            const m = (text, font) => {
                const s = Number(/(\d+)px/.exec(font)[1]);
                return s > px ? 400 : Array.from(String(text)).length * s * 0.5;
            };
            const plan = lay(['ああ', 'いい', 'うう'], { measure: m });
            expect(plan.tagPx).toBe(px);
            const ps = pills(plan), ts = tagTexts(plan);
            const h = Math.round(px * 46 / 24), gap = Math.round(px * 14 / 24), padX = Math.round(px * 20 / 24);
            ps.forEach((p, i) => {
                expect(p.h).toBe(h);
                expect(p.r).toBe(h / 2);
                expect(p.y + p.h / 2).toBe(403);
                expect(p.lineWidth).toBe(2);
                if (i) expect(p.x - (ps[i - 1].x + ps[i - 1].w)).toBe(gap);
                expect(ts[i].y).toBe(p.y + p.h / 2);
                expect(ts[i].x).toBe(p.x + padX);
                expect(ts[i].font.startsWith(`${px}px `)).toBe(true);
            });
            expect(ps[0].x).toBe(96);
        });
    }
});

describe('(5) 題は bold 68px・行送り 90・3 行まで', () => {
    const titleItems = (plan) => plan.items.filter(i => i.kind === 'text' && i.font.startsWith('bold 68px'));
    it('1〜3 行の上端は 171 / 126 / 81', () => {
        expect(titleItems(lay([], {}, zen(5))).map(t => t.y)).toEqual([171]);
        expect(titleItems(lay([], {}, zen(20))).map(t => t.y)).toEqual([126, 216]);
        expect(titleItems(lay([], {}, zen(40))).map(t => t.y)).toEqual([81, 171, 261]);
    });
    it('1 行に全角 15 字・4 行ぶんは 3 行＋…', () => {
        const plan = lay([], {}, zen(15 * 4));
        expect(plan.title.lines).toHaveLength(3);
        expect(plan.title.truncated).toBe(true);
        expect(plan.title.lines[0]).toBe(zen(15));
        expect(plan.title.lines[2].endsWith('…')).toBe(true);
        expect(lay([], {}, zen(16)).title.lines).toEqual([zen(15), zen(1)]);
        // 3 行目の下端 (81+180+68=329) がタグの段の上端 379 に当たらない
        expect(81 + 2 * 90 + 68).toBeLessThan(379);
    });
});

describe('(6) 入力キー', () => {
    const h = (tags, o) => P.hash(lay(tags, o));
    it('版が 3', () => { expect(JSON.parse(lay(['a']).inputKey)[0]).toBe(3); });
    it('上限を超えた後ろのタグを変えても hash が同じ', () => {
        const base = ['ああ', 'いい', 'うう', 'ええ', 'おお'];
        expect(h([...base, '六個目'])).toBe(h(base));
        expect(h([...base, '別の六個目', '七'])).toBe(h(base));
        // 合計30字を超えた所で止まる分も同じ
        const full = [zen(10), zen(10), zen(10)];
        expect(h([...full, 'x'])).toBe(h(full));
    });
    it('出るタグが変われば変わる', () => {
        expect(h(['ああ', 'いい'])).not.toBe(h(['ああ', 'いう']));
        expect(h(['ああ'])).not.toBe(h(['ああ', 'いい']));
        // 10 字を超えるタグは切った形が出る＝11 字目だけ違うタグは同じ
        expect(h([zen(11)])).toBe(h([zen(10) + 'い']));
    });
    it('measure を変えても同じ (字が下がっても・末尾が落ちても)', () => {
        const tags = Array(5).fill('WWWWWWWWWWWW');
        const wide = (text, font) => Array.from(String(text)).length * 0.9 * Number(/(\d+)px/.exec(font)[1]);
        expect(lay(tags, { measure: wide }).tagsDropped).toBeGreaterThan(0);
        expect(h(tags, { measure: wide })).toBe(h(tags));
        expect(h(tags, { measure: () => 1 })).toBe(h(tags));
    });
});

describe('(7) 性質検査: どの組でも 1 行・右端 ≦ 1120', () => {
    it('疑似乱数 300 通り (全角と半角まじり・0〜8 個・measure 3 種)', () => {
        let seed = 784;
        const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
        const pool = Array.from('あいう漢字本棚記事ーabcXYZW019 -_!?');
        const measures = [
            undefined,
            (t, f) => Array.from(String(t)).length * 0.65 * Number(/(\d+)px/.exec(f)[1]),
            (t, f) => Array.from(String(t)).length * 1.1 * Number(/(\d+)px/.exec(f)[1]),
        ];
        for (let k = 0; k < 300; k++) {
            const n = Math.floor(rnd() * 9);
            const tags = Array.from({ length: n }, () => Array.from({ length: 1 + Math.floor(rnd() * 14) }, () => pool[Math.floor(rnd() * pool.length)]).join(''));
            const measure = measures[k % 3];
            const plan = lay(tags, measure ? { measure } : {});
            const ctx = JSON.stringify({ k, tags });
            expect(oneRow(plan), ctx).toBe(true);
            expect(rightEdge(plan), ctx).toBeLessThanOrEqual(RIGHT);
            expect(plan.tagPx, ctx).toBeGreaterThanOrEqual(20);
            expect(plan.tagPx, ctx).toBeLessThanOrEqual(25);
            expect(plan.tags.length, ctx).toBeLessThanOrEqual(5);
            expect(P.tagFit(tags).shown.slice(0, plan.tags.length), ctx).toEqual(plan.tags);
            expect(tagTexts(plan).length, ctx).toBe(plan.tags.length);
        }
    });
});

describe('(8) 実フォントの測りの小数のずれで字を下げない', () => {
    it('全角 1 字が 25.00009px と測られても全角 30 字・5 個は 25px のまま', () => {
        const m = (t, f) => Array.from(String(t)).length * Number(/(\d+)px/.exec(f)[1]) * 1.0000037;
        const plan = lay([zen(10, '漫'), zen(10, '小'), zen(4, '本'), zen(3, '読'), zen(3, '棚')], { measure: m });
        expect(plan.tagPx).toBe(25);
        expect(plan.tags).toHaveLength(5);
        expect(rightEdge(plan)).toBeLessThanOrEqual(RIGHT);
    });
});
