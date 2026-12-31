// イシュー#818: 新しい長文メモの雛形にプラグインが本文を差し込む口 (registerBookMemoTemplate・属性プロバイダ)。
// - 登録・同じ id・unregister・寄与のバッジ ('memo')
// - 複数あれば pluginId → id の辞書順で、空でない本文を返した最初の1つ (案A・選ぶ UI は無い)
// - 例外・Promise・空・frontmatter だけは次へ。全部ダメなら null
// - storage.buildBookMemoTemplate は frontmatter (ADR-024) を保ち、プラグインの frontmatter は捨て、body が無ければ今と同じ
// - 呼ぶ所2つは経路で確かめる: 外部エディタの道 (openOrCreateBookMemo → writeBookMemo に渡った中身) と
//   アプリ内エディタの道 (詳細のボタン → _openBookMemoInAppEditor → textarea の値)
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ASIN = 'B000000818';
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
    await import('../../js/plugin-api.js');
    API = window.BookshelfPluginAPI;
});

function makeApi() {
    return new API({ books: [book], userData: { settings: {}, notes: {} } });
}

/** 新しい storage (BookshelfStorage の本物の buildBookMemoTemplate を使う・I/O は持たない) */
function makeStorage(extra = {}) {
    const s = Object.create(window.BookshelfStorage.prototype);
    return Object.assign(s, extra);
}

const FM_RE = /^---\nasin: B000000818\ntitle: "テンプレの本"\nauthors: "著者"\ncreated: \S+\nupdated: \S+\n---\n\n/;

describe('registerBookMemoTemplate の登録 (イシュー#818)', () => {
    it('id か build が無ければ null で、警告を出す', () => {
        const api = makeApi();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(api.registerBookMemoTemplate({ build: () => 'x' }, 'p')).toBeNull();
        expect(api.registerBookMemoTemplate({ id: 't' }, 'p')).toBeNull();
        expect(api.registerBookMemoTemplate({ id: 't', build: 'x' }, 'p')).toBeNull();
        expect(warn).toHaveBeenCalledTimes(3);
        warn.mockRestore();
        expect(api.getBookMemoTemplateBody(book)).toBeNull();
    });

    it('同じ id は null (先の物が残る)', () => {
        const api = makeApi();
        const a = api.forPlugin('pa');
        const b = api.forPlugin('pb');
        expect(a.registerBookMemoTemplate({ id: 't', label: 'A', build: () => 'A' })).toMatchObject({ id: 't', label: 'A', pluginId: 'pa' });
        expect(b.registerBookMemoTemplate({ id: 't', build: () => 'B' })).toBeNull();
        expect(api.getBookMemoTemplateBody(book)).toBe('A');
    });

    it('寄与に memo が出て、unregisterPlugin で外れる (コアの雛形に戻る)', () => {
        const api = makeApi();
        const p = api.forPlugin('memo-templates');
        p.registerBookMemoTemplate({ id: 'default', label: '既定', build: () => '## 要点\n' });
        expect(api.getPluginContributions('memo-templates')).toContain('memo');
        expect(api.getBookMemoTemplateBody(book)).toBe('## 要点');
        api.unregisterPlugin('memo-templates');
        expect(api.getBookMemoTemplateBody(book)).toBeNull();
        expect(api.getPluginContributions('memo-templates')).not.toContain('memo');
    });

    it('removeBookMemoTemplate で外すと寄与からも消える', () => {
        const api = makeApi();
        const p = api.forPlugin('px');
        p.registerBookMemoTemplate({ id: 'a', build: () => 'A' });
        p.removeBookMemoTemplate('a');
        expect(api.getBookMemoTemplateBody(book)).toBeNull();
        expect(api.getPluginContributions('px')).not.toContain('memo');
    });

    it('設定のプラグインの分類に memo (長文メモ) がある', () => {
        // settings.js (画面の分割) は読み込まないので、分類の表の行とアイコンの有無をソースで確かめる
        const src = fs.readFileSync(path.resolve(process.cwd(), 'js/screens/settings.js'), 'utf8');
        expect(src).toMatch(/memo:\s*\{ label: '長文メモ',\s*icon: 'notebook-pen'/);
        const icons = fs.readFileSync(path.resolve(process.cwd(), 'js/icons.js'), 'utf8');
        expect(icons).toMatch(/'notebook-pen':/);
    });
});

describe('getBookMemoTemplateBody の選び方 (案A: pluginId → id の辞書順・本文を返した最初の1つ)', () => {
    it('登録の順ではなく辞書順で最初の物が採られる', () => {
        const api = makeApi();
        api.forPlugin('zeta').registerBookMemoTemplate({ id: 'a', build: () => 'Z' });
        api.forPlugin('alpha').registerBookMemoTemplate({ id: 'm', build: () => 'AM' });
        api.forPlugin('alpha').registerBookMemoTemplate({ id: 'b', build: () => 'AB' });
        expect(api.getBookMemoTemplateBody(book)).toBe('AB');
    });

    it('例外・Promise・空・frontmatter だけ・文字列以外は飛ばして次の物', () => {
        const api = makeApi();
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        api.forPlugin('a1').registerBookMemoTemplate({ id: 't', build: () => { throw new Error('boom'); } });
        api.forPlugin('a2').registerBookMemoTemplate({ id: 't2', build: async () => '## 非同期' });
        api.forPlugin('a3').registerBookMemoTemplate({ id: 't3', build: () => '   \n' });
        api.forPlugin('a4').registerBookMemoTemplate({ id: 't4', build: () => '---\nfoo: 1\n---\n\n' });
        api.forPlugin('a5').registerBookMemoTemplate({ id: 't5', build: () => 42 });
        api.forPlugin('a6').registerBookMemoTemplate({ id: 't6', build: () => '## 採られる' });
        expect(api.getBookMemoTemplateBody(book)).toBe('## 採られる');
        expect(err).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(2); // Promise と 42
        err.mockRestore();
        warn.mockRestore();
    });

    it('全部ダメなら null', () => {
        const api = makeApi();
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        api.forPlugin('a').registerBookMemoTemplate({ id: 't', build: () => { throw new Error('x'); } });
        api.forPlugin('b').registerBookMemoTemplate({ id: 't2', build: () => '' });
        api.forPlugin('c').registerBookMemoTemplate({ id: 't3', build: () => null });
        expect(api.getBookMemoTemplateBody(book)).toBeNull();
        err.mockRestore();
    });

    it('プラグインが書いた frontmatter は捨てて本文だけ返す', () => {
        const api = makeApi();
        api.forPlugin('a').registerBookMemoTemplate({ id: 't', build: () => '---\nasin: XXX\n---\n\n## 要点\n' });
        expect(api.getBookMemoTemplateBody(book)).toBe('## 要点');
    });

    it('build には本の写しが渡り、書き換えても元の本は変わらない', () => {
        const api = makeApi();
        let got;
        api.forPlugin('a').registerBookMemoTemplate({ id: 't', build: (b) => { got = b; b.title = '書き換え'; return `## ${b.asin}`; } });
        expect(api.getBookMemoTemplateBody(book)).toBe(`## ${ASIN}`);
        expect(got).not.toBe(book);
        expect(book.title).toBe('テンプレの本');
    });
});

describe('storage.buildBookMemoTemplate(book, body)', () => {
    it('body が無い時は今と同じ (frontmatter + # 題名)', () => {
        const s = makeStorage();
        for (const out of [s.buildBookMemoTemplate(book), s.buildBookMemoTemplate(book, null), s.buildBookMemoTemplate(book, '  \n')]) {
            expect(out).toMatch(FM_RE);
            expect(out.replace(FM_RE, '')).toBe('# テンプレの本\n\n');
        }
    });

    it('body があれば # 題名 の代わりに使い、frontmatter は保つ (末尾の改行を足す)', () => {
        const s = makeStorage();
        const out = s.buildBookMemoTemplate(book, '## 要点\n\n## 感想');
        expect(out).toMatch(FM_RE);
        expect(out.replace(FM_RE, '')).toBe('## 要点\n\n## 感想\n');
        expect(out).not.toContain('# テンプレの本');
        expect(s.buildBookMemoTemplate(book, 'x\n').replace(FM_RE, '')).toBe('x\n');
    });

    it('プラグインの frontmatter を捨てた本文で組むと、frontmatter はコアの1つだけ', () => {
        const api = makeApi();
        api.forPlugin('a').registerBookMemoTemplate({ id: 't', build: () => '---\nasin: EVIL\n---\n## 要点\n' });
        const out = makeStorage().buildBookMemoTemplate(book, api.getBookMemoTemplateBody(book));
        expect(out).toMatch(FM_RE);
        expect(out).not.toContain('EVIL');
        expect(out.match(/^---$/gm).length).toBe(2);
    });
});

// ===== 呼ぶ所2つを経路で確かめる =====

/** js/bookshelf.js の class の中のメソッドの本文 (4字下げの「[async ]name(」から次の4字下げの「}」まで) */
function methodSource(src, name) {
    const lines = src.split(/\r?\n/);
    const start = lines.findIndex((l) => l.startsWith(`    ${name}(`) || l.startsWith(`    async ${name}(`));
    if (start < 0) throw new Error(`${name} が js/bookshelf.js に見つからない`);
    const end = lines.findIndex((l, i) => i > start && l === '    }');
    if (end < 0) throw new Error(`${name} の終わりが見つからない`);
    return lines.slice(start, end + 1).join('\n');
}

describe('外部エディタの道 (openOrCreateBookMemo が先に書く雛形)', () => {
    let OpenOrCreate;
    beforeAll(() => {
        const src = fs.readFileSync(path.resolve(process.cwd(), 'js/bookshelf.js'), 'utf8');
        OpenOrCreate = new Function(`return class { ${methodSource(src, 'openOrCreateBookMemo')} }`)();
        globalThis.toast = () => {};
    });
    beforeEach(() => { document.body.className = ''; document.body.innerHTML = ''; });

    function makeExternalApp(pluginAPI) {
        const app = new OpenOrCreate();
        const written = [];
        Object.assign(app, {
            books: [book],
            syncMethod: 'local',
            obsidianDirHandle: null,
            userData: { notes: {}, settings: { bookMemoOpenWith: 'system' } },
            pluginAPI,
            storage: makeStorage({
                bookMemoExists: async () => false,
                writeBookMemo: async (...args) => { written.push(args); },
                bookMemoFullPath: () => `private/books/${ASIN}__テンプレの本.md`,
            }),
            _isSyncReady: () => true,
            saveUserData() {},
            _applyDetailMemoEverywhere() {},
            _openBookMemoInAppEditor() { throw new Error('アプリ内エディタへ行ってはいけない'); },
        });
        return { app, written };
    }

    it('テンプレートが登録されていれば、その本文が frontmatter の下に入って書かれる', async () => {
        const api = makeApi();
        api.forPlugin('memo-templates').registerBookMemoTemplate({ id: 'default', build: () => '## 要点\n\n## 感想\n\n## 引用\n' });
        const { app, written } = makeExternalApp(api);
        await app.openOrCreateBookMemo(ASIN);
        expect(written.length).toBe(1);
        const [asin, title, content] = written[0];
        expect([asin, title]).toEqual([ASIN, 'テンプレの本']);
        expect(content).toMatch(FM_RE);
        expect(content.replace(FM_RE, '')).toBe('## 要点\n\n## 感想\n\n## 引用\n');
    });

    it('登録が無い・pluginAPI が無い時は今の雛形 (# 題名)', async () => {
        for (const pluginAPI of [makeApi(), undefined]) {
            const { app, written } = makeExternalApp(pluginAPI);
            await app.openOrCreateBookMemo(ASIN);
            expect(written[0][2].replace(FM_RE, '')).toBe('# テンプレの本\n\n');
        }
    });

    it('既に長文メモがある本は書かない (テンプレートを問い合わせもしない)', async () => {
        const api = makeApi();
        const build = vi.fn(() => '## 要点');
        api.forPlugin('memo-templates').registerBookMemoTemplate({ id: 'default', build });
        const { app, written } = makeExternalApp(api);
        app.storage.bookMemoExists = async () => true;
        await app.openOrCreateBookMemo(ASIN);
        expect(written.length).toBe(0);
        expect(build).not.toHaveBeenCalled();
    });
});

describe('アプリ内エディタの道 (詳細のボタン → _openBookMemoInAppEditor → textarea)', () => {
    function mountDom() {
        document.body.className = '';
        document.body.innerHTML = `
            <div id="book-detail-pane"></div>
            <div id="book-memo-modal" class="modal">
                <div id="book-memo-fs-title"></div><div id="book-memo-status"></div>
                <textarea id="book-memo-textarea"></textarea>
            </div>`;
    }

    function makeApp({ readBookMemo = async () => null, pluginAPI } = {}) {
        const app = Object.create(globalThis.VirtualBookshelf.prototype);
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
            storage: makeStorage({ readBookMemo, writeBookMemo: async () => {} }),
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
            _surface: () => ({ open() {}, close() {} }),
            _ensureEasyMDELoaded: async () => {},
            _openMdEditor: ({ textareaEl }) => ({ value: (v) => { if (v !== undefined) textareaEl.value = v; return textareaEl.value; } }),
            _mdeDestroyEditor() {},
            _mdeFlushInput() {},
            _mdeValue: (ed) => ed.value(),
            // 詳細のボタンの入口 (bookshelf.js の openOrCreateBookMemo) のうち、アプリ内エディタの分岐と同じ呼び先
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

    beforeEach(() => mountDom());

    it('長文メモの無い本は、テンプレートの本文が入る (frontmatter は見せずに持つ)', async () => {
        const api = makeApi();
        api._emit = () => {};
        api._runDetailSections = () => [];
        api.forPlugin('memo-templates').registerBookMemoTemplate({ id: 'default', build: () => '## 要点\n\n## 感想\n' });
        const app = makeApp({ pluginAPI: api });
        expect(await clickMemoButton(app)).toBe('\n## 要点\n\n## 感想\n'); // frontmatter の後の空行は今の雛形と同じく残る
        expect(app._bookMemoFrontmatter).toMatch(/^---\nasin: B000000818\n/);
    });

    it('テンプレートが無ければ今の雛形 (# 題名)・pluginAPI が無くても落ちない', async () => {
        const app = makeApp({ pluginAPI: undefined });
        expect(await clickMemoButton(app)).toBe('\n# テンプレの本\n\n');
    });

    it('既にある長文メモは書き換えない (テンプレートは使わない)', async () => {
        const api = makeApi();
        api._emit = () => {};
        api._runDetailSections = () => [];
        const build = vi.fn(() => '## 要点');
        api.forPlugin('memo-templates').registerBookMemoTemplate({ id: 'default', build });
        const app = makeApp({ pluginAPI: api, readBookMemo: async () => '---\nasin: B000000818\n---\n\n既存の本文\n' });
        expect(await clickMemoButton(app)).toBe('\n既存の本文\n');
        expect(build).not.toHaveBeenCalled();
    });
});
