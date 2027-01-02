// イシュー#1220: 消した本棚を［元に戻す］で戻す控え (BookUndo.capture の shelves) と、まとめての除外を1回で戻す形。
// 本物の BookshelfManager・BookManager・BookshelfStorage と、js/bookshelf.js から切り出した中身で、消す → 間の変更 → 戻す を流す。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

let ids = 0;
globalThis.generateInternalId = () => `new${++ids}`;
await import('../../js/note-fields.js');
await import('../../js/storage-adapter.js');
await import('../../js/storage.js');
await import('../../js/book-manager.js');
await import('../../js/bookshelf-manager.js');
await import('../../js/book-undo.js');
const { BookUndo, BookManager, BookshelfManager, BookshelfStorage } = window;

const src = readFileSync('js/bookshelf.js', 'utf-8');
const methods = ['_excludeAsinCore(asin) {', '_bookByNumber(asin) {', '_libraryRecordOf(b) {', '_restoreLibraryCopy(always = false) {', '_generateDefaultSlug() {'].map((head) => {
    const at = src.indexOf(`    ${head}`);
    return src.slice(at, src.indexOf('\n    }\n', at) + 6);
});
const core = new Function(`return { ${methods.join(',')} };`)();

const ALL = 'allid';
const ASINS = ['A', 'B', 'C', 'D', 'E'];
let app, u, bm;
function make(asins = ASINS) {
    u = {
        bookshelves: [
            { id: 'all', internalId: ALL, name: 'すべての本', isSpecial: true, books: [...asins] },
            { id: 'mae', internalId: 'i-mae', name: '前', parent: ALL, books: ['A'] },
            { id: 'ue', internalId: 'i-ue', name: '上', parent: ALL, books: ['D', 'C', 'B', 'A'] },
            { id: 'bookshelf1', internalId: 'i-oya', name: '親', iconName: 'star', description: '説明', parent: 'i-ue', appliedPlugins: ['p1'], isPublic: true, notes: { A: { memo: '本棚のメモ' } }, createdAt: 'c', lastUpdated: 'l', unknownKey: { x: 1 }, books: ['C', 'A', 'B'] },
            { id: 'naka', internalId: 'i-naka', name: '間', parent: ALL, books: ['E'] },
            { id: 'ko', internalId: 'i-ko', name: '子', parent: 'i-oya', books: ['B', 'A'] },
            { id: 'mago', internalId: 'i-mago', name: '孫', parent: 'i-ko', books: ['A'] },
            { id: 'ato', internalId: 'i-ato', name: '後', parent: ALL, books: [] },
        ],
        bookOrder: { all: [...asins].reverse(), ue: ['A', 'B', 'C', 'D'], bookshelf1: ['B', 'C', 'A'], ko: ['A', 'B'] }, // mago は並びの控え無し
        notes: {},
        _storage: { allInternalId: ALL, exclusions: [] },
    };
    const bookManager = new BookManager();
    bookManager.library = { books: asins.map((asin) => ({ asin, title: `本${asin}`, authors: '', acquiredTime: 1, addedDate: 1 })), metadata: { totalBooks: asins.length } };
    app = { userData: u, bookManager, books: bookManager.library.books, ...core };
    bm = app.bookshelfManager = new BookshelfManager(app);
    bm.rebuildReverseIndex();
}
beforeEach(() => { localStorage.clear(); make(); });

const by = (key) => u.bookshelves.find((s) => s.internalId === key);
const keys = () => u.bookshelves.map((s) => s.internalId);
const shape = () => structuredClone({ shelves: u.bookshelves, order: u.bookOrder, exclusions: u._storage.exclusions, library: app.bookManager.library.books.map((b) => b.asin) });
const reverse = () => Object.fromEntries(ASINS.map((a) => [a, bm.getBookshelvesForBook(a).map((s) => s.internalId).sort()]));
/** 画面と同じ順: 確かめの箱の中で控え、消した直後に done */
async function remove(key) {
    let undo;
    await bm.remove(key, { confirmCallback: async (targets) => { undo = BookUndo.capture(app, [], { shelves: targets }); return true; } });
    return undo.done();
}
const exclude = (...asins) => { const undo = BookUndo.capture(app, asins); asins.forEach((a) => app._excludeAsinCore(a)); app.books = app.bookManager.getAllBooks(); return undo.done(); };

describe('消した本棚が、前の姿のまま戻る', () => {
    it('子と孫の在る本棚: 名前・アイコン・説明・親・プラグイン・メモ・知らない欄・本・並び・一覧の位置・逆引き', async () => {
        const before = shape(); const links = reverse();
        const undo = await remove('i-oya');
        expect(keys()).toEqual([ALL, 'i-mae', 'i-ue', 'i-naka', 'i-ato']);
        const back = undo.restore();
        expect([back.restored, back.kept, back.shelves.map((s) => s.internalId)]).toEqual([3, 0, ['i-oya', 'i-ko', 'i-mago']]);
        expect(shape()).toEqual(before);
        expect('mago' in u.bookOrder).toBe(false);
        expect(reverse()).toEqual(links);
    });
    it('どの本棚を消しても、一覧の全部が元どおり。続けて2つ消して、後から順に戻しても同じ', async () => {
        const before = JSON.stringify(shape());
        for (const key of keys().slice(1)) { (await remove(key)).restore(); expect(JSON.stringify(shape()), key).toBe(before); }
        const a = await remove('i-oya'); const b = await remove('i-naka');
        b.restore(); a.restore();
        expect(JSON.stringify(shape())).toBe(before);
    });
    it('親を slug で指している本棚: 間に親の slug が変わっていたら、今の slug で指す', async () => {
        by('i-oya').parent = 'ue';
        const undo = await remove('i-oya');
        await bm.rename('i-ue', 'ue2');
        undo.restore();
        expect([by('i-oya').parent, by('i-ko').parent]).toEqual(['ue2', 'i-oya']);
    });
    it('やめた時は null', () => {
        const undo = BookUndo.capture(app, [], { shelves: [by('i-oya')] });
        expect(undo.done()).toBeNull();
    });
});

describe('一覧の位置', () => {
    it('間に足した本棚・動かした本棚・消した本棚の順は変えない', async () => {
        const undo = await remove('i-oya');
        const made = bm.create({ name: '新しい', slug: app._generateDefaultSlug() });
        bm.reorderSibling('i-ato', 'i-mae');
        await remove('i-naka');
        undo.restore();
        // 子と孫も、後ろに在った「後」の前へ。足した本棚は終わりのまま
        expect(keys()).toEqual([ALL, 'i-oya', 'i-ko', 'i-mago', 'i-ato', 'i-mae', 'i-ue', made.internalId]);
    });
    it('後ろに在った本棚が全部無い時は、すぐ前に在った本棚の後ろ', async () => {
        const undo = await remove('i-ato');
        const made = bm.create({ name: '新しい', slug: 'x' });
        undo.restore();
        expect(keys().slice(-3)).toEqual(['i-mago', 'i-ato', made.internalId]);
    });
});

describe('消した後に変わった分は、後から直した分として残す', () => {
    it('同じ本棚が今も在れば (別の端末から届いた)、触らない', async () => {
        const undo = await remove('i-ko');
        u.bookshelves.push({ id: 'ko', internalId: 'i-ko', name: '届いた子', parent: 'i-oya', books: ['B'] });
        const now = structuredClone(u.bookshelves);
        expect(undo.restore()).toMatchObject({ restored: 1, kept: 1 }); // 孫だけ戻る
        expect(u.bookshelves.filter((s) => s.internalId !== 'i-mago')).toEqual(now);
        expect(by('i-mago').parent).toBe('i-ko');
    });
    it('親がもう無ければ「すべての本」の下へ。本は減らさない', async () => {
        const undo = await remove('i-oya');
        await remove('i-ue');
        undo.restore();
        expect([by('i-oya').parent, by('i-oya').books, by('i-ko').parent]).toEqual([ALL, ['C', 'A', 'B'], 'i-oya']);
    });
    it('親から外した本は、子にも孫にも入れない。親へ足した本も入れない。本棚の外の本は今のまま', async () => {
        const undo = await remove('i-oya');
        bm.removeBookFromBookshelf('i-ue', 'A');
        bm.addBookToBookshelf('i-ue', 'E');
        undo.restore();
        expect(['i-ue', 'i-oya', 'i-ko', 'i-mago'].map((k) => by(k).books)).toEqual([['D', 'C', 'B', 'E'], ['C', 'B'], ['B'], []]);
        expect([u.bookOrder.bookshelf1, u.bookOrder.ko]).toEqual([['B', 'C'], ['B']]);
        expect(reverse().A).toEqual([ALL, 'i-mae'].sort());
    });
    it('親の本棚から外して、また入れた本は戻る', async () => {
        const undo = await remove('i-oya');
        bm.removeBookFromBookshelf('i-ue', 'A'); bm.addBookToBookshelf('i-ue', 'A');
        undo.restore();
        expect(by('i-oya').books).toEqual(['C', 'A', 'B']);
    });
    it('番号を替えた本は今の番号で、除外した本は所属に残し、蔵書から消した本は入れない', async () => {
        const undo = await remove('i-oya');
        const lib = app.bookManager.library;
        lib.books.find((b) => b.asin === 'C').asin = 'C2';
        ['i-ue', ALL].forEach((k) => { by(k).books = by(k).books.map((a) => (a === 'C' ? 'C2' : a)); });
        app._bookNumberMoved = new Map([['C', 'C2']]);
        exclude('B');
        lib.books = lib.books.filter((b) => b.asin !== 'A');
        app.books = lib.books;
        undo.restore();
        expect([by('i-oya').books, u.bookOrder.bookshelf1, by('i-ko').books]).toEqual([['C2', 'B'], ['B', 'C2'], ['B']]);
    });
    it('slug をほかの本棚が使っていたら、新しい slug を付ける。並びの控えも付いて来て、使っている側は変わらない', async () => {
        const undo = await remove('i-oya');
        const made = bm.create({ name: 'あとから', slug: 'bookshelf1' });
        bm.addBookToBookshelf(made.internalId, 'E');
        undo.restore();
        expect([by('i-oya').id, u.bookOrder[by('i-oya').id], u.bookOrder.bookshelf1]).toEqual(['bookshelf2', ['B', 'C', 'A'], ['E']]);
        expect(new Set(u.bookshelves.map((s) => s.id)).size).toBe(u.bookshelves.length);
        expect(by('i-ko').parent).toBe('i-oya');
    });
    it('同じ親の下に同じ名前の本棚が出来ていても、元の名前のまま戻す', async () => {
        const undo = await remove('i-oya');
        bm.create({ name: '親', slug: 'x', parent: 'i-ue' });
        undo.restore();
        expect(by('i-oya').name).toBe('親');
    });
});

describe('消した本棚の slug と、本棚のファイルの削除待ち', () => {
    it('このページで消した本棚の slug は使い回さない', async () => {
        await remove('i-oya');
        expect(app._generateDefaultSlug()).toBe('bookshelf2');
    });
    it('戻した本棚のファイルは、次の保存で消さない', async () => {
        app.storage = new BookshelfStorage({ isConnected: () => true });
        const undo = await remove('i-oya');
        expect(app.storage.takeBookshelfFileDeletes(u.bookshelves.map((s) => s.id)).slugs).toEqual(['bookshelf1', 'ko', 'mago']);
        undo.restore();
        expect(app.storage.takeBookshelfFileDeletes(u.bookshelves.map((s) => s.id)).slugs).toEqual([]);
        expect(app.storage.takeBookshelfFileDeletes([]).slugs).toEqual([]);
    });
    it('削除がまだ送られていない間に読み直し、新しい本棚を作ると同じ slug になるが、そのファイルは後から消えない', async () => {
        app.storage = new BookshelfStorage({ isConnected: () => true });
        await remove('i-oya');
        delete app._removedShelfSlugs; // 読み直し: 覚えは無くなり、削除待ちは端末に残る
        app.storage = new BookshelfStorage({ isConnected: () => true });
        const made = bm.create({ name: '読み直した後の本棚', slug: app._generateDefaultSlug() });
        expect(made.id).toBe('bookshelf1');
        expect(app.storage.takeBookshelfFileDeletes(u.bookshelves.map((s) => s.id)).slugs).toEqual(['ko', 'mago']);
        // その後の保存でも消さない
        expect(app.storage.takeBookshelfFileDeletes([]).slugs).toEqual(['ko', 'mago']);
    });
});

describe('まとめての除外を1回で戻す', () => {
    // #1215 の、1冊ずつ入れる形 (今の並びの基準)
    const insertAt = (now, was, asin) => {
        const at = new Map(now.map((a, i) => [a, i])); const from = was.indexOf(asin);
        let i = now.length;
        if (from >= 0) {
            const next = was.slice(from + 1).find((a) => at.has(a)); const prev = was.slice(0, from).reverse().find((a) => at.has(a));
            if (next !== undefined) i = at.get(next); else if (prev !== undefined) i = at.get(prev) + 1;
        }
        return [...now.slice(0, i), asin, ...now.slice(i)];
    };
    let seed = 1220;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const shuffle = (l) => { const a = [...l]; for (let i = a.length - 1; i > 0; i -= 1) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

    it('間に足す・並べ替える・減らす、のどの時も、1冊ずつ入れた時と同じ並び (乱数 1500 通り)', () => {
        for (let t = 0; t < 1500; t += 1) {
            const asins = Array.from({ length: 1 + rnd(10) }, (_, i) => `b${i}`);
            make(asins);
            u.bookOrder.all = shuffle(asins);
            const was = { library: [...asins], all: [...u.bookOrder.all] };
            const out = shuffle(asins).slice(0, 1 + rnd(asins.length));
            const undo = exclude(...out);
            const change = (list) => {
                let now = rnd(2) ? shuffle(list) : [...list];
                for (let k = rnd(3); k > 0; k -= 1) now.splice(rnd(now.length + 1), 0, `n${k}`);
                if (rnd(3) === 0) now = now.slice(rnd(2));
                return now;
            };
            const lib = app.bookManager.library;
            lib.books = change(lib.books.map((b) => b.asin)).map((asin) => ({ asin, title: asin }));
            u.bookOrder.all = change(u.bookOrder.all.filter((a) => !out.includes(a)));
            const want = [out.reduce((l, a) => insertAt(l, was.library, a), lib.books.map((b) => b.asin)), out.reduce((l, a) => insertAt(l, was.all, a), u.bookOrder.all)];
            expect(undo.restore()).toMatchObject({ restored: out.length, kept: 0 });
            expect([lib.books.map((b) => b.asin), u.bookOrder.all], `${t}回目`).toEqual(want);
        }
    });
    it('同じ番号の本が離れて2冊在っても、2冊とも元の位置へ戻る', () => {
        const lib = app.bookManager.library;
        lib.books.splice(3, 0, { asin: 'B', title: '同じ番号の別の本' });
        lib.books.push({ asin: 'A', title: '同じ番号の別の本A' });
        const titles = () => lib.books.map((b) => b.title);
        const before = titles(); const all = [...u.bookOrder.all];
        for (const xs of [['B'], ['A'], ['A', 'B'], ['C', 'B'], ASINS]) {
            exclude(...xs).restore();
            expect(titles(), xs.join()).toEqual(before);
            expect(u.bookOrder.all, xs.join()).toEqual(all);
        }
    });
    it('一部だけ先に除外を解除していたら、残りだけを戻す', () => {
        const undo = exclude('B', 'D');
        u._storage.exclusions = ['D'];
        const back = undo.restore();
        expect([back.restored, back.kept, back.unexcluded]).toEqual([1, 1, ['D']]);
    });
});
