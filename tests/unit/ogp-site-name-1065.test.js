// 自前の GitHub に置く記事の共有画像に出す名前 (イシュー#1065)。
// 決める口は PublishArticleGenerator.shareImageName の1か所・絵へ渡す口は ogpArgs の1か所。Asayake Reads の絵 (ロゴ) は変わらない。
import { describe, it, expect } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-ogp-image.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator: G, PublishOgpImage: P } = globalThis;

const article = { id: 'a1', title: '見本の記事の題', tags: ['読書'], blocks: [] };
const planOf = (settings, target = 'github', measure) => {
    const g = G.ogpArgs(article, settings, undefined, target);
    return P.layout(g.article, g.theme, { ...g.opts, ...(measure ? { measure } : {}) });
};
// 右下の字 (右揃えの字はこれだけ)
const mark = (plan) => plan.items.find((i) => i.kind === 'text' && i.align === 'right');
const px = (item) => Number(/(\d+)px/.exec(item.font)[1]);
const all = (plan) => plan.items.filter((i) => i.kind === 'text').map((i) => i.text).join('|');

describe('名前を決める shareImageName', () => {
    it('欄が在ればその字・空なら「〇〇 の本棚」・公開名義も無ければ「マイ本棚」', () => {
        expect(G.shareImageName({ ogpSiteName: ' 月の\n図書室 ', publicDisplayName: '見本' })).toBe('月の 図書室');
        for (const ogpSiteName of ['', '   ', undefined, null]) expect(G.shareImageName({ ogpSiteName, publicDisplayName: '見本' })).toBe('見本 の本棚');
        for (const s of [{}, undefined, null, { publicDisplayName: ' ' }]) expect(G.shareImageName(s)).toBe('マイ本棚');
    });
});

describe('送り先ごとの絵', () => {
    it('GitHub の絵に「AsayakeBookshelf」も「Asayake Reads」も出ない (欄が在る・空・公開名義も無い)', () => {
        for (const [s, want] of [[{ ogpSiteName: '月の図書室' }, '月の図書室'], [{ publicDisplayName: '見本' }, '見本 の本棚'], [{}, 'マイ本棚']]) {
            const plan = planOf(s);
            expect(mark(plan)).toMatchObject({ text: want, x: 1120, y: 572 });
            expect(px(mark(plan))).toBe(26);
            expect(all(plan)).not.toMatch(/AsayakeBookshelf|Asayake Reads/);
        }
    });

    it('GitHub: 名前が替わると鍵も替わる・同じ名前なら同じ鍵 (欄に既定と同じ字を入れても作り直さない)', () => {
        const base = P.hash(planOf({ publicDisplayName: '見本' }));
        expect(P.hash(planOf({ publicDisplayName: '見本', ogpSiteName: '月の図書室' }))).not.toBe(base);
        expect(P.hash(planOf({ publicDisplayName: '別の名前' }))).not.toBe(base);
        expect(P.hash(planOf({ publicDisplayName: '見本', ogpSiteName: '見本 の本棚' }))).toBe(base);
    });

    it('Asayake Reads: 欄に何を入れても絵も鍵も変わらない (ロゴのまま・右下の字は無い)', () => {
        const base = planOf({}, 'hub');
        const named = planOf({ ogpSiteName: '月の図書室', publicDisplayName: '見本' }, 'hub');
        expect(mark(named)).toBeUndefined();
        expect(named.items).toEqual(base.items);
        expect(P.hash(named)).toBe(P.hash(base));
    });
});

describe('長い名前', () => {
    const W = 1024; // 区切り線の幅
    const wide = (t, f) => Array.from(t).length * Number(/(\d+)px/.exec(f)[1]); // 全部が全角の幅
    const fits = (plan, m) => m(mark(plan).text, mark(plan).font) <= W;

    it('欄に入る上限 (30字) と、30字の公開名義の「〇〇 の本棚」は、全角でも字を下げず全部出る', () => {
        for (const s of [{ ogpSiteName: '月'.repeat(30) }, { publicDisplayName: '月'.repeat(30) }]) {
            const plan = planOf(s, 'github', wide);
            expect(mark(plan).text).toBe(G.shareImageName(s));
            expect(px(mark(plan))).toBe(26);
            expect(fits(plan, wide)).toBe(true);
        }
    });

    it('線の幅を超える字は 20px まで下げ、それでも入らなければ「…」で省略する＝はみ出さない', () => {
        const mid = planOf({ ogpSiteName: '月'.repeat(45) }, 'github', wide);
        expect(mark(mid).text).toBe('月'.repeat(45));
        expect(px(mark(mid))).toBe(22);
        expect(fits(mid, wide)).toBe(true);
        for (const long of ['月'.repeat(200), 'https://example.test/' + 'a'.repeat(200)]) {
            const plan = planOf({ ogpSiteName: long }, 'github', wide);
            expect(px(mark(plan))).toBe(20);
            expect(mark(plan).text.endsWith('…')).toBe(true);
            expect(fits(plan, wide)).toBe(true);
        }
    });
});
