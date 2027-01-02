// イシュー#983: Kindle の受信待ち (蔵書・ハイライト共用) の控えと、届いたハイライトの振り分け。
// 経路を通す形: 本物の js/screens/import.js を、偽の VirtualBookshelf に取り付けて、
// openNotebookForHighlights / openAmazonForBookmarklet → ポーリング (fetch の模擬) → 受け取り手、の順で流す。
// 保存先が GitHub の時の replaceAll → BookshelfStorage.syncBatch → GitHubAdapter.commitBatch も通す。
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

const HUB = 'https://hub.example.test';
const KEY = 'bookshelf.kindleRelay.v1';
const MIN = 60 * 1000;

let toasts = [];
beforeAll(async () => {
    globalThis.VirtualBookshelf = class {};
    globalThis.toast = (m, o) => { toasts.push([m, (o && o.type) || '']); };
    globalThis.SyncConfigManager = { load: () => ({ hub: { apiBase: HUB } }), pageMoved: () => false };
    await import('../../js/storage-adapter.js');
    await import('../../js/github-adapter.js');
    await import('../../js/storage.js');
    await import('../../js/highlights-store.js');
    await import('../../js/screens/import.js');
});

// 中継の模擬: id ごとに置いた物を GET で1回だけ返す (ハブと同じ1回限り)。fail の間は 503
function fakeHub() {
    const box = new Map();
    const hub = { box, gets: 0, fail: false };
    globalThis.fetch = vi.fn(async (url) => {
        hub.gets++;
        if (hub.fail) return { ok: false, status: 503, json: async () => ({}) };
        const id = String(url).split('/').pop();
        const items = box.has(id) ? box.get(id) : null;
        box.delete(id);
        return { ok: true, status: 200, json: async () => ({ items }) };
    });
    return hub;
}

function makeApp() {
    const app = new globalThis.VirtualBookshelf();
    app.userData = { settings: {} };
    app.calls = [];
    app.showImportModal = function () { app.calls.push(['modal']); this._pickUpKindleRelay(); };
    app.showBookSelectionForImport = (items, src) => app.calls.push(['books', items.length, src]);
    app._renderHighlightsLane = () => {};
    app.highlights = { info: async () => null };
    app.storage = {};
    app._isSyncReady = () => true;
    // 受け取り手 (ハイライト) は記録だけ取る。振り分けは別の試験で本物を通す
    app._showHighlightsConfirm = async (items) => { app.calls.push(['hl', items.length]); app.showImportModal(); };
    return app;
}

const rec = () => JSON.parse(sessionStorage.getItem(KEY) || 'null');
const ids = () => rec() && rec().id;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T04:00:00Z'));
    sessionStorage.clear();
    toasts = [];
    document.body.innerHTML = '<div id="import-relay-status" hidden><span data-relay-waiting><span data-relay-wait-text>待っています。</span></span></div>';
    globalThis.open = vi.fn(() => ({}));
    let n = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-00000000000${++n}`);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('受信待ちの控え (sessionStorage bookshelf.kindleRelay.v1)', () => {
    it('開く→waiting・届く→idle(delivered)・受け取り手へ1回渡す', async () => {
        const hub = fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        expect(rec()).toMatchObject({ kind: 'highlights', apiBase: HUB, state: 'waiting' });
        hub.box.set(ids(), [{ asin: 'B000000001', items: [{ text: 'a' }] }]);
        await vi.advanceTimersByTimeAsync(3000);
        expect(app.calls.filter((c) => c[0] === 'hl')).toEqual([['hl', 1]]);
        expect(rec()).toMatchObject({ state: 'idle', delivered: true });
        expect(app._kindleImportInFlight).toBe(false);
        // 受け取り手の showImportModal は拾いに行っても、届いた控えは読まない
        expect(hub.gets).toBe(1);
    });

    it('「待機をやめる」→idle (届いていない)', () => {
        fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        app._cancelKindleImportWait();
        expect(rec()).toMatchObject({ state: 'idle' });
        expect(rec().delivered).toBeUndefined();
        expect(app._kindleImportInFlight).toBe(false);
    });

    it('15分→idle と打ち切りの知らせ', async () => {
        fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        await vi.advanceTimersByTimeAsync(15 * MIN + 1);
        expect(rec()).toMatchObject({ state: 'idle' });
        expect(toasts.some(([m]) => m.includes('15分たっても届きませんでした'))).toBe(true);
        expect(app._kindleImportInFlight).toBe(false);
    });

    it('新しく開いたら置き換える (古い id は読まない)', async () => {
        const hub = fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        const first = ids();
        app._cancelKindleImportWait();
        app.openAmazonForBookmarklet();
        expect(rec()).toMatchObject({ kind: 'books', state: 'waiting' });
        expect(ids()).not.toBe(first);
        hub.box.set(first, [{ asin: 'B000000001', items: [] }]);
        await vi.advanceTimersByTimeAsync(3000);
        expect(hub.box.has(first)).toBe(true);
        expect(app.calls).toEqual([]);
    });

    it('再読み込みの後: waiting かつ15分以内なら同じ id で続け、残りで打ち切る', async () => {
        const hub = fakeHub();
        sessionStorage.setItem(KEY, JSON.stringify({ id: 'x-1', apiBase: HUB, kind: 'highlights', openedAt: Date.now() - 5 * MIN, state: 'waiting' }));
        const app = makeApp();
        expect(app._resumeKindleRelayWait()).toBe(true);
        expect(app._kindleImportInFlight).toBe(true);
        expect(toasts.some(([m]) => m.includes('続けて待っています（あと10分）'))).toBe(true);
        expect(document.getElementById('import-relay-status').hidden).toBe(false);
        hub.box.set('x-1', [{ asin: 'B000000001', items: [{ text: 'a' }] }]);
        await vi.advanceTimersByTimeAsync(3000);
        expect(app.calls[0]).toEqual(['hl', 1]);
        expect(rec()).toMatchObject({ id: 'x-1', state: 'idle', delivered: true });
    });

    it('再読み込みの後: 15分を過ぎていたら idle にして待たない', () => {
        fakeHub();
        sessionStorage.setItem(KEY, JSON.stringify({ id: 'x-2', apiBase: HUB, kind: 'books', openedAt: Date.now() - 16 * MIN, state: 'waiting' }));
        const app = makeApp();
        expect(app._resumeKindleRelayWait()).toBe(false);
        expect(rec()).toMatchObject({ state: 'idle' });
        expect(app._kindleImportInFlight).toBeFalsy();
    });

    it('再開の後の opener の message も受ける (出どころと型を見る)', () => {
        fakeHub();
        sessionStorage.setItem(KEY, JSON.stringify({ id: 'x-3', apiBase: HUB, kind: 'books', openedAt: Date.now() - MIN, state: 'waiting' }));
        const app = makeApp();
        app._resumeKindleRelayWait();
        window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.example', data: { type: 'kindleBookshelfExport', ok: true, items: [{}] } }));
        expect(app.calls).toEqual([]);
        window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.amazon.co.jp', data: { type: 'kindleBookshelfExport', ok: true, items: [{}, {}] } }));
        expect(app.calls).toEqual([['modal'], ['books', 2, 'bookmarklet']]);
        expect(rec()).toMatchObject({ state: 'idle', delivered: true });
    });
});

describe('待ちが終わった後に押された分を拾う', () => {
    it('やめた後に送られた分を、取込の画面を開いた時に1回だけ読んで渡す (入れ子で二重にしない)', async () => {
        const hub = fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        app._cancelKindleImportWait();
        hub.box.set(ids(), [{ asin: 'B000000001', items: [{ text: 'a' }] }, { asin: 'B000000002', items: [{ text: 'b' }] }]);
        const before = hub.gets;
        app.showImportModal();
        await vi.advanceTimersByTimeAsync(0);
        expect(app.calls.filter((c) => c[0] === 'hl')).toEqual([['hl', 2]]);
        expect(hub.gets - before).toBe(1); // 受け取り手の showImportModal は拾いに行かない
        expect(rec()).toMatchObject({ state: 'idle', delivered: true });
        // 届いた後も、開くたびに1回読む (空なら何もしない)。押し直した分は同じ受け取り手へ渡す
        app.showImportModal();
        await vi.advanceTimersByTimeAsync(0);
        expect(hub.gets - before).toBe(2);
        expect(app.calls.filter((c) => c[0] === 'hl')).toEqual([['hl', 2]]);
        hub.box.set(ids(), [{ asin: 'B000000003', items: [{ text: 'c' }] }]);
        app.showImportModal();
        await vi.advanceTimersByTimeAsync(0);
        expect(hub.gets - before).toBe(3); // 開いた分の1回だけ (受け取り手の showImportModal は拾わない)
        expect(app.calls.filter((c) => c[0] === 'hl')).toEqual([['hl', 2], ['hl', 1]]);
    });

    it('蔵書: 15分で止まった後に送られた分を、タブへ戻った時の呼び出しで一覧へ渡す', async () => {
        const hub = fakeHub();
        const app = makeApp();
        app.openAmazonForBookmarklet();
        await vi.advanceTimersByTimeAsync(15 * MIN + 1);
        hub.box.set(ids(), [{}, {}, {}]);
        expect(await app._pickUpKindleRelay()).toBe(true);
        expect(app.calls).toEqual([['modal'], ['books', 3, 'relay']]);
    });

    it('まだ届いていなければ何もしない・1時間を過ぎた控えは捨てる', async () => {
        const hub = fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        app._cancelKindleImportWait();
        expect(await app._pickUpKindleRelay()).toBe(false);
        expect(rec()).toMatchObject({ state: 'idle' });
        vi.setSystemTime(Date.now() + 61 * MIN);
        const before = hub.gets;
        expect(await app._pickUpKindleRelay()).toBe(false);
        expect(hub.gets).toBe(before);
        expect(rec()).toBeNull();
    });
});

describe('飲んでいた失敗を見せる', () => {
    it('5回続けて読めないと待ちの文を「ハブにつながりません」に替え、通ったら戻す', async () => {
        const hub = fakeHub();
        const app = makeApp();
        app.openNotebookForHighlights();
        const text = () => document.querySelector('[data-relay-wait-text]').textContent;
        const waiting = text();
        hub.fail = true;
        await vi.advanceTimersByTimeAsync(3000 * 4);
        expect(text()).toBe(waiting);
        await vi.advanceTimersByTimeAsync(3000);
        expect(text()).toContain('サーバーにつながりません。');
        hub.fail = false;
        await vi.advanceTimersByTimeAsync(3000);
        expect(text()).toBe(waiting);
        expect(app._kindleImportInFlight).toBe(true);
    });
});

describe('届いたハイライトの振り分け (ASIN が英数10桁でない本を外す)', () => {
    function realConfirmApp() {
        const app = makeApp();
        delete app._showHighlightsConfirm; // prototype の本物を使う
        document.body.innerHTML += '<div id="hl-import-confirm" hidden><div id="hl-import-confirm-text"></div><button id="hl-import-apply"></button></div><div id="hl-import-result"></div>';
        Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function () {}; // jsdom に無い
        return app;
    }

    it('個人の文書などを外し、外した冊数を確認の文に1行で出す。書く物は validate を通る', async () => {
        fakeHub();
        const app = realConfirmApp();
        await app._showHighlightsConfirm([
            { asin: 'B000000001', title: '本', items: [{ text: 'a' }] },
            { asin: 'PDOC-xyz-12345', title: '個人の文書', items: [{ text: 'b' }] },
            { asin: 'B0000002', title: '短い', items: [{ text: 'c' }] }
        ]);
        expect(Object.keys(app._pendingHighlights)).toEqual(['B000000001']);
        const text = document.getElementById('hl-import-confirm-text').textContent;
        expect(text).toContain('1冊・1件のハイライトを取り込みます。');
        expect(text).toContain('ASIN の無い本（2冊）は取り込みません。');
        expect(() => globalThis.HighlightsStore.validate({ version: 1, importedAt: new Date().toISOString(), books: app._pendingHighlights })).not.toThrow();
    });

    it('全部が外れた時は「見つかりませんでした」で、確認を出さない', async () => {
        fakeHub();
        const app = realConfirmApp();
        await app._showHighlightsConfirm([{ asin: 'PDOC-1', items: [{ text: 'a' }] }]);
        expect(app._pendingHighlights).toBeUndefined();
        expect(toasts.some(([m]) => m === 'ハイライトのある本が見つかりませんでした。')).toBe(true);
        expect(document.getElementById('hl-import-confirm').hidden).toBe(true);
    });
});

describe('保存先が GitHub の時: replaceAll → syncBatch → commitBatch に private/highlights.json が入る', () => {
    it('GitHubAdapter.commitBatch へ1回で highlights.json を渡す', async () => {
        vi.useRealTimers();
        const { GitHubAdapter, BookshelfStorage, HighlightsStore } = globalThis;
        const adapter = new GitHubAdapter({ token: 't', owner: 'o', repo: 'r', branch: 'main', basePath: 'data' });
        const batches = [];
        // beginBatch・addBatchEntry は本物。GitHub へ送る直前 (commitBatch) で、溜まった物を写して止める
        adapter.commitBatch = vi.fn(async function (msg) { batches.push({ changes: this._batch.slice(), msg }); this._batch = null; return null; });
        adapter.readText = async () => null; // 取り込む前の読み直し (イシュー#1162)。まだ取り込んでいない保存先
        const storage = new BookshelfStorage(adapter);
        const store = new HighlightsStore({ getStorage: () => storage, isReady: () => true, onUpdated: () => {} });
        await store.replaceAll({ books: { B000000001: { title: '本', author: '', items: [{ text: 'a' }] } }, source: 'kindle-notebook' });
        expect(adapter.commitBatch).toHaveBeenCalledTimes(1);
        expect(batches[0].msg).toBe('chore: Kindle のハイライトを取り込む');
        const paths = batches[0].changes.map((c) => c.path);
        expect(paths).toContain('private/highlights.json');
        const ch = batches[0].changes.find((c) => c.path === 'private/highlights.json');
        const body = JSON.parse(ch.content);
        expect(body.books.B000000001.items[0].text).toBe('a');
    });
});
