// イシュー#1000 step1: 本体の口2つ。
// ① registerWidget の menuItems (カードの「…」に足す項目) → 整える所 BookshelfPluginAPI.widgetMenuItemsFrom → registry の行。
// ② api.widgetMenuAvailable(el) (el の1枚の「…」に自分の項目が出るか)。
// 経路: forPlugin(id).registerWidget / widgetMenuAvailable を通す (整える関数の直呼びだけで「通った」ことにしない)。
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/escape.js');
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});
afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem('bookshelf.flag.homeLayoutOps');
    document.body.innerHTML = '';
});

function makeApp() {
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: {} } } },
        saveUserData: vi.fn(async () => {}),
    };
    app.dashboard = new window.BookshelfDashboard(app);
    app.dashboard.render = () => {};
    const api = new window.BookshelfPluginAPI(app);
    return { app, dash: app.dashboard, api };
}
const noop = () => {};
const from = (items) => window.BookshelfPluginAPI.widgetMenuItemsFrom(items, 'test');
// 1枚のカード (dashboard の render と同じ形の DOM) を置き、その .widget-body を返す
function card(uid) {
    const el = document.createElement('div');
    el.className = 'dashboard-widget';
    el.dataset.widgetId = uid;
    el.innerHTML = '<div class="widget-header"></div><div class="widget-body"><p class="inner">x</p></div>';
    document.body.appendChild(el);
    return el.querySelector('.widget-body');
}

describe('widgetMenuItemsFrom (menuItems の整え方)', () => {
    it('配列でない → [] (undefined・null は黙る・ほかは warn)', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        expect(from(undefined)).toEqual([]);
        expect(from(null)).toEqual([]);
        expect(warn).not.toHaveBeenCalled();
        expect(from({ id: 'a' })).toEqual([]);
        expect(from('edit')).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(2);
    });
    it('揃った項目は通る・label は前後の空白を除く・icon は文字列なら通す', () => {
        const f = () => {};
        expect(from([{ id: 'edit', label: '  編集 ', icon: 'pencil', onSelect: f }, { id: 'b_2-x', label: 'B', icon: 3, onSelect: f }]))
            .toEqual([{ id: 'edit', label: '編集', icon: 'pencil', onSelect: f }, { id: 'b_2-x', label: 'B', onSelect: f }]);
    });
    it('id が規則 ^[a-z0-9][a-z0-9_-]{0,31}$ に合わない項目は warn して捨てる', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const bad = ['', 'Edit', '-a', '_a', 'a b', 'あ', 'a'.repeat(33), 5, undefined];
        expect(from(bad.map(id => ({ id, label: 'L', onSelect: noop })))).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(bad.length);
        expect(from([{ id: 'a'.repeat(32), label: 'L', onSelect: noop }]).map(i => i.id)).toEqual(['a'.repeat(32)]);
    });
    it('label が前後の空白を除いて1〜20字でない項目は warn して捨てる', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        expect(from([{ id: 'a', label: '   ', onSelect: noop }, { id: 'b', label: 'あ'.repeat(21), onSelect: noop }, { id: 'c', onSelect: noop }])).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(3);
        expect(from([{ id: 'd', label: 'あ'.repeat(20), onSelect: noop }]).length).toBe(1);
    });
    it('onSelect が関数でない項目・オブジェクトでない項目は warn して捨てる', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        expect(from([{ id: 'a', label: 'A' }, { id: 'b', label: 'B', onSelect: 'x' }, null, 'c', ['d']])).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(5);
    });
    it('id の重なりは後ろを捨てる', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const out = from([{ id: 'a', label: '前', onSelect: noop }, { id: 'a', label: '後', onSelect: noop }]);
        expect(out.map(i => i.label)).toEqual(['前']);
        expect(warn).toHaveBeenCalledTimes(1);
    });
    it('3つまで (4つ目からは warn して捨てる・捨てた項目は数に入らない)', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const out = from([{ id: 'x' }, ...['a', 'b', 'c', 'd', 'e'].map(id => ({ id, label: id, onSelect: noop }))]);
        expect(out.map(i => i.id)).toEqual(['a', 'b', 'c']);
        expect(warn).toHaveBeenCalledTimes(3);
    });
    it('registerWidget を通すと registry の行に menuItems として載る (無ければ [])', () => {
        const { dash, api } = makeApp();
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'w1', render: noop, menuItems: [{ id: 'edit', label: '編集', icon: 'pencil', onSelect: noop }] });
        p.registerWidget({ id: 'w2', render: noop });
        expect(dash._registry.w1.menuItems.map(i => [i.id, i.label, i.icon])).toEqual([['edit', '編集', 'pencil']]);
        expect(dash._registry.w2.menuItems).toEqual([]);
    });
});

describe('widgetMenuAvailable (el の1枚の「…」に自分の項目が出るか)', () => {
    function setup() {
        const { dash, api } = makeApp();
        const p1 = api.forPlugin('p1');
        const p2 = api.forPlugin('p2');
        p1.registerWidget({ id: 'w1', render: noop, menuItems: [{ id: 'edit', label: '編集', onSelect: noop }] });
        p1.registerWidget({ id: 'w0', render: noop, menuItems: [{ id: 'Bad', label: '編集', onSelect: noop }] });
        p2.registerWidget({ id: 'w2', render: noop, menuItems: [{ id: 'edit', label: '編集', onSelect: noop }] });
        return { dash, p1, p2 };
    }
    it('自分のウィジェットのカード (host でもその中でも) で、「…」が出る形なら true', () => {
        vi.spyOn(console, 'warn').mockImplementation(noop);
        const { p1 } = setup();
        const host = card('w1#2');
        expect(typeof p1.widgetMenuAvailable).toBe('function');
        expect(p1.widgetMenuAvailable(host)).toBe(true);
        expect(p1.widgetMenuAvailable(host.querySelector('.inner'))).toBe(true);
    });
    it('false ① カードの外 (DOM に無い要素・null)', () => {
        vi.spyOn(console, 'warn').mockImplementation(noop);
        const { p1 } = setup();
        expect(p1.widgetMenuAvailable(document.createElement('div'))).toBe(false);
        expect(p1.widgetMenuAvailable(null)).toBe(false);
        expect(p1.widgetMenuAvailable({})).toBe(false);
    });
    it('false ② 自分のプラグインのウィジェットでない (別のプラグイン・本体の部品)', () => {
        vi.spyOn(console, 'warn').mockImplementation(noop);
        const { p1, p2 } = setup();
        expect(p1.widgetMenuAvailable(card('w2'))).toBe(false);
        expect(p2.widgetMenuAvailable(card('w1'))).toBe(false);
        expect(p1.widgetMenuAvailable(card('today-pick'))).toBe(false);
    });
    it('false ③ 申告が1つも残っていない (全部捨てられた)', () => {
        vi.spyOn(console, 'warn').mockImplementation(noop);
        const { p1 } = setup();
        expect(p1.widgetMenuAvailable(card('w0'))).toBe(false);
    });
    it('false ④ 「…」が出ない形 (切り替え homeLayoutOps=0・編集モード中)', () => {
        vi.spyOn(console, 'warn').mockImplementation(noop);
        const { dash, p1 } = setup();
        const host = card('w1');
        window.localStorage.setItem('bookshelf.flag.homeLayoutOps', '0');
        expect(p1.widgetMenuAvailable(host)).toBe(false);
        window.localStorage.removeItem('bookshelf.flag.homeLayoutOps');
        expect(p1.widgetMenuAvailable(host)).toBe(true);
        dash.editMode = true;
        expect(p1.widgetMenuAvailable(host)).toBe(false);
    });
});
