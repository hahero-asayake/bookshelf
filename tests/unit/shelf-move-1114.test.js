// イシュー#1114: 本棚の並びと移動 (js/bookshelf-manager.js の placeKeyOf・siblingsOf・snapshotMove・restartUnder)。
// 一番上の本棚は、「親が無い」物と「親がすべての本」の物が混ざりうる (前の版のデータ)。混ざっても1つの段として扱い、
// 保存データの形と値 (parent) は、動かしていない本棚では書き換えない。
import { describe, it, expect, beforeEach } from 'vitest';

let idCounter = 0;
globalThis.generateInternalId = () => `new${++idCounter}`;
await import('../../js/bookshelf-manager.js');
const BookshelfManager = window.BookshelfManager;

const ALL = 'allid';
const shelf = (key, parent, books = ['A1']) => ({ id: `s-${key}`, internalId: key, name: `棚${key}`, parent, books, notes: {} });
let app, bm;
beforeEach(() => {
    app = { userData: {
        bookshelves: [
            { id: 'all', internalId: ALL, name: 'すべての本', isSpecial: true, books: ['A1', 'A2', 'A3', 'A4'], notes: {} },
            shelf('a', ALL, ['A1', 'A2']), shelf('b', null, ['A3']), shelf('a1', 'a'), shelf('c', ALL, ['A1']), shelf('d', undefined, ['A4']), shelf('e', 'all', []),
        ],
        bookOrder: { all: ['A1', 'A2', 'A3', 'A4'], 's-a': ['A2', 'A1'], 's-b': ['A3'] }, _storage: { allInternalId: ALL },
    } };
    bm = new BookshelfManager(app);
    bm.rebuildReverseIndex();
});
const top = () => bm.siblingsOf('a').map((b) => b.internalId);
const parents = () => Object.fromEntries(app.userData.bookshelves.map((b) => [b.internalId, b.parent]));
// 画面と同じ動かし方 (js/screens/shelves-page.js の _stepShelf)
const step = (key, dir) => {
    const sib = bm.siblingsOf(key), i = sib.findIndex((b) => b.internalId === key);
    const before = dir < 0 ? sib[i - 1] : sib[i + 2];
    bm.reorderSibling(key, before ? before.internalId : null);
};

describe('混ざった一番上の並び', () => {
    it('親なし・null・all・すべての本の internalId は、どれも一番上の1つの段に並ぶ', () => {
        expect(top()).toEqual(['a', 'b', 'c', 'd', 'e']);
        for (const k of ['a', 'b', 'c', 'd', 'e']) expect(bm.placeKeyOf(bm.getById(k)), k).toBeNull();
        expect(bm.placeKeyOf(bm.getById('a1'))).toBe('a');
        expect(bm.siblingsOf(ALL)).toEqual([]);
    });
    it('もう無い本棚を親に持つ本棚も、一番上に並ぶ', () => {
        bm.getById('a1').parent = 'gone';
        expect(top()).toEqual(['a', 'b', 'a1', 'c', 'd', 'e']);
    });
    it('上へ・下へは1つずつ動き、往復で元に戻る。親の値は変わらない', () => {
        const before = parents();
        step('b', 1); expect(top()).toEqual(['a', 'c', 'b', 'd', 'e']);
        step('b', 1); expect(top()).toEqual(['a', 'c', 'd', 'b', 'e']);
        step('b', -1); step('b', -1); expect(top()).toEqual(['a', 'b', 'c', 'd', 'e']);
        step('b', -1); expect(top()).toEqual(['b', 'a', 'c', 'd', 'e']);
        expect(parents()).toEqual(before);
    });
    it('末尾の1つ前を下へ動かすと末尾に着く (子の本棚が間に在っても数えない)', () => {
        step('d', 1);
        expect(top()).toEqual(['a', 'b', 'c', 'e', 'd']);
        expect(bm.siblingsOf('a1').map((b) => b.internalId)).toEqual(['a1']);
    });
    it('落とす位置: 親の値が違う隣の、前と後ろに入る', () => {
        bm.reorderSibling('e', 'b');
        expect(top()).toEqual(['a', 'e', 'b', 'c', 'd']);
        bm.reorderSibling('a', 'c');
        expect(top()).toEqual(['e', 'b', 'a', 'c', 'd']);
    });
});

describe('元に戻す', () => {
    it('動かしていなければ changed は false', () => {
        const undo = bm.snapshotMove('b');
        bm.reorderSibling('b', 'c');
        expect(undo.changed()).toBe(false);
    });
    it('並べ替えを戻す。親が無い本棚は、親が無いまま戻る', () => {
        const undo = bm.snapshotMove('b');
        bm.reorderSibling('b', null);
        expect(undo.changed()).toBe(true);
        expect(undo.restore()).toBe(true);
        expect(top()).toEqual(['a', 'b', 'c', 'd', 'e']);
        expect(bm.getById('b').parent).toBeNull();
    });
    it('親の変更を戻す時は、移動で足された本だけを抜き、間に足した本と名前は残す', () => {
        const undo = bm.snapshotMove('d', 'a');
        bm.reparent('d', 'a');
        expect(bm.getById('a').books).toContain('A4');
        expect(undo.changed()).toBe(true);
        bm.getById('a').books.push('A3');
        bm.getById('c').name = '後から変えた名前';
        expect(undo.restore()).toBe(true);
        expect(bm.getById('a').books).toEqual(['A1', 'A2', 'A3']);
        expect(bm.getById('d').parent).toBeUndefined();
        expect(bm.getById('d').books).toEqual(['A4']);
        expect(top()).toEqual(['a', 'b', 'c', 'd', 'e']);
        expect(bm.getById('c').name).toBe('後から変えた名前');
    });
    it('もう削除した本棚は戻さない', () => {
        const undo = bm.snapshotMove('b');
        bm.reorderSibling('b', null);
        undo.changed();
        app.userData.bookshelves = app.userData.bookshelves.filter((b) => b.internalId !== 'b');
        expect(undo.restore()).toBe(false);
    });
});

describe('作っている途中で親を替えた時', () => {
    it('新しい親の本で始め直す = 親を選んで作った時と同じ中身', () => {
        const made = bm.create({ name: '新', slug: 'new', parent: 'b' });
        expect(made.books).toEqual(['A3']);
        bm.restartUnder(made.internalId, 'a');
        const direct = bm.create({ name: '新2', slug: 'new2', parent: 'a' });
        expect(made.parent).toBe('a');
        expect(made.books).toEqual(direct.books);
        expect(app.userData.bookOrder.new).toEqual(app.userData.bookOrder.new2);
        expect(bm.getById('b').books).toEqual(['A3']);
    });
    it('一番上へ替えると空で始まる = 親を選ばずに作った時と同じ', () => {
        const made = bm.create({ name: '新', slug: 'new', parent: 'a' });
        bm.restartUnder(made.internalId, ALL);
        expect(made.books).toEqual([]);
        expect(made.parent).toBe(ALL);
    });
});
