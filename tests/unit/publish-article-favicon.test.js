// 記事のページのタブの絵 (イシュー#1019): 生成器が焼く <link rel="icon"> が Reads の印
// (白っぽい地・朝日・深緑の R と目と地面・イシュー#1042 → #1068) であること。
// 生成器の出力 (build() が返す記事の index.html) を読んで確かめる＝FAVICON を直に見るだけで済ませない。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator } = globalThis;

const STATE = {
    library: { books: [{ asin: 'M1', title: '漫画1', authors: '作者A', productImage: 'http://img/M1.jpg' }] },
    bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
    allBookshelf: { books: ['M1'] },
    bookshelfFiles: {},
    notes: { M1: { memo: '短文メモ' } },
    privateSettings: { publicDisplayName: 'tester' }
};

const ARTICLE = {
    id: 'art1', slug: 'my-article', publicId: 'pub-fav01', title: '記事の題',
    tags: [], blocks: [{ id: 'b1', type: 'text', markdown: '本文。' }, { id: 'b2', type: 'book', asin: 'M1', show: { shortMemo: true } }],
    theme: { layout: 'book-a-shelf-a', color: 'aqua-white' },
    published: true, createdAt: 1, updatedAt: 2, lastBuiltAt: null
};

async function articleHtml(opts) {
    const gen = new PublishArticleGenerator({ storage: { loadAll: async () => STATE, readBookMemo: async () => null } });
    const r = await gen.build([ARTICLE], opts);
    const f = r.files.find((x) => x.path.endsWith('index.html') && x.content.includes('記事の題'));
    expect(f, '記事の index.html が出力にある').toBeTruthy();
    return f.content;
}

function iconSvg(html) {
    const head = html.slice(0, html.indexOf('</head>'));
    const links = head.match(/<link rel="icon"[^>]*>/g) || [];
    expect(links.length, 'head の icon の link はちょうど1つ').toBe(1);
    const href = links[0].match(/href="([^"]*)"/)[1];
    expect(href.startsWith('data:image/svg+xml,')).toBe(true);
    return decodeURIComponent(href.slice('data:image/svg+xml,'.length));
}

// 引用符の種類と末尾の改行だけをそろえる (data URI の中は ' ・ファイルは " のことがある)
const normalizeSvg = (svg) => svg.replace(/"/g, "'").trim();
const ICON_FILE = join(dirname(fileURLToPath(import.meta.url)), '../../icons/reads-favicon.svg');

describe.each([
    ['今の道', {}],
    ['push の道 (v2)', { v2: true }]
])('記事のタブの絵 (%s)', (_label, opts) => {
    it('Reads の印＝白っぽい地・朝日・深緑の R の path と目で、字 (<text>) を含まない', async () => {
        const svg = iconSvg(await articleHtml(opts));
        expect(svg).toMatch(/^<svg [^>]*viewBox='0 0 32 32'/);
        expect(svg).not.toMatch(/<text/i);
        expect(svg, '地').toMatch(/<path fill='#f6f5f1' d='M/);
        expect(svg, '朝日の色の上').toContain("stop-color='#ef8439'");
        expect(svg, '朝日の色の下').toContain("stop-color='#e0602c'");
        expect(svg, '朝日の path').toMatch(/<path fill='url\(#s\)' d='M/);
        expect(svg, 'R の path (字の始まり)').toMatch(/<path fill='#0b5c47' d='M4 5\.96L/);
        const eyes = svg.match(/<circle[^>]*>/g) || [];
        expect(eyes.length, '目の円はちょうど1つ').toBe(1);
        expect(eyes[0], '目の色').toContain("fill='#0b5c47'");
    });

    it('前の印 (深緑の板に白い R だけ・朝焼けの旧い絵・目が無く朝日の薄い絵) に戻っていない', async () => {
        const svg = iconSvg(await articleHtml(opts));
        expect(svg).not.toMatch(/<path fill='#fff'/);
        expect(svg).not.toMatch(/<rect(?=[^>]*width='32')(?=[^>]*height='32')(?=[^>]*fill='#0b5c47')/);
        expect(svg).not.toContain('#2d2638');
        expect(svg).not.toContain('#ff9e7d');
        expect(svg).not.toContain('#ffbb76');
        expect(svg).not.toContain('#ffa57a');
    });

    it('icons/reads-favicon.svg と同じ絵', async () => {
        const svg = iconSvg(await articleHtml(opts));
        expect(normalizeSvg(svg)).toBe(normalizeSvg(readFileSync(ICON_FILE, 'utf8')));
    });
});
