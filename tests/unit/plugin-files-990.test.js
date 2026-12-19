// listPluginFiles / deletePluginFile / openMarkdownEditor の契約 (イシュー#990)。
// forPlugin(id) の口から、BookshelfStorage と保存先の模擬 (adapter) を通して見る (関数の直呼びで済ませない)。
// 契約: plugins/<id>/data/ の中だけ・.. 不可・未接続は例外・無いファイルの削除は成功・一覧はファイル名の配列。
import { describe, it, expect } from 'vitest';

await import('../../js/storage.js');
await import('../../js/plugin-api.js');
const BookshelfStorage = window.BookshelfStorage;
const BookshelfPluginAPI = window.BookshelfPluginAPI;

// バッチの無い保存先 (local-fs と同じ形): syncBatch の delete は deleteFile を順に呼ぶ
function makeAdapter(files, { failList = false } = {}) {
    return {
        deletes: [], lists: [],
        async readText(path) { return Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null; },
        async writeText(path, text) { files[path] = text; },
        async deleteFile(path) { this.deletes.push(path); delete files[path]; },
        async listFiles(dir) {
            this.lists.push(dir);
            if (failList) throw new Error('HTTP 500');
            const pre = `${dir}/`;
            return Object.keys(files).filter((k) => k.startsWith(pre) && !k.slice(pre.length).includes('/')).map((k) => k.slice(pre.length));
        },
    };
}
function makeApp({ ready = true, adapter, extra = {} }) {
    return Object.assign({
        books: [],
        userData: { settings: {}, notes: {} },
        storage: new BookshelfStorage(adapter),
        _isSyncReady: () => ready,
    }, extra);
}

describe('listPluginFiles', () => {
    it('自分の data の直下のファイル名だけを返す (別のプラグインのフォルダは見えない)', async () => {
        const files = { 'plugins/p1/data/a.json': '1', 'plugins/p1/data/b.json': '2', 'plugins/p1/data/sub/c.json': '3', 'plugins/p2/data/x.json': '4' };
        const adapter = makeAdapter(files);
        const api = new BookshelfPluginAPI(makeApp({ adapter })).forPlugin('p1');
        expect((await api.listPluginFiles()).sort()).toEqual(['a.json', 'b.json']);
        expect(await api.listPluginFiles('sub')).toEqual(['c.json']);
        expect(adapter.lists).toEqual(['plugins/p1/data', 'plugins/p1/data/sub']);
    });
    it('未接続・.. ・読めない → 例外', async () => {
        const api = new BookshelfPluginAPI(makeApp({ ready: false, adapter: makeAdapter({}) })).forPlugin('p1');
        await expect(api.listPluginFiles()).rejects.toThrow('未接続');
        const api2 = new BookshelfPluginAPI(makeApp({ adapter: makeAdapter({}) })).forPlugin('p1');
        await expect(api2.listPluginFiles('../p2')).rejects.toThrow('..');
        const api3 = new BookshelfPluginAPI(makeApp({ adapter: makeAdapter({}, { failList: true }) })).forPlugin('p1');
        await expect(api3.listPluginFiles()).rejects.toThrow('HTTP 500');
    });
});

describe('deletePluginFile', () => {
    it('自分の data の下のファイルを保存の束 (delete) で消す・ほかは残る', async () => {
        const files = { 'plugins/p1/data/a.json': '1', 'plugins/p2/data/a.json': '2' };
        const adapter = makeAdapter(files);
        const api = new BookshelfPluginAPI(makeApp({ adapter })).forPlugin('p1');
        await api.deletePluginFile('a.json');
        expect(adapter.deletes).toEqual(['plugins/p1/data/a.json']);
        expect(Object.keys(files)).toEqual(['plugins/p2/data/a.json']);
    });
    it('無いファイルは成功扱い', async () => {
        const api = new BookshelfPluginAPI(makeApp({ adapter: makeAdapter({}) })).forPlugin('p1');
        await expect(api.deletePluginFile('none.json')).resolves.toBeUndefined();
    });
    it('未接続・.. ・空 → 例外 (消さない)', async () => {
        const adapter = makeAdapter({ 'plugins/p2/data/a.json': '2' });
        const off = new BookshelfPluginAPI(makeApp({ ready: false, adapter })).forPlugin('p1');
        await expect(off.deletePluginFile('a.json')).rejects.toThrow('未接続');
        const api = new BookshelfPluginAPI(makeApp({ adapter })).forPlugin('p1');
        await expect(api.deletePluginFile('../../p2/data/a.json')).rejects.toThrow('..');
        await expect(api.deletePluginFile('')).rejects.toThrow();
        expect(adapter.deletes).toEqual([]);
    });
});

describe('openMarkdownEditor', () => {
    it('本体の面に owner=plugin:<id> と値を渡す・関数でない onChange/onDone は渡さない', async () => {
        const calls = [];
        const handle = { close() {}, getValue() { return ''; }, setValue() {} };
        const app = makeApp({ adapter: makeAdapter({}), extra: { _openMdFace: async (o) => { calls.push(o); return handle; } } });
        const api = new BookshelfPluginAPI(app).forPlugin('p1');
        const onDone = () => true;
        await expect(api.openMarkdownEditor({ title: '題', value: '本文', onDone, onChange: 'x' })).resolves.toBe(handle);
        expect(calls[0]).toMatchObject({ owner: 'plugin:p1', title: '題', value: '本文', placeholder: '', onChange: null, onDone });
    });
    it('本体に面が無い時は null', async () => {
        const api = new BookshelfPluginAPI(makeApp({ adapter: makeAdapter({}) })).forPlugin('p1');
        await expect(api.openMarkdownEditor({ value: 'a' })).resolves.toBeNull();
    });
});
