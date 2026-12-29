// イシュー#1067: 記事の OGP の絵。色はどの記事でも同じ・Asayake Reads に置く記事は右下にロゴ (path で描く・イシュー#1072)・
// 自前 GitHub の記事は左の帯・区切り線・右下の字のまま。公開 (generator.build) の道を通して、Canvas に届いた指示で見る。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-ogp-image.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator: G, PublishOgpImage: P, ARTICLE_COLOR_TOKENS } = globalThis;

class FakePath2D {
    constructor(d) { this.d = d || ''; this.arcs = []; }
    arc(...a) { this.arcs.push(a); }
}
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// 塗った順に log へ残す Canvas。1200x630 の本番の絵だけを見る (64x64 は日本語の字の検査用)
function recorder() {
    const log = [];
    const createCanvas = (w, h) => {
        let last = '';
        const main = w === 1200;
        const put = (x) => { if (main) log.push(x); };
        const at = [];
        let cur = { x: 0, y: 0, s: 1 };
        const ctx = {
            fillStyle: '', strokeStyle: '', lineWidth: 0, lineJoin: '', font: '', textAlign: '', textBaseline: '',
            fillRect(x, y, rw, rh) { put({ op: 'rect', x, y, w: rw, h: rh, fill: this.fillStyle }); },
            beginPath() {}, rect() {}, roundRect() {},
            save() { at.push({ ...cur }); }, restore() { cur = at.pop(); },
            translate(x, y) { cur = { ...cur, x: cur.x + x, y: cur.y + y }; },
            scale(s) { cur = { ...cur, s: cur.s * s }; },
            createLinearGradient(...line) { const g = { line, stops: [], addColorStop(o, c) { g.stops.push([o, c]); } }; return g; },
            fill(path) { put({ op: 'fill', path, fill: this.fillStyle, ...cur }); },
            stroke(path) { if (path) put({ op: 'stroke', path, stroke: this.strokeStyle, lineWidth: this.lineWidth, lineJoin: this.lineJoin, ...cur }); },
            fillText(t, x, y) { last = t; put({ op: 'text', text: t, x, y, fill: this.fillStyle }); },
            measureText: (t) => ({ width: Array.from(t).length * 30 }),
            getImageData: (x, y, iw, ih) => {
                const d = new Uint8ClampedArray(iw * ih * 4).fill(255);
                if (last) { const seed = last === '\u{10FFFF}' ? 1 : last.codePointAt(0); for (let i = 0; i < 200; i++) d[i * 4] = (seed + i) % 251; }
                return { data: d };
            }
        };
        const bytes = new Uint8Array(1000); bytes.set(PNG);
        return { width: w, height: h, getContext: () => ctx, convertToBlob: async () => ({ arrayBuffer: async () => bytes.buffer }) };
    };
    return { log, createCanvas };
}

const state = () => ({
    library: { books: [] }, bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
    allBookshelf: { books: [] }, bookshelfFiles: {}, notes: {}, privateSettings: { publicDisplayName: '見本' }
});
const art = (color = 'aqua-white') => ({
    id: 'a1', slug: 's', publicId: 'pubid00001', title: '見本の記事の題', tags: ['読書'], blocks: [{ id: 'b1', type: 'text', markdown: '本文' }],
    theme: { layout: 'book-a-shelf-a', color }, published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null
});
async function publish(target, color) {
    const { log, createCanvas } = recorder();
    const gen = new G({ storage: { loadAll: async () => state(), readBookMemo: async () => null } });
    const r = await gen.build([art(color)], { target, siteBaseUrl: 'https://example.test/p', ogImage: true, ogpOptions: { createCanvas } });
    return { log, r, og: r.files.find(f => f.path === 'pubid00001/og.png') };
}
const texts = (log) => log.filter(x => x.op === 'text').map(x => x.text);
const line = (log) => log.filter(x => x.op === 'rect' && x.h === 2);

beforeEach(() => { vi.stubGlobal('Path2D', FakePath2D); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('公開した記事の絵の下の段', () => {
    it('Asayake Reads に置く記事: 右下にロゴが在り、区切り線と右下の字が無い', async () => {
        const { log, og } = await publish('hub');
        expect(og).toBeTruthy();
        const fills = log.filter(x => x.op === 'fill');
        expect(fills).toHaveLength(5);   // 朝日・Asayake・R・目・eads
        expect(texts(log)).toEqual(['見本の記事の題', '読書']);
        expect(line(log)).toEqual([]);
        // 右端 1120・下端 598 の箱の中に、縦横の比を変えずに置く
        const { right, bottom, height } = P.LOGO_BOX;
        for (const f of fills) {
            expect(f.y).toBe(bottom - height);
            expect(f.x + P.LOGO.w * f.s).toBeCloseTo(right, 6);
            expect(f.y + P.LOGO.h * f.s).toBeCloseTo(bottom, 6);
            expect(f.x).toBeGreaterThan(600);   // 絵の右半分に収まる
        }
        expect(right).toBe(1120);
        expect(P.LOGO_BOX).not.toHaveProperty('x');   // 左端は形の幅から出す (置き場を2つ持たない)
        expect(bottom).toBeLessThanOrEqual(630 - 24);
        expect(bottom - height).toBeGreaterThanOrEqual(427 + 24);   // タグの段の下端 (403+48/2) から 24px 以上あける
    });

    it('ロゴの塗り: 朝日は縦の色の移り・Asayake は白・R と目と eads は深い緑・R だけ角丸の縁', async () => {
        const { log } = await publish('hub');
        const [sun, name, r, eye, eads] = log.filter(x => x.op === 'fill');
        expect(sun.fill.line).toEqual([0, P.LOGO.sun.y0, 0, P.LOGO.sun.y1]);
        expect(sun.fill.stops).toEqual([[0, '#ef8439'], [1, '#e0602c']]);
        expect(name.fill).toBe('#fff');
        for (const p of [r, eye, eads]) expect(p.fill).toBe(P.COLORS.acc);
        expect(eye.path.d).toBe('');
        expect(eye.path.arcs).toEqual([[67.41, 131.27, 12.5, 0, Math.PI * 2]]);
        for (const p of [sun, name, r, eads]) expect(p.path.d).toMatch(/^M.*Z$/);
        const strokes = log.filter(x => x.op === 'stroke');
        expect(strokes).toHaveLength(1);
        expect(strokes[0]).toMatchObject({ path: r.path, stroke: P.COLORS.acc, lineWidth: 1.5, lineJoin: 'round' });
    });

    it('自前の GitHub に置く記事: 区切り線と右下の「〇〇 の本棚」(イシュー#1065) が今の座標に在り、ロゴもアプリの名前も無い', async () => {
        const { log, og } = await publish('github');
        expect(og).toBeTruthy();
        expect(log.filter(x => x.op === 'fill' || x.op === 'stroke')).toEqual([]);
        expect(line(log)).toEqual([{ op: 'rect', x: 96, y: 500, w: 1024, h: 2, fill: P.COLORS.acc }]);
        expect(log.find(x => x.text === '見本 の本棚')).toMatchObject({ x: 1120, y: 572, fill: P.COLORS.sub });
        expect(texts(log).join('|')).not.toMatch(/AsayakeBookshelf|Asayake Reads/);
    });

    it('ロゴの右端は、自前の GitHub の絵の区切り線と右下の字の右端と同じ', async () => {
        const [logo] = (await publish('hub')).log.filter(x => x.op === 'fill');
        const right = logo.x + P.LOGO.w * logo.s;
        const { log } = await publish('github');
        const [rule] = line(log);
        expect(right).toBeCloseTo(rule.x + rule.w, 6);
        expect(right).toBeCloseTo(log.find(x => x.text === '見本 の本棚').x, 6);
    });

    it('題とタグは、どちらに置いても同じ所に在る', async () => {
        const top = async (target) => (await publish(target)).log.filter(x => x.op === 'text' && x.y < 450);
        const hub = await top('hub');
        expect(hub).toHaveLength(2);
        expect(hub).toEqual(await top('github'));
    });

    it('左の帯は、自前の GitHub に置く記事だけに在る (Asayake Reads に置く記事は地の色だけ)', async () => {
        const tall = async (target) => (await publish(target)).log.filter(x => x.op === 'rect' && x.h === 630);
        const ground = { op: 'rect', x: 0, y: 0, w: 1200, h: 630, fill: '#f6f5f1' };
        expect(await tall('hub')).toEqual([ground]);
        expect(await tall('github')).toEqual([ground, { op: 'rect', x: 0, y: 0, w: 24, h: 630, fill: '#0b5c47' }]);
    });
});

describe('絵の色と hash', () => {
    it.each(['hub', 'github'])('%s: 記事の配色が違っても、塗る色も og.png の hash も同じ', async (target) => {
        const base = await publish(target, 'reads-white');
        for (const color of Object.keys(ARTICLE_COLOR_TOKENS)) {
            const one = await publish(target, color);
            expect(one.og.ogHash, color).toBe(base.og.ogHash);
            expect(one.log.map(x => x.fill && x.fill.stops ? x.fill.stops : x.fill), color).toEqual(base.log.map(x => x.fill && x.fill.stops ? x.fill.stops : x.fill));
        }
    });

    it('公開先が違えば og.png の hash が違う', async () => {
        expect((await publish('hub')).og.ogHash).not.toBe((await publish('github')).og.ogHash);
    });
});

describe('Path2D が無い環境', () => {
    beforeEach(() => { vi.stubGlobal('Path2D', undefined); });

    it('Asayake Reads に置く記事は、例外にせず理由を残して絵なしで公開を続ける', async () => {
        const { log, r, og } = await publish('hub');
        expect(og).toBeUndefined();
        expect(log).toEqual([]);
        expect(r.ogSkipped).toEqual([{ title: '見本の記事の題', reason: 'no-path2d' }]);
        expect(r.files.some(f => f.path === 'pubid00001/index.html')).toBe(true);
        const { createCanvas } = recorder();
        expect(await P.render(art(), {}, { logo: 'reads', createCanvas })).toEqual({ ok: false, reason: 'no-path2d' });
    });

    it('ロゴの無い絵 (自前の GitHub) は今までどおり作れる', async () => {
        expect((await publish('github')).og).toBeTruthy();
    });
});
