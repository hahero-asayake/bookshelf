// イシュー#779: 公開の記事一覧の「探す・並べる・絞る」(PublishArticleList) の単体。
// ① 探す所ごとに当たる・当たらない (除外中の本＝bookOf が null でも例外にしない)
// ② 全角半角・かな・大文字小文字の違いで当たる
// ③ 並べ替え3種の順・同じ値の時の安定・日時が無い記事は末尾
// ④ 絞り込みごとの件数と counts の一致
// ⑤ 検索・並べ替え・絞り込み (とタグ) の組み合わせ
// ⑥ 元の配列と記事を書き換えない
// ⑦ ブロックや項目が欠けた古い記事・未知の項目があっても例外にしない
// ⑧ 60件・600件でも速い (件数に対して跳ねない)
import { describe, it, expect } from 'vitest';

await import('../../js/publish-article-store.js');
await import('../../js/publish-article-list.js');
const L = globalThis.PublishArticleList;

const BOOKS = {
    B1: { title: '雨の日の本', author: '山田 太郎' },
    B2: { title: 'Kotlin入門', author: 'Jane Doe' },
    B3: { title: '除外中の本', author: '隠れた 人' },
};
const EXCLUDED = new Set(['B3']);
const SHELVES = { S1: 'ミステリー棚', S2: '旅の本' };
const ctx = {
    bookOf: (asin) => (EXCLUDED.has(asin) ? null : BOOKS[asin] || null),
    shelfNameOf: (id) => SHELVES[id] || '',
};

let seq = 0;
const art = (extra = {}) => {
    seq++;
    return {
        id: 'a' + seq, slug: 'a' + seq, publicId: null, title: '題' + seq, tags: [], blocks: [],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null, published: false,
        createdAt: 1000 + seq, updatedAt: 1000 + seq, lastBuiltAt: null, ...extra,
    };
};
const txt = (markdown) => ({ id: 'b' + (++seq), type: 'text', markdown });
const book = (asin, show = { shortMemo: false, rating: false, longMemo: false }) => ({ id: 'b' + (++seq), type: 'book', asin, show });
const shelf = (shelfId, asins = []) => ({ id: 'b' + (++seq), type: 'shelf', shelfId, items: asins.map((asin, i) => ({ id: 'p' + i, asin, order: i, show: {} })) });
const ids = (rows) => rows.map((a) => a.id);
const q = (articles, query, extra = {}) => ids(L.apply(articles, { query, ...extra }, ctx).rows);

describe('① 探す所', () => {
    const A = {
        title: art({ title: '春の読書記録' }),
        tag: art({ tags: ['推理小説'] }),
        text: art({ blocks: [txt('今日は **港町** を歩いた')] }),
        bookTitle: art({ blocks: [book('B1')] }),
        bookAuthor: art({ blocks: [book('B2')] }),
        shelfName: art({ blocks: [shelf('S1')] }),
        shelfBook: art({ blocks: [shelf('S2', ['B1'])] }),
        excluded: art({ blocks: [book('B3'), shelf('S2', ['B3'])] }),
    };
    const all = Object.values(A);
    it('題・タグ・文章・本の題名・著者・本棚名・本棚の本に当たる', () => {
        expect(q(all, '読書記録')).toEqual([A.title.id]);
        expect(q(all, '推理')).toEqual([A.tag.id]);
        expect(q(all, '港町')).toEqual([A.text.id]);
        expect(q(all, '雨の日')).toEqual([A.bookTitle.id, A.shelfBook.id]);
        expect(q(all, 'Jane')).toEqual([A.bookAuthor.id]);
        expect(q(all, 'ミステリー')).toEqual([A.shelfName.id]);
        expect(q(all, '山田')).toEqual([A.bookTitle.id, A.shelfBook.id]);
    });
    it('どこにも無い語は当たらない・除外中の本 (bookOf が null) は当たらず例外にもならない', () => {
        expect(q(all, '存在しない語')).toEqual([]);
        expect(q(all, '除外中')).toEqual([]);
        expect(q(all, '隠れた')).toEqual([]);
        expect(() => L.apply(all, { query: '旅' }, ctx)).not.toThrow();
        expect(q(all, '旅')).toEqual([A.shelfBook.id, A.excluded.id]);
    });
    it('語はすべて含む記事だけ (AND)・2つの所をまたいで当たらない', () => {
        expect(q(all, '雨の日 旅')).toEqual([A.shelfBook.id]);
        const two = art({ title: '春', tags: ['夏'] });
        expect(q([two], '春夏')).toEqual([]);
        expect(q([two], '春 夏')).toEqual([two.id]);
    });
    it('空の検索語・空白だけは全部残す', () => {
        expect(q(all, '')).toEqual(ids(all));
        expect(q(all, '　  ')).toEqual(ids(all));
        expect(ids(L.apply(all, {}, ctx).rows)).toEqual(ids(all));
    });
    it('ctx が無い・bookOf が投げても例外にしない', () => {
        expect(() => L.apply(all, { query: '雨' })).not.toThrow();
        const bad = { bookOf: () => { throw new Error('x'); }, shelfNameOf: () => { throw new Error('y'); } };
        expect(() => L.apply(all, { query: '雨', filter: 'unpushed' }, bad)).not.toThrow();
    });
});

describe('② 文字の揃え', () => {
    const a = art({ title: 'ＡＢＣ　ﾐｽﾃﾘｰ の カタカナ', tags: ['Kotlin'] });
    const b = art({ title: 'ひらがな の きろく' });
    it('全角半角・大文字小文字・かな (ひらがな⇔カタカナ) の違いで当たる', () => {
        expect(q([a, b], 'abc')).toEqual([a.id]);
        expect(q([a, b], 'ＡＢｃ')).toEqual([a.id]);
        expect(q([a, b], 'ミステリー')).toEqual([a.id]);
        expect(q([a, b], 'みすてりー')).toEqual([a.id]);
        expect(q([a, b], 'かたかな')).toEqual([a.id]);
        expect(q([a, b], 'ヒラガナ')).toEqual([b.id]);
        expect(q([a, b], 'KOTLIN')).toEqual([a.id]);
        expect(q([a, b], 'ｋｏｔｌｉｎ')).toEqual([a.id]);
    });
    it('normalize は1か所: NFKC・小文字・カタカナ→ひらがな', () => {
        expect(L.normalize('ＡｂＣ ｶﾞｲﾄﾞ ヴ')).toBe('abc がいど ゔ');
        expect(L.terms(' 雨　の日  ')).toEqual(['雨', 'の日']);
    });
});

describe('③ 並べ替え', () => {
    const x = art({ title: 'い', createdAt: 300, updatedAt: 500 });
    const y = art({ title: 'あ', createdAt: 100, updatedAt: 900 });
    const z = art({ title: 'う', createdAt: 200, updatedAt: 100 });
    const list = [x, y, z];
    const s = (sort, arr = list) => ids(L.apply(arr, { sort }, ctx).rows);
    it('updated＝更新が新しい順・created＝作った順で新しい順・title＝題の順', () => {
        expect(s('updated')).toEqual([y.id, x.id, z.id]);
        expect(s('created')).toEqual([x.id, z.id, y.id]);
        expect(s('title')).toEqual([y.id, x.id, z.id]);
    });
    it('題の順は数字を数として比べる', () => {
        const t2 = art({ title: '記事 2' }); const t10 = art({ title: '記事 10' }); const t1 = art({ title: '記事 1' });
        expect(s('title', [t10, t2, t1])).toEqual([t1.id, t2.id, t10.id]);
    });
    it('同じ値は元の配列の順のまま (安定)', () => {
        const p = art({ title: '同じ', createdAt: 5, updatedAt: 5 });
        const r = art({ title: '同じ', createdAt: 5, updatedAt: 5 });
        const t = art({ title: '同じ', createdAt: 5, updatedAt: 5 });
        for (const sort of L.SORTS) {
            expect(s(sort, [p, r, t])).toEqual([p.id, r.id, t.id]);
            expect(s(sort, [t, p, r])).toEqual([t.id, p.id, r.id]);
        }
    });
    it('日時・題が無い古い記事は末尾 (その中も元の順)', () => {
        const n1 = art({ title: '', createdAt: undefined, updatedAt: null });
        const n2 = art({ title: undefined, createdAt: 'x', updatedAt: NaN });
        const arr = [n1, x, n2, y];
        expect(s('updated', arr)).toEqual([y.id, x.id, n1.id, n2.id]);
        expect(s('created', arr)).toEqual([x.id, y.id, n1.id, n2.id]);
        expect(s('title', arr)).toEqual([y.id, x.id, n1.id, n2.id]);
    });
    it('向き: 日付は新しい順・タイトルは昇順から始まり、逆にできる。知らない向きは始まりの向き (イシュー#1137)', () => {
        const d = (sort, dir, arr = list) => ids(L.apply(arr, { sort, dir }, ctx).rows);
        expect(L.SORT_START).toEqual({ updated: 'desc', created: 'desc', title: 'asc' });
        for (const sort of L.SORTS) {
            expect(d(sort, L.SORT_START[sort])).toEqual(s(sort));
            expect(d(sort, 'zzz')).toEqual(s(sort));
            expect(d(sort, L.SORT_START[sort] === 'asc' ? 'desc' : 'asc')).toEqual([...s(sort)].reverse());
        }
    });
    it('逆の向きでも、同じ値は元の順のまま・日時やタイトルが無い記事は末尾 (イシュー#1137)', () => {
        const p = art({ title: '同じ', createdAt: 5, updatedAt: 5 });
        const r = art({ title: '同じ', createdAt: 5, updatedAt: 5 });
        const n = art({ title: '', createdAt: undefined, updatedAt: null });
        for (const sort of L.SORTS) for (const dir of ['asc', 'desc']) {
            expect(ids(L.apply([n, p, r], { sort, dir }, ctx).rows)).toEqual([p.id, r.id, n.id]);
        }
    });
    it('知らない sort・無しは元の順', () => {
        expect(s(undefined)).toEqual(ids(list));
        expect(s('zzz')).toEqual(ids(list));
    });
});

describe('④ 絞り込みと counts', () => {
    // 題も文章も無い記事・2台で変更の記事・公開待ちの記事が混ざった一覧 (公開待ちかどうかは、ここでは見ない＝push の状態だけで分ける)
    const pushed = art({ published: true, publicId: 'P1', updatedAt: 5, lastBuiltAt: 5, blocks: [txt('本文')] });
    const pushedTwo = art({ published: true, publicId: 'P2', updatedAt: 4, lastBuiltAt: 5, mergeNote: { role: 'kept', pair: 'c1', at: 1 } });
    const changed = art({ published: true, publicId: 'P3', updatedAt: 9999, lastBuiltAt: 1, blocks: [txt('本文')] });
    const draft = art({ blocks: [txt('書きかけ')] });
    const noContent = art({ title: '無題の記事' });
    const draftTwo = art({ title: '題（別の版 11/29 9:05）', mergeNote: { role: 'copy', pair: 'x', at: 1 }, blocks: [txt('別')] });
    // push の途中で止まった記事: 公開の印は在るが、送った時刻が無い＝札も絞り込みも「未push」
    const stopped = art({ published: true, publicId: 'P4' });
    const list = [pushed, pushedTwo, changed, draft, noContent, draftTwo, stopped];
    const f = (filter) => ids(L.apply(list, { filter }, ctx).rows);
    it('項目は4つだけ (未編集・公開待ち・2台で変更の項目は無い)', () => {
        expect(L.FILTERS).toEqual(['all', 'unpushed', 'changed', 'pushed']);
    });
    it('どの記事も、札と同じ1つの項目だけに入る', () => {
        expect(f('unpushed')).toEqual([draft.id, noContent.id, draftTwo.id, stopped.id]);
        expect(f('changed')).toEqual([changed.id]);
        expect(f('pushed')).toEqual([pushed.id, pushedTwo.id]);
        for (const a of list) expect(L.FILTERS.filter((k) => k !== 'all' && f(k).includes(a.id))).toEqual([L.pushState(a)]);
    });
    it('未push＋push後に変更あり＋push済＝すべて (0件の項目も数に出す・検索で絞っても同じ)', () => {
        for (const [arr, query] of [[list, ''], [list, '別'], [[draft], ''], [[], '']]) {
            const c = L.apply(arr, { query }, ctx).counts;
            expect(Object.keys(c)).toEqual(L.FILTERS);
            expect(c.unpushed + c.changed + c.pushed).toBe(c.all);
        }
        expect(L.apply([draft], {}, ctx).counts).toEqual({ all: 1, unpushed: 1, changed: 0, pushed: 0 });
    });
    it('all と知らない filter は全部', () => {
        expect(f('all')).toEqual(ids(list));
        expect(f('nope')).toEqual(ids(list));
        expect(f('empty')).toEqual(ids(list));
    });
    it('counts は各項目を選んだ時の件数と一致・total は渡した数', () => {
        const res = L.apply(list, {}, ctx);
        expect(res.total).toBe(list.length);
        for (const k of L.FILTERS) expect(res.counts[k]).toBe(f(k).length);
    });
    it('記事でない物の push の状態は「未push」', () => {
        expect([null, undefined, {}].map(L.pushState)).toEqual(['unpushed', 'unpushed', 'unpushed']);
    });
});

describe('⑤ 組み合わせ', () => {
    const a = art({ title: '雨の記録 1', tags: ['日記'], published: true, publicId: 'X', updatedAt: 10, lastBuiltAt: 10, createdAt: 3 });
    const b = art({ title: '雨の記録 2', tags: ['ニッキ'], updatedAt: 30, createdAt: 1 });
    const c = art({ title: '晴れの記録', tags: ['日記'], updatedAt: 20, createdAt: 2 });
    const d = art({ title: '雨の詩', updatedAt: 40, createdAt: 4 });
    const list = [a, b, c, d];
    it('検索＋絞り込み＋並べ替え', () => {
        const r = L.apply(list, { query: '雨', filter: 'unpushed', sort: 'updated' }, ctx);
        expect(ids(r.rows)).toEqual([d.id, b.id]);
        expect(r.counts).toEqual({ all: 3, unpushed: 2, changed: 0, pushed: 1 });
        expect(r.total).toBe(4);
    });
    it('タグで絞る (表記ゆれは normalizeTagKey と同じ扱い)＋検索＋並べ替え', () => {
        expect(ids(L.apply(list, { tag: '日記', sort: 'updated' }, ctx).rows)).toEqual([c.id, a.id]);
        expect(ids(L.apply(list, { tag: ' 日記 ', query: '雨' }, ctx).rows)).toEqual([a.id]);
        expect(L.apply(list, { tag: '日記' }, ctx).counts.all).toBe(2);
    });
    it('groupByTag: 段の順は並べた順・表記ゆれは1段・タグ無しは最後', () => {
        const t1 = art({ tags: ['Ｍｅｍｏ', '旅'] });
        const t2 = art({ tags: ['memo', 'memo'] });
        const t3 = art({ tags: [] });
        const t4 = art({ tags: ['旅'] });
        const g = L.groupByTag([t1, t2, t3, t4]);
        expect(g.map((x) => [x.key, x.label, ids(x.rows)])).toEqual([
            ['memo', 'Ｍｅｍｏ', [t1.id, t2.id]],
            ['旅', '旅', [t1.id, t4.id]],
            ['', '', [t3.id]],
        ]);
        expect(L.groupByTag(undefined)).toEqual([]);
    });
});

describe('⑥ 書き換えない', () => {
    it('元の配列・記事・ctx の戻りを書き換えず、rows は新しい配列', () => {
        const list = [art({ title: 'う', tags: ['x'], blocks: [txt('a'), book('B1'), shelf('S1', ['B2'])] }), art({ title: 'あ' }), art({ title: 'い', mergeNote: { role: 'copy', pair: 'z', at: 1 } })];
        const before = JSON.stringify(list);
        const order = ids(list);
        const booksBefore = JSON.stringify(BOOKS);
        for (const sort of [...L.SORTS, undefined]) for (const filter of L.FILTERS) {
            const r = L.apply(list, { query: 'う x', sort, filter, tag: 'x' }, ctx);
            expect(r.rows).not.toBe(list);
            L.apply(list, { sort, filter }, ctx);
        }
        L.groupByTag(list);
        expect(JSON.stringify(list)).toBe(before);
        expect(ids(list)).toEqual(order);
        expect(JSON.stringify(BOOKS)).toBe(booksBefore);
        const r = L.apply(list, { sort: 'title' }, ctx);
        expect(r.rows[0]).toBe(list[1]);
    });
});

describe('⑦ 欠けた・古い・知らない項目', () => {
    const odd = [
        null, undefined, 3, 'x',
        { id: 'o1' },
        { id: 'o2', title: 42, tags: 'not-array', blocks: 'nope' },
        { id: 'o3', tags: [null, 5, '  ', 'ok'], blocks: [null, 7, { type: 'unknown', foo: 1 }, { type: 'text' }, { type: 'book' }, { type: 'shelf', items: [null, {}, { asin: 'B1' }] }, { type: 'shelf', items: 'x' }] },
        { id: 'o4', title: '未来の記事', blocks: [{ type: 'video', url: 'x' }], futureField: { deep: [1, 2] }, mergeNote: 'string' },
        { id: 'o5', title: '無題の記事', blocks: [{ type: 'book', asin: 'B1', show: null }] },
    ];
    it('どの組み合わせでも例外にせず、記事でない要素は落とす (total は渡した数)', () => {
        for (const sort of [...L.SORTS, 'x']) for (const filter of L.FILTERS) for (const query of ['', '雨', 'ok', '未来']) {
            expect(() => L.apply(odd, { query, sort, filter, tag: 'ok' }, ctx)).not.toThrow();
            expect(() => L.apply(odd, { query, sort, filter }, ctx)).not.toThrow();
        }
        const r = L.apply(odd, {}, ctx);
        expect(r.total).toBe(odd.length);
        expect(ids(r.rows)).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
        expect(() => L.groupByTag(odd)).not.toThrow();
    });
    it('欠けた所は探さないだけ・本棚の中の本は当たる', () => {
        expect(ids(L.apply(odd, { query: '雨の日' }, ctx).rows)).toEqual(['o3', 'o5']);
        expect(ids(L.apply(odd, { query: 'ok' }, ctx).rows)).toEqual(['o3']);
    });
    it('記事の配列でない・状態が無い時も空で返す', () => {
        expect(L.apply(undefined, undefined, undefined)).toEqual({ rows: [], total: 0, counts: { all: 0, unpushed: 0, changed: 0, pushed: 0 } });
        expect(L.apply({}, null, ctx).rows).toEqual([]);
    });
});

describe('⑧ 件数に対して跳ねない', () => {
    const make = (n) => Array.from({ length: n }, (_, i) => art({
        title: `記事 ${i} ${i % 7 ? 'あめ' : 'ハレ'}`,
        tags: [`タグ${i % 5}`],
        updatedAt: (i * 7919) % 1000, createdAt: i,
        published: i % 3 === 0,
        blocks: [txt('段落 '.repeat(40) + i), book(i % 2 ? 'B1' : 'B2'), shelf('S1', ['B1', 'B2', 'B3'])],
    }));
    const STATES = [{ query: 'あめ 記事', sort: 'updated', filter: 'unpushed' }, { sort: 'title' }, { query: 'kotlin', sort: 'created', filter: 'changed' }];
    const once = (list, state) => {
        const t0 = performance.now();
        L.apply(list, state, ctx);
        return performance.now() - t0;
    };
    it('600件は60件の約10倍の範囲 (固定の秒数でなく比で見る)', () => {
        const small = make(60);
        const big = make(600);
        // 適用1回ずつの時間を60件と600件で交互に20回測り、最小値を比べる (イシュー#1117)。何回分かをまとめて測ると、
        // 機械が混んだ時に600件の側だけが途中で CPU を他へ譲り、待った時間が比に乗る (15回分＝約12msをまとめた時は、
        // 最小値や中央値にしても40倍を超えた)。1回は1ms前後なので、途切れずに終わる回が混じる。温める前の遅い回も最小値で落ちる
        let tSmall = 0, tBig = 0;
        for (const state of STATES) {
            let s = Infinity, b = Infinity;
            for (let k = 0; k < 20; k++) {
                s = Math.min(s, once(small, state));
                b = Math.min(b, once(big, state));
            }
            tSmall += s;
            tBig += b;
        }
        // 線形なら約10倍。n log n の並べ替えと揺れを見込んで 40倍を上限にする (2乗なら約100倍で落ちる)
        expect(tBig / tSmall).toBeLessThan(40);
        expect(L.apply(big, { sort: 'updated' }, ctx).rows).toHaveLength(600);
    });
});
