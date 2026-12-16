// 標準のプラグイン smart-shelves (plugins-sample/smart-shelves) の「お気に入り」の条件と並び。
import { describe, it, expect, vi } from 'vitest';
import { activate, isFavorite, byRatedAtDesc } from '../../plugins-sample/smart-shelves/index.js';

const e = (asin, ratedAt, acquiredTime) => ({ book: { asin, acquiredTime }, note: ratedAt === undefined ? null : { rating: 5, ratedAt } });

describe('smart-shelves の見本', () => {
    it('★5 だけが入る (4・文字の "5"・note なし)', () => {
        expect(isFavorite({}, { rating: 5 })).toBe(true);
        expect(isFavorite({}, { rating: '5' })).toBe(true);
        expect(isFavorite({}, { rating: 4 })).toBe(false);
        expect(isFavorite({}, null)).toBe(false);
        expect(isFavorite({}, {})).toBe(false);
    });
    it('並びは ratedAt の新しい順・ratedAt の無い本は取得日の新しい順で後ろ', () => {
        const list = [
            e('A', '2026-12-01T00:00:00Z', 5),
            e('B', null, 9),
            e('C', '2026-12-10T00:00:00Z', 1),
            e('D', null, 20),
            e('E', 'こわれた日付', 30),
        ];
        expect(list.sort(byRatedAtDesc).map((x) => x.book.asin)).toEqual(['C', 'A', 'E', 'D', 'B']);
    });
    it('口のある版では1つ登録し、口の無い古い版では何もしない', () => {
        const reg = vi.fn();
        activate({ registerSmartShelf: reg });
        expect(reg).toHaveBeenCalledTimes(1);
        expect(reg.mock.calls[0][0]).toMatchObject({ id: 'favorites', label: 'お気に入り', icon: 'heart', description: '★5 を付けた本が自動で入ります。' });
        expect(() => activate({})).not.toThrow();
    });
});
