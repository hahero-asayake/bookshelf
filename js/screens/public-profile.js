// 公開プロフィールの欄 (js/screens/public-profile.js・イシュー#808・02_設計 B/E/H/I)
// 「公開の設定」(#publish-settings-modal) の公開名義の下にある「プロフィール」の節 (自己紹介・SNSリンク) を動かす。
// 規則 (整える・検査する) は js/public-profile.js (PublicProfile) の1か所。ここは DOM と保存だけ。
// 正本は userData.settings.publicProfile ({ bio, links: [{ kind, url }], updatedAt })。保存は saveUserData を通す。
// 反映は「次に公開すると反映」(02_設計 H-1): 保存した時に欄の下へ文を出し、updatedAt が最後の公開より新しい間は
// 節の題の下に「まだ公開に反映していません」を出し続ける。
// アイコンの画像は①では作らない (②決め 2026-11-30: 頭文字と色だけ)。
// 切り替え: localStorage 'bookshelf.flag.pubProfile' が '0' = 欄を出さない・公開に帯も profile も載せない (今と同じ出力)。
// 取り付け方: report.js と同じ Plan A (匿名クラスの記述子を VirtualBookshelf.prototype へ)。
// 開く時の描画は openPublishSettingsModal を包んで足す (bookshelf.js・article-editor.js は触らない)。

const PUB_PROFILE_FLAG_DEFAULT = true;

// ID だけ打った時に URL を組む形 (種類ごと)。web は URL だけ受ける。
const PUB_PROFILE_ID_URL = {
    x: (id) => `https://x.com/${id}`,
    bluesky: (id) => `https://bsky.app/profile/${id}`,
    instagram: (id) => `https://www.instagram.com/${id}`,
    threads: (id) => `https://www.threads.com/@${id}`,
    note: (id) => `https://note.com/${id}`,
    github: (id) => `https://github.com/${id}`,
    youtube: (id) => `https://www.youtube.com/@${id}`,
};

class _PublicProfileMethods {
    static flagOn() {
        try {
            const v = window.localStorage.getItem('bookshelf.flag.pubProfile');
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return PUB_PROFILE_FLAG_DEFAULT;
    }

    _pubProfileFlagOn() { return _PublicProfileMethods.flagOn() && typeof PublicProfile !== 'undefined'; }

    _pubProfileGet() {
        const s = (this.userData && this.userData.settings) || {};
        const p = s.publicProfile && typeof s.publicProfile === 'object' ? s.publicProfile : {};
        return { bio: typeof p.bio === 'string' ? p.bio : '', links: Array.isArray(p.links) ? p.links.slice() : [], updatedAt: p.updatedAt || 0 };
    }

    // 入力 (URL か ID) を URL にする。ID の頭の @ は取る。
    static toUrl(kind, raw) {
        const v = String(raw || '').trim();
        if (!v) return '';
        if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return v;
        const make = PUB_PROFILE_ID_URL[kind];
        return make ? make(v.replace(/^@/, '')) : v;
    }

    _pubProfileSave(next, msg) {
        if (!this.userData.settings) this.userData.settings = {};
        this.userData.settings.publicProfile = { bio: next.bio, links: next.links.map(l => ({ kind: l.kind, url: l.url })), updatedAt: Date.now() };
        this.saveUserData();
        this._pubProfileRender();
        this._pubProfileShowSaved(msg);
    }

    _pubProfileShowSaved(msg) {
        const el = document.getElementById('pub-profile-saved');
        if (!el) return;
        el.textContent = msg || '保存しました。次に公開すると反映されます。';
        el.hidden = false;
    }

    _pubProfileLastPublishedAt() {
        // 公開が成功した時に exporter が端末へ控える (js/exporter.js・ハブでも GitHub でも)
        try { return Number(window.localStorage.getItem('bookshelf.pubProfile.lastPublishedAt')) || 0; } catch (_) { return 0; }
    }

    _pubProfileRender() {
        const sec = document.getElementById('pub-profile');
        if (!sec) return;
        const on = this._pubProfileFlagOn();
        sec.hidden = !on;
        if (!on) return;
        const p = this._pubProfileGet();
        const L = PublicProfile.LIMITS;
        const bio = document.getElementById('pub-profile-bio');
        if (bio && document.activeElement !== bio) bio.value = p.bio;
        this._pubProfileBioCount();
        const pending = document.getElementById('pub-profile-pending');
        if (pending) pending.hidden = !(p.updatedAt && p.updatedAt > this._pubProfileLastPublishedAt());
        const kindSel = document.getElementById('pub-profile-link-kind');
        if (kindSel && !kindSel.options.length) {
            for (const k of PublicProfile.KINDS) {
                const o = document.createElement('option');
                o.value = k.kind; o.textContent = k.name;
                kindSel.appendChild(o);
            }
        }
        const list = document.getElementById('pub-profile-links');
        if (list) {
            list.textContent = '';
            const shown = PublicProfile.normalizeLinks(p.links).links;
            shown.forEach((l, i) => {
                const row = document.createElement('div');
                row.className = 'pub-profile-link-row';
                const name = document.createElement('span');
                name.className = 'pub-profile-link-kind'; name.textContent = l.name;
                const label = document.createElement('span');
                label.className = 'pub-profile-link-label'; label.textContent = l.label;
                const del = document.createElement('button');
                del.type = 'button'; del.className = 'btn btn-secondary pub-profile-link-del';
                del.dataset.idx = String(i); del.textContent = '外す';
                del.setAttribute('aria-label', `${l.name} ${l.label} を外す`);
                row.append(name, label, del);
                list.appendChild(row);
            });
            const full = shown.length >= L.links;
            const add = document.getElementById('pub-profile-link-add');
            const url = document.getElementById('pub-profile-link-url');
            if (add) add.disabled = full;
            if (url) url.disabled = full;
            const cnt = document.getElementById('pub-profile-link-count');
            if (cnt) cnt.textContent = `${shown.length} / ${L.links} 件`;
        }
    }

    _pubProfileBioCount() {
        const bio = document.getElementById('pub-profile-bio');
        const out = document.getElementById('pub-profile-bio-count');
        if (!bio || !out || typeof PublicProfile === 'undefined') return;
        const L = PublicProfile.LIMITS;
        const n = Array.from(bio.value).length;
        const lines = bio.value.split('\n').length;
        out.textContent = lines > L.bioLines ? `改行は ${L.bioLines} 行までです` : `残り ${Math.max(0, L.bio - n)} 字`;
        out.classList.toggle('is-over', lines > L.bioLines || n > L.bio);
    }

    _pubProfileSetup() {
        if (this._pubProfileBound) return;
        const sec = document.getElementById('pub-profile');
        if (!sec) return;
        this._pubProfileBound = true;
        const bio = document.getElementById('pub-profile-bio');
        const msg = document.getElementById('pub-profile-link-msg');
        const setMsg = (text, bad) => { if (!msg) return; msg.textContent = text; msg.classList.toggle('is-bad', !!bad); };
        if (bio) {
            bio.addEventListener('input', () => this._pubProfileBioCount());
            bio.addEventListener('change', () => {
                const v = PublicProfile.normalizeBio(bio.value);
                if (v == null) { this._pubProfileBioCount(); return; }   // 上限を超えた間は保存しない (字数の行が理由を出す)
                const p = this._pubProfileGet();
                if (v === p.bio) return;
                p.bio = v;
                this._pubProfileSave(p);
            });
        }
        const url = document.getElementById('pub-profile-link-url');
        const kindSel = document.getElementById('pub-profile-link-kind');
        const check = () => {
            const raw = url ? url.value : '';
            if (!raw.trim()) { setMsg('', false); return null; }
            const n = PublicProfile.normalizeLink({ kind: kindSel.value, url: _PublicProfileMethods.toUrl(kindSel.value, raw) });
            if (n) setMsg(`使えます: ${n.url}`, false);
            else setMsg('この種類では使えない URL です。https で始まる、そのサービスのプロフィールの URL を入れてください。', true);
            return n;
        };
        if (url) url.addEventListener('input', check);
        if (kindSel) kindSel.addEventListener('change', check);
        const add = document.getElementById('pub-profile-link-add');
        const doAdd = () => {
            const n = check();
            if (!n) { if (url && !url.value.trim()) setMsg('URL か ID を入れてください。', true); return; }
            const p = this._pubProfileGet();
            const cur = PublicProfile.normalizeLinks(p.links).links;
            const r = PublicProfile.normalizeLinks(cur.concat([n]));
            if (r.links.length === cur.length) {
                setMsg(n.kind === 'web' && cur.some(l => l.kind === 'web') ? 'Web サイトは1件までです。' : (cur.length >= PublicProfile.LIMITS.links ? 'リンクは5件までです。' : '同じリンクがもうあります。'), true);
                return;
            }
            p.links = r.links;
            if (url) url.value = '';
            setMsg('', false);
            this._pubProfileSave(p);
        };
        if (add) add.addEventListener('click', doAdd);
        if (url) url.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); doAdd(); } });
        const list = document.getElementById('pub-profile-links');
        if (list) list.addEventListener('click', (e) => {
            const b = e.target.closest('.pub-profile-link-del');
            if (!b) return;
            const p = this._pubProfileGet();
            const cur = PublicProfile.normalizeLinks(p.links).links;
            cur.splice(Number(b.dataset.idx), 1);
            p.links = cur;
            this._pubProfileSave(p, '外しました。次に公開すると反映されます。');
        });
        // 公開名義の保存 (bookshelf.js の change) にも、反映の時期を出す (02_設計 H-1・P14)
        const name = document.getElementById('setting-public-name');
        if (name) name.addEventListener('change', () => { if (this._pubProfileFlagOn()) this._pubProfileShowSaved(); });
    }

    // 公開で使う: 切り替えが入っている時だけ { publicProfile, profile } を返す。切ってあれば null (今と同じ出力)。
    _pubProfileForPublish() {
        if (!this._pubProfileFlagOn()) return null;
        const s = (this.userData && this.userData.settings) || {};
        const p = this._pubProfileGet();
        const name = PublicProfile.normalizeName(s.publicDisplayName || '');
        return {
            publicProfile: { bio: p.bio, links: p.links },
            profile: { displayName: name == null ? '' : name }
        };
    }
}

const _pubProfileDescriptors = Object.getOwnPropertyDescriptors(_PublicProfileMethods.prototype);
delete _pubProfileDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _pubProfileDescriptors);

// 公開の設定を開く時に、欄を配線して描く (元の openPublishSettingsModal の後に足すだけ)
(() => {
    const orig = VirtualBookshelf.prototype.openPublishSettingsModal;
    if (typeof orig !== 'function') return;
    VirtualBookshelf.prototype.openPublishSettingsModal = function (...args) {
        const r = orig.apply(this, args);
        try {
            this._pubProfileSetup();
            this._pubProfileRender();
            const saved = document.getElementById('pub-profile-saved');
            if (saved) saved.hidden = true;
        } catch (e) { console.error('公開プロフィールの欄を描けませんでした:', e); }
        return r;
    };
})();
