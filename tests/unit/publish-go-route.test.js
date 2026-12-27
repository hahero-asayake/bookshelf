// 公開ページの本のリンクは /go/<siteId>/<asin> (イシュー#699)。生成器 (js/publish-article-generator.js) が、公開先がハブの
// 記事に出す href を見る。その道が配信元から Amazon の商品ページまで届く事は、サーバの側の検査が本物で通す。
import { describe, it, expect } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator } = globalThis;

const SITE_ID = 'site1';
const PUBLIC_ID = 'pub-test01';
const ASIN = 'B000000001';

// 公開先がハブの記事を本物の生成器で作り、本の表紙と題名のリンクの href を取り出す
async function bookLinkHrefs() {
    const state = {
        library: { books: [{ asin: ASIN, title: '本1', authors: '作者A', productImage: '' }] },
        bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
        allBookshelf: { books: [ASIN] },
        bookshelfFiles: {},
        notes: {},
        privateSettings: { publicDisplayName: 'taro' }
    };
    const gen = new PublishArticleGenerator({ storage: { loadAll: async () => state, readBookMemo: async () => null } });
    const article = {
        id: 'art1', slug: 'my-article', publicId: PUBLIC_ID, title: '記事', tags: [],
        blocks: [{ id: 'b1', type: 'book', asin: ASIN, show: { shortMemo: false, longMemo: false } }],
        theme: { layout: 'book-a-shelf-a', color: 'aqua-white' },
        published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null
    };
    const built = await gen.build([article], { target: 'hub', siteId: SITE_ID });
    const html = built.files.find((f) => f.path === `${PUBLIC_ID}/index.html`).content;
    return [...html.matchAll(/<a (?:class="bk-cover-link" )?href="([^"]+)" target="_blank" rel="nofollow sponsored noopener"/g)].map((m) => m[1]);
}

describe('公開ページの本のリンクの形 (生成器)', () => {
    it('公開先がハブの記事は、表紙と題名の2本のリンクを /go/<siteId>/<asin> で出す', async () => {
        expect(await bookLinkHrefs()).toEqual([`/go/${SITE_ID}/${ASIN}`, `/go/${SITE_ID}/${ASIN}`]);
    });
});
