// 記事の OGP の絵の下の段を、公開先で分ける口 ogpArgs (イシュー#1006・ADR-238 → #1067 で字からロゴへ)。
// Asayake Reads に置く記事 (target='hub') はロゴ、自前 GitHub だけの記事は右下の字 (利用者の決めた名前か「〇〇 の本棚」・イシュー#1065)。
import { describe, it, expect } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-ogp-image.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator: G, PublishOgpImage: P } = globalThis;

const article = { id: 'a1', title: '見本の記事の題', tags: ['読書', '見本'], blocks: [] };
const textOf = (plan) => plan.items.filter((i) => i.kind === 'text').map((i) => i.text);
const planOf = (target, o) => { const g = G.ogpArgs(article, {}, o, target); return P.layout(g.article, g.theme, g.opts); };

describe('公開先で分ける口 (イシュー#1006・#1067)', () => {
    it('hub (Asayake Reads) なら logo=reads だけ・GitHub なら siteName だけを渡す', () => {
        expect(G.ogpArgs(article, {}, undefined, 'hub').opts).toMatchObject({ logo: 'reads' });
        expect(G.ogpArgs(article, {}, undefined, 'hub').opts.siteName).toBeUndefined();
        for (const target of ['github', undefined]) {
            const { opts } = G.ogpArgs(article, {}, undefined, target);
            expect(opts.logo).toBeUndefined();
            expect(opts.siteName).toBe('マイ本棚');
        }
        // テスト/検査の差し替え (ogpOptions) は後ろで勝つ
        expect(G.ogpArgs(article, {}, { logo: '' }, 'hub').opts.logo).toBe('');
    });

    it('GitHub の記事の字はアプリの名前でなく本人の名前・siteName を渡すと字も hash も替わる', () => {
        const base = planOf('github');
        const named = planOf('github', { siteName: '見本の本棚' });
        expect(textOf(base)).toContain('マイ本棚');
        expect(textOf(base)).not.toContain('AsayakeBookshelf');
        expect(textOf(named)).toContain('見本の本棚');
        expect(textOf(named)).not.toContain('AsayakeBookshelf');
        expect(P.hash(named)).not.toBe(P.hash(base));
    });

    it('同じ記事でも公開先が違えば hash が違う (送り先を替えたら絵を描き直す)', () => {
        expect(P.hash(planOf('hub'))).not.toBe(P.hash(planOf('github')));
        expect(planOf('hub').version).toBe(planOf('github').version);
    });
});
