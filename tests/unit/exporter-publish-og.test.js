// BookshelfExporter × og.png (S5・ADR-098)
//  - 送り先が GitHub でもハブでも、og.png は base64 のまま送る (入力が前と同じ ogUnchanged でも送る)。
//  - 公開後に記事の ogHash を保存する。exporter は ogImage:true で build を呼ぶ。
import { describe, it, expect, beforeEach } from 'vitest';

let mockConfig;
let listing;
const captured = { entries: [], deletes: [], commits: [] };

globalThis.SyncConfigManager = { load: () => mockConfig };
globalThis.GitHubAdapter = class {
    constructor(opts) { this.opts = opts; }
    async listFiles(dir) { return (listing[dir] || { files: [] }).files; }
    async listDirs(dir) { return (listing[dir] || { dirs: [] }).dirs || []; }
    async readText() { return null; }
    beginBatch() {}
    addBatchEntry(path, content, encoding) { captured.entries.push({ path, content, encoding }); }
    addBatchDelete(path) { captured.deletes.push(path); }
    async commitBatch(msg) { captured.commits.push(msg); }
};
const hubCaptured = { files: null };
globalThis.HubStorageAdapter = class {
    constructor(opts) { this.opts = opts; }
    async readPublishFile() { return null; }
    async publishSite(files) { hubCaptured.files = files; return { ok: true, siteUrl: 'https://hub.example/x/', published: files.length }; }
};
globalThis.HubAuth = { refreshUsage: async () => {} };

await import('../../js/exporter.js');
const BookshelfExporter = window.BookshelfExporter;

function makeApp({ ogUnchanged }) {
    const updates = [];
    let buildOpts = null;
    return {
        updates, get buildOpts() { return buildOpts; },
        _isSyncReady: () => true, syncMethod: 'local',
        publishArticleStore: { load: async () => [{ id: 'p1', published: true, publicId: 'pid1' }], update: async (id, patch) => { updates.push({ id, patch }); }, ensurePublicId: async () => 'pid1', loadPublished: async () => null, savePublished: async () => {} },
        publishArticleGenerator: {
            build: async (articles, opts) => {
                buildOpts = opts;
                return {
                    files: [
                        { path: 'pid1/index.html', content: 'a' },
                        { path: 'pid1/og.png', content: 'iVBORw0KGgo=', encoding: 'base64', ogHash: 'h1', ogUnchanged }
                    ],
                    articles: [{ id: 'p1', slug: 's', publicId: 'pid1', ogHash: 'h1', title: 't', url: 'pid1/', books: 1 }],
                    leak: [], errors: [], ogSkipped: []
                };
            }
        }
    };
}

beforeEach(() => {
    captured.entries = []; captured.deletes = []; captured.commits = [];
    hubCaptured.files = null;
    mockConfig = { github: { token: 'ghu_x', login: 'o' }, publish: { target: 'github', owner: 'o', repo: 'r', branch: 'main' } };
    listing = { '': { files: ['index.html', 'README.md'], dirs: ['pid1'] }, 'pid1': { files: ['index.html', 'og.png'], dirs: [] } };
});

describe('GitHub 経路', () => {
    it('公開時だけ ogImage:true で build する', async () => {
        const app = makeApp({ ogUnchanged: false });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(app.buildOpts.ogImage).toBe(true);
    });

    it('og.png は base64 のまま書く (encoding を adapter へ渡す)・入力が前と同じでも書く', async () => {
        for (const ogUnchanged of [false, true]) {
            captured.entries = []; captured.deletes = [];
            await new BookshelfExporter(makeApp({ ogUnchanged })).publishArticles(['p1']);
            expect(captured.entries.find(e => e.path === 'pid1/og.png')).toEqual({ path: 'pid1/og.png', content: 'iVBORw0KGgo=', encoding: 'base64' });
            expect(captured.deletes).not.toContain('pid1/og.png');
        }
    });

    it('公開後に記事の ogHash を保存する', async () => {
        const app = makeApp({ ogUnchanged: false });
        await new BookshelfExporter(app).publishArticles(['p1']);
        expect(app.updates[0].patch.ogHash).toBe('h1');
        expect(typeof app.updates[0].patch.lastBuiltAt).toBe('number');
    });
});

describe('ハブ経路', () => {
    beforeEach(() => {
        mockConfig.publish = { target: 'hub' };
        mockConfig.hub = { key: 'hk_x', apiBase: 'https://hub.example', publicBase: 'https://hub.example/public/sid/', siteId: 'sid' };
    });

    it('ogUnchanged でも og.png は必ず送る', async () => {
        const app = makeApp({ ogUnchanged: true });
        await new BookshelfExporter(app).publishArticles(['p1']);
        const og = hubCaptured.files.find(f => f.path === 'pid1/og.png');
        expect(og).toBeTruthy();
        expect(og.encoding).toBe('base64');
        expect(app.buildOpts.ogImage).toBe(true);
        expect(app.updates[0].patch.ogHash).toBe('h1');
    });
});
