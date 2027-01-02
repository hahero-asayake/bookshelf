// イシュー#1212: 本の情報の編集を開いている間に、保存先から新しい値が来た時。
// 触っていない欄だけを入れ替え、打っている途中の欄は残す。欄を離れた時は、直した欄だけを保存する (ほかの端末の値を古い字で戻さない)。
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    globalThis.SyncConfigManager = { conflict: () => null, pageMoved: () => false };
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui/pending-save.js');
    await import('../../js/screens/book-detail.js');
});

const DAY = (n) => new Date(2024, 0, n, 15, 30).getTime();
const $ = (cls) => document.querySelector(`.${cls}`);
const values = () => ['edit-title', 'edit-authors', 'edit-acquired-time'].map((c) => $(c).value);
let app, library;
beforeEach(() => {
    library = [{ asin: 'B1', title: '題', authors: '著者', acquiredTime: DAY(1) }];
    app = Object.create(globalThis.VirtualBookshelf.prototype);
    Object.assign(app, {
        bookManager: {
            findBookByASIN: (a) => library.find((b) => b.asin === a), getAllBooks: () => library,
            acquiredTimeToDateInput: (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; },
            dateInputToAcquiredTime: (v) => { const m = v.split('-').map(Number); return m.length === 3 ? new Date(m[0], m[1] - 1, m[2]).getTime() : null; },
            updateBook: vi.fn(async (a, p) => Object.assign(library.find((b) => b.asin === a), p)),
        },
        storage: { queueBookMemoMove: vi.fn(), bookMemoPath: (a, t) => `${a}__${t}` },
        saveUserData: vi.fn(), applyFilters: vi.fn(), _syncStateView: () => null, _setAddBookReason: vi.fn(),
        books: library, _lastDetailBook: library[0],
    });
    document.body.className = 'book-detail-pinned';
    document.body.innerHTML = `<div id="book-detail-pane"><h3 class="bd-title">題</h3><div class="bd-author">著者</div><div class="bd-meta-edit-inline">${['title', 'authors', 'acquiredTime', 'asin', 'updatedAsin'].map((k) => app._bookInfoFieldHtml(library[0], k)).join('')}</div></div>`;
    app._bindBookInfo(document.getElementById('book-detail-pane'));
});
const arrive = (patch) => { library = library.map((b) => ({ ...b, ...patch })); app.books = library; app._refreshBookInfo(); };

describe('#1212 保存先から新しい値が来た時の、本の情報の欄', () => {
    it('触っていない欄と上の字は入れ替わり、打っている途中の欄は残る。離れると、打った欄だけを保存する', () => {
        $('edit-title').value = '打っている途中';
        arrive({ title: '相手の題', authors: '相手の著者', acquiredTime: DAY(9) });
        expect(values()).toEqual(['打っている途中', '相手の著者', '2024-01-09']);
        expect(document.querySelector('.bd-author').textContent).toBe('相手の著者');
        $('edit-title').dispatchEvent(new Event('blur'));
        expect(app.bookManager.updateBook.mock.calls).toEqual([['B1', { title: '打っている途中' }]]);
        expect(app.storage.queueBookMemoMove).toHaveBeenCalledExactlyOnceWith('B1__相手の題', 'B1__打っている途中');
        expect(library[0]).toMatchObject({ authors: '相手の著者', acquiredTime: DAY(9) });
    });

    it('どの欄も触っていなければ、離れても何も保存しない', () => {
        arrive({ authors: '相手の著者' });
        $('edit-authors').dispatchEvent(new Event('blur'));
        expect(app.bookManager.updateBook).not.toHaveBeenCalled();
        expect(app.saveUserData).not.toHaveBeenCalled();
    });

    it('蔵書から消えた本は、打った字が在っても何も書かない', () => {
        $('edit-title').value = '直した題';
        library = [];
        expect(app._commitBookInfo()).toBe(false);
        expect(app.saveUserData).not.toHaveBeenCalled();
    });

    it('ASIN の2つの欄も、触っていない方だけが入れ替わる。欄を離れても保存しない', () => {
        $('edit-original-asin').value = 'B0ABCD1234';
        arrive({ updatedAsin: 'B0ZZZZZZZZ' });
        expect([$('edit-original-asin').value, $('edit-updated-asin').value]).toEqual(['B0ABCD1234', 'B0ZZZZZZZZ']);
        $('edit-original-asin').dispatchEvent(new Event('blur'));
        expect(app.saveUserData).not.toHaveBeenCalled();
        expect(app._takeNumberEdit({ look: true })).toEqual({ asin: 'B1', typed: { asin: 'B0ABCD1234' } });
        expect(app._takeNumberEdit()).toEqual({ asin: 'B1', typed: { asin: 'B0ABCD1234' } });
        expect(app._takeNumberEdit(), '取り出した後は元の字に戻っている').toBeNull();
        expect($('edit-original-asin').value).toBe('B1');
    });

    it('変換の確定の Enter では保存せず、ふつうの Enter で保存する', async () => {
        globalThis.window.Surface = { isComposing: (e) => e.isComposing };
        $('edit-title').value = '直した題';
        $('edit-title').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
        expect(app.bookManager.updateBook).not.toHaveBeenCalled();
        $('edit-title').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(library[0].title).toBe('直した題');
    });
});
