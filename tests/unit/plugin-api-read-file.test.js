// readPluginFile の契約 (イシュー#809・ADR): ファイルが無い→null／読めない (通信・権限)・未接続→例外。
// forPlugin(id).readPluginFile から、BookshelfStorage と保存先の模擬 (adapter) を通して見る。
// 保存先3種の readText は「無い＝null・読めない＝例外」を分けている (local-fs/github/hub-adapter)。
import { describe, it, expect } from 'vitest';

await import('../../js/storage.js');
await import('../../js/plugin-api.js');
const BookshelfStorage = window.BookshelfStorage;
const BookshelfPluginAPI = window.BookshelfPluginAPI;

function makeAdapter(files, failPaths = new Set()) {
    return {
        reads: [],
        async readText(path) {
            this.reads.push(path);
            if (failPaths.has(path)) throw new Error('HTTP 500');
            return Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null;
        },
    };
}

function makeApp({ ready = true, adapter }) {
    return {
        books: [],
        userData: { settings: {}, notes: {} },
        storage: new BookshelfStorage(adapter),
        _isSyncReady: () => ready,
    };
}

describe('readPluginFile: 無い→null／読めない・未接続→例外', () => {
    it('在るファイルは中身を返す (plugins/<id>/data/ の下を読む)', async () => {
        const adapter = makeAdapter({ 'plugins/p1/data/a.json': '{"x":1}' });
        const api = new BookshelfPluginAPI(makeApp({ adapter })).forPlugin('p1');
        await expect(api.readPluginFile('a.json')).resolves.toBe('{"x":1}');
        expect(adapter.reads).toEqual(['plugins/p1/data/a.json']);
    });
    it('ファイルが無い → null', async () => {
        const adapter = makeAdapter({});
        const api = new BookshelfPluginAPI(makeApp({ adapter })).forPlugin('p1');
        await expect(api.readPluginFile('nope.json')).resolves.toBeNull();
    });
    it('読めない (保存先が例外) → 例外 (null にしない＝「無い」と区別できる)', async () => {
        const adapter = makeAdapter({ 'plugins/p1/data/a.json': 'old' }, new Set(['plugins/p1/data/a.json']));
        const api = new BookshelfPluginAPI(makeApp({ adapter })).forPlugin('p1');
        await expect(api.readPluginFile('a.json')).rejects.toThrow('HTTP 500');
    });
    it('未接続 → 例外 (writePluginFile と同じ文)・保存先は読まない', async () => {
        const adapter = makeAdapter({ 'plugins/p1/data/a.json': 'x' });
        const api = new BookshelfPluginAPI(makeApp({ ready: false, adapter })).forPlugin('p1');
        await expect(api.readPluginFile('a.json')).rejects.toThrow('保存先が未接続です');
        await expect(api.writePluginFile('a.json', 'y')).rejects.toThrow('保存先が未接続です');
        expect(adapter.reads).toEqual([]);
    });
    it('.. を含む相対パスは例外のまま', async () => {
        const api = new BookshelfPluginAPI(makeApp({ adapter: makeAdapter({}) })).forPlugin('p1');
        await expect(api.readPluginFile('../x')).rejects.toThrow('..');
    });
});
