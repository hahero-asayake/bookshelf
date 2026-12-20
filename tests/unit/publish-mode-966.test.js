// push の道の判定 (イシュー#966・js/publish-mode.js) のテスト。
// 本物の HubStorageAdapter を通し、fetch だけを模擬する (GET /publish/articles の 200/404/失敗)。
import { describe, it, expect, beforeEach, vi } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/publish-mode.js');
const { HubStorageAdapter, PublishMode } = globalThis;

const API = 'https://api.asayake.test';
const BODY = { autoPublish: true, gate: { name: true, username: true, missing: [] }, articles: [{ publicId: 'a1', state: 'published', moderated: false }] };

function mockArticles(handler) {
    const fn = vi.fn(async (url, init = {}) => {
        const u = new URL(url);
        const method = (init.method || 'GET').toUpperCase();
        if (method !== 'GET' || u.pathname !== '/publish/articles') throw new Error(`no mock route for ${method} ${u.pathname}`);
        return handler({ url: u, init });
    });
    globalThis.fetch = fn;
    return fn;
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

let adapter;
beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* jsdom 以外は無視 */ }
    PublishMode._resetForTest();
    adapter = new HubStorageAdapter({ apiBase: API, getKey: () => 'hk_deadbeef' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('readPublishArticles (hub-adapter)', () => {
    it('200 は ok と本文・鍵を Bearer で送る', async () => {
        const f = mockArticles(() => json(BODY));
        const r = await adapter.readPublishArticles();
        expect(r.status).toBe('ok');
        expect(r.data.articles[0].publicId).toBe('a1');
        expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer hk_deadbeef');
    });
    it('404 は off', async () => {
        mockArticles(() => json({ error: 'not found' }, 404));
        expect(await adapter.readPublishArticles()).toEqual({ status: 'off' });
    });
    it('500・401・電波なし・本文が壊れている は error (例外を投げない)', async () => {
        mockArticles(() => json({ error: 'x' }, 500));
        expect((await adapter.readPublishArticles()).status).toBe('error');
        mockArticles(() => json({ error: 'x' }, 401));
        expect((await adapter.readPublishArticles()).status).toBe('error');
        mockArticles(() => { throw new TypeError('Failed to fetch'); });
        expect((await adapter.readPublishArticles()).status).toBe('error');
        mockArticles(() => new Response('<html>', { status: 200 }));
        expect((await adapter.readPublishArticles()).status).toBe('error');
    });
});

describe('PublishMode.isPush (hub)', () => {
    it('一度も読めていなければ今の道', () => {
        expect(PublishMode.isPush('hub')).toBe(false);
        expect(PublishMode.hubArticles()).toBeNull();
    });
    it('200 で push の道・本文を控える', async () => {
        mockArticles(() => json(BODY));
        expect(await PublishMode.refreshHub(adapter)).toBe(true);
        expect(PublishMode.isPush('hub')).toBe(true);
        expect(PublishMode.hubArticles().articles).toHaveLength(1);
    });
    it('404 で今の道', async () => {
        mockArticles(() => json({ error: 'not found' }, 404));
        expect(await PublishMode.refreshHub(adapter)).toBe(false);
        expect(PublishMode.isPush('hub')).toBe(false);
    });
    it('失敗の時は前に読めた値のまま (push → 失敗 → push・今の道 → 失敗 → 今の道)', async () => {
        mockArticles(() => json(BODY));
        await PublishMode.refreshHub(adapter);
        mockArticles(() => { throw new TypeError('Failed to fetch'); });
        expect(await PublishMode.refreshHub(adapter)).toBe(true);
        expect(PublishMode.hubArticles()).not.toBeNull();

        mockArticles(() => json({ error: 'not found' }, 404));
        await PublishMode.refreshHub(adapter);
        mockArticles(() => json({ error: 'x' }, 503));
        expect(await PublishMode.refreshHub(adapter)).toBe(false);
    });
    it('一度も読めずに失敗したら今の道', async () => {
        mockArticles(() => json({ error: 'x' }, 500));
        expect(await PublishMode.refreshHub(adapter)).toBe(false);
    });
    it('切り替えが切→入に変わったら次に読んだ時から push の道 (ハブの1本で決まる)', async () => {
        mockArticles(() => json({ error: 'not found' }, 404));
        await PublishMode.refreshHub(adapter);
        expect(PublishMode.isPush('hub')).toBe(false);
        mockArticles(() => json(BODY));
        await PublishMode.refreshHub(adapter);
        expect(PublishMode.isPush('hub')).toBe(true);
    });
    it('同時に呼んでも GET は1本', async () => {
        const f = mockArticles(() => json(BODY));
        const [a, b] = await Promise.all([PublishMode.refreshHub(adapter), PublishMode.refreshHub(adapter)]);
        expect(a && b).toBe(true);
        expect(f).toHaveBeenCalledTimes(1);
    });
    it('アダプタが無い (ハブ以外) は読まずに今の判定を返す', async () => {
        expect(await PublishMode.refreshHub(null)).toBe(false);
    });
});

describe('PublishMode.isPush (github・その他)', () => {
    it('既定は GITHUB_PUSH_DEFAULT (#973 の切り替えで true)', () => {
        expect(PublishMode.GITHUB_PUSH_DEFAULT).toBe(true);
        expect(PublishMode.isPush('github')).toBe(true);
    });
    it("bookshelf.flag.pushGithub='1' で入・'0' で切", () => {
        localStorage.setItem('bookshelf.flag.pushGithub', '1');
        expect(PublishMode.isPush('github')).toBe(true);
        localStorage.setItem('bookshelf.flag.pushGithub', '0');
        expect(PublishMode.isPush('github')).toBe(false);
    });
    it('ハブの判定と GitHub の切り替えは互いに効かない', async () => {
        localStorage.setItem('bookshelf.flag.pushGithub', '1');
        expect(PublishMode.isPush('hub')).toBe(false);
        mockArticles(() => json(BODY));
        await PublishMode.refreshHub(adapter);
        localStorage.setItem('bookshelf.flag.pushGithub', '0');
        expect(PublishMode.isPush('hub')).toBe(true);
        expect(PublishMode.isPush('github')).toBe(false);
    });
    it('この端末のフォルダ・未接続は今の道', () => {
        localStorage.setItem('bookshelf.flag.pushGithub', '1');
        expect(PublishMode.isPush('local')).toBe(false);
        expect(PublishMode.isPush(undefined)).toBe(false);
    });
});
