// イシュー#1205: 並びを変える操作 (足す・動かす・大きさ・外す) の［元に戻す］が、操作の前に保存してあった home をそのまま書き戻す事と、
// 替わった並び・設定を消さない事。画面の道で見るのは tests/e2e/home-undo-1205.spec.js。
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

beforeAll(async () => {
    window.viewport = { isNarrow: () => false, onChange: () => () => {} };
    window.renderIcon = () => '';
    window.BookshelfEscape = { escapeHtml: (s) => String(s) };
    await import('../../js/dashboard.js');
});

let toasts;
beforeEach(() => {
    toasts = [];
    window.UndoToast = { show: (text, o) => { const t = { text, undo: o.onUndo, gone: false, remove() { this.gone = true; } }; toasts.push(t); return t; } };
    window.SyncConfigManager = { load: () => ({ method: 'local' }), destinationKey: (c) => c.method };
});
const live = () => toasts.filter((t) => !t.gone);
const row = (id, more) => ({ id, span: 3, ...more });

function make(main, save = async () => {}) {
    const app = { books: [], userData: { _storage: { main } }, saveUserData: vi.fn(save) };
    const dash = new window.BookshelfDashboard(app);
    dash.render = () => dash._checkUndo();   // 描き直しの終わりで知らせを確かめる所だけ残す
    return { app, dash, main: () => app.userData._storage.main };
}
const PEOPLE = {
    'まだ変えていない人': { defaultSort: 'x' },
    '変えた人': { home: { widgets: [row('counter-total', { config: { a: 1 } }), { id: 'off', span: 6, config: { k: 1 } }, row('recent-books', { span: 9, spanMobile: 'full' }), row('today-pick')], other: 1 } },
};
const OPS = {
    '動かす': [(d) => d._moveWidgetBy(d.getLayout()[0].uid, 0, 1), 'を移動しました。'],
    '空きの枠へ動かして縮む': [(d) => d._moveWidgetToHole('recent-books#1', 3, 6), 'を移動しました。'],
    '大きさ': [(d) => d._changeSpan(d.getLayout()[1].uid, 6), 'の大きさを変えました。'],
    'スマホの大きさ': [(d) => d._changeMobileSize(d.getLayout()[1].uid, 'half'), 'の大きさを変えました。'],
    '外す': [(d) => d._removeWidget(d.getLayout()[1].uid), 'を外しました。'],
};

describe('［元に戻す］の後の main は、操作の前と1文字も変わらない', () => {
    for (const [who, main] of Object.entries(PEOPLE)) for (const [op, [run, text]] of Object.entries(OPS)) {
        if (who === 'まだ変えていない人' && op.startsWith('空き')) continue;
        it(`${who}: ${op}`, async () => {
            const d = make(structuredClone(main));
            await run(d.dash);
            expect(JSON.stringify(d.main())).not.toBe(JSON.stringify(main));
            expect(live().length).toBe(1);
            expect(live()[0].text.endsWith(text)).toBe(true);
            await live()[0].undo();
            expect(JSON.stringify(d.main())).toBe(JSON.stringify(main));
        });
    }
});

describe('知らせと書き戻しの決まり', () => {
    const start = () => make(structuredClone(PEOPLE['変えた人']));
    it('場所も大きさも変わらない時は、保存も知らせも無い', async () => {
        const d = start();
        await d.dash._moveWidgetTo('counter-total#0', 1);
        await d.dash._changeSpan('counter-total#0', 3);
        expect(d.app.saveUserData).not.toHaveBeenCalled();
        expect(toasts).toEqual([]);
    });
    it('並びが替わっていたら、押しても何も書かない。描き直した時に知らせも消える', async () => {
        const d = start();
        await d.dash._moveWidgetBy('counter-total#0', 0, 1);
        const other = { home: { widgets: [row('counter-unrated')] } };
        d.app.userData._storage.main = structuredClone(other);
        d.app.saveUserData.mockClear();
        await live()[0].undo();
        expect(d.main()).toEqual(other);
        expect(d.app.saveUserData).not.toHaveBeenCalled();
        d.dash.render();
        expect(live()).toEqual([]);
    });
    it('足した行に後から書かれる設定では知らせは消えず、ほかの行の設定では消える', async () => {
        const d = start();
        const rows = [...d.dash.getLayout(), { id: 'counter-total', span: 3 }];   // 同じ id の2つ目を足す
        await d.dash._applyLayout(rows, { message: '足した', undone: '', added: 3, always: true });
        await d.dash._setWidgetConfig({ dataset: { widgetId: 'counter-total#3' } }, { memo: 'm1' });
        expect(live().length).toBe(1);
        await d.dash._setWidgetConfig({ dataset: { widgetId: 'counter-total#0' } }, { a: 2 });
        expect(live()).toEqual([]);
    });
    it('保存を待つ間に次の操作をしても、知らせは後の1つだけ', async () => {
        const waits = [];
        const d = make(structuredClone(PEOPLE['変えた人']), () => new Promise((ok) => waits.push(ok)));
        const a = d.dash._moveWidgetBy('counter-total#0', 0, 1);
        const b = d.dash._changeSpan('today-pick#2', 6);
        waits.forEach((ok) => ok());
        await Promise.all([a, b]);
        expect(live().map((t) => t.text)).toEqual(['「今日の一冊」の大きさを変えました。']);
    });
});
