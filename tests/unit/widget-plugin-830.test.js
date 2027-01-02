// イシュー#830 step3: プラグインのウィジェットの大きさ (allowedSizes) と、切っている間の配置の保持、同じ id の二重登録。
// 経路: forPlugin(id).registerWidget → dashboard._registry、配置の保存は dashboard の saveLayout / _removeWidget を通す。
import { describe, it, expect, vi, beforeAll } from 'vitest';

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});

function makeApp(widgets) {
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: widgets ? { widgets } : {} } } },
        saveUserData: vi.fn(async () => {}),
    };
    app.dashboard = new window.BookshelfDashboard(app);
    app.dashboard.render = () => {};
    const api = new window.BookshelfPluginAPI(app);
    return { app, dash: app.dashboard, api };
}
const noop = () => {};

describe('registerWidget の大きさ (allowedSpans → allowedSizes)', () => {
    const cases = [
        [[3], ['sm']], [[4], ['sm']], [[6], ['md']], [[8], ['lg']], [[9], ['lg']], [[12], ['xl']],
        [[3, 4, 6, 8, 12], ['sm', 'md', 'lg', 'xl']], [[4, 3], ['sm']], [[12, 6], ['md', 'xl']],
    ];
    for (const [spans, sizes] of cases) {
        it(`allowedSpans ${JSON.stringify(spans)} → ${JSON.stringify(sizes)}`, () => {
            const { dash, api } = makeApp();
            api.forPlugin('p1').registerWidget({ id: 'w', render: noop, allowedSpans: spans });
            expect(dash._registry.w.allowedSizes).toEqual(sizes);
        });
    }
    it('どちらも無い → 4つ全部', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'w', render: noop });
        expect(dash._registry.w.allowedSizes).toEqual(['sm', 'md', 'lg', 'xl']);
    });
    it('allowedSizes が先 (知らないキーは捨て、SIZE_COLS の順に並べる)', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'w', render: noop, allowedSizes: ['xl', 'zz', 'sm'], allowedSpans: [6] });
        expect(dash._registry.w.allowedSizes).toEqual(['sm', 'xl']);
    });
    it('defaultSpan は変えない (4 のまま)', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'w', render: noop, defaultSpan: 4, allowedSpans: [4] });
        expect(dash._registry.w.defaultSpan).toBe(4);
    });
    it('大きさの選択が出る (2つ以上) ・本体の9個の選択肢は前と同じ (ピン留めメモは widget-pack へ移した・イシュー#932)', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'w', render: noop, allowedSpans: [4, 8] });
        expect(dash._sizeSelectHtml({ id: 'w', span: 4 }, dash._registry.w)).toContain('<option value="9">大</option>');
        const sizes = Object.fromEntries(Object.entries(dash._registry).filter(([, e]) => !e.plugin).map(([k, e]) => [k, e.allowedSizes.join(',')]));
        expect(sizes).toEqual({
            heading: 'xl', 'counter-total': 'sm,md', 'counter-shelves': 'sm,md', 'counter-this-month': 'sm,md', 'counter-unrated': 'sm,md',
            'recent-books': 'md,lg,xl', 'today-pick': 'sm,md', 'bookshelf-highlights': 'md,lg,xl', 'reading-stats': 'md,lg,xl',
        });
    });
});

describe('registerWidget の同じ id', () => {
    it('本体の id は受け付けず warn・本体の部品はそのまま', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { dash, api } = makeApp();
        const before = dash._registry['recent-books'];
        const p = api.forPlugin('p1');
        expect(p.registerWidget({ id: 'recent-books', render: noop })).toBeNull();
        expect(dash._registry['recent-books']).toBe(before);
        p.removeWidget('recent-books');
        expect(dash._registry['recent-books']).toBe(before);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
    it('別のプラグインの id は受け付けない・消せない。同じプラグインの登録し直しは通る', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { dash, api } = makeApp();
        expect(api.forPlugin('p1').registerWidget({ id: 'w', label: 'A', render: noop })).toBe('w');
        expect(api.forPlugin('p2').registerWidget({ id: 'w', label: 'B', render: noop })).toBeNull();
        api.forPlugin('p2').removeWidget('w');
        expect(dash._registry.w.label).toBe('A');
        expect(api.forPlugin('p1').registerWidget({ id: 'w', label: 'A2', render: noop })).toBe('w');
        expect(dash._registry.w.label).toBe('A2');
        warn.mockRestore();
    });
});

describe('saveLayout: 切っている間の行を元の位置に残す', () => {
    const ids = (app) => app.userData._storage.main.home.widgets.map(w => w.id);
    const L = (...xs) => xs.map(id => ({ id, span: 3 }));

    it('先頭・中・末尾・複数: 隣を外しても直前の行の後ろに残る', async () => {
        const { app, dash } = makeApp(L('gone1', 'counter-total', 'gone2', 'gone3', 'counter-shelves', 'today-pick', 'gone4'));
        expect(dash.getLayout().map(w => w.id)).toEqual(['counter-total', 'counter-shelves', 'today-pick']);
        await dash._removeWidget('counter-shelves#1');
        expect(ids(app)).toEqual(['gone1', 'counter-total', 'gone2', 'gone3', 'today-pick', 'gone4']);
    });
    it('直前の行を外したら、その前の行の後ろへ。前に何も無ければ先頭', async () => {
        const { app, dash } = makeApp(L('counter-total', 'counter-shelves', 'gone', 'today-pick'));
        await dash._removeWidget('counter-shelves#1');
        expect(ids(app)).toEqual(['counter-total', 'gone', 'today-pick']);
        await dash._removeWidget('counter-total#0');
        expect(ids(app)).toEqual(['gone', 'today-pick']);
    });
    it('並べ替え: 直前の行に付いて動く', async () => {
        const { app, dash } = makeApp(L('counter-total', 'gone', 'counter-shelves', 'today-pick'));
        const lay = dash.getLayout();
        await dash.saveLayout([lay[1], lay[2], lay[0]]);
        expect(ids(app)).toEqual(['counter-shelves', 'today-pick', 'counter-total', 'gone']);
    });
    it('同じ部品を2つ置いた時は何個目かで合わせる', async () => {
        const { app, dash } = makeApp(L('counter-total', 'counter-total', 'gone', 'today-pick'));
        const lay = dash.getLayout();
        await dash.saveLayout([lay[2], lay[0], lay[1]]);
        expect(ids(app)).toEqual(['today-pick', 'counter-total', 'counter-total', 'gone']);
    });
    it('行の形 (span・spanMobile・config) はそのまま残る', async () => {
        const { app, dash } = makeApp([{ id: 'counter-total', span: 3 }, { id: 'gone', span: 4, spanMobile: 'full', config: { a: 1 } }]);
        await dash.saveLayout(dash.getLayout());
        expect(app.userData._storage.main.home.widgets[1]).toEqual({ id: 'gone', span: 4, spanMobile: 'full', config: { a: 1 } });
    });
    it('既定の並びの時は何も足さない・見える物を全部外しても隠れた行は残る (イシュー#1188)', async () => {
        const a = makeApp();
        await a.dash.saveLayout(a.dash.getLayout().slice(1));
        expect(ids(a.app)).not.toContain('gone');
        const b = makeApp(L('gone', 'counter-total'));
        await b.dash._removeWidget('counter-total#0');
        expect(ids(b.app)).toEqual(['gone']);
        expect(b.dash.getLayout()).toEqual([]);
    });
    it('廃止 id (heatmap 等) は残さず読み替えのまま', async () => {
        const { app, dash } = makeApp(L('heatmap', 'counter-total', 'gone'));
        await dash.saveLayout(dash.getLayout());
        expect(ids(app)).toEqual(['reading-stats', 'counter-total', 'gone']);
    });
    it('プラグインを戻すと元の位置に描かれる', async () => {
        const { dash, api } = makeApp(L('counter-total', 'gone', 'counter-shelves', 'today-pick'));
        await dash._removeWidget('today-pick#2');
        api.forPlugin('p1').registerWidget({ id: 'gone', render: noop });
        expect(dash.getLayout().map(w => w.id)).toEqual(['counter-total', 'gone', 'counter-shelves']);
    });
});
