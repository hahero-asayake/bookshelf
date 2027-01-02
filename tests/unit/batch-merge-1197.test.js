// イシュー#1197: 2台が同じファイルの別々の項目 (ひとこと・評価・読了日・読書ノートが在る印・設定の項目) を変えた時、まとめ保存
// (BookshelfStorage.syncBatch) は止めずに両方を残す。同じ項目を違う値にした時だけ止め、止めたエラーに何がぶつかったかを載せる。
// ハブ・GitHub・この端末のフォルダの3つで、2台 (この端末 A・相手 B) が同じ保存先を読み書きする形で見る。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeHub, makeGitHub } from './helpers/two-device-stores.js';

await import('../../js/note-fields.js');
await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');
const { LocalFSAdapter, BookshelfStorage, StorageAdapter } = window;

const NOTES = 'private/notes.json';
const SETTINGS = 'private/settings.json';
const LIBRARY = 'private/library.json';
const SHELF = 'private/bookshelves/s1.json';
const MEMO = 'private/books/b1__本.md';
const str = (o) => JSON.stringify(o, null, 2);
const copy = (o) => JSON.parse(JSON.stringify(o));
const put = (path, data) => ({ op: 'put', path, kind: 'json', data });

// フォルダの模擬 (1つのフォルダを2台が見る)。failOn: 書き込みを失敗させるパス。landed は中身が入った後に失敗で返る
function makeFolder() {
    const files = new Map();
    const F = { failOn: null, landed: false, reads: [] };
    const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
    const handle = (prefix) => ({
        async getDirectoryHandle(name) { return handle(`${prefix}${name}/`); },
        async getFileHandle(name, { create = false } = {}) {
            const p = prefix + name;
            if (!files.has(p) && !create) throw notFound();
            return {
                getFile: async () => ({ text: async () => { F.reads.push(p); return files.get(p); } }),
                createWritable: async () => {
                    let b = '';
                    return { write: async (t) => { b += t; }, close: async () => {
                        if (F.failOn === p && !F.landed) throw new Error(`書けない: ${p}`);
                        files.set(p, b);
                        if (F.failOn === p) throw new Error(`結果が分からない: ${p}`);
                    } };
                }
            };
        },
        async removeEntry(name) { if (!files.delete(prefix + name)) throw notFound(); }
    });
    const root = handle('');
    return Object.assign(F, {
        seed: async (p, t) => { files.set(p, t); }, text: (p) => files.get(p),
        device() { const adapter = new LocalFSAdapter(); adapter.setDirHandle(root); return { adapter, storage: new BookshelfStorage(adapter) }; }
    });
}

const STORES = [
    ['ハブ', makeHub, 'HubRemoteChangedError'],
    ['GitHub', makeGitHub, 'GitHubRemoteChangedError'],
    ['端末のフォルダ', makeFolder, 'LocalRemoteChangedError'],
];

const NOTES0 = { b1: { memo: '元', rating: 3 }, b2: { memo: '二冊目' } };
const SETTINGS0 = { affiliateId: '', homeTitle: '元の題', defaults: { view: 'grid' } };
const LIB0 = { exportDate: '2027-01-01T00:00:00.000Z', books: [{ asin: 'b1' }, { asin: 'b2' }] };
const SHELF0 = { books: ['b1'] };

beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* 無視 */ }
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe.each(STORES)('#1197 %s: 2台のまとめ保存', (_name, make, CHANGED) => {
    let R; let A; let B;
    beforeEach(async () => {
        R = make();
        for (const [p, v] of [[NOTES, { notes: NOTES0 }], [SETTINGS, SETTINGS0], [LIBRARY, LIB0], [SHELF, SHELF0]]) await R.seed(p, str(v));
        A = R.device(); B = R.device();
        for (const d of [A, B]) for (const p of [NOTES, SETTINGS, LIBRARY, SHELF]) await d.storage.readJSON(p);
    });
    const saved = (p) => JSON.parse(R.text(p));
    const notesWith = (patch) => { const n = copy(NOTES0); for (const [k, v] of Object.entries(patch)) n[k] = { ...n[k], ...v }; return n; };
    const saveNotes = (d, notes, ...more) => d.storage.syncBatch([...more, put(NOTES, { notes })]);
    const caught = (p) => p.then(() => null, (e) => e);
    // 書く物は保存先の種類によらず「何も書かれていない」を中身で見る
    const all = () => [NOTES, SETTINGS, LIBRARY, SHELF].map((p) => R.text(p));

    it('1. 両方の端末が同じ本に読書ノートの印を付けた時は通る', async () => {
        const marked = notesWith({ b1: { hasDetailMemo: true } });
        await saveNotes(B, marked);
        await saveNotes(A, marked);
        expect(saved(NOTES).notes).toEqual(marked);
    });

    it('2. 相手がひとこと・この端末が読書ノートの印: 両方が残り、合わせた物が呼び手に渡る', async () => {
        const mine = notesWith({ b1: { hasDetailMemo: true } });
        await saveNotes(B, notesWith({ b1: { memo: 'Bのひとこと' } }));
        const { merged } = await A.storage.syncBatch([put(NOTES, { notes: mine })], { withMerged: true });
        const both = { ...NOTES0, b1: { memo: 'Bのひとこと', rating: 3, hasDetailMemo: true } };
        expect(saved(NOTES).notes).toEqual(both);
        expect(Object.keys(A.adapter.lastBatchMerged)).toEqual([NOTES]);
        expect(merged[NOTES].local).toBe(str({ notes: mine }));
        expect(merged[NOTES].merged).toBe(R.text(NOTES));
    });

    it('3. 相手が評価と読了日・この端末がひとこと: 両方が残る。日付の欄 (ratedAt・memoAt) だけではぶつけない', async () => {
        await saveNotes(B, notesWith({ b1: { rating: 5, ratedAt: '2027-01-02T01:00:00.000Z', readDate: '2026-12-31' } }));
        await saveNotes(A, notesWith({ b1: { memo: 'Aのひとこと', memoAt: '2027-01-02T02:00:00.000Z' } }));
        expect(saved(NOTES).notes.b1).toEqual({
            memo: 'Aのひとこと', memoAt: '2027-01-02T02:00:00.000Z', rating: 5, ratedAt: '2027-01-02T01:00:00.000Z', readDate: '2026-12-31'
        });
    });

    it('4. 相手が別の本のひとこと: 両方が残る', async () => {
        await saveNotes(B, notesWith({ b2: { memo: 'Bが直した' } }));
        await saveNotes(A, notesWith({ b1: { memo: 'Aが直した' } }));
        expect(saved(NOTES).notes).toEqual({ b1: { memo: 'Aが直した', rating: 3 }, b2: { memo: 'Bが直した' } });
    });

    it('5. 設定の別の項目: 両方が残る', async () => {
        await B.storage.syncBatch([put(SETTINGS, { ...SETTINGS0, homeTitle: 'Bの題' })]);
        await A.storage.syncBatch([put(SETTINGS, { ...SETTINGS0, affiliateId: 'a-22' })]);
        expect(saved(SETTINGS)).toEqual({ ...SETTINGS0, homeTitle: 'Bの題', affiliateId: 'a-22' });
    });

    it('6. 同じ本のひとことを違う値にした時は止まり、同じまとめ保存のほかのファイルも書かない', async () => {
        await saveNotes(B, notesWith({ b1: { memo: 'Bのひとこと' } }));
        const before = all();
        const mine = notesWith({ b1: { memo: 'Aのひとこと' } });
        for (let i = 0; i < 2; i++) {
            const err = await caught(saveNotes(A, mine, put(SHELF, { books: ['b1', 'b2'] })));
            expect([err && err.name, err && err.path]).toEqual([CHANGED, NOTES]);
            expect(all()).toEqual(before);
            expect(A.adapter.lastBatchMerged || null).toBeNull();
        }
    });

    it('6b. 止めたエラーに、ぶつかった本と項目だけが載る (両方が別々に変えた項目・日付の欄は載らない)', async () => {
        await saveNotes(B, notesWith({ b1: { memo: 'B', memoAt: '2027-01-02T01:00:00.000Z', rating: 5 }, b2: { memo: 'B2' } }));
        const err = await caught(saveNotes(A, notesWith({ b1: { memo: 'A', memoAt: '2027-01-02T02:00:00.000Z', readDate: '2026-12-31' } })));
        expect(err.conflicts).toEqual([{ asin: 'b1', field: 'memo' }]);
    });

    it('6c. 設定の同じ項目: 止まり、項目の名前が載る', async () => {
        await B.storage.syncBatch([put(SETTINGS, { ...SETTINGS0, homeTitle: 'Bの題' })]);
        const err = await caught(A.storage.syncBatch([put(SETTINGS, { ...SETTINGS0, homeTitle: 'Aの題', affiliateId: 'a-22' })]));
        expect([err.name, err.conflicts]).toEqual([CHANGED, [{ key: 'homeTitle' }]]);
    });

    it.each([
        ['library.json', LIBRARY, { ...LIB0, exportDate: '2027-01-02T00:00:00.000Z' }, { ...LIB0, exportDate: '2027-01-02T00:00:01.000Z' }],
        ['本棚のファイル', SHELF, { books: ['b1', 'b2'] }, { books: [] }],
    ])('7. 合わせの対象外 (%s) を相手が変えていた時は、今までどおり止まる', async (_n, path, theirs, mine) => {
        await B.storage.syncBatch([put(path, theirs)]);
        const err = await caught(A.storage.syncBatch([put(path, mine)]));
        expect([err && err.name, err && err.path]).toEqual([CHANGED, path]);
        expect(err.conflicts || []).toEqual([]);
        expect(saved(path)).toEqual(theirs);
    });

    it('8. 合わせた物を手元に入れた形でもう1回保存しても止まらず、相手の値が残る。その後の相手の変更も合わせられる', async () => {
        await saveNotes(B, notesWith({ b1: { rating: 5 } }));
        const { merged } = await A.storage.syncBatch([put(NOTES, { notes: notesWith({ b1: { memo: 'A' } }) })], { withMerged: true });
        const mine = JSON.parse(merged[NOTES].merged).notes;
        mine.b2.memo = 'A2';
        await saveNotes(A, mine);
        expect(saved(NOTES).notes).toEqual({ b1: { memo: 'A', rating: 5 }, b2: { memo: 'A2' } });
        expect(A.adapter.lastBatchMerged || null).toBeNull(); // 前の回の物が残らない
        const theirs = await B.storage.readJSON(NOTES);
        theirs.notes.b1.readDate = '2026-12-31';
        await saveNotes(B, theirs.notes);
        mine.b2.rating = 1;
        await saveNotes(A, mine);
        expect(saved(NOTES).notes).toEqual({ b1: { memo: 'A', rating: 5, readDate: '2026-12-31' }, b2: { memo: 'A2', rating: 1 } });
    });

    it.each([['先', (n, s) => [n, s]], ['後', (n, s) => [s, n]]])('9. 合わせられるファイル (%s) と止まるファイルが混ざる時は、1つも書かず、合わせた物も渡さない', async (_n, order) => {
        await saveNotes(B, notesWith({ b1: { rating: 5 } }), put(SHELF, { books: [] }));
        const before = all();
        const err = await caught(A.storage.syncBatch(order(put(NOTES, { notes: notesWith({ b1: { memo: 'A' } }) }), put(SHELF, { books: ['b1', 'b2'] }))));
        expect([err && err.name, err && err.path]).toEqual([CHANGED, SHELF]);
        expect(all()).toEqual(before);
        expect(A.adapter.lastBatchMerged || null).toBeNull();
    });
});

describe('#1197 合わせて送ったのに、書けたかが分からない・途中で失敗した時: 次の保存で相手の変更を消さない', () => {
    const theirs = { ...copy(NOTES0), b1: { memo: '元', rating: 5 } };
    const mine = { ...copy(NOTES0), b1: { memo: 'A', rating: 3 } };
    const both = { ...copy(NOTES0), b1: { memo: 'A', rating: 5 } };
    const start = async (R) => {
        await R.seed(NOTES, str({ notes: NOTES0 })); await R.seed(SHELF, str(SHELF0));
        const A = R.device(); await A.storage.readJSON(NOTES); await A.storage.readJSON(SHELF);
        await R.seed(NOTES, str({ notes: theirs }));
        return A;
    };
    const save = (A) => A.storage.syncBatch([put(NOTES, { notes: mine }), put(SHELF, { books: ['b1', 'b2'] })]);

    it('10. GitHub: ref の更新が 422 の時は、合わせた物を渡さず、次の保存でもう一度合わせる', async () => {
        const R = makeGitHub(); const A = await start(R);
        const real = globalThis.fetch;
        globalThis.fetch = async (url, init = {}) => (init.method === 'PATCH'
            ? new Response(JSON.stringify({ message: 'Update is not a fast forward' }), { status: 422 }) : real(url, init));
        await expect(save(A)).rejects.toMatchObject({ name: 'GitHubConflictError' });
        expect(A.adapter.lastBatchMerged).toBeNull();
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(theirs);
        globalThis.fetch = real;
        await save(A);
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(both);
        expect(Object.keys(A.adapter.lastBatchMerged)).toEqual([NOTES]);
    });

    // 合わせた物が保存先に入った後、応答だけが消える (method は保存先に入れる要求)
    const loseResponse = async (run, method) => {
        const real = globalThis.fetch;
        globalThis.fetch = async (url, init = {}) => { const res = await real(url, init); if (init.method === method && res.ok) throw new TypeError('Failed to fetch'); return res; };
        await expect(run()).rejects.toThrow();
        globalThis.fetch = real;
    };
    const memoB = { ...copy(NOTES0), b1: { memo: 'B', rating: 3 } };
    const saveB = (A) => A.storage.syncBatch([put(NOTES, { notes: memoB })]);

    it.each([['ハブ', makeHub, 'POST'], ['GitHub', makeGitHub, 'PATCH']])('11. %s: 保存先には入ったが応答が消えた時も、次の保存で相手の変更が残り、手元へも渡る', async (_n, make, method) => {
        const R = make(); const A = await start(R);
        await loseResponse(() => save(A), method);
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(both);
        await save(A);
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(both);
        expect(JSON.parse(A.adapter.lastBatchMerged[NOTES].merged).notes).toEqual(both);
    });

    it('11b. ハブ: 応答が消えた後に、この端末が同じ項目をさらに直しても、止まらずに両方が残る。もう1回応答が消えても同じ', async () => {
        const R = makeHub(); const A = await start(R);
        await loseResponse(() => save(A), 'POST');
        await loseResponse(() => saveB(A), 'POST');
        const want = { ...copy(NOTES0), b1: { memo: 'B', rating: 5 } };
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(want);
        await saveB(A);
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(want);
        expect(JSON.parse(A.adapter.lastBatchMerged[NOTES].merged).notes).toEqual(want);
    });

    it('11c. ハブ: 応答が消えた後に相手がさらに直した時は、別の項目なら残り、この端末も直した項目なら止まる', async () => {
        const R = makeHub(); const A = await start(R);
        await loseResponse(() => save(A), 'POST');
        const more = { ...copy(NOTES0), b1: { memo: 'A', rating: 5, readDate: '2026-12-31' } };
        await R.seed(NOTES, str({ notes: more }));
        await expect(saveB(A)).rejects.toMatchObject({ name: 'HubRemoteChangedError' });
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(more);
        await save(A);
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(more);
    });

    it('11d. GitHub: 応答が消えた後に、この端末が同じ項目をさらに直した時は、止まる (相手の変更は黙って消えない)', async () => {
        const R = makeGitHub(); const A = await start(R);
        await loseResponse(() => save(A), 'PATCH');
        await expect(saveB(A)).rejects.toMatchObject({ name: 'GitHubRemoteChangedError', conflicts: [{ asin: 'b1', field: 'memo' }] });
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(both);
    });

    it.each([
        ['合わせたファイルを書いた後、次のファイルで失敗', SHELF, false],
        ['合わせたファイルの中身が入った後に失敗で返る', NOTES, true],
        ['合わせたファイルが書けない', NOTES, false],
    ])('12. フォルダ: %s', async (_n, failOn, landed) => {
        const R = makeFolder(); const A = await start(R);
        Object.assign(R, { failOn, landed });
        await expect(save(A)).rejects.toThrow();
        expect(A.adapter.lastBatchMerged).toBeNull();
        R.failOn = null;
        await save(A);
        expect(JSON.parse(R.text(NOTES)).notes).toEqual(both);
        expect(Object.keys(A.adapter.lastBatchMerged)).toEqual([NOTES]);
    });

    it('13. フォルダ: 合わせる元は、照合で読んだ中身 (読み直さない)', async () => {
        const R = makeFolder(); const A = await start(R);
        R.reads.length = 0;
        await save(A);
        expect(R.reads.filter((p) => p === NOTES)).toHaveLength(1);
    });
});

describe('#1197 両方が違う値にした項目の一覧 (StorageAdapter.mergeConflicts)', () => {
    const list = (path, b, l, r) => StorageAdapter.mergeConflicts(path, str(b), str(l), str(r));
    const N = (o) => ({ notes: o });

    it('何冊・何項目でも全部載る。合わせられる時は空', () => {
        expect(list(NOTES, N(NOTES0), N({ b1: { memo: 'A', rating: 1 }, b2: { memo: 'A' } }), N({ b1: { memo: 'B', rating: 2 }, b2: { memo: 'B' } })))
            .toEqual([{ asin: 'b1', field: 'memo' }, { asin: 'b1', field: 'rating' }, { asin: 'b2', field: 'memo' }]);
        expect(list(NOTES, N(NOTES0), N({ ...NOTES0, b1: { memo: 'A', rating: 3 } }), N({ ...NOTES0, b2: { memo: 'B' } }))).toEqual([]);
    });

    it('片方が欄を空にして本の行ごと無くなった時も、食い違う欄の名前が載る', () => {
        expect(list(NOTES, N({ b: { memo: '元' } }), N({}), N({ b: { memo: 'B' } }))).toEqual([{ asin: 'b', field: 'memo' }]);
        // 合わせは止まる (mergeRemoteChange が null)＝一覧も空にしない
        const args = [N({ b: { memo: '元' } }), N({}), N({ b: { memo: '元', rating: 5 } })];
        expect(StorageAdapter.mergeRemoteChange(NOTES, ...args.map(str))).toBeNull();
        expect(list(NOTES, ...args)).toEqual([{ asin: 'b', field: 'memo' }, { asin: 'b', field: 'rating' }]);
    });

    it('設定の入れ子の中でぶつかった時は、外側の項目の名前を1回だけ載せる', () => {
        expect(list(SETTINGS, { d: { x: 1, y: 1 } }, { d: { x: 2, y: 2 } }, { d: { x: 3, y: 3 } })).toEqual([{ key: 'd' }]);
    });

    it('合わせの対象外・読めない中身・土台が無い時は空', () => {
        expect(list(LIBRARY, { a: 1 }, { a: 2 }, { a: 3 })).toEqual([]);
        expect(StorageAdapter.mergeConflicts(NOTES, undefined, '{}', '{}')).toEqual([]);
        expect(StorageAdapter.mergeConflicts(NOTES, '{}', 'x', '{}')).toEqual([]);
    });
});
