// イシュー#784 step4: 一覧でまとめて付ける。判定の純関数 PublishOgpImage.tagBulkPlan と、書き込み1回の store.updateTagsMany。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/publish-article-merge.js');
await import('../../js/publish-article-store.js');
await import('../../js/publish-ogp-image.js');
const { PublishArticleStore, PublishOgpImage } = globalThis;
const key = (t) => PublishArticleStore.normalizeTagKey(t);
const plan = (arts, labels) => PublishOgpImage.tagBulkPlan(arts, labels, key);

describe('tagBulkPlan: 記事ごとに残りが全部入る時だけ付ける', () => {
    it('全部入る', () => {
        const r = plan([{ id: 'a', tags: [] }, { id: 'b', tags: ['小説'] }], ['旅', '雨の日']);
        expect(r.add).toEqual([{ id: 'a', tags: ['旅', '雨の日'] }, { id: 'b', tags: ['小説', '旅', '雨の日'] }]);
        expect(r.skip).toEqual([]);
        expect(r.same).toEqual([]);
    });
    it('一部の記事だけ入らない (その記事には何も付けない)', () => {
        const full = { id: 'f', tags: ['一', '二', '三', '四'] }; // 4個＝2個足すと6個
        const r = plan([{ id: 'a', tags: [] }, full], ['旅', '雨の日']);
        expect(r.add.map(x => x.id)).toEqual(['a']);
        expect(r.skip).toEqual(['f']);
    });
    it('合計30字を超える記事は入らない', () => {
        const r = plan([{ id: 'a', tags: ['あいうえおかきくけこ', 'さしすせそたちつてと', 'なにぬねのはひふ'] }], ['まみむ']);
        expect(r.skip).toEqual(['a']);
        expect(r.add).toEqual([]);
    });
    it('全部付いていて何も足さない', () => {
        const r = plan([{ id: 'a', tags: ['旅', '雨の日'] }], ['旅', '雨の日']);
        expect(r.same).toEqual(['a']);
        expect(r.add).toEqual([]);
        expect(r.skip).toEqual([]);
    });
    it('上限を超えている今までの記事は、足す物があれば入らない・無ければ same', () => {
        const over = { id: 'o', tags: ['1', '2', '3', '4', '5', '6'] };
        expect(plan([over], ['旅']).skip).toEqual(['o']);
        expect(plan([over], ['1']).same).toEqual(['o']);
    });
    it('同じ名前の表記ゆれ (normalizeTagKey が同じ) は付いている扱い・選んだ側の重なりも1つ', () => {
        const a = { id: 'a', tags: ['Kindle'] };
        const k1 = key('Kindle'), k2 = key('ｋｉｎｄｌｅ');
        const r = plan([a], ['ｋｉｎｄｌｅ', '旅', ' 旅 ']);
        if (k1 === k2) expect(r.add).toEqual([{ id: 'a', tags: ['Kindle', '旅'] }]);
        else expect(r.add[0].tags.filter(t => key(t) === key('旅')).length).toBe(1);
        expect(plan([{ id: 'b', tags: ['kindle'] }], ['KINDLE']).same).toEqual(['b']);
    });
    it('引数を書き換えない', () => {
        const arts = [{ id: 'a', tags: ['x'] }];
        const labels = ['旅'];
        const snap = JSON.stringify([arts, labels]);
        plan(arts, labels);
        expect(JSON.stringify([arts, labels])).toBe(snap);
    });
});

const ART = 'private/publish/articles.json';
const art = (id, extra = {}) => ({ id, slug: id, title: 'T-' + id, tags: [], blocks: [], published: false, createdAt: 1, updatedAt: 1, ...extra });
const clone = (o) => JSON.parse(JSON.stringify(o));
function makeStorage(articles) {
    const st = { remote: { articles: clone(articles) }, writes: 0, failNext: [] };
    st.readJSON = async (p) => (p === ART ? clone(st.remote) : null);
    st.writeJSON = async (p, d) => {
        const f = st.failNext.shift();
        if (f) throw new Error('down');
        st.remote = clone(d); st.writes++;
    };
    return st;
}

describe('updateTagsMany: 書き込み1回・失敗したら何も付けない', () => {
    let st, as;
    beforeEach(async () => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        st = makeStorage([art('a'), art('b', { tags: ['小説'] }), art('c')]);
        as = new PublishArticleStore(st);
        await as.load();
    });
    it('まとめて1回で書き、updatedAt が進む', async () => {
        const done = await as.updateTagsMany([{ id: 'a', tags: ['旅'] }, { id: 'b', tags: ['小説', '旅'] }, { id: 'zz', tags: ['x'] }]);
        expect(done).toEqual(['a', 'b']);
        expect(st.writes).toBe(1);
        expect(st.remote.articles.find(x => x.id === 'b').tags).toEqual(['小説', '旅']);
        expect(as.get('a').updatedAt).toBeGreaterThan(1);
        expect(as.get('c').updatedAt).toBe(1);
    });
    it('失敗したらタグと updatedAt を戻して投げ直す', async () => {
        st.failNext.push(true);
        await expect(as.updateTagsMany([{ id: 'a', tags: ['旅'] }, { id: 'b', tags: ['小説', '旅'] }])).rejects.toThrow();
        expect(as.get('a').tags).toEqual([]);
        expect(as.get('b').tags).toEqual(['小説']);
        expect(as.get('a').updatedAt).toBe(1);
        expect(st.writes).toBe(0);
    });
    it('空なら書かない', async () => {
        expect(await as.updateTagsMany([])).toEqual([]);
        expect(st.writes).toBe(0);
    });
});
