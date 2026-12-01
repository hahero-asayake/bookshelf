// 公開プロフィールの欄 (js/screens/public-profile.js・イシュー#808・02_設計 B/E/H/I)
// 「公開の設定」(#publish-settings-modal) の公開名義の下にある「プロフィール」の節 (自己紹介・SNSリンク) を動かす。
// 規則 (整える・検査する) は js/public-profile.js (PublicProfile) の1か所。ここは DOM と保存だけ。
// 正本は userData.settings.publicProfile ({ bio, links: [{ kind, url }], updatedAt })。保存は saveUserData を通す。
// 反映は「次に公開すると反映」(02_設計 H-1): 保存した時に欄の下へ文を出し、updatedAt が最後の公開より新しい間は
// 節の題の下に「まだ公開に反映していません」を出し続ける。
// アイコンの画像 (イシュー#814): 選ぶ→中央を正方形に切る→256×256 の PNG→PublicProfile.normalizeAvatar→版=SHA-256 の頭8桁→
//   publishArticleStore.saveAvatar で private/publish/avatar.json へ (settings には写さない)。外すは確認なしの1操作 (リンクの「外す」と同じ)。
//   切り替え bookshelf.flag.pubAvatar='0' で行を出さない。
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
        el.textContent = this._pubSavedText(msg || '保存しました。次に公開すると反映されます。');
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
        this._pubAvatarRender();
        this._pubProfileRenderPending();
        this._pubProfileRenderOpen();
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

    // 切り替え bookshelf.flag.pubPageReflect (イシュー#816・既定は入)。'0' で今の形＝頁だけの反映も未反映の1本化も出さない
    _pubPageReflectOn() {
        try { return window.localStorage.getItem('bookshelf.flag.pubPageReflect') !== '0'; } catch (_) { return true; }
    }

    // 名義・配色を変えた時刻を端末に控える (どちらも保存先に更新時刻を持たないため)。kind = 'name' | 'theme'
    _pubPageMarkChanged(kind) {
        try { window.localStorage.setItem(`bookshelf.pubPage.changedAt.${kind}`, String(Date.now())); } catch (_) {}
        if (typeof this._pubProfileRenderPending === 'function') this._pubProfileRenderPending();
    }

    // 自分のページに出る物を最後に変えた時刻 (未反映の判定の1か所・イシュー#816)。
    // プロフィール (publicProfile.updatedAt)・アイコン (avatar.json の updatedAt / 外した時刻) に、
    // 切り替えが入っている時は名義と配色を変えた時刻も足す。
    _pubPageChangedAt() {
        const a = this._pubAvatar;
        const ts = [this._pubProfileGet().updatedAt || 0, (a && a.updatedAt) || 0, this._pubAvatarRemovedAt || 0];
        if (this._pubPageReflectOn()) {
            for (const kind of ['name', 'theme']) {
                try { ts.push(Number(window.localStorage.getItem(`bookshelf.pubPage.changedAt.${kind}`)) || 0); } catch (_) {}
            }
        }
        return Math.max(...ts);
    }

    // まだ自分のページへ反映していない変更があるか (最後に反映・公開できた時刻より後に変えたか)
    _pubPageIsPending() {
        const t = this._pubPageChangedAt();
        return !!(t && t > this._pubProfileLastPublishedAt());
    }

    // 「まだ公開に反映していません」の印 (出すか出さないかは _pubPageIsPending だけで決める)
    _pubProfileRenderPending() {
        const pending = document.getElementById('pub-profile-pending');
        // 反映のボタンが出ている時は、その横の状態の1行が知らせる＝節の頭の旧い印は出さない
        if (pending) pending.hidden = this._pubReflectBarOn() || !this._pubPageIsPending();
        this._pubReflectBarRender();
    }

    // ===== イシュー#816: 箱の見た目と文言 (切り替え bookshelf.flag.pubSettingsLook・既定は切・'1' で入) =====
    // ハヘロ 2026-12-01 08:47 で見た目の案 (帯・リンクの1行) は退けられ、#817 が作り直す (この名前を引き継ぐ)。
    // 形の差し替えは css の .pub-look (リンクの欄の grid・帯の位置) と、ここの _pubLookApply の文言の表の2か所だけ。
    _pubLookOn() {
        try { return window.localStorage.getItem('bookshelf.flag.pubSettingsLook') === '1'; } catch (_) { return false; }
    }

    // 反映のボタン (自分のページに反映) を出すか: 反映の切り替えが入・プロフィールの欄が出ている時 (見た目の切り替えに依らない)。
    // 見た目が切の時はプロフィールの節の末尾、入の時は箱の下の帯 (#pub-reflect-slot-end) に置く。
    _pubReflectBarOn() { return this._pubPageReflectOn() && this._pubProfileFlagOn(); }

    // 保存の知らせ: 反映のボタンが出ている時は「次に公開すると反映されます」を言わない (反映はボタンの横で知らせる)
    _pubSavedText(msg) {
        if (!msg || !this._pubReflectBarOn()) return msg;
        return msg.replace(/\s*次に公開すると(本棚トップに)?反映されます。/, '');
    }

    _pubLookApply() {
        const modal = document.getElementById('publish-settings-modal');
        if (!modal) return;
        const on = this._pubLookOn();
        modal.classList.toggle('pub-look', on);
        if (!on || modal.dataset.pubLookApplied === '1') return;
        modal.dataset.pubLookApplied = '1';
        // 反映のボタンを箱の下の帯へ移す (既定＝見た目が切の時はプロフィールの節の末尾のまま)
        const bar = document.getElementById('pub-reflect-bar');
        const slot = document.getElementById('pub-reflect-slot-end');
        if (bar && slot) slot.appendChild(bar);
        const setText = (el, text) => { if (el) el.textContent = text; };
        const nameLabel = document.querySelector('label[for="setting-public-name"]');
        if (nameLabel && nameLabel.lastChild) nameLabel.lastChild.textContent = '公開する名前';
        const nameInput = document.getElementById('setting-public-name');
        setText(nameInput && nameInput.nextElementSibling, '自分のページの題と © に出ます。空ならアカウント名を使います。30字まで。');
        setText(document.querySelector('#pub-profile .pub-profile-hd + .publish-config-hint'), '自分のページの頭に出ます。');
        const lhd = document.getElementById('pub-profile-links-hd');
        if (lhd && lhd.firstChild && lhd.firstChild.nodeType === 3) lhd.firstChild.textContent = 'リンク ';
        setText(document.querySelector('#art-site-theme-toggle b'), '自分のページの色');
        setText(document.getElementById('art-site-theme-hint'), '保存しました。');
        // リンクを足す欄: 種類・URL・追加を1行 (登録済みの行と同じ列) に並べる
        const kind = document.getElementById('pub-profile-link-kind');
        const url = document.getElementById('pub-profile-link-url');
        const add = document.getElementById('pub-profile-link-add');
        const msg = document.getElementById('pub-profile-link-msg');
        if (kind && url && add && msg) {
            const row = document.createElement('div');
            row.className = 'pub-profile-link-addrow'; row.id = 'pub-profile-link-addrow';
            msg.parentNode.insertBefore(row, msg);
            row.append(kind, url, add);
            // 見出し (種類・URL か ID) は行に並べると要らない＝隠し、名前は aria-label で付ける (読み上げの名前は残す)
            kind.setAttribute('aria-label', 'リンクの種類');
            url.setAttribute('aria-label', 'URL または ID');
            for (const f of ['pub-profile-link-kind', 'pub-profile-link-url']) {
                const l = document.querySelector(`label[for="${f}"]`);
                if (l) l.classList.add('pub-look-hide');
            }
            url.placeholder = 'URL または ID';
            add.textContent = '追加';
        }
    }

    // 帯: 未反映の印・「自分のページに反映」・「自分のページを開く」
    _pubReflectBarRender(stateText) {
        const bar = document.getElementById('pub-reflect-bar');
        if (!bar) return;
        const on = this._pubReflectBarOn();
        bar.hidden = !on;
        // ボタンが出ている時は、旧い「自分のページを開く（今公開されている形）」をボタンの横の物に寄せる (css .pub-reflect-on)
        const modal = document.getElementById('publish-settings-modal');
        if (modal) modal.classList.toggle('pub-reflect-on', on);
        if (!on) return;
        const st = document.getElementById('pub-reflect-state');
        const pending = this._pubPageIsPending();
        bar.classList.toggle('is-pending', pending);
        if (st) st.textContent = stateText || (pending ? '自分のページにまだ出ていない変更があります（名前・自己紹介・アイコン・色）' : '自分のページは最新です');
        const open = document.getElementById('pub-reflect-open');
        const src = document.getElementById('pub-profile-open');
        if (open) {
            this._pubProfileRenderOpen();
            const href = src && !src.hidden ? src.getAttribute('href') : (this._pubReflectUrl || '');
            if (href && /^https:\/\//.test(href)) { open.href = href; open.hidden = false; } else { open.hidden = true; open.removeAttribute('href'); }
        }
    }

    _pubReflectBarSetup() {
        const btn = document.getElementById('pub-reflect-btn');
        if (!btn || btn.dataset.wired === '1') return;
        btn.dataset.wired = '1';
        const label = btn.textContent;
        const STAGE = { load: '記事を読んでいます…', build: 'ページを作っています…', send: '送っています…' };
        btn.addEventListener('click', async () => {
            if (btn.disabled) return;
            btn.disabled = true;
            btn.textContent = '反映しています…';
            try {
                const r = await this._pubPageReflect({
                    onProgress: (stage) => this._pubReflectBarRender(STAGE[stage] || ''),
                    onDone: ({ url }) => { if (url) this._pubReflectUrl = url; }
                });
                this._pubReflectBarRender(r && r.ok ? '反映しました' : '');
            } finally {
                btn.disabled = false;
                btn.textContent = label;
            }
        });
    }

    // 自分のページだけを反映する (イシュー#816)。前の確かめ・flush は公開と同じ (_runPublishExport の pageOnly)。
    // 済んだら「反映しました」と「自分のページを開く」を出す。出す場所は opts.onDone で差し替えられる (箱の形は step4 で決める)。
    async _pubPageReflect({ onProgress = null, onDone = null } = {}) {
        if (!this._pubPageReflectOn() || typeof this._runPublishExport !== 'function') return { ok: false, reason: 'flag' };
        const r = await this._runPublishExport({ pageOnly: true, onProgress });
        if (r && r.ok) {
            this._pubProfileRenderPending();
            this._pubProfileRenderOpen();
            const url = (r.result && (r.result.publicUrl || r.result.siteUrl)) || '';
            if (typeof onDone === 'function') { try { onDone({ url, result: r.result }); } catch (_) {} }
            else this._pubProfileShowSaved('反映しました。');
        }
        return r;
    }

    // 「自分の頁を開く」(P15): ハブにログイン済みで公開先の URL が分かる時だけ
    _pubProfileRenderOpen() {
        const a = document.getElementById('pub-profile-open');
        if (!a) return;
        let url = '';
        try {
            const cfg = (typeof SyncConfigManager !== 'undefined') ? SyncConfigManager.load() : null;
            const hub = (cfg && cfg.hub) || {};
            const target = (cfg && cfg.publish && cfg.publish.target) || 'hub';
            if (hub.key && target === 'hub') url = hub.bookshelfBase || hub.publicBase || '';
        } catch (_) { url = ''; }
        if (!/^https:\/\//.test(url)) { a.hidden = true; a.removeAttribute('href'); return; }
        a.href = url;
        a.hidden = false;
    }

    _pubAvatarOn() { return this._pubProfileFlagOn() && PublicProfile.avatarFlagOn() && !!this.publishArticleStore; }

    // 見本 (丸): 画像が在れば img、無ければ頭文字と色 (公開の頁と同じ色)
    _pubAvatarRender() {
        const box = document.getElementById('pub-avatar');
        if (!box) return;
        const on = this._pubAvatarOn();
        box.hidden = !on;
        if (!on) return;
        const pv = document.getElementById('pub-avatar-preview');
        const del = document.getElementById('pub-avatar-del');
        const a = this._pubAvatar;
        if (pv) {
            pv.textContent = '';
            pv.className = 'pub-avatar-preview';
            if (a && a.png) {
                const img = document.createElement('img');
                img.src = `data:image/png;base64,${a.png}`;
                img.alt = '';
                img.width = 44; img.height = 44;
                pv.appendChild(img);
                pv.dataset.state = 'img';
            } else {
                const name = ((this.userData && this.userData.settings) || {}).publicDisplayName || '';
                pv.classList.add(`pp-c${PublicProfile.colorIndex(name)}`);
                pv.textContent = PublicProfile.initial(name);
                pv.dataset.state = 'initial';
            }
        }
        if (del) del.hidden = !(a && a.png);
    }

    // avatar.json を読み直す (開く時)。読めない時は見本を頭文字にして理由を出す
    async _pubAvatarLoad() {
        if (!this._pubAvatarOn()) return;
        try {
            const a = await this.publishArticleStore.loadAvatar();
            this._pubAvatar = (a && PublicProfile.normalizeAvatar(a)) ? a : null;
        } catch (e) {
            console.warn('アイコンを読めませんでした:', e);
            this._pubAvatar = null;
            this._pubAvatarMsg('アイコンを読めませんでした。保存先の接続を確かめてください。', true);
        }
        this._pubAvatarRender();
        this._pubProfileRenderPending();
    }

    _pubAvatarMsg(text, bad) {
        const m = document.getElementById('pub-avatar-msg');
        if (!m) return;
        m.textContent = this._pubSavedText(text || '');
        m.classList.toggle('is-bad', !!bad);
    }

    // 画像 (File) → { v, png } (256×256 の PNG・base64)。読めない・検査に落ちる時は null
    static async avatarFromFile(file) {
        if (!file) return null;
        let src;
        try { src = await createImageBitmap(file); } catch (_) { return null; }
        const w = src.width, h = src.height;
        if (!w || !h) return null;
        const s = Math.min(w, h);
        const px = PublicProfile.LIMITS.avatarPx;
        const cv = document.createElement('canvas');
        cv.width = px; cv.height = px;
        const ctx = cv.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, Math.floor((w - s) / 2), Math.floor((h - s) / 2), s, s, 0, 0, px, px);
        if (typeof src.close === 'function') src.close();
        const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
        if (!blob) return null;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        const png = btoa(bin);
        let v = '';
        try {
            const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            v = Array.from(d.slice(0, 4), (x) => x.toString(16).padStart(2, '0')).join('');
        } catch (_) {
            let hh = 0x811c9dc5;
            for (let i = 0; i < bytes.length; i++) { hh ^= bytes[i]; hh = Math.imul(hh, 0x01000193) >>> 0; }
            v = hh.toString(16).padStart(8, '0');
        }
        return PublicProfile.normalizeAvatar({ v, png });
    }

    async _pubAvatarPick(file) {
        const a = await _PublicProfileMethods.avatarFromFile(file);
        if (!a) { this._pubAvatarMsg('この画像は読めませんでした。PNG・JPEG・WebP・GIF の画像を選んでください。', true); return; }
        try {
            this._pubAvatar = await this.publishArticleStore.saveAvatar(a);
        } catch (e) {
            console.warn('アイコンを保存できませんでした:', e);
            this._pubAvatarMsg('アイコンを保存できませんでした。もう一度選んでください。', true);
            return;
        }
        this._pubAvatarRemovedAt = 0;
        this._pubAvatarRender();
        this._pubProfileRenderPending();
        this._pubAvatarMsg('保存しました。次に公開すると反映されます。', false);
    }

    async _pubAvatarRemove() {
        try {
            await this.publishArticleStore.deleteAvatar();
        } catch (e) {
            console.warn('アイコンを外せませんでした:', e);
            this._pubAvatarMsg('アイコンを外せませんでした。もう一度押してください。', true);
            return;
        }
        this._pubAvatar = null;
        this._pubAvatarRemovedAt = Date.now();
        this._pubAvatarRender();
        this._pubProfileRenderPending();
        this._pubAvatarMsg('外しました。次に公開すると反映されます。', false);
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
        if (name) name.addEventListener('change', () => { if (this._pubProfileFlagOn()) { this._pubProfileShowSaved(); this._pubAvatarRender(); } });
        // アイコン: ボタンから隠した file を開く・選んだらその場で切って保存 (切り抜きの画面は挟まない)
        const pick = document.getElementById('pub-avatar-pick');
        const file = document.getElementById('pub-avatar-file');
        const delA = document.getElementById('pub-avatar-del');
        if (pick && file) pick.addEventListener('click', () => { this._pubAvatarMsg('', false); file.click(); });
        if (file) file.addEventListener('change', async () => {
            const f = file.files && file.files[0];
            file.value = '';
            if (f) await this._pubAvatarPick(f);
        });
        if (delA) delA.addEventListener('click', () => this._pubAvatarRemove());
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
            this._pubLookApply();
            this._pubReflectBarSetup();
            this._pubProfileRender();
            const saved = document.getElementById('pub-profile-saved');
            if (saved) saved.hidden = true;
            this._pubAvatarMsg('', false);
            this._pubAvatarLoad();
        } catch (e) { console.error('公開プロフィールの欄を描けませんでした:', e); }
        return r;
    };
})();
