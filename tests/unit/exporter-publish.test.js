// BookshelfExporter (公開v2 記事駆動) の push オーケストレーション テスト (ADR-058 §11)
//  - 記事 → generator.build → 送り先 (GitHub / ハブ) へ送る。1本ごとの細かい形は exporter-per-article-896 が見る
import { describe, it, expect, beforeEach } from 'vitest';

let mockConfig;
let listing; // { '': {files, dirs}, 'stale': {files, dirs} }
let listThrow = false; // true で listFiles を失敗させる
const captured = { entries: [], deletes: [], commits: [] };

globalThis.SyncConfigManager = { load: () => mockConfig };
globalThis.GitHubAdapter = class {
    constructor(opts) { this.opts = opts; }
    async listFiles(dir) { if (listThrow) throw new Error('403 API rate limit exceeded'); return (listing[dir] || { files: [] }).files; }
    async listDirs(dir) { return (listing[dir] || { dirs: [] }).dirs || []; }
    async readText() { return null; }
    beginBatch() {}
    addBatchEntry(path, content) { captured.entries.push({ path, content }); }
    addBatchDelete(path) { captured.deletes.push(path); }
    async commitBatch(msg) { captured.commits.push(msg); }
};

const hubCaptured = { files: null, deleteMissing: null, affiliateTag: null, index: null, calls: 0 };
globalThis.HubStorageAdapter = class {
    constructor(opts) { this.opts = opts; }
    async readPublishFile() { return null; }
    async publishSite(files, deleteMissing, affiliateTag, index, profile) {
        hubCaptured.profile = profile;
        hubCaptured.files = files; hubCaptured.deleteMissing = deleteMissing; hubCaptured.affiliateTag = affiliateTag;
        hubCaptured.index = index; hubCaptured.calls++;
        return { ok: true, siteId: 'sid', siteUrl: 'https://hub.example/public/sid/', published: files.length };
    }
};
globalThis.HubAuth = { refreshUsage: async () => {} };

await import('../../js/exporter.js');
const BookshelfExporter = window.BookshelfExporter;

function makeApp({ articles = [], build } = {}) {
    const updated = [];
    const ensuredPublicIds = [];
    return {
        _isSyncReady: () => true,
        syncMethod: 'local',
        _updates: updated,
        _ensuredPublicIds: ensuredPublicIds,
        publishArticleStore: {
            load: async () => articles,
            loadPublished: async () => null,
            savePublished: async () => {},
            update: async (id, patch) => { updated.push({ id, patch }); },
            // 既存 (移行データ等) の published のまま publicId 未発番の記事へ、ビルド前の安全網として
            // exporter が発番する経路のモック (S6・ADR-076)。実装は PublishArticleStore.ensurePublicId 相当。
            ensurePublicId: async (id) => {
                const a = articles.find(x => x.id === id);
                if (a && !a.publicId) { a.publicId = `auto-${id}`; ensuredPublicIds.push(id); }
                return a && a.publicId;
            }
        },
        publishArticleGenerator: {
            build: build || (async () => ({
                files: [{ path: 'manga/index.html', content: '<!doctype html>manga' }],
                articles: [{ id: 'p1', slug: 'manga', title: '漫画', url: 'manga/', books: 2 }],
                leak: [],
                errors: []
            }))
        }
    };
}

beforeEach(() => {
    captured.entries = []; captured.deletes = []; captured.commits = [];
    hubCaptured.files = null; hubCaptured.deleteMissing = null; hubCaptured.affiliateTag = null; hubCaptured.index = null; hubCaptured.calls = 0;
    listThrow = false;
    mockConfig = { github: { token: 'ghu_x', login: 'hahero-asayake' }, publish: { target: 'github', owner: 'hahero-asayake', repo: 'bookshelf-public', branch: 'main' } };
    // target 明示が必要 (未設定の既定は 2026-07-28 に github → hub へ変更。この一連のテストは GitHub 公開経路の検証)
    listing = {
        '': { files: ['index.html', 'README.md'], dirs: ['stale'] },
        'stale': { files: ['index.html'], dirs: [] }
    };
});

describe('happy path', () => {
    it('記事のページだけを push し、前に置いた一覧だけを消す (ほかのファイルは残す)・Pages URL を返す', async () => {
        const app = makeApp({ articles: [{ id: 'p1', published: true }] });
        const exporter = new BookshelfExporter(app);
        const r = await exporter.publishArticles(['p1']);
        // push されたパス
        expect(captured.entries.map(e => e.path)).toEqual(['manga/index.html']);
        // 消すのは直下の一覧だけ (README.md と、送っていない stale/ は残す)
        expect(captured.deletes).toEqual(['index.html']);
        expect(captured.commits.length).toBe(1);
        // GitHub Pages URL
        expect(r.siteUrl).toBe('https://hahero-asayake.github.io/bookshelf-public/');
        expect(r.published).toBe(1);
        // lastBuiltAt 更新
        expect(app._updates[0].patch.lastBuiltAt).toBeTruthy();
    });

    it('dryRun は push せず write/delete 一覧を返す', async () => {
        const exporter = new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] }));
        const r = await exporter.publishArticles(['p1'], { dryRun: true });
        expect(r.dryRun).toBe(true);
        expect(captured.commits.length).toBe(0);
        expect(r.writeEntries).toEqual(['manga/index.html']);
        expect(r.deleteEntries).toEqual(['index.html']);
    });
});

describe('記事単位公開 (published フィルタ, ADR-058 §11)', () => {
    it('渡した記事のうち published=true の物だけが build に渡る', async () => {
        let received = null;
        const app = makeApp({
            articles: [{ id: 'p1', published: true }, { id: 'p2', published: false }, { id: 'p3', published: true }],
            build: async (articles) => { received = articles; return { files: [{ path: 'x/index.html', content: 't' }], articles: articles.map(a => ({ id: a.id, slug: a.id })), leak: [], errors: [] }; }
        });
        const r = await new BookshelfExporter(app).publishArticles(['p1', 'p2', 'p3']);
        expect(received.map(a => a.id)).toEqual(['p1', 'p3']);
        expect(r.published).toBe(2);
    });

    it('S6 (ADR-076): published のまま publicId 未発番の (移行データ等の) 記事は、ビルド前に発番される', async () => {
        const app = makeApp({ articles: [{ id: 'p1', published: true }, { id: 'p2', published: true, publicId: 'already01' }], build: async (as) => ({ files: [], articles: as.map(a => ({ id: a.id, publicId: a.publicId })), leak: [], errors: [] }) });
        await new BookshelfExporter(app).publishArticles(['p1', 'p2']);
        expect(app._ensuredPublicIds).toEqual(['p1']); // 既発番の p2 は呼ばれない
        const articles = await app.publishArticleStore.load();
        expect(articles.find(a => a.id === 'p1').publicId).toBe('auto-p1');
    });

});

describe('長文メモ読込失敗時は公開を中止する (イシュー#134・内容欠落のまま外に出さない)', () => {
    it('generator.build に haltOnReadFailure:true を渡す', async () => {
        let receivedOpts = null;
        const app = makeApp({
            articles: [{ id: 'p1', published: true, publicId: 'pub1' }],
            build: async (articles, opts) => { receivedOpts = opts; return { files: [{ path: 'index.html', content: 't' }, { path: 'pub1/index.html', content: 't2' }], articles: [{ id: 'p1', slug: 'p1' }], leak: [], errors: [] }; }
        });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(receivedOpts.haltOnReadFailure).toBe(true);
    });

    it('読込失敗で対象記事が全滅した場合、具体的な理由を含めて公開を中止する (throw)', async () => {
        const app = makeApp({
            articles: [{ id: 'p1', published: true, publicId: 'pub1', title: 'わたしを構成する10冊' }],
            build: async () => ({ files: [{ path: 'index.html', content: 't' }], articles: [], leak: [], errors: ['長文メモを読めず、公開を止めました: わたしを構成する10冊'] })
        });
        await expect(new BookshelfExporter(app).publishArticles(['p1'])).rejects.toThrow(/長文メモを読めず、公開を止めました/);
        // push (commitBatch) までは進んでいないこと (中断が徹底されている)
        expect(captured.commits.length).toBe(0);
    });
});

describe('共有ハブ公開 (target=hub, ADR-033)', () => {
    it('target=hub なら /publish 経路で公開し GitHub には触らない', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/' };
        const app = makeApp({ articles: [{ id: 'p1', published: true }] });
        const r = await new BookshelfExporter(app).publishArticles(['p1']);
        expect(hubCaptured.files.map(f => f.path)).toEqual(['manga/index.html']);
        expect(hubCaptured.deleteMissing).toBe(false); // 送らない記事は消さない
        expect(captured.commits.length).toBe(0); // GitHub には push しない
        expect(r.siteUrl).toBe('https://hub.example/public/sid/');
        expect(r.published).toBe(1);
        expect(app._updates.some(u => u.patch.lastBuiltAt)).toBe(true);
    });

    it('索引 (ADR-099): 今回公開する記事のメタ (publicId・タイトル・タグ・表紙・更新時刻) を index として同送する', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', siteId: 'sid' };
        const app = makeApp({
            articles: [{ id: 'p1', published: true }],
            build: async () => ({
                files: [{ path: 'index.html', content: 't' }, { path: 'AbCdEfGhIj/index.html', content: 'a' }],
                articles: [{ id: 'p1', publicId: 'AbCdEfGhIj', title: '漫画', description: '説明', tags: ['SF', '技術書'], coverUrl: 'https://hub.example/public/sid/AbCdEfGhIj/og.png?v=1', updatedAt: 1234, publishedAt: 0 }],
                leak: [], errors: []
            })
        });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(hubCaptured.index).toHaveLength(1);
        expect(hubCaptured.index[0]).toMatchObject({ publicId: 'AbCdEfGhIj', title: '漫画', description: '説明', tags: ['SF', '技術書'], coverUrl: 'https://hub.example/public/sid/AbCdEfGhIj/og.png?v=1', modifiedAt: 1234 });
        expect(hubCaptured.index[0].publishedAt).toBeGreaterThan(0);   // 初回公開 (lastBuiltAt 無し) は現在時刻
    });

    it('索引 (ADR-099): published=false の記事は index に含めない', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', siteId: 'sid' };
        const app = makeApp({
            articles: [{ id: 'p1', published: true, publicId: 'AAAAAAAAAA' }, { id: 'p2', published: false, publicId: 'BBBBBBBBBB' }],
            build: async (arts) => ({
                files: arts.map(a => ({ path: `${a.publicId}/index.html`, content: 'x' })),
                articles: arts.map(a => ({ id: a.id, publicId: a.publicId, title: a.id })), leak: [], errors: []
            })
        });
        await new BookshelfExporter(app).publishArticles(['p1', 'p2']);
        expect(hubCaptured.index.map(e => e.publicId)).toEqual(['AAAAAAAAAA']);
    });

    it('索引 (ADR-099): GitHub 公開経路では索引の同送先 (ハブの publishSite) を一切呼ばない = 自前公開は索引に入らない', async () => {
        // mockConfig は beforeEach で target='github'
        const app = makeApp({ articles: [{ id: 'p1', published: true }] });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(captured.commits.length).toBe(1);   // GitHub には push した
        expect(hubCaptured.calls).toBe(0);         // ハブへは送っていない (index も無い)
        expect(hubCaptured.index).toBeNull();
    });

    it('build が返した ownTag を publishSite に転送する (/go の Plus 解決用, ADR-034追補)', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', siteId: 'sid' };
        const app = makeApp({
            articles: [{ id: 'p1', published: true }],
            build: async (articles, opts) => ({
                files: [{ path: 'index.html', content: 't' }], articles: [{ id: 'p1', slug: 'x' }],
                leak: [], errors: [], ownTag: 'mytag-22', _opts: opts
            })
        });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(hubCaptured.affiliateTag).toBe('mytag-22');
    });

    it('S6 (ADR-076): username 設定済み (bookshelfBase あり) ならそちらを siteBaseUrl に使う', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', bookshelfBase: 'https://bookshelf.asayake.org/taro-books/', siteId: 'sid' };
        let captured_opts;
        const app = makeApp({
            articles: [{ id: 'p1', published: true }],
            build: async (articles, opts) => { captured_opts = opts; return { files: [{ path: 'index.html', content: 't' }], articles: [{ id: 'p1', slug: 'x' }], leak: [], errors: [] }; }
        });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(captured_opts.siteBaseUrl).toBe('https://bookshelf.asayake.org/taro-books/');
        expect(captured_opts.siteId).toBe('sid'); // /go アフィリンクは siteId ベースのまま (無改修)
    });

    it('S6 (ADR-076): username 未設定 (移行未了・bookshelfBase 無し) は従来どおり publicBase を使う', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', siteId: 'sid' };
        let captured_opts;
        const app = makeApp({
            articles: [{ id: 'p1', published: true }],
            build: async (articles, opts) => { captured_opts = opts; return { files: [{ path: 'index.html', content: 't' }], articles: [{ id: 'p1', slug: 'x' }], leak: [], errors: [] }; }
        });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(captured_opts.siteBaseUrl).toBe('https://hub.example/public/sid/');
    });

    it('ハブ未ログインなら中止', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: '', apiBase: '' };
        const exporter = new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] }));
        await expect(exporter.publishArticles(['p1'])).rejects.toThrow(/ログインしていません/);
    });

    it('dryRun(hub) は publishSite を呼ばず write 一覧を返す', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/' };
        const r = await new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] })).publishArticles(['p1'], { dryRun: true });
        expect(r.dryRun).toBe(true);
        expect(r.target).toBe('hub');
        expect(hubCaptured.files).toBeNull();
        expect(r.writeEntries).toEqual(['manga/index.html']);
    });

    it('S6 (ADR-076): dryRun(hub) の siteUrl は bookshelfBase 設定済みならそちらを使う', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', bookshelfBase: 'https://bookshelf.asayake.org/taro-books/' };
        const r = await new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] })).publishArticles(['p1'], { dryRun: true });
        expect(r.siteUrl).toBe('https://bookshelf.asayake.org/taro-books/');
    });

    it('S6 (ADR-076): bookshelfBase 未設定 (移行未了) の dryRun(hub) siteUrl は従来どおり publicBase', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/' };
        const r = await new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] })).publishArticles(['p1'], { dryRun: true });
        expect(r.siteUrl).toBe('https://hub.example/public/sid/');
    });
});

describe('公開先の一覧を読めない時', () => {
    it('消さずに続ける (記事のページは送る)', async () => {
        listThrow = true;
        await new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] })).publishArticles(['p1']);
        expect(captured.commits.length).toBe(1);
        expect(captured.deletes).toEqual([]);
    });
});

describe('記事一覧の読込失敗 (例外の握り潰し防止)', () => {
    it('publishArticleStore.load() が失敗したら公開を中止し push しない', async () => {
        const app = makeApp({ articles: [{ id: 'p1', published: true }] });
        app.publishArticleStore.load = async () => { throw new Error('ハブの認証が失効しました'); };
        const exporter = new BookshelfExporter(app);
        await expect(exporter.publishArticles(['p1'])).rejects.toThrow('ハブの認証が失効しました');
        expect(captured.commits.length).toBe(0);
    });

    it('dryRun でも load() 失敗時は write 一覧を返さず中止する', async () => {
        const app = makeApp({ articles: [{ id: 'p1', published: true }] });
        app.publishArticleStore.load = async () => { throw new Error('read failed'); };
        const exporter = new BookshelfExporter(app);
        await expect(exporter.publishArticles(['p1'], { dryRun: true })).rejects.toThrow('read failed');
    });
});

describe('ガード', () => {
    it('公開先 repo 未設定なら中止', async () => {
        mockConfig.publish = { target: 'github', owner: '', repo: '', branch: 'main' };
        const exporter = new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] }));
        await expect(exporter.publishArticles(['p1'])).rejects.toThrow(/公開先リポジトリ/);
    });

    it('generator が leak を返したら push せず中止', async () => {
        const app = makeApp({
            articles: [{ id: 'p1', published: true }],
            build: async () => ({ files: [{ path: 'index.html', content: 'x' }], articles: [{ id: 'p1', slug: 'x' }], leak: ['MyVault (index.html)'], errors: [] })
        });
        const exporter = new BookshelfExporter(app);
        await expect(exporter.publishArticles(['p1'])).rejects.toThrow(/個人情報/);
        expect(captured.commits.length).toBe(0);
    });
});

describe('Pages URL の特例', () => {
    it('repo が <owner>.github.io ならルート', async () => {
        mockConfig.publish = { target: 'github', owner: 'hahero-asayake', repo: 'hahero-asayake.github.io', branch: 'main' };
        const exporter = new BookshelfExporter(makeApp({ articles: [{ id: 'p1', published: true }] }));
        const r = await exporter.publishArticles(['p1']);
        expect(r.siteUrl).toBe('https://hahero-asayake.github.io/');
    });
});

describe('プラグイン公開スナップショット収集 (_collectPluginPublishData, ADR-042)', () => {
    it('publishable プラグインの publish.json から footerNote だけ集める (壊れ/空/無は除外・コード非実行)', async () => {
        const app = makeApp({ articles: [] });
        app._collectPublishablePluginIds = async () => new Set(['pc', 'broken', 'empty', 'nofile']);
        const store = {
            pc: JSON.stringify({ footerNote: '  ひとこと  ' }),
            broken: '{ not json',
            empty: JSON.stringify({ footerNote: '   ' }),
            nofile: null
        };
        app.pluginAPI = { readPluginFile: async (id) => store[id] };
        const out = await new BookshelfExporter(app)._collectPluginPublishData();
        expect(out).toEqual([{ id: 'pc', footerNote: 'ひとこと' }]);
    });

    it('収集した publishData が generator.build に渡る (配線)', async () => {
        let opts = null;
        const app = makeApp({
            articles: [{ id: 'p1', published: true }],
            build: async (articles, o) => { opts = o; return { files: [{ path: 'index.html', content: 't' }], articles: articles.map(a => ({ id: a.id, slug: a.id })), leak: [], errors: [] }; }
        });
        app._collectPublishablePluginIds = async () => new Set(['pc']);
        app.pluginAPI = { readPluginFile: async () => JSON.stringify({ footerNote: 'hi' }) };
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(opts.publishData).toEqual([{ id: 'pc', footerNote: 'hi' }]);
    });

    it('収集器の前提が無い旧 app でも空配列で安全 (後方互換)', async () => {
        const out = await new BookshelfExporter(makeApp({ articles: [] }))._collectPluginPublishData();
        expect(out).toEqual([]);
    });
});

describe('名前・アイコン・一覧は送らない (イシュー#966・正本はハブの管理画面)', () => {
    it('build に v2:true を渡し、公開プロフィール・アイコン・配色は渡さない。publishSite の profile は null', async () => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/' };
        let opts = null;
        const app = makeApp({ articles: [{ id: 'p1', published: true }], build: async (arts, o) => { opts = o; return { files: [{ path: 's/index.html', content: 'x' }], articles: [{ id: 'p1', slug: 's' }], leak: [], errors: [] }; } });
        let read = 0;
        app.publishArticleStore.loadAvatar = async () => { read++; return null; };
        app.publishArticleStore.loadSiteTheme = async () => { read++; return 'x'; };
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(opts.v2).toBe(true);
        for (const k of ['publicProfile', 'publicAvatar', 'publicByline', 'publicAuthorBox', 'siteThemeColor', 'indexItems', 'profilePart']) expect(k in opts).toBe(false);
        expect(read).toBe(0);
        expect(hubCaptured.profile).toBeNull();
    });
});
