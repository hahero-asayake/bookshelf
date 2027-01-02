// イシュー#1211 (D5・D6): 取り込みで替わる4つの値の比べ (BookManager.statusChangesOf) と、書き込みに失敗した時に何も変わらない事。
// 比べは、ボタンの字・終わった後の冊数・実際に替える時の全部がこの1つを使う。決まりは #41・#68 のまま
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

await import('../../js/book-manager.js');
const BookManager = window.BookManager;
const KEY = 'virtualBookshelf_library';
const incoming = (o = {}) => ({ title: '届いた題', authors: '届いた著者', acquiredTime: 2000, readStatus: 'UNKNOWN', asin: 'B0OLD00001', productImage: '', ...o });
const seed = () => ({
    books: [
        { asin: 'B0OLD00001', title: '直した題', authors: '著者', acquiredTime: 1, readStatus: 'READ', productImage: '', source: 'kindle_import', addedDate: 1, originType: 'Ku', statusFromPlatformSearch: 'Active', lendingType: 'KU', lendingStatus: 'OnLoan' },
        { asin: 'B0OLD00002', title: '在る本2', authors: '著者', acquiredTime: 2, readStatus: 'UNKNOWN', productImage: '', source: 'manual_add', addedDate: 2 },
    ],
    metadata: { totalBooks: 2, manuallyAdded: 1, importedFromKindle: 1, lastImportDate: 5 },
});

describe('4つの値の比べ', () => {
    const of = (o) => BookManager.statusChangesOf(seed().books[0], incoming(o));
    const same = { originType: 'Ku', statusFromPlatformSearch: 'Active', lendingType: 'KU', lendingStatus: 'OnLoan' };
    it('同じ値なら空', () => expect(of(same)).toEqual([]));
    it('違う値だけを、鍵と新しい値で返す', () => expect(of({ ...same, statusFromPlatformSearch: 'Revoked' })).toEqual([['statusFromPlatformSearch', 'Revoked']]));
    it('空で届いた値は「消す」(undefined)。在る本が持っていない値が空で届いた時は、違いに数えない', () => {
        expect(of({ ...same, lendingStatus: '' })).toEqual([['lendingStatus', undefined]]);
        expect(BookManager.statusChangesOf(seed().books[1], incoming({ originType: '', lendingType: null }))).toEqual([]);
    });
    it('届いた行に欄が無い値は、違いに数えない (形の古いデータで消さない)', () => expect(of({})).toEqual([]));
    it('題・著者・購入日・読了の違いは数えない。渡した物を書き換えない', () => {
        const a = seed().books[0], b = incoming(same);
        expect(BookManager.statusChangesOf(a, b)).toEqual([]);
        expect(a).toEqual(seed().books[0]);
        expect(b).toEqual(incoming(same));
    });
});

describe('importSelectedBooks: 全部か、何も変わらないか', () => {
    let bm;
    beforeEach(() => { localStorage.clear(); localStorage.setItem(KEY, JSON.stringify(seed())); bm = new BookManager(); bm.library = seed(); });
    afterEach(() => vi.restoreAllMocks());
    const data = () => [incoming({ asin: 'B0NEW00001' }), incoming({ originType: 'Ku', statusFromPlatformSearch: 'Revoked', lendingType: 'KU', lendingStatus: '' }), incoming({ asin: 'B0NEW00002' })];
    const text = () => JSON.stringify(bm.library); // 鍵の順まで同じか

    it('書けた時: 足した本は終わりに付き、替わった値だけが替わる', async () => {
        const r = await bm.importSelectedBooks(data());
        expect([r.added, r.updated]).toEqual([2, 1]);
        expect(bm.library.books.map((b) => b.asin)).toEqual(['B0OLD00001', 'B0OLD00002', 'B0NEW00001', 'B0NEW00002']);
        const { lendingStatus, ...rest } = seed().books[0];
        expect(bm.library.books[0]).toEqual({ ...rest, statusFromPlatformSearch: 'Revoked' });
        expect(JSON.parse(localStorage.getItem(KEY)).books).toEqual(JSON.parse(JSON.stringify(bm.library.books)));
    });
    it('蔵書の書き込みに失敗した時: 投げて、メモリも端末も押す前と1字も変わらない (配列も同じ物のまま)', async () => {
        const before = text(), disk = localStorage.getItem(KEY), list = bm.library.books, first = list[0];
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
        await expect(bm.importSelectedBooks(data())).rejects.toThrow();
        vi.restoreAllMocks();
        expect(text()).toBe(before);
        expect(localStorage.getItem(KEY)).toBe(disk);
        expect(bm.library.books).toBe(list);
        expect(bm.library.books[0]).toBe(first);
    });
    it('undo: 書けた後に呼ぶと、メモリも端末も押す前に戻る', async () => {
        const before = text(), disk = localStorage.getItem(KEY);
        const r = await bm.importSelectedBooks(data());
        r.undo();
        expect(text()).toBe(before);
        expect(localStorage.getItem(KEY)).toBe(disk);
    });
    it('失敗の後にもう1度渡すと、2冊入る (入れかけの本が「取り込み済み」に数えられない)', async () => {
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('x'); });
        await bm.importSelectedBooks(data()).catch(() => {});
        spy.mockRestore();
        const r = await bm.importSelectedBooks(data());
        expect([r.added, r.updated]).toEqual([2, 1]);
        expect(bm.library.books).toHaveLength(4);
    });
});
