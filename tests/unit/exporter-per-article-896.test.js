// 記事ごとの公開 (イシュー#896): exporter.publishArticles / unpublishArticles。
// 生成器は本物 (PublishArticleGenerator.build)、公開先 (ハブ・GitHub) と保存先だけ模擬する。
//  - 記事 A の公開で送る files は A の頁だけ (B の頁・一覧・profile.json は無い・#1004)・B の lastBuiltAt と控えは変わらない
//  - 記事を消す時は deletes で名指し・GitHub は 1 commit
//  - 控えが無い時は公開中の一覧から作る (読めた・読めない・形が違う の3通り)
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublishArticleStore } = globalThis;

let mockConfig;
const hub = { calls: [], indexHtml: null, indexFail: false, reads: 0, resp: null };
const gh = { entries: [], deletes: [], commits: [], indexHtml: null, reads: 0 };

globalThis.SyncConfigManager = { load: () => mockConfig };
globalThis.HubAuth = { refreshUsage: async () => {} };
globalThis.HubStorageAdapter = class {
    async publishSite(files, deleteMissing, affiliateTag, index, profile, opts = {}) {
        hub.calls.push({ files, deleteMissing, index, profile, deletes: opts.deletes || [] });
        return { ok: true, siteUrl: 'https://bookshelf.example/alice/', ...(hub.resp || {}) };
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

const theme = { layout: 'book-a-shelf-a', color: 'aqua-white' };
const T0 = 1000;
function articles() {
    return [
        { id: 'A', slug: 'a', publicId: 'pidA', title: 'A の新しい題', tags: [], theme, blocks: [], published: true, createdAt: 1, updatedAt: T0 + 50, lastBuiltAt: T0 },
        // B: 公開中・後から書き直して保存しただけ (未反映の変更あり)
        { id: 'B', slug: 'b', publicId: 'pidB', title: 'B の書きかけの題', tags: [], theme, blocks: [], published: true, createdAt: 1, updatedAt: T0 + 90, lastBuiltAt: T0 },
        // C: 下書き (公開していない)
        { id: 'C', slug: 'c', publicId: 'pidC', title: 'C 下書き', tags: [], theme, blocks: [], published: false, createdAt: 1, updatedAt: 5, lastBuiltAt: null }
    ];
}

function makeApp({ published = undefined, loadFails = false } = {}) {
    const arts = articles();
    const app = {
        _isSyncReady: () => true,
        _updates: [],
        _saved: [],
        storage: {
            loadAll: async () => ({
                library: { books: [] }, bookshelvesMeta: { bookshelves: [] }, allBookshelf: { books: [] }, bookshelfFiles: {},
                notes: {}, privateSettings: { publicDisplayName: 'アリス' }, exclusions: { excludedASINs: [] }
            }),
            serialWrite: (fn) => fn()
        },
        publishArticleStore: {
            load: async () => arts,
            update: async (id, patch) => { app._updates.push({ id, patch }); },
            ensurePublicId: async () => 'x',
            loadPublished: async () => {
                if (loadFails) throw new Error('read 503');
                return published === undefined ? null : PublishArticleStore.normalizePublished(published);
            },
            savePublished: async (d) => { app._saved.push(PublishArticleStore.normalizePublished(d)); }
        }
    };
    app.publishArticleGenerator = new PublishArticleGenerator(app);
    return app;
}

const PUBLISHED = { v: 1, items: {
    A: { publicId: 'pidA', title: 'A の前の題', builtAt: T0, publishedAt: 500 },
    B: { publicId: 'pidB', title: 'B の公開した題', builtAt: T0, publishedAt: 600 }
} };
const indexOf = (title) => `<!doctype html><html><body><ul class="index-list"><li><a href="./pidA/">A の前の題</a></li>\n<li><a href="./pidB/">${title}</a></li></ul></body></html>`;
const fileOf = (files, path) => files.find(f => f.path === path);

beforeEach(() => {
    hub.calls = []; hub.indexHtml = null; hub.indexFail = false; hub.reads = 0; hub.resp = null;
    gh.entries = []; gh.deletes = []; gh.commits = []; gh.indexHtml = null; gh.reads = 0;
    mockConfig = { syncMethod: 'hub', hub: { key: 'k', apiBase: 'https://hub.example', bookshelfBase: 'https://bookshelf.example/alice', siteId: 'sa' } };
});

describe('ハブ: 記事の公開 publishArticles', () => {
    it('A の公開で送るのは A の頁だけ (B の頁・一覧・profile.json は無い)・B の lastBuiltAt と控えは変わらない', async () => {
        const app = makeApp({ published: PUBLISHED });
        const r = await new BookshelfExporter(app).publishArticles(['A']);
        expect(hub.calls).toHaveLength(1);
        const call = hub.calls[0];
        const paths = call.files.map(f => f.path);
        expect(paths.filter(p => !p.endsWith('/og.png'))).toEqual(['pidA/index.html']);
        expect(call.profile).toBeNull();
        expect(call.deleteMissing).toBe(false);
        expect(call.deletes).toEqual([]);
        expect(call.index.map(e => e.publicId)).toEqual(['pidA']);
        // lastBuiltAt は A だけ
        expect(app._updates.map(u => u.id)).toEqual(['A']);
        // 記事の頁は v2 の印の形 (名前を焼かない・印は空)
        const art = fileOf(call.files, 'pidA/index.html').content;
        expect(art).toContain('<!--pp:v2-->');
        expect(art).toContain('<!--pp:byline--><!--/pp:byline-->');
        expect(art).toContain('<!--pp:authorBox--><!--/pp:authorBox-->');
        expect(art).not.toContain('アリス');
        // 控え: A だけ題と builtAt が新しくなり、B は前のまま
        expect(app._saved).toHaveLength(1);
        expect(app._saved[0].items.A.title).toBe('A の新しい題');
        expect(app._saved[0].items.A.builtAt).toBeGreaterThan(T0);
        expect(app._saved[0].items.A.publishedAt).toBe(500);
        expect(app._saved[0].items.B).toEqual(PUBLISHED.items.B);
        expect(r.published).toBe(1);
        expect(r.publishedSaved).toBe(true);
        expect(hub.reads).toBe(0);   // 控えが在る時は一覧を読みに行かない
    });

    it('ハブの応答の states・gate を受け、公開待ちの記事の id と gate を結果に残す (イシュー#973)', async () => {
        hub.resp = { states: { pidA: 'pending' }, gate: ['name'] };
        const r = await new BookshelfExporter(makeApp({ published: PUBLISHED })).publishArticles(['A']);
        expect(r.pendingIds).toEqual(['A']);
        expect(r.gate).toEqual(['name']);
        expect([r.states, r.missing]).toEqual([{ pidA: 'pending' }, ['name']]); // 画面がすぐ映す分 (イシュー#1137)
        expect(r.siteUrl).toBe('https://bookshelf.example/alice/');
        hub.resp = { states: { pidA: 'published' }, gate: [] };
        const r2 = await new BookshelfExporter(makeApp({ published: PUBLISHED })).publishArticles(['A']);
        expect(r2.pendingIds).toBeUndefined();
    });

    it('公開待ちの知らせの字 pushPendingMessage: username を先に・name・どちらも無ければ null (イシュー#973)', () => {
        expect(BookshelfExporter.pushPendingMessage(['name'])).toBe('名前が未設定のため公開待ちです（管理画面で名前を入力すると公開されます）。');
        expect(BookshelfExporter.pushPendingMessage(['name', 'username'])).toMatch(/^ユーザー名が未設定のため公開待ちです/);
        expect(BookshelfExporter.pushPendingMessage([])).toBeNull();
        expect(BookshelfExporter.pushPendingMessage(null)).toBeNull();
    });

    it('ハブの応答の states が private の記事の id を privateIds に残す。公開中・states が無い時は付けない (イシュー#1086)', async () => {
        const push = () => new BookshelfExporter(makeApp({ published: PUBLISHED })).publishArticles(['A']);
        hub.resp = { states: { pidA: 'private' }, gate: [] };
        const r = await push();
        expect(r.privateIds).toEqual(['A']);
        expect(r.pendingIds).toBeUndefined();
        hub.resp = { states: { pidA: 'published' }, gate: [] };
        expect((await push()).privateIds).toBeUndefined();
        hub.resp = {};
        expect((await push()).privateIds).toBeUndefined();
    });

    it('非公開のままの知らせの字 pushPrivateMessage: 1件・まとめて・0本は null (イシュー#1086)', () => {
        expect(BookshelfExporter.pushPrivateMessage(1)).toBe('非公開のままです（管理画面で「公開する」を選ぶと公開されます）。');
        expect(BookshelfExporter.pushPrivateMessage(2, { bulk: true })).toBe('2件は非公開のままです（管理画面で「公開する」を選ぶと公開されます）。');
        expect(BookshelfExporter.pushPrivateMessage(0)).toBeNull();
        expect(BookshelfExporter.pushPrivateMessage(0, { bulk: true })).toBeNull();
    });

    it('公開していない記事だけを渡すと止め、何も送らない', async () => {
        const app = makeApp({ published: PUBLISHED });
        await expect(new BookshelfExporter(app).publishArticles(['C'])).rejects.toThrow(/pushする記事がありません/);
        expect(hub.calls).toHaveLength(0);
    });

    it('控えを読めない (例外) 時は止め、何も送らず控えも書かない', async () => {
        const app = makeApp({ loadFails: true });
        await expect(new BookshelfExporter(app).publishArticles(['A'])).rejects.toThrow(/控えを読めませんでした/);
        expect(hub.calls).toHaveLength(0);
        expect(app._saved).toHaveLength(0);
    });

    it('控えを書けなくても公開は成功のまま (publishedSaved:false)', async () => {
        const app = makeApp({ published: PUBLISHED });
        app.publishArticleStore.savePublished = async () => { throw new Error('write 503'); };
        const r = await new BookshelfExporter(app).publishArticles(['A']);
        expect(hub.calls).toHaveLength(1);
        expect(r.publishedSaved).toBe(false);
    });
});

describe('ハブ: 記事を消す unpublishArticles', () => {
    it('deletes で B を名指し・送るファイルは無い・控えから B が消える', async () => {
        const app = makeApp({ published: PUBLISHED });
        const r = await new BookshelfExporter(app).unpublishArticles(['B']);
        const call = hub.calls[0];
        expect(call.deletes).toEqual(['pidB']);
        expect(call.deleteMissing).toBe(false);
        expect(call.index).toBe(null);
        expect(call.files).toEqual([]);
        expect(app._saved[0].items).toEqual({ A: PUBLISHED.items.A });
        expect(app._updates).toEqual([]);
        expect(r.removed).toEqual(['pidB']);
    });
});

describe('控え (published.json) を初めて作る', () => {
    it('公開中の一覧を読めた: 題は一覧の題・一覧に無い記事は入れない・出せた後に書く', async () => {
        hub.indexHtml = indexOf('B &amp; 公開した題');
        const app = makeApp();
        const r = await new BookshelfExporter(app).publishArticles(['A']);
        expect(hub.reads).toBe(1);
        expect(app._saved[0].items.B.title).toBe('B & 公開した題');
        expect(app._saved[0].items.C).toBeUndefined();
        expect(r.seeded).toBe('index');
    });

    it('一覧を読めない: 今の保存内容から作り、未反映の変更があった記事の数を結果に残す', async () => {
        hub.indexFail = true;
        const app = makeApp();
        const r = await new BookshelfExporter(app).publishArticles(['A']);
        expect(app._saved[0].items.B.title).toBe('B の書きかけの題');
        expect(r.seeded).toBe('store');
        expect(r.seedStale).toBe(2);
        expect(Object.keys(app._saved[0].items).sort()).toEqual(['A', 'B']);
    });

    it('一覧の形が違う: 今の保存内容から作る', async () => {
        hub.indexHtml = '<!doctype html><html><body><p>手で書いたページ</p></body></html>';
        const app = makeApp();
        const r = await new BookshelfExporter(app).publishArticles(['A']);
        expect(r.seeded).toBe('store');
        expect(Object.keys(app._saved[0].items).sort()).toEqual(['A', 'B']);
    });
});

describe('GitHub へ出す道', () => {
    beforeEach(() => {
        mockConfig = { syncMethod: 'github', github: { token: 't', owner: 'alice', repo: 'site', branch: 'main' }, publish: { target: 'github', repo: 'site', branch: 'main' } };
    });

    it('A の公開は 1 commit・置くのは A の頁だけ・削除なし', async () => {
        const app = makeApp({ published: PUBLISHED });
        const ex = new BookshelfExporter(app);
        expect(ex._resolvePublishConfig().target).toBe('github');
        const r = await ex.publishArticles(['A']);
        expect(r.privateIds).toBeUndefined(); // GitHub は公開の状態を持たない (イシュー#1086)
        const paths = gh.entries.map(e => e.path);
        expect(gh.commits).toHaveLength(1);
        expect(paths.filter(p => !p.endsWith('/og.png'))).toEqual(['pidA/index.html']);
        expect(gh.deletes).toEqual([]);
    });

    it('記事を消す時は B の下のファイルを addBatchDelete・置く物は無い', async () => {
        const ex = new BookshelfExporter(makeApp({ published: PUBLISHED }));
        expect(ex._resolvePublishConfig().target).toBe('github');
        await ex.unpublishArticles(['B']);
        expect(gh.deletes.sort()).toEqual(['pidB/index.html', 'pidB/og.png']);
        expect(gh.entries).toEqual([]);
        expect(gh.commits).toHaveLength(1);
    });
});
