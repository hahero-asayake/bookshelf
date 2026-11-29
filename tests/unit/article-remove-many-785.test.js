// イシュー#785: 記事をまとめて消す store.removeMany。書き込みは1回・失敗したら手元を戻す (他の変更は消さない)。
// 保存先はメモリの模擬 ({readJSON, writeJSON})。ぶつかり (409・412 相当) は HubRemoteChangedError の名前の error で起こす。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/publish-article-merge.js');
await import('../../js/publish-article-store.js');
const { PublishArticleStore } = globalThis;

const ART = 'private/publish/articles.json';
const art = (id, extra = {}) => ({ id, slug: id, title: 'T-' + id, tags: [], blocks: [], published: false, createdAt: 1, updatedAt: 1, ...extra });
const clone = (o) => JSON.parse(JSON.stringify(o));
const conflict = () => { const e = new Error('remote changed'); e.name = 'HubRemoteChangedError'; return e; };

// writes＝保存先に届いた回数。failNext＝次の書き込みを落とす関数の列 (先頭から1回ずつ使う)。hold＝次の書き込みを放すまで止める
function makeStorage(articles) {
    const st = { remote: { articles: clone(articles) }, writes: 0, attempts: 0, failNext: [], hold: null };
    st.readJSON = async (p) => (p === ART ? clone(st.remote) : null);
    st.writeJSON = async (p, d) => {
        st.attempts++;
        if (st.hold) { const h = st.hold; st.hold = null; await h; }
        const f = st.failNext.shift();
        if (f) { const e = f(st); if (e) throw e; }
        st.remote = clone(d); st.writes++;
    };
    return st;
}
const ids = (s) => s.articles().map((a) => a.id);
const remoteIds = (st) => st.remote.articles.map((a) => a.id);

let st, as;
beforeEach(async () => {
    try { localStorage.clear(); } catch (_) { /* noop */ }
    st = makeStorage([art('a'), art('b'), art('c'), art('d'), art('e')]);
    as = new PublishArticleStore(st);
    await as.load();
});

describe('removeMany: まとめて消す', () => {
    it('3件を消しても保存先への書き込みは1回。保存先からも消える', async () => {
        const r = await as.removeMany(['b', 'd', 'e']);
        expect(r).toEqual({ removed: ['b', 'd', 'e'], kept: [] });
        expect(st.writes).toBe(1);
        expect(ids(as)).toEqual(['a', 'c']);
        expect(remoteIds(st)).toEqual(['a', 'c']);
        expect(as.hasUnsavedChanges()).toBe(false);
    });

    it('空・無い id は書き込まずに返す。在る物と混ざっていれば在る物だけ消す', async () => {
        expect(await as.removeMany([])).toEqual({ removed: [], kept: [] });
        expect(await as.removeMany(null)).toEqual({ removed: [], kept: [] });
        expect(await as.removeMany(['zz'])).toEqual({ removed: [], kept: [] });
        expect(st.attempts).toBe(0);
        expect(await as.removeMany(['zz', 'c', 'c'])).toEqual({ removed: ['c'], kept: [] });
        expect(st.writes).toBe(1);
        expect(ids(as)).toEqual(['a', 'b', 'd', 'e']);
    });

    it('別の版の片方を消すと、残った方の印 (mergeNote) も消える (remove と同じ)。関係ない印は残る', async () => {
        st = makeStorage([art('a', { mergeNote: { pair: 'b', at: 1 } }), art('b', { mergeNote: { pair: 'a', at: 1 } }), art('c', { mergeNote: { pair: 'd', at: 2 } }), art('d', { mergeNote: { pair: 'c', at: 2 } })]);
        as = new PublishArticleStore(st); await as.load();
        await as.removeMany(['b']);
        expect(as.get('a').mergeNote).toBeUndefined();
        expect(as.get('c').mergeNote).toEqual({ pair: 'd', at: 2 });
        expect(st.remote.articles.find((x) => x.id === 'a').mergeNote).toBeUndefined();
        expect(st.writes).toBe(1);
    });
});

describe('removeMany: 失敗したら何も消さない', () => {
    it('書き込みが落ちたら投げ直し、手元は元の順・元の印に戻り、未送信なしに戻る', async () => {
        st = makeStorage([art('a'), art('b', { mergeNote: { pair: 'c', at: 1 } }), art('c', { mergeNote: { pair: 'b', at: 1 } }), art('d'), art('e')]);
        as = new PublishArticleStore(st); await as.load();
        const before = clone(as.articles());
        st.failNext.push(() => new Error('network down'));
        await expect(as.removeMany(['a', 'c', 'e'])).rejects.toThrow('network down');
        expect(as.articles()).toEqual(before); // 順も印も元どおり
        expect(remoteIds(st)).toEqual(['a', 'b', 'c', 'd', 'e']);
        expect(st.writes).toBe(0);
        expect(as.hasUnsavedChanges()).toBe(false);
        expect(as.lastPersistError).toBeNull();
        // 戻した後にもう一度消せる (書き込みは1回)
        expect((await as.removeMany(['a', 'c', 'e'])).removed).toEqual(['a', 'c', 'e']);
        expect(st.writes).toBe(1);
        expect(remoteIds(st)).toEqual(['b', 'd']);
    });

    it('全部を消そうとして失敗しても全部戻る', async () => {
        st.failNext.push(() => new Error('x'));
        await expect(as.removeMany(['a', 'b', 'c', 'd', 'e'])).rejects.toThrow('x');
        expect(ids(as)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('失敗までの間に入った他の記事の変更・新しい記事は残り、未送信のまま (配列を丸ごと戻さない)', async () => {
        let release; st.hold = new Promise((r) => { release = r; });
        st.failNext.push(() => new Error('down'));
        const p = as.removeMany(['b', 'd']);
        const settled = p.then(() => 'ok', (e) => e.message);
        await Promise.resolve(); await Promise.resolve();
        // 送っている間に、別の記事を書き換え、新しい記事を足す (送信は畳まれる)
        const editP = as.update('c', { title: '送信中に直した題' }).catch(() => {});
        const newP = as.create({ title: '送信中に作った' }).catch(() => {});
        release();
        expect(await settled).toBe('down');
        await editP; await newP;
        const now = ids(as);
        expect(now.slice(0, 5)).toEqual(['a', 'b', 'c', 'd', 'e']); // 消した2件は元の位置へ
        expect(now.length).toBe(6); // 送信中に作った記事は残る
        expect(as.get('c').title).toBe('送信中に直した題');
        expect(as.hasUnsavedChanges()).toBe(true); // 他の変更はまだ届いていない
        await as.retryPersist();
        expect(remoteIds(st).slice(0, 5)).toEqual(['a', 'b', 'c', 'd', 'e']);
        expect(st.remote.articles.find((x) => x.id === 'c').title).toBe('送信中に直した題');
    });

    it('送信が畳まれた時: 先に送っていた1本が落ちたら、まとめて消すのも失敗として戻る (何も消えていない)', async () => {
        let release; st.hold = new Promise((r) => { release = r; });
        st.failNext.push(() => new Error('first down'));
        const first = as.update('a', { title: '先の変更' }).then(() => 'ok', (e) => e.message);
        await Promise.resolve(); await Promise.resolve();
        const many = as.removeMany(['b', 'c']).then(() => 'ok', (e) => e.message);
        release();
        expect(await first).toBe('first down');
        expect(await many).toBe('first down');
        expect(ids(as)).toEqual(['a', 'b', 'c', 'd', 'e']);
        expect(as.get('a').title).toBe('先の変更');
        expect(as.hasUnsavedChanges()).toBe(true); // 先の変更は未送信のまま
        expect(remoteIds(st)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('送信が畳まれた時: 先の1本が通れば、続く1回でまとめて消える (書き込みは先の1回＋消す1回)', async () => {
        let release; st.hold = new Promise((r) => { release = r; });
        const first = as.update('a', { title: '先の変更' });
        await Promise.resolve(); await Promise.resolve();
        const many = as.removeMany(['b', 'c']);
        release();
        await first;
        expect(await many).toEqual({ removed: ['b', 'c'], kept: [] });
        expect(st.writes).toBe(2);
        expect(remoteIds(st)).toEqual(['a', 'd', 'e']);
        expect(st.remote.articles[0].title).toBe('先の変更');
    });
});

describe('removeMany: 保存先が他の端末で変わっていた時 (409・412)', () => {
    it('読んで合わせてから消える。他の端末の変更 (別の記事の題・新しい記事) は残り、消した記事は戻らない', async () => {
        st.failNext.push((s) => {
            s.remote.articles = s.remote.articles.map((a) => (a.id === 'd' ? { ...a, title: '他の端末の題', updatedAt: 9 } : a));
            s.remote.articles.push(art('x'));
            return conflict();
        });
        const r = await as.removeMany(['b', 'c']);
        expect(r).toEqual({ removed: ['b', 'c'], kept: [] });
        expect(remoteIds(st)).toEqual(['a', 'd', 'e', 'x']);
        expect(st.remote.articles.find((x) => x.id === 'd').title).toBe('他の端末の題');
        expect(as.get('d').title).toBe('他の端末の題');
        expect(st.writes).toBe(1);
        expect(as.hasUnsavedChanges()).toBe(false);
    });

    it('消そうとした記事を他の端末が直していたら、合わせの決まり (#778＝直した方を残す) どおり残り、kept で返す (消し直さない)', async () => {
        st.failNext.push((s) => {
            s.remote.articles = s.remote.articles.map((a) => (a.id === 'b' ? { ...a, title: '他の端末が直した b', updatedAt: 9 } : a));
            return conflict();
        });
        const r = await as.removeMany(['b', 'c']);
        expect(r).toEqual({ removed: ['c'], kept: ['b'] });
        expect(as.get('b').title).toBe('他の端末が直した b');
        expect(remoteIds(st)).toEqual(['a', 'b', 'd', 'e']);
        expect(st.writes).toBe(1);
    });

    it('合わせた後の送り直しも落ちたら戻す。合わせで入った他の端末の変更は残る', async () => {
        st.failNext.push((s) => { s.remote.articles = s.remote.articles.map((a) => (a.id === 'd' ? { ...a, title: '他の端末の題', updatedAt: 9 } : a)); return conflict(); });
        st.failNext.push(() => new Error('down after merge'));
        await expect(as.removeMany(['b', 'c'])).rejects.toThrow('down after merge');
        expect(ids(as)).toEqual(['a', 'b', 'c', 'd', 'e']);
        expect(as.get('d').title).toBe('他の端末の題');
        expect(as.hasUnsavedChanges()).toBe(false); // 手元＝保存先の最新
        expect(st.writes).toBe(0);
    });
});

describe('remove (1件) は変えていない', () => {
    it('失敗しても手元からは消したまま・未送信が立つ (今までの動き)', async () => {
        st.failNext.push(() => new Error('down'));
        await expect(as.remove('b')).rejects.toThrow('down');
        expect(ids(as)).toEqual(['a', 'c', 'd', 'e']);
        expect(as.hasUnsavedChanges()).toBe(true);
    });
});
