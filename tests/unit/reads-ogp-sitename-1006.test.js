// イシュー#1006 (ADR-238): 記事の OGP の絵の下の字 (siteName)。Asayake Reads に置く記事 (target='hub') は 'Asayake Reads'、
// 自前 GitHub だけの記事は今の既定 (AsayakeBookshelf) のまま。字が替わると入力の hash が替わる＝控えの絵は次の push で描き直る。
import { describe, it, expect } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-ogp-image.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator: G, PublishOgpImage: P } = globalThis;

const article = { id: 'a1', title: '見本の記事の題', tags: ['読書', '見本'], blocks: [] };
const textOf = (plan) => plan.items.filter((i) => i.kind === 'text').map((i) => i.text);

describe('記事の絵の下の字 (イシュー#1006)', () => {
    it('公開先が hub (Asayake Reads) なら siteName は Asayake Reads・GitHub なら渡さない (既定のまま)', () => {
        expect(G.ogpArgs(article, {}, undefined, 'hub').opts.siteName).toBe('Asayake Reads');
        expect(G.ogpArgs(article, {}, undefined, 'github').opts.siteName).toBeUndefined();
        expect(G.ogpArgs(article, {}).opts.siteName).toBeUndefined();
        // テスト/検査の差し替え (ogpOptions) は後ろで勝つ
        expect(G.ogpArgs(article, {}, { siteName: 'X' }, 'hub').opts.siteName).toBe('X');
    });

    it('絵の字が替わり、入力の hash も替わる (今ある記事の絵は次の push で描き直る)', () => {
        const hub = G.ogpArgs(article, {}, undefined, 'hub');
        const gh = G.ogpArgs(article, {}, undefined, 'github');
        const ph = P.layout(hub.article, hub.theme, hub.opts);
        const pg = P.layout(gh.article, gh.theme, gh.opts);
        expect(textOf(ph)).toContain('Asayake Reads');
        expect(textOf(ph)).not.toContain('AsayakeBookshelf');
        expect(textOf(pg)).toContain('AsayakeBookshelf');
        expect(P.hash(ph)).not.toBe(P.hash(pg));
        expect(ph.version).toBe(pg.version); // LAYOUT_VERSION は上げない
    });
});
