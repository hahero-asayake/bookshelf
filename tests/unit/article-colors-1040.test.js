// イシュー#1040: 記事の12色を選ぶ口を本体から公式のプラグインへ出した後も、今ある記事の色が変わらない保険。
// tests/fixtures/article-colors-1040.json は切り出す前の値の控え。赤になったら、今ある記事の色が変わる変更をしている。
// (1)〜(4) はプラグインの口を1つも呼ばない＝プラグインが読まれていない姿で見る。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-article-generator.js');
await import('../../js/publish-ogp-image.js');
await import('../../js/plugin-api.js');
await import('../../js/plugin-loader.js');
globalThis.VirtualBookshelf = class {};
await import('../../js/screens/article-editor.js');
const { PublishArticleStore, PublishArticleGenerator, PublishOgpImage, ARTICLE_COLOR_TOKENS, ARTICLE_COLORS, ARTICLE_LEGACY_COLORS, BookshelfPluginAPI, BookshelfPluginLoader, VirtualBookshelf } = globalThis;

const BEFORE = JSON.parse(readFileSync('tests/fixtures/article-colors-1040.json', 'utf-8'));
const LEGACY = BEFORE.keys.filter(k => k !== 'reads-white');
const LABEL = Object.fromEntries(BEFORE.list.map(x => [x.id, x.label]));
const ARTICLES = 'private/publish/articles.json';

function makeStorage() {
    const files = new Map();
    return {
        files,
        readJSON: async (p) => (files.has(p) ? JSON.parse(files.get(p)) : null),
        writeJSON: async (p, v) => { files.set(p, JSON.stringify(v)); }
    };
}

async function buildPage(theme) {
    const state = {
        library: { books: [{ asin: 'X1', title: '星屑の観測所', authors: '霧島 透', productImage: '' }] },
        bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
        allBookshelf: { books: ['X1'] }, bookshelfFiles: {}, notes: { X1: { memo: '静かな夜の描写がいい。' } },
        privateSettings: { affiliateId: '', publicDisplayName: 'テスト' }
    };
    const gen = new PublishArticleGenerator({ storage: { loadAll: async () => state, readBookMemo: async () => null } });
    const blocks = PublishArticleStore.normalizeBlocks([{ id: 't1', type: 'text', markdown: '本文' }, { id: 'b1', type: 'book', asin: 'X1', show: { shortMemo: true } }]);
    const a = { id: 'art1', slug: 's', publicId: 'AAAAAAAAAA', title: '星屑の観測所を読んで', tags: ['架空の本'], blocks, theme, published: true, createdAt: 1, updatedAt: 1 };
    const r = await gen.build([a], { target: 'hub', siteId: 's1', v2: true, siteBaseUrl: 'https://example.test/p/' });
    const html = r.files.find(f => f.path === 'AAAAAAAAAA/index.html').content;
    return { dataColor: (html.match(/<html[^>]*data-color="([^"]*)"/) || [])[1] ?? null, root: (html.match(/:root\{[^}]*\}/) || [])[0] ?? null };
}

describe('(1) 描いた色は切り出す前と同じ', () => {
    it.each(BEFORE.keys)('%s: CSS・記事ページ・OGP の絵', async (color) => {
        const b = BEFORE.colors[color];
        expect(PublishArticleGenerator.colorTokensCss(color)).toBe(b.css);
        expect(await buildPage({ layout: 'book-a-shelf-a', color })).toEqual(b.page);
        expect(PublishOgpImage._colors({ color })).toEqual(b.ogp);
    });

    it.each(Object.keys(BEFORE.others))('欠け・知らない鍵・旧10色 (%s) の落ち先', async (name) => {
        const color = name === '(欠け)' ? undefined : name;
        const b = BEFORE.others[name];
        expect(await buildPage({ layout: 'book-a-shelf-a', color })).toEqual(b.page);
        expect(PublishOgpImage._colors({ color })).toEqual(b.ogp);
    });
});

describe('(2) normalizeTheme が受け付ける鍵は切り出す前と同じ', () => {
    it.each(BEFORE.keys)('%s はそのまま', (color) => {
        expect(PublishArticleStore.normalizeTheme({ layout: 'book-a-shelf-a', color }).color).toBe(color);
    });

    it('欠け・知らない鍵・旧10色の読み替えも同じ', () => {
        for (const [name, b] of Object.entries(BEFORE.others)) {
            expect(PublishArticleStore.normalizeTheme({ color: name === '(欠け)' ? undefined : name }).color, name).toBe(b.normalized);
        }
    });
});

describe('(3) 題だけ直して保存しても、保存先の記事の色は変わらない', () => {
    it.each(LEGACY)('%s', async (color) => {
        const storage = makeStorage();
        // 前の版が書いた記事が保存先に在る
        const first = new PublishArticleStore(storage);
        const { id } = await first.create({ title: '前の題', theme: { layout: 'book-c-shelf-c', color: 'aqua-white' } });
        const data = JSON.parse(storage.files.get(ARTICLES));
        data.articles.find(a => a.id === id).theme.color = color;
        storage.files.set(ARTICLES, JSON.stringify(data));

        // 新しい版で読んで、題だけ直す (theme を渡さない道と、エディタのように読んだ theme を渡し直す道)
        const store = new PublishArticleStore(storage);
        await store.load();
        await store.update(id, { title: '直した題' });
        const saved = () => JSON.parse(storage.files.get(ARTICLES)).articles.find(a => a.id === id);
        expect(saved().title).toBe('直した題');
        expect(saved().theme).toEqual({ layout: 'book-c-shelf-c', color });
        await store.update(id, { title: 'もう一度', theme: store.get(id).theme });
        expect(saved().title).toBe('もう一度');
        expect(saved().theme).toEqual({ layout: 'book-c-shelf-c', color });
    });
});

describe('(4) 選べる色と描ける色の集合', () => {
    it('本体が出す選べる色は reads-white の1つ・12色の並びは前と同じ', () => {
        expect(ARTICLE_COLORS).toEqual(['reads-white']);
        expect(ARTICLE_LEGACY_COLORS).toEqual(LEGACY);
    });

    it('受け付ける色の集合＝描ける色の表の鍵の集合', () => {
        expect(Object.keys(ARTICLE_COLOR_TOKENS)).toEqual(BEFORE.keys);
        expect(Object.keys(ARTICLE_COLOR_TOKENS).filter(k => !PublishArticleStore.isKnownColor(k))).toEqual([]);
        expect([...ARTICLE_COLORS, ...ARTICLE_LEGACY_COLORS].sort()).toEqual([...BEFORE.keys].sort());
        for (const id of ['white', 'nope', '', undefined]) expect(PublishArticleStore.isKnownColor(id)).toBe(false);
    });
});

describe('(5) 見た目のシート', () => {
    let api, ed;
    const sheet = () => [...document.querySelectorAll('#art-look-sheet-body [data-look-kind="color"]')].map(el => ({
        id: el.dataset.lookId, on: el.getAttribute('aria-checked') === 'true', note: el.querySelector('small')?.textContent || ''
    }));
    const ids = () => sheet().map(x => x.id);
    const current = () => sheet().filter(x => x.on).map(x => x.id);
    const hint = () => document.querySelector('#art-look-sheet-body .art-lk-hint')?.textContent || '';
    const press = (id) => document.querySelector(`#art-look-sheet-body [data-look-id="${id}"]`).click();
    const openWith = (color) => {
        ed._artDraft = { title: 't', blocks: [], theme: { layout: 'book-a-shelf-a', color } };
        ed._artKeptColors = new Set();
        ed._artRenderLookSheet();
    };

    beforeEach(() => {
        document.body.innerHTML = '<div id="art-look-sheet-body"></div>';
        api = new BookshelfPluginAPI({ books: [], userData: { settings: {}, notes: {} } });
        window.bookshelfAPI = api;
        ed = new VirtualBookshelf();
        ed._artScheduleSave = () => {};
        ed._artRenderBlocks = () => {};
    });

    it('プラグインが無い時: 選べるのは Reads の色だけ・ほかの色の選び方が1行出る', () => {
        openWith('reads-white');
        expect(sheet()).toEqual([{ id: 'reads-white', on: true, note: '' }]);
        expect(hint()).toContain('記事の配色');
    });

    it.each(LEGACY)('プラグインが無い時: %s の記事は、その色の行が残って選ばれている', (color) => {
        openWith(color);
        expect(sheet()).toEqual([{ id: 'reads-white', on: false, note: '' }, { id: color, on: true, note: 'この記事で使っていた色' }]);
        expect(document.querySelector(`[data-look-id="${color}"]`).textContent).toContain(LABEL[color]);
    });

    it('Reads の色へ変えた後も元の色の行が残り、押すと戻る', () => {
        openWith('gold-comp');
        press('reads-white');
        expect(ed._artDraft.theme.color).toBe('reads-white');
        expect(ids()).toEqual(['reads-white', 'gold-comp']);
        expect(current()).toEqual(['reads-white']);
        press('gold-comp');
        expect(ed._artDraft.theme.color).toBe('gold-comp');
        expect(current()).toEqual(['gold-comp']);
    });

    it('公式のプラグインが12色を足した時: 切り出す前と同じ並び・名前・札で、残した行も案内も出ない', () => {
        const official = api.forPlugin(BookshelfPluginLoader.STANDARD_PLUGIN_IDS[0]);
        for (const id of LEGACY) expect(official.registerArticleColor({ id, label: `別名${id}` }), id).toBeTruthy();
        openWith('rose-dark');
        expect(ed._artThemeItems('color').map(({ id, label, provider, selectable }) => ({ id, label, provider, selectable }))).toEqual(BEFORE.list);
        expect(ed._artThemeItems('color').some(x => x.plugin)).toBe(false);
        expect(ids()).toEqual(BEFORE.keys);
        expect(current()).toEqual(['rose-dark']);
        expect(sheet().every(x => !x.note)).toBe(true);
        expect(hint()).toBe('');
        press('lime-comp');
        expect(ed._artDraft.theme.color).toBe('lime-comp');
    });

    it('一部の色だけ足された時 (古い版): 足りない今の色だけが末尾に残る', () => {
        const official = api.forPlugin(BookshelfPluginLoader.STANDARD_PLUGIN_IDS[0]);
        official.registerArticleColor({ id: 'gold-dark', label: '金・黒地' });
        openWith('rose-dark');
        expect(ids()).toEqual(['reads-white', 'gold-dark', 'rose-dark']);
        expect(hint()).toBe('');
    });

    it('本体が描けない色とレイアウトは、前と同じく一覧に出るが選べない・公式でないプラグインの札は id', () => {
        const other = api.forPlugin('someone-else');
        other.registerArticleColor({ id: 'my-color', label: '自作の色' });
        other.registerArticleColor({ id: 'gold-dark', label: '別の名前' });
        other.registerArticleLayout({ id: 'my-layout', label: '自作の形' });
        expect(other.registerArticleColor({ id: 'reads-white', label: '上書き' })).toBeNull();
        openWith('reads-white');
        const items = ed._artThemeItems('color');
        expect(items.find(x => x.id === 'my-color')).toMatchObject({ selectable: false, plugin: true, provider: 'someone-else', label: '自作の色' });
        expect(items.find(x => x.id === 'gold-dark')).toMatchObject({ selectable: true, plugin: true, provider: 'someone-else', label: LABEL['gold-dark'] });
        expect(ed._artThemeItems('layout').find(x => x.id === 'my-layout').selectable).toBe(false);
        expect(ids()).toEqual(['reads-white', 'gold-dark']);
    });
});
