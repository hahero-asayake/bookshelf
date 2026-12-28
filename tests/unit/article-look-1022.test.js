// イシュー#1022 (ハヘロ決裁 2026-12-28「２ウ」): 記事の見た目を Reads に合わせる。
// - 新しい記事の既定の配色は Reads と同じ顔 (reads-white: 地 #fff・字 #1c1c1a・差し色 深緑 #0b5c47)。
// - 今ある記事の色は変えない＝配色の無い記事・知らない値・旧 'white' は前からの既定 (aqua-white) に読む。
// - エディタのキャンバスとプレビュー (build の adNoticeAs) にも、公開した時と同じ条件で「広告」の1行が出る。
// 店 (PublishArticleStore) で作った記事を生成器 (PublishArticleGenerator.build) に通して、出た HTML の色と行を見る。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublishArticleStore, ARTICLE_COLOR_TOKENS } = globalThis;

const READS = { bg: '#ffffff', txt: '#1c1c1a', sub: '#5c5c57', line: '#e4e2dc', surface: '#f6f5f1', acc: '#0b5c47' };

function makeStorage() {
    const files = new Map();
    return {
        readJSON: async (p) => (files.has(p) ? JSON.parse(files.get(p)) : null),
        writeJSON: async (p, v) => { files.set(p, JSON.stringify(v)); },
        _files: files
    };
}

function makeState(affiliateId = '') {
    return {
        library: { books: [{ asin: 'X1', title: '星屑の観測所', authors: '霧島 透', productImage: '' }] },
        bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
        allBookshelf: { books: ['X1'] },
        bookshelfFiles: {},
        notes: { X1: { memo: '' } },
        privateSettings: { affiliateId, publicDisplayName: 'テスト' }
    };
}

function makeGen(state) {
    return new PublishArticleGenerator({ storage: { loadAll: async () => state, readBookMemo: async () => null } });
}

const bookBlocks = [{ id: 'b1', type: 'book', asin: 'X1', show: { shortMemo: false, longMemo: false } }];
const textBlocks = [{ id: 't1', type: 'text', markdown: '本文だけ' }];
const rootVars = (html) => {
    const m = html.match(/:root\{--bg:([^;]+);--surface:([^;]+);--txt:([^;]+);--sub:([^;]+);--line:([^;]+);--acc:([^;]+);/);
    return m ? { bg: m[1], surface: m[2], txt: m[3], sub: m[4], line: m[5], acc: m[6] } : null;
};
const pageOf = (r, id) => r.files.find(f => f.path === `${id}/index.html`).content;
const hasAdLine = (html) => html.includes('class="pub-ad-top"');

let store;
beforeEach(() => { store = new PublishArticleStore(makeStorage()); });

describe('新しい記事の既定の配色は Reads と同じ顔', () => {
    it('既定は reads-white で、値は Reads の頭の色と同じ', () => {
        expect(globalThis.ARTICLE_DEFAULT_COLOR).toBe('reads-white');
        const t = ARTICLE_COLOR_TOKENS['reads-white'];
        for (const k of Object.keys(READS)) expect(t[k], k).toBe(READS[k]);
        // イシュー#1040: 本体が出す選べる色はこの1つ。ほかの12色は公式のプラグインが足す (描く表は13のまま)
        expect(globalThis.ARTICLE_COLORS).toEqual(['reads-white']);
        expect(Object.keys(ARTICLE_COLOR_TOKENS)).toHaveLength(13);
    });

    it('配色を持たずに作った記事は reads-white で、生成した HTML の地・字・差し色が Reads と同じ', async () => {
        const a = await store.create({ title: '星屑の観測所を読んで', blocks: textBlocks });
        expect(a.theme.color).toBe('reads-white');
        const r = await makeGen(makeState()).build([{ ...a, publicId: 'p1' }], { target: 'hub', siteId: 's1', v2: true });
        const v = rootVars(pageOf(r, 'p1'));
        expect(v).toEqual({ bg: READS.bg, surface: READS.surface, txt: READS.txt, sub: READS.sub, line: READS.line, acc: READS.acc });
    });
});

describe('今ある記事の色は変えない', () => {
    it('旧い white は aqua-white のまま (前からの既定)', () => {
        expect(PublishArticleStore.normalizeTheme({ color: 'white' }).color).toBe('aqua-white');
    });

    it('知らない配色・配色の欠けた記事は aqua-white (新しい既定に落ちない)', () => {
        expect(PublishArticleStore.normalizeTheme({ color: 'nope' }).color).toBe('aqua-white');
        expect(PublishArticleStore.normalizeTheme({ layout: 'book-a-shelf-a' }).color).toBe('aqua-white');
        expect(PublishArticleGenerator.colorTokensCss('nope')).toBe(PublishArticleGenerator.colorTokensCss('aqua-white'));
    });

    it('保存先から読んだ12色の記事はそのままの色で出る (store の load → build)', async () => {
        const storage = makeStorage();
        const s1 = new PublishArticleStore(storage);
        const old = ['aqua-white', 'gold-comp', 'aqua-dark'];
        for (const [i, color] of old.entries()) await s1.create({ title: `記事${i}`, blocks: textBlocks, theme: { layout: 'book-a-shelf-a', color } });
        // 旧 white を持つ記事と、配色の欠けた記事も保存先に置いておく
        const saved = JSON.parse([...storage._files.values()].find(v => v.includes('記事0')));
        const list = saved.articles || saved;
        list.push({ ...list[0], id: 'art-old-white', slug: 'w', title: '旧白', theme: { layout: 'book-a-shelf-a', color: 'white' } });
        list.push({ ...list[0], id: 'art-no-color', slug: 'n', title: '色なし', theme: { layout: 'book-a-shelf-a' } });
        const key = [...storage._files.keys()].find(k => storage._files.get(k).includes('記事0'));
        storage._files.set(key, JSON.stringify(saved));

        const s2 = new PublishArticleStore(storage);
        const loaded = await s2.load();
        const byTitle = Object.fromEntries(loaded.map(a => [a.title, a]));
        const gen = makeGen(makeState());
        const expectColor = async (title, color) => {
            const a = { ...byTitle[title], publicId: `p-${color}-${title.length}` };
            const r = await gen.build([a], { target: 'hub', siteId: 's1', v2: true });
            expect(rootVars(pageOf(r, a.publicId)).bg, title).toBe(ARTICLE_COLOR_TOKENS[color].bg);
            expect(rootVars(pageOf(r, a.publicId)).acc, title).toBe(ARTICLE_COLOR_TOKENS[color].acc);
        };
        await expectColor('記事0', 'aqua-white');
        await expectColor('記事1', 'gold-comp');
        await expectColor('記事2', 'aqua-dark');
        await expectColor('旧白', 'aqua-white');
        await expectColor('色なし', 'aqua-white');
    });
});

describe('エディタのキャンバス・プレビュー (adNoticeAs) の「広告」の1行は公開した時と同じ条件', () => {
    // 公開 (exporter) が渡す opts と、エディタが渡す opts (target は渡さず adNoticeAs だけ) の組
    const cases = [
        { name: 'ハブ・Free・本あり', blocks: bookBlocks, ctx: { target: 'hub', siteId: 's1', allowAdTagNone: false } },
        { name: 'ハブ・Free・本あり・付けない (Free では効かない)', blocks: bookBlocks, adTag: 'none', ctx: { target: 'hub', siteId: 's1', allowAdTagNone: false } },
        { name: 'ハブ・Plus・付けない', blocks: bookBlocks, adTag: 'none', ctx: { target: 'hub', siteId: 's1', allowAdTagNone: true } },
        { name: 'ハブ・本なし', blocks: textBlocks, ctx: { target: 'hub', siteId: 's1', allowAdTagNone: false } },
        { name: 'GitHub・自分のタグなし', blocks: bookBlocks, aff: '', ctx: { target: 'github', siteId: '', allowAdTagNone: true } },
        { name: 'GitHub・自分のタグあり', blocks: bookBlocks, aff: 'own-22', ctx: { target: 'github', siteId: '', allowAdTagNone: true } }
    ];
    for (const c of cases) {
        it(c.name, async () => {
            const gen = makeGen(makeState(c.aff || ''));
            const art = { id: 'a1', slug: 's', publicId: 'p1', title: 't', tags: [], blocks: c.blocks, theme: { layout: 'book-a-shelf-a', color: 'reads-white' }, published: true, ...(c.adTag ? { adTag: c.adTag } : {}) };
            const pushed = pageOf(await gen.build([art], { target: c.ctx.target, siteId: c.ctx.siteId, allowAdTagNone: c.ctx.allowAdTagNone }), 'p1');
            const editor = pageOf(await gen.build([{ ...art, publicId: 'preview' }], { markBlocks: true, adNoticeAs: c.ctx }), 'preview');
            expect(hasAdLine(editor)).toBe(hasAdLine(pushed));
        });
    }

    it('ハブ・Free・本ありの記事は、エディタにも1行が出る (前は出なかった)', async () => {
        const gen = makeGen(makeState(''));
        const art = { id: 'a1', slug: 's', publicId: 'preview', title: 't', tags: [], blocks: bookBlocks, theme: { layout: 'book-a-shelf-a', color: 'reads-white' }, published: true };
        expect(hasAdLine(pageOf(await gen.build([art], { markBlocks: true }), 'preview'))).toBe(false);
        expect(hasAdLine(pageOf(await gen.build([art], { markBlocks: true, adNoticeAs: { target: 'hub', siteId: 's1', allowAdTagNone: false } }), 'preview'))).toBe(true);
    });
});
