// ⌘K の「最近使ったもの」の控え (js/ui/palette-recent.js) の契約。
// 置き場はこの端末の localStorage の 1 鍵だけ・新しい順・同じ物は1行・覚えるのは30件・引けない物は出さない・
// 壊れた JSON や localStorage が使えない時は「履歴なし」として動く。
// 画面の経路 (⌘K の空の状態に出る・再読込しても残る) は tests/e2e/keyboard-only-paths.spec.js が打鍵する。
import { describe, it, expect, beforeEach, vi } from 'vitest';

const KEY = 'bookshelf.palette.recent';

async function fresh() {
    vi.resetModules();
    delete window.PaletteRecent;
    await import('../../js/ui/palette-recent.js');
    return window.PaletteRecent;
}

describe('PaletteRecent', () => {
    beforeEach(() => { window.localStorage.clear(); });

    it('足した物が新しい順に並び、鍵は1つだけ・形は { v:1, items }', async () => {
        const R = await fresh();
        R.record('book', 'B001');
        R.record('shelf', 's1');
        R.record('cmd', 'settings');
        expect(R.load().map((it) => `${it.k}:${it.id}`)).toEqual(['cmd:settings', 'shelf:s1', 'book:B001']);
        const data = JSON.parse(window.localStorage.getItem(KEY));
        expect(data.v).toBe(1);
        expect(typeof data.items[0].at).toBe('number');
        expect(Object.keys(data.items[0]).sort()).toEqual(['at', 'id', 'k']);
    });

    it('同じ k と id は1行で、使い直すと先頭へ移る (k が違えば別の行)', async () => {
        const R = await fresh();
        R.record('book', 'X');
        R.record('shelf', 'X');
        R.record('book', 'Y');
        R.record('book', 'X');
        expect(R.load().map((it) => `${it.k}:${it.id}`)).toEqual(['book:X', 'book:Y', 'shelf:X']);
    });

    it('覚えるのは30件まで・古い物から落ちる', async () => {
        const R = await fresh();
        for (let i = 0; i < 35; i++) R.record('book', `B${i}`);
        const items = R.load();
        expect(items.length).toBe(30);
        expect(items[0].id).toBe('B34');
        expect(items[29].id).toBe('B5');
    });

    it('出す時は今の物へ引き直し、引けない物は飛ばして10件まで', async () => {
        const R = await fresh();
        for (let i = 0; i < 20; i++) R.record('book', `B${i}`);
        // 奇数は消えた本
        const out = R.resolve((k, id) => (Number(id.slice(1)) % 2 === 0 ? { title: `今の${id}` } : null));
        expect(out.length).toBe(10);
        expect(out[0].title).toBe('今のB18');
        expect(out[9].title).toBe('今のB0');
        const none = R.resolve(() => null);
        expect(none).toEqual([]);
    });

    it('書く時に exists を渡すと、今は引けない物を落とす', async () => {
        const R = await fresh();
        R.record('book', 'gone');
        R.record('book', 'kept');
        R.record('cmd', 'home', { exists: (k, id) => id !== 'gone' });
        expect(R.load().map((it) => it.id)).toEqual(['home', 'kept']);
    });

    it('壊れた JSON・形の違う中身・知らない種類は履歴なし (例外を出さない)', async () => {
        const R = await fresh();
        window.localStorage.setItem(KEY, '{not json');
        expect(R.load()).toEqual([]);
        expect(R.resolve(() => ({}))).toEqual([]);
        window.localStorage.setItem(KEY, JSON.stringify({ v: 2, items: [{ k: 'book', id: 'A', at: 1 }] }));
        expect(R.load()).toEqual([]);
        window.localStorage.setItem(KEY, JSON.stringify({ v: 1, items: [{ k: 'evil', id: 'A', at: 1 }, { k: 'book', id: 'B', at: 2 }, null] }));
        expect(R.load().map((it) => it.id)).toEqual(['B']);
        // 壊れた中身の上にも書ける
        window.localStorage.setItem(KEY, '{not json');
        expect(() => R.record('book', 'C')).not.toThrow();
        expect(R.load().map((it) => it.id)).toEqual(['C']);
    });

    it('localStorage が使えない時も例外を外へ出さない', async () => {
        const R = await fresh();
        const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
        const spy2 = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
        expect(() => R.record('book', 'A')).not.toThrow();
        expect(R.load()).toEqual([]);
        spy.mockRestore();
        spy2.mockRestore();
    });

    it('lookup が投げても他の行は出る・clear で鍵が消える', async () => {
        const R = await fresh();
        R.record('book', 'A');
        R.record('book', 'B');
        const out = R.resolve((k, id) => { if (id === 'B') throw new Error('x'); return { id }; });
        expect(out).toEqual([{ id: 'A' }]);
        R.clear();
        expect(window.localStorage.getItem(KEY)).toBeNull();
    });
});
