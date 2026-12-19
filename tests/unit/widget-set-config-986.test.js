// イシュー#986 step2: api.setWidgetConfig (プラグインが自分のウィジェットの置いた1枚＝行の config に混ぜて保存する口)。
// 経路: forPlugin(id).setWidgetConfig(host の中の要素, partial) → dashboard._setWidgetConfig → saveLayout → saveUserData。
import { describe, it, expect, vi, beforeAll } from 'vitest';

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/escape.js');
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});

const noop = () => {};
function makeApp(widgets) {
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: widgets ? { widgets } : {} } } },
        saveUserData: vi.fn(async () => {}),
    };
    app.dashboard = new window.BookshelfDashboard(app);
    const renders = vi.fn();
    app.dashboard.render = renders;
    const api = new window.BookshelfPluginAPI(app);
    return { app, dash: app.dashboard, api, renders };
}
/** 描いたカード (dataset.widgetId = uid) とその中の host を作る */
function card(uid) {
    const c = document.createElement('div');
    c.className = 'dashboard-widget';
    c.dataset.widgetId = uid;
    const host = document.createElement('div');
    const inner = document.createElement('span');
    host.appendChild(inner);
    c.appendChild(host);
    document.body.appendChild(c);
    return { c, host, inner };
}
const stored = (app) => app.userData._storage.main.home.widgets;

describe('api.setWidgetConfig', () => {
    it('自分のウィジェットの行に混ぜて保存する (同じ部品の2枚は別の行・他の鍵は残す)・true を返す', async () => {
        const { app, api, renders } = makeApp([
            { id: 'counter-total', span: 3 },
            { id: 'memo', span: 6, config: { limit: 80 } },
            { id: 'memo', span: 12 },
        ]);
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'memo', render: noop });
        renders.mockClear();
        const a = card('memo#1'); const b = card('memo#2');
        expect(await p.setWidgetConfig(a.inner, { memo: 'main' })).toBe(true);
        expect(await p.setWidgetConfig(b.host, { memo: 'm2' })).toBe(true);
        expect(stored(app)).toEqual([
            { id: 'counter-total', span: 3 },
            { id: 'memo', span: 6, config: { limit: 80, memo: 'main' } },
            { id: 'memo', span: 12, config: { memo: 'm2' } },
        ]);
        expect(app.saveUserData).toHaveBeenCalledTimes(2);
        expect(renders).not.toHaveBeenCalled(); // 描き直さない
    });
    it('並びを持たない人 (既定の並び) の行にも書ける＝その時点の既定の並びが保存される', async () => {
        const { app, dash, api } = makeApp();
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'memo', render: noop, defaultLayout: {} });
        const rows = dash.getLayout();
        const uid = rows.find(w => w.id === 'memo').uid;
        expect(await p.setWidgetConfig(card(uid).host, { memo: 'x1' })).toBe(true);
        expect(stored(app).map(w => w.id)).toEqual(rows.map(w => w.id));
        expect(stored(app).find(w => w.id === 'memo').config).toEqual({ memo: 'x1' });
    });
    it('別のプラグイン・本体のウィジェットには書けない (warn して false・保存しない)', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { app, api } = makeApp([{ id: 'memo', span: 6 }, { id: 'today-pick', span: 3 }]);
        api.forPlugin('p1').registerWidget({ id: 'memo', render: noop });
        const other = api.forPlugin('p2');
        expect(await other.setWidgetConfig(card('memo#0').host, { memo: 'z' })).toBe(false);
        expect(await other.setWidgetConfig(card('today-pick#1').host, { memo: 'z' })).toBe(false);
        expect(app.saveUserData).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });
    it('partial が素のオブジェクトでない・カードの外・行と合わない時は false', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { app, api } = makeApp([{ id: 'memo', span: 6 }]);
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'memo', render: noop });
        const { host } = card('memo#0');
        expect(await p.setWidgetConfig(host, null)).toBe(false);
        expect(await p.setWidgetConfig(host, ['a'])).toBe(false);
        expect(await p.setWidgetConfig(host, new Date())).toBe(false);
        expect(await p.setWidgetConfig(document.createElement('div'), { memo: 'a' })).toBe(false);
        expect(await p.setWidgetConfig(card('memo#5').host, { memo: 'a' })).toBe(false); // 並びに無い番号
        expect(app.saveUserData).not.toHaveBeenCalled();
        warn.mockRestore();
    });
    it('保存が失敗したら false', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { app, api } = makeApp([{ id: 'memo', span: 6 }]);
        app.saveUserData = vi.fn(async () => { throw new Error('offline'); });
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'memo', render: noop });
        expect(await p.setWidgetConfig(card('memo#0').host, { memo: 'a' })).toBe(false);
        warn.mockRestore();
    });
});
