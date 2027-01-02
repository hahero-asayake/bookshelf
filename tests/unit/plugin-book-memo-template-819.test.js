// イシュー#819: 長文メモのテンプレートを一覧から選んで入れる (属性プロバイダの口を広げる・加算だけ)。
// - forNew (省略時 true) は今と同じ。forNew:false は新しいメモに使わない
// - getBookMemoTemplateList の順・ラベル / buildBookMemoTemplateBodyByKey の守り4種 / 版の印 bookMemoTemplateApi
// - アプリ内エディタの道 (詳細のボタン → _openBookMemoInAppEditor) で、入口が登録0で出ない・1つ以上で出る
// - 一覧で選ぶ: 新しく未編集なら入れ替え・編集した後と既存のメモはカーソルの所に足す (書いた文は消さない)
// - 「テンプレートを管理」は、登録したプラグインが registerSettings を持つ時だけ (一覧の下と設定→長文メモの行)
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

const ASIN = 'B000000819';
const book = { asin: ASIN, title: 'テンプレの本', authors: '著者', acquiredTime: Date.UTC(2026, 0, 2) };

let API;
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
    await import('../../js/screens/settings.js');
    await import('../../js/plugin-api.js');
    API = window.BookshelfPluginAPI;
});

function makeApi() {
    const api = new API({ books: [book], userData: { settings: {}, notes: {} } });
    api._emit = () => {};
    api._runDetailSections = () => [];
    return api;
}

describe('forNew と新しいメモ (getBookMemoTemplateBody)', () => {
    it('forNew を書かない登録は今と同じ (#818 の選び方のまま)', () => {
        const api = makeApi();
        api.forPlugin('memo-templates').registerBookMemoTemplate({ id: 'default', build: () => '## 要点' });
        expect(api.getBookMemoTemplateBody(book)).toBe('## 要点');
        expect(api.getBookMemoTemplateList()[0].forNew).toBe(true);
    });
    it('forNew:false は新しいメモに使わない (辞書順で先でも飛ばす)', () => {
        const api = makeApi();
        const p = api.forPlugin('memo-templates');
        p.registerBookMemoTemplate({ id: 'a-tech', label: '技術書', forNew: false, build: () => '## 問い' });
        p.registerBookMemoTemplate({ id: 'b-default', label: '読書メモ', build: () => '## 要点' });
        expect(api.getBookMemoTemplateBody(book)).toBe('## 要点');
    });
    it('全部 forNew:false なら null (コアの # 題名)', () => {
        const api = makeApi();
        api.forPlugin('memo-templates').registerBookMemoTemplate({ id: 'x', forNew: false, build: () => '## 問い' });
        expect(api.getBookMemoTemplateBody(book)).toBeNull();
    });
    it('版の印 bookMemoTemplateApi は 2', () => {
        expect(makeApi().forPlugin('p').bookMemoTemplateApi).toBe(2);
    });
});

describe('一覧 (getBookMemoTemplateList) とキーで1つ作る (buildBookMemoTemplateBodyByKey)', () => {
    it('pluginId → id の辞書順・label が無ければ id・build は渡さない', () => {
        const api = makeApi();
        api.forPlugin('zz').registerBookMemoTemplate({ id: 'b', label: 'Bの型', build: () => 'B' });
        api.forPlugin('aa').registerBookMemoTemplate({ id: 'y', build: () => 'Y', forNew: false });
        api.forPlugin('aa').registerBookMemoTemplate({ id: 'x', label: 'Xの型', build: () => 'X' });
        expect(api.getBookMemoTemplateList()).toEqual([
            { key: 'aa/x', label: 'Xの型', pluginId: 'aa', forNew: true },
            { key: 'aa/y', label: 'y', pluginId: 'aa', forNew: false },
            { key: 'zz/b', label: 'Bの型', pluginId: 'zz', forNew: true },
        ]);
    });
    it('キーで選んだ1つだけを作る (forNew:false でも作れる)・frontmatter を捨てて trim', () => {
        const api = makeApi();
        api.forPlugin('p').registerBookMemoTemplate({ id: 'a', build: () => 'A' });
        api.forPlugin('p').registerBookMemoTemplate({ id: 'b', forNew: false, build: (bk) => `---\nx: 1\n---\n\n## ${bk.title}\n\n` });
        expect(api.buildBookMemoTemplateBodyByKey('p/b', book)).toBe('## テンプレの本');
        expect(api.buildBookMemoTemplateBodyByKey('p/none', book)).toBeNull();
    });
    it('守り4種: 例外は console.error・Promise と文字列以外は console.warn・空は null', () => {
        const api = makeApi();
        const p = api.forPlugin('p');
        p.registerBookMemoTemplate({ id: 'throw', build: () => { throw new Error('x'); } });
        p.registerBookMemoTemplate({ id: 'promise', build: () => Promise.resolve('A') });
        p.registerBookMemoTemplate({ id: 'num', build: () => 1 });
        p.registerBookMemoTemplate({ id: 'empty', build: () => '  \n' });
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        for (const k of ['throw', 'promise', 'num', 'empty']) expect(api.buildBookMemoTemplateBodyByKey(`p/${k}`, book)).toBeNull();
        expect(err).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0][0]).toMatch(/Promise/);
        err.mockRestore(); warn.mockRestore();
    });
    it('unregisterPlugin で一覧からも外れる', () => {
        const api = makeApi();
        api.forPlugin('p').registerBookMemoTemplate({ id: 'a', build: () => 'A' });
        api.unregisterPlugin('p');
        expect(api.getBookMemoTemplateList()).toEqual([]);
    });
});

describe('アプリ内エディタの道 (詳細のボタン → _openBookMemoInAppEditor)', () => {
    let current = null; // 今の app。「…」の配線は js/bookshelf.js の側 (E2E が通す) なので、ここでは一覧を開く関数を呼ぶ
    function mountDom() {
        document.body.className = '';
        document.body.innerHTML = `
            <div id="book-detail-pane"></div>
            <div id="book-memo-modal" class="modal">
                <div class="fs-page-hd">
                    <span id="book-memo-fs-title"></span><span id="book-memo-status"></span>
                    <div id="book-memo-more-menu" hidden><button id="book-memo-tpl-item" hidden></button></div>
                </div>
                <textarea id="book-memo-textarea"></textarea>
            </div>
            <div id="book-memo-tpl-modal" class="modal"><button id="book-memo-tpl-close"></button>
                <p id="book-memo-tpl-note"></p><div id="book-memo-tpl-list"></div><div id="book-memo-tpl-manage"></div></div>
            <div id="longmemo-tpl-row" hidden><button id="longmemo-tpl-open" class="ui-row"><span class="ui-row-name"></span></button></div>`;
    }

    function makeApp({ readBookMemo = async () => null, pluginAPI } = {}) {
        const app = Object.create(globalThis.VirtualBookshelf.prototype);
        current = app;
        const opened = [];
        Object.assign(app, {
            userData: { notes: {}, bookshelves: [], settings: {}, hiddenBooks: [] },
            books: [book],
            bookshelfManager: { resolveMemo: () => '', resolveRating: () => 0, getById: () => null, getBySlug: () => null },
            bookManager: {
                getAmazonUrl: () => `https://www.amazon.co.jp/dp/${ASIN}`, isKindleBook: () => false, getKindleReadUrl: () => '',
                hasCoverImage: () => false, getProductImageUrl: () => '', getEffectiveASIN: (b) => b.asin,
                acquiredTimeToDateInput: () => '',
            },
            nav: null,
            router: null,
            pluginAPI,
            storage: Object.assign(Object.create(window.BookshelfStorage.prototype), { readBookMemo, writeBookMemo: async () => {} }),
            saveUserData: async () => {},
            _syncRightPane() {},
            _closeOverlayFacesSilently() {},
            _dupAsinInfo: () => new Map(),
            _getStarOverlay: () => false,
            _starWidgetHtml: () => '',
            _bindPointerReorder() {},
            _noteAutoSaveTimers: new Map(),
            _applyRatingEverywhere() {},
            _toggleAllNoteFlag() {},
            saveNote() {},
            saveRating() {},
            _overlays: () => ({
                open: (el) => el.classList.add('show'),
                close: (id) => document.getElementById(id).classList.remove('show'),
            }),
            _surface: () => ({ open(id) { opened.push(id); }, close() {} }),
            _surfaceOpened: opened,
            _ensureEasyMDELoaded: async () => {},
            _openMdEditor: ({ textareaEl }) => ({ value: (v) => { if (v !== undefined) textareaEl.value = v; return textareaEl.value; } }),
            _mdeDestroyEditor() {},
            _mdeFlushInput() {},
            _mdeValue: (ed) => ed.value(),
            _getPluginManifest: (id) => ({ name: `名前-${id}` }),
            _openBookMemoTplPage: vi.fn(),
            openOrCreateBookMemo(asin) { return this._openBookMemoInAppEditor(asin, this.books.find((b) => b.asin === asin)); },
        });
        return app;
    }

    async function clickMemoButton(app) {
        app.showBookDetail(book, false);
        document.querySelector('#book-detail-pane .memo-file-btn').click();
        await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
        return document.getElementById('book-memo-textarea').value;
    }
    const entry = () => { const i = document.getElementById('book-memo-tpl-item'); return i.hidden ? null : { click: () => current._openBookMemoTplSheet() }; };
    const rows = () => [...document.querySelectorAll('#book-memo-tpl-list .book-memo-tpl-row')];
    function pick(label) {
        entry().click();
        expect(document.getElementById('book-memo-tpl-modal').classList.contains('show')).toBe(true);
        rows().find((r) => r.textContent.includes(label)).click();
        expect(document.getElementById('book-memo-tpl-modal').classList.contains('show')).toBe(false);
        return document.getElementById('book-memo-textarea').value;
    }
    function twoTemplates(api, { settings = true } = {}) {
        const p = api.forPlugin('memo-templates');
        p.registerBookMemoTemplate({ id: 'default', label: '読書メモ', build: () => '## 要点\n\n## 感想' });
        p.registerBookMemoTemplate({ id: 'tech', label: '技術書', forNew: false, build: () => '## 問い' });
        if (settings) p.registerSettings(() => {});
    }

    beforeEach(() => mountDom());

    it('登録が0なら入口を出さない (ヘッダーは #818 と同じ)・pluginAPI が無くても落ちない', async () => {
        await clickMemoButton(makeApp({ pluginAPI: makeApi() }));
        expect(entry()).toBeNull();
        mountDom();
        await clickMemoButton(makeApp({ pluginAPI: undefined }));
        expect(entry()).toBeNull();
    });

    it('登録が1つ以上なら「…」の中に入口・押すと一覧 (★ は forNew の物だけ) が Surface に段を積んで開く', async () => {
        const api = makeApi();
        twoTemplates(api);
        const app = makeApp({ pluginAPI: api });
        await clickMemoButton(app);
        expect(entry()).not.toBeNull();
        entry().click();
        expect(rows().map((r) => r.textContent)).toEqual(['読書メモ★ 新しい読書ノートに入る', '技術書']);
        expect(app._surfaceOpened).toContain('book-memo-tpl-modal');
        expect(document.getElementById('book-memo-tpl-note').textContent).toMatch(/入れ替えます/);
    });

    it('新しく作って未編集なら、選んだ物と入れ替える', async () => {
        const api = makeApi();
        twoTemplates(api);
        const app = makeApp({ pluginAPI: api });
        expect(await clickMemoButton(app)).toBe('\n## 要点\n\n## 感想\n');
        expect(pick('技術書')).toBe('\n## 問い\n');
    });

    it('編集した後は入れ替えず足す (書いた文は消えない)', async () => {
        const api = makeApi();
        twoTemplates(api);
        const app = makeApp({ pluginAPI: api });
        await clickMemoButton(app);
        app._bookMemoEditor.value('\n## 要点\n書いた文');
        entry().click();
        expect(document.getElementById('book-memo-tpl-note').textContent).toMatch(/足します/);
        document.getElementById('book-memo-tpl-close').click();
        expect(pick('技術書')).toBe('\n## 要点\n書いた文\n\n## 問い\n');
    });

    it('既にある長文メモは、未編集でも必ず足す', async () => {
        const api = makeApi();
        twoTemplates(api);
        const app = makeApp({ pluginAPI: api, readBookMemo: async () => '---\nasin: B000000819\n---\n\n既存の本文\n' });
        expect(await clickMemoButton(app)).toBe('\n既存の本文\n');
        expect(pick('読書メモ')).toBe('\n既存の本文\n\n## 要点\n\n## 感想\n');
    });

    it('カーソルの所に前後1行空けて足す (codemirror がある時)', () => {
        const app = Object.create(globalThis.VirtualBookshelf.prototype);
        expect(app._memoInsertPiece('前の行', '\n後ろ', 'T')).toBe('\n\nT\n');
        expect(app._memoInsertPiece('前の行\n', '後ろ', 'T')).toBe('\nT\n\n');
        expect(app._memoInsertPiece('前\n\n', '\n\n後ろ', 'T')).toBe('T');
        expect(app._memoInsertPiece('', '', 'T')).toBe('T\n');
    });

    it('「テンプレートを管理」は registerSettings を持つ時だけ・押すとテンプレートの管理の面 (中身はそのプラグインの設定) を開いて一覧を閉じる', async () => {
        const api = makeApi();
        twoTemplates(api);
        const app = makeApp({ pluginAPI: api });
        await clickMemoButton(app);
        entry().click();
        const btns = document.querySelectorAll('#book-memo-tpl-manage .book-memo-tpl-manage-btn');
        expect([...btns].map((b) => b.textContent)).toEqual(['テンプレートを管理']);
        btns[0].click();
        expect(app._openBookMemoTplPage).toHaveBeenCalledWith('memo-templates');
        expect(document.getElementById('book-memo-tpl-modal').classList.contains('show')).toBe(false);
    });

    it('設定の画面が無ければ管理の入口を出さない・2つあればプラグインの名前の行を並べる', async () => {
        const api = makeApi();
        twoTemplates(api, { settings: false });
        const app = makeApp({ pluginAPI: api });
        await clickMemoButton(app);
        entry().click();
        expect(document.querySelectorAll('#book-memo-tpl-manage .book-memo-tpl-manage-btn')).toHaveLength(0);
        expect(document.getElementById('book-memo-tpl-manage').hidden).toBe(true);
        document.getElementById('book-memo-tpl-close').click();

        const p2 = api.forPlugin('other');
        p2.registerBookMemoTemplate({ id: 'o', build: () => 'O' });
        p2.registerSettings(() => {});
        api.forPlugin('memo-templates').registerSettings(() => {});
        entry().click();
        expect([...document.querySelectorAll('#book-memo-tpl-manage .book-memo-tpl-manage-btn')].map((b) => b.textContent))
            .toEqual(['テンプレートを管理（名前-memo-templates）', 'テンプレートを管理（名前-other）']);
    });

    it('設定→長文メモの行: 管理できるプラグインがある時だけ出る', () => {
        const api = makeApi();
        const app = makeApp({ pluginAPI: api });
        twoTemplates(api, { settings: false });
        app._renderLongmemoTplRow();
        expect(document.getElementById('longmemo-tpl-row').hidden).toBe(true);
        api.forPlugin('memo-templates').registerSettings(() => {});
        app._renderLongmemoTplRow();
        expect(document.getElementById('longmemo-tpl-row').hidden).toBe(false);
        document.getElementById('longmemo-tpl-open').click();
        expect(app._openBookMemoTplPage).toHaveBeenCalledWith('memo-templates');
        // 2つ目のプラグインが登録すると、行が2つになり、どれの物かが名前に付く
        api.forPlugin('other').registerBookMemoTemplate({ id: 'z', label: '別', build: () => 'z' });
        api.forPlugin('other').registerSettings(() => {});
        app._renderLongmemoTplRow();
        app._renderLongmemoTplRow(); // 描き直しても増えない
        const rows = [...document.querySelectorAll('#longmemo-tpl-row .ui-row')];
        expect(rows.map((r) => r.textContent)).toEqual(['読書ノートのテンプレート（名前-memo-templates）', '読書ノートのテンプレート（名前-other）']);
        rows[1].click();
        expect(app._openBookMemoTplPage).toHaveBeenLastCalledWith('other');
    });

    it('閉じると新しいメモの印も消える', async () => {
        const api = makeApi();
        twoTemplates(api);
        const app = makeApp({ pluginAPI: api });
        await clickMemoButton(app);
        expect(app._bookMemoWasNew).toBe(true);
        app._bookMemoFsClose();
        expect(app._bookMemoWasNew).toBe(false);
    });
});
