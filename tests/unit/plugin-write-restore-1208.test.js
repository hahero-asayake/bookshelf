// 拡張のファイルを書く所 (_writePluginFiles・イシュー#1208)。フォルダで途中で書けなくなった時、前の中身へ戻す。
// 本物の LocalFSAdapter と BookshelfStorage を通し、容量の決まったフォルダだけを模擬する。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/sync-failure.js');
await import('../../js/storage.js');
await import('../../js/plugin-loader.js');
const { LocalFSAdapter, BookshelfStorage, BookshelfPluginLoader } = window;

/** 容量 cap 字のフォルダ。本物と同じく、書き終えるまで前の中身が残る (その間は両方の分の空きが要る)。作っただけで空のファイルができる */
function folder(files, cap) {
    const m = new Map(Object.entries(files));
    const used = () => [...m.values()].reduce((n, t) => n + t.length, 0);
    const missing = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
    const dir = (prefix) => ({
        name: 'X',
        getDirectoryHandle: async (name, { create = false } = {}) => {
            const p = `${prefix}${name}/`;
            if (!create && ![...m.keys()].some((k) => k.startsWith(p))) throw missing();
            return dir(p);
        },
        getFileHandle: async (name, { create = false } = {}) => {
            const p = prefix + name;
            if (!m.has(p)) { if (!create) throw missing(); m.set(p, ''); }
            return {
                getFile: async () => ({ text: async () => m.get(p) }),
                createWritable: async () => {
                    let buf = '';
                    return {
                        write: async (t) => {
                            buf += t;
                            if (used() + buf.length > cap.value) throw Object.assign(new Error('quota exceeded'), { name: 'QuotaExceededError' });
                        },
                        close: async () => { m.set(p, buf); }
                    };
                }
            };
        },
        removeEntry: async (name) => { if (!m.delete(prefix + name)) throw missing(); }
    });
    return { m, handle: dir('') };
}
function open(files, cap) {
    const f = folder(files, cap);
    const adapter = new LocalFSAdapter();
    adapter.setDirHandle(f.handle);
    const loader = new BookshelfPluginLoader({ syncMethod: 'local', storage: new BookshelfStorage(adapter), _isSyncReady: () => true, userData: {} });
    return { files: f.m, loader };
}
const of = (m) => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)));
const P = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`plugins/p/${k}`, v]));

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('_writePluginFiles (フォルダ)', () => {
    const next = { 'manifest.json': 'M'.repeat(20), 'index.js': 'I'.repeat(40), 'data/extra.txt': 'E'.repeat(60) };

    it('新しく足す: どこで空きが尽きても、作った物が残らない', async () => {
        for (let free = 0; free < 120; free += 7) {
            const { files, loader } = open({ 'private/library.json': '{}' }, { value: 2 + free });
            await expect(loader._writePluginFiles('p', next, 'm')).rejects.toMatchObject({ name: 'QuotaExceededError' });
            expect(of(files), `空き ${free}`).toEqual({ 'private/library.json': '{}' });
        }
    });
    it('上書きで足す: どこで空きが尽きても、前の版に戻り、新しいファイルは残らない', async () => {
        const old = P({ 'manifest.json': 'm'.repeat(15), 'index.js': 'i'.repeat(30) });
        for (let free = 0; free < 60; free += 5) {
            const { files, loader } = open(old, { value: 45 + free });
            await expect(loader._writePluginFiles('p', next, 'm')).rejects.toMatchObject({ name: 'QuotaExceededError' });
            expect(of(files), `空き ${free}`).toEqual(of(new Map(Object.entries(old))));
        }
    });
    it('失敗した後に空きが戻れば、もう一度足せる (控えとずれて「他の場所で変わった」と止まらない)', async () => {
        const cap = { value: 90 };
        const { files, loader } = open(P({ 'manifest.json': 'm'.repeat(15), 'index.js': 'i'.repeat(30) }), cap);
        await expect(loader._writePluginFiles('p', next, 'm')).rejects.toBeTruthy();
        cap.value = 1000;
        await loader._writePluginFiles('p', next, 'm');
        expect(of(files)).toEqual(of(new Map(Object.entries(P(next)))));
    });
    it('manifest.json を最後に書く', async () => {
        const { loader } = open({}, { value: 1000 });
        const order = vi.spyOn(loader.app.storage, 'syncBatch');
        await loader._writePluginFiles('p', next, 'm');
        expect(order.mock.calls[0][0].map((e) => e.path)).toEqual(['plugins/p/index.js', 'plugins/p/data/extra.txt', 'plugins/p/manifest.json']);
    });
    it('書く前に他の場所で変わって止まった時は、相手の中身に触らない', async () => {
        const { files, loader } = open(P({ 'manifest.json': 'm', 'index.js': 'i' }), { value: 1000 });
        const real = loader.app.storage.syncBatch.bind(loader.app.storage);
        loader.app.storage.syncBatch = async (...a) => { files.set('plugins/p/index.js', '相手の中身'); return real(...a); };
        await expect(loader._writePluginFiles('p', next, 'm')).rejects.toMatchObject({ name: 'LocalRemoteChangedError' });
        expect(of(files)).toEqual({ 'plugins/p/index.js': '相手の中身', 'plugins/p/manifest.json': 'm' });
    });
});
