// イシュー#1215: BookUndo = 外す・除外・★・読了日を消す操作の前の姿へ戻す控え。本物の BookshelfManager と BookManager、
// js/bookshelf.js から切り出した除外の中身 (_excludeAsinCore・_bookByNumber) で、操作 → 間の変更 → ［元に戻す］を流す。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

await import('../../js/note-fields.js');
await import('../../js/book-manager.js');
await import('../../js/bookshelf-manager.js');
await import('../../js/book-undo.js');
const { BookUndo, BookManager, BookshelfManager, NoteFields } = window;

const src = readFileSync('js/bookshelf.js', 'utf-8');
const methods = ['_excludeAsinCore(asin) {', '_bookByNumber(asin) {', '_libraryRecordOf(b) {', '_restoreLibraryCopy(always = false) {'].map((head) => {
    const at = src.indexOf(`    ${head}`);
    return src.slice(at, src.indexOf('\n    }\n', at) + 6);
});
const core = new Function(`return { ${methods.join(',')} };`)();

const ALL = 'allid';
const T1 = '2026-05-05T03:00:00.000Z';
const ASINS = ['A', 'B', 'C', 'D', 'E'];
let app, u;
beforeEach(() => {
    NoteFields._resetSession();
    const same = ['C', 'A', 'B']; // 保存先を読み込んだ後の本棚は、books と bookOrder が同じ配列
    u = {
        bookshelves: [
            { id: 'all', internalId: ALL, name: 'すべての本', isSpecial: true, books: [...ASINS] },
            { id: 'oya', internalId: 'i-oya', name: '親', parent: ALL, books: [...ASINS] },
            { id: 'ko', internalId: 'i-ko', name: '子', parent: 'i-oya', books: same },
            { id: 'mago', internalId: 'i-mago', name: '孫', parent: 'i-ko', books: ['B', 'A'] },
            { id: 'hoka', internalId: 'i-hoka', name: 'ほか', parent: ALL, books: ['D'] },
        ],
        bookOrder: { all: ['E', 'D', 'C', 'B', 'A'], oya: ['E', 'A', 'C', 'B', 'D'], ko: same, mago: ['A', 'B'] }, // hoka は並びの控え無し
        notes: { B: { memo: 'ひとこと', rating: 5, ratedAt: T1, readDate: '2026-05-01', hasDetailMemo: true, unknownKey: 'x' } },
        _storage: { allInternalId: ALL, exclusions: [] },
    };
    const bookManager = new BookManager();
    bookManager.library = { books: ASINS.map((asin) => ({ asin, title: `本${asin}`, authors: '', acquiredTime: 1, addedDate: 1 })), metadata: { totalBooks: 5 } };
    app = { userData: u, bookManager, books: bookManager.library.books, ...core };
    app.bookshelfManager = new BookshelfManager(app);
    app.bookshelfManager.rebuildReverseIndex();
});
const shelf = (id) => u.bookshelves.find((s) => s.id === id);
const shape = () => structuredClone({ shelves: u.bookshelves.map((s) => [s.id, s.books]), order: u.bookOrder, notes: u.notes, exclusions: u._storage.exclusions, library: app.bookManager.library });
const reverse = () => Object.fromEntries(ASINS.map((a) => [a, app.bookshelfManager.getBookshelvesForBook(a).map((s) => s.id).sort()]));
const act = (asins, fn) => { const undo = BookUndo.capture(app, asins); fn(); return undo.done(); };
const remove = (id, ...asins) => act(asins, () => asins.forEach((a) => app.bookshelfManager.removeBookFromBookshelf(`i-${id}`, a)));
const exclude = (...asins) => act(asins, () => { asins.forEach((a) => app._excludeAsinCore(a)); app.books = app.bookManager.getAllBooks(); });
const rate = (asin, rating) => act([asin], () => {
    const prev = { ...(u.notes[asin] || {}) };
    u.notes[asin] = NoteFields.stamp(asin, prev, { memo: '', ...prev, rating });
});

describe('操作の前の姿の全部が戻る', () => {
    it('外す: 親・子・孫の本と並び・逆引き', () => {
        const before = shape(); const links = reverse();
        const undo = remove('oya', 'B');
        expect([shelf('ko').books, shelf('mago').books]).toEqual([['C', 'A'], ['A']]);
        expect(undo.restore()).toMatchObject({ restored: 3, kept: 0 });
        expect(shape()).toEqual(before);
        expect(reverse()).toEqual(links);
    });
    it('除外: 蔵書・「すべての本」・冊数。本棚と本の記録は動かない', () => {
        const before = shape();
        const undo = exclude('B');
        expect(app.books.map((b) => b.asin)).toEqual(['A', 'C', 'D', 'E']);
        expect(undo.restore()).toMatchObject({ restored: 1, kept: 0 });
        expect(shape().library.books.map((b) => b.asin)).toEqual(ASINS);
        expect({ ...shape(), library: 0 }).toEqual({ ...before, library: 0 });
        expect([app.books, app.bookManager.library.metadata.totalBooks]).toEqual([app.bookManager.library.books, 5]);
    });
    it('★を外す・読了日を消す: 組で戻り、ひとこと・読書ノートの印・知らない欄はそのまま', () => {
        const before = shape();
        const star = rate('B', 0);
        expect(u.notes.B.ratedAt).toBeUndefined();
        expect(star.restore()).toMatchObject({ restored: 1, kept: 0 });
        expect(shape()).toEqual(before);
        const day = act(['B'], () => NoteFields.applyReadDate(u.notes, 'B', {}, 'none'));
        expect(u.notes.B.readMark).toBe('none');
        expect(day.restore()).toMatchObject({ restored: 1, kept: 0 });
        expect(shape()).toEqual(before);
    });
    it('何冊でも同じ口: どの組を外しても・除外しても、並びが元どおり', () => {
        const before = JSON.stringify([shape().shelves, shape().order]);
        for (let m = 1; m < 32; m += 1) {
            const xs = ASINS.filter((_, i) => (m >> i) & 1);
            remove('oya', ...xs).restore();
            expect(JSON.stringify([shape().shelves, shape().order]), xs.join()).toBe(before);
            exclude(...xs).restore();
            u.bookshelves[0].books = ['A', 'B', 'C', 'D', 'E'];
            expect(JSON.stringify([shape().shelves, shape().order]), xs.join()).toBe(before);
            expect(app.books.map((b) => b.asin)).toEqual(ASINS);
        }
    });
    it('同じ番号の本が2冊在る蔵書: 除外して戻すと2冊とも戻り、ほかの本は入れ替わらない', () => {
        app.bookManager.library.books.splice(2, 0, { asin: 'B', title: '同じ番号の別の本' });
        app.bookManager.library.books.push({ asin: 'D', title: '同じ番号の別の本D' });
        const titles = () => app.bookManager.library.books.map((b) => b.title);
        const before = titles();
        exclude('B').restore();
        expect(titles()).toEqual(before);
    });
    it('除外の前に直した題は、写しが古いままでも、除外した本の書誌と戻した本の両方に残る', () => {
        app._restoreLibraryCopy(true);
        app.books.find((b) => b.asin === 'B').title = '直した題';
        const undo = exclude('B');
        expect(u._storage.libraryBooks.filter((b) => b.asin === 'B').map((b) => b.title)).toEqual(['直した題']);
        undo.restore();
        expect(app.books.find((b) => b.asin === 'B').title).toBe('直した題');
    });
    it('同じ番号の2冊のうち1冊の題を直してから除外しても、除外した本の書誌に2冊とも今の題で残り、戻しても同じ (イシュー#1211 の2冊の控えと両方)', () => {
        app.bookManager.library.books.splice(2, 0, { asin: 'B', title: '同じ番号の別の本' });
        app._restoreLibraryCopy(true);
        app.books.find((b) => b.asin === 'B').title = '直した題';
        const undo = exclude('B');
        expect(u._storage.libraryBooks.filter((b) => b.asin === 'B').map((b) => b.title)).toEqual(['直した題', '同じ番号の別の本']);
        undo.restore();
        expect(app.books.filter((b) => b.asin === 'B').map((b) => b.title)).toEqual(['直した題', '同じ番号の別の本']);
    });
    it('何も変わらない操作は null', () => {
        expect(act(['A', 'B'], () => {})).toBeNull();
        expect(remove('hoka', 'A')).toBeNull();
    });
});

describe('操作の後に直した分は残す', () => {
    it('間に足した本・並べ替えた順は残り、外した本だけが入る', () => {
        const undo = remove('oya', 'B');
        shelf('ko').books = ['A', 'D', 'C']; u.bookOrder.ko = ['D', 'A', 'C'];
        undo.restore();
        expect(shelf('ko').books.filter((a) => a !== 'B')).toEqual(['A', 'D', 'C']);
        expect(u.bookOrder.ko.filter((a) => a !== 'B')).toEqual(['D', 'A', 'C']);
        expect([shelf('ko').books, u.bookOrder.ko].every((l) => l.filter((a) => a === 'B').length === 1)).toBe(true);
    });
    it('★だけの控えは、控えを取ってから操作が終わるまでに届いた読了日・本棚の直しを戻さない (矢印で続けて下げる間)', () => {
        const undo = BookUndo.capture(app, ['B'], { only: 'rating' });
        Object.assign(u.notes.B, { rating: 0, readDate: '2026-06-01' });
        delete u.notes.B.ratedAt;
        shelf('mago').books = ['A'];
        expect(undo.done().restore()).toEqual({ restored: 1, kept: 0, asins: ['B'], unexcluded: [], noted: ['B'], shelves: [] });
        expect(u.notes.B).toMatchObject({ rating: 5, ratedAt: T1, readDate: '2026-06-01' });
        expect(shelf('mago').books).toEqual(['A']);
    });
    it('間に付け直した★・直した読了日・ひとことは残る', () => {
        const star = rate('B', 0);
        u.notes.B = { ...u.notes.B, memo: '直した', rating: 3, ratedAt: 'x' };
        expect(star.restore()).toMatchObject({ restored: 0, kept: 1 });
        expect(u.notes.B).toMatchObject({ memo: '直した', rating: 3, ratedAt: 'x', readDate: '2026-05-01' });
        const star2 = rate('B', 0);
        Object.assign(u.notes.B, { memo: 'また直した', readDate: '2026-06-01' });
        expect(star2.restore()).toMatchObject({ restored: 1, kept: 0 });
        expect(u.notes.B).toMatchObject({ memo: 'また直した', rating: 3, readDate: '2026-06-01' });
    });
    it('間に手で入れ直した本は2つにならない。2回押しても同じ', () => {
        const undo = remove('ko', 'B');
        app.bookshelfManager.addBookToBookshelf('i-ko', 'B');
        expect(undo.restore()).toMatchObject({ restored: 1, kept: 1 }); // 孫だけ戻る
        const once = shape();
        expect(undo.restore()).toMatchObject({ restored: 0, kept: 2 });
        expect(shape()).toEqual(once);
        expect(shelf('ko').books.filter((a) => a === 'B')).toHaveLength(1);
    });
    it('間に消えた本棚・除外した本は飛ばす。slug が替わった本棚には入る', () => {
        const undo = remove('oya', 'B', 'C');
        u.bookshelves = u.bookshelves.filter((s) => s.id !== 'mago');
        Object.assign(shelf('ko'), { id: 'new' }); u.bookOrder.new = u.bookOrder.ko; delete u.bookOrder.ko;
        app._excludeAsinCore('C');
        expect(undo.restore()).toMatchObject({ restored: 2, kept: 3 }); // 親と子の B / 親と子の C・孫の B
        expect([shelf('oya').books, shelf('new').books, u.bookOrder.new]).toEqual([['A', 'B', 'D', 'E'], ['A', 'B'], ['A', 'B']]);
    });
    it('間に別の親の下へ移った本棚: 今の親にも入れる (子は親の一部)', () => {
        const undo = remove('ko', 'B');
        shelf('ko').parent = 'i-hoka';
        undo.restore();
        expect([shelf('hoka').books, shelf('ko').books]).toEqual([['D', 'B'], ['C', 'A', 'B']]);
    });
    it('除外: 間に「除外した本」から戻していたら何もしない。書誌が直っていれば、直った物で戻る', () => {
        const a = exclude('B');
        u._storage.exclusions = [];
        expect(a.restore()).toMatchObject({ restored: 0, kept: 1 });
        const b = exclude('C');
        u._storage.libraryBooks = u._storage.libraryBooks.map((x) => (x.asin === 'C' ? { ...x, title: '別の端末で直した題' } : x));
        b.restore();
        expect(app.books.find((x) => x.asin === 'C').title).toBe('別の端末で直した題');
    });
    it('間に番号を替えた本: 今の番号で本棚・★・並びの目印を見る', () => {
        const undo = remove('ko', 'B'); const star = rate('B', 0);
        const move = (from, to) => {
            app.bookManager.library.books.find((b) => b.asin === from).asin = to;
            u.bookshelves.forEach((s) => { s.books = s.books.map((a) => (a === from ? to : a)); });
            Object.keys(u.bookOrder).forEach((k) => { u.bookOrder[k] = u.bookOrder[k].map((a) => (a === from ? to : a)); });
            if (u.notes[from]) { u.notes[to] = u.notes[from]; delete u.notes[from]; }
            (app._bookNumberMoved ||= new Map()).set(from, to);
        };
        move('B', 'B2'); move('A', 'A2');
        expect(undo.restore()).toMatchObject({ restored: 2, kept: 0 });
        expect([shelf('ko').books, shelf('mago').books, u.bookOrder.mago]).toEqual([['C', 'A2', 'B2'], ['B2', 'A2'], ['A2', 'B2']]);
        star.restore();
        expect([u.notes.B2.rating, u.notes.B]).toEqual([5, undefined]);
    });
});
