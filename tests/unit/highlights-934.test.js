// イシュー#934: ハイライトの保存の口 (HighlightsStore)・プラグイン API の契約・
// GitHub の 1MB 超の読み (git/blobs)・VersionCache の大きさの上限。
// 保存の模擬は BookshelfStorage を本物で通し、adapter だけ差し替える (経路を通す形)。
import { describe, it, expect, beforeEach, vi } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/storage.js');
await import('../../js/highlights-store.js');
await import('../../js/plugin-api.js');
const { HighlightsStore, BookshelfPluginAPI, GitHubAdapter, VersionCache, BookshelfStorage } = globalThis;

const A1 = 'B000000001';
const A2 = 'B000000002';
const sample = () => ({
    books: {
        [A1]: { title: '本1', author: '著1', items: [{ text: 'ひとつ', location: '10' }, { text: 'ふたつ', note: 'メモ' }] },
        [A2]: { title: '本2', author: '著2', items: [{ text: 'みっつ' }], declared: { highlights: 5, notes: 0 }, limited: true, limitedNote: '出版社の上限' }
    }
});

// 書いた物を覚えて読み返すだけの adapter (BookshelfStorage の syncBatch を通す)
function memAdapter() {
    const files = new Map();
    return {
        files,
        failRead: null,
        async readText(p) { if (this.failRead) throw this.failRead; return files.has(p) ? files.get(p) : null; },
        async readJSON(p) { const t = await this.readText(p); return t == null ? null : JSON.parse(t); },
        async writeText(p, t) { files.set(p, t); },
        async writeJSON(p, d) { files.set(p, JSON.stringify(d)); },
        async deleteFile(p) { files.delete(p); },
        async fileExists(p) { return files.has(p); }
    };
}

function makeStore() {
    const adapter = memAdapter();
    const storage = new BookshelfStorage(adapter);
    const events = [];
    const store = new HighlightsStore({ getStorage: () => storage, isReady: () => true, onUpdated: (d) => events.push(['highlights:updated', d]) });
    return { adapter, storage, store, events };
}

describe('HighlightsStore', () => {
    it('取り込んでいない→null・info も null', async () => {
        const { store } = makeStore();
        expect(await store.get(A1)).toBeNull();
        expect(await store.info()).toBeNull();
    });

    it('読めない→例外。控えを残さない (次は読み直す)', async () => {
        const { store, adapter } = makeStore();
        adapter.failRead = new Error('network');
        await expect(store.get(A1)).rejects.toThrow('network');
        adapter.failRead = null;
        expect(await store.get(A1)).toBeNull();
    });

    it('壊れた JSON・形の違う物は例外', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set('private/highlights.json', '{');
        await expect(store.load()).rejects.toThrow('ハイライトのデータが壊れています');
        adapter.files.set('private/highlights.json', JSON.stringify({ version: 2 }));
        await expect(store.load()).rejects.toThrow('中身が違います');
    });

    it('replaceAll はファイルごと置き換え、stats を数え、highlights:updated を出す', async () => {
        const { store, adapter, events } = makeStore();
        const r = await store.replaceAll({ ...sample(), importedAt: '2026-12-15T12:00:00.000Z' });
        expect(r.stats).toEqual({ books: 2, items: 3, limitedBooks: 1 });
        const saved = JSON.parse(adapter.files.get('private/highlights.json'));
        expect(saved.version).toBe(1);
        expect(saved.source).toBe('kindle-notebook');
        expect(saved.importedAt).toBe('2026-12-15T12:00:00.000Z');
        expect(events).toEqual([['highlights:updated', { importedAt: '2026-12-15T12:00:00.000Z', stats: { books: 2, items: 3, limitedBooks: 1 }, reason: 'import' }]]);
        const b2 = await store.get(A2);
        expect(b2).toMatchObject({ limited: true, limitedNote: '出版社の上限', declared: { highlights: 5, notes: 0 }, importedAt: '2026-12-15T12:00:00.000Z' });
        // 2回目は前の本が残らない (全置換)
        await store.replaceAll({ books: { [A2]: { title: '本2', items: [{ text: 'よっつ' }] } } });
        const saved2 = JSON.parse(adapter.files.get('private/highlights.json'));
        expect(Object.keys(saved2.books)).toEqual([A2]);
        expect(await store.get(A1)).toBeNull();
    });

    it('replaceAll は形の違う物を書かない', async () => {
        const { store, adapter, events } = makeStore();
        await expect(store.replaceAll({ books: { BAD: { items: [] } } })).rejects.toThrow('ASIN');
        await expect(store.replaceAll({ books: { [A1]: { items: [{ note: 'x' }] } } })).rejects.toThrow('text');
        expect(adapter.files.has('private/highlights.json')).toBe(false);
        expect(events).toEqual([]);
    });

    it('invalidate で控えを捨て、次は保存先から読み直す (別の端末の取込が入る)', async () => {
        const { store, adapter, events } = makeStore();
        expect(await store.get(A1)).toBeNull();
        adapter.files.set('private/highlights.json', JSON.stringify({ version: 1, importedAt: '2026-12-01T00:00:00Z', stats: {}, books: sample().books }));
        expect(await store.get(A1)).toBeNull(); // 控えのまま
        store.invalidate();
        expect(events.at(-1)).toEqual(['highlights:updated', { reason: 'reload' }]);
        expect((await store.get(A1)).items).toHaveLength(2);
    });

    it('未接続は例外', async () => {
        const store = new HighlightsStore({ getStorage: () => ({}), isReady: () => false });
        await expect(store.load()).rejects.toThrow('未接続');
    });
});

describe('プラグイン API: getHighlights / getHighlightsInfo', () => {
    function makeApi(ready = true) {
        const { store } = makeStore();
        const app = { highlights: store, _isSyncReady: () => ready };
        const api = new BookshelfPluginAPI(app);
        return { api: api.forPlugin('p1'), store };
    }
    it('forPlugin から出し、無い→null・在る→本の中身', async () => {
        const { api, store } = makeApi();
        expect(await api.getHighlights(A1)).toBeNull();
        expect(await api.getHighlightsInfo()).toBeNull();
        await store.replaceAll(sample());
        expect((await api.getHighlights(A1)).items.map(i => i.text)).toEqual(['ひとつ', 'ふたつ']);
        expect((await api.getHighlightsInfo()).stats.items).toBe(3);
    });
    it('未接続は例外 (readPluginFile と同じ契約)', async () => {
        const { api } = makeApi(false);
        await expect(api.getHighlights(A1)).rejects.toThrow('未接続');
    });
});

describe('VersionCache の大きさの上限 (イシュー#934)', () => {
    beforeEach(() => { localStorage.clear(); });
    it('上限以下は今までどおり控え、版が合えば返す', () => {
        const vc = new VersionCache('t934');
        vc.remember('a.json', 'v1', 'x'.repeat(1000));
        expect(new VersionCache('t934').read('a.json', 'v1')).toBe('x'.repeat(1000));
        const atMax = 'y'.repeat(VersionCache.MAX_TEXT_CHARS);
        vc.remember('b.json', 'v1', atMax);
        expect(new VersionCache('t934').read('b.json', 'v1')).toBe(atMax);
    });
    it('上限を超える本文は控えず、前の版の控えも消す＝古い本文を返さない', () => {
        const vc = new VersionCache('t934');
        vc.remember('h.json', 'v1', 'small');
        vc.remember('h.json', 'v2', 'z'.repeat(VersionCache.MAX_TEXT_CHARS + 1));
        const again = new VersionCache('t934');
        expect(again.read('h.json', 'v2')).toBeUndefined();
        expect(again.read('h.json', 'v1')).toBeUndefined();
        expect(localStorage.getItem('t934').length).toBeLessThan(100);
    });
});

describe('GitHubAdapter: 1MB を超えるファイルの読み (イシュー#934)', () => {
    const b64 = (t) => Buffer.from(t, 'utf-8').toString('base64');
    function mock(handlers) {
        const calls = [];
        globalThis.fetch = vi.fn(async (url) => {
            calls.push(String(url));
            if (/\/git\/(refs|commits|trees)\//.test(url)) return new Response('{}', { status: 404 });
            const h = handlers.shift();
            if (!h) throw new Error('no handler ' + url);
            return h(url);
        });
        return calls;
    }
    it('encoding none の時だけ git/blobs/{sha} で取り直す', async () => {
        const big = JSON.stringify({ t: 'あ'.repeat(10) });
        const calls = mock([
            () => new Response(JSON.stringify({ type: 'file', sha: 'bigsha', size: 2000000, encoding: 'none', content: '' }), { status: 200 }),
            () => new Response(JSON.stringify({ sha: 'bigsha', encoding: 'base64', content: b64(big) }), { status: 200 })
        ]);
        const ad = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        ad._shaCacheEnabled = false;
        expect(await ad.readText('private/highlights.json')).toBe(big);
        expect(calls[1]).toBe('https://api.github.com/repos/o/r/git/blobs/bigsha');
    });
    it('1MB 以下 (base64) は blobs を呼ばない＝今までと同じ', async () => {
        const calls = mock([
            () => new Response(JSON.stringify({ type: 'file', sha: 's1', encoding: 'base64', content: b64('small') }), { status: 200 })
        ]);
        const ad = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        ad._shaCacheEnabled = false;
        expect(await ad.readText('a.json')).toBe('small');
        expect(calls.filter(u => u.includes('/git/blobs/'))).toEqual([]);
    });
    it('blobs が読めない時は例外 (空を返さない)', async () => {
        mock([
            () => new Response(JSON.stringify({ type: 'file', sha: 'bigsha', encoding: 'none', content: '' }), { status: 200 }),
            () => new Response('{}', { status: 500 }),
            () => new Response('{}', { status: 500 })
        ]);
        const ad = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        ad._shaCacheEnabled = false;
        await expect(ad.readText('private/highlights.json')).rejects.toThrow('blob');
    });
});
