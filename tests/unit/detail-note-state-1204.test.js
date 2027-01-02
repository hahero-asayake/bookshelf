// イシュー#1204: 本の詳細のひとことの状態の行。「保存済み」は保存先へ送り終わってから出し、次に打つまで残す。
// 送れない時は、わけと次の手を出す (英語の原文は出さない)。打つ→予約→手元へ書く→送る の道を通す (送る所だけ作り物)。
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

let conflict = null, moved = false;
beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    globalThis.SyncConfigManager = { conflict: () => conflict, pageMoved: () => moved };
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui/pending-save.js');
    await import('../../js/screens/book-detail.js');
});

const NETWORK = '保存できませんでした。通信を確かめてください。もう一度保存';
const el = () => document.querySelector('.save-note-status');
const text = () => el().textContent.trim();
const act = () => el().querySelector('[data-status-action]')?.dataset.statusAction ?? null;
const wait = (ms) => vi.advanceTimersByTimeAsync(ms);

function makeApp({ target = true } = {}) {
    const app = Object.create(globalThis.VirtualBookshelf.prototype);
    const notes = {};
    Object.assign(app, {
        _syncOkSeq: 3, view: target ? { value: '保存済み 5:20', ok: true } : null,
        bookshelfManager: { resolveMemo: (a) => notes[a] || '' },
        notes, flushSync: async () => {},
        _syncStateView: () => app.view,
        saveNote: vi.fn(async (a, v) => { notes[a] = v; if (target) app._pendingSync = true; }),
        // 送信1回 (js/bookshelf.js _runPendingSync と同じ順)
        start() { app._pendingSync = false; app._syncInProgress = true; app._renderDetailNoteState(); },
        end(fail = null) {
            if (fail) { app._syncError = true; app._syncFail = fail; } else { app._syncOkSeq += 1; app._syncError = false; app._syncFail = null; }
            app._syncInProgress = false; app._renderDetailNoteState();
        }
    });
    return app;
}
const type = async (app, v) => { app._scheduleNoteAutoSave('B1', v, document); await wait(300); };

beforeEach(() => {
    vi.useFakeTimers(); conflict = null; moved = false;
    document.body.innerHTML = '<div id="book-detail-pane"><div class="save-note-status" data-asin="B1" data-scope="all"></div></div>';
    window.OnlineWatcher = { isOnline: () => true };
});
afterEach(() => { vi.useRealTimers(); delete window.OnlineWatcher; });

describe('#1204 ひとことの保存の状態', () => {
    it('打つと「保存中」、送り終わってから「保存済み」。時間がたっても、★など別の保存が走っても残る', async () => {
        const app = makeApp();
        app._renderDetailNoteState();
        expect(text()).toBe('');
        app._scheduleNoteAutoSave('B1', 'あ', document);
        expect(text()).toBe('保存中');
        await wait(300);
        expect(text()).toBe('保存中'); // 端末に書けただけでは「保存済み」と言わない
        app.start(); expect(text()).toBe('保存中');
        app.end(); expect(text()).toBe('保存済み');
        await wait(5000); expect(text()).toBe('保存済み');
        app._pendingSync = true; app._renderDetailNoteState(); expect(text()).toBe('保存済み'); // 別の保存
        app.start(); app.end({ kind: 'network', retryable: true, phase: 'final' });
        expect(text()).toBe('保存済み');
        app._scheduleNoteAutoSave('B1', 'あい', document); expect(text()).toBe('保存中');
    });

    it('前の送信が走っている間に打った分は、その送信が終わっても「保存済み」にしない', async () => {
        const app = makeApp();
        app.start();
        await type(app, 'あ');
        app._syncOkSeq += 1; app._syncInProgress = false; app._renderDetailNoteState(); // 前の分が届いた (打った分は待っている)
        expect(text()).toBe('保存中');
        app.start(); app.end({ kind: 'network', retryable: true, phase: 'final' });
        expect(text()).toBe(NETWORK);
    });

    it('通信の失敗: 1回目の自動の送り直しを待つ間は「保存中」、その後は［もう一度保存］。送れたら「保存済み」', async () => {
        const app = makeApp();
        await type(app, 'あ');
        app.start(); app.end({ kind: 'network', retryable: true, phase: 'quiet' });
        expect(text()).toBe('保存中');
        window.OnlineWatcher.isOnline = () => false; app._renderDetailNoteState();
        expect(text()).toBe(NETWORK); // 電波なしと分かっていれば待たない
        window.OnlineWatcher.isOnline = () => true;
        app.start(); app.end({ kind: 'network', retryable: true, phase: 'retrying' });
        expect([text(), act()]).toEqual([NETWORK, 'retry-sync']);
        app.start(); app.end();
        expect(text()).toBe('保存済み');
    });

    it('通信以外の失敗と、止めている間', async () => {
        const app = makeApp();
        await type(app, 'あ');
        app.start(); app.end({ kind: 'auth', retryable: false, phase: 'final', message: 'token expired' });
        expect([text(), act()]).toEqual(['保存できませんでした。', null]);
        conflict = { dest: 'x' }; app._renderDetailNoteState();
        expect([text(), act()]).toEqual(['保存できませんでした。使用するデータを選択', 'resolve-hold']);
        conflict = null; app.notes.B1 = '相手の字'; app._renderDetailNoteState();
        expect(text()).toBe(''); // 保存先の字を選んだ
    });

    it('手元へ書く所で失敗しても、英語の原文を出さない', async () => {
        const app = makeApp();
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        app.saveNote = async (a, v) => { app.notes[a] = v; throw new Error('QuotaExceededError'); };
        await type(app, 'あ');
        expect(text()).toBe('保存できませんでした。');
        err.mockRestore();
    });

    it('保存先が未設定: 端末に書けたら「保存済み」、書けなければ「保存できませんでした。」', async () => {
        const app = makeApp({ target: false });
        await type(app, 'あ');
        expect(text()).toBe('保存済み');
        app._deviceSaveFailed = true;
        await type(app, 'あい');
        expect(text()).toBe('保存できませんでした。');
    });

    it('別のタブで保存先が替わったページ (どこにも書かない・イシュー#1166): 「保存済み」とも「保存中」とも言わない', async () => {
        for (const target of [true, false]) {
            const app = makeApp({ target });
            app.saveNote = async (a, v) => { app.notes[a] = v; };
            moved = true;
            await type(app, 'あ');
            expect(text()).toBe('保存できませんでした。');
        }
    });
});
