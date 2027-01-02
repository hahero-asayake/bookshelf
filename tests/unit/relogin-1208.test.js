// ログインが切れた時と保存先の変更 (イシュー#1208・設計書24 の M-4) の、設定の書き方の純関数。
//   SyncConfigManager.saveLogin … 別の人で入ったら、同じ1回の書き込みで保存先を未設定に戻す
//   SyncConfigManager.createAdapter … アダプタの鍵は、作った時の利用者の物だけを返す
//   SyncConfigManager.destinationNoticeForVia … ［変更を適用］で決めた時の知らせ
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';

const store = new Map();
let writes = [];
const ls = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { writes.push([k, String(v)]); store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); }
};
try { Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true }); } catch (_) { globalThis.localStorage = ls; }
if (typeof window !== 'undefined') { try { Object.defineProperty(window, 'localStorage', { value: ls, configurable: true, writable: true }); } catch (_) {} }

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/sync-config.js');
const { SyncConfigManager } = globalThis;

const MARK = 'virtualBookshelf_syncBase';
const A = { apiBase: 'https://hub.example', uid: 'uid-a', key: 'hk_a', email: 'a@example.com' };
const A2 = { ...A, key: 'hk_a2' };
const B = { ...A, uid: 'uid-b', key: 'hk_b', email: 'b@example.com' };
const useHub = (hub) => SyncConfigManager.save({ ...SyncConfigManager.defaults(), method: 'hub', methodChosen: true, hub });
const mark = (hub) => localStorage.setItem(MARK, JSON.stringify({ target: SyncConfigManager.destinationKey({ method: 'hub', hub }) }));
const now = () => { const c = SyncConfigManager.load(); return { method: c.method, chosen: c.methodChosen === true, uid: c.hub.uid, key: c.hub.key }; };

beforeEach(() => { store.clear(); writes = []; });

describe('saveLogin: ログインの応答を書く', () => {
    it('保存先がアカウントの人が同じアカウントで入ると、鍵だけが替わる', () => {
        useHub(A); mark(A);
        SyncConfigManager.saveLogin(A2);
        expect(now()).toEqual({ method: 'hub', chosen: true, uid: 'uid-a', key: 'hk_a2' });
    });
    it('別のアカウントで入ると、1回の書き込みで未設定に戻る (間に「別の人のアカウントが保存先」の時が無い)', () => {
        useHub(A); mark(A); writes = [];
        SyncConfigManager.saveLogin(B);
        expect(now()).toEqual({ method: 'local', chosen: false, uid: 'uid-b', key: 'hk_b' });
        const states = writes.filter(([k]) => k === 'bookshelf_sync').map(([, v]) => JSON.parse(v)).map((c) => `${c.method} ${c.hub.uid}`);
        expect(states).not.toContain('hub uid-b');
    });
    it('利用者の番号が無い古い設定は、端末の印で比べる。印も無ければ別の人として扱う', () => {
        const old = { ...A }; delete old.uid;
        useHub(old); mark(A);
        SyncConfigManager.saveLogin(A2);
        expect(now().method).toBe('hub');
        useHub(old); mark(A);
        SyncConfigManager.saveLogin(B);
        expect(now().method).toBe('local');
        useHub(old); localStorage.removeItem(MARK);
        SyncConfigManager.saveLogin(A2);
        expect(now()).toMatchObject({ method: 'local', chosen: false, uid: 'uid-a' });
    });
    it('保存先が GitHub・フォルダの人は、誰で入っても保存先が変わらない', () => {
        for (const method of ['github', 'local']) {
            SyncConfigManager.save({ ...SyncConfigManager.defaults(), method, methodChosen: true, hub: A });
            SyncConfigManager.saveLogin(B);
            expect(now()).toMatchObject({ method, chosen: true, uid: 'uid-b' });
        }
    });
});

describe('ハブのアダプタの鍵', () => {
    it('作った後に別の人の鍵に替わっても、その鍵では送らない。同じ人の新しい鍵には替わる', async () => {
        useHub(A);
        const adapter = SyncConfigManager._buildHub(SyncConfigManager.load().hub);
        useHub(A2);
        expect(await adapter._key()).toBe('hk_a2');
        useHub(B);
        await expect(adapter._key()).rejects.toThrow();
    });
});

describe('loginExpired: ログインが切れた印 (メモリだけ)', () => {
    it('断られた今の鍵の間だけ切れている。保存の形は変わらず、ログインし直すと戻る', () => {
        useHub(A);
        const before = localStorage.getItem('bookshelf_sync');
        expect(SyncConfigManager.loginExpired()).toBe(false);
        SyncConfigManager.noteRejectedKey('hk_a');
        expect(SyncConfigManager.loginExpired()).toBe(true);
        expect(localStorage.getItem('bookshelf_sync')).toBe(before);
        SyncConfigManager.saveLogin(A2);
        expect(SyncConfigManager.loginExpired()).toBe(false);
        SyncConfigManager.noteRejectedKey('hk_a'); // 前の鍵の、遅れて届いた返事
        expect(SyncConfigManager.loginExpired()).toBe(false);
    });
    it('保存先がアカウントでない人は、切れた扱いにしない', () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), method: 'github', methodChosen: true, hub: { ...A, key: 'hk_g' } });
        SyncConfigManager.noteRejectedKey('hk_g');
        expect(SyncConfigManager.loginExpired()).toBe(false);
    });
});

describe('［変更を適用］で決めた時の知らせ', () => {
    it('保存先の名前を入れて出す', () => {
        const text = (method) => { SyncConfigManager.save({ ...SyncConfigManager.defaults(), method, methodChosen: true, hub: A }); return SyncConfigManager.destinationNoticeForVia('apply'); };
        expect(text('hub')).toBe('保存先を Asayake アカウントに変更しました。');
        expect(text('github')).toBe('保存先を GitHub に変更しました。');
        expect(text('local')).toBe('保存先をこの端末のフォルダに変更しました。');
    });
});

describe('画面に出る字', () => {
    it('保存先・同期・公開の字に「初期化」が無い (コメントと console は数えない)', () => {
        for (const file of ['bookshelf.js', 'exporter.js', 'sync-config.js', 'sync-failure.js', 'screens/settings.js', 'plugin-loader.js']) {
            const src = readFileSync(resolve(process.cwd(), 'js', file), 'utf-8');
            const hits = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/console\.(log|warn|error|info)|debug(Log|Error)\(/.test(l) && /['"`][^'"`]*初期化/.test(l.replace(/\s\/\/.*$/, '')));
            expect(hits, file).toEqual([]);
        }
    });
});
