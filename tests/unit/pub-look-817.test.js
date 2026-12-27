// 公開の設定の頭 (イシュー#817)。入口 openPublishSettingsModal (screens/public-profile.js が後に足す配線) から通して見る。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

globalThis.VirtualBookshelf = class { openPublishSettingsModal() {} };
await import('../../js/screens/public-profile.js');
const P = globalThis.VirtualBookshelf.prototype;

function html() {
    const full = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const a = full.indexOf('<div id="publish-settings-modal"');
    const b = full.indexOf('<!-- ブロック追加メニュー');
    return full.slice(a, b);
}

beforeEach(() => { document.body.innerHTML = html(); });

describe('公開の設定の頭 (イシュー#817)', () => {
    it('開くと頭が1つでき、開き直しても増えない', () => {
        const app = Object.create(P);
        app.openPublishSettingsModal();
        app.openPublishSettingsModal();
        expect(document.getElementById('publish-settings-modal').classList.contains('pub-look')).toBe(true);
        expect(document.querySelectorAll('#pub-look-hd')).toHaveLength(1);
        expect(document.querySelector('#pub-look-hd h2').textContent).toBe('公開の設定');
    });

    it('頭の ← は閉じるボタンと同じ道', () => {
        const app = Object.create(P);
        app.openPublishSettingsModal();
        let n = 0;
        document.getElementById('publish-settings-close').addEventListener('click', () => { n++; });
        document.getElementById('pub-look-back').click();
        expect(n).toBe(1);
    });

    it('名前・プロフィール・配色・反映の欄は無い (正本は管理画面・イシュー#966)', () => {
        for (const id of ['setting-public-name', 'pub-profile', 'pub-reflect-bar', 'art-site-theme']) expect(document.getElementById(id), id).toBeNull();
        expect(document.getElementById('pub-push-admin')).not.toBeNull();
        expect(document.getElementById('setting-affiliate-id')).not.toBeNull();
    });
});
