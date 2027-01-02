// WidgetReserve (js/ui/widget-reserve.js・イシュー#1205): 遅れて出るウィジェットの枠を、読み終えた時の並びと同じ所に差す
import { describe, it, expect, beforeEach } from 'vitest';

const store = new Map();
let full = false;
const ls = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); store.set(k, String(v)); }, removeItem: (k) => store.delete(k) };
for (const g of [globalThis, window]) Object.defineProperty(g, 'localStorage', { value: ls, configurable: true, writable: true });
await import('../../js/ui/widget-reserve.js');
const { WidgetReserve: WR } = globalThis;

const core = [{ id: 'recent', span: 9 }, { id: 'pick', span: 3 }, { id: 'stats', span: 12 }];
const coreReg = { recent: {}, pick: {}, stats: {} };
const widgets = [
    { id: 'goal', pluginId: 'p', span: 6, dl: { after: 'pick', spanMobile: 'full' } },
    { id: 'memo', pluginId: 'p', span: 6, dl: { after: 'goal', spanMobile: 'full' } },
    { id: 'free', pluginId: 'q', span: 3, dl: null },
];
const rec = { dest: 'd', ok: true, widgets, heights: { wide: { 'goal#1': 180, 'memo#1': 180, 'free#1': 90, 'memo#2': 70 } } };
const ids = (list) => list.map((w) => ({ id: w }));
const place = (o) => WR.place({ layout: ids(['recent', 'pick', 'stats']), stored: undefined, core, registry: coreReg, rec, band: 'wide', ...o });
const show = (items) => items.map((i) => (i.reserve ? `${i.reserve.id}:${i.reserve.height}` : i.index));

beforeEach(() => { store.clear(); full = false; });

describe('place', () => {
    it('並びを変えていない人: 申告の位置に差す。申告の無い部品は出さない', () => {
        expect(show(place())).toEqual([0, 1, 'goal:180', 'memo:180', 2]);
        expect(place()[2].reserve).toEqual({ id: 'goal', span: 6, spanMobile: 'full', height: 180 });
    });
    it('1つだけ読めた途中でも、残りの枠は同じ所に在る', () => {
        const registry = { ...coreReg, goal: { plugin: true, defaultSpan: 6, defaultLayout: { after: 'pick' } } };
        expect(show(place({ layout: ids(['recent', 'pick', 'goal', 'stats']), registry }))).toEqual([0, 1, 2, 'memo:180', 3]);
    });
    it('変えた人: 保存した行の位置と大きさ。同じ物が2つ在る時は何個目かの高さ', () => {
        const stored = [{ id: 'memo', span: 12 }, { id: 'stats', span: 12 }, { id: 'free', span: 3, spanMobile: 'half' }, { id: 'memo', span: 6 }];
        const r = place({ layout: ids(['stats']), stored });
        expect(show(r)).toEqual(['memo:180', 0, 'free:90', 'memo:70']);
        expect(r[2].reserve.spanMobile).toBe('half');
    });
    it('全部外した人・控えに無い物・高さの無い物には出さない', () => {
        expect(place({ layout: [], stored: [] })).toEqual([]);
        expect(show(place({ layout: ids(['stats']), stored: [{ id: 'unknown' }, { id: 'stats' }] }))).toEqual([0]);
        expect(show(place({ rec: { ...rec, heights: { wide: { 'goal#1': 0, 'memo#1': 'x' } } } }))).toEqual([0, 1, 2]);
    });
    it('切っているプラグイン・控えの無い幅・控えの無い端末では出さない', () => {
        expect(show(place({ disabled: ['p'] }))).toEqual([0, 1, 2]);
        expect(show(place({ band: 'narrow' }))).toEqual([0, 1, 2]);
        expect(show(place({ rec: null }))).toEqual([0, 1, 2]);
    });
    it('廃止した id から置き換わった行が在っても、今の並びは1つも落とさない', () => {
        const stored = [{ id: 'old' }, { id: 'memo', span: 6 }, { id: 'pick' }];
        expect(show(place({ layout: ids(['stats', 'pick']), stored, migrate: { old: 'stats' } })).filter((x) => typeof x === 'number')).toEqual([0, 1]);
    });
});

describe('控えの読み書き', () => {
    it('書いた物がそのまま読める。中身は決まった欄だけ', () => {
        WR.save(rec);
        expect(WR.load()).toEqual({ v: 1, ...rec });
    });
    it('壊れている・版が違う・形が違う控えは、無い物として扱う', () => {
        for (const t of ['{"壊れた', 'null', '[]', '1', '{"v":0}', JSON.stringify({ v: 1, dest: 'd', widgets: [null], heights: {} }), JSON.stringify({ v: 1, dest: 'd', widgets: [], heights: [] })]) {
            store.set(WR.KEY, t);
            expect(WR.load()).toBeNull();
        }
    });
    it('書けない端末でも例外を出さない', () => {
        full = true;
        expect(() => WR.save(rec)).not.toThrow();
        expect(WR.load()).toBeNull();
    });
});
