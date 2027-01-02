// イシュー#1162: Kindle のハイライト (private/highlights.json・1ファイル) を2台で取り込んだ時、この端末が見た後に相手が取り込んだ本を消さず、
// 画面を読み込み直さなくても取り込める。取り込む前に保存先を読み直し、本 (ASIN) の単位で合わせる (HighlightsStore.replaceAll)。
// 1台だけの時は今までどおり丸ごと置き換える (highlights-934)。保存先はハブ・GitHub・この端末のフォルダの3つ
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeHub, makeGitHub } from './helpers/two-device-stores.js';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');
await import('../../js/highlights-store.js');
const { HighlightsStore, LocalFSAdapter, BookshelfStorage } = window;

const PATH = HighlightsStore.PATH;
const A1 = 'B000000001'; const B1 = 'B000000002'; const C1 = 'B000000003';
const book = (...texts) => ({ title: '本', author: '著', items: texts.map((text) => ({ text })) });
const file = (importedAt, books) => ({ version: 1, source: 'kindle-notebook', importedAt, stats: HighlightsStore.statsOf(books), books });
const T0 = '2026-12-01T00:00:00.000Z'; const T1 = '2026-12-02T00:00:00.000Z'; const T2 = '2026-12-03T00:00:00.000Z';

// フォルダの模擬 (1つのフォルダを2台が見る)
function makeFolder() {
    const files = new Map();
    const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
    const handle = (prefix) => ({
        async getDirectoryHandle(name) { return handle(`${prefix}${name}/`); },
        async getFileHandle(name, { create = false } = {}) {
            const p = prefix + name;
            if (!files.has(p) && !create) throw notFound();
            return { getFile: async () => ({ text: async () => files.get(p) }), createWritable: async () => { let b = ''; return { write: async (t) => { b += t; }, close: async () => { files.set(p, b); } }; } };
        }
    });
    const root = handle('');
    return { seed: async (p, t) => { files.set(p, t); }, text: (p) => files.get(p), device() { const adapter = new LocalFSAdapter(); adapter.setDirHandle(root); return { adapter, storage: new BookshelfStorage(adapter) }; } };
}

beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* 無視 */ }
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe.each([['ハブ', makeHub], ['GitHub', makeGitHub], ['この端末のフォルダ', makeFolder]])('#1162 %s: 2台でハイライトを取り込む', (name, make) => {
    let R; let A; let B;
    const device = () => { const d = R.device(); return { ...d, hl: new HighlightsStore({ getStorage: () => d.storage }) }; };
    const seed = (importedAt, books) => R.seed(PATH, JSON.stringify(file(importedAt, books), null, 2));
    const saved = () => JSON.parse(R.text(PATH));
    const savedBooks = () => Object.keys(saved().books).sort();
    beforeEach(() => { R = make(); A = device(); B = device(); });

    it('この端末が見た後に相手が別の本を取り込んでいても、1回で取り込めて、相手が足した本が残る', async () => {
        await seed(T0, { [A1]: book('前から') });
        await A.hl.info(); await B.hl.info();
        await B.hl.replaceAll({ importedAt: T1, books: { [A1]: book('前から'), [B1]: book('Bが足した') } });
        const r = await A.hl.replaceAll({ importedAt: T2, books: { [A1]: book('前から', 'Aが足した') } });
        expect(savedBooks()).toEqual([A1, B1]);
        expect(saved().books[A1]).toEqual(book('前から', 'Aが足した'));
        expect(saved()).toMatchObject({ importedAt: T2, stats: { books: 2, items: 3, limitedBooks: 0 } });
        expect(r).toEqual({ importedAt: T2, stats: saved().stats });
        expect((await A.hl.get(B1)).items).toEqual([{ text: 'Bが足した' }]); // 開いている画面にも出る
        // 続けて取り込み直すと、今までどおり置き換わる
        await A.hl.replaceAll({ books: { [A1]: book('A') } });
        expect(savedBooks()).toEqual([A1]);
    });

    it('見た時にはまだ無く、その後に相手が初めて取り込んだ時も、相手の本が残る', async () => {
        expect(await A.hl.info()).toBeNull();
        await B.hl.replaceAll({ importedAt: T1, books: { [B1]: book('B') } });
        await A.hl.replaceAll({ importedAt: T2, books: { [A1]: book('A') } });
        expect(savedBooks()).toEqual([A1, B1]);
    });

    it('相手が取り込んでいなければ、今までどおり丸ごと置き換わる', async () => {
        await seed(T0, { [A1]: book('1'), [C1]: book('消える') });
        await A.hl.info();
        await A.hl.replaceAll({ importedAt: T1, books: { [A1]: book('2') } });
        expect(savedBooks()).toEqual([A1]);
    });

    it('この端末がまだ中身を読めていない時は、今までどおり丸ごと置き換わる', async () => {
        await seed(T0, { [C1]: book('前から') });
        await A.hl.replaceAll({ importedAt: T1, books: { [A1]: book('A') } });
        expect(savedBooks()).toEqual([A1]);
    });

    it('読み直せない時は何も書かず例外。次に押すと読む所からやり直して取り込める', async () => {
        await seed(T0, { [A1]: book('1') });
        await A.hl.info();
        await seed(T1, { [A1]: book('1'), [B1]: book('B') });
        const before = R.text(PATH);
        const read = A.adapter.readText;
        A.adapter.readText = async () => { throw new Error('network'); };
        await expect(A.hl.replaceAll({ importedAt: T2, books: { [A1]: book('2') } })).rejects.toThrow('network');
        expect(R.text(PATH)).toBe(before);
        A.adapter.readText = read;
        await A.hl.replaceAll({ importedAt: T2, books: { [A1]: book('2') } });
        expect(savedBooks()).toEqual([A1, B1]);
    });

    it('読み直してから書くまでの間に割り込まれたら、1回だけ読み直して合わせ直す。また割り込まれたら書かずに例外になり、もう一度押すと取り込める', async () => {
        await seed(T0, { [A1]: book('1') });
        await A.hl.info();
        let cut = 1; let n = 0;
        const batch = A.storage.syncBatch.bind(A.storage);
        A.storage.syncBatch = async (...args) => {
            if (cut > 0) { cut--; n++; await seed(`2026-12-02T00:00:0${n}.000Z`, { [A1]: book('1'), [B1]: book(`割り込み${n}`) }); }
            return batch(...args);
        };
        await A.hl.replaceAll({ importedAt: T2, books: { [A1]: book('2') } });
        expect(saved().books).toEqual({ [A1]: book('2'), [B1]: book('割り込み1') });
        cut = 2;
        const err = await A.hl.replaceAll({ books: { [A1]: book('3') } }).catch((e) => e);
        expect(err.name).toMatch(/RemoteChangedError$/);
        expect(saved().books).toEqual({ [A1]: book('1'), [B1]: book('割り込み3') }); // 相手の中身のまま
        await A.hl.replaceAll({ books: { [A1]: book('3') } });
        expect(saved().books).toEqual({ [A1]: book('3'), [B1]: book('割り込み3') });
    });

    if (name !== 'この端末のフォルダ') it('取り込む前の読み直しは、端末の控えでなく保存先まで行く', async () => {
        await seed(T0, { [A1]: book('1') });
        await A.hl.info();
        await seed(T1, { [A1]: book('1'), [B1]: book('B') });
        const seen = []; const send = globalThis.fetch;
        globalThis.fetch = (url, init = {}) => { seen.push(`${init.method || 'GET'} ${decodeURIComponent(new URL(String(url)).pathname)}`); return send(url, init); };
        await A.hl.replaceAll({ importedAt: T2, books: { [A1]: book('2') } });
        const list = name === 'GitHub' ? /^GET .*\/git\/ref/ : /^GET \/data\/private$/; // 版の一覧を取り直す
        const write = seen.findIndex((x) => /^(POST|PATCH|PUT) /.test(x));
        expect(seen.slice(0, write).some((x) => list.test(x))).toBe(true);
        expect(seen.slice(0, write).some((x) => x.startsWith('GET ') && x.endsWith('/private/highlights.json'))).toBe(true);
    });
});

describe('HighlightsStore.mergeImport (合わせ方の表)', () => {
    const mine = file(T2, { [A1]: book('今回') });
    const merge = (base, remote) => HighlightsStore.mergeImport(base, remote, mine).books;
    it.each([
        ['元が無い (読めていない)', undefined, file(T1, { [B1]: book('B') }), { [A1]: book('今回') }],
        ['保存先に無い', file(T0, { [C1]: book('c') }), null, { [A1]: book('今回') }],
        ['誰も取り込んでいない', file(T0, { [A1]: book('1'), [C1]: book('c') }), file(T0, { [A1]: book('1'), [C1]: book('c') }), { [A1]: book('今回') }],
        ['相手が足した本は残す', file(T0, { [A1]: book('1') }), file(T1, { [A1]: book('1'), [B1]: book('B') }), { [A1]: book('今回'), [B1]: book('B') }],
        ['相手が変えた本は残す', file(T0, { [B1]: book('b') }), file(T1, { [B1]: book('b', 'b2') }), { [A1]: book('今回'), [B1]: book('b', 'b2') }],
        ['元と同じ本は消える', file(T0, { [C1]: book('c') }), file(T1, { [C1]: book('c'), [B1]: book('B') }), { [A1]: book('今回'), [B1]: book('B') }],
        ['同じ本は今回の中身', file(T0, { [A1]: book('1') }), file(T1, { [A1]: book('相手') }), { [A1]: book('今回') }],
        ['元が空 (見た時に無かった)', null, file(T1, { [B1]: book('B') }), { [A1]: book('今回'), [B1]: book('B') }]
    ])('%s', (_n, base, remote, want) => { expect(merge(base, remote)).toEqual(want); });

    it('stats を数え直し、渡した物は変えない', () => {
        const base = file(T0, {}); const remote = file(T1, { [B1]: { ...book('B', 'B2'), limited: true } }); const copy = structuredClone([base, remote, mine]);
        expect(HighlightsStore.mergeImport(base, remote, mine)).toMatchObject({ importedAt: T2, stats: { books: 2, items: 3, limitedBooks: 1 } });
        expect([base, remote, mine]).toEqual(copy);
    });
});
