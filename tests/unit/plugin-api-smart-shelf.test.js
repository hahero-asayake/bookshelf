// BookshelfPluginAPI の registerSmartShelf (加算スロット・イシュー#942)。
// forPlugin 経由の登録・重なった id・unregisterPlugin での解除・描き直しの依頼・userData.bookshelves を書かない事を見る。
import { describe, it, expect, vi } from 'vitest';

await import('../../js/smart-shelves.js');
await import('../../js/plugin-api.js');
const BookshelfPluginAPI = window.BookshelfPluginAPI;

function makeApp() {
    const shelves = [{ id: 'all', name: 'すべての本', books: ['A1', 'A2'], isSpecial: true }];
    return {
        books: [{ asin: 'A1', acquiredTime: 1 }, { asin: 'A2', acquiredTime: 2 }],
        userData: { settings: {}, notes: { A1: { rating: 5 } }, bookshelves: shelves },
        _onSmartShelvesChanged: vi.fn(),
    };
}
const fiveStar = (b, n) => n.rating === 5;

describe('registerSmartShelf', () => {
    it('forPlugin から登録でき、鍵 ~id と中身が引ける', () => {
        const app = makeApp();
        const api = new BookshelfPluginAPI(app);
        const p = api.forPlugin('smart-shelves');
        const r = p.registerSmartShelf({ id: 'fav', label: 'お気に入り', icon: 'heart', match: fiveStar });
        expect(r).toEqual({ id: 'fav', key: '~fav' });
        expect(api.smartShelves.list().map(e => [e.key, e.pluginId])).toEqual([['~fav', 'smart-shelves']]);
        expect(api.smartShelves.asinsOf('~fav')).toEqual(['A1']);
    });
    it('登録の後も userData.bookshelves は変わらない', () => {
        const app = makeApp();
        const before = JSON.stringify(app.userData.bookshelves);
        const api = new BookshelfPluginAPI(app);
        api.forPlugin('p').registerSmartShelf({ id: 'fav', label: 'F', match: fiveStar });
        api.smartShelves.asinsOf('~fav');
        expect(JSON.stringify(app.userData.bookshelves)).toBe(before);
        expect(app.userData.bookshelves).toHaveLength(1);
    });
    it('id・match が無い／重なった id は warn して null', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const api = new BookshelfPluginAPI(makeApp());
        expect(api.forPlugin('p').registerSmartShelf({ label: 'x', match: fiveStar })).toBeNull();
        expect(api.forPlugin('p').registerSmartShelf({ id: 'x', label: 'x' })).toBeNull();
        expect(api.forPlugin('p1').registerSmartShelf({ id: 'fav', label: '一', match: fiveStar })).not.toBeNull();
        expect(api.forPlugin('p2').registerSmartShelf({ id: 'fav', label: '二', match: () => true })).toBeNull();
        expect(api.smartShelves.get('~fav').pluginId).toBe('p1');
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
    it('unregisterPlugin でそのプラグインの物だけ消え、登録と解除で描き直しを頼む', () => {
        const app = makeApp();
        const api = new BookshelfPluginAPI(app);
        api.forPlugin('p1').registerSmartShelf({ id: 'a', label: 'A', match: fiveStar });
        api.forPlugin('p2').registerSmartShelf({ id: 'b', label: 'B', match: fiveStar });
        expect(app._onSmartShelvesChanged).toHaveBeenCalledTimes(2);
        api.unregisterPlugin('p1');
        expect(api.smartShelves.list().map(e => e.id)).toEqual(['b']);
        expect(app._onSmartShelvesChanged).toHaveBeenCalledTimes(3);
    });
    it('removeSmartShelf で自分の物を消せる・他のプラグインの物は消せない', () => {
        const api = new BookshelfPluginAPI(makeApp());
        api.forPlugin('p1').registerSmartShelf({ id: 'a', label: 'A', match: fiveStar });
        api.forPlugin('p2').removeSmartShelf('a');
        expect(api.smartShelves.list()).toHaveLength(1);
        api.forPlugin('p1').removeSmartShelf('a');
        expect(api.smartShelves.list()).toHaveLength(0);
    });
    it('note:updated・books:changed で控えを捨てる', () => {
        const app = makeApp();
        const api = new BookshelfPluginAPI(app);
        api.forPlugin('p').registerSmartShelf({ id: 'fav', label: 'F', match: fiveStar });
        expect(api.smartShelves.asinsOf('~fav')).toEqual(['A1']);
        app.userData.notes.A2 = { rating: 5 };
        api._emit('note:updated', { asin: 'A2', note: app.userData.notes.A2 });
        expect(api.smartShelves.asinsOf('~fav')).toEqual(['A2', 'A1']);
    });
});
