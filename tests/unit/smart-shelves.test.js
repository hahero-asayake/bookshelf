// 自動の本棚の登録簿 (js/smart-shelves.js・イシュー#942)。
// 登録の検め・中身 (match の真偽・例外・除外した本・sort・ratedAt の無い本)・控えの捨て方を見る。
import { describe, it, expect, vi, beforeEach } from 'vitest';

await import('../../js/smart-shelves.js');
const SmartShelves = window.SmartShelves;

const book = (asin, acquiredTime) => ({ asin, title: asin, authors: 'A', acquiredTime });
const BOOKS = [book('A1', 100), book('A2', 300), book('A3', 200), book('A4', 400)];
const NOTES = {
    A1: { rating: 5, ratedAt: 1000 },
    A2: { rating: 5 },
    A3: { rating: 3, ratedAt: 5000 },
    A4: { rating: 5, ratedAt: 2000 },
};
const fiveStar = (b, n) => n.rating === 5;
const byRatedAt = (a, b) => (b.note.ratedAt || 0) - (a.note.ratedAt || 0);

let reg;
let src;
beforeEach(() => {
    src = { books: BOOKS.slice(), notes: JSON.parse(JSON.stringify(NOTES)), isExcluded: () => false };
    reg = new SmartShelves(() => src);
    vi.restoreAllMocks();
});

describe('register', () => {
    it('鍵は ~id。一覧と get で引ける', () => {
        const e = reg.register({ id: 'fav', label: 'お気に入り', icon: 'heart', match: fiveStar }, 'p1');
        expect(e).toMatchObject({ id: 'fav', key: '~fav', pluginId: 'p1', label: 'お気に入り', icon: 'heart' });
        expect(reg.list().map(x => x.key)).toEqual(['~fav']);
        expect(reg.get('~fav').id).toBe('fav');
        expect(reg.get('fav')).toBeNull();
        expect(SmartShelves.isSmartKey('~fav')).toBe(true);
        expect(SmartShelves.isSmartKey('fav')).toBe(false);
    });
    it('id の形・label・match が無い物は warn して断る', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(reg.register({ label: 'x', match: fiveStar }, 'p')).toBeNull();
        expect(reg.register({ id: 'Bad Id', label: 'x', match: fiveStar }, 'p')).toBeNull();
        expect(reg.register({ id: 'ok', label: '', match: fiveStar }, 'p')).toBeNull();
        expect(reg.register({ id: 'ok', label: 'x' }, 'p')).toBeNull();
        expect(reg.list()).toEqual([]);
        expect(warn).toHaveBeenCalled();
    });
    it('重なった id は先の物が勝ち、後の物は warn して null', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        reg.register({ id: 'fav', label: '一', match: fiveStar }, 'p1');
        expect(reg.register({ id: 'fav', label: '二', match: () => true }, 'p2')).toBeNull();
        expect(reg.get('~fav').label).toBe('一');
        expect(warn).toHaveBeenCalled();
    });
    it('icon の既定は sparkles・emptyText の既定の文', () => {
        const e = reg.register({ id: 'x', label: 'X', match: fiveStar }, 'p');
        expect(e.icon).toBe('sparkles');
        expect(e.emptyText).toBe('条件に合う本が、ここに自動で入ります。');
        expect(e.description).toBeNull();
    });
    it('description は渡された字 (前後の空白を除き80字まで)・空や文字でない時は null', () => {
        expect(reg.register({ id: 'd1', label: 'D', match: fiveStar, description: ' ★5 を付けた本が自動で入ります ' }, 'p').description).toBe('★5 を付けた本が自動で入ります');
        expect(reg.register({ id: 'd2', label: 'D', match: fiveStar, description: 'あ'.repeat(100) }, 'p').description).toHaveLength(80);
        expect(reg.register({ id: 'd3', label: 'D', match: fiveStar, description: '  ' }, 'p').description).toBeNull();
        expect(reg.register({ id: 'd4', label: 'D', match: fiveStar, description: 5 }, 'p').description).toBeNull();
    });
    it('unregister と unregisterPlugin で消える', () => {
        reg.register({ id: 'a', label: 'A', match: fiveStar }, 'p1');
        reg.register({ id: 'b', label: 'B', match: fiveStar }, 'p1');
        reg.register({ id: 'c', label: 'C', match: fiveStar }, 'p2');
        reg.unregister('a');
        expect(reg.list().map(x => x.id)).toEqual(['b', 'c']);
        reg.unregisterPlugin('p1');
        expect(reg.list().map(x => x.id)).toEqual(['c']);
    });
    it('登録・解除で onChange を呼ぶ', () => {
        const fn = vi.fn();
        reg.onChange(fn);
        reg.register({ id: 'a', label: 'A', match: fiveStar }, 'p1');
        reg.unregisterPlugin('p1');
        reg.unregisterPlugin('p1'); // 無い物を消しても呼ばない
        expect(fn).toHaveBeenCalledTimes(2);
    });
});

describe('asinsOf (中身)', () => {
    it('match が true の本だけ。sort が無ければ取得日の新しい順', () => {
        reg.register({ id: 'fav', label: 'F', match: fiveStar }, 'p');
        expect(reg.asinsOf('~fav')).toEqual(['A4', 'A2', 'A1']);
    });
    it('sort は {book, note} を受け、ratedAt の無い本は sort の決めで後ろ', () => {
        reg.register({ id: 'fav', label: 'F', match: fiveStar, sort: (a, b) => {
            const ra = a.note.ratedAt || 0, rb = b.note.ratedAt || 0;
            if (ra !== rb) return rb - ra;
            return (b.book.acquiredTime || 0) - (a.book.acquiredTime || 0);
        } }, 'p');
        expect(reg.asinsOf('~fav')).toEqual(['A4', 'A1', 'A2']);
    });
    it('true 以外 (1・文字・Promise) は入れない', () => {
        reg.register({ id: 't', label: 'T', match: (b) => ({ A1: 1, A2: 'yes', A3: Promise.resolve(true), A4: true })[b.asin] }, 'p');
        expect(reg.asinsOf('~t')).toEqual(['A4']);
    });
    it('match の例外は入れず、warn は本棚ごとに1回', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        reg.register({ id: 'e', label: 'E', match: (b) => { if (b.asin !== 'A1') throw new Error('boom'); return true; } }, 'p');
        expect(reg.asinsOf('~e')).toEqual(['A1']);
        reg.invalidate();
        expect(reg.asinsOf('~e')).toEqual(['A1']);
        expect(warn).toHaveBeenCalledTimes(1);
    });
    it('sort の例外・数でない返りは取得日の新しい順に戻す', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        reg.register({ id: 's', label: 'S', match: fiveStar, sort: () => { throw new Error('x'); } }, 'p');
        expect(reg.asinsOf('~s')).toEqual(['A4', 'A2', 'A1']);
        reg.register({ id: 'n', label: 'N', match: fiveStar, sort: () => 'abc' }, 'p');
        expect(reg.asinsOf('~n')).toEqual(['A4', 'A2', 'A1']);
    });
    it('除外した本は入れない', () => {
        src.isExcluded = (asin) => asin === 'A4';
        reg.register({ id: 'fav', label: 'F', match: fiveStar }, 'p');
        expect(reg.asinsOf('~fav')).toEqual(['A2', 'A1']);
    });
    it('note の無い本は { memo: "", rating: 0 } で問い合わせる・渡す物は凍った写し', () => {
        const seen = [];
        src.notes = {};
        reg.register({ id: 'w', label: 'W', match: (b, n) => { seen.push([Object.isFrozen(b), Object.isFrozen(n), n.rating, n.memo]); b.title = 'x'; return false; } }, 'p');
        reg.asinsOf('~w');
        expect(seen[0]).toEqual([true, true, 0, '']);
        expect(src.books[0].title).toBe('A1');
    });
    it('登録の無い鍵は null', () => {
        expect(reg.asinsOf('~nope')).toBeNull();
    });
});

describe('控え', () => {
    it('invalidate まで使い回し、invalidate の後に取り直す', () => {
        const match = vi.fn(fiveStar);
        reg.register({ id: 'fav', label: 'F', match }, 'p');
        reg.asinsOf('~fav');
        reg.asinsOf('~fav');
        expect(match).toHaveBeenCalledTimes(4);
        src.notes.A3.rating = 5;
        expect(reg.asinsOf('~fav')).toEqual(['A4', 'A2', 'A1']); // まだ古い控え
        reg.invalidate();
        expect(reg.asinsOf('~fav')).toEqual(['A4', 'A2', 'A3', 'A1']);
        expect(match).toHaveBeenCalledTimes(8);
    });
    it('蔵書の配列が差し替わったら捨てる', () => {
        reg.register({ id: 'fav', label: 'F', match: fiveStar }, 'p');
        expect(reg.asinsOf('~fav')).toHaveLength(3);
        src.books = src.books.filter(b => b.asin !== 'A1');
        expect(reg.asinsOf('~fav')).toEqual(['A4', 'A2']);
    });
    it('返す配列を書き換えても控えは変わらない', () => {
        reg.register({ id: 'fav', label: 'F', match: fiveStar }, 'p');
        reg.asinsOf('~fav').push('ZZ');
        expect(reg.asinsOf('~fav')).toEqual(['A4', 'A2', 'A1']);
    });
});
