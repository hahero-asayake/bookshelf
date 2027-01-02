// イシュー#1204: 本の詳細で、読書ノートを開かずに読む。
// (1) 詳細を開く・記事を作るための読みは、照合の版を進めない＝止まっている送信が別の端末の字を上書きしない (3つの保存先)
// (2) 届く前の字・送れなかった時・食い違い・読めない時に、書いた字が消えたように見えない
// (3) 保存先を読むのは、読書ノートの在る本を開いた時の1回だけ
// 画面のクラス (js/screens/book-detail.js) を最小の取り付け先へ載せ、詳細を開く→書く→閉じるの道を通す。保存の層は本物。
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

const MEMO = 'private/books/B1__本.md';
const DEST = 'hub|https://hub.test|u1';
const DRAFT = `bookshelf_memo_draft_B1@${DEST}`;
const B1 = { asin: 'B1', title: '本', authors: '著者', acquiredTime: Date.UTC(2026, 0, 2) };
const B2 = { asin: 'B2', title: '別の本', authors: '著者', acquiredTime: Date.UTC(2026, 0, 2) };
const STORES = [['ハブ', makeHub], ['GitHub', makeGitHub], ['端末のフォルダ', makeFolder]];

beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    globalThis.ART_REMOTE_FLUSH_DEBOUNCE_MS = 10000; // js/bookshelf.js の定数
    globalThis.CONFLICT_DIALOG = { title: '両方が変わっています' };
    await import('../../js/vendor/marked.umd.js');
    await import('../../js/note-fields.js');
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui-feedback.js');
    await import('../../js/ui/vol-tail.js');
    await import('../../js/ui/book-list.js');
    await import('../../js/ui/save-status.js');
    await import('../../js/storage-adapter.js');
    await import('../../js/hub-adapter.js');
    await import('../../js/github-adapter.js');
    await import('../../js/local-fs-adapter.js');
    await import('../../js/storage.js');
    await import('../../js/publish-article-generator.js');
    await import('../../js/plugin-api.js');
    await import('../../js/ui/pending-save.js');
    await import('../../js/screens/book-detail.js');
});

function makeApp(storage, { marked: on = true } = {}) {
    const app = Object.create(globalThis.VirtualBookshelf.prototype);
    const state = { dest: DEST, ready: true };
    Object.assign(app, {
        state, storage, books: [B1, B2], syncMethod: 'hub', _startupSynced: true,
        userData: { notes: on ? { B1: { memo: '', rating: 0, hasDetailMemo: true } } : {}, bookshelves: [], settings: {}, hiddenBooks: [] },
        bookshelfManager: { resolveMemo: () => '', resolveRating: () => 0, getById: () => null, getBySlug: () => null },
        bookManager: { getAmazonUrl: () => 'https://www.amazon.co.jp/', isKindleBook: () => false, hasCoverImage: () => false, getEffectiveASIN: (b) => b.asin, acquiredTimeToDateInput: () => '', findBookByASIN: () => null },
        nav: null, router: null,
        pluginAPI: { _runDetailSections: () => [], _emit() {}, getBookMemoTemplateBody: () => '## 感想\n', renderMarkdown: window.BookshelfPluginAPI.prototype.renderMarkdown },
        _bookMemoDest: () => state.dest, _isSyncReady: () => state.ready, _syncLabel: () => '保存先', _watchSyncRecovery: vi.fn(),
        _showConflictChoiceDialog: vi.fn(async () => null),
        saveUserData: async () => {}, _syncRightPane() {}, _closeOverlayFacesSilently() {}, _dupAsinInfo: () => new Map(), _getStarOverlay: () => false,
        _starWidgetHtml: () => '', _bindPointerReorder() {}, _noteAutoSaveTimers: new Map(),
        _overlays: () => ({ open: (el) => el.classList.add('show'), close: (id) => document.getElementById(id).classList.remove('show') }),
        _surface: () => ({ open() {}, close() {} }), _ensureEasyMDELoaded: async () => {},
        _openMdEditor: ({ textareaEl, onChange }) => ({ value(v) { if (v !== undefined) { textareaEl.value = v; if (onChange) onChange(v); } return textareaEl.value; } }),
        _mdeDestroyEditor() {}, _mdeFlushInput() {}, _mdeFlushPending() {}, _mdeValue: (ed) => ed.value(),
        _renderBookMemoTplEntry() {}, _closeBookMemoTplSheet() {}, _watchFsKeyboard: () => () => {},
        openOrCreateBookMemo: vi.fn((asin) => app._openBookMemoInAppEditor(asin, app.books.find((b) => b.asin === asin)))
    });
    return app;
}

const pane = () => document.getElementById('book-detail-pane');
const body = () => pane().querySelector('.bd-note-md')?.textContent.trim() ?? null;
const row = () => pane().querySelector('.bd-note-state').textContent.trim();
const btn = () => pane().querySelector('.memo-file-btn')?.textContent.trim() ?? null;
const press = (label) => [...pane().querySelectorAll('[data-section="long-memo"] button')].find((b) => b.textContent.trim() === label).click();
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const settle = async (app) => { await wait(1); await app._bookMemoSettled(); await wait(1); };
const show = async (app, book = B1, edit = false) => { app.showBookDetail(book, edit); await settle(app); };
const write = async (app, text) => { await app._openBookMemoInAppEditor('B1', B1); app._bookMemoEditor.value(text); };
const draft = (d) => localStorage.setItem(DRAFT, JSON.stringify({ asin: 'B1', title: '本', dest: DEST, updatedAt: 1, ...d }));
const spyReads = (app) => vi.spyOn(app.storage, 'readBookMemo');

beforeEach(() => {
    localStorage.clear(); document.body.className = '';
    document.body.innerHTML = `<div id="book-detail-pane"></div><div id="book-memo-modal" class="modal"><div id="book-memo-fs-title"></div>
        <div id="book-memo-status"></div><button id="book-memo-fs-act" hidden></button><textarea id="book-memo-textarea"></textarea></div>`;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe.each(STORES)('#1204 %s: 読むだけで食い違いの確かめを素通りさせない', (_name, make) => {
    let R; let app;
    beforeEach(async () => { R = make(); await R.seed(MEMO, '前の本文'); app = makeApp(R.device().storage); });
    // 別の端末が書き、この端末が次に読む時に新しい字が見えるまで (ハブの一覧の控えは3秒・GitHub の一覧の控えは読み直す時に捨てる)
    const other = async () => { await R.seed(MEMO, '相手の字'); await wait(4000); app.storage.adapter.forgetRemoteListing?.(); };

    it('詳細で読んだ後も、古い元からの書き込みは止まり、相手の字が残る', async () => {
        await app.storage.readBookMemo('B1', '本'); // 読書ノートを開いた
        await other();
        await show(app); expect(body()).toBe('相手の字');
        await expect(app.storage.writeBookMemo('B1', '本', '自分の字')).rejects.toSatisfy((e) => globalThis.StorageAdapter.isRemoteConflict(e));
        expect(R.text(MEMO)).toBe('相手の字');
    });

    it('記事を作るために読んだ後も、同じく止まる', async () => {
        await app.storage.readBookMemo('B1', '本');
        await other();
        const gen = new window.PublishArticleGenerator({ storage: app.storage });
        const state = { library: { books: [B1] }, notes: app.userData.notes };
        const out = await gen._resolveBlocks({ blocks: [{ type: 'book', asin: 'B1', show: { longMemo: true } }] }, state, window.PublishArticleGenerator.publishableLibMap(state), {});
        expect(out[0].bookData.detailMemo).toContain('相手の字'); // 読めている
        await expect(app.storage.writeBookMemo('B1', '本', '自分の字')).rejects.toSatisfy((e) => globalThis.StorageAdapter.isRemoteConflict(e));
        expect(R.text(MEMO)).toBe('相手の字');
    });

    it.each([['新しい一覧で', true], ['一覧の控えのまま', false]])('送れなかった字が在り、相手も変えていた (%s): 通信が戻った後に［もう一度保存］を押しても、相手の字を上書きしない', async (_l, fresh) => {
        await show(app); await write(app, '自分の字');
        const real = app.storage.writeBookMemo.bind(app.storage);
        app.storage.writeBookMemo = async () => { throw new TypeError('Failed to fetch'); };
        await app._bookMemoFsDone(); await settle(app);
        expect(body()).toBe('自分の字'); expect(row()).toBe('保存できませんでした。通信を確かめてください。もう一度保存');
        app.storage.writeBookMemo = real; if (fresh) await other(); else await R.seed(MEMO, '相手の字'); await wait(25000);
        app._bookMemoRecover(); await settle(app); await settle(app);
        const own = app._bookMemoLast.get('B1');
        expect(body()).toBe('自分の字'); expect(row()).toBe('保存できませんでした。両方が変わっています。どちらを残すか選ぶ');
        await app._bookMemoFlush(own); // 前に出た知らせの［もう一度保存］と同じ
        expect(R.text(MEMO)).toBe('相手の字');
        expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'もう一度保存' && !pane().contains(b) && !b.hidden)).toBe(false); // 知らせも選ぶ方へ替わる
    });

    it('書いて閉じる: 送っている間も送り終わった後も新しい字が出て、読み直さない', async () => {
        await show(app); expect(body()).toBe('前の本文'); expect(btn()).toBe('編集'); expect(row()).toBe('');
        await write(app, '新しい字'); const reads = spyReads(app);
        await app._bookMemoFsDone();
        expect(body()).toBe('新しい字'); expect(row()).toBe('保存中');
        await settle(app);
        expect(body()).toBe('新しい字'); expect(row()).toBe(''); expect(R.text(MEMO)).toBe('新しい字'); expect(reads).not.toHaveBeenCalled();
    });
});

describe('#1204 詳細の読書ノートに出す物', () => {
    let R; let app;
    beforeEach(async () => { R = makeHub(); await R.seed(MEMO, '---\nasin: B1\n---\n\n前の本文'); app = makeApp(R.device().storage); });

    it('印の無い本は、読まずに［読書ノートを書く］だけ', async () => {
        const a = makeApp(R.device().storage, { marked: false }); const reads = spyReads(a); R.log.length = 0;
        await show(a); await show(a, B1, true);
        expect(btn()).toBe('読書ノートを書く'); expect(body()).toBeNull(); expect(row()).toBe(''); expect(reads).not.toHaveBeenCalled(); expect(R.log).toEqual([]);
    });

    it('印の在る本は1回だけ読む。読む間もほかの節は出ていて、編集の入り切りでは読まない', async () => {
        const reads = spyReads(app); R.log.length = 0;
        app.showBookDetail(B1);
        expect(row()).toBe('読み込み中'); expect(btn()).toBeNull(); expect(pane().querySelector('[data-section="basic-info"]')).not.toBeNull();
        await settle(app); expect(body()).toBe('前の本文'); // 頭の frontmatter は出さない
        await show(app, B1, true); expect(body()).toBe('前の本文'); await show(app, B1, false); expect(body()).toBe('前の本文');
        expect(reads).toHaveBeenCalledTimes(1); expect(R.log).toEqual(['GET 200']);
        app._closeBookModalDom(); await show(app); expect(reads).toHaveBeenCalledTimes(2); // 閉じたら忘れる
    });

    it('印は在るがファイルが無い・本文が空: ［読書ノートを書く］。印は触らない', async () => {
        await R.remove(MEMO); await show(app); expect(btn()).toBe('読書ノートを書く'); expect(row()).toBe('');
        expect(app.userData.notes.B1.hasDetailMemo).toBe(true);
        await R.seed(MEMO, '---\nasin: B1\n---\n\n'); app._closeBookModalDom(); await show(app); expect(btn()).toBe('読書ノートを書く');
    });

    it('読めない: ［編集］を出さず、［もう一度読み込む］で読める。通信が戻った時も自分で読む', async () => {
        R.failNextGet = true; await show(app);
        expect(row()).toBe('読書ノートを読み込めませんでした。もう一度読み込む'); expect(btn()).toBeNull(); expect(app._watchSyncRecovery).toHaveBeenCalled();
        press('もう一度読み込む'); await settle(app); expect(body()).toBe('前の本文'); expect(row()).toBe('');
        app._closeBookModalDom(); R.failNextGet = true; await show(app); app._bookMemoRecover(); await settle(app); expect(body()).toBe('前の本文');
    });

    it('送れない: 手元の字と［もう一度保存］。押すと届く', async () => {
        await show(app); await write(app, '自分の字');
        vi.spyOn(app.storage, 'writeBookMemo').mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await app._bookMemoFsDone(); await settle(app);
        expect(body()).toBe('自分の字'); expect(btn()).toBe('編集');
        app._closeBookModalDom(); const reads = spyReads(app); await show(app); // 閉じて開き直しても同じ。届く前の字が在る間は読まない
        expect(body()).toBe('自分の字'); expect(reads).not.toHaveBeenCalled();
        press('もう一度保存'); expect(row()).toBe('保存中'); await settle(app);
        expect(row()).toBe(''); expect(body()).toBe('自分の字'); expect(R.text(MEMO)).toContain('自分の字');
    });

    it('食い違い: 手元の字と［どちらを残すか選ぶ］。押すと書く画面が開く', async () => {
        await show(app); await write(app, '自分の字'); await R.seed(MEMO, '相手の字');
        await app._bookMemoFsDone(); await settle(app);
        expect(body()).toBe('自分の字'); expect(row()).toBe('保存できませんでした。両方が変わっています。どちらを残すか選ぶ'); expect(R.text(MEMO)).toBe('相手の字');
        press('どちらを残すか選ぶ'); await settle(app);
        expect(app.openOrCreateBookMemo).toHaveBeenCalledWith('B1'); expect(app._showConflictChoiceDialog).toHaveBeenCalled();
    });

    it('読み直した後に残った書きかけ: 「未保存」→ 送り直しで届く／読めない／相手も変えていた', async () => {
        draft({ body: '書きかけ', base: window.BookshelfStorage.splitFrontmatter(R.text(MEMO)).body }); await show(app); expect(body()).toBe('書きかけ'); expect(row()).toBe('未保存');
        R.failNextGet = true; app._bookMemoRecoverDrafts(); await settle(app);
        expect(body()).toBe('書きかけ'); expect(row()).toBe('保存できませんでした。通信を確かめてください。もう一度保存');
        press('もう一度保存'); await settle(app); expect(row()).toBe(''); expect(body()).toBe('書きかけ'); expect(R.text(MEMO)).toContain('書きかけ');
        draft({ body: '次の書きかけ', base: '古い元' }); app._detailMemoSync(); app._bookMemoRecoverDrafts(); await settle(app);
        expect(body()).toBe('次の書きかけ'); expect(row()).toContain('どちらを残すか選ぶ'); expect(R.text(MEMO)).not.toContain('次の書きかけ');
    });

    it('空にして閉じる: 届くまで「保存中」、届いたら［読書ノートを書く］だけ', async () => {
        await show(app); await write(app, ''); await app._bookMemoFsDone();
        expect(btn()).toBe('読書ノートを書く'); expect(row()).toBe('保存中'); await settle(app);
        expect(btn()).toBe('読書ノートを書く'); expect(row()).toBe(''); expect(app.userData.notes.B1.hasDetailMemo).toBeFalsy();
    });

    it('変えずに閉じる: 書く画面が読んだ新しい中身を、詳細にも出す', async () => {
        await show(app); await R.seed(MEMO, '相手が後で書いた字'); await wait(4000);
        await app._openBookMemoInAppEditor('B1', B1); await app._bookMemoFsDone(); await settle(app); expect(body()).toBe('相手が後で書いた字');
    });

    it('起動の途中: 「読み込み中」で待ち、つながったら読む。つながらないまま終わったら読めなかったと出す', async () => {
        app.state.ready = false; app._startupSynced = false; const reads = spyReads(app);
        await show(app); expect(row()).toBe('読み込み中'); expect(reads).not.toHaveBeenCalled();
        app._startupSynced = true; app._detailMemoSync(); expect(row()).toContain('もう一度読み込む');
        app.state.ready = true; app._detailMemoRecover(); await settle(app); expect(body()).toBe('前の本文');
    });

    it('遅れて着いた読みを捨てる: 別の本へ移った・書いて閉じた・保存先を替えた', async () => {
        const late = []; vi.spyOn(app.storage, 'readBookMemo').mockImplementation((_a, _t, h) => (h && h.peek ? new Promise((r) => late.push(r)) : Promise.resolve('前の本文')));
        app.showBookDetail(B1); app.showBookDetail(B2); late[0]('B1 の古い字'); await settle(app); expect(body()).toBeNull(); expect(btn()).toBe('読書ノートを書く');
        app.showBookDetail(B1); await write(app, '新しい字'); await app._bookMemoFsDone(); await settle(app); late[1]('B1 の古い字'); await settle(app); expect(body()).toBe('新しい字');
        app._detailMemoSync({ reread: true }); app.state.dest = 'hub|https://hub.test|u2'; late[2]('前の保存先の字'); await settle(app);
        expect(body()).toBeNull(); expect(row()).toBe('読み込み中'); late[3]('新しい保存先の字'); await settle(app); expect(body()).toBe('新しい保存先の字');
    });

    it('全体の読み直しの後は読み直す。間は今の中身を出しておき、失敗しても消さない', async () => {
        await show(app); await R.seed(MEMO, '相手の字'); app._detailMemoSync({ reread: true }); expect(body()).toBe('前の本文'); await settle(app); expect(body()).toBe('相手の字');
        R.failNextGet = true; app._detailMemoSync({ reread: true }); await settle(app); expect(body()).toBe('相手の字'); expect(row()).toBe('');
    });

    it('Markdown を整えて出し、生の HTML は字のまま出す', async () => {
        await R.seed(MEMO, '# 題\n\n- 一つ目\n\n<img src=x onerror="window.__ran=1"><script>window.__ran=1</script>\n\n| a | b |\n|---|---|\n| 1 | 2 |');
        await show(app); const md = pane().querySelector('.bd-note-md');
        expect(md.classList.contains('md-body')).toBe(true); expect(md.querySelector('h1').textContent).toBe('題'); expect(md.querySelector('li')).not.toBeNull(); expect(md.querySelector('table')).not.toBeNull();
        expect(md.querySelector('img, script')).toBeNull(); expect(md.textContent).toContain('<img src=x'); expect(window.__ran).toBeUndefined();
    });
});
