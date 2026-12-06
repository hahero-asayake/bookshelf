// イシュー#909: 自分のページの記事の並べ方を /top と同じ決まりにする。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublishArticleStore } = globalThis;

let mockConfig;
const hub = { calls: [], indexHtml: null, indexFail: false, reads: 0 };
const gh = { entries: [], deletes: [], commits: [], indexHtml: null, reads: 0 };

globalThis.SyncConfigManager = { load: () => mockConfig };
globalThis.HubAuth = { refreshUsage: async () => {} };
globalThis.HubStorageAdapter = class {
    async publishSite(files, deleteMissing, affiliateTag, index, profile, opts = {}) {
        hub.calls.push({ files, deleteMissing, index, profile, deletes: opts.deletes || [] });
        return { ok: true, siteUrl: 'https://bookshelf.example/alice/' };
    }
    async readPublishFile(path) {
        hub.reads++;
        if (hub.indexFail) throw new Error('503');
        return path === 'index.html' ? hub.indexHtml : null;
    }
};
globalThis.GitHubAdapter = class {
    async readText(path) { gh.reads++; return path === 'index.html' ? gh.indexHtml : null; }
    async listFiles(dir) { return dir === 'pidB' ? ['index.html', 'og.png'] : []; }
    async listDirs() { return []; }
    beginBatch() {}
    addBatchEntry(path, content, encoding) { gh.entries.push({ path, content, encoding }); }
    addBatchDelete(path) { gh.deletes.push(path); }
    async commitBatch(msg) { gh.commits.push(msg); }
};

await import('../../js/exporter.js');
const BookshelfExporter = window.BookshelfExporter;


// 自分のページ (一覧) の並べ方 (イシュー#909): ハブの /top (created_at DESC) と同じ決まり。
//  - 初めて公開した時刻 publishedAt が新しい順・同じ時刻は後に作った記事 (控えの順の後ろ) が先・0 は末尾
//  - 並べるのは generator._indexHtml の1か所＝記事ごとの公開・取り消し・反映・全記事の出し直しの全部の道で同じ順
//  - JSON-LD の ItemList も同じ順
const theme = { layout: 'book-a-shelf-a', color: 'aqua-white' };
const { sortIndexItems } = PublishArticleGenerator;

// 作った順 (控え＝store の順): P → Q → R → S。初めて公開した順はその逆 (S が一番古い…ではなく R が一番新しい)
function articles() {
    const a = (id, lastBuiltAt) => ({ id, slug: id.toLowerCase(), publicId: `pid${id}`, title: `${id} の題`, tags: [], theme, blocks: [], published: true, createdAt: 1, updatedAt: lastBuiltAt, lastBuiltAt });
    return [a('P', 9000), a('Q', 9000), a('R', 9000), a('S', 9000)];
}
// P=100 (一番古い)・Q=300・R=300 (Q と同時＝まとめて公開)・S=0 (時刻なし)
const PUBLISHED = { v: 1, items: {
    P: { publicId: 'pidP', title: 'P の題', builtAt: 100, publishedAt: 100 },
    Q: { publicId: 'pidQ', title: 'Q の題', builtAt: 300, publishedAt: 300 },
    R: { publicId: 'pidR', title: 'R の題', builtAt: 300, publishedAt: 300 },
    S: { publicId: 'pidS', title: 'S の題', builtAt: 50, publishedAt: 0 }
} };
const WANT = ['pidR', 'pidQ', 'pidP', 'pidS'];

function makeApp({ published = PUBLISHED, arts = articles() } = {}) {
    const app = {
        _isSyncReady: () => true,
        _updates: [],
        storage: {
            loadAll: async () => ({
                library: { books: [] }, bookshelvesMeta: { bookshelves: [] }, allBookshelf: { books: [] }, bookshelfFiles: {},
                notes: {}, privateSettings: { publicDisplayName: 'アリス' }, exclusions: { excludedASINs: [] }
            }),
            serialWrite: (fn) => fn()
        },
        _pubProfileForPublish: () => ({ publicProfile: { bio: '', links: [] }, profile: { displayName: 'アリス' } }),
        publishArticleStore: {
            load: async () => arts,
            update: async (id, patch) => { app._updates.push({ id, patch }); },
            ensurePublicId: async () => 'x',
            loadSiteTheme: async () => '',
            loadAvatar: async () => null,
            loadPublished: async () => (published ? PublishArticleStore.normalizePublished(published) : null),
            savePublished: async () => {},
            loadPagePublished: async () => null,
            savePagePublished: async () => {}
        }
    };
    app.publishArticleGenerator = new PublishArticleGenerator(app);
    return app;
}

// 一覧の li の順 (publicId) と JSON-LD の ItemList の順を読む
function orderOf(html) {
    const li = [...html.matchAll(/<li><a href="\.\/([^/]+)\/">/g)].map(m => m[1]);
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const ldIds = ld.mainEntity.itemListElement.map(e => e.url ? e.url.replace(/\/$/, '').split('/').pop() : e.name);
    return { li, ld: ldIds };
}
const topOf = (call) => call.files.find(f => f.path === 'index.html').content;

beforeEach(() => {
    hub.calls = []; hub.indexHtml = null; hub.indexFail = false; hub.reads = 0;
    gh.entries = []; gh.deletes = []; gh.commits = []; gh.indexHtml = null; gh.reads = 0;
    mockConfig = { syncMethod: 'hub', hub: { key: 'k', apiBase: 'https://hub.example', bookshelfBase: 'https://bookshelf.example/alice', siteId: 'sa' } };
    localStorage.removeItem('bookshelf.flag.pubPerArticle');
});
afterEach(() => { localStorage.removeItem('bookshelf.flag.pubPerArticle'); });

describe('sortIndexItems (並べる決まり)', () => {
    it('publishedAt が新しい順', () => {
        const r = sortIndexItems([{ publicId: 'a', publishedAt: 1 }, { publicId: 'b', publishedAt: 3 }, { publicId: 'c', publishedAt: 2 }]);
        expect(r.map(x => x.publicId)).toEqual(['b', 'c', 'a']);
    });
    it('同じ時刻は渡された順の逆 (後に作った記事が先)', () => {
        const r = sortIndexItems([{ publicId: 'a', publishedAt: 5 }, { publicId: 'b', publishedAt: 5 }, { publicId: 'c', publishedAt: 5 }]);
        expect(r.map(x => x.publicId)).toEqual(['c', 'b', 'a']);
    });
    it('publishedAt が 0・無い・数でない記事は末尾 (その中も後に作った記事が先)', () => {
        const r = sortIndexItems([{ publicId: 'z0', publishedAt: 0 }, { publicId: 'a', publishedAt: 1 }, { publicId: 'z1' }, { publicId: 'z2', publishedAt: 'x' }, { publicId: 'b', publishedAt: 2 }]);
        expect(r.map(x => x.publicId)).toEqual(['b', 'a', 'z2', 'z1', 'z0']);
    });
    it('入力の配列も要素も書き換えない', () => {
        const input = [{ publicId: 'a', publishedAt: 1 }, { publicId: 'b', publishedAt: 2 }];
        const snap = JSON.stringify(input);
        const r = sortIndexItems(input);
        expect(JSON.stringify(input)).toBe(snap);
        expect(r).not.toBe(input);
        expect(r[0]).toBe(input[1]);
    });
    it('配列でなければ空', () => {
        expect(sortIndexItems(null)).toEqual([]);
    });
});

describe('一覧 (index.html) の順: 全部の道で同じ決まり', () => {
    it('記事ごとの公開 publishArticles: 今回組まない記事も控えの時刻で並ぶ・JSON-LD も同じ順', async () => {
        await new BookshelfExporter(makeApp()).publishArticles(['P']);
        const o = orderOf(topOf(hub.calls[0]));
        expect(o.li).toEqual(WANT);
        expect(o.ld).toEqual(WANT);
    });
    it('初めて公開する記事は今の時刻＝先頭に来る', async () => {
        const items = { ...PUBLISHED.items };
        delete items.P;
        await new BookshelfExporter(makeApp({ published: { v: 1, items } })).publishArticles(['P']);
        expect(orderOf(topOf(hub.calls[0])).li).toEqual(['pidP', 'pidR', 'pidQ', 'pidS']);
    });
    it('取り消し unpublishArticles: 残った記事が同じ決まりで並ぶ', async () => {
        await new BookshelfExporter(makeApp()).unpublishArticles(['Q']);
        expect(orderOf(topOf(hub.calls[0])).li).toEqual(['pidR', 'pidP', 'pidS']);
    });
    it('反映 reflectProfile (dryRun でなく送る道)', async () => {
        await new BookshelfExporter(makeApp()).reflectProfile();
        const o = orderOf(topOf(hub.calls[0]));
        expect(o.li).toEqual(WANT);
        expect(o.ld).toEqual(WANT);
    });
    it('全記事の出し直し (pubPerArticle=0): 控えの publishedAt を優先して並ぶ', async () => {
        localStorage.setItem('bookshelf.flag.pubPerArticle', '0');
        // P は最後に組んだ時刻 (lastBuiltAt) だけ見ると一番新しい (9999)。控えの「初めて公開した時刻」は一番古い (100)
        const arts = articles(); arts[0].lastBuiltAt = 9999;
        await new BookshelfExporter(makeApp({ arts })).export();
        // P・Q・R は控えの時刻。S は控えの時刻が 0 ＝ lastBuiltAt (9000) で並ぶ
        expect(orderOf(topOf(hub.calls[hub.calls.length - 1])).li).toEqual(['pidS', 'pidR', 'pidQ', 'pidP']);
    });
    it('全記事の出し直しで控えが無い・読めない時は lastBuiltAt で並ぶ (同じ時刻は後に作った記事が先)', async () => {
        localStorage.setItem('bookshelf.flag.pubPerArticle', '0');
        const arts = articles(); arts[0].lastBuiltAt = 9999;
        await new BookshelfExporter(makeApp({ published: null, arts })).export();
        expect(orderOf(topOf(hub.calls[hub.calls.length - 1])).li).toEqual(['pidP', 'pidS', 'pidR', 'pidQ']);
        const app = makeApp();
        app.publishArticleStore.loadPublished = async () => { throw new Error('read 503'); };
        await new BookshelfExporter(app).export();
        expect(orderOf(topOf(hub.calls[hub.calls.length - 1])).li).toEqual(['pidS', 'pidR', 'pidQ', 'pidP']);
    });
});
