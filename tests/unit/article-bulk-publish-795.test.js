// イシュー#795: まとめて［公開］の内訳 (PublishArticleList.isStale / bulkPublishPlan) の単体。
// ① 空 (記事0件・選択0件) ② 1種だけ ③ 3種が混ざる (保存の順を保つ) ④ picked に有って記事に無い id は数えない
// ⑤ lastBuiltAt が null の公開中は「変更あり」 ⑥ isStale は一覧の印と同じ式 (updatedAt > lastBuiltAt)
import { describe, it, expect } from 'vitest';

await import('../../js/publish-article-list.js');
const L = globalThis.PublishArticleList;

const art = (id, published, updatedAt, lastBuiltAt) => ({ id, title: '記事' + id, published, updatedAt, lastBuiltAt });
const ids = (rows) => rows.map((a) => a.id);

describe('isStale (#795)', () => {
    it('公開中で updatedAt > lastBuiltAt の時だけ真', () => {
        expect(L.isStale(art('a', true, 200, 100))).toBe(true);
        expect(L.isStale(art('a', true, 100, 100))).toBe(false);
        expect(L.isStale(art('a', true, 100, 200))).toBe(false);
        expect(L.isStale(art('a', false, 200, 100))).toBe(false); // 未公開は「変更あり」にしない
        expect(L.isStale(art('a', true, 100, null))).toBe(true); // 一度も書き出していない公開中
        expect(L.isStale(null)).toBe(false);
    });
});

describe('bulkPublishPlan (#795)', () => {
    const list = [
        art('u1', false, 10, null),
        art('c1', true, 30, 20),
        art('s1', true, 20, 30),
        art('u2', false, 40, null),
        art('c2', true, 50, null),
        art('s2', true, 60, 60),
    ];

    it('① 空: 記事0件・選択0件・壊れた引数でも3つとも空', () => {
        const empty = { fresh: [], changed: [], same: [] };
        expect(L.bulkPublishPlan([], ['u1'])).toEqual(empty);
        expect(L.bulkPublishPlan(list, [])).toEqual(empty);
        expect(L.bulkPublishPlan(list, new Set())).toEqual(empty);
        expect(L.bulkPublishPlan(null, null)).toEqual(empty);
    });

    it('② 1種だけ: 未公開だけ・変更ありだけ・公開中だけ', () => {
        let p = L.bulkPublishPlan(list, ['u1', 'u2']);
        expect([ids(p.fresh), ids(p.changed), ids(p.same)]).toEqual([['u1', 'u2'], [], []]);
        p = L.bulkPublishPlan(list, ['c1']);
        expect([ids(p.fresh), ids(p.changed), ids(p.same)]).toEqual([[], ['c1'], []]);
        p = L.bulkPublishPlan(list, new Set(['s1', 's2']));
        expect([ids(p.fresh), ids(p.changed), ids(p.same)]).toEqual([[], [], ['s1', 's2']]);
    });

    it('③ 3種が混ざる: 選んだ順でなく保存の順に分ける', () => {
        const p = L.bulkPublishPlan(list, ['s2', 'u2', 'c2', 'u1', 's1', 'c1']);
        expect(ids(p.fresh)).toEqual(['u1', 'u2']);
        expect(ids(p.changed)).toEqual(['c1', 'c2']);
        expect(ids(p.same)).toEqual(['s1', 's2']);
        expect(p.fresh[0]).toBe(list[0]); // 記事は同じ物を指す (書き換えない)
    });

    it('④ picked に有って記事に無い id は数えない・id は文字列と数で比べる', () => {
        const p = L.bulkPublishPlan([art(7, false, 1, null), art('x', true, 2, 1)], ['7', 'gone', 'x']);
        expect(ids(p.fresh)).toEqual([7]);
        expect(ids(p.changed)).toEqual(['x']);
        expect(p.same).toEqual([]);
    });

    it('⑤ lastBuiltAt が null の公開中は「変更あり」', () => {
        const p = L.bulkPublishPlan(list, ['c2']);
        expect(ids(p.changed)).toEqual(['c2']);
        expect(p.same).toEqual([]);
    });

    it('⑥ 元の配列と記事を書き換えない', () => {
        const before = JSON.stringify(list);
        L.bulkPublishPlan(list, ['u1', 'c1', 's1']);
        expect(JSON.stringify(list)).toBe(before);
    });
});
