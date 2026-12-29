// 記事の OGP の絵の控え PublishOgpCache と、公開 (generator.build) が控えを使う口 (イシュー#785 step1)。
//  - 同じ入力なら2回目は render を呼ばない／題・タグを変えると作り直し、色・発行者名では作り直さない
//  - render の失敗で控えを壊さない／remove・removeMany・keys／同じ id の ensure は1本に畳む
//  - IndexedDB が無い時はメモリで動く／generator は ogCache ありで描かず控えの PNG を og.png にする
// 外へ接続しない (IndexedDB は下の最小の模擬・Canvas は差し替え)。
import { describe, it, expect, vi, beforeEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-ogp-image.js');
await import('../../js/publish-ogp-cache.js');
await import('../../js/publish-article-generator.js');
const { PublishOgpCache, PublishOgpImage, PublishArticleGenerator } = globalThis;

// ---- IndexedDB の最小の模擬 (open/onupgradeneeded/transaction/objectStore の get・put・delete・getAllKeys) ----
function fakeIDB({ rejectBlob = false } = {}) {
    const stores = new Map();
    const later = (fn) => setTimeout(fn, 0);
    const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { stores.set(n, new Map()); },
        transaction: (name) => {
            const data = stores.get(name);
            const tx = { error: null };
            let pending = 0; let failed = null;
            const done = () => later(() => { if (pending === 0) { if (failed) { tx.error = failed; tx.onabort && tx.onabort(); } else tx.oncomplete && tx.oncomplete(); } });
            const req = (fn) => { pending++; const r = {}; later(() => { try { r.result = fn(); } catch (e) { failed = e; } pending--; done(); }); return r; };
            tx.objectStore = () => ({
                get: (k) => req(() => (data.has(k) ? { ...data.get(k) } : undefined)),
                put: (v) => req(() => {
                    if (rejectBlob && typeof Blob !== 'undefined' && v.png instanceof Blob) { const e = new Error('DataCloneError'); e.name = 'DataCloneError'; throw e; }
                    data.set(v.id, v); return v.id;
                }),
                delete: (k) => req(() => { data.delete(k); }),
                getAllKeys: () => req(() => Array.from(data.keys()))
            });
            done();
            return tx;
        }
    };
    return {
        stores,
        open: (name, ver) => {
            const r = { result: db };
            later(() => { if (!stores.size) r.onupgradeneeded && r.onupgradeneeded(); r.onsuccess && r.onsuccess(); });
            return r;
        }
    };
}

// PublishOgpImage の render だけを数える差し替え (layout/hash/isPng は本物)
function countingImage({ fail = false } = {}) {
    const calls = [];
    const image = {
        layout: (...a) => PublishOgpImage.layout(...a),
        hash: (p) => PublishOgpImage.hash(p),
        isPng: (b) => PublishOgpImage.isPng(b),
        render: vi.fn(async (article, theme, opts) => {
            calls.push(article.title);
            await new Promise(r => setTimeout(r, 5));
            if (fail) return { ok: false, reason: 'glyph' };
            const plan = PublishOgpImage.layout(article, theme, opts);
            const bytes = new Uint8Array(64); bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); bytes[20] = calls.length;
            return { ok: true, bytes, base64: PublishOgpImage._toBase64(bytes), hash: PublishOgpImage.hash(plan), plan };
        })
    };
    return image;
}

const art = (p = {}) => ({ id: p.id || 'a1', title: p.title ?? 'わたしを構成する10冊', tags: p.tags ?? ['漫画'], theme: p.theme || { layout: 'card', color: 'aqua-white' } });
const OPTS = { publisher: 'hahero' };

describe('PublishOgpCache.ensure', () => {
    let image, cache;
    beforeEach(() => { image = countingImage(); cache = new PublishOgpCache({ indexedDB: fakeIDB(), image }); });

    it('同じ入力の2回目は render を呼ばずに控えを返す (hash は PublishOgpImage.hash と同じ)', async () => {
        const a = art();
        const r1 = await cache.ensure(a, a.theme, OPTS);
        const r2 = await cache.ensure(a, a.theme, OPTS);
        expect(r1.ok && r2.ok).toBe(true);
        expect(r1.made).toBe(true);
        expect(r2.made).toBe(false);
        expect(image.render).toHaveBeenCalledTimes(1);
        expect(r2.hash).toBe(PublishOgpImage.hash(PublishOgpImage.layout(a, a.theme, OPTS)));
        expect(Array.from(r2.bytes)).toEqual(Array.from(r1.bytes));
    });

    it.each([
        ['題', (a) => ({ ...a, title: '別の題' }), OPTS],
        ['タグ', (a) => ({ ...a, tags: ['小説'] }), OPTS],
        ['ロゴの有無 (送り先)', (a) => a, { ...OPTS, logo: 'reads' }]
    ])('%s を変えると作り直す', async (_n, change, opts2) => {
        const a = art();
        await cache.ensure(a, a.theme, OPTS);
        const b = change(a);
        const r = await cache.ensure(b, b.theme, opts2);
        expect(r.made).toBe(true);
        expect(image.render).toHaveBeenCalledTimes(2);
        expect((await cache.get('a1')).hash).toBe(r.hash);
    });

    it('記事の配色を変えても作り直さない (イシュー#1067: 絵の色は全部の記事で同じ)', async () => {
        const a = art();
        await cache.ensure(a, a.theme, OPTS);
        const r = await cache.ensure(a, { layout: 'card', color: 'rose-dark' }, OPTS);
        expect(r.made).toBe(false);
        expect(image.render).toHaveBeenCalledTimes(1);
    });

    it('発行者名を変えても作り直さない (イシュー#896: 名前は絵に描かない)', async () => {
        const a = art();
        await cache.ensure(a, a.theme, OPTS);
        const r = await cache.ensure(a, a.theme, { ...OPTS, publisher: '別の人' });
        expect(r.made).toBe(false);
        expect(image.render).toHaveBeenCalledTimes(1);
    });

    it('render が失敗しても控えは前のまま (ok:false と理由を返す)', async () => {
        const a = art();
        const r1 = await cache.ensure(a, a.theme, OPTS);
        const bad = countingImage({ fail: true });
        cache._image = bad;
        const r2 = await cache.ensure({ ...a, title: '変えた' }, a.theme, OPTS);
        expect(r2).toEqual({ ok: false, reason: 'glyph' });
        const rec = await cache.get('a1');
        expect(rec.hash).toBe(r1.hash);
    });

    it('同じ id の ensure が重なったら render は1回', async () => {
        const a = art();
        const [x, y, z] = await Promise.all([cache.ensure(a, a.theme, OPTS), cache.ensure(a, a.theme, OPTS), cache.ensure(a, a.theme, OPTS)]);
        expect(image.render).toHaveBeenCalledTimes(1);
        expect(x.hash).toBe(y.hash);
        expect(y.hash).toBe(z.hash);
    });

    it('remove・removeMany・keys', async () => {
        for (const id of ['a1', 'a2', 'a3', 'a4']) { const a = art({ id }); await cache.ensure(a, a.theme, OPTS); }
        expect((await cache.keys()).sort()).toEqual(['a1', 'a2', 'a3', 'a4']);
        await cache.remove('a2');
        expect((await cache.keys()).sort()).toEqual(['a1', 'a3', 'a4']);
        await cache.removeMany(['a1', 'a4', 'none']);
        expect(await cache.keys()).toEqual(['a3']);
        expect(await cache.get('a1')).toBeNull();
    });

    it('DB は bookshelf-art-ogp の store art に { id, hash, png, at } で置く', async () => {
        const idb = fakeIDB();
        const opened = [];
        const spy = { ...idb, open: (n, v) => { opened.push([n, v]); return idb.open(n, v); } };
        const c = new PublishOgpCache({ indexedDB: spy, image, now: () => 123 });
        const a = art();
        await c.ensure(a, a.theme, OPTS);
        expect(opened).toEqual([['bookshelf-art-ogp', 1]]);
        const rec = idb.stores.get('art').get('a1');
        expect(Object.keys(rec).sort()).toEqual(['at', 'hash', 'id', 'png']);
        expect(rec.at).toBe(123);
    });

    it('Blob を置けない端末は ArrayBuffer で置き直し、2回目は描かない', async () => {
        const idb = fakeIDB({ rejectBlob: true });
        const c = new PublishOgpCache({ indexedDB: idb, image });
        const a = art();
        await c.ensure(a, a.theme, OPTS);
        expect(Object.prototype.toString.call(idb.stores.get('art').get('a1').png)).toBe('[object ArrayBuffer]');
        const r2 = await c.ensure(a, a.theme, OPTS);
        expect(r2.made).toBe(false);
        expect(image.render).toHaveBeenCalledTimes(1);
    });

    it('IndexedDB が無い時はメモリで動く (同じ回の2回目は描かない・keys/remove も効く)', async () => {
        const c = new PublishOgpCache({ indexedDB: null, image });
        const a = art();
        await c.ensure(a, a.theme, OPTS);
        const r2 = await c.ensure(a, a.theme, OPTS);
        expect(r2.made).toBe(false);
        expect(await c.keys()).toEqual(['a1']);
        await c.removeMany(['a1']);
        expect(await c.keys()).toEqual([]);
        // 新しい控え (再読込に当たる) は作り直す
        const c2 = new PublishOgpCache({ indexedDB: null, image });
        expect((await c2.ensure(a, a.theme, OPTS)).made).toBe(true);
    });

    it('open が失敗する端末もメモリへ倒す', async () => {
        const broken = { open: () => { const r = {}; setTimeout(() => r.onerror && r.onerror(), 0); return r; } };
        const c = new PublishOgpCache({ indexedDB: broken, image });
        const a = art();
        expect((await c.ensure(a, a.theme, OPTS)).ok).toBe(true);
        expect((await c.ensure(a, a.theme, OPTS)).made).toBe(false);
    });
});

// ---- 公開 (generator.build) が ogCache を使う口 ----
const state = () => ({
    library: { books: [{ asin: 'M1', title: '漫画1', authors: '作者A' }] },
    bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
    allBookshelf: { books: ['M1'] }, bookshelfFiles: {}, notes: {},
    privateSettings: { publicDisplayName: 'hahero' }
});
const gen = () => new PublishArticleGenerator({ storage: { loadAll: async () => state(), readBookMemo: async () => null } });
const pubArt = (p = {}) => ({
    id: 'a1', slug: 's', publicId: 'pubid00001', title: p.title ?? 'わたしを構成する10冊', tags: ['漫画'],
    blocks: [{ id: 'b1', type: 'text', markdown: '本文' }],
    theme: { layout: 'card', color: 'aqua-white' }, published: true, ogHash: p.ogHash, createdAt: 1, updatedAt: 2, lastBuiltAt: null
});
const BASE = 'https://bookshelf.asayake.org/hahero';

describe('generator.build の ogCache', () => {
    it('ogpArgs は公開と同じ発行者名を組む (表示名 → マイ本棚)', () => {
        const a = pubArt();
        expect(PublishArticleGenerator.ogpArgs(a, { publicDisplayName: 'hahero' }).opts.publisher).toBe('hahero');
        expect(PublishArticleGenerator.ogpArgs(a, {}).opts.publisher).toBe('マイ本棚');
        expect(PublishArticleGenerator.ogpArgs(a, {}).theme).toBe(a.theme);
    });

    it('ogCache ありで render を呼ばず、og.png が控えの PNG・ogHash は控えの hash と同じ', async () => {
        const image = countingImage();
        const cache = new PublishOgpCache({ indexedDB: fakeIDB(), image });
        const a = pubArt();
        const g = PublishArticleGenerator.ogpArgs(a, state().privateSettings);
        const pre = await cache.ensure(g.article, g.theme, g.opts);   // 一覧で先に作った状態
        const spy = vi.spyOn(PublishOgpImage, 'render');
        const r = await gen().build([a], { siteBaseUrl: BASE, ogImage: true, ogCache: cache });
        const og = r.files.find(f => f.path === 'pubid00001/og.png');
        expect(spy).not.toHaveBeenCalled();
        expect(image.render).toHaveBeenCalledTimes(1);
        expect(og.content).toBe(PublishOgpImage._toBase64(pre.bytes));
        expect(og.ogHash).toBe(pre.hash);
        expect(r.articles[0].ogHash).toBe(pre.hash);
        spy.mockRestore();
    });

    it('ogCache ありで控えが無ければ ensure が描いて控え、hash は ogCache 無しの公開と同じ', async () => {
        const image = countingImage();
        const cache = new PublishOgpCache({ indexedDB: fakeIDB(), image });
        const a = pubArt();
        const r = await gen().build([a], { siteBaseUrl: BASE, ogImage: true, ogCache: cache });
        const og = r.files.find(f => f.path === 'pubid00001/og.png');
        expect(image.render).toHaveBeenCalledTimes(1);
        expect((await cache.get('a1')).hash).toBe(og.ogHash);
        const plain = PublishOgpImage.hash(PublishOgpImage.layout(a, a.theme, { publisher: 'hahero', siteName: 'hahero の本棚' }));
        expect(og.ogHash).toBe(plain);
        // 前回の ogHash と同じなら ogUnchanged (今のまま)
        const r2 = await gen().build([pubArt({ ogHash: og.ogHash })], { siteBaseUrl: BASE, ogImage: true, ogCache: cache });
        expect(r2.files.find(f => f.path === 'pubid00001/og.png').ogUnchanged).toBe(true);
        expect(image.render).toHaveBeenCalledTimes(1);
    });

    it('ogCache が失敗を返したら og.png は出さず、理由を ogSkipped に積む (公開は続く)', async () => {
        const cache = new PublishOgpCache({ indexedDB: null, image: countingImage({ fail: true }) });
        const r = await gen().build([pubArt()], { siteBaseUrl: BASE, ogImage: true, ogCache: cache });
        expect(r.files.find(f => f.path === 'pubid00001/og.png')).toBeUndefined();
        expect(r.files.find(f => f.path === 'pubid00001/index.html')).toBeTruthy();
    });

    it('ogCache 無しは今のまま render を呼ぶ', async () => {
        const bytes = new Uint8Array(32); bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const spy = vi.spyOn(PublishOgpImage, 'render').mockImplementation(async (article, theme, opts) => {
            const plan = PublishOgpImage.layout(article, theme, opts);
            return { ok: true, bytes, base64: PublishOgpImage._toBase64(bytes), hash: PublishOgpImage.hash(plan), plan };
        });
        const a = pubArt();
        const r = await gen().build([a], { siteBaseUrl: BASE, ogImage: true });
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0][2]).toEqual({ publisher: 'hahero', siteName: 'hahero の本棚' });
        expect(r.files.find(f => f.path === 'pubid00001/og.png').content).toBe(PublishOgpImage._toBase64(bytes));
        spy.mockRestore();
    });
});

// ---- 絵の版2 (イシュー#784 step2) と控えが合うか ----
// 版1 の控えの鍵 = 版1 の入力キー (先頭が 1・タグは先頭5個) の hash。版2 では先頭が 2 になる＝鍵が変わり、1回ずつ作り直る。
describe('絵の版2 と控え (#784)', () => {
    const v1Hash = (a, opts) => {
        const plan = PublishOgpImage.layout(a, a.theme, opts);
        const key = JSON.parse(plan.inputKey);
        key[0] = 1; key[2] = (a.tags || []).slice(0, 5);
        return PublishOgpImage.hash({ inputKey: JSON.stringify(key) });
    };
    const png = () => { const b = new Uint8Array(64); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); b[30] = 99; return b; };

    it('(a) 控えの鍵は PublishOgpImage.hash の値 (版2 の入力キー)', async () => {
        const image = countingImage();
        const cache = new PublishOgpCache({ indexedDB: fakeIDB(), image });
        const a = art({ tags: ['漫画', '小説', 'エッセイ', 'SF', '児童書', '六個目'] });
        const r = await cache.ensure(a, a.theme, OPTS);
        const plan = PublishOgpImage.layout(a, a.theme, OPTS);
        expect(JSON.parse(plan.inputKey)[0]).toBe(PublishOgpImage.LAYOUT_VERSION);
        expect(r.hash).toBe(PublishOgpImage.hash(plan));
        expect((await cache.get('a1')).hash).toBe(r.hash);
        // 上限を超えた後ろのタグを変えても控えは使われる (描き直さない)
        const b = { ...a, tags: ['漫画', '小説', 'エッセイ', 'SF', '児童書', '別の六個目'] };
        expect((await cache.ensure(b, b.theme, OPTS)).made).toBe(false);
        expect(image.render).toHaveBeenCalledTimes(1);
    });

    it('(b) 版1 の控えがある端末で開くと作り直されて控えが差し替わる', async () => {
        const image = countingImage();
        const cache = new PublishOgpCache({ indexedDB: fakeIDB(), image });
        const a = art();
        const old = v1Hash(a, OPTS);
        await cache.put('a1', old, png());
        const r = await cache.ensure(a, a.theme, OPTS);
        expect(r.made).toBe(true);
        expect(image.render).toHaveBeenCalledTimes(1);
        expect(r.hash).not.toBe(old);
        const rec = await cache.get('a1');
        expect(rec.hash).toBe(r.hash);
        // 2回目は描かない
        expect((await cache.ensure(a, a.theme, OPTS)).made).toBe(false);
    });

    it('(c) 公開の時は控えの PNG (版2) が og.png になり、ogHash は版1 の値から新しい値になる', async () => {
        const image = countingImage();
        const cache = new PublishOgpCache({ indexedDB: fakeIDB(), image });
        const a0 = pubArt();
        const g = PublishArticleGenerator.ogpArgs(a0, state().privateSettings);
        const old = v1Hash({ ...g.article, theme: g.theme }, g.opts);
        await cache.put('a1', old, png());                          // 版1 の控え
        const a = pubArt({ ogHash: old });                          // 前回の公開 (版1) の ogHash
        const r = await gen().build([a], { siteBaseUrl: BASE, ogImage: true, ogCache: cache });
        const og = r.files.find(f => f.path === 'pubid00001/og.png');
        const now = await cache.get('a1');
        expect(image.render).toHaveBeenCalledTimes(1);
        expect(og.ogUnchanged).toBeFalsy();
        expect(og.ogHash).not.toBe(old);
        expect(og.ogHash).toBe(now.hash);
        expect(og.ogHash).toBe(PublishOgpImage.hash(PublishOgpImage.layout(g.article, g.theme, g.opts)));
        expect(r.articles[0].ogHash).toBe(og.ogHash);
        const again = await cache.ensure(g.article, g.theme, g.opts);   // 控えから読む (描かない)
        expect(again.made).toBe(false);
        expect(og.content).toBe(PublishOgpImage._toBase64(again.bytes));
        expect(og.content).not.toBe(PublishOgpImage._toBase64(png()));
    });
});
