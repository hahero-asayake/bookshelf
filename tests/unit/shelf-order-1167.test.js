// イシュー#1167: 本棚に足した本は、books (保存するファイル) と bookOrder (画面のカスタム順) の両方で終わりに付く。
// 子の本棚は0冊で始まる (設計書24 P-6・ADR-278)。子に入れると親にも入り、親から外すと子からも外れる (ADR-008)。
import { describe, it, expect, beforeEach } from 'vitest';

let idCounter = 0;
globalThis.generateInternalId = () => `so${++idCounter}`;
await import('../../js/bookshelf-manager.js');
const BookshelfManager = window.BookshelfManager;

const ALL = 'allid';
let app, bm, data;
beforeEach(() => {
    const same = ['K3', 'K1']; // 保存先を読み込んだ後の本棚は、books と bookOrder が同じ配列
    data = {
        bookshelves: [
            { id: 'all', internalId: ALL, name: 'すべての本', isSpecial: true, books: ['K1', 'K2', 'K3', 'N1', 'N2', 'N3'], notes: {} },
            { id: 'same', internalId: 'same', name: '同じ配列', parent: ALL, books: same, notes: {} },
            { id: 'split', internalId: 'split', name: '別の配列', parent: ALL, books: ['K1', 'K2', 'K3'], notes: {} },
            { id: 'none', internalId: 'none', name: '並びの控え無し', parent: ALL, books: [], notes: {} },
            { id: 'oya', internalId: 'oya', name: '親', parent: ALL, books: ['K2', 'K1'], notes: {} },
            { id: 'ko', internalId: 'ko', name: '子', parent: 'oya', books: ['K1'], notes: {} },
        ],
        // split は、books と順が違うまま (並べ替えた後に、並びの逆が起きた本棚)
        bookOrder: { all: ['K1', 'K2', 'K3', 'N1', 'N2', 'N3'], same, split: ['K3', 'K2', 'K1'], oya: ['K2', 'K1'], ko: ['K1'] },
        _storage: { allInternalId: ALL },
    };
    app = { userData: data };
    bm = new BookshelfManager(app);
    bm.rebuildReverseIndex();
});
const books = (id) => bm.getById(id).books, order = (id) => data.bookOrder[id];
const add = (id, ...asins) => asins.forEach((a) => bm.addBookToBookshelf(id, a));

describe('足した本は、足した順で終わりに付く', () => {
    it('books と bookOrder が同じ配列の時', () => {
        add('same', 'N1', 'N2', 'N3');
        expect(books('same')).toEqual(['K3', 'K1', 'N1', 'N2', 'N3']);
        expect(order('same')).toEqual(['K3', 'K1', 'N1', 'N2', 'N3']);
    });
    it('別の配列の時。前から在る食い違いは、そろえ直さない', () => {
        add('split', 'N1', 'N2', 'N3');
        expect(books('split')).toEqual(['K1', 'K2', 'K3', 'N1', 'N2', 'N3']);
        expect(order('split')).toEqual(['K3', 'K2', 'K1', 'N1', 'N2', 'N3']);
    });
    it('bookOrder に無い時 (作ったばかりの本棚)', () => {
        add('none', 'N1', 'N2', 'N3');
        expect(books('none')).toEqual(['N1', 'N2', 'N3']);
        expect(order('none')).toEqual(['N1', 'N2', 'N3']);
    });
    it('足していない本棚は、1冊も動かない。在る本をもう一度足しても動かない', () => {
        const before = structuredClone(data);
        add('split', 'K1');
        expect(data).toEqual(before);
        add('none', 'N1');
        for (const id of ['all', 'same', 'split', 'oya', 'ko']) {
            expect(books(id), id).toEqual(before.bookshelves.find((b) => b.id === id).books);
            expect(order(id), id).toEqual(before.bookOrder[id]);
        }
    });
});

describe('子の本棚', () => {
    it('0冊で始まり、親の books と bookOrder は変わらない。逆引きにも入らない', () => {
        const before = structuredClone(data);
        const made = bm.create({ name: '新しい子', slug: 'new', parent: 'oya' });
        expect(made.parent).toBe('oya');
        expect(made.books).toEqual([]);
        expect(data.bookOrder).toEqual(before.bookOrder);
        expect(books('oya')).toEqual(['K2', 'K1']);
        for (const a of ['K1', 'K2']) expect([...bm.reverseIndex.get(a)], a).not.toContain(made.internalId);
    });
    it('中の本が親に無い本棚を移すと、新しい親の終わりに、同じ順で入る', () => {
        bm.addBookToBookshelf('none', 'N2'); bm.addBookToBookshelf('none', 'N1');
        bm.reparent('none', 'oya');
        expect(books('none')).toEqual(['N2', 'N1']);
        expect(books('oya')).toEqual(['K2', 'K1', 'N2', 'N1']);
        expect(order('oya')).toEqual(['K2', 'K1', 'N2', 'N1']);
    });
    it('親から外すと、子からも外れる。子から外しても、親には残る', () => {
        bm.removeBookFromBookshelf('oya', 'K1');
        expect([books('oya'), books('ko'), order('oya'), order('ko')]).toEqual([['K2'], [], ['K2'], []]);
        add('oya', 'N1'); add('ko', 'N1');
        bm.removeBookFromBookshelf('ko', 'N1');
        expect([books('oya'), books('ko')]).toEqual([['K2', 'N1'], []]);
    });
});

// 画面では、作っている途中の本棚に本が入る道は限られる (ほかの端末の分を読み込んだ時など)。分かれ道だけをここで見る
describe('作っている途中の本棚の親を、編集の欄で替える (js/screens/shelves-page.js)', () => {
    let moves, self;
    beforeEach(async () => {
        globalThis.VirtualBookshelf ||= class {};
        await import('../../js/screens/shelves-page.js');
        window.PendingSave = { flush() {} };
        moves = [];
        const made = bm.create({ name: '新しい子', slug: 'new', parent: 'oya' });
        self = { bookshelfManager: bm, _shelfEditKey: made.internalId, _shelfNewKey: made.internalId, _afterShelfChange() {}, renderBookshelfList() {},
            _moveShelf: async (key, to) => { moves.push([key, to.parent]); } };
    });
    const change = (to) => globalThis.VirtualBookshelf.prototype._changeShelfParent.call(self, to);
    it('0冊なら、確かめずにその場で替わる', async () => {
        await change('same');
        expect(bm.getById('new').parent).toBe('same');
        expect(moves).toEqual([]);
    });
    it('本が入っていれば、ふつうの移動 (確かめて、新しい親にも入れる) に回り、本は消えない', async () => {
        add('new', 'K2');
        await change('same');
        expect(moves).toEqual([[self._shelfEditKey, 'same']]);
        expect(books('new')).toEqual(['K2']);
        expect(books('oya')).toEqual(['K2', 'K1']);
    });
});
