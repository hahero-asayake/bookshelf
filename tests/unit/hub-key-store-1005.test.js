// @vitest-environment node
// 読む場のログインの鍵の置き場 (cf-worker/hub-key-store.js・イシュー#1005)。
// 片 (HUB_KEY_STORE_JS) をそのまま小さな模擬の window・document の上で流して見る:
//   開いた時の sessionStorage → localStorage の移し替え・置く・消す・ログアウト (ハブの鍵も消す)・他のタブの変化 (storage イベント)。
// 加えて cf-worker のページの script に、鍵の置き場の直書き (sessionStorage・localStorage) が残っていない事を走査する。
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { HUB_KEY_STORE_JS, HUB_KEY, HUB_ME } from '../../cf-worker/hub-key-store.js';
import { HUB_LOGIN_SCRIPT } from '../../cf-worker/top-page.js';
import { renderMeScript } from '../../cf-worker/me-page.js';
import { renderReaderActionsScript } from '../../cf-worker/reader-actions.js';
import { renderLikeScript } from '../../cf-worker/like-page.js';
import { renderReportScript } from '../../cf-worker/report-page.js';

function storage(init = {}) {
    const m = new Map(Object.entries(init));
    return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function boot({ local = {}, session = {}, fetchImpl } = {}) {
    const wl = {}, events = [], calls = [];
    const window = {
        localStorage: storage(local), sessionStorage: storage(session),
        addEventListener: (t, f) => { (wl[t] ||= []).push(f); }
    };
    const document = { dispatchEvent: (e) => { events.push({ type: e.type, detail: e.detail }); return true; } };
    class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } }
    const fetch = fetchImpl || ((url, init) => { calls.push({ url, init }); return Promise.resolve({ ok: true, status: 204 }); });
    const hubKeys = new Function('window', 'document', 'CustomEvent', 'fetch', HUB_KEY_STORE_JS + '\nreturn hubKeys;')(window, document, CustomEvent, fetch);
    const fire = (e) => (wl.storage || []).forEach((f) => f(e));
    return { hubKeys, window, events, calls, fire };
}

describe('hub-key-store の片 (#1005)', () => {
    it('鍵と me の名前は前と同じ', () => {
        expect(HUB_KEY).toBe('bookshelf.hub.bookmarksKey');
        expect(HUB_ME).toBe('bookshelf.hub.me');
    });

    it('開いた時に sessionStorage の前の鍵と me を localStorage へ移し、sessionStorage から消す (ログイン中のタブを落とさない)', () => {
        const t = boot({ session: { [HUB_KEY]: 'hk_old', [HUB_ME]: '{"username":"sakura"}' } });
        expect(t.hubKeys.key()).toBe('hk_old');
        expect(t.window.localStorage.getItem(HUB_ME)).toBe('{"username":"sakura"}');
        expect(t.hubKeys.me().username).toBe('sakura');
        expect(t.window.sessionStorage.getItem(HUB_KEY)).toBe(null);
        expect(t.window.sessionStorage.getItem(HUB_ME)).toBe(null);
    });

    it('localStorage に既に鍵が在れば、sessionStorage の古い鍵では上書きしない (消すだけ)', () => {
        const t = boot({ local: { [HUB_KEY]: 'hk_new' }, session: { [HUB_KEY]: 'hk_old' } });
        expect(t.hubKeys.key()).toBe('hk_new');
        expect(t.window.sessionStorage.getItem(HUB_KEY)).toBe(null);
    });

    it('置く・消す (setKey・put・drop) は localStorage に書く', () => {
        const t = boot();
        expect(t.hubKeys.key()).toBe('');
        t.hubKeys.setKey('hk_1'); t.hubKeys.put(HUB_ME, '{"pushSplit":true}');
        expect(t.window.localStorage.getItem(HUB_KEY)).toBe('hk_1');
        expect(t.hubKeys.me().pushSplit).toBe(true);
        t.hubKeys.drop();
        expect(t.window.localStorage.getItem(HUB_KEY)).toBe(null);
        expect(t.window.localStorage.getItem(HUB_ME)).toBe(null);
    });

    it('logout(HUB) は手元の鍵と me を消し、ハブの POST /session/logout をその鍵で呼ぶ', () => {
        const t = boot({ local: { [HUB_KEY]: 'hk_1', [HUB_ME]: '{}' } });
        t.hubKeys.logout('https://hub.example');
        expect(t.hubKeys.key()).toBe('');
        expect(t.window.localStorage.getItem(HUB_ME)).toBe(null);
        expect(t.calls).toHaveLength(1);
        expect(t.calls[0].url).toBe('https://hub.example/session/logout');
        expect(t.calls[0].init.method).toBe('POST');
        expect(t.calls[0].init.headers.Authorization).toBe('Bearer hk_1');
    });

    it('ハブの呼び出しが失敗しても手元の鍵は消える・鍵が無ければ呼ばない', async () => {
        const t = boot({ local: { [HUB_KEY]: 'hk_1' }, fetchImpl: () => Promise.reject(new Error('net')) });
        t.hubKeys.logout('https://hub.example');
        expect(t.hubKeys.key()).toBe('');
        await new Promise((r) => setTimeout(r, 0));
        const u = boot();
        u.hubKeys.logout('https://hub.example');
        expect(u.calls).toHaveLength(0);
    });

    it('他のタブで鍵を置いた・消した (storage イベント) 時は hub:session・hub:logout を detail.remote つきで知らせる', () => {
        const t = boot();
        t.fire({ key: HUB_KEY, newValue: 'hk_x' });
        t.fire({ key: HUB_KEY, newValue: null });
        t.fire({ key: HUB_ME, newValue: '{}' });     // me だけの変化は知らせない
        t.fire({ key: 'other', newValue: '1' });
        t.fire({ key: null, newValue: null });       // localStorage.clear()
        expect(t.events).toEqual([
            { type: 'hub:session', detail: { remote: true } },
            { type: 'hub:logout', detail: { remote: true } },
            { type: 'hub:logout', detail: { remote: true } }
        ]);
    });

    it('localStorage が使えない時は鍵が無い人と同じに振る舞う (例外を投げない)', () => {
        const window = { get localStorage() { throw new Error('denied'); }, get sessionStorage() { throw new Error('denied'); }, addEventListener() {} };
        const hk = new Function('window', 'document', 'CustomEvent', HUB_KEY_STORE_JS + '\nreturn hubKeys;')(window, { dispatchEvent() {} }, class {});
        expect(hk.key()).toBe('');
        expect(() => { hk.setKey('hk_1'); hk.drop(); hk.logout('https://hub.example'); }).not.toThrow();
    });

    it('1ページに script が2本在っても片は1つ (window.__hubKeys)＝storage イベントの知らせは1回', () => {
        const wl = [], events = [];
        const window = { localStorage: storage(), sessionStorage: storage(), addEventListener: (t, f) => wl.push(f) };
        const document = { dispatchEvent: (e) => events.push(e.type) };
        class CustomEvent { constructor(type) { this.type = type; } }
        const run = () => new Function('window', 'document', 'CustomEvent', HUB_KEY_STORE_JS + '\nreturn hubKeys;')(window, document, CustomEvent);
        expect(run()).toBe(run());
        wl.forEach((f) => f({ key: HUB_KEY, newValue: 'hk' }));
        expect(events).toEqual(['hub:session']);
    });
});

describe('ページの script は鍵の置き場を直に書かない (#1005)', () => {
    const scripts = {
        'top (頭)': HUB_LOGIN_SCRIPT,
        '/me.js': renderMeScript('https://hub.example'),
        '/reader-actions.js (記事の枠・#979)': renderReaderActionsScript('https://hub.example'),
        '/like.js': renderLikeScript('https://hub.example'),
        '/report.js': renderReportScript('https://hub.example')
    };
    for (const [name, js] of Object.entries(scripts)) {
        it(`${name} は片を含み、片の外に sessionStorage・localStorage が無い`, () => {
            expect(js).toContain(HUB_KEY_STORE_JS);
            expect(js.split(HUB_KEY_STORE_JS).join('')).not.toMatch(/sessionStorage|localStorage/);
            expect(() => new Function(js)).not.toThrow();
        });
    }

    it('cf-worker の *.js で sessionStorage・localStorage を書くのは hub-key-store.js だけ (注の行は除く)', () => {
        const dir = new URL('../../cf-worker/', import.meta.url);
        const hits = [];
        for (const f of readdirSync(dir)) {
            if (!f.endsWith('.js') || f === 'hub-key-store.js') continue;
            readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((l, i) => {
                if (/^\s*\/\//.test(l)) return;
                if (/sessionStorage|localStorage/.test(l)) hits.push(`${f}:${i + 1}`);
            });
        }
        expect(hits).toEqual([]);
    });
});
