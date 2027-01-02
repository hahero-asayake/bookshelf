// イシュー#1173: 読書ノートを自動で保存する。打った字は、まず端末の書きかけ (localStorage) に残し、間をおいて保存先へ送る。
// 別の端末が同じ読書ノートを変えていた時は、自動の保存・端末の書きかけを開いた時・閉じた時・読み直した後の送り直しの
// どれでも、選ばない限り保存先へ書かない (両方の字が残る)。ハブ・GitHub・端末のフォルダの3つで同じ場合を回す。
// 画面のクラス (js/screens/book-detail.js) を最小の取り付け先へ載せ、開く→打つ→時間を進める／閉じるの道を通す。保存の層は本物。
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

const MEMO = 'private/books/B1__本.md';
const DRAFT = 'bookshelf_memo_draft_';
const DEST = 'hub|https://hub.test|u1';
const book = () => ({ asin: 'B1', title: '本', authors: '著者' });

beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    globalThis.ART_REMOTE_FLUSH_DEBOUNCE_MS = 10000; // js/bookshelf.js の定数 (記事と同じ物を使う)
    globalThis.CONFLICT_DIALOG = { exported: '', overwriteFailed: '' };
    await import('../../js/note-fields.js');
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui-feedback.js');
    await import('../../js/ui/save-status.js');
    globalThis.CONFLICT_DIALOG = { title: '両方が変わっています' }; globalThis.ART_REVERT_NONE = '変えた所はありません'; // js/bookshelf.js・article-editor.js の定数
    await import('../../js/storage-adapter.js');
    await import('../../js/hub-adapter.js');
    await import('../../js/github-adapter.js');
    await import('../../js/local-fs-adapter.js');
    await import('../../js/storage.js');
    await import('../../js/screens/book-detail.js');
});

function mountDom() {
    document.body.innerHTML = `<div id="book-detail-pane"></div><div id="book-memo-modal" class="modal">
        <div id="book-memo-fs-title"></div><div id="book-memo-status"></div><button id="book-memo-fs-act" hidden></button><textarea id="book-memo-textarea"></textarea></div>`;
}

function makeApp(storage, { dest = DEST, books = [book()] } = {}) {
    const app = Object.create(globalThis.VirtualBookshelf.prototype);
    Object.assign(app, {
        userData: { notes: {}, bookshelves: [], settings: {} }, books, storage, saves: 0,
        pluginAPI: { getBookMemoTemplateBody: () => '## 感想\n' },
        saveUserData: async () => { app.saves++; },
        _bookMemoDest: () => dest,
        _syncLabel: () => '保存先',
        _showConflictChoiceDialog: vi.fn(async () => null), // 箱を選ばずに閉じる
        _overlays: () => ({ open: (el) => el.classList.add('show'), close: (id) => document.getElementById(id).classList.remove('show') }),
        _surface: () => ({ open() {}, close() {} }),
        _ensureEasyMDELoaded: async () => {},
        _openMdEditor: ({ textareaEl, onChange }) => ({ value(v) { if (v !== undefined) { textareaEl.value = v; if (onChange) onChange(v); } return textareaEl.value; } }),
        _mdeDestroyEditor() {}, _mdeFlushInput() {}, _mdeFlushPending() {}, _mdeValue: (ed) => ed.value(),
        _renderBookMemoTplEntry() {}, _closeBookMemoTplSheet() {}, _watchFsKeyboard: () => () => {}, _applyDetailMemoEverywhere() {}
    });
    return app;
}

const open = (app, b = app.books[0]) => app._openBookMemoInAppEditor(b.asin, b);
const type = (app, text) => app._bookMemoEditor.value(text);
const wait = (ms) => vi.advanceTimersByTimeAsync(ms);
const close = async (app) => { const closed = await app._bookMemoFsDone(); await app._bookMemoSettled(); return closed; };
const drafts = () => Object.keys(localStorage).filter((k) => k.startsWith(DRAFT)).map((k) => JSON.parse(localStorage.getItem(k)));
const putDraft = (d) => localStorage.setItem(`${DRAFT}${d.asin}@${d.dest}`, JSON.stringify({ title: '本', updatedAt: 1, baseKind: 'delivered', wasNew: false, ...d }));
const puts = (R) => R.log.filter((l) => /^(PUT|PATCH)/.test(l) && !/ 4\d\d/.test(l)).length;

const STORES = [['ハブ', makeHub], ['GitHub', makeGitHub], ['端末のフォルダ', makeFolder]];

describe.each(STORES)('#1173 %s: 読書ノートの自動の保存', (_name, make) => {
    let R; let app;
    beforeEach(() => {
        localStorage.clear(); mountDom(); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
        R = make(); app = makeApp(R.device().storage);
    });
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

    it('K1・K2・K5: 打つとすぐ端末に残り、10秒後に1回だけ保存先へ届いて書きかけが消える。印の保存は1回だけ', async () => {
        await R.seed(MEMO, '前の本文'); await open(app);
        type(app, '前の本文\nAの行');
        expect(drafts()).toMatchObject([{ asin: 'B1', body: '前の本文\nAの行', base: '前の本文', dest: DEST }]);
        await wait(9000); expect(R.text(MEMO)).toBe('前の本文');
        await wait(1500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('前の本文\nAの行'); expect(drafts()).toEqual([]);
        type(app, '前の本文\nAの行\n2行目'); await wait(10500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('前の本文\nAの行\n2行目');
        expect(app.saves).toBe(1); expect(app.userData.notes.B1.hasDetailMemo).toBe(true);
        expect(await close(app)).toBe(true); expect(puts(R)).toBe(2); // K4: 届いた後に閉じても送らない
    });

    it('(a) K7: 自動の保存の時に相手が変えていたら書かない。打ち続けても箱は出ず、両方の字が残る', async () => {
        await R.seed(MEMO, '前の本文'); await open(app);
        type(app, 'Aの本文'); await R.seed(MEMO, 'Bの本文');
        await wait(10500); await app._bookMemoSettled();
        type(app, 'Aの本文を直した'); await wait(30000); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Bの本文'); expect(app._bookMemoEditor.value()).toBe('Aの本文を直した');
        expect(drafts()).toMatchObject([{ body: 'Aの本文を直した', base: '前の本文' }]);
        expect(app._showConflictChoiceDialog).not.toHaveBeenCalled();
        expect(await close(app)).toBe(true); // 閉じる時に1回だけ箱。選ばずに閉じたら、書きかけを残して閉じる
        expect(app._showConflictChoiceDialog).toHaveBeenCalledTimes(1);
        expect(R.text(MEMO)).toBe('Bの本文'); expect(drafts()).toMatchObject([{ body: 'Aの本文を直した' }]);
    });

    it('(b) K8: 端末の書きかけが在り相手も変えていた時は、開いても書かない (書きかけを本文に入れ、箱を1回)', async () => {
        await R.seed(MEMO, 'Bの本文'); putDraft({ asin: 'B1', dest: DEST, body: 'Aの書きかけ', base: '前の本文' });
        await open(app); await wait(30000); await app._bookMemoSettled();
        expect(app._bookMemoEditor.value()).toBe('Aの書きかけ'); expect(R.text(MEMO)).toBe('Bの本文');
        expect(drafts()).toMatchObject([{ body: 'Aの書きかけ' }]); expect(app._showConflictChoiceDialog).toHaveBeenCalledTimes(1);
    });

    it('K8: 書きかけが在り保存先が前のままなら、書きかけを本文に入れて送る。保存先と同じ書きかけは消すだけ', async () => {
        await R.seed(MEMO, '前の本文'); putDraft({ asin: 'B1', dest: DEST, body: 'Aの書きかけ', base: '前の本文' });
        await open(app); expect(app._bookMemoEditor.value()).toBe('Aの書きかけ');
        await wait(10500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Aの書きかけ'); expect(drafts()).toEqual([]);
        await close(app); putDraft({ asin: 'B1', dest: DEST, body: 'Aの書きかけ', base: '前の本文' });
        const n = puts(R); await open(app); await wait(10500); await app._bookMemoSettled();
        expect(drafts()).toEqual([]); expect(puts(R)).toBe(n);
    });

    it('(c) 閉じた時に相手が変えていたら書かない', async () => {
        await R.seed(MEMO, '前の本文'); await open(app);
        type(app, 'Aの本文'); await R.seed(MEMO, 'Bの本文');
        expect(await close(app)).toBe(true);
        expect(R.text(MEMO)).toBe('Bの本文'); expect(drafts()).toMatchObject([{ body: 'Aの本文', base: '前の本文' }]);
    });

    it('(h) 無かった読書ノートを書いている間に相手が作っていたら、自動の保存でも閉じた時でも書かない', async () => {
        await open(app); type(app, 'Aの本文'); await R.seed(MEMO, 'Bが先に作った');
        await wait(10500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Bが先に作った'); expect(drafts()).toMatchObject([{ body: 'Aの本文', base: null }]);
        expect(await close(app)).toBe(true);
        expect(R.text(MEMO)).toBe('Bが先に作った'); expect(drafts()).toMatchObject([{ body: 'Aの本文' }]);
        expect(app.userData.notes.B1?.hasDetailMemo).toBeFalsy();
    });

    it('K2: 閉じた時は10秒を待たずに送る', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        expect(await close(app)).toBe(true);
        expect(R.text(MEMO)).toBe('Aの本文'); expect(drafts()).toEqual([]);
    });

    it('(d) 1字も変えずに閉じたら、ファイルも印も書きかけも出来ない', async () => {
        await open(app); expect(app._bookMemoEditor.value()).toContain('感想');
        await wait(30000); expect(await close(app)).toBe(true);
        expect(R.text(MEMO)).toBeUndefined(); expect(app.userData.notes.B1?.hasDetailMemo).toBeFalsy();
        expect(app.saves).toBe(0); expect(drafts()).toEqual([]); expect(puts(R)).toBe(0);
    });

    it('(e) K5: 空にして閉じたら、空の本文を書いて印が外れる。次に開くとテンプレートから始まる', async () => {
        await R.seed(MEMO, '前の本文'); app.userData.notes.B1 = { memo: '', rating: 0, hasDetailMemo: true };
        await open(app); type(app, ''); expect(await close(app)).toBe(true);
        expect(R.text(MEMO).trim()).toBe(''); expect(app.userData.notes.B1.hasDetailMemo).toBeFalsy(); expect(app.saves).toBe(1);
        await open(app); expect(app._bookMemoEditor.value()).toContain('感想');
    });

    it('(f) K9: 読み直した後の送り直しは、先に保存先を読む。相手が変えていたら送らず、前のままなら送る', async () => {
        await R.seed(MEMO, 'Bの本文'); putDraft({ asin: 'B1', dest: DEST, body: 'Aの書きかけ', base: '前の本文' });
        await app._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toBe('Bの本文'); expect(drafts()).toMatchObject([{ body: 'Aの書きかけ' }]);
        await R.seed(MEMO, '前の本文'); const fresh = makeApp(R.device().storage);
        await fresh._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toBe('Aの書きかけ'); expect(drafts()).toEqual([]); expect(fresh.userData.notes.B1.hasDetailMemo).toBe(true);
    });

    it('(g) K3: 送信の途中で閉じて別の本を開いても、後から開いた方に触らない', async () => {
        app.books.push({ asin: 'B2', title: '別の本' });
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const real = app.storage.writeBookMemo.bind(app.storage); let release; const gate = new Promise((r) => { release = r; });
        app.storage.writeBookMemo = async (...a) => { await gate; return real(...a); };
        expect(await app._bookMemoFsDone()).toBe(true); // 送信の終わりを待たずに閉じる
        await open(app, app.books[1]); type(app, '別の本の本文');
        release(); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Aの本文'); expect(app._bookMemoEditor.value()).toBe('別の本の本文');
        expect(app._bookMemoEditorContext.asin).toBe('B2'); expect(drafts()).toMatchObject([{ asin: 'B2', body: '別の本の本文' }]);
    });

    it('②1: 別の保存先の書きかけは、開いても送り直しでも使わず、消しもしない', async () => {
        putDraft({ asin: 'B1', dest: 'hub|https://hub.test|u9', body: '前の人の書きかけ', base: null, wasNew: true });
        await app._bookMemoRecoverDrafts();
        await open(app); expect(app._bookMemoEditor.value()).not.toContain('前の人');
        type(app, '今の人の本文'); await close(app);
        expect(R.text(MEMO)).toContain('今の人の本文'); expect(R.text(MEMO)).not.toContain('前の人');
        expect(drafts()).toMatchObject([{ dest: 'hub|https://hub.test|u9', body: '前の人の書きかけ' }]);
    });

    it('②2: 送り直しは、今エディタで開いている本を飛ばす', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        await app._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toBe('前の本文'); expect(drafts()).toMatchObject([{ body: 'Aの本文' }]);
    });

    it('②3・K2: 送っている間に打った字が在る時は書きかけを残し、終わった後にもう1回送る', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const real = app.storage.writeBookMemo.bind(app.storage); let release; const gate = new Promise((r) => { release = r; });
        let first = true; app.storage.writeBookMemo = async (...a) => { if (first) { first = false; await gate; } return real(...a); };
        await wait(10500); type(app, 'Aの本文＋送信中に打った字'); release();
        await vi.advanceTimersByTimeAsync(0); await Promise.resolve();
        expect(drafts()).toMatchObject([{ body: 'Aの本文＋送信中に打った字' }]);
        await wait(10500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Aの本文＋送信中に打った字'); expect(drafts()).toEqual([]);
    });

    it('②4: 送り直しのファイル名は本の今の題で決める。蔵書に無い本の書きかけは送らずに残す', async () => {
        putDraft({ asin: 'B1', dest: DEST, title: '古い題', body: 'Aの書きかけ', base: null, wasNew: true });
        putDraft({ asin: 'B9', dest: DEST, title: '消えた本', body: '残す字', base: null, wasNew: true });
        await app._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toContain('Aの書きかけ'); expect(R.text('private/books/B1__古い題.md')).toBeUndefined();
        expect(drafts()).toMatchObject([{ asin: 'B9', body: '残す字' }]);
    });

    it('②5: 端末に書けない時も、打てて、保存先への自動の保存は止まらない', async () => {
        await R.seed(MEMO, '前の本文'); await open(app);
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
        type(app, 'Aの'); type(app, 'Aの本文');
        expect([...document.querySelectorAll('.toast-message')].map((t) => t.textContent)).toEqual(['書きかけをこの端末に残せませんでした。']); // 黙らせない・1回だけ
        await wait(10500); await app._bookMemoSettled(); spy.mockRestore();
        expect(app._bookMemoEditor.value()).toBe('Aの本文'); expect(R.text(MEMO)).toBe('Aの本文');
        expect(app._bookMemoDraftFailed).toBe(true);
    });

    it('②6: 別のタブで書いている途中の書きかけ (新しい物) は、起動の後の送り直しが送らない', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'タブ2で書いている途中');
        const tab1 = makeApp(R.device().storage);
        await tab1._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toBe('前の本文');
        await wait(10500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('タブ2で書いている途中'); expect(drafts()).toEqual([]);
    });

    it('K6: 通信などで失敗したら書きかけを残し、送り直しで届く', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const real = app.storage.writeBookMemo.bind(app.storage); let fail = true;
        app.storage.writeBookMemo = async (...a) => { if (fail) throw new TypeError('Failed to fetch'); return real(...a); };
        await wait(10500); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('前の本文'); expect(drafts()).toMatchObject([{ body: 'Aの本文' }]);
        expect(document.getElementById('book-memo-status').textContent).not.toContain('Failed to fetch');
        fail = false; await app._bookMemoRetry(); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Aの本文'); expect(drafts()).toEqual([]);
    });

    const status = () => document.getElementById('book-memo-status').textContent;
    const act = () => { const b = document.getElementById('book-memo-fs-act'); return b.hidden ? null : b.textContent; };
    const toasts = () => [...document.querySelectorAll('.toast:not(.toast-out)')].map((t) => t.querySelector('.toast-message').textContent);

    it('状態の字: 打つと「保存中」、届いてから「保存済み」。失敗と食い違いは、押す所が出たままになる', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); expect(status()).toBe('保存済み');
        type(app, 'Aの本文'); expect(status()).toBe('保存中');
        await wait(10500); await app._bookMemoSettled(); expect(status()).toBe('保存済み'); expect(act()).toBe(null);
        const real = app.storage.writeBookMemo.bind(app.storage); let fail = true;
        app.storage.writeBookMemo = async (...a) => { if (fail) throw new TypeError('Failed to fetch'); return real(...a); };
        type(app, 'Aの本文2'); await wait(10500); await app._bookMemoSettled();
        expect([status(), act()]).toEqual(['保存できませんでした', 'もう一度保存']);
        fail = false; await R.seed(MEMO, 'Bの本文'); await app._bookMemoRetry();
        expect([status(), act()]).toEqual(['未保存', 'どちらを残すか選ぶ']);
        type(app, 'Aの本文3'); await wait(30000); // 止まったまま打ち続けても、字も押す所も残る
        expect([status(), act()]).toEqual(['未保存', 'どちらを残すか選ぶ']); expect(R.text(MEMO)).toBe('Bの本文');
    });

    it('開いた時の中身に戻す: 保存先も元に戻る。開いた時に無かった物は、空にした時と同じ (印が外れる)', async () => {
        vi.spyOn(window, 'confirmDialog').mockResolvedValue(true);
        await R.seed(MEMO, '前の本文'); await open(app);
        await app._bookMemoRevert(); expect(window.confirmDialog).not.toHaveBeenCalled(); // 1字も変えていない時は箱を出さない
        type(app, 'Aの本文'); await wait(10500); await app._bookMemoSettled(); expect(R.text(MEMO)).toBe('Aの本文');
        await app._bookMemoRevert(); expect(app._bookMemoEditor.value()).toBe('前の本文');
        await wait(10500); await app._bookMemoSettled(); expect(R.text(MEMO)).toBe('前の本文'); await close(app);

        app.books.push({ asin: 'B2', title: '新しい本' }); await open(app, app.books[1]);
        const first = app._bookMemoEditor.value(); const P2 = MEMO.replace('B1', 'B2').replace(/__.*\.md$/, '__新しい本.md');
        type(app, '書いた'); await wait(10500); await app._bookMemoSettled();
        expect(R.text(P2)).toContain('書いた'); expect(app.userData.notes.B2.hasDetailMemo).toBe(true);
        await app._bookMemoRevert(); expect(app._bookMemoEditor.value()).toBe(first); expect(drafts()).toMatchObject([{ asin: 'B2', body: '' }]);
        await close(app);
        expect(R.text(P2)).not.toContain('書いた'); expect(R.text(P2)).not.toContain('感想');
        expect(app.userData.notes.B2.hasDetailMemo).toBeFalsy(); expect(drafts()).toEqual([]);
    });

    it('閉じた後に送信が失敗したら、閉じるまで残す知らせと［もう一度保存］が出て、押すと届く', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const real = app.storage.writeBookMemo.bind(app.storage); let fail = true;
        app.storage.writeBookMemo = async (...a) => { if (fail) throw new TypeError('Failed to fetch'); return real(...a); };
        expect(await close(app)).toBe(true); await wait(60000);
        expect(toasts()).toEqual(['保存できませんでした。通信を確かめてください。']); expect(drafts()).toMatchObject([{ body: 'Aの本文' }]);
        fail = false; document.querySelector('.toast-action').click(); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Aの本文'); expect(toasts()).toEqual([]); expect(drafts()).toEqual([]);
    });

    // ===== 閉じた後・端末に書けない時 (保存先や題が替わっても、字を別の所へ送らない・消さない) =====
    const MOVES = 'virtualBookshelf_pendingShelfDeletes'; // js/storage.js の、読書ノートの移動・削除の待ち
    const failWrites = () => { const real = app.storage.writeBookMemo.bind(app.storage); const f = { on: true }; app.storage.writeBookMemo = async (...a) => { if (f.on) throw new TypeError('Failed to fetch'); return real(...a); }; return f; };
    const noDevice = () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
    const toastButtons = () => [...document.querySelectorAll('.toast:not(.toast-out) button')].map((b) => b.textContent.trim() || b.title);
    const pressToast = async () => { document.querySelector('.toast:not(.toast-out) .toast-action').click(); await wait(0); await app._bookMemoSettled(); };

    it('閉じた後1: 失敗の知らせが残る間に保存先が替わったら、［もう一度保存］でも送らず、書きかけを残す。元の保存先で開き直すと届く', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const f = failWrites(); await close(app); f.on = false;
        app._bookMemoDest = () => 'hub|https://hub.test|u9';
        await pressToast();
        expect(R.text(MEMO)).toBe('前の本文'); expect(drafts()).toMatchObject([{ dest: DEST, body: 'Aの本文' }]);
        expect(toasts()).toEqual(['保存先が変わったため、保存できませんでした。']); // 黙って終わらない
        expect(toastButtons()).toEqual(['閉じる']); // 押しても同じ失敗になる［もう一度保存］は出さない
        app._bookMemoDest = () => DEST; await open(app); expect(app._bookMemoEditor.value()).toBe('Aの本文'); await close(app); // 元の保存先に戻して開き直せば届く
        expect(R.text(MEMO)).toBe('Aの本文'); expect(drafts()).toEqual([]); expect(toasts()).toEqual([]);
    });

    it('閉じた後1: 送る前の読み込みの間に保存先が替わった時も書かない。送り直し (K9) は1件ごとに見る', async () => {
        await open(app); type(app, 'Aの本文'); // 無かった読書ノート＝送る前にもう一度読む
        let dest = DEST; app._bookMemoDest = () => dest;
        const read = app.storage.readBookMemo.bind(app.storage);
        app.storage.readBookMemo = async (...a) => { const r = await read(...a); dest = 'hub|https://hub.test|u9'; return r; };
        await close(app); expect(R.text(MEMO)).toBeUndefined(); expect(drafts()).toMatchObject([{ body: 'Aの本文' }]);
        dest = DEST; app.books.push({ asin: 'B2', title: '別の本' });
        putDraft({ asin: 'B1', dest: DEST, body: 'Aの本文', base: null }); putDraft({ asin: 'B2', dest: DEST, body: '2冊目', base: null });
        await app._bookMemoRecoverDrafts();
        expect(puts(R)).toBe(0); expect(drafts()).toHaveLength(2);
    });

    it('閉じた後2: 知らせが残る間に題を直し、移動も済んでいたら、［もう一度保存］は今の題のファイルへ書く', async () => {
        const NEW = 'private/books/B1__直した題.md';
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const f = failWrites(); await close(app); f.on = false;
        app.books[0].title = '直した題'; await R.seed(NEW, '前の本文'); await R.remove(MEMO);
        await pressToast();
        expect(R.text(NEW)).toBe('Aの本文'); expect(R.text(MEMO)).toBeUndefined(); expect(drafts()).toEqual([]);
    });

    it('閉じた後2: 直した題のファイルを相手が変えていたら書かない。蔵書に無い本は送らずに残す', async () => {
        const NEW = 'private/books/B1__直した題.md';
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの本文');
        const f = failWrites(); await close(app); f.on = false;
        app.books[0].title = '直した題'; await R.seed(NEW, 'Bの本文'); await R.remove(MEMO);
        await pressToast();
        expect(R.text(NEW)).toBe('Bの本文'); expect(R.text(MEMO)).toBeUndefined(); expect(drafts()).toMatchObject([{ body: 'Aの本文' }]);
        localStorage.clear(); await R.seed(NEW, '前の本文'); await open(app); type(app, 'Aの本文2');
        f.on = true; await close(app); f.on = false; app.books.length = 0;
        await pressToast();
        expect(R.text(NEW)).toBe('前の本文'); expect(drafts()).toMatchObject([{ body: 'Aの本文2' }]);
        expect(toasts()).toEqual(['蔵書に無い本のため、保存できませんでした。']); expect(toastButtons()).toEqual(['閉じる']);
    });

    it.each([['知らせの［どちらを残すか選ぶ］', true], ['普通のボタン', false]])('端末に書けない3: 食い違いで止まったまま閉じても、%sで開き直すと書いた字が残っている', async (_n, byToast) => {
        await R.seed(MEMO, '前の本文'); await open(app); noDevice();
        type(app, 'Aの本文'); await R.seed(MEMO, 'Bの本文'); await close(app);
        expect(drafts()).toEqual([]); expect(toasts().at(-1)).toContain('両方が変わっています');
        app.openOrCreateBookMemo = () => open(app);
        if (byToast) { [...document.querySelectorAll('.toast:not(.toast-out) .toast-action')].at(-1).click(); await wait(0); await wait(0); } else await open(app);
        await vi.waitFor(() => expect(app._bookMemoEditor?.value()).toBe('Aの本文'));
        expect(R.text(MEMO)).toBe('Bの本文'); expect(app._showConflictChoiceDialog).toHaveBeenCalledTimes(1);
        await close(app); await open(app); // もう一度選ばずに閉じて開いても同じ
        expect(app._bookMemoEditor.value()).toBe('Aの本文'); await wait(30000); await app._bookMemoSettled(); expect(R.text(MEMO)).toBe('Bの本文');
    });

    it('端末に書けない3: 通信の失敗で届かないまま閉じた時も、開き直すと字が残り、送れる。空にした新しい読書ノートはテンプレートから', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); noDevice(); type(app, 'Aの本文');
        const f = failWrites(); await close(app); f.on = false;
        await open(app); expect(app._bookMemoEditor.value()).toBe('Aの本文');
        await wait(10500); await app._bookMemoSettled(); expect(R.text(MEMO)).toBe('Aの本文');
        await close(app); app.books.push({ asin: 'B2', title: '別の本' }); await open(app, app.books[1]); type(app, ''); await close(app);
        await open(app, app.books[1]); expect(app._bookMemoEditor.value()).toContain('感想');
    });

    it('端末に書けない: 途中から書けなくなった時、端末に残った古い書きかけが、届いた新しい字を後から上書きしない', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの途中');
        const set = Storage.prototype.setItem; // 大きい書きかけだけ書けず、端末には古い写しだけが残る形
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) { if (JSON.parse(v).body === 'Aの途中から最後まで') throw new DOMException('quota', 'QuotaExceededError'); return set.call(this, k, v); });
        type(app, 'Aの途中から最後まで'); await close(app); spy.mockRestore(); expect(R.text(MEMO)).toBe('Aの途中から最後まで');
        const next = makeApp(R.device().storage); await wait(60000); await next._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toBe('Aの途中から最後まで'); expect(drafts()).toEqual([]);
    });

    it('端末に書けない: 新しい字が届かずに残っている間は、端末の古い写しを送り直さず、知らせも消さない', async () => {
        await R.seed(MEMO, '前の本文'); await open(app); type(app, 'Aの途中'); const spy = noDevice(); type(app, 'Aの途中から最後まで');
        const f = failWrites(); await close(app); spy.mockRestore(); f.on = false;
        await wait(60000); await app._bookMemoRecoverDrafts();
        expect(R.text(MEMO)).toBe('前の本文'); expect(toasts().at(-1)).toContain('通信を確かめて');
        [...document.querySelectorAll('.toast:not(.toast-out) .toast-action')].at(-1).click(); await wait(0); await app._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Aの途中から最後まで'); expect(drafts()).toEqual([]);
    });

    it('食い違いで止まった書きかけを、選ばずに閉じた後も、開き直し・送り直しで相手の字へ上書きしない', async () => {
        await R.seed(MEMO, 'Bの本文'); putDraft({ asin: 'B1', dest: DEST, body: 'Aの書きかけ', base: '前の本文' });
        await open(app); type(app, 'Aの書きかけの続き'); await close(app);
        const next = makeApp(R.device().storage); await wait(60000); await next._bookMemoRecoverDrafts(); expect(R.text(MEMO)).toBe('Bの本文');
        await open(next); await wait(10500); await next._bookMemoSettled();
        expect(R.text(MEMO)).toBe('Bの本文'); expect(next._bookMemoEditor.value()).toBe('Aの書きかけの続き'); expect(next._showConflictChoiceDialog).toHaveBeenCalledTimes(1);
    });

    // 題を変えた後の移動 (#594・#1176) と、空の本文を書く K5 の組。まとめ保存の側 (js/bookshelf.js) と同じ順で、記録・移動・書き込みを本物で通す
    const syncMoves = async (between = async () => {}) => {
        const ops = await app.storage.takeBookMemoOps(app.books.map((b) => app.storage.bookMemoPath(b.asin, b.title)), {
            openPath: app._bookMemoEditorContext ? app.storage.bookMemoPath(app._bookMemoEditorContext.asin, app._bookMemoEditorContext.title) : null });
        await between();
        const held = app._bookMemoHoldMoves ? app._bookMemoHoldMoves(ops) : ops;
        if (held.entries.length) await app.storage.syncBatch(held.entries, { message: 'x' });
        app.storage.clearBookMemoOps(held.records);
    };
    describe.each([['frontmatter 無し (空にすると0文字)', '古い中身'], ['frontmatter 有り', '---\ntitle: 本\n---\n古い中身']])('#1176 題を変えた直後に空にする・%s', (_f, text) => {
        const NEW = 'private/books/B1__新しい題.md';
        const rename = async () => {
            await R.seed(MEMO, text); app.userData.notes.B1 = { memo: '', rating: 0, hasDetailMemo: true };
            app.storage.queueBookMemoMove(MEMO, NEW); app.books[0].title = '新しい題';
            await open(app); expect(app._bookMemoEditor.value()).toBe('古い中身'); type(app, '');
        };
        const expectEmpty = async () => {
            await syncMoves(); await syncMoves();
            expect(R.text(NEW)).toBeDefined(); expect(R.text(NEW)).not.toContain('古い中身'); expect(R.text(MEMO)).toBeUndefined();
            expect(JSON.parse(localStorage.getItem(MOVES) || '[]')).toEqual([]);
            await open(app); expect(app._bookMemoEditor.value()).not.toContain('古い中身');
        };
        it('保存が済んでから移動する', async () => { await rename(); await close(app); await expectEmpty(); });
        it('閉じた後の送信の途中に、まとめ保存の移動が走る', async () => {
            await rename(); await app._bookMemoFsDone(); await Promise.all([syncMoves(), app._bookMemoSettled()]); await expectEmpty();
        });
        it('移動の中身を読んだ後に、空の本文の送信が終わる', async () => {
            await rename(); app._bookMemoEditorContext = null; await syncMoves(() => close(app)); await expectEmpty();
        });
    });

    // 題を変えて書き、まとめ保存の前に題を元へ戻す (#1198)。記録の列ごとの場合は book-memo-rename-back-1198.test.js。ここは読書ノートの保存の2つの道から通す
    describe.each([['frontmatter 無し', '古い中身'], ['frontmatter 有り', '---\ntitle: 本\n---\n古い中身']])('#1198 題を変えて書き、まとめ保存の前に題を戻す・%s', (_f, text) => {
        const NEW = 'private/books/B1__新しい題.md';
        const rename = (from, to, title) => { app.storage.queueBookMemoMove(from, to); app.books[0].title = title; };
        const expectShown = async (want) => {
            await syncMoves(); await syncMoves();
            expect(R.text(MEMO)).toContain(want); expect(R.text(MEMO)).not.toContain('古い中身'); expect(R.text(NEW)).toBeUndefined();
            expect(JSON.parse(localStorage.getItem(MOVES) || '[]')).toEqual([]);
            await open(app); if (want) expect(app._bookMemoEditor.value()).toBe(want); expect(app._bookMemoEditor.value()).not.toContain('古い中身');
        };
        beforeEach(async () => { await R.seed(MEMO, text); app.userData.notes.B1 = { memo: '', rating: 0, hasDetailMemo: true }; rename(MEMO, NEW, '新しい題'); });
        it.each([['書いた字', '新しい字'], ['空', '']])('開いて打って閉じた時 (%s)', async (_n, want) => {
            await open(app); expect(app._bookMemoEditor.value()).toBe('古い中身'); type(app, want); await close(app);
            rename(NEW, MEMO, '本'); await expectShown(want);
        });
        it('起動の後の送り直しで届いた時', async () => {
            putDraft({ asin: 'B1', dest: DEST, title: '新しい題', body: '新しい字', base: '古い中身' });
            await app._bookMemoRecoverDrafts(); expect(R.text(NEW)).toContain('新しい字');
            rename(NEW, MEMO, '本'); await expectShown('新しい字');
        });
        it('開いている間に題がまた替わり、送る前に読み直して届いた時', async () => {
            const THIRD = 'private/books/B1__別の題.md';
            await open(app); type(app, '新しい字'); rename(NEW, THIRD, '別の題');
            // 本文は同じで、全文だけが替わっている。GitHub は開いている間は相手の変更を読み直さないので、この形にならない
            if (_name !== 'GitHub') await R.seed(MEMO, '---\ntitle: 本\nupdated: 後\n---\n古い中身');
            await close(app); expect(R.text(THIRD)).toContain('新しい字');
            rename(THIRD, MEMO, '本'); await expectShown('新しい字'); expect(R.text(THIRD)).toBeUndefined();
        });
        it.each([['この端末の内容で上書き', 'local', '自分の字'], ['保存先の内容を読み込んで続きを書く', 'remote', '相手の字の続き']])('食い違いの箱で選んだ後に届いた時 (%s)', async (_n, choice, want) => {
            await R.remove(MEMO); app = makeApp(R.device().storage); app.books[0].title = '新しい題';
            await open(app); type(app, '自分の字'); await R.seed(MEMO, text.replace('古い中身', '相手の字'));
            await wait(10500); await app._bookMemoSettled(); expect(R.text(NEW)).toBeUndefined(); // 食い違いで止まっている
            app._showConflictChoiceDialog = vi.fn(async () => choice);
            if (choice === 'remote') { await app._bookMemoRetry(); expect(app._bookMemoEditor.value()).toBe('相手の字'); type(app, want); }
            await close(app); expect(app._showConflictChoiceDialog).toHaveBeenCalledTimes(1); expect(R.text(NEW)).toContain(want);
            rename(NEW, MEMO, '本'); await expectShown(want);
            if (choice === 'local') expect(R.text(MEMO)).not.toContain('相手の字');
        });
    });
});
