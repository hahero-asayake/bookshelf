// イシュー#982 K8: 値が変わった所 (読了日・本棚の出し入れ・長文メモ) が、その項目の当て直しを呼ぶこと。
// 呼ぶ所は book-detail.js の _apply*Everywhere に寄せた (詳細を閉じていても当て直す)。
import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui-feedback.js');
    await import('../../js/ui/vol-tail.js');
    await import('../../js/ui/book-list.js');
    await import('../../js/ui/save-status.js');
    await import('../../js/storage.js');
    await import('../../js/screens/book-detail.js');
});

function makeApp() {
    const app = Object.create(globalThis.VirtualBookshelf.prototype);
    app.calls = [];
    app._refilterIfUsing = (ids) => { app.calls.push(ids.join(',')); return false; };
    app._lastDetailBook = null; // 詳細を閉じている
    app.userData = { notes: {} };
    return app;
}

describe('当て直しを呼ぶ所', () => {
    it('読了日が変わった → read (詳細を閉じていても)', () => {
        const app = makeApp();
        app._applyReadDateEverywhere('AAAAAAAAAA');
        expect(app.calls).toEqual(['read']);
    });
    it('★経由 (noRefilter) は呼び手が1回で済ませるので呼ばない', () => {
        const app = makeApp();
        app._applyReadDateEverywhere('AAAAAAAAAA', { noRefilter: true });
        expect(app.calls).toEqual([]);
    });
    it('本棚の出し入れ → shelf', () => {
        const app = makeApp();
        app._applyDetailShelvesEverywhere(['AAAAAAAAAA']);
        expect(app.calls).toEqual(['shelf']);
    });
    it('長文メモの有無 → memo', () => {
        const app = makeApp();
        app._applyDetailMemoEverywhere('AAAAAAAAAA');
        expect(app.calls).toEqual(['memo']);
    });
});
