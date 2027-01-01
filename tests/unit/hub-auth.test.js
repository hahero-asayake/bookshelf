// HubAuth: /session 交換・使用量再取得・切断の検証 (ADR-032/033)
// fetch をモックし、設定 (bookshelf_sync.hub) への保存とエラー分岐を確認する。
import { describe, it, expect, beforeEach, vi } from 'vitest';

// この環境の jsdom は localStorage 実体を持たないため、インメモリ shim を注入 (import 前)。
const __lsStore = new Map();
const __ls = {
    getItem: (k) => (__lsStore.has(k) ? __lsStore.get(k) : null),
    setItem: (k, v) => { __lsStore.set(k, String(v)); },
    removeItem: (k) => { __lsStore.delete(k); },
    clear: () => { __lsStore.clear(); }
};
try { Object.defineProperty(globalThis, 'localStorage', { value: __ls, configurable: true, writable: true }); } catch (_) { globalThis.localStorage = __ls; }
if (typeof window !== 'undefined') {
    try { Object.defineProperty(window, 'localStorage', { value: __ls, configurable: true, writable: true }); } catch (_) {}
}

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/sync-config.js');
await import('../../js/hub-auth.js');
const { HubAuth, SyncConfigManager, HubStorageAdapter, HubAuthError } = globalThis;

function jsonRes(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
    SyncConfigManager.clear();  // bookshelf_sync キーを削除 (localStorage.clear はjsdom実装差で使わない)
    globalThis.fetch = vi.fn();
});

describe('_exchange (/session)', () => {
    it('ID トークンを /session に渡し、key/siteId/plan/quota/used を設定に保存', async () => {
        globalThis.fetch.mockResolvedValueOnce(jsonRes({
            key: 'hk_abc', uid: 'u1', siteId: 'sid-1', email: 'a@b.co',
            plan: 'free', quotaBytes: 104857600, usedBytes: 2048,
            apiBase: 'https://hub.asayake.org', publicBase: 'https://hub.asayake.org/public/sid-1/',
            username: 'taro-books', bookshelfBase: 'https://bookshelf.asayake.org/taro-books/'
        }));
        const hub = await HubAuth._exchange('idtok');
        // POST /session に idToken を渡している
        const [url, init] = globalThis.fetch.mock.calls[0];
        expect(url).toMatch(/\/session$/);
        expect(JSON.parse(init.body)).toEqual({ idToken: 'idtok' });
        // 方式と、本文が JSON であることのヘッダー (イシュー#701・テスト監査 #690 の8番)
        expect(init.method).toBe('POST');
        expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        // 設定へ保存
        expect(hub.key).toBe('hk_abc');
        expect(hub.siteId).toBe('sid-1');
        expect(hub.plan).toBe('free');
        expect(hub.quotaBytes).toBe(104857600);
        expect(hub.usedBytes).toBe(2048);
        const saved = SyncConfigManager.load().hub;
        expect(saved.key).toBe('hk_abc');
        expect(saved.publicBase).toBe('https://hub.asayake.org/public/sid-1/');
        // S6 (ADR-076): username/bookshelfBase も設定に保存される
        expect(saved.username).toBe('taro-books');
        expect(saved.bookshelfBase).toBe('https://bookshelf.asayake.org/taro-books/');
        // buildAdapter('hub') が HubStorageAdapter を返す
        const adapter = SyncConfigManager.buildAdapter({ method: 'hub', hub: saved });
        expect(adapter).toBeInstanceOf(HubStorageAdapter);
        expect(HubAuth.isConnected()).toBe(true);
    });

    it('username 未設定 (移行未了) なら null で保存される (旧 publicBase のまま公開できる段階移行)', async () => {
        globalThis.fetch.mockResolvedValueOnce(jsonRes({
            key: 'hk_abc', uid: 'u1', siteId: 'sid-1', email: 'a@b.co',
            plan: 'free', quotaBytes: 104857600, usedBytes: 0,
            apiBase: 'https://hub.asayake.org', publicBase: 'https://hub.asayake.org/public/sid-1/'
            // username/bookshelfBase を含まない (Worker が null 相当を返すケース)
        }));
        const hub = await HubAuth._exchange('idtok');
        expect(hub.username).toBeNull();
        expect(hub.bookshelfBase).toBeNull();
    });

    it('非 2xx は例外', async () => {
        globalThis.fetch.mockResolvedValueOnce(new Response('aud mismatch', { status: 401 }));
        await expect(HubAuth._exchange('bad')).rejects.toThrow(/^ログインできませんでした。時間をおいて、もう一度お試しください。$/);
    });
});

describe('setUsername (/username, S6・ADR-076)', () => {
    it('成功: 設定に username/bookshelfBase を保存して返す', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x' } });
        globalThis.fetch.mockResolvedValueOnce(jsonRes({ username: 'taro-books', bookshelfBase: 'https://bookshelf.asayake.org/taro-books/' }));
        const result = await HubAuth.setUsername('taro-books');
        const [url, init] = globalThis.fetch.mock.calls[0];
        expect(url).toMatch(/\/username$/);
        expect(init.headers.Authorization).toBe('Bearer hk_x');
        expect(JSON.parse(init.body)).toEqual({ username: 'taro-books' });
        expect(result.username).toBe('taro-books');
        expect(SyncConfigManager.load().hub.bookshelfBase).toBe('https://bookshelf.asayake.org/taro-books/');
    });

    it('未接続なら fetch せず例外', async () => {
        await expect(HubAuth.setUsername('taro')).rejects.toThrow(/ログインが要ります/);
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('409 (他人取得済み) は分かりやすいメッセージで例外', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x' } });
        globalThis.fetch.mockResolvedValueOnce(new Response('taken', { status: 409 }));
        await expect(HubAuth.setUsername('taken')).rejects.toThrow(/既に使われています/);
    });

    it('400 (形式/予約語) は分かりやすいメッセージで例外', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x' } });
        globalThis.fetch.mockResolvedValueOnce(new Response('bad', { status: 400 }));
        await expect(HubAuth.setUsername('ab')).rejects.toThrow(/使えません/);
    });

    it('401 は HubAuthError', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x' } });
        globalThis.fetch.mockResolvedValueOnce(new Response('no', { status: 401 }));
        await expect(HubAuth.setUsername('taro')).rejects.toBeInstanceOf(HubAuthError);
    });
});

describe('refreshUsage (/usage)', () => {
    it('使用量を再取得して plan/quota/used を更新', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x', plan: 'free', quotaBytes: 1, usedBytes: 0 } });
        globalThis.fetch.mockResolvedValueOnce(jsonRes({
            plan: 'plus', quotaBytes: 3221225472, usedBytes: 5000, siteId: 'sid-2', publicBase: 'https://hub.asayake.org/public/sid-2/',
            username: 'taro-books', bookshelfBase: 'https://bookshelf.asayake.org/taro-books/'
        }));
        const hub = await HubAuth.refreshUsage();
        // Bearer ヘッダを載せている
        const [url, init] = globalThis.fetch.mock.calls[0];
        expect(url).toMatch(/\/usage$/);
        expect(init.headers.Authorization).toBe('Bearer hk_x');
        expect(hub.plan).toBe('plus');
        expect(hub.quotaBytes).toBe(3221225472);
        expect(hub.usedBytes).toBe(5000);
        // S6 (ADR-076): username 状態も再取得のたびに追従する
        expect(hub.username).toBe('taro-books');
        expect(hub.bookshelfBase).toBe('https://bookshelf.asayake.org/taro-books/');
        expect(SyncConfigManager.load().hub.plan).toBe('plus');
    });

    it('未接続なら null (fetch しない)', async () => {
        expect(await HubAuth.refreshUsage()).toBeNull();
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('401 は HubAuthError', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x' } });
        globalThis.fetch.mockResolvedValueOnce(new Response('no', { status: 401 }));
        await expect(HubAuth.refreshUsage()).rejects.toBeInstanceOf(HubAuthError);
    });
});

describe('disconnect', () => {
    it('hub 設定をクリアする (username/bookshelfBase も含む)', async () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: { apiBase: 'https://hub.asayake.org', key: 'hk_x', plan: 'plus', username: 'taro-books', bookshelfBase: 'https://bookshelf.asayake.org/taro-books/' } });
        HubAuth.disconnect();
        const hub = SyncConfigManager.load().hub;
        expect(hub.key).toBe('');
        expect(hub.apiBase).toBe('');
        expect(hub.plan).toBe('free');
        expect(hub.username).toBeNull();
        expect(hub.bookshelfBase).toBeNull();
        expect(HubAuth.isConnected()).toBe(false);
    });
});

// イシュー#1137: 一覧に出すのは公開待ちだけ。閲覧数は読まない
describe('fetchArticleStates (公開待ち・非公開の記事を読む)', () => {
    const login = () => SyncConfigManager.save({ hub: { key: 'hk_1', apiBase: 'https://hub.example' } });
    it('公開待ちと非公開を publicId で返す。運営が止めた記事は公開待ちに数えない', async () => {
        login();
        globalThis.fetch.mockResolvedValueOnce(jsonRes({
            gate: { name: false, username: true, missing: ['name'] },
            articles: [
                { publicId: 'w1', state: 'pending', moderated: false, views: 9 },
                { publicId: 'w2', state: 'pending', moderated: true },
                { publicId: 'p1', state: 'published', moderated: false },
                { publicId: 'v1', state: 'private', moderated: false },
                { state: 'pending' }, null,
            ],
        }));
        expect(await HubAuth.fetchArticleStates()).toEqual({ waiting: new Set(['w1']), priv: new Set(['v1']), missing: ['name'] });
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        const [url, init] = globalThis.fetch.mock.calls[0];
        expect(url).toBe('https://hub.example/publish/articles');
        expect(init.headers).toEqual({ Authorization: 'Bearer hk_1' });
    });
    it('読めない時 (未接続・口が無い・認証切れ・通信の失敗・形が違う) は null', async () => {
        expect(await HubAuth.fetchArticleStates()).toBeNull();
        expect(globalThis.fetch).not.toHaveBeenCalled();
        login();
        for (const status of [404, 401, 500]) {
            globalThis.fetch.mockResolvedValueOnce(jsonRes({ error: 'x' }, status));
            expect(await HubAuth.fetchArticleStates()).toBeNull();
        }
        globalThis.fetch.mockRejectedValueOnce(new TypeError('offline'));
        expect(await HubAuth.fetchArticleStates()).toBeNull();
        globalThis.fetch.mockResolvedValueOnce(jsonRes({ ok: true }));
        expect(await HubAuth.fetchArticleStates()).toBeNull();
    });
});

describe('fetchPublicName (管理画面で決めた名前)', () => {
    it('名前・未設定 (空)・読めない時 (null) を分ける', async () => {
        SyncConfigManager.save({ hub: { key: 'hk_1', apiBase: 'https://hub.example' } });
        globalThis.fetch.mockResolvedValueOnce(jsonRes({ name: 'さくら' })).mockResolvedValueOnce(jsonRes({ name: '' })).mockResolvedValueOnce(jsonRes({}, 500));
        expect(await HubAuth.fetchPublicName()).toBe('さくら');
        expect(globalThis.fetch.mock.calls[0][0]).toBe('https://hub.example/me/settings');
        expect(await HubAuth.fetchPublicName()).toBe('');
        expect(await HubAuth.fetchPublicName()).toBeNull();
    });
});
