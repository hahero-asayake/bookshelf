// イシュー#830 step4: widget-pack の数の書き方と、カードの大きさごとの一覧の件数 (件数が多い時の決まり)。
import { describe, it, expect } from 'vitest';
import { formatCount, listLimitFor } from '../../plugins-sample/widget-pack/index.js';

const card = (cls) => ({ className: cls, classList: { contains: (c) => cls.split(/\s+/).includes(c) } });

describe('formatCount', () => {
    it.each([
        [0, '0'], [7, '7'], [999, '999'], [1234, '1,234'], [9999, '9,999'],
        [10000, '1万'], [12345, '1.2万'], [12999, '1.2万'], [99999, '9.9万'], [999999, '99.9万'],
        [1000000, '100万'], [1234567, '123万'], [-3, '0'], ['abc', '0'], [12.9, '12']
    ])('%s → %s', (n, want) => { expect(formatCount(n)).toBe(want); });
});

describe('listLimitFor', () => {
    it('PC は列幅で決まる: sm 数だけ / md 5 / lg 8 / xl 10', () => {
        expect(listLimitFor(card('dashboard-widget span-3 m-half'), false)).toBe(0);
        expect(listLimitFor(card('dashboard-widget span-6 m-half'), false)).toBe(5);
        expect(listLimitFor(card('dashboard-widget span-9 m-full'), false)).toBe(8);
        expect(listLimitFor(card('dashboard-widget span-12 m-full'), false)).toBe(10);
    });
    it('昔の幅 (4・8) は近い方へ', () => {
        expect(listLimitFor(card('dashboard-widget span-4'), false)).toBe(0);
        expect(listLimitFor(card('dashboard-widget span-8'), false)).toBe(5);
    });
    it('スマホは半分なら数だけ・全幅なら5件', () => {
        expect(listLimitFor(card('dashboard-widget span-12 m-half'), true)).toBe(0);
        expect(listLimitFor(card('dashboard-widget span-3 m-full'), true)).toBe(5);
    });
    it('カードが無い時は5件', () => { expect(listLimitFor(null, false)).toBe(5); });
});
