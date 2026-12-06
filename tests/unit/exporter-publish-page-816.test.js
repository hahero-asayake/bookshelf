// イシュー#816: 自分のページだけの反映 (exporter.exportPublishPage → export({pageOnly}) → build → publishSite / GitHub 1 commit)
//  - 送る files は index.html (とアイコン) だけ・deleteMissing=false・index を送らない・lastBuiltAt を触らない
//  - 公開中の記事を build が落としたら止める・GitHub は一覧を取らず削除なし
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

let mockConfig;
const gh = { entries: [], deletes: [], commits: [], listCalls: 0 };
const hub = { calls: [] };

globalThis.SyncConfigManager = { load: () => mockConfig };
globalThis.GitHubAdapter = class {
    constructor(opts) { this.opts = opts; }
    async listFiles() { gh.listCalls++; return ['index.html', 'p1/index.html', 'README.md']; }
    async listDirs() { gh.listCalls++; return []; }
    beginBatch() {}
    addBatchEntry(path, content, encoding) { gh.entries.push({ path, encoding }); }
    addBatchDelete(path) { gh.deletes.push(path); }
    async commitBatch(msg) { gh.commits.push(msg); }
};
globalThis.HubStorageAdapter = class {
    constructor(opts) { this.opts = opts; }
    async publishSite(files, deleteMissing, affiliateTag, index, profile) {
        hub.calls.push({ files, deleteMissing, index, profile });
        return { ok: true, siteUrl: 'https://bookshelf.example/alice/' };
    }
};
globalThis.HubAuth = { refreshUsage: async () => {} };

await import('../../js/exporter.js');
const BookshelfExporter = window.BookshelfExporter;

const V = '3fa9c1d2';
const fullFiles = (withAvatar) => [
    { path: 'index.html', content: '<!doctype html>top' },
    { path: 'p1/index.html', content: '<!doctype html>art' },
    { path: 'p1/og.png', content: 'iVBO', encoding: 'base64' },
    ...(withAvatar ? [{ path: `avatar-${V}.png`, content: 'iVBO', encoding: 'base64' }] : [])
];

function makeApp({ articles = [{ id: 'p1', published: true }], built, avatar = null, errors = [] } = {}) {
    const app = {
        _isSyncReady: () => true,
        syncMethod: 'hub',
        _updates: [],
        _buildOpts: null,
        _pubProfileForPublish: () => ({ publicProfile: { bio: 'こんにちは', links: [] }, profile: { displayName: 'アリス' } }),
        publishArticleStore: {
            load: async () => articles,
            update: async (id, patch) => { app._updates.push({ id, patch }); },
            ensurePublicId: async () => 'x',
            loadSiteTheme: async () => '',
            loadAvatar: async () => avatar
        },
        publishArticleGenerator: {
            build: async (arts, opts) => {
                app._buildOpts = opts;
                const list = built || arts.map(a => ({ id: a.id, slug: a.id, title: 't', url: a.id + '/', books: 0 }));
                return { files: fullFiles(!!opts.publicAvatar), articles: list, leak: [], errors };
            }
        }
    };
    return app;
}

beforeEach(() => {
    gh.entries = []; gh.deletes = []; gh.commits = []; gh.listCalls = 0;
    hub.calls = [];
    localStorage.removeItem('bookshelf.pubProfile.lastPublishedAt');
    localStorage.removeItem('bookshelf.flag.pubPageReflect');
    // このファイルは切り替え bookshelf.flag.pubPerArticle='0' (今の全記事の出し直しの道・#816 の反映) を固定する。
    // 入 (既定) の反映 reflectProfile は tests/unit/exporter-per-article-896.test.js
    localStorage.setItem('bookshelf.flag.pubPerArticle', '0');
    globalThis.PublicProfile = {
        avatarFlagOn: () => true,
        normalizeAvatar: (a) => (a && a.v === V ? { v: a.v, png: a.png } : null)
    };
    mockConfig = { publish: { target: 'hub' }, hub: { key: 'hk_x', apiBase: 'https://hub.example', bookshelfBase: 'https://bookshelf.example/alice/' } };
});
afterEach(() => { delete globalThis.PublicProfile; localStorage.removeItem('bookshelf.flag.pubPerArticle'); });

describe('ハブ: 自分のページだけの反映', () => {
    it('アイコンが無い時、送る files は index.html だけ・deleteMissing=false・index なし・profile あり・lastBuiltAt を触らない', async () => {
        const app = makeApp();
        const r = await new BookshelfExporter(app).exportPublishPage();
        expect(hub.calls.length).toBe(1);
        const c = hub.calls[0];
        expect(c.files.map(f => f.path)).toEqual(['index.html']);
        expect(c.deleteMissing).toBe(false);
        expect(c.index).toBeNull();
        expect(c.profile).toEqual({ displayName: 'アリス', avatar: null });
        expect(app._updates).toEqual([]);                    // lastBuiltAt / ogHash を書かない
        expect(app._buildOpts.ogImage).toBe(false);          // og.png は描かない
        expect(app._buildOpts.publicProfile).toEqual({ bio: 'こんにちは', links: [] });
        expect(r.pageOnly).toBe(true);
        expect(r.publicUrl).toBe('https://bookshelf.example/alice/');
        expect(Number(localStorage.getItem('bookshelf.pubProfile.lastPublishedAt'))).toBeGreaterThan(0);
    });

    it('アイコンが在る時は avatar-<v>.png も送る (記事の頁・og.png は送らない)', async () => {
        await new BookshelfExporter(makeApp({ avatar: { v: V, png: 'iVBO', updatedAt: 1 } })).exportPublishPage();
        const c = hub.calls[0];
        expect(c.files.map(f => f.path).sort()).toEqual(['avatar-' + V + '.png', 'index.html']);
        expect(c.files.every(f => BookshelfExporter.isPageFile(f.path))).toBe(true);
        expect(c.profile).toEqual({ displayName: 'アリス', avatar: V });
        expect(c.deleteMissing).toBe(false);
    });

    it('記事が0本でも index.html だけで出せる', async () => {
        const app = makeApp({ articles: [] });
        await new BookshelfExporter(app).exportPublishPage();
        expect(hub.calls[0].files.map(f => f.path)).toEqual(['index.html']);
    });

    it('build が公開中の記事を落としたら止め、何も送らず lastPublishedAt も更新しない', async () => {
        const app = makeApp({ articles: [{ id: 'p1', published: true }, { id: 'p2', published: true }], built: [{ id: 'p1', slug: 'p1', title: 't', url: 'p1/', books: 0 }], errors: ['p2: 長文メモを読めません'] });
        await expect(new BookshelfExporter(app).exportPublishPage()).rejects.toThrow(/反映を止めました/);
        expect(hub.calls.length).toBe(0);
        expect(localStorage.getItem('bookshelf.pubProfile.lastPublishedAt')).toBeNull();
    });

    it('errors だけ (記事の数は揃う) でも止める', async () => {
        const app = makeApp({ errors: ['プラグインの読み込みに失敗'] });
        await expect(new BookshelfExporter(app).exportPublishPage()).rejects.toThrow(/反映を止めました/);
        expect(hub.calls.length).toBe(0);
    });

    it('進み具合を load → build → send の順に知らせる', async () => {
        const stages = [];
        await new BookshelfExporter(makeApp()).exportPublishPage({ onProgress: (s) => stages.push(s) });
        expect(stages).toEqual(['load', 'build', 'send']);
    });

    it('通常の公開 (export) は今のまま: 全 files・deleteMissing=true・index あり・lastBuiltAt を書く', async () => {
        const app = makeApp();
        await new BookshelfExporter(app).export();
        const c = hub.calls[0];
        expect(c.files.map(f => f.path)).toContain('p1/index.html');
        expect(c.deleteMissing).toBe(true);
        expect(Array.isArray(c.index)).toBe(true);
        expect(app._updates.length).toBe(1);
        expect(app._buildOpts.ogImage).toBe(true);
    });
});

describe('GitHub: 自分のページだけの反映', () => {
    beforeEach(() => {
        mockConfig = { github: { token: 'ghu_x', login: 'alice' }, publish: { target: 'github', owner: 'alice', repo: 'pub', branch: 'main' } };
    });

    it('一覧を取らず削除なし・index.html (とアイコン) だけを1 commit・serialWrite を通す', async () => {
        const app = makeApp({ avatar: { v: V, png: 'iVBO', updatedAt: 1 } });
        let serial = 0;
        app.storage = { serialWrite: async (fn) => { serial++; return fn(); } };
        const r = await new BookshelfExporter(app).exportPublishPage();
        expect(gh.listCalls).toBe(0);
        expect(gh.deletes).toEqual([]);
        expect(gh.entries.map(e => e.path).sort()).toEqual(['avatar-' + V + '.png', 'index.html']);
        expect(gh.commits.length).toBe(1);
        expect(serial).toBe(1);
        expect(app._updates).toEqual([]);
        expect(r.siteUrl).toBe('https://alice.github.io/pub/');
        expect(Number(localStorage.getItem('bookshelf.pubProfile.lastPublishedAt'))).toBeGreaterThan(0);
    });

    it('通常の公開 (export) でも lastPublishedAt を控える (P4)。切り替え pubPageReflect=0 なら今の形 (控えない)', async () => {
        await new BookshelfExporter(makeApp()).export();
        expect(Number(localStorage.getItem('bookshelf.pubProfile.lastPublishedAt'))).toBeGreaterThan(0);
        localStorage.removeItem('bookshelf.pubProfile.lastPublishedAt');
        localStorage.setItem('bookshelf.flag.pubPageReflect', '0');
        await new BookshelfExporter(makeApp()).export();
        expect(localStorage.getItem('bookshelf.pubProfile.lastPublishedAt')).toBeNull();
    });
});
