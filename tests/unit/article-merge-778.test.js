// イシュー#778 案C: 記事の3方向の合わせ (PublishArticleMerge) の単体。
// ① step1 の設計メモの表 (段1 一覧・段2 項目・段3 段落・ブロック・並び)
// ② 失わない検査 (決まった種で数百通り両側を直し、足した・直した文が結果か conflicts に在る／片方だけが触った所はその側の値)
// ③ 同じ入力なら同じ結果
// ④ base が null・id の欠けた/重なった古いデータでも例外にせず、文を失わない側に倒す
import { describe, it, expect } from 'vitest';

await import('../../js/publish-article-store.js');
await import('../../js/publish-article-merge.js');
const M = globalThis.PublishArticleMerge;

const txt = (id, ...paras) => ({ id, type: 'text', markdown: paras.join('\n\n') });
const art = (id, extra = {}) => ({
    id, slug: id, publicId: null, title: '題 ' + id, tags: [], blocks: [txt(id + '-b1', '一段落目', '二段落目', '三段落目')],
    theme: { layout: 'book-a-shelf-a', color: 'white' }, sourceShelfId: null, published: false,
    createdAt: 1000, updatedAt: 1000, lastBuiltAt: null, ...extra,
});
const cl = (v) => JSON.parse(JSON.stringify(v));
const edit = (a, fn) => { const c = cl(a); fn(c); return c; };
const md = (a, i = 0) => a.blocks[i].markdown;
const byId = (list, id) => list.find((a) => a.id === id);

describe('段1 一覧（記事の id ごと）', () => {
    const A = art('a1');
    it('元に無く手元だけに在る記事は採る／保存先だけに在る記事も採る (S2)', () => {
        const L = art('l1'); const R = art('r1');
        const res = M.merge([A], [A, L], [A, R]);
        expect(res.articles.map((a) => a.id)).toEqual(['a1', 'r1', 'l1']);
        expect(res.conflicts).toEqual([]);
    });
    it('別の記事をそれぞれ直した時は両方の直しが入る (S1)', () => {
        const B = art('b1');
        const L = [edit(A, (a) => { a.title = 'A の題'; }), B];
        const R = [A, edit(B, (a) => { a.title = 'B の題'; })];
        const res = M.merge([A, B], L, R);
        expect(byId(res.articles, 'a1').title).toBe('A の題');
        expect(byId(res.articles, 'b1').title).toBe('B の題');
        expect(res.conflicts).toEqual([]);
    });
    it('手元が元のまま・保存先が消した→消す', () => {
        expect(M.merge([A], [A], []).articles).toEqual([]);
    });
    it('手元が直し・保存先が消した→残す (S9・keptLocalEdit)', () => {
        const L = edit(A, (a) => { a.title = '直した'; });
        const res = M.merge([A], [L], []);
        expect(res.articles).toEqual([L]);
        expect(res.notes).toContainEqual({ kind: 'keptLocalEdit', articleId: 'a1' });
    });
    it('手元が消し・保存先が元のまま→消す', () => {
        expect(M.merge([A], [], [A]).articles).toEqual([]);
    });
    it('手元が消し・保存先が直した→残す (S8・keptRemoteEdit)', () => {
        const R = edit(A, (a) => { a.title = '直した'; });
        const res = M.merge([A], [], [R]);
        expect(res.articles).toEqual([R]);
        expect(res.notes).toContainEqual({ kind: 'keptRemoteEdit', articleId: 'a1' });
    });
    it('元に無い同じ id: 同じ中身なら1つ・違えば両方を「足した」として合わせる', () => {
        const L = art('n1'); const R = cl(L);
        expect(M.merge([], [L], [R]).articles).toHaveLength(1);
        const R2 = edit(L, (a) => { a.blocks[0].markdown = '別の文'; });
        const res = M.merge([], [L], [R2]);
        expect(res.articles).toHaveLength(1);
        expect(md(res.articles[0])).toContain('別の文');
        expect(md(res.articles[0])).toContain('一段落目');
    });
    it('slug が重なったらこの端末だけの記事の方を振り直す', () => {
        const L = art('l1', { slug: 'same' }); const R = art('r1', { slug: 'same' });
        const res = M.merge([], [L], [R]);
        expect(byId(res.articles, 'r1').slug).toBe('same');
        expect(byId(res.articles, 'l1').slug).toBe('same-2');
    });
    it('両方が記事の並びを変えた→保存先の並び (orderRemote)', () => {
        const B = art('b1'); const C = art('c1');
        const res = M.merge([A, B, C], [C, A, B], [B, C, A]);
        expect(res.articles.map((a) => a.id)).toEqual(['b1', 'c1', 'a1']);
        expect(res.notes.some((n) => n.kind === 'orderRemote')).toBe(true);
    });
    it('手元だけが並びを変えた→手元の並び', () => {
        const B = art('b1'); const C = art('c1');
        expect(M.merge([A, B, C], [C, A, B], [A, B, C]).articles.map((a) => a.id)).toEqual(['c1', 'a1', 'b1']);
    });
});

describe('段2 記事の中（項目ごと）', () => {
    const A = art('a1');
    it('題を両方が別の値に→ぶつかり・結果は保存先 (S6)', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.title = '手元'; }), edit(A, (a) => { a.title = '保存先'; }));
        expect(res.article.title).toBe('保存先');
        expect(res.conflicts).toEqual([{ articleId: 'a1', where: { kind: 'field', field: 'title' }, local: '手元', remote: '保存先' }]);
    });
    it('見た目の色を両方が別の値に→ぶつかり (theme.color)', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.theme.color = 'red'; }), edit(A, (a) => { a.theme.color = 'blue'; }));
        expect(res.article.theme.color).toBe('blue');
        expect(res.conflicts[0].where).toEqual({ kind: 'field', field: 'theme.color' });
    });
    it('見た目の配置と色を別々に変えた→両方入る', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.theme.color = 'red'; }), edit(A, (a) => { a.theme.layout = 'book-c-shelf-c'; }));
        expect(res.article.theme).toEqual({ layout: 'book-c-shelf-c', color: 'red' });
        expect(res.conflicts).toEqual([]);
    });
    it('タグは集合で合わせる（足す・消す・表記ゆれは同じタグ）', () => {
        const B = edit(A, (a) => { a.tags = ['SF', '小説']; });
        const L = edit(B, (a) => { a.tags = ['ＳＦ', '新書']; }); // 小説を消し、新書を足す (ＳＦ は SF と同じ)
        const R = edit(B, (a) => { a.tags = ['SF', '小説', '漫画']; });
        expect(M.mergeArticle(B, L, R).article.tags).toEqual(['SF', '漫画', '新書']);
    });
    it('published は片方だけが変えた値・ぶつからない', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.published = true; a.title = 'x'; }), edit(A, (a) => { a.title = 'x'; a.sourceShelfId = 's'; }));
        expect(res.article.published).toBe(true);
        expect(res.conflicts).toEqual([]);
    });
    it('記録用の項目は両方が変えたら保存先・ぶつかりにしない', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.ogHash = 'L'; a.title = 'T'; }), edit(A, (a) => { a.ogHash = 'R'; a.title = 'T'; }));
        expect(res.article.ogHash).toBe('R');
        expect(res.conflicts).toEqual([]);
    });
    it('知らない項目は落とさない（片方だけ→その値・両方→保存先）', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a._x = 1; a._y = 'L'; }), edit(A, (a) => { a._z = 2; a._y = 'R'; }));
        expect(res.article._x).toBe(1);
        expect(res.article._z).toBe(2);
        expect(res.article._y).toBe('R');
        expect(res.conflicts).toEqual([]);
    });
    it('B が公開し A が中身を直した→記録は B・updatedAt は lastBuiltAt より後 (S15)', () => {
        const L = edit(A, (a) => { a.blocks[0].markdown = '一段落目\n\n直した\n\n三段落目'; a.updatedAt = 2000; });
        const R = edit(A, (a) => { a.published = true; a.publicId = 'pub1'; a.lastBuiltAt = 5000; a.updatedAt = 1000; });
        const res = M.mergeArticle(A, L, R);
        expect(res.article.publicId).toBe('pub1');
        expect(res.article.published).toBe(true);
        expect(md(res.article)).toContain('直した');
        expect(res.article.updatedAt).toBeGreaterThan(res.article.lastBuiltAt);
    });
    it('結果の中身が保存先と同じなら updatedAt は保存先の値', () => {
        const L = edit(A, (a) => { a.updatedAt = 9999; a.lastBuiltAt = 1; });
        const R = edit(A, (a) => { a.title = 'R'; a.updatedAt = 3000; });
        expect(M.mergeArticle(A, L, R).article.updatedAt).toBe(3000);
    });
    it('結果のキーの並びは保存先を土台にする（中身が同じなら文字列も同じ）', () => {
        const R = edit(A, (a) => { a.title = 'R'; });
        const L = { ...A };
        expect(JSON.stringify(M.mergeArticle(A, L, R).article)).toBe(JSON.stringify(R));
    });
    it('fields で比べる項目を絞ると、外の項目は保存先の値', () => {
        const L = edit(A, (a) => { a.title = 'L'; a.published = true; });
        const R = edit(A, (a) => { a.sourceShelfId = 's'; });
        const res = M.mergeArticle(A, L, R, { fields: ['title', 'blocks'] });
        expect(res.article.title).toBe('L');
        expect(res.article.published).toBe(false);
        expect(res.article.sourceShelfId).toBe('s');
    });
});

describe('段3 文章ブロックの中（段落ごと）', () => {
    const base = '一段落目\n\n二段落目\n\n三段落目';
    it('別の段落を直した→両方入る (S4)', () => {
        const r = M.mergeText(base, '一段落目 L\n\n二段落目\n\n三段落目', '一段落目\n\n二段落目\n\n三段落目 R');
        expect(r.text).toBe('一段落目 L\n\n二段落目\n\n三段落目 R');
        expect(r.conflicts).toEqual([]);
    });
    it('同じ段落を別の文に→ぶつかり・結果は保存先の文 (S5)', () => {
        const r = M.mergeText(base, '一段落目\n\n二 L\n\n三段落目', '一段落目\n\n二 R\n\n三段落目');
        expect(r.text).toBe('一段落目\n\n二 R\n\n三段落目');
        expect(r.conflicts).toEqual([{ index: 1, count: 1, local: '二 L', remote: '二 R' }]);
    });
    it('同じ直し→1つ (S14)', () => {
        const x = '一段落目\n\n同じ\n\n三段落目';
        expect(M.mergeText(base, x, x)).toEqual({ text: x, conflicts: [], whole: false });
    });
    it('同じ位置に両方が段落を足した→保存先→手元の順で両方 (S11)', () => {
        const r = M.mergeText(base, '一段落目\n\nL足し\n\n二段落目\n\n三段落目', '一段落目\n\nR足し\n\n二段落目\n\n三段落目');
        expect(r.text).toBe('一段落目\n\nR足し\n\nL足し\n\n二段落目\n\n三段落目');
        expect(r.conflicts).toEqual([]);
    });
    it('片方が消し片方が直した→直した方を残す', () => {
        expect(M.mergeText(base, '一段落目\n\n三段落目', '一段落目\n\n二 R\n\n三段落目').text).toBe('一段落目\n\n二 R\n\n三段落目');
        expect(M.mergeText(base, '一段落目\n\n二 L\n\n三段落目', '一段落目\n\n三段落目').text).toBe('一段落目\n\n二 L\n\n三段落目');
    });
    it('末尾に両方が足した時、段落の間の空行を保つ', () => {
        const r = M.mergeText('a', 'a\n\nL', 'a\n\nR');
        expect(r.text).toBe('a\n\nR\n\nL');
    });
    it('空行の数（区切り）は変えない', () => {
        const b = 'a\n\n\n\nb'; const r = M.mergeText(b, 'a L\n\n\n\nb', 'a\n\n\n\nb R');
        expect(r.text).toBe('a L\n\n\n\nb R');
    });
    it('段落の数の積が上限を超える文章はブロック全体のぶつかり', () => {
        const big = Array.from({ length: 300 }, (_, i) => 'p' + i).join('\n\n');
        const r = M.mergeText(big, big + '\n\nL', big + '\n\nR');
        expect(r.whole).toBe(true);
        expect(r.text).toBe(big + '\n\nR');
        expect(r.conflicts[0].local).toBe(big + '\n\nL');
    });
});

describe('ブロック（id ごと）と並び', () => {
    const A = art('a1', { blocks: [txt('t1', 'x'), { id: 'k1', type: 'book', asin: 'B1', show: { shortMemo: true, rating: true, longMemo: false } },
        { id: 's1', type: 'shelf', shelfId: 'sh1', items: [{ id: 'p1', blockId: 's1', asin: 'X1', order: 0, show: { shortMemo: true, rating: true } }] }] });
    it('同じ記事の別のブロックを直した→両方入る (S3)', () => {
        const L = edit(A, (a) => { a.blocks[0].markdown = 'x L'; });
        const R = edit(A, (a) => { a.blocks[1].show.rating = false; });
        const res = M.mergeArticle(A, L, R);
        expect(md(res.article)).toBe('x L');
        expect(res.article.blocks[1].show.rating).toBe(false);
        expect(res.conflicts).toEqual([]);
    });
    it('同じ本ブロックを別の本に→ぶつかり (S7)', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.blocks[1].asin = 'BL'; }), edit(A, (a) => { a.blocks[1].asin = 'BR'; }));
        expect(res.article.blocks[1].asin).toBe('BR');
        expect(res.conflicts[0].where).toEqual({ kind: 'block', blockId: 'k1' });
        expect(res.conflicts[0].local.asin).toBe('BL');
    });
    it('同じ本棚ブロックを別の本棚に→ぶつかり (S7)', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.blocks[2].shelfId = 'L'; }), edit(A, (a) => { a.blocks[2].shelfId = 'R'; }));
        expect(res.conflicts[0].where).toEqual({ kind: 'block', blockId: 's1' });
    });
    it('本棚ブロックに別々の本を足した→両方入り order は並びの順 (S13)', () => {
        const it2 = (id, asin) => ({ id, blockId: 's1', asin, order: 1, show: { shortMemo: true, rating: true } });
        const L = edit(A, (a) => { a.blocks[2].items.push(it2('pL', 'XL')); });
        const R = edit(A, (a) => { a.blocks[2].items.push(it2('pR', 'XR')); });
        const items = M.mergeArticle(A, L, R).article.blocks[2].items;
        expect(items.map((x) => x.id)).toEqual(['p1', 'pR', 'pL']);
        expect(items.map((x) => x.order)).toEqual([0, 1, 2]);
    });
    it('同じ配置を別の本に→item のぶつかり', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.blocks[2].items[0].asin = 'L'; }), edit(A, (a) => { a.blocks[2].items[0].asin = 'R'; }));
        expect(res.conflicts[0].where).toEqual({ kind: 'item', blockId: 's1', itemId: 'p1' });
    });
    it('ブロックを消した×同じブロックを直した→直した方が残る (S10・両向き)', () => {
        const L = edit(A, (a) => { a.blocks.splice(0, 1); });
        const R = edit(A, (a) => { a.blocks[0].markdown = 'x R'; });
        expect(M.mergeArticle(A, L, R).article.blocks[0].markdown).toBe('x R');
        expect(M.mergeArticle(A, R, L).article.blocks[0].markdown).toBe('x R');
    });
    it('元のままのブロックを片方が消した→消える', () => {
        const L = edit(A, (a) => { a.blocks.splice(1, 1); a.title = 'T'; });
        const R = edit(A, (a) => { a.blocks[0].markdown = 'x R'; });
        expect(M.mergeArticle(A, L, R).article.blocks.map((b) => b.id)).toEqual(['t1', 's1']);
    });
    it('両方が並びを変えた→保存先の並び。手元だけのブロックは手元の前後関係（直前の id の直後）で入る (S12)', () => {
        const L = edit(A, (a) => { a.blocks.reverse(); a.blocks.push(txt('tL', 'L')); }); // s1,k1,t1,tL
        const R = edit(A, (a) => { a.blocks = [a.blocks[1], a.blocks[0], a.blocks[2]]; }); // k1,t1,s1
        const res = M.mergeArticle(A, L, R);
        expect(res.article.blocks.map((b) => b.id)).toEqual(['k1', 't1', 'tL', 's1']);
        expect(res.notes.some((n) => n.kind === 'orderRemote')).toBe(true);
    });
    it('同じ id で種類が違う→ブロック全体のぶつかり', () => {
        const res = M.mergeArticle(A, edit(A, (a) => { a.blocks[1] = { id: 'k1', type: 'text', markdown: 'L' }; }), edit(A, (a) => { a.blocks[1].asin = 'BR'; }));
        expect(res.conflicts[0].where).toEqual({ kind: 'block', blockId: 'k1' });
        expect(res.conflicts[0].local.markdown).toBe('L');
    });
});

describe('残し方（案ア）: keepLocalVersions / applyLocal', () => {
    const A = art('a1', { publicId: 'pub', published: true, lastBuiltAt: 1500, ogHash: 'h' });
    it('同じ段落がぶつかった記事だけ別の版を作り、元の記事の直後に置く (S5)', () => {
        const L = edit(A, (a) => { a.blocks[0].markdown = '一段落目 L\n\n二 L\n\n三段落目'; });
        const R = edit(A, (a) => { a.blocks[0].markdown = '一段落目\n\n二 R\n\n三段落目 R'; });
        const B = art('b1');
        const res = M.merge([A, B], [L, B], [R, B]);
        const kept = M.keepLocalVersions(res, { newId: (id) => id + '-v2', now: 7000, stamp: '11/29 16:05' });
        expect(kept.copies).toEqual([{ from: 'a1', to: 'a1-v2' }]);
        expect(kept.articles.map((a) => a.id)).toEqual(['a1', 'a1-v2', 'b1']);
        const [orig, copy] = kept.articles;
        expect(md(orig)).toBe('一段落目 L\n\n二 R\n\n三段落目 R');
        expect(md(copy)).toBe('一段落目 L\n\n二 L\n\n三段落目 R');
        expect(copy.title).toBe('題 a1（別の版 11/29 16:05）');
        expect(copy).toMatchObject({ publicId: null, published: false, lastBuiltAt: null, createdAt: 7000, updatedAt: 7000 });
        expect(copy.ogHash).toBeUndefined();
        expect(copy.slug).not.toBe(orig.slug);
        expect(copy.mergeNote).toEqual({ role: 'copy', pair: 'a1', at: 7000 });
        expect(orig.mergeNote).toEqual({ role: 'kept', pair: 'a1-v2', at: 7000 });
        expect(orig.publicId).toBe('pub');
    });
    it('題がぶつかった時、別の版の題はこの端末の題＋（別の版）', () => {
        const res = M.merge([A], [edit(A, (a) => { a.title = '手元'; })], [edit(A, (a) => { a.title = '保存先'; })]);
        const kept = M.keepLocalVersions(res, { newId: () => 'n', now: 1, stamp: 's' });
        expect(kept.articles.map((a) => a.title)).toEqual(['保存先', '手元（別の版 s）']);
    });
    it('ぶつかりが無ければ何も増えない', () => {
        const res = M.merge([A], [edit(A, (a) => { a.title = 'L'; })], [A]);
        const kept = M.keepLocalVersions(res, { newId: () => 'n', now: 1, stamp: 's' });
        expect(kept.copies).toEqual([]);
        expect(kept.articles).toEqual(res.articles);
    });
    it('合わせた後の記事でもう一度合わせても、同じぶつかりで別の版が増えない', () => {
        const L = edit(A, (a) => { a.blocks[0].markdown = '一段落目\n\n二 L\n\n三段落目'; });
        const R = edit(A, (a) => { a.blocks[0].markdown = '一段落目\n\n二 R\n\n三段落目'; });
        const kept = M.keepLocalVersions(M.merge([A], [L], [R]), { newId: () => 'c', now: 1, stamp: 's' });
        // 送り直しがまた失敗し、保存先は R のまま→手元 (kept) と保存先 R をもう一度合わせる
        const again = M.merge([A], kept.articles, [R]);
        expect(again.conflicts).toEqual([]);
        expect(again.articles.map((a) => a.id)).toEqual(['a1', 'c']);
    });
});

// ---- ② 失わない検査 ----
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function mutate(a, side, rand, tokens) {
    const c = cl(a);
    const n = 1 + Math.floor(rand() * 4);
    let k = 0;
    const tok = () => { const t = `${side}${tokens.length}z`; tokens.push(t); return t; };
    for (let m = 0; m < n; m++) {
        const op = Math.floor(rand() * 7);
        const blocks = c.blocks;
        const textBlocks = blocks.filter((b) => b.type === 'text');
        if (op === 0) { c.title = '題' + tok(); continue; }
        if (op === 1) { blocks.splice(Math.floor(rand() * (blocks.length + 1)), 0, txt(`${side}blk${k++}${tokens.length}`, tok())); continue; }
        if (op === 2 && blocks.length > 1) { blocks.splice(Math.floor(rand() * blocks.length), 1); continue; }
        if (!textBlocks.length) continue;
        const b = textBlocks[Math.floor(rand() * textBlocks.length)];
        const ps = b.markdown.split('\n\n');
        const i = Math.floor(rand() * ps.length);
        if (op === 3 || op === 4) ps[i] = ps[i] + ' ' + tok(); // 段落を直す
        else if (op === 5) ps.splice(i, 0, tok()); // 段落を足す
        else if (ps.length > 1) ps.splice(i, 1); // 段落を消す
        b.markdown = ps.join('\n\n');
    }
    return c;
}
const textOf = (list) => JSON.stringify(list);

describe('失わない検査（決まった種で 400 通り）', () => {
    it('どちらかが足した・直した文は、結果か conflicts に必ず在り、残し方の後はどれかの記事に必ず在る', () => {
        for (let seed = 1; seed <= 400; seed++) {
            const rand = rng(seed);
            const base = [art('a1', { blocks: [txt('t1', 'p0', 'p1', 'p2', 'p3'), txt('t2', 'q0', 'q1')] }), art('a2')];
            const lt = []; const rt = [];
            const L = base.map((a) => (rand() < 0.7 ? mutate(a, 'L', rand, lt) : cl(a)));
            const R = base.map((a) => (rand() < 0.7 ? mutate(a, 'R', rand, rt) : cl(a)));
            const res = M.merge(base, L, R);
            const out = textOf(res.articles);
            const cf = textOf(res.conflicts);
            for (const t of lt) if (textOf(L).includes(t)) expect(out.includes(t) || cf.includes(t), `seed ${seed} L ${t}`).toBe(true);
            for (const t of rt) if (textOf(R).includes(t)) expect(out.includes(t), `seed ${seed} R ${t}`).toBe(true);
            const kept = textOf(M.keepLocalVersions(res, { newId: (id) => id + '-c', now: 1, stamp: 's' }).articles);
            for (const t of [...lt, ...rt]) if (textOf(L).includes(t) || textOf(R).includes(t)) expect(kept.includes(t), `seed ${seed} kept ${t}`).toBe(true);
        }
    });
    it('片方しか触っていない記事・ブロックは、必ずその側の値になる', () => {
        for (let seed = 1; seed <= 300; seed++) {
            const rand = rng(seed * 7);
            const base = [art('a1'), art('a2'), art('a3')];
            const t = [];
            // a1 は手元だけ・a2 は保存先だけ・a3 は両方触らない
            const L = [mutate(base[0], 'L', rand, t), base[1], base[2]];
            const R = [base[0], mutate(base[1], 'R', rand, t), base[2]];
            const res = M.merge(base, L, R);
            expect(byId(res.articles, 'a1'), `seed ${seed}`).toEqual(L[0]);
            expect(byId(res.articles, 'a2'), `seed ${seed}`).toEqual(R[1]);
            expect(byId(res.articles, 'a3')).toEqual(base[2]);
            expect(res.conflicts).toEqual([]);
        }
    });
});

describe('同じ入力なら同じ結果', () => {
    it('200 通りで2回の結果が一致し、入力を書き換えない', () => {
        for (let seed = 1; seed <= 200; seed++) {
            const rand = rng(seed * 13);
            const base = [art('a1'), art('a2')];
            const L = base.map((a) => mutate(a, 'L', rand, []));
            const R = base.map((a) => mutate(a, 'R', rand, []));
            const snap = JSON.stringify([base, L, R]);
            const x = M.merge(base, L, R); const y = M.merge(base, L, R);
            expect(JSON.stringify(x)).toBe(JSON.stringify(y));
            expect(JSON.stringify([base, L, R])).toBe(snap);
        }
    });
});

describe('古いデータ・欠けたデータ', () => {
    it('base が null でも例外にせず、両方の文を残す', () => {
        const L = [art('a1', { blocks: [txt('t1', 'L文')] })];
        const R = [art('a1', { blocks: [txt('t1', 'R文')] })];
        const res = M.merge(null, L, R);
        expect(md(res.articles[0])).toContain('L文');
        expect(md(res.articles[0])).toContain('R文');
        expect(M.mergeArticle(null, L[0], R[0]).article.blocks).toHaveLength(1);
    });
    it('ブロックの id が欠けていても例外にせず、文を失わない', () => {
        const A = art('a1', { blocks: [{ type: 'text', markdown: 'x' }, { type: 'text', markdown: 'y' }] });
        const L = edit(A, (a) => { a.blocks[0].markdown = 'x L'; });
        const R = edit(A, (a) => { a.blocks[1].markdown = 'y R'; });
        const res = M.mergeArticle(A, L, R);
        expect(res.article.blocks.map((b) => b.markdown)).toEqual(['x L', 'y R']);
    });
    it('ブロックの id が重なっていても例外にせず、文を失わない', () => {
        const A = art('a1', { blocks: [txt('d', 'x'), txt('d', 'y')] });
        const L = edit(A, (a) => { a.blocks[1].markdown = 'y L'; });
        const R = edit(A, (a) => { a.blocks[1].markdown = 'y R'; a.blocks[0].markdown = 'x R'; });
        const res = M.mergeArticle(A, L, R);
        const all = JSON.stringify(res);
        expect(all).toContain('y L');
        expect(all).toContain('y R');
        expect(all).toContain('x R');
    });
    it('記事の id が欠けた・重なった一覧でも例外にせず、どちらの記事も落とさない', () => {
        const noid = { title: 'id なし', blocks: [] };
        const D = art('d1');
        const res = M.merge([], [noid, D, cl(D)], [D]);
        expect(res.articles.some((a) => a.title === 'id なし')).toBe(true);
        expect(res.articles.filter((a) => a.id === 'd1').length).toBeGreaterThanOrEqual(1);
    });
    it('blocks が配列でない壊れた記事は項目全体で比べ、ぶつかれば conflicts に手元を残す', () => {
        const A = art('a1');
        const L = edit(A, (a) => { a.blocks = 'L壊れ'; });
        const R = edit(A, (a) => { a.blocks = [txt('t', 'R')]; });
        const res = M.mergeArticle(A, L, R);
        expect(res.conflicts[0].where).toEqual({ kind: 'field', field: 'blocks' });
        expect(res.conflicts[0].local).toBe('L壊れ');
    });
});
