// イシュー#816: 未反映の判定を1か所 (_pubPageChangedAt / _pubPageIsPending) にまとめ、名義と配色を変えた時刻も数える。
// 経路: 名義・配色の保存が呼ぶ _pubPageMarkChanged → 印 #pub-profile-pending の出し分け (_pubProfileRenderPending)。
import { describe, it, expect, beforeEach } from 'vitest';

globalThis.VirtualBookshelf = class { openPublishSettingsModal() {} };
await import('../../js/screens/public-profile.js');
const P = globalThis.VirtualBookshelf.prototype;

function makeApp({ profileAt = 0, avatarAt = 0 } = {}) {
    const app = Object.create(P);
    app.userData = { settings: { publicProfile: { bio: '', links: [], updatedAt: profileAt } } };
    app._pubAvatar = avatarAt ? { v: '3fa9c1d2', updatedAt: avatarAt } : null;
    return app;
}

beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<p id="pub-profile-pending" hidden></p><p id="pub-profile-saved" hidden></p><a id="pub-profile-open" hidden></a>';
});
const pendingShown = () => !document.getElementById('pub-profile-pending').hidden;

describe('未反映の印 (イシュー#816)', () => {
    it('プロフィール・アイコンの更新時刻が最後の反映より新しい時だけ出す', () => {
        localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', '1000');
        const app = makeApp({ profileAt: 900, avatarAt: 950 });
        app._pubProfileRenderPending();
        expect(pendingShown()).toBe(false);
        makeApp({ profileAt: 900, avatarAt: 1100 })._pubProfileRenderPending();
        expect(pendingShown()).toBe(true);
    });

    it('名義・配色を変えると印が出る (_pubPageMarkChanged が時刻を控えて描き直す)', () => {
        localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', String(Date.now() - 10000));
        const app = makeApp({ profileAt: 1 });
        app._pubProfileRenderPending();
        expect(pendingShown()).toBe(false);
        app._pubPageMarkChanged('name');
        expect(pendingShown()).toBe(true);
        localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', String(Date.now() + 1));
        app._pubProfileRenderPending();
        expect(pendingShown()).toBe(false);
        localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', String(Date.now() - 10000));
        app._pubPageMarkChanged('theme');
        expect(pendingShown()).toBe(true);
    });

    it('切り替え pubPageReflect=0 は今の形 (名義・配色は数えない)', () => {
        localStorage.setItem('bookshelf.flag.pubPageReflect', '0');
        localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', String(Date.now() - 10000));
        const app = makeApp({ profileAt: 1 });
        app._pubPageMarkChanged('name');
        expect(pendingShown()).toBe(false);
    });
});

describe('自分のページに反映 (_pubPageReflect)', () => {
    it('_runPublishExport を pageOnly で呼び、済んだら「反映しました」を出して印を消す', async () => {
        localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', '1');
        const app = makeApp({ profileAt: 500 });
        let got;
        app._runPublishExport = async (opts) => { got = opts; localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', '999'); return { ok: true, result: { publicUrl: 'https://bookshelf.example/alice/' } }; };
        const r = await app._pubPageReflect();
        expect(got.pageOnly).toBe(true);
        expect(r.ok).toBe(true);
        expect(document.getElementById('pub-profile-saved').textContent).toBe('反映しました。');
        expect(pendingShown()).toBe(false);
    });

    it('失敗した時は「反映しました」を出さない・切り替え 0 なら呼ばない', async () => {
        const app = makeApp();
        let calls = 0;
        app._runPublishExport = async () => { calls++; return { ok: false, reason: 'export' }; };
        await app._pubPageReflect();
        expect(document.getElementById('pub-profile-saved').hidden).toBe(true);
        localStorage.setItem('bookshelf.flag.pubPageReflect', '0');
        expect((await app._pubPageReflect()).reason).toBe('flag');
        expect(calls).toBe(1);
    });
});
