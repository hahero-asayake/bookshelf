// イシュー#817: 公開の設定の案C。入口 openPublishSettingsModal (screens/public-profile.js が後に足す配線) から通し、
// URL を貼る欄に打った時に種類が URL のホストから付き、ID だけの時だけ種類の選びが出るかを見る。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

globalThis.VirtualBookshelf = class { openPublishSettingsModal() {} };
await import('../../js/public-profile.js');
await import('../../js/screens/public-profile.js');
const P = globalThis.VirtualBookshelf.prototype;

function html() {
    const full = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const a = full.indexOf('<div id="publish-settings-modal"');
    const b = full.indexOf('<!-- ブロック追加メニュー');
    return full.slice(a, b);
}
function openApp() {
    const app = Object.create(P);
    app.userData = { settings: { publicProfile: { bio: '', links: [], updatedAt: 0 } } };
    app.publishArticleStore = null;
    app.openPublishSettingsModal();
    return app;
}
const type = (v) => {
    const u = document.getElementById('pub-profile-link-url');
    u.value = v;
    u.dispatchEvent(new Event('input', { bubbles: true }));
};
const kindRow = () => document.getElementById('pub-look-kindrow');
const kindVal = () => document.getElementById('pub-profile-link-kind').value;

beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = html();
});

describe('公開の設定の見た目 案C (イシュー#817)', () => {
    it('既定で入: 頭・円・URL の欄の行ができ、種類の選びは隠れている', () => {
        openApp();
        expect(document.getElementById('publish-settings-modal').classList.contains('pub-look')).toBe(true);
        expect(document.getElementById('pub-look-hd')).not.toBeNull();
        expect(document.getElementById('pub-look-circle')).not.toBeNull();
        expect(document.getElementById('pub-look-addrow').contains(document.getElementById('pub-profile-link-url'))).toBe(true);
        expect(kindRow().hidden).toBe(true);
    });

    it('URL を貼ると種類をホストから付け、種類の選びは出さない', () => {
        openApp();
        type('https://bsky.app/profile/hahero.bsky.social');
        expect(kindVal()).toBe('bluesky');
        expect(kindRow().hidden).toBe(true);
        type('https://twitter.com/hahero');
        expect(kindVal()).toBe('x');
        type('https://example.com/me');
        expect(kindVal()).toBe('web');
        expect(document.getElementById('pub-profile-link-msg').textContent).toContain('使えます');
    });

    it('ID だけの時は種類の選びを出し、空にすると隠す', () => {
        openApp();
        type('hahero');
        expect(kindRow().hidden).toBe(false);
        type('');
        expect(kindRow().hidden).toBe(true);
    });

    it("pubSettingsLook='0' は #816 の既定の形 (頭も行も作らない)", () => {
        localStorage.setItem('bookshelf.flag.pubSettingsLook', '0');
        openApp();
        expect(document.getElementById('publish-settings-modal').classList.contains('pub-look')).toBe(false);
        expect(document.getElementById('pub-look-hd')).toBeNull();
        expect(document.getElementById('pub-look-addrow')).toBeNull();
    });
});
