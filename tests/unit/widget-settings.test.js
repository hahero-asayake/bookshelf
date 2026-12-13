// WidgetSettings (js/ui/widget-settings.js・イシュー#911) の契約。宣言の整え方と値の検め方。
import { describe, it, expect, vi } from 'vitest';

await import('../../js/ui/widget-settings.js');
const { WidgetSettings: W } = globalThis;

describe('WidgetSettings.normalizeFields', () => {
    it('settings が無い・fields が無い → [] (設定なし)', () => {
        expect(W.normalizeFields(undefined)).toEqual([]);
        expect(W.normalizeFields({})).toEqual([]);
    });
    it('知らない type・key の無い項目・同じ key の2つ目・label の無い項目は warn して落とす', () => {
        const warn = vi.fn();
        const out = W.normalizeFields({ fields: [
            { key: 'goal', type: 'number', label: '目標の冊数', min: 1, max: 100, allowEmpty: true, unit: '冊' },
            { key: 'x', type: 'color', label: '色' },
            { type: 'text', label: '鍵なし' },
            { key: 'bad-key', type: 'text', label: '記号の鍵' },
            { key: 'goal', type: 'text', label: '2つ目' },
            { key: 'nolabel', type: 'text' },
            { key: 'text', type: 'text', label: ' 見出しの文 ' },
        ] }, warn);
        expect(out.map(f => f.key)).toEqual(['goal', 'text']);
        expect(out[0]).toMatchObject({ type: 'number', min: 1, max: 100, allowEmpty: true, unit: '冊' });
        expect(out[1]).toMatchObject({ label: '見出しの文', maxLength: W.TEXT_MAX_DEFAULT });
        expect(warn).toHaveBeenCalledTimes(5);
    });
    it('全部落ちたら []', () => {
        expect(W.normalizeFields({ fields: [{ key: 'a', type: 'nope', label: 'x' }] }, () => {})).toEqual([]);
    });
});

describe('WidgetSettings.checkValue', () => {
    const goal = W.normalizeFields({ fields: [{ key: 'goal', type: 'number', label: '目標', min: 1, max: 100000, allowEmpty: true }] })[0];
    it('number: 範囲・整数・空', () => {
        expect(W.checkValue(goal, '50')).toEqual({ ok: true, value: 50 });
        expect(W.checkValue(goal, '')).toEqual({ ok: true, value: null });
        expect(W.checkValue(goal, '0').ok).toBe(false);
        expect(W.checkValue(goal, '100001').ok).toBe(false);
        expect(W.checkValue(goal, '1.5').ok).toBe(false);
        expect(W.checkValue(goal, 'abc').ok).toBe(false);
        expect(W.checkValue({ ...goal, allowEmpty: false }, '').ok).toBe(false);
    });
    it('text: 前後の空白を除き、長さを検める (字は書記素でなく code point で数える)', () => {
        const t = W.normalizeFields({ fields: [{ key: 'text', type: 'text', label: '文', maxLength: 5 }] })[0];
        expect(W.checkValue(t, ' 読書 ')).toEqual({ ok: true, value: '読書' });
        expect(W.checkValue(t, '123456').ok).toBe(false);
        expect(W.checkValue(t, '')).toEqual({ ok: true, value: '' });
    });
    it('shelves: 今ある本棚に絞り、重なりを落とす', () => {
        const s = W.normalizeFields({ fields: [{ key: 'shelves', type: 'shelves', label: '出す本棚' }] })[0];
        expect(W.checkValue(s, ['a1', 'gone', 'a1', 'all', 3], { shelfKeys: ['all', 'a1', 'b2'] })).toEqual({ ok: true, value: ['a1', 'all'] });
        expect(W.checkValue(s, null, { shelfKeys: ['a1'] })).toEqual({ ok: true, value: [] });
    });
});

describe('WidgetSettings.shelfKey・pickShelves', () => {
    const tree = [
        { id: 'all', internalId: 'zz9x8y7w', isSpecial: true },
        { id: 'novel', internalId: 'ab12cd34' },
        { id: 'sf', internalId: 'ef56gh78', parent: 'novel' },
        { id: 'old' },
    ];
    it('「すべての本」は固定の all・他は internalId・無ければ id', () => {
        expect(tree.map(W.shelfKey)).toEqual(['all', 'ab12cd34', 'ef56gh78', 'old']);
    });
    it('選んでいない → 全部・選んだ物は木の順で出す', () => {
        expect(W.pickShelves(undefined, tree).list).toHaveLength(4);
        expect(W.pickShelves(['ef56gh78', 'all'], tree).list.map(b => b.id)).toEqual(['all', 'sf']);
    });
    it('選んだ本棚が1つも残っていない → missing (黙って全部に戻さない)', () => {
        expect(W.pickShelves(['gone'], tree)).toEqual({ list: [], missing: true });
    });
});
