// 「公開の設定」(#publish-settings-modal) の頭と、管理画面への1行。
// 名前・自己紹介・リンク・アイコンは管理画面 (/me?tab=settings) が正本 (イシュー#966)＝この画面には欄を置かない。
// 取り付け方: report.js と同じ Plan A (匿名クラスの記述子を VirtualBookshelf.prototype へ)。
// 開く時の描画は openPublishSettingsModal を包んで足す (bookshelf.js・article-editor.js は触らない)。

class _PublicProfileMethods {
    // 頭 (56px): ← 公開の一覧 (閉じるボタンと同じ道＝Surface の exit)・題。形は css の .pub-look
    _pubLookApply() {
        const modal = document.getElementById('publish-settings-modal');
        if (!modal || modal.dataset.pubLookApplied === '1') return;
        modal.dataset.pubLookApplied = '1';
        modal.classList.add('pub-look');
        const content = modal.querySelector('.modal-content');
        const hd = document.createElement('div');
        hd.className = 'pub-look-hd'; hd.id = 'pub-look-hd';
        const back = document.createElement('button');
        back.type = 'button'; back.className = 'pub-look-back'; back.id = 'pub-look-back';
        back.setAttribute('aria-label', '公開の一覧へ戻る');
        back.innerHTML = '<span class="h-icon" data-icon="arrow-left" data-icon-size="20"></span><span class="pub-look-back-t">公開の一覧</span>';
        back.addEventListener('click', () => { const c = document.getElementById('publish-settings-close'); if (c) c.click(); });
        const h2 = document.createElement('h2'); h2.textContent = '公開の設定';
        hd.append(back, h2);
        content.prepend(hd);
        if (typeof window.applyIcons === 'function') { try { window.applyIcons(content); } catch (_) {} }
    }

    // 管理画面への1行は送り先がハブの時だけ出す (自前 GitHub には管理画面が無い)。
    // 印 html[data-art-push] は記事一覧と同じ1か所 (_artApplyPushMode) で付ける。
    _pubPushApply() {
        if (typeof this._artApplyPushMode === 'function') this._artApplyPushMode();
        const row = document.getElementById('pub-push-admin');
        const link = document.getElementById('pub-push-admin-link');
        const hub = typeof this._artPushTarget === 'function' && this._artPushTarget() === 'hub';
        let href = '';
        if (hub) {
            try { const b = (SyncConfigManager.load().hub || {}).apiBase; href = b ? `${new URL(b).origin}/me?tab=settings` : ''; } catch (_) { href = ''; }
        }
        if (link) { if (href) link.href = href; else link.removeAttribute('href'); link.hidden = !href; }
        if (row) row.hidden = !hub;
    }
}

const _pubProfileDescriptors = Object.getOwnPropertyDescriptors(_PublicProfileMethods.prototype);
delete _pubProfileDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _pubProfileDescriptors);

// 公開の設定を開く時に、頭と管理画面への1行を描く (元の openPublishSettingsModal の後に足すだけ)
(() => {
    const orig = VirtualBookshelf.prototype.openPublishSettingsModal;
    if (typeof orig !== 'function') return;
    VirtualBookshelf.prototype.openPublishSettingsModal = function (...args) {
        const r = orig.apply(this, args);
        try {
            this._pubPushApply();
            this._pubLookApply();
        } catch (e) { console.error('公開の設定の頭を描けませんでした:', e); }
        return r;
    };
})();
