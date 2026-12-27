// PublishArticleStore の CRUD / ブロック正規化 / 配置単位レコード / タグ正規化 / テーマ2軸 / 旧pages.json移行
// (S1 記事モデル, ADR-058・09_公開システム設計 §11)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

await import('../../js/publish-article-store.js');
const PublishArticleStore = globalThis.PublishArticleStore;

// メモリ上の storage モック ({readJSON, writeJSON})
function makeStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
        _dump: () => Object.fromEntries(store),
        async readJSON(path) { return store.has(path) ? store.get(path) : null; },
        async writeJSON(path, data) { store.set(path, JSON.parse(JSON.stringify(data))); }
    };
}

let storage, as;
beforeEach(async () => {
    storage = makeStorage();
    as = new PublishArticleStore(storage);
    await as.load();
});

describe('create / load 往復', () => {
    it('作成→永続化→新インスタンスで読み戻し一致', async () => {
        const a = await as.create({ title: '私を構成する10冊' });
        expect(a.id).toBeTruthy();
        expect(a.slug).toBe('私を構成する10冊');
        expect(a.publicId).toBeNull(); // 未公開のうちは未発番 (S6・ADR-076)
        expect(a.blocks).toEqual([]);
        expect(a.tags).toEqual([]);
        expect(a.theme).toEqual({ layout: 'book-a-shelf-a', color: globalThis.ARTICLE_DEFAULT_COLOR }); // 既定テーマ (イシュー#257で確定12案に総入れ替え)

        const as2 = new PublishArticleStore(storage);
        const articles = await as2.load();
        expect(articles).toHaveLength(1);
        expect(articles[0].title).toBe('私を構成する10冊');
    });

    it('slug の空白/記号は - に畳む', () => {
        expect(PublishArticleStore.slugify('  My Books!! 2024 ')).toBe('my-books-2024');
        expect(PublishArticleStore.slugify('')).toBe('article');
    });

    it('同名タイトルは -2, -3 と連番', async () => {
        const a = await as.create({ title: 'おすすめ' });
        const b = await as.create({ title: 'おすすめ' });
        const c = await as.create({ title: 'おすすめ' });
        expect(a.slug).toBe('おすすめ');
        expect(b.slug).toBe('おすすめ-2');
        expect(c.slug).toBe('おすすめ-3');
    });
});

// イシュー#142: リモートPUTのデバウンス化のため、メモリ反映のみ (persist:false) を公開メソッド
// 経由 (create/update) で検証する。writeJSON が呼ばれないこと・hasUnsavedChanges/retryPersist で
// 後から確実にリモートへ反映できることを確認する。
describe('persist:false (メモリ反映のみ、イシュー#142)', () => {
    it('create({persist:false}) は writeJSON を呼ばずメモリにだけ積む', async () => {
        const writeSpy = vi.spyOn(storage, 'writeJSON');
        const a = await as.create({ title: '下書き中の記事' }, { persist: false });
        expect(writeSpy).not.toHaveBeenCalled();
        expect(as.hasUnsavedChanges()).toBe(true);
        expect(as.get(a.id).title).toBe('下書き中の記事');
    });

    it('update({persist:false}) は writeJSON を呼ばずメモリだけ更新する', async () => {
        const a = await as.create({ title: '元タイトル' });
        const writeSpy = vi.spyOn(storage, 'writeJSON');
        await as.update(a.id, { title: '編集中タイトル' }, { persist: false });
        expect(writeSpy).not.toHaveBeenCalled();
        expect(as.hasUnsavedChanges()).toBe(true);
        expect(as.get(a.id).title).toBe('編集中タイトル');
    });

    it('retryPersist() で後からリモートへ反映でき、hasUnsavedChanges が false に戻る', async () => {
        const a = await as.create({ title: '元' }, { persist: false });
        await as.update(a.id, { title: '確定タイトル' }, { persist: false });
        expect(as.hasUnsavedChanges()).toBe(true);

        await as.retryPersist();
        expect(as.hasUnsavedChanges()).toBe(false);

        const as2 = new PublishArticleStore(storage);
        const articles = await as2.load();
        expect(articles.find(x => x.id === a.id).title).toBe('確定タイトル');
    });

    it('persist オプション省略時は従来どおり即座に writeJSON される (後方互換)', async () => {
        const writeSpy = vi.spyOn(storage, 'writeJSON');
        await as.create({ title: '即時保存' });
        expect(writeSpy).toHaveBeenCalledTimes(1);
    });
});

describe('update / remove / duplicate / published', () => {
    it('update でタイトル・タグ・テーマを差し替え', async () => {
        const a = await as.create({ title: 'x' });
        await as.update(a.id, { title: '新題', tags: ['SF', 'おすすめ'], theme: { layout: 'book-c-shelf-c', color: 'lime-dark' } });
        const got = as.get(a.id);
        expect(got.title).toBe('新題');
        expect(got.tags).toEqual(['SF', 'おすすめ']);
        expect(got.theme).toEqual({ layout: 'book-c-shelf-c', color: 'lime-dark' });
    });

    it('remove で消える', async () => {
        const a = await as.create({ title: 'x' });
        expect(await as.remove(a.id)).toBe(true);
        expect(as.articles()).toHaveLength(0);
    });

    it('duplicate は内容を引き継ぎ別 id・別 slug・未公開で始まる', async () => {
        const a = await as.create({ title: '元', tags: ['SF'], published: true });
        const dup = await as.duplicate(a.id);
        expect(dup.id).not.toBe(a.id);
        expect(dup.slug).not.toBe(a.slug);
        expect(dup.tags).toEqual(['SF']);
        expect(dup.published).toBe(false); // 公開状態は引き継がない (旧 PublishPageStore と同じ規約)
        expect(as.articles()).toHaveLength(2);
    });

    it('published は既定 false・update で切替', async () => {
        const a = await as.create({ title: 'x' });
        expect(a.published).toBe(false);
        await as.update(a.id, { published: true });
        expect(as.get(a.id).published).toBe(true);
    });
});

describe('ブロック列は文章/本/本棚の3種のみ (§11.2)', () => {
    it('未知の type は捨てる', async () => {
        const a = await as.create({
            title: 'x',
            blocks: [
                { type: 'text', markdown: '# 導入' },
                { type: 'image', url: 'x.png' }, // 未対応ブロック種 (今回のMVP範囲外)
                { type: 'book', asin: 'B001' }
            ]
        });
        expect(a.blocks.map(b => b.type)).toEqual(['text', 'book']);
    });

    it('本ブロックは asin が無ければ捨てる', async () => {
        const a = await as.create({ title: 'x', blocks: [{ type: 'book' }, { type: 'book', asin: 'B001' }] });
        expect(a.blocks).toHaveLength(1);
        expect(a.blocks[0].asin).toBe('B001');
    });

    it('本ブロックは単一配置なのでブロック自身が show を持つ', async () => {
        const a = await as.create({ title: 'x', blocks: [{ type: 'book', asin: 'B001', show: { shortMemo: true, longMemo: false } }] });
        expect(a.blocks[0].show).toEqual({ shortMemo: true, longMemo: false, rating: false });
    });

    it('全ブロックに id が補完される', async () => {
        const a = await as.create({ title: 'x', blocks: [{ type: 'text', markdown: 'x' }] });
        expect(a.blocks[0].id).toBeTruthy();
    });
});

describe('本棚ブロックの配置単位レコード (多重集合・追補1)', () => {
    it('同じ asin を1記事内に何度でも配置できる', async () => {
        const a = await as.create({
            title: 'x',
            blocks: [{
                type: 'shelf', shelfId: 'shelf-a',
                items: [
                    { asin: 'B001', show: { shortMemo: false, longMemo: false } },
                    { asin: 'B001', show: { shortMemo: true, longMemo: true } } // 同一本を2回配置 (longMemo は配置では保存されない・イシュー#238)
                ]
            }]
        });
        const items = a.blocks[0].items;
        expect(items).toHaveLength(2);
        expect(items[0].asin).toBe('B001');
        expect(items[1].asin).toBe('B001');
        // 表示設定の持ち主は「本」ではなく「配置」= 同じ本でも配置ごとに独立して on/off できる
        expect(items[0].show).toEqual({ shortMemo: false, rating: false });
        expect(items[1].show).toEqual({ shortMemo: true, rating: false });
    });

    it('各配置は {id, blockId, asin, order, show} を持ち、blockId は親ブロックを指す', async () => {
        const a = await as.create({
            title: 'x',
            blocks: [{ type: 'shelf', shelfId: 'shelf-a', items: [{ asin: 'B001' }, { asin: 'B002' }] }]
        });
        const block = a.blocks[0];
        for (const item of block.items) {
            expect(item.id).toBeTruthy();
            expect(item.blockId).toBe(block.id);
            expect(item.asin).toBeTruthy();
            expect(typeof item.order).toBe('number');
            expect(item.show).toEqual({ shortMemo: false, rating: false });
        }
    });

    // イシュー#238: 本棚ブロックでは長文メモを選べない (count/card レイアウトで .bk-memo と .bk-detail が
    // 同じ grid-area:memo に重なる問題の解消)。配置の show に longMemo キー自体を持たせない。
    it('配置の show は longMemo を保存しない (入力に true があっても落ちる)・本ブロックは保持する (ADR-006)', async () => {
        const a = await as.create({
            title: 'x',
            blocks: [
                { type: 'shelf', shelfId: 'shelf-a', items: [{ asin: 'B001', show: { shortMemo: true, longMemo: true, rating: true } }] },
                { type: 'book', asin: 'B002', show: { shortMemo: true, longMemo: true, rating: true } }
            ]
        });
        const [shelfBlock, bookBlock] = a.blocks;
        expect(shelfBlock.items[0].show).toEqual({ shortMemo: true, rating: true });
        expect('longMemo' in shelfBlock.items[0].show).toBe(false);
        expect(bookBlock.show).toEqual({ shortMemo: true, longMemo: true, rating: true });
    });

    it('shelfId 未指定/null の本棚ブロックも例外にならず null のまま保存される (後方互換・イシュー#155)', async () => {
        const a = await as.create({ title: 'x', blocks: [{ type: 'shelf', items: [] }] });
        expect(a.blocks[0].shelfId).toBeNull();
        const reloaded = as.get(a.id);
        expect(reloaded.blocks[0].shelfId).toBeNull();
    });

    it('order を明示指定すれば維持し、未指定は配列順で補完する', async () => {
        const a = await as.create({
            title: 'x',
            blocks: [{ type: 'shelf', items: [{ asin: 'B001', order: 5 }, { asin: 'B002' }] }]
        });
        expect(a.blocks[0].items[0].order).toBe(5);
        expect(a.blocks[0].items[1].order).toBe(1);
    });

    it('asin の無い配置は捨てる', async () => {
        const a = await as.create({ title: 'x', blocks: [{ type: 'shelf', items: [{}, { asin: 'B001' }] }] });
        expect(a.blocks[0].items).toHaveLength(1);
    });
});

describe('配置の addedAt は保存を通っても消えない (イシュー#230 回帰)', () => {
    it('update(blocks) の往復で addedAt が残り、密度・畳み (撤去済みのUI状態) は保存されない', async () => {
        const a = await as.create({ title: 'x', blocks: [] });
        const updated = await as.update(a.id, {
            blocks: [{ type: 'shelf', shelfId: 'shelf-a', density: 'card', collapsed: true,
                items: [{ asin: 'B001', addedAt: 1700000000000 }, { asin: 'B002' }] }]
        });
        const b = updated.blocks[0];
        expect(b.items[0].addedAt).toBe(1700000000000);
        expect('addedAt' in b.items[1]).toBe(false);
        expect(b.density).toBeUndefined();
        expect(b.collapsed).toBeUndefined();
        const again = new PublishArticleStore(storage);
        await again.load();
        expect(again.get(a.id).blocks[0].items[0].addedAt).toBe(1700000000000);
    });
});

describe('タグ (自由入力 + 正規化キー, §11.6)', () => {
    it('normalizeTagKey は小文字化 + 全角半角統一で同一視する', () => {
        expect(PublishArticleStore.normalizeTagKey('SF')).toBe(PublishArticleStore.normalizeTagKey('sf'));
        expect(PublishArticleStore.normalizeTagKey('SF')).toBe(PublishArticleStore.normalizeTagKey('ＳＦ'));
    });

    it('allTags は正規化キーで集約し、表示は初出表記・使用数つきを返す', async () => {
        await as.create({ title: 'a', tags: ['SF'] });
        await as.create({ title: 'b', tags: ['sf', 'ミステリ'] });
        await as.create({ title: 'c', tags: ['ＳＦ'] });
        const tags = as.allTags();
        const sf = tags.find(t => t.key === PublishArticleStore.normalizeTagKey('SF'));
        expect(sf.label).toBe('SF'); // 初出表記 (最初に作られた記事の表記)
        expect(sf.count).toBe(3);
        const mystery = tags.find(t => t.label === 'ミステリ');
        expect(mystery.count).toBe(1);
    });
});

describe('テーマ = レイアウト × 配色の直交2軸 (§11.3・イシュー#257で確定12案(金/水色/ライム/ローズ×ダーク/白地/補色地)に総入れ替え)', () => {
    it('不正なレイアウト/配色値は既定にフォールバックする', async () => {
        const a = await as.create({ title: 'x', theme: { layout: 'nope', color: 'invisible' } });
        // イシュー#1022: 不正な配色値は前からの既定 (aqua-white) に読む＝新しい記事の既定 (reads-white) とは別
        expect(a.theme).toEqual({ layout: 'book-a-shelf-a', color: globalThis.ARTICLE_FALLBACK_COLOR });
    });

    it('レイアウト3テンプレ・配色12案の全組み合わせを受理する', async () => {
        for (const layout of ARTICLE_LAYOUTS_TEST) {
            for (const color of ARTICLE_COLORS_TEST) {
                const t = PublishArticleStore.normalizeTheme({ layout, color });
                expect(t).toEqual({ layout, color });
            }
        }
    });
});
const ARTICLE_LAYOUTS_TEST = ['book-a-shelf-a', 'book-c-shelf-c', 'book-c-shelf-d'];
const ARTICLE_COLORS_TEST = [
    'gold-dark', 'gold-white', 'gold-comp',
    'aqua-dark', 'aqua-white', 'aqua-comp',
    'lime-dark', 'lime-white', 'lime-comp',
    'rose-dark', 'rose-white', 'rose-comp'
];

// 旧レイアウト値(wall/count/card)は未公開アプリのため移行コードを書かない(ADR-006)が、normalizeTheme()が
// 読み込み時に見た目の近い新値へ読み替える(②承認2026-09-29 C-1案)。経路を通す形(create/update→保存値)で固定する。
describe('旧レイアウト値 wall/count/card の読み替え (イシュー#251)', () => {
    it('normalizeTheme は card→book-a-shelf-a・count→book-c-shelf-d・wall→book-c-shelf-c に読み替える', () => {
        expect(PublishArticleStore.normalizeTheme({ layout: 'card', color: 'aqua-white' })).toEqual({ layout: 'book-a-shelf-a', color: 'aqua-white' });
        expect(PublishArticleStore.normalizeTheme({ layout: 'count', color: 'aqua-white' })).toEqual({ layout: 'book-c-shelf-d', color: 'aqua-white' });
        expect(PublishArticleStore.normalizeTheme({ layout: 'wall', color: 'aqua-white' })).toEqual({ layout: 'book-c-shelf-c', color: 'aqua-white' });
    });

    it('create/update に旧値を渡しても、保存される記事のthemeは新3テンプレへ読み替えられる', async () => {
        const a = await as.create({ title: 'x', theme: { layout: 'count', color: 'aqua-white' } });
        expect(a.theme).toEqual({ layout: 'book-c-shelf-d', color: 'aqua-white' });

        const updated = await as.update(a.id, { theme: { layout: 'wall', color: 'lime-white' } });
        expect(updated.theme).toEqual({ layout: 'book-c-shelf-c', color: 'lime-white' });
    });
});

// 旧10色(red〜white)は未公開アプリのため移行コードを書かない(ADR-006)が、normalizeTheme()が読み込み時に
// 色相の近い新12色へ読み替える(②承認2026-09-29)。経路を通す形(create/update→保存値)で固定する。
describe('旧配色値 red〜white の読み替え (イシュー#257)', () => {
    it('normalizeTheme は色相の近さで新12色へ読み替える (purple→gold-comp・black→aqua-dark・white→既定色 を含む)', () => {
        const cases = {
            red: 'rose-white', pink: 'rose-white',
            orange: 'gold-white', yellow: 'gold-white', brown: 'gold-white',
            purple: 'gold-comp',
            green: 'lime-white',
            blue: 'aqua-white',
            black: 'aqua-dark',
            white: globalThis.ARTICLE_FALLBACK_COLOR   // イシュー#1022: 旧既定を保つ＝aqua-white のまま
        };
        for (const [oldColor, newColor] of Object.entries(cases)) {
            expect(PublishArticleStore.normalizeTheme({ layout: 'book-a-shelf-a', color: oldColor }), oldColor)
                .toEqual({ layout: 'book-a-shelf-a', color: newColor });
        }
    });

    it('create/update に旧値を渡しても、保存される記事のthemeは新12色へ読み替えられる', async () => {
        const a = await as.create({ title: 'x', theme: { layout: 'book-a-shelf-a', color: 'blue' } });
        expect(a.theme).toEqual({ layout: 'book-a-shelf-a', color: 'aqua-white' });

        const updated = await as.update(a.id, { theme: { layout: 'book-a-shelf-a', color: 'green' } });
        expect(updated.theme).toEqual({ layout: 'book-a-shelf-a', color: 'lime-white' });
    });
});

describe('読込失敗と未作成の区別 (例外の握り潰し防止)', () => {
    function makeFailingStorage({ failRead = false, failWrite = false } = {}) {
        const store = new Map();
        return {
            async readJSON(path) {
                if (failRead) throw new Error('network error');
                return store.has(path) ? store.get(path) : null;
            },
            async writeJSON(path, data) {
                if (failWrite) throw new Error('write failed');
                store.set(path, JSON.parse(JSON.stringify(data)));
            }
        };
    }

    it('readJSON が例外を投げたら load() は握り潰さず reject する', async () => {
        const failing = makeFailingStorage({ failRead: true });
        const fresh = new PublishArticleStore(failing);
        await expect(fresh.load()).rejects.toThrow('network error');
        expect(fresh.lastLoadError).toBeInstanceOf(Error);
    });

    it('readJSON が null (未作成) なら例外にせず空配列で解決する', async () => {
        const fresh = new PublishArticleStore(makeStorage());
        await expect(fresh.load()).resolves.toEqual([]);
        expect(fresh.lastLoadError).toBeNull();
    });

    it('load() で読込に失敗したら create() はその失敗をそのまま伝える (_ensure() が毎回再試行するため)', async () => {
        const failing = makeFailingStorage({ failRead: true });
        const fresh = new PublishArticleStore(failing);
        await expect(fresh.create({ title: 'x' })).rejects.toThrow('network error');
        expect(fresh.lastLoadError).toBeInstanceOf(Error);
    });

    it('未ロードのまま _persist() を直接呼ぶと空リストで上書きせず拒否する (不変条件そのものの確認)', async () => {
        const fresh = new PublishArticleStore(makeStorage());
        await expect(fresh._persist()).rejects.toThrow(/未読込/);
    });

    it('writeJSON が失敗したら update() が reject し、lastPersistError / hasUnsavedChanges が立つ', async () => {
        const failing = makeFailingStorage();
        const fresh = new PublishArticleStore(failing);
        await fresh.load();
        const a = await fresh.create({ title: 'x' });
        expect(fresh.hasUnsavedChanges()).toBe(false);

        failing.writeJSON = async () => { throw new Error('quota exceeded'); };
        await expect(fresh.update(a.id, { title: '新題' })).rejects.toThrow('quota exceeded');
        expect(fresh.lastPersistError).toBeInstanceOf(Error);
        expect(fresh.hasUnsavedChanges()).toBe(true);
        // メモリ上には変更が残っている (失わない)
        expect(fresh.get(a.id).title).toBe('新題');
    });

    it('retryPersist() は書込が復旧すれば成功し hasUnsavedChanges が消える', async () => {
        const store = new Map();
        let failNext = false;
        const flaky = {
            async readJSON(path) { return store.has(path) ? store.get(path) : null; },
            async writeJSON(path, data) {
                if (failNext) { failNext = false; throw new Error('temporary'); }
                store.set(path, JSON.parse(JSON.stringify(data)));
            }
        };
        const fresh = new PublishArticleStore(flaky);
        await fresh.load();
        const a = await fresh.create({ title: 'x' });
        failNext = true;
        await expect(fresh.update(a.id, { title: '失敗する更新' })).rejects.toThrow('temporary');
        expect(fresh.hasUnsavedChanges()).toBe(true);

        await fresh.retryPersist();
        expect(fresh.hasUnsavedChanges()).toBe(false);
        expect(fresh.lastPersistError).toBeNull();
        const dumped = await flaky.readJSON('private/publish/articles.json');
        expect(dumped.articles[0].title).toBe('失敗する更新');
    });
});

describe('移行: 旧 pages.json → 記事モデル (非破壊, §11.1)', () => {
    it('1ページ→1記事の機械変換: intro→文章ブロック、shelves→本棚ブロック(スナップショット)、books→本ブロック', () => {
        const pages = [{
            id: 'p1', slug: 'my-page', title: '漫画の本棚', intro: 'よろしくお願いします',
            select: { shelves: ['shelf-a'], books: ['B999'] },
            published: true, createdAt: 111, updatedAt: 222, lastBuiltAt: 333
        }];
        const resolve = (shelfKey) => (shelfKey === 'shelf-a' ? ['B001', 'B002'] : []);
        const [article] = PublishArticleStore.migrateFromPages(pages, resolve);

        expect(article.slug).toBe('my-page');
        expect(article.title).toBe('漫画の本棚');
        expect(article.published).toBe(true);
        expect(article.createdAt).toBe(111);
        expect(article.tags).toEqual([]);
        expect(article.theme).toEqual({ layout: 'book-a-shelf-a', color: globalThis.ARTICLE_DEFAULT_COLOR });

        expect(article.blocks[0].type).toBe('text');
        expect(article.blocks[0].markdown).toBe('よろしくお願いします');

        const shelfBlock = article.blocks.find(b => b.type === 'shelf');
        expect(shelfBlock.shelfId).toBe('shelf-a');
        expect(shelfBlock.items.map(i => i.asin)).toEqual(['B001', 'B002']);
        // 蔵書更新を自動反映しない、という記事モデルの不変条件に合わせ、移行時点でスナップショット展開する
        expect(shelfBlock.items.every(i => i.blockId === shelfBlock.id)).toBe(true);

        const bookBlock = article.blocks.find(b => b.type === 'book');
        expect(bookBlock.asin).toBe('B999');
    });

    it('intro が空なら文章ブロックを追加しない', () => {
        const pages = [{ id: 'p1', title: 'x', select: {} }];
        const [article] = PublishArticleStore.migrateFromPages(pages, () => []);
        expect(article.blocks).toEqual([]);
    });

    it('migrateFromLegacyIfNeeded は pages.json を書き換えず articles.json だけ書く', async () => {
        await storage.writeJSON('private/publish/pages.json', {
            pages: [{ id: 'p1', slug: 'x', title: 'x', select: { shelves: [], books: ['B1'] }, published: false }]
        });
        const as2 = new PublishArticleStore(storage);
        const result = await as2.migrateFromLegacyIfNeeded(() => []);
        expect(result.migrated).toBe(1);
        expect(as2.articles()).toHaveLength(1);
        expect(as2.articles()[0].blocks[0].asin).toBe('B1');

        const legacyStillThere = await storage.readJSON('private/publish/pages.json');
        expect(legacyStillThere.pages).toHaveLength(1); // 非破壊
    });

    it('articles.json の読込に失敗したときは pages.json から再移行しない (上書き事故の防止)', async () => {
        const store = new Map();
        store.set('private/publish/pages.json', { pages: [{ id: 'p1', title: 'x', select: {} }] });
        let failRead = true;
        const failing = {
            async readJSON(path) {
                if (path === 'private/publish/articles.json' && failRead) throw new Error('read failed');
                return store.has(path) ? store.get(path) : null;
            },
            async writeJSON(path, data) { store.set(path, JSON.parse(JSON.stringify(data))); }
        };
        const broken = new PublishArticleStore(failing);
        await expect(broken.migrateFromLegacyIfNeeded(() => [])).rejects.toThrow('read failed');
        // pages.json はまだ articles.json へ書き込まれていない (再移行していない)
        expect(store.has('private/publish/articles.json')).toBe(false);
    });

    it('migrateFromLegacyIfNeeded は既に記事があれば何もしない (idempotent)', async () => {
        await as.create({ title: '既存記事' });
        await storage.writeJSON('private/publish/pages.json', { pages: [{ id: 'p1', title: 'x', select: {} }] });
        const result = await as.migrateFromLegacyIfNeeded(() => []);
        expect(result.skipped).toBe(true);
        expect(as.articles()).toHaveLength(1);
        expect(as.articles()[0].title).toBe('既存記事');
    });

    it('migrateFromPages で移行した記事は publicId 未発番 (公開の入口 ensurePublicId() で発番する契約)', () => {
        const pages = [{ id: 'p1', slug: 'my-page', title: 'x', select: {} }];
        const [article] = PublishArticleStore.migrateFromPages(pages, () => []);
        expect(article.publicId).toBeNull();
    });
});

describe('publicId (公開URLの発番, S6・ADR-076・09_公開システム設計 §11.7)', () => {
    it('_newPublicId は base62 (0-9A-Za-z) 10文字を生成する', () => {
        const id = PublishArticleStore._newPublicId();
        expect(id).toMatch(/^[0-9A-Za-z]{10}$/);
    });

    it('ensurePublicId は未発番の記事に1回だけ発番し、永続化される', async () => {
        const a = await as.create({ title: 'x' });
        const id = await as.ensurePublicId(a.id);
        expect(id).toMatch(/^[0-9A-Za-z]{10}$/);
        expect(as.get(a.id).publicId).toBe(id);

        // 新インスタンスで読み戻しても同じ (persist されている)
        const as2 = new PublishArticleStore(storage);
        const articles = await as2.load();
        expect(articles.find(x => x.id === a.id).publicId).toBe(id);
    });

    it('発番済みの記事に再度呼んでも不変 (タイトル/slug 変更で書き換わらない)', async () => {
        const a = await as.create({ title: 'x' });
        const id1 = await as.ensurePublicId(a.id);
        await as.update(a.id, { title: '改題', slug: '改題' });
        const id2 = await as.ensurePublicId(a.id);
        expect(id2).toBe(id1);
        expect(as.get(a.id).publicId).toBe(id1);
    });

    it('同一ストア (uid) 内で publicId が衝突したら再生成する (3回まで)', async () => {
        const a = await as.create({ title: 'x' });
        const b = await as.create({ title: 'y' });
        b.publicId = 'COLLIDEID1'; // 既存記事が既にこの ID を持っている状態を作る (衝突シナリオ再現)
        const spy = vi.spyOn(PublishArticleStore, '_newPublicId')
            .mockReturnValueOnce('COLLIDEID1')
            .mockReturnValueOnce('COLLIDEID1')
            .mockReturnValueOnce('UNIQUEID01');
        const id = await as.ensurePublicId(a.id);
        expect(id).toBe('UNIQUEID01');
        expect(spy).toHaveBeenCalledTimes(3);
        spy.mockRestore();
    });

    it('3回とも衝突したら例外を投げる', async () => {
        const a = await as.create({ title: 'x' });
        const b = await as.create({ title: 'y' });
        b.publicId = 'SAMEID0001';
        const spy = vi.spyOn(PublishArticleStore, '_newPublicId').mockReturnValue('SAMEID0001');
        await expect(as.ensurePublicId(a.id)).rejects.toThrow(/公開ID/);
        spy.mockRestore();
    });

    it('存在しない記事IDで呼ぶとエラー', async () => {
        await expect(as.ensurePublicId('nope')).rejects.toThrow(/見つかりません/);
    });
});

// イシュー#384 (②実機確認): exporter.js は公開処理の先頭で now=Date.now() を1回だけ取り、
// 各記事へ update(id, { lastBuiltAt: now, ogHash }) をループで呼ぶ (記事が複数あるほど後の
// 記事ほどループ処理に時間がかかり now との差が開く)。update() が patch の内容に関わらず
// 無条件で updatedAt=Date.now() を書き換えていたため、この now 取得から update() 内の
// Date.now() 呼び出しまでの間に1msでも経過すると updatedAt > lastBuiltAt (stale=true・
// 「公開中・未反映の変更あり」) に先回りして化けてしまう (負荷が無くても起き得る)。
describe('lastBuiltAt/ogHash のみの更新は updatedAt を進めない (イシュー#384)', () => {
    it('lastBuiltAt だけの更新で Date.now が進んでも updatedAt は不変', async () => {
        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1000);
        const a = await as.create({ title: 'x' });
        expect(a.updatedAt).toBe(1000);

        nowSpy.mockReturnValue(1050); // 公開処理に50ms掛かった想定
        const publishedAt = 1010; // exporter.js が公開処理の先頭で取った now (update() 呼び出し時点のDate.nowより前)
        await as.update(a.id, { lastBuiltAt: publishedAt, ogHash: 'abc123' });

        const got = as.get(a.id);
        expect(got.lastBuiltAt).toBe(publishedAt);
        // 修正前はここが Date.now()=1050 に書き換わり、updatedAt(1050) > lastBuiltAt(1010) で stale 化していた。
        expect(got.updatedAt).toBe(1000);
        expect(got.updatedAt).toBeLessThanOrEqual(got.lastBuiltAt);
        nowSpy.mockRestore();
    });

    it('記事2本をforループで順にlastBuiltAt更新しても、後の記事ほどstale化しない (exporter.jsのループを模す)', async () => {
        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(2000);
        const a1 = await as.create({ title: '記事1' });
        const a2 = await as.create({ title: '記事2' });

        // exporter.js: 公開コミット完了後に now を1回だけ取得
        const now = 2100;
        nowSpy.mockReturnValue(2100);
        // forループ1件目 (すぐ呼ばれる想定)
        await as.update(a1.id, { lastBuiltAt: now, ogHash: 'h1' });
        // forループ2件目: 1件目のawait(永続化I/O等)で10ms経過した想定
        nowSpy.mockReturnValue(2110);
        await as.update(a2.id, { lastBuiltAt: now, ogHash: 'h2' });

        const got1 = as.get(a1.id);
        const got2 = as.get(a2.id);
        expect(got1.updatedAt).toBe(2000);
        expect(got2.updatedAt).toBe(2000); // 修正前はここが2110に書き換わり、2110 > lastBuiltAt(2100) で2本目だけstale化していた
        expect(got1.updatedAt).toBeLessThanOrEqual(got1.lastBuiltAt);
        expect(got2.updatedAt).toBeLessThanOrEqual(got2.lastBuiltAt);
        nowSpy.mockRestore();
    });

    it('title等のユーザー編集フィールドを含む更新ではupdatedAtは従来どおり進む (回帰確認)', async () => {
        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(3000);
        const a = await as.create({ title: 'x' });
        nowSpy.mockReturnValue(3050);
        await as.update(a.id, { title: '編集後タイトル' });
        expect(as.get(a.id).updatedAt).toBe(3050);
        nowSpy.mockRestore();
    });

    it('published だけの更新ではupdatedAtは従来どおり進む (②指示: published切替の扱いは今回変更しない)', async () => {
        const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(4000);
        const a = await as.create({ title: 'x' });
        nowSpy.mockReturnValue(4050);
        await as.update(a.id, { published: true });
        expect(as.get(a.id).updatedAt).toBe(4050);
        nowSpy.mockRestore();
    });
});

// 本棚トップの配色 (ADR-144・イシュー#408 案A): 記事とは別ファイル(site.json)に保存し、
// 保存した値域は記事のtheme.colorと同じ(ARTICLE_COLORS)にする。
describe('サイト設定(本棚トップの配色) loadSiteTheme/saveSiteTheme (ADR-144・イシュー#408)', () => {
    it('未保存(site.json無し)なら既定配色にフォールバックする', async () => {
        expect(await as.loadSiteTheme()).toBe('aqua-white');
    });

    it('保存した配色がそのまま読み戻せる。記事(articles.json)には一切影響しない', async () => {
        const saved = await as.saveSiteTheme('rose-dark');
        expect(saved).toBe('rose-dark');
        expect(await as.loadSiteTheme()).toBe('rose-dark');
        expect(storage._dump()['private/publish/site.json']).toEqual({ theme: { color: 'rose-dark' } });
        expect(storage._dump()['private/publish/articles.json']).toBeUndefined();   // 記事側には一切書き込んでいない
        expect(as.articles()).toEqual([]);
    });

    it('不正な色値は既定配色に読み替える(normalizeThemeを再利用)', async () => {
        await storage.writeJSON('private/publish/site.json', { theme: { color: 'not-a-real-color' } });
        expect(await as.loadSiteTheme()).toBe('aqua-white');
    });

    it('readJSON失敗(通信/権限エラー)はthrowし、既定へ握り潰さない(他APIと同じ契約)', async () => {
        storage.readJSON = async () => { throw new Error('network'); };
        await expect(as.loadSiteTheme()).rejects.toThrow('network');
    });
});

// イシュー#939: まだ読めていない間の読みが並行した時、後から返った読みの応答 (届く前の空の中身) が、
// その間に足した記事を手元から消し、空の一覧が送られて保存先からも消えた (再読込の直後・孤児の下書きの作り直し)
describe('初回の読みの並行 (イシュー#939)', () => {
    // 読みを手で返す storage。reads＝呼ばれた readJSON の数、release(i, data)＝i 本目の読みを data で返す
    function makeGatedStorage() {
        const store = new Map();
        const pending = [];
        return {
            pending,
            reads: () => pending.length,
            release(i, data) { pending[i](data); },
            readJSON(path) { return new Promise((resolve) => { pending.push((d) => resolve(d === undefined ? (store.has(path) ? store.get(path) : null) : d)); }); },
            async writeJSON(path, data) { store.set(path, JSON.parse(JSON.stringify(data))); },
            _dump: () => Object.fromEntries(store)
        };
    }
    const tick = () => new Promise((r) => setTimeout(r, 0));
    let savedSA;
    beforeEach(() => { savedSA = globalThis.StorageAdapter; globalThis.StorageAdapter = { saveQueueOn: () => true, artMergeOn: () => false }; });
    afterEach(() => { if (savedSA === undefined) delete globalThis.StorageAdapter; else globalThis.StorageAdapter = savedSA; });

    it('読めていない間に load() を2回呼ぶと、保存先の読みは1回だけで、2つとも同じ中身を返す', async () => {
        const st = makeGatedStorage();
        const s = new PublishArticleStore(st);
        const p1 = s.load();
        const p2 = s.load();
        await tick();
        expect(st.reads()).toBe(1);
        st.release(0, { articles: [{ id: 'a1', title: 'x' }] });
        const [r1, r2] = await Promise.all([p1, p2]);
        expect(r1.map((a) => a.id)).toEqual(['a1']);
        expect(r2.map((a) => a.id)).toEqual(['a1']);
    });

    it('1本目の応答の後に記事を足して送っても、2本目の呼び出し (_ensure) が済んだ後に手元と保存先から消えない', async () => {
        const st = makeGatedStorage();
        const s = new PublishArticleStore(st);
        const p1 = s.load(); // 一覧を開いた時の読み (openPublishPagesModal)
        const p2 = s.migrateFromLegacyIfNeeded(() => []); // 起動の後半の読み (_runStartupTail → _ensure)
        await tick();
        st.release(0, null); // 保存先はまだ空
        await p1;
        // 孤児の下書きから作り直して送る (_artRecoverOrphanDrafts → _artFlushRemoteNow)
        await s.create({ title: '1本目' }, { persist: false, id: 'art_a' });
        await s.create({ title: '2本目' }, { persist: false, id: 'art_b' });
        const send = s.retryPersist();
        // 直す前はここで2本目の読み (保存先が空の時の中身) が返り、手元を [] に置き換えていた
        for (let i = 1; i < st.pending.length; i++) st.release(i, null);
        await tick();
        for (let i = 1; i < st.pending.length; i++) st.release(i, null);
        await p2;
        await send;
        await s.retryPersist();
        expect(s.articles().map((a) => a.id).sort()).toEqual(['art_a', 'art_b']);
        expect((st._dump()['private/publish/articles.json'].articles || []).map((a) => a.id).sort()).toEqual(['art_a', 'art_b']);
    });

    it('F1 を通らずに並行した読み (呼んだ時は未読込・返った時は手元が埋まっていた) は、手元を置き換えない', async () => {
        const st = makeGatedStorage();
        const s = new PublishArticleStore(st);
        const late = s.load();
        await tick();
        // 1本目の読みの控えを捨てて、別の読みが先に済んだ状態を作る (F1 を通らない並行)
        s._firstLoad = null;
        const other = s.load();
        await tick();
        expect(st.reads()).toBe(2);
        st.release(1, null);
        await other;
        await s.create({ title: '足した記事' }, { persist: false, id: 'art_c' });
        await s.retryPersist(); // 届いた (保存先に art_c)
        st.release(0, null); // 遅れていた読み (届く前の空の中身) が返る
        await late;
        expect(s.articles().map((a) => a.id)).toEqual(['art_c']);
    });

    it('初回の読みが失敗した後、もう一度 load() を呼ぶと読み直す', async () => {
        let n = 0;
        const st = { async readJSON() { n += 1; if (n === 1) throw new Error('network error'); return { articles: [{ id: 'a9' }] }; }, async writeJSON() {} };
        const s = new PublishArticleStore(st);
        const p1 = s.load();
        const p2 = s.load();
        await expect(p1).rejects.toThrow('network error');
        await expect(p2).rejects.toThrow('network error');
        expect(n).toBe(1);
        expect(s.articles()).toEqual([]);
        await expect(s.load()).resolves.toEqual([{ id: 'a9' }]);
        expect(n).toBe(2);
    });
});
