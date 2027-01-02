// イシュー#1205: 場所取りの枠をホームに描く側 (js/dashboard.js) の決まり。位置の計算は widget-reserve-1205.test.js、画面の道は tests/e2e/home-reserve-1205.spec.js
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

const store = new Map();
const ls = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => store.delete(k) };
for (const g of [globalThis, window]) Object.defineProperty(g, 'localStorage', { value: ls, configurable: true, writable: true });
let cfg, online;
beforeAll(async () => {
    window.viewport = { isNarrow: () => false, onChange: () => () => {} };
    window.renderIcon = () => '';
    window.BookshelfEscape = { escapeHtml: (s) => String(s) };
    window.SyncConfigManager = { load: () => cfg, destinationKey: (c) => `${c.method}|${c.uid || ''}`, pageMoved: () => false };
    Object.defineProperty(window.navigator, 'onLine', { get: () => online, configurable: true });
    await import('../../js/ui/widget-holes.js');
    await import('../../js/ui/widget-reserve.js');
    await import('../../js/dashboard.js');
});
const REC = { v: 1, dest: 'hub|a', ok: true, widgets: [{ id: 'goal', pluginId: 'p', span: 6, dl: { after: 'today-pick', spanMobile: 'full' } }], heights: { wide: { 'goal#1': 180 } } };
const rec = () => JSON.parse(store.get('bookshelf_homeReserve_v1'));

function make({ home, disabled = [] } = {}) {
    document.body.innerHTML = '<div id="dashboard"><div class="dashboard-toolbar"><div class="dashboard-toolbar-actions"></div></div></div>';
    const app = { books: [{}], userData: { settings: { disabledPlugins: disabled }, _storage: { main: home ? { home } : {} } }, saveUserData: vi.fn(async () => {}), pluginLoader: {} };
    const dash = new window.BookshelfDashboard(app);
    for (const e of Object.values(dash._registry)) e.render = () => {};
    dash._bindEvents = () => {};
    dash._syncPickGuide = () => {};
    return { app, dash };
}
const shape = () => [...document.getElementById('dashboard-grid').children].map((e) => (e.matches('[data-home-reserve]') ? '枠' : e.matches('.widget-hole') ? `穴${e.dataset.holeIndex}` : e.dataset.widgetId));
const DEFAULT = ['recent-books#0', 'today-pick#1', 'reading-stats#2', 'bookshelf-highlights#3'];

beforeEach(() => { vi.useFakeTimers(); store.clear(); store.set('bookshelf_homeReserve_v1', JSON.stringify(REC)); cfg = { method: 'hub', uid: 'a' }; online = true; });
afterEach(() => { vi.useRealTimers(); });

describe('枠を置く時', () => {
    it('読み終える前だけ、並びの間に置く。並びの数・番号・保存には混ざらない', () => {
        const { app, dash } = make();
        dash.render();
        expect(shape()).toEqual([DEFAULT[0], DEFAULT[1], '枠', DEFAULT[2], DEFAULT[3]]);
        const el = document.querySelector('[data-home-reserve]');
        expect([el.getAttribute('aria-hidden'), el.textContent, el.style.minHeight, el.style.gridColumn]).toEqual(['true', '', '180px', 'span 6']);
        expect(dash.getLayout().length).toBe(4);
        expect(app.saveUserData).not.toHaveBeenCalled();
    });
    it('選んで置く間の空きの枠は、枠を数えて穴を決め、番号は今の並びの番号で渡す', () => {
        const { dash } = make();
        dash._picking = 'today-pick#1';
        dash.render();
        expect(shape()).toEqual([DEFAULT[0], DEFAULT[1], '枠', '穴2', DEFAULT[2], DEFAULT[3]]);
    });
    for (const [name, set] of Object.entries({
        '別の保存先': () => { cfg = { method: 'hub', uid: 'b' }; },
        '電波が無い': () => { online = false; },
        '前の起動が最後まで読めなかった': () => store.set('bookshelf_homeReserve_v1', JSON.stringify({ ...REC, ok: false })),
        '切っているプラグイン': () => ({ disabled: ['p'] }),
        '全部外した人': () => ({ home: { widgets: [] } }),
    })) it(`置かない: ${name}`, () => {
        make(set() || {}).dash.render();
        expect(document.querySelector('[data-home-reserve]')).toBeNull();
    });
    it('端末のフォルダは、電波が無くても置く', () => {
        cfg = { method: 'local' }; online = false;
        store.set('bookshelf_homeReserve_v1', JSON.stringify({ ...REC, dest: 'local|' }));
        make().dash.render();
        expect(document.querySelectorAll('[data-home-reserve]').length).toBe(1);
    });
});

describe('枠を消す時', () => {
    it('30秒たっても読み終えない時は消し、次に開いた時は出さない', () => {
        const { dash } = make();
        dash.render();
        vi.advanceTimersByTime(29_000);
        dash.render();
        expect(document.querySelectorAll('[data-home-reserve]').length).toBe(1);
        vi.advanceTimersByTime(1_100);
        expect(shape()).toEqual(DEFAULT);
        expect(rec().ok).toBe(false);
        make().dash.render();
        expect(document.querySelector('[data-home-reserve]')).toBeNull();
    });
    it('読み終えた時: 読めた物の控えに替わる (ホームが見えていない間は、前の高さのまま)', () => {
        const { app, dash } = make();
        dash.render();
        dash._registry.goal = { label: 'g', plugin: true, pluginId: 'p', defaultSpan: 6, allowedSizes: ['md'], defaultLayout: { after: 'today-pick', span: 3 }, render: () => {} };
        app._pluginsLoadedOnce = true;
        dash.onPluginsLoaded({ read: true });
        expect(document.querySelector('[data-home-reserve]')).toBeNull();
        vi.advanceTimersByTime(400);
        expect(rec()).toEqual({ ...REC, widgets: [{ ...REC.widgets[0], span: 3, dl: { after: 'today-pick', spanMobile: null } }] });
        delete dash._registry.goal;   // 切った・消した
        dash.render();
        vi.advanceTimersByTime(400);
        expect(rec().widgets).toEqual([]);
    });
    it('一覧が読めなかった時・保存先につながっていない時は、控えを読めた物として書き直さない', () => {
        for (const [failed, ok] of [[true, false], [false, true]]) {
            store.set('bookshelf_homeReserve_v1', JSON.stringify(REC));
            const { app, dash } = make();
            app.pluginLoader.lastListFailed = failed;
            dash.render();
            app._pluginsLoadedOnce = true;
            dash.onPluginsLoaded({ read: false });
            vi.advanceTimersByTime(400);
            expect(shape()).toEqual(DEFAULT);
            expect(rec()).toEqual({ ...REC, ok });
        }
    });
});
