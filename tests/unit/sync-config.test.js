// SyncConfigManager.setMethod: 保存先の方式 (method) だけを書き換え、接続情報など他のフィールドを残すこと (イシュー#592)。
// isConfigured() は setMethod を呼ぶと true になること (setMethod は決めた印 methodChosen も立てる・イシュー#596)。
import { describe, it, expect, beforeEach } from 'vitest';

// この環境の jsdom は localStorage 実体を持たないため、インメモリ shim を注入 (import 前・hub-auth.test.js と同じ)。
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
const { SyncConfigManager } = globalThis;

beforeEach(() => {
    SyncConfigManager.clear();
});

describe('SyncConfigManager.setMethod', () => {
    it('未保存の時に呼ぶと method が保存され、isConfigured() が true になる', () => {
        expect(SyncConfigManager.isConfigured()).toBe(false);
        SyncConfigManager.setMethod('local');
        expect(SyncConfigManager.isConfigured()).toBe(true);
        expect(JSON.parse(localStorage.getItem('bookshelf_sync')).method).toBe('local');
    });

    it('method だけを書き換え、GitHub・ハブの接続情報と公開先はそのまま残す', () => {
        SyncConfigManager.save({
            ...SyncConfigManager.defaults(),
            method: 'local',
            github: { owner: 'o', repo: 'r', branch: 'main', basePath: 'b', token: 'ghu_x', login: 'me' },
            hub: { ...SyncConfigManager.defaults().hub, apiBase: 'https://hub.example', key: 'hk_x' },
            publish: { target: 'github', owner: 'o', repo: 'pub', branch: 'main' }
        });
        SyncConfigManager.setMethod('hub');
        const cfg = SyncConfigManager.load();
        expect(cfg.method).toBe('hub');
        expect(cfg.github).toEqual({ owner: 'o', repo: 'r', branch: 'main', basePath: 'b', token: 'ghu_x', login: 'me' });
        expect(cfg.hub.key).toBe('hk_x');
        expect(cfg.hub.apiBase).toBe('https://hub.example');
        expect(cfg.publish).toEqual({ target: 'github', owner: 'o', repo: 'pub', branch: 'main' });
    });

    it('決めた印 (methodChosen) を一緒に立てる。base を渡すとそれを土台にする (イシュー#596)', () => {
        SyncConfigManager.setMethod('local');
        expect(JSON.parse(localStorage.getItem('bookshelf_sync')).methodChosen).toBe(true);
        const base = { ...SyncConfigManager.load(), github: { ...SyncConfigManager.defaults().github, token: 'ghu_new' } };
        SyncConfigManager.setMethod('github', base);
        const cfg = SyncConfigManager.load();
        expect(cfg.method).toBe('github');
        expect(cfg.methodChosen).toBe(true);
        expect(cfg.github.token).toBe('ghu_new');
    });
});

// イシュー#596: isConfigured() はキーの有無ではなく「決めた印 (methodChosen) があるか、method が hub/github か」で判定する。
// 印の無い local (ハブへのログイン・公開先の選択などで作られただけのキー) は決めていない扱い (境界 M1)。
describe('SyncConfigManager.isConfigured (イシュー#596)', () => {
    const put = (obj) => localStorage.setItem('bookshelf_sync', JSON.stringify(obj));
    it.each([
        ['キーが無い', null, false],
        ['印の無い local (ログイン・公開先の選択などで作られただけ)', { method: 'local', hub: { key: 'hk_x' } }, false],
        ['印のある local (自分で決めた・フォルダをつないだ)', { method: 'local', methodChosen: true }, true],
        ['印の無い hub (印が入る前に保存した人)', { method: 'hub' }, true],
        ['印の無い github (印が入る前に保存した人)', { method: 'github' }, true],
        ['印のある hub', { method: 'hub', methodChosen: true }, true]
    ])('%s → %s', (_label, stored, expected) => {
        if (stored) put(stored);
        expect(SyncConfigManager.isConfigured()).toBe(expected);
    });

    it('壊れた JSON は決めていない扱い', () => {
        localStorage.setItem('bookshelf_sync', '{broken');
        expect(SyncConfigManager.isConfigured()).toBe(false);
    });

    it('決めない書き込み (load して接続情報だけ変えて save) では印は立たない', () => {
        const cfg = SyncConfigManager.load();
        cfg.hub = { ...cfg.hub, apiBase: 'https://hub.example', key: 'hk_x' };
        SyncConfigManager.save(cfg);
        expect(JSON.parse(localStorage.getItem('bookshelf_sync')).method).toBe('local');
        expect(SyncConfigManager.isConfigured()).toBe(false);
    });

    it('決めた後の決めない書き込みは印を残す (消さない)', () => {
        SyncConfigManager.setMethod('local');
        const cfg = SyncConfigManager.load();
        cfg.publish = { ...cfg.publish, target: 'github' };
        SyncConfigManager.save(cfg);
        expect(SyncConfigManager.isConfigured()).toBe(true);
    });
});

describe('SyncConfigManager.resetMethod (イシュー#596・切断用)', () => {
    it('method を local に戻し、決めた印を外す。接続情報など他のフィールドは残す', () => {
        SyncConfigManager.setMethod('github', {
            ...SyncConfigManager.defaults(),
            github: { owner: 'o', repo: 'r', branch: 'main', basePath: '', token: 'ghu_x' }
        });
        expect(SyncConfigManager.isConfigured()).toBe(true);
        const cfg = SyncConfigManager.load();
        cfg.github = { ...cfg.github, token: '' };
        SyncConfigManager.resetMethod(cfg);
        const after = JSON.parse(localStorage.getItem('bookshelf_sync'));
        expect(after.method).toBe('local');
        expect('methodChosen' in after).toBe(false);
        expect(after.github).toEqual({ owner: 'o', repo: 'r', branch: 'main', basePath: '', token: '' });
        expect(SyncConfigManager.isConfigured()).toBe(false);
    });

    it('base を渡さなければ保存済みの設定を土台にする', () => {
        SyncConfigManager.setMethod('hub');
        SyncConfigManager.resetMethod();
        expect(SyncConfigManager.load().method).toBe('local');
        expect(SyncConfigManager.isConfigured()).toBe(false);
    });
});

// 空の保存先の確認で「キャンセル」を選んだ時に、切り替える前の保存先へ戻すための控え (イシュー#1150)
describe('切り替える前の保存先の控え (bookshelf_syncPrev・イシュー#1150)', () => {
    const prevMark = () => JSON.parse(localStorage.getItem('bookshelf_syncPrev') || 'null');
    const saved = () => JSON.parse(localStorage.getItem('bookshelf_sync'));
    const GH = { owner: 'o', repo: 'r', branch: 'dev', basePath: 'b', token: 'ghu_x', login: 'me' };
    const loggedIn = (over = {}) => SyncConfigManager.save({
        ...SyncConfigManager.defaults(),
        hub: { ...SyncConfigManager.defaults().hub, apiBase: 'https://hub.example', key: 'hk_x', uid: 'u1' },
        ...over
    });

    it('未設定から切り替えてキャンセルすると、未設定に戻る。ログインは残る', () => {
        loggedIn();
        SyncConfigManager.setMethod('hub');
        expect(prevMark()).toMatchObject({ to: 'hub|https://hub.example|u1', prev: { method: 'local', methodChosen: false } });
        expect(SyncConfigManager.revertPendingSwitch()).toBe('restored');
        expect(SyncConfigManager.isConfigured()).toBe(false);
        expect(saved().method).toBe('local');
        expect('methodChosen' in saved()).toBe(false);
        expect(saved().hub.key).toBe('hk_x');
        expect(prevMark()).toBeNull();
    });

    it('前がこの端末のフォルダなら、決めた印のある local に戻る', () => {
        loggedIn({ methodChosen: true });
        SyncConfigManager.setMethod('hub');
        expect(SyncConfigManager.revertPendingSwitch()).toBe('restored');
        expect(saved()).toMatchObject({ method: 'local', methodChosen: true });
    });

    it('前が GitHub なら、そのリポジトリの指定に戻る。トークンは控えず、今の物をそのまま使う', () => {
        loggedIn({ method: 'github', methodChosen: true, github: GH });
        SyncConfigManager.setMethod('hub');
        expect(JSON.stringify(prevMark())).not.toContain('ghu_x');
        const cfg = SyncConfigManager.load();
        cfg.github.token = 'ghu_new'; // 切り替えた後にトークンが更新された
        SyncConfigManager.save(cfg);
        expect(SyncConfigManager.revertPendingSwitch()).toBe('restored');
        expect(saved()).toMatchObject({ method: 'github', methodChosen: true, github: { ...GH, token: 'ghu_new' } });
    });

    it('GitHub の別のリポジトリへの切り替えも、前のリポジトリに戻る', () => {
        loggedIn({ method: 'github', methodChosen: true, github: GH });
        const next = SyncConfigManager.load();
        next.github = { ...GH, repo: 'empty', branch: 'main', basePath: '' };
        SyncConfigManager.setMethod('github', next);
        expect(SyncConfigManager.revertPendingSwitch()).toBe('restored');
        expect(saved().github).toEqual(GH);
    });

    it('控えが無ければ (起動の時の確認)、未設定に戻す', () => {
        loggedIn({ method: 'hub', methodChosen: true });
        expect(SyncConfigManager.revertPendingSwitch()).toBe('reset');
        expect(SyncConfigManager.isConfigured()).toBe(false);
        expect(saved().hub.key).toBe('hk_x');
    });

    it('保存先が変わらない setMethod では控えを書かない', () => {
        loggedIn({ method: 'hub', methodChosen: true });
        SyncConfigManager.setMethod('hub');
        expect(prevMark()).toBeNull();
    });

    it('切り替えた後に別の保存先になったら (ログアウト・別のアカウント)、控えを消す。同じ保存先への書き込みでは残す', () => {
        loggedIn();
        SyncConfigManager.setMethod('hub');
        const same = SyncConfigManager.load();
        same.hub.usedBytes = 10;
        SyncConfigManager.save(same);
        expect(prevMark()).not.toBeNull();
        const other = SyncConfigManager.load();
        other.hub.uid = 'u2';
        SyncConfigManager.save(other);
        expect(prevMark()).toBeNull();

        SyncConfigManager.resetMethod();
        SyncConfigManager.setMethod('hub');
        expect(prevMark()).not.toBeNull();
        SyncConfigManager.resetMethod();
        expect(prevMark()).toBeNull();
    });

    it('新しい保存先に決まったら (settlePendingSwitch) 控えが消え、後のキャンセルで古い保存先へ戻さない', () => {
        loggedIn({ method: 'github', methodChosen: true, github: GH });
        SyncConfigManager.setMethod('hub');
        SyncConfigManager.settlePendingSwitch();
        expect(prevMark()).toBeNull();
        expect(SyncConfigManager.revertPendingSwitch()).toBe('reset');
        expect(saved().method).toBe('local');
    });

    it('控えが壊れていても、未設定に戻す', () => {
        loggedIn();
        SyncConfigManager.setMethod('hub');
        localStorage.setItem('bookshelf_syncPrev', '{壊れた');
        expect(SyncConfigManager.revertPendingSwitch()).toBe('reset');
        expect(SyncConfigManager.isConfigured()).toBe(false);
    });
});
