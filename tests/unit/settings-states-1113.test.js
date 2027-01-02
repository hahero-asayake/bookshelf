// @vitest-environment jsdom
// 設定の画面の、状態で変わる所 (イシュー#1113)。
// - 「エラー情報を運営に送信」: 見せ方はオン＝送る。保存する値は '1'＝送らない のまま (前の版で「送らない」にした人が、送る側に変わらない)
// - 「保存状態」: 一覧の2段目と行は同じ1か所 (_syncStateView) から描く
// - 「保存先」の行: 未ログイン・ログイン中・別の保存先を使用中 で、出る行が1つだけになる
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

const KEY = 'bookshelf_errReportOff';

beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui-feedback.js');
    await import('../../js/sync-config.js');
    await import('../../js/sync-failure.js');
    await import('../../js/screens/settings.js');
});

const newApp = (props = {}) => Object.assign(Object.create(globalThis.VirtualBookshelf.prototype), props);

describe('エラー情報を運営に送信', () => {
    let app, cb;
    // 画面を描き直して開いた時と同じ (欄は新しい DOM・保存した値はそのまま)
    const open = () => {
        document.body.innerHTML = '<input type="checkbox" role="switch" id="setting-err-report-on">';
        cb = document.getElementById('setting-err-report-on');
        app._setupErrReportSwitch();
    };
    // アプリの js の中で起きたエラーを1つ出し、運営へ送った回数を返す
    const sentAfterError = () => {
        localStorage.removeItem('bookshelf_errReport_v1'); // 1日1回の控え
        const before = fetch.mock.calls.length;
        const ev = new ErrorEvent('error', { message: 'x', error: new TypeError('x'), filename: new URL('js/a.js', document.baseURI).href });
        Object.defineProperty(ev, 'target', { value: window, configurable: true }); // jsdom は window で出した時の target を入れない
        window.dispatchEvent(ev);
        return fetch.mock.calls.length - before;
    };
    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('bookshelf.flag.errReport', '1'); // 本番以外でも送る (テスト用の印)
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })));
        app = newApp();
    });
    afterEach(() => vi.unstubAllGlobals());

    it('前の版で「送らない」にした端末: オフに見え、開いて閉じても値はそのまま・送らない', () => {
        localStorage.setItem(KEY, '1');
        open();
        expect(cb.checked).toBe(false);
        open(); // もう一度開く
        expect(cb.checked).toBe(false);
        expect(localStorage.getItem(KEY)).toBe('1');
        expect(sentAfterError()).toBe(0);
    });

    it('何も決めていない端末: オンに見え、開いただけでは値を書かない・送る', () => {
        open();
        expect(cb.checked).toBe(true);
        expect(localStorage.getItem(KEY)).toBeNull();
        expect(sentAfterError()).toBe(1);
    });

    it('オンにすると印が消えて送り、オフにすると \'1\' になって送らない', () => {
        localStorage.setItem(KEY, '1');
        open();
        cb.click();
        expect(cb.checked).toBe(true);
        expect(localStorage.getItem(KEY)).toBeNull();
        expect(sentAfterError()).toBe(1);
        cb.click();
        expect(localStorage.getItem(KEY)).toBe('1');
        expect(sentAfterError()).toBe(0);
    });
});

describe('保存状態 (_syncStateView)', () => {
    const at = new Date(2026, 11, 31, 5, 20).getTime();
    const failed = (error, method, phase = 'final') => newApp({ _syncError: true, _syncFail: { ...window.SyncFailure.classify(error, method), phase }, _syncStatusBase: { kind: 'synced' }, _syncSavedAt: at });
    const named = (name) => Object.assign(new Error('x'), { name });

    it('保存先が未設定の時は出さない', () => {
        expect(newApp()._syncStateView()).toBeNull();
        expect(newApp({ _syncStatusBase: { kind: 'disconnected' } })._syncStateView()).toBeNull();
    });
    it('保存済みは時と分だけ', () => {
        expect(newApp({ _syncStatusBase: { kind: 'synced' }, _syncSavedAt: at })._syncStateView()).toMatchObject({ short: '保存済み 5:20', value: '保存済み 5:20', ok: true });
    });
    it('保存の失敗は、理由 (容量・権限など) を説明に残す', () => {
        const v = failed(new Error('x'), 'hub')._syncStateView();
        expect(v).toMatchObject({ title: '保存できませんでした', error: true, action: { id: 'retry-sync', label: '再試行' } });
        const quota = failed(named('HubQuotaError'), 'hub')._syncStateView();
        expect(quota.reason).toContain('容量がいっぱい');
        expect(quota.action).toBeNull(); // 押しても直らない種類には「再試行」を出さない
        expect(failed(named('NotAllowedError'), 'local')._syncStateView().reason).toContain('「フォルダを選択」'); // 行のボタンの名前
    });
    it('自動の再試行の途中は「保存済み」と言わない', () => {
        for (const phase of ['quiet', 'retrying']) expect(failed(new Error('x'), 'hub', phase)._syncStateView()).toMatchObject({ short: '再試行中', reason: window.SyncFailure.RETRYING_MESSAGE });
    });
    it('食い違いは「使用するデータを選択」・状態バーの「選ぶ」という字を混ぜない', () => {
        for (const reason of ['load-conflict', 'sync-conflict']) {
            const v = failed(window.SyncFailure.holdError(reason), 'hub')._syncStateView();
            expect(v).toMatchObject({ title: 'この端末のデータと保存先のデータが一致していません', action: { id: 'resolve-hold', label: '使用するデータを選択' } });
            expect(v.reason).toBeTruthy();
            expect(v.reason).not.toContain('選ぶ');
        }
    });
    it('起動時に読み込めない時は、読み直しのボタンと理由を出す', () => {
        const v = newApp({ _initLoadFailed: window.SyncFailure.loadFailure('hub'), _syncStatusBase: { kind: 'failed' } })._syncStateView();
        expect(v).toMatchObject({ title: '保存先のデータを読み込めませんでした', action: { id: 'retry-load' } });
        expect(v.reason).toContain('この端末の内容');
    });
});

describe('保存先＝Asayake アカウントの行', () => {
    const shown = () => ['hub-goto-account', 'hub-account-row', 'hub-use-row'].filter((id) => !document.getElementById(id).hidden);
    const hub = { key: 'k', apiBase: 'https://example.com', email: 'mihon@example.com' };
    const desc = () => document.getElementById('sync-method-desc').textContent;
    beforeEach(() => {
        localStorage.clear();
        document.body.innerHTML = `<select id="sync-method-select"><option value="hub"></option></select><span id="sync-method-desc"></span>
            <button id="hub-goto-account"></button><button id="hub-account-row"><span id="hub-connected-email"></span></button>
            <div id="hub-use-row"><span id="hub-use-desc"></span></div>`;
    });
    const render = (cfg) => { localStorage.setItem('bookshelf_sync', JSON.stringify(cfg)); newApp()._renderHubAuthState(); };

    it('未ログイン', () => {
        render({ method: 'hub', methodChosen: true, hub: null });
        expect(shown()).toEqual(['hub-goto-account']);
        expect(desc()).toContain('ログインが必要です');
    });
    it('ログイン中で使用中: 「ログインが必要です」を出さない', () => {
        render({ method: 'hub', methodChosen: true, hub });
        expect(shown()).toEqual(['hub-account-row']);
        expect(desc()).toBe('');
        expect(document.getElementById('hub-connected-email').textContent).toBe('mihon@example.com');
    });
    it('ログイン中で、保存先は別の所', () => {
        render({ method: 'local', methodChosen: true, hub });
        expect(shown()).toEqual(['hub-use-row']);
        expect(document.getElementById('hub-use-desc').textContent).toBe('現在の保存先は「この端末のフォルダ」です。');
    });
});
