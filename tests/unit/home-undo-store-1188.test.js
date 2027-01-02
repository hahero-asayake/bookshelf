// イシュー#1188: 外した後・［最初の並びに戻す］の後の［元に戻す］が、保存する並びの形を変えない事。
// 欄が無い (まだ変えていない人) と [] (全部外した人) を分ける・保存先が替わっていたら書かない・隠れた行は0行の時も残る。
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

beforeAll(async () => {
    window.viewport = { isNarrow: () => false, onChange: () => () => {} };
    window.renderIcon = () => '';
    window.BookshelfEscape = { escapeHtml: (s) => String(s) };
    await import('../../js/dashboard.js');
});

let undo, conf;
beforeEach(() => {
    undo = null;
    conf = { method: 'local' };
    window.confirmDialog = async () => true;
    window.UndoToast = { show: (_t, o) => { undo = o.onUndo; } };
    window.SyncConfigManager = { load: () => conf, destinationKey: (c) => `${c.method}|${c.uid || ''}` };
});

function make(main, dir = { name: 'A' }) {
    const app = { books: [], obsidianDirHandle: dir, userData: { _storage: { main } }, saveUserData: vi.fn(async () => {}) };
    const dash = new window.BookshelfDashboard(app);
    dash.render = () => {};
    return { app, dash, main: () => app.userData._storage.main };
}
const row = (id) => ({ id, span: 3 });

describe('［最初の並びに戻す］の［元に戻す］', () => {
    it('home が無かった人は home ごと無い形へ戻る', async () => {
        const d = make({ defaultSort: 'x' });
        await d.dash._resetLayout();
        expect(d.main().home.widgets.length).toBe(4);
        await undo();
        expect(d.main()).toEqual({ defaultSort: 'x' });
        expect(d.app.saveUserData).toHaveBeenCalledTimes(2);
    });
    it('home にほかの鍵が在れば、並びの欄だけを消す', async () => {
        const d = make({ home: { other: 1 } });
        await d.dash._resetLayout();
        await undo();
        expect(d.main().home).toEqual({ other: 1 });
    });
    it('[] の人は [] へ、並びの在る人は隠れた行も含めて元の並びへ戻る', async () => {
        for (const widgets of [[], [row('counter-total'), { id: 'gone', span: 6, config: { a: 1 } }]]) {
            const d = make({ home: { widgets } });
            const before = JSON.stringify(d.main());
            await d.dash._resetLayout();
            await undo();
            expect(JSON.stringify(d.main())).toBe(before);
        }
    });
});

describe('［元に戻す］を押すまでに保存先が替わった時は書かない', () => {
    const ops = { '最初の並びに戻す': (d) => d.dash._resetLayout(), '外す': (d) => d.dash._removeWidget('counter-total#0') };
    const swaps = {
        'フォルダを選び直した': (d) => { d.app.obsidianDirHandle = { name: 'B' }; },
        'アカウントが替わった': () => { conf = { method: 'hub', uid: 'u2' }; },
    };
    for (const [op, run] of Object.entries(ops)) for (const [name, swap] of Object.entries(swaps)) {
        it(`${op} → ${name}`, async () => {
            const d = make({ home: { widgets: [row('counter-total'), row('today-pick')] } });
            await run(d);
            swap(d);
            d.app.userData._storage.main = { home: { widgets: [row('recent-books')] } };
            d.app.saveUserData.mockClear();
            await undo();
            expect(d.main()).toEqual({ home: { widgets: [row('recent-books')] } });
            expect(d.app.saveUserData).not.toHaveBeenCalled();
        });
    }
});

describe('全部外した時', () => {
    it('最後の1つを外すと []・［元に戻す］で元の1つだけに戻る', async () => {
        const d = make({ home: { widgets: [row('counter-total')] } });
        await d.dash._removeWidget('counter-total#0');
        expect(d.main().home.widgets).toEqual([]);
        expect(d.dash.getLayout()).toEqual([]);
        await undo();
        expect(d.main().home.widgets).toEqual([row('counter-total')]);
    });
    it('隠れた行は、見える物を全部外しても順のまま残る', async () => {
        const d = make({ home: { widgets: [{ id: 'gone1', span: 6 }, row('counter-total'), { id: 'gone2', span: 12 }] } });
        await d.dash._removeWidget('counter-total#0');
        expect(d.main().home.widgets.map((w) => w.id)).toEqual(['gone1', 'gone2']);
    });
});
