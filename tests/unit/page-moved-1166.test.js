// 開いた後に保存先が替わったページの判定 (SyncConfigManager.pageMoved・イシュー#1166)。
// 自分のページで決めた・外した・戻した時は「替わった」に数えず、別のタブで替わった時だけ数える。
import { describe, it, expect, beforeEach } from 'vitest';

// この環境の jsdom は localStorage 実体を持たないため、インメモリ shim を注入 (import 前・sync-config.test.js と同じ)。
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

await import('../../js/sync-config.js');
await import('../../js/sync-config.js');
const { SyncConfigManager } = globalThis;

const KEY = 'bookshelf_sync';
const hub = (uid) => ({ apiBase: 'https://hub.example', uid, key: `hk_${uid}` });
/** 別のタブの書き込み (このページの SyncConfigManager を通らない) */
const otherTab = (config) => localStorage.setItem(KEY, JSON.stringify(config));

let notices = 0;
beforeEach(() => {
    __lsStore.clear();
    notices = 0;
    SyncConfigManager.onPageMoved(() => { notices += 1; });
});

describe('pageMoved', () => {
    it('替わっていなければ false。トークンや使用量の書き直しは数えない', () => {
        otherTab({ method: 'hub', hub: hub('a') });
        SyncConfigManager.rememberPage();
        otherTab({ method: 'hub', hub: { ...hub('a'), key: 'hk_new', usedBytes: 9 }, publish: { target: 'github' } });
        expect(SyncConfigManager.pageMoved()).toBe(false);
        expect(notices).toBe(0);
    });
    it('別のタブでアカウントが替わった・ログアウトした・未設定から決まった時は true で、知らせを呼ぶ', () => {
        otherTab({ method: 'hub', hub: hub('a') });
        SyncConfigManager.rememberPage();
        otherTab({ method: 'hub', hub: hub('b') });
        expect(SyncConfigManager.pageMoved()).toBe(true);
        otherTab({ method: 'local', hub: hub('') });
        expect(SyncConfigManager.pageMoved()).toBe(true);
        expect(notices).toBe(2);
        __lsStore.clear();
        SyncConfigManager.rememberPage(); // 未設定のまま開いたページ
        otherTab({ method: 'hub', hub: hub('b') });
        expect(SyncConfigManager.pageMoved({ quiet: true })).toBe(true);
        expect(notices, 'quiet は知らせない').toBe(2);
    });
    it('未設定とフォルダは別に数える', () => {
        SyncConfigManager.rememberPage();
        otherTab({ method: 'local', methodChosen: true });
        expect(SyncConfigManager.pageMoved()).toBe(true);
    });
    it('元の保存先に戻れば false に戻る', () => {
        SyncConfigManager.rememberPage();
        otherTab({ method: 'hub', hub: hub('b') });
        expect(SyncConfigManager.pageMoved()).toBe(true);
        otherTab({ method: 'local', hub: hub('b') });
        expect(SyncConfigManager.pageMoved()).toBe(false);
    });
    it('このページで決めた・断って戻した・外した時は数えない', () => {
        otherTab({ method: 'local', hub: hub('b') });
        SyncConfigManager.rememberPage();
        SyncConfigManager.setMethod('local');
        expect(SyncConfigManager.pageMoved()).toBe(false);
        SyncConfigManager.setMethod('hub');
        expect(SyncConfigManager.pageMoved()).toBe(false);
        SyncConfigManager.revertPendingSwitch();
        expect(SyncConfigManager.pageMoved()).toBe(false);
        SyncConfigManager.resetMethod();
        expect(SyncConfigManager.pageMoved()).toBe(false);
        expect(notices).toBe(0);
    });
    it('別のタブで替わった後に、このページで決めても、書けるようには戻らない', () => {
        otherTab({ method: 'hub', hub: hub('a') });
        SyncConfigManager.rememberPage();
        otherTab({ method: 'hub', hub: hub('b') });
        SyncConfigManager.setMethod('local');
        expect(SyncConfigManager.pageMoved()).toBe(true);
    });
});
