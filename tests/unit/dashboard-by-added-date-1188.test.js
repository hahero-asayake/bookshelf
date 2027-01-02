// イシュー#1188: 「最近追加した本」の並べ方 (BookshelfDashboard.byAddedDate)。入れた日の新しい順・1秒以内で続く本の中は購入日の新しい順。
// 画面を通した確かめは tests/e2e/home-recent-added-1188.spec.js。ここは、画面からは作りにくい境の値だけを見る。
import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/escape.js');
    await import('../../js/dashboard.js');
});

const T = 1750000000000;
const book = (id, addedDate, acquiredTime) => ({ id, addedDate, acquiredTime });
const order = (books) => window.BookshelfDashboard.byAddedDate(books).map((b) => b.id).join('');

describe('入れた日の順 (byAddedDate)', () => {
    it('差がちょうど1秒なら一緒に入れた本 (購入日の順)・1秒を1ms でも超えたら別 (入れた日の順)', () => {
        expect(order([book('a', T, 9), book('b', T + 1000, 1)])).toBe('ab');
        expect(order([book('a', T, 9), book('b', T + 1001, 1)])).toBe('ba');
    });
    it('1秒以内で続いていれば、端から端が1秒を超えても1つにまとまる', () => {
        expect(order([book('a', T, 3), book('b', T + 800, 2), book('c', T + 1600, 1)])).toBe('abc');
    });
    it('まとまりの間は入れた日の新しい順 (購入日の新しい本が古いまとまりに在っても前へ出ない)', () => {
        expect(order([book('a', T, 99), book('b', T + 5, 98), book('c', T + 60000, 1), book('d', T + 60005, 2)])).toBe('dcab');
    });
    it('入れた日も購入日も同じ本は、元の並びのまま', () => {
        expect(order([book('a', T, 1), book('b', T, 1), book('c', T, 1)])).toBe('abc');
    });
    it('入れた日が無い・読めない本は一番後ろで、その中は購入日の順。購入日も無い本はさらに後ろ', () => {
        expect(order([book('a'), book('b', null, 5), book('c', 'x', 7), book('d', T, 1)])).toBe('dcba');
    });
    it('渡した配列は変えない。無い時は空', () => {
        const books = [book('a', T, 1), book('b', T + 5000, 1)];
        expect(order(books)).toBe('ba');
        expect(books.map((b) => b.id)).toEqual(['a', 'b']);
        expect(window.BookshelfDashboard.byAddedDate(undefined)).toEqual([]);
    });
});
