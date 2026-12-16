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

// 案C (#817) のリンクの行の頭の絵。js/icons.js に在る Lucide の名前だけ。無い種類は globe
const PUB_LINK_ICON = { github: 'github' };
// 競り合い (別の端末の変更を打った方で置き換えた) の時の題の下の知らせ (イシュー#901)
const PUB_FIELD_OVERWRITE_MSG = '別の端末での変更を、この入力で置き換えました。次に公開すると反映されます。';

// 公開名義が空で公開を止めた時の案内 (イシュー#904・_guidePublicName)
const PUB_NAME_NEED_TITLE = '公開名義を入れてください';
const PUB_NAME_NEED_BODY = '公開ページに出す名前（公開名義）が空です。公開の設定で入れてから、もう一度公開してください。';
const PUB_NAME_NEED_NOTE = '公開するには公開名義を入れてください。';

// アイコン (avatar.json) を読めずにアイコンなしで出した時の知らせ (イシュー#862)。exporter の result.avatarLoadFailed を見て出す。
// publish＝記事の公開・更新 (_runPublishExport の warn の toast)。reflect＝［自分のページに反映］(題の下の状態の1行・#820 の作り)。
const PUB_AVATAR_LOAD_FAILED_MSG = {
    publish: 'アイコンを読み込めなかったため、アイコンなしで公開しました。もう一度公開すると、アイコンが戻ります。',
    reflect: '反映しました。アイコンは読み込めなかったため、アイコンなしで出しています。もう一度押すと戻ります。',
};

// 公開・反映の戻り値 ({ ok, result }) が「アイコンを読めずに出した」回か (イシュー#862)
function _pubAvatarLoadFailed(r) { return !!(r && r.ok && r.result && r.result.avatarLoadFailed); }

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
        if (this._pubFieldSyncOn()) { if (bio && !this._pubFieldEdited('bio')) this._pubFieldPut('bio', p.bio); }
        else if (bio && document.activeElement !== bio) bio.value = p.bio;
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
                // 案C (#817): 行の頭に種類の絵 (Lucide。専用の絵が無い種類は globe)。'0' の形では付けない
                if (this._pubLookOn()) {
                    const ic = document.createElement('span');
                    ic.className = 'pub-profile-link-ic'; ic.setAttribute('aria-hidden', 'true');
                    ic.innerHTML = `<span class="h-icon" data-icon="${PUB_LINK_ICON[l.kind] || 'globe'}" data-icon-size="20"></span>`;
                    row.append(ic);
                }
                row.append(name, label, del);
                list.appendChild(row);
            });
            if (this._pubLookOn() && typeof window.applyIcons === 'function') { try { window.applyIcons(list); } catch (_) {} }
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
        // 指紋の判定 (イシュー#900) は配色の今の値が要る＝保存の後に呼ばれるので読み直して描き直す
        if (kind === 'theme' && this._pubPageTheme !== undefined) this._pubPageThemeLoad().then(() => this._pubProfileRenderPending());
    }

    // ===== イシュー#900: 未反映の判定を保存先 private/publish/page.json の指紋で決める (切り替え bookshelf.flag.pubPageKey) =====
    // _pubPageRec: undefined=読んでいる途中／null=無い・読めない (時刻の判定に落ちる)／{ key }=最後に出した中身の指紋。
    // _pubPageTheme: 配色の今の値 (undefined=読んでいる途中)。開く時に _pubPageLoad で読み、反映に成功したら結果の pageKey を入れる。
    _pubPageKeyOn() {
        return typeof PublicProfile !== 'undefined' && typeof PublicProfile.pageKey === 'function' && typeof PublishOgpImage !== 'undefined' && PublicProfile.pageKeyFlagOn() && this._pubPageReflectOn();
    }

    async _pubPageThemeLoad() {
        try { this._pubPageTheme = await this.publishArticleStore.loadSiteTheme(); } catch (_) { this._pubPageTheme = ''; }
    }

    // 開く時に page.json・配色・アイコンを読む。読み終える前は状態の1行を空にする (_pubPageKeyState='loading')
    async _pubPageLoad() {
        const keyOn = this._pubPageKeyOn() && this.publishArticleStore && typeof this.publishArticleStore.loadPagePublished === 'function';
        this._pubPageRec = keyOn ? undefined : null;
        this._pubPageTheme = keyOn ? undefined : '';
        this._pubAvatarLoading = true;
        this._pubProfileRenderPending();
        const readRec = async () => {
            if (!keyOn) return;
            let rec = null;
            try { rec = await this.publishArticleStore.loadPagePublished(); } catch (e) { console.warn('page.json を読めませんでした (時刻の判定に落とす):', e); rec = null; }
            // 読んでいる間に反映が済んでいたら、そちらの値を残す
            if (this._pubPageRec === undefined) this._pubPageRec = rec;
        };
        await Promise.all([
            this._pubAvatarLoad().finally(() => { this._pubAvatarLoading = false; }),
            readRec(),
            keyOn ? this._pubPageThemeLoad() : Promise.resolve()
        ]);
        this._pubProfileRenderPending();
    }

    // 開いている間に保存先の読み直し (_applyLoadedState の末尾の books:changed) で settings が変わったら、状態の1行の判定を取り直す。
    // 再読込の直後は端末の控えの settings で開くため、後から届いた別端末の変更を拾う (イシュー#900 step5)。欄は描き直さない。
    _pubPageWatchReload() {
        if (this._pubPageReloadOff || !this.pluginAPI || typeof this.pluginAPI.on !== 'function') return;
        this._pubPageReloadOff = this.pluginAPI.on('books:changed', () => this._pubSettingsResync());
    }

    // 公開の設定が開いていれば、届いた settings に欄と状態の1行を合わせる (1か所)。
    // 呼ぶ所: 読み直し (books:changed) と、書き込み時の衝突の項目ごとの合わせ (_applyMergedRemote・イシュー#904)
    _pubSettingsResync() {
        const modal = document.getElementById('publish-settings-modal');
        if (!modal || !modal.classList.contains('show')) return;
        try { this._pubFieldsSync(); } catch (e) { console.warn('公開の設定の欄を合わせられませんでした:', e); }
        try { this._pubProfileRenderPending(); } catch (e) { console.warn('公開の設定の状態を取り直せませんでした:', e); }
    }

    // ===== イシュー#901: 名前・自己紹介の欄と、開いている間に届いた別の端末の変更 (切り替え bookshelf.flag.pubFieldSync) =====
    // アプリが欄へ値を入れる所は _pubFieldPut の1か所で、入れた値を this._pubFieldBase に控える。
    // 打っている途中＝そろえた今の欄 !== 控え (focus では決めない)。確定は PublicProfile.fieldCommit で欄ごとに決める。
    _pubFieldSyncOn() {
        return typeof PublicProfile !== 'undefined' && typeof PublicProfile.fieldCommit === 'function' && PublicProfile.fieldSyncFlagOn();
    }

    _pubFieldEl(kind) {
        return document.getElementById(kind === 'name' ? 'setting-public-name' : 'pub-profile-bio');
    }

    // 比べる前にそろえる。名前は保存と同じ trim、自己紹介は normalizeBio (上限超えで null の時は打った文のまま比べる)
    _pubFieldNorm(kind, v) {
        const s = String(v == null ? '' : v);
        if (kind === 'name') return s.trim();
        const n = PublicProfile.normalizeBio(s);
        return n == null ? s : n;
    }

    _pubFieldTheirs(kind) {
        if (kind === 'name') return String(((this.userData && this.userData.settings) || {}).publicDisplayName || '');
        return this._pubProfileGet().bio || '';
    }

    _pubFieldPut(kind, value) {
        const el = this._pubFieldEl(kind);
        if (!el) return;
        const v = String(value == null ? '' : value);
        if (el.value !== v) el.value = v;
        if (!this._pubFieldBase) this._pubFieldBase = {};
        this._pubFieldBase[kind] = this._pubFieldNorm(kind, v);
        this._pubFieldNote(kind, false);
        if (kind === 'bio') this._pubProfileBioCount();
    }

    _pubFieldEdited(kind) {
        const el = this._pubFieldEl(kind);
        const base = this._pubFieldBase && this._pubFieldBase[kind];
        if (!el || base === undefined) return false;
        return this._pubFieldNorm(kind, el.value) !== base;
    }

    // 欄のすぐ下の一言 (案N2)。形は欄の下の文 (リンクの #pub-profile-link-msg) と同じ publish-config-hint
    _pubFieldNote(kind, on) {
        const el = this._pubFieldEl(kind);
        if (!el) return;
        const id = `${el.id}-note`;
        let note = document.getElementById(id);
        if (!on) { if (note) { note.hidden = true; note.textContent = ''; } return; }
        if (!note) {
            note = document.createElement('small');
            note.id = id; note.className = 'publish-config-hint pub-field-note'; note.setAttribute('role', 'status');
        }
        // 自己紹介は字数の行の下、名前は欄の下 (案C で欄が動いても欄の隣に置き直す)
        const after = kind === 'bio' ? (document.getElementById('pub-profile-bio-count') || el) : el;
        if (after.nextElementSibling !== note) after.insertAdjacentElement('afterend', note);
        const wasShown = note.isConnected && !note.hidden && note.textContent !== '';
        note.textContent = '別の端末で変わりました。このまま確定すると、今の入力で置き換えます。';
        note.hidden = false;
        // 出した時だけ、一言が見える所まで寄せる (スマホで下の固定の帯に隠れない・余白は css の scroll-margin-bottom)。
        // scrollIntoView は focus も打った値も動かさない
        if (!wasShown && typeof note.scrollIntoView === 'function') note.scrollIntoView({ block: 'nearest' });
    }

    // 読み直しで届いた値を欄に合わせる (同期の1か所・_pubPageWatchReload の口から)。打っている欄は残して一言を出す
    _pubFieldsSync() {
        if (!this._pubFieldSyncOn()) return;
        if (typeof this._reflectPublicNameField === 'function') this._reflectPublicNameField();
        this._pubProfileRender();   // 自己紹介 (打っていなければ) とリンクの一覧
        for (const kind of ['name', 'bio']) this._pubFieldCheck(kind);
    }

    // 1つの欄の判定: 打っていなければ届いた値に、打っていて届いた値が控えと違えば一言
    _pubFieldCheck(kind) {
        if (!this._pubFieldEl(kind)) return;
        const theirs = this._pubFieldTheirs(kind);
        if (!this._pubFieldEdited(kind)) { this._pubFieldPut(kind, theirs); return; }
        this._pubFieldNote(kind, this._pubFieldNorm(kind, theirs) !== this._pubFieldBase[kind]);
    }

    // 確定 (change) の決め方。返り値 'none' | 'skip' | 'save' | 'overwrite'。'skip' はここで欄を届いた値にする。
    // 書くのは呼ぶ側 (名前＝js/bookshelf.js・自己紹介＝_pubProfileSetup)。書いた後は _pubFieldCommitted で控えを書いた値にする
    _pubFieldDecide(kind) {
        const el = this._pubFieldEl(kind);
        const theirs = this._pubFieldTheirs(kind);
        const base = this._pubFieldBase && this._pubFieldBase[kind] !== undefined ? this._pubFieldBase[kind] : this._pubFieldNorm(kind, theirs);
        const r = PublicProfile.fieldCommit({ base, mine: el ? el.value : '', theirs }, (v) => this._pubFieldNorm(kind, v));
        if (r === 'skip') this._pubFieldPut(kind, theirs);
        else if (r === 'none') { if (!this._pubFieldBase) this._pubFieldBase = {}; this._pubFieldBase[kind] = this._pubFieldNorm(kind, theirs); this._pubFieldNote(kind, false); }
        return r;
    }

    _pubFieldCommitted(kind, written) {
        if (!this._pubFieldBase) this._pubFieldBase = {};
        this._pubFieldBase[kind] = this._pubFieldNorm(kind, written);
        this._pubFieldNote(kind, false);
    }

    // 'time'＝今の時刻の判定／'loading'＝読んでいる途中／'key'＝指紋で比べる
    _pubPageKeyState() {
        if (!this._pubPageKeyOn() || this._pubPageRec === null) return 'time';
        if (this._pubPageRec === undefined || this._pubPageTheme === undefined || this._pubAvatarLoading) return 'loading';
        return 'key';
    }

    // 今の入力の指紋 (exporter の _prepare と同じ入力・PublicProfile.pageKey)
    _pubPageCurrentKey() {
        const pubProfile = this._pubProfileForPublish();
        const avatarOn = !!pubProfile && PublicProfile.avatarFlagOn();
        const a = avatarOn ? this._pubAvatar : null;
        return PublicProfile.pageKey({ pubProfile, avatar: a && a.v ? { v: a.v } : null, themeColor: this._pubPageTheme || '' });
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
        const st = this._pubPageKeyState();
        if (st === 'key') return this._pubPageCurrentKey() !== this._pubPageRec.key;
        if (st === 'loading') return false;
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

    // ===== イシュー#817: 公開の設定の見た目 (案C・切り替え bookshelf.flag.pubSettingsLook・既定は入・'0' で #816 の既定の形) =====
    // ハヘロ決裁 2026-12-02 09:20「おすすめでよい」: 全画面 (PC も中身は 720px で中央)・入力はその場で保存のまま・
    // 頭の右に［自分のページを開く］［自分のページに反映］(スマホ＝viewport.isNarrow は下端の帯)・円にカメラの印・［外す］は画像がある時だけ円の横・
    // リンクは URL を貼る (ID だけの時に種類を選ぶ)。#816 の採らなかった見た目 (リンクの1行・箱の下の帯) は消した。
    // 形は css の .pub-look と、ここの _pubLookApply (部品の置き場と文言) の2か所だけ。部品の ID・配線は今のまま使う。
    _pubLookOn() {
        try { return window.localStorage.getItem('bookshelf.flag.pubSettingsLook') !== '0'; } catch (_) { return true; }
    }

    // 反映のボタン (自分のページに反映) を出すか: 反映の切り替えが入・プロフィールの欄が出ている時 (見た目の切り替えに依らない)。
    _pubReflectBarOn() { return this._pubPageReflectOn() && this._pubProfileFlagOn(); }

    // 保存の知らせ: 反映のボタンが出ている時は「次に公開すると反映されます」を言わない (反映はボタンの横で知らせる)
    _pubSavedText(msg) {
        if (!msg || !this._pubReflectBarOn()) return msg;
        return msg.replace(/\s*次に公開すると(本棚トップに)?反映されます。/, '');
    }

    // 保存の成功の知らせの出し先 (イシュー#820・この1か所で決める): 案C で題の下の行 (#pub-look-top) に #pub-profile-saved がある時は、
    // アイコン・配色の「保存しました。」「外しました。」も欄の横に出さず題の下の1行へまとめる (K5)。'0' (#816 の形) と行が無い時は false＝今のまま欄の横。
    // 失敗の理由はどの入力が落ちたかを示すため、呼ぶ側で欄の横に残す。
    _pubSavedToTop() {
        if (!this._pubLookOn()) return false;
        const saved = document.getElementById('pub-profile-saved');
        return !!(saved && saved.closest('#pub-look-top'));
    }

    // リンクの欄 (案C): URL を貼った時は種類を URL のホストから付け、種類の選びは隠す。ID だけの時だけ種類を選ばせる。
    // 返り値: 種類の選びを出すか (見た目が切の時は何もしない＝今の形)
    _pubLinkAutoKind() {
        if (!this._pubLookOn()) return true;
        const url = document.getElementById('pub-profile-link-url');
        const kindSel = document.getElementById('pub-profile-link-kind');
        const wrap = document.getElementById('pub-look-kindrow');
        if (!url || !kindSel) return true;
        const raw = url.value.trim();
        const isUrl = /^https?:\/\//i.test(raw);
        if (isUrl) {
            const k = PublicProfile.kindOfUrl(raw);
            if (k && kindSel.value !== k) kindSel.value = k;
        }
        const show = !!raw && !isUrl;
        if (wrap) wrap.hidden = !show;
        return show;
    }

    _pubLookApply() {
        const modal = document.getElementById('publish-settings-modal');
        if (!modal) return;
        const on = this._pubLookOn();
        modal.classList.toggle('pub-look', on);
        if (!on || modal.dataset.pubLookApplied === '1') return;
        modal.dataset.pubLookApplied = '1';
        const $ = (id) => document.getElementById(id);
        const content = modal.querySelector('.modal-content');
        const cfg = modal.querySelector('.publish-config');
        const setText = (el, text) => { if (el) el.textContent = text; };
        // 頭 (56px): ← 公開の一覧 (閉じるボタンと同じ道＝Surface の exit)・題・右に開く/反映 (PC)
        const hd = document.createElement('div');
        hd.className = 'pub-look-hd'; hd.id = 'pub-look-hd';
        const back = document.createElement('button');
        back.type = 'button'; back.className = 'pub-look-back'; back.id = 'pub-look-back';
        back.setAttribute('aria-label', '公開の一覧へ戻る');
        back.innerHTML = '<span class="h-icon" data-icon="arrow-left" data-icon-size="20"></span><span class="pub-look-back-t">公開の一覧</span>';
        back.addEventListener('click', () => { const c = $('publish-settings-close'); if (c) c.click(); });
        const h2 = document.createElement('h2'); h2.textContent = '公開の設定';
        const right = document.createElement('div'); right.className = 'pub-look-hd-r'; right.id = 'pub-look-hd-r';
        hd.append(back, h2, right);
        content.prepend(hd);
        // 保存の状態と未反映の知らせは題の下の1行 (K5)
        const top = document.createElement('div'); top.className = 'pub-look-top'; top.id = 'pub-look-top';
        cfg.prepend(top);
        const saved = $('pub-profile-saved'); if (saved) top.appendChild(saved);
        const st = $('pub-reflect-state'); if (st) top.appendChild(st);
        // 反映のボタンと開くリンク: PC は頭の右・スマホは下端の帯 (幅が変わったら置き直す)
        const bar = $('pub-reflect-bar');
        const btns = bar && bar.querySelector('.pub-reflect-btns');
        const slot = $('pub-reflect-slot-end');
        if (bar && slot) slot.appendChild(bar);
        const vp = window.viewport;
        // ［自分のページを開く］: 頭の右では副ボタン (外へ出る印つき)・下端の帯では文字のリンク (案C の画像どおり)
        const openA = $('pub-reflect-open');
        if (openA && !openA.querySelector('.pub-look-open-ic')) {
            const oi = document.createElement('span');
            oi.className = 'pub-look-open-ic'; oi.setAttribute('aria-hidden', 'true');
            oi.innerHTML = '<span class="h-icon" data-icon="external-link" data-icon-size="14"></span>';
            openA.prepend(oi);
        }
        const place = () => {
            if (!btns) return;
            const narrow = !!(vp && vp.isNarrow());
            if (narrow) { if (btns.parentNode !== bar) bar.appendChild(btns); }
            else if (btns.parentNode !== right) right.appendChild(btns);
            if (openA) { openA.classList.toggle('btn', !narrow); openA.classList.toggle('btn-secondary', !narrow); }
        };
        place();
        if (vp) vp.onChange(place);
        // アイコン: 円 (80px) を押すと画像を選ぶ (今の［画像を選ぶ］と同じ道)。右下にカメラの印。［外す］は画像がある時だけ円の横
        const pv = $('pub-avatar-preview');
        const pick = $('pub-avatar-pick');
        if (pv && pick) {
            const circle = document.createElement('button');
            circle.type = 'button'; circle.className = 'pub-look-circle'; circle.id = 'pub-look-circle';
            circle.setAttribute('aria-label', 'アイコンの画像を選ぶ');
            pv.parentNode.insertBefore(circle, pv);
            const cam = document.createElement('span');
            cam.className = 'pub-look-cam'; cam.setAttribute('aria-hidden', 'true');
            cam.innerHTML = '<span class="h-icon" data-icon="camera" data-icon-size="14"></span>';
            circle.append(pv, cam);
            circle.addEventListener('click', () => pick.click());
            pick.classList.add('pub-look-hide');
        }
        // 名前の欄を自己紹介の上 (アイコンの後) へ
        const nameLabel = document.querySelector('label[for="setting-public-name"]');
        const nameInput = $('setting-public-name');
        const nameHint = nameInput && nameInput.nextElementSibling;
        const bioLabel = document.querySelector('label[for="pub-profile-bio"]');
        if (nameLabel && nameInput && bioLabel) {
            bioLabel.parentNode.insertBefore(nameLabel, bioLabel);
            bioLabel.parentNode.insertBefore(nameInput, bioLabel);
            if (nameHint) bioLabel.parentNode.insertBefore(nameHint, bioLabel);
        }
        if (nameLabel && nameLabel.lastChild) nameLabel.lastChild.textContent = '公開する名前';
        setText(nameHint, '自分のページの題と © に出ます。公開するには入力が必要です。30字まで。');
        setText(document.querySelector('#pub-profile .pub-profile-hd + .publish-config-hint'), '自分のページの頭に出ます。');
        // リンク: 題の下の行に件数・URL を貼る欄と［追加］を1行・ID だけの時に種類を選ぶ
        const lhd = $('pub-profile-links-hd');
        if (lhd && lhd.firstChild && lhd.firstChild.nodeType === 3) lhd.firstChild.textContent = 'リンク ';
        const kind = $('pub-profile-link-kind');
        const url = $('pub-profile-link-url');
        const add = $('pub-profile-link-add');
        const msg = $('pub-profile-link-msg');
        if (kind && url && add && msg) {
            const row = document.createElement('div');
            row.className = 'pub-look-addrow'; row.id = 'pub-look-addrow';
            msg.parentNode.insertBefore(row, msg);
            row.append(url, add);
            const kr = document.createElement('div');
            kr.className = 'pub-look-kindrow'; kr.id = 'pub-look-kindrow'; kr.hidden = true;
            const kl = document.querySelector('label[for="pub-profile-link-kind"]');
            if (kl) { kl.textContent = '種類（ID だけの時）'; kr.appendChild(kl); }
            kr.appendChild(kind);
            row.parentNode.insertBefore(kr, msg);
            const ul = document.querySelector('label[for="pub-profile-link-url"]');
            if (ul) ul.classList.add('pub-look-hide');
            url.setAttribute('aria-label', 'リンクの URL');
            url.placeholder = 'URL を貼る（例: https://x.com/yourname）';
            add.textContent = '追加';
            url.addEventListener('input', () => this._pubLinkAutoKind());
        }
        // 色の題
        setText(document.querySelector('#art-site-theme-toggle b'), '自分のページの色');
        if (typeof window.applyIcons === 'function') { try { window.applyIcons(content); } catch (_) {} }
    }

    // 帯: 未反映の印・「自分のページに反映」・「自分のページを開く」
    _pubReflectBarRender(stateText) {
        const bar = document.getElementById('pub-reflect-bar');
        if (!bar) return;
        const on = this._pubReflectBarOn();
        bar.hidden = !on;
        // 案C (#817) で頭の右と題の下へ出した物も、ボタンが出ない時は隠す
        const hdr = document.getElementById('pub-look-hd-r'); if (hdr) hdr.hidden = !on;
        const st0 = document.getElementById('pub-reflect-state'); if (st0) st0.hidden = !on;
        // ボタンが出ている時は、旧い「自分のページを開く（今公開されている形）」をボタンの横の物に寄せる (css .pub-reflect-on)
        const modal = document.getElementById('publish-settings-modal');
        if (modal) modal.classList.toggle('pub-reflect-on', on);
        if (!on) return;
        const st = document.getElementById('pub-reflect-state');
        const pending = this._pubPageIsPending();
        bar.classList.toggle('is-pending', pending);
        if (st) st.classList.toggle('is-pending', pending);
        // 読んでいる途中 (イシュー#900) は空にする (新しい文は足さない)
        const loading = !stateText && this._pubPageKeyState() === 'loading';
        if (st) st.textContent = stateText || (loading ? '' : (pending ? '自分のページにまだ出ていない変更があります（名前・自己紹介・アイコン・色）' : '自分のページは最新です'));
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
                this._pubReflectBarRender(r && r.ok ? (_pubAvatarLoadFailed(r) ? PUB_AVATAR_LOAD_FAILED_MSG.reflect : '反映しました') : '');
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
            // 出した中身の指紋を控えに入れる＝読み直さずに「最新」にする (イシュー#900)
            if (r.result && r.result.pageKey) this._pubPageRec = { v: 1, key: r.result.pageKey };
            this._pubProfileRenderPending();
            this._pubProfileRenderOpen();
            const url = (r.result && (r.result.publicUrl || r.result.siteUrl)) || '';
            if (typeof onDone === 'function') { try { onDone({ url, result: r.result }); } catch (_) {} }
            else this._pubProfileShowSaved(_pubAvatarLoadFailed(r) ? PUB_AVATAR_LOAD_FAILED_MSG.reflect : '反映しました。');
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
        // 成功の知らせは案C では題の下の1行へ (イシュー#820・_pubSavedToTop)。欄の横は空にする
        if (text && !bad && this._pubSavedToTop()) { this._pubProfileShowSaved(text); text = ''; }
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
                if (this._pubFieldSyncOn()) {
                    // 欄ごとの確かめ (イシュー#901): 変えていない欄で届いた値を潰さない・両方が変わったら打った方を書いて知らせる
                    const r = this._pubFieldDecide('bio');
                    if (r === 'none' || r === 'skip') return;
                    p.bio = v;
                    this._pubFieldCommitted('bio', v);
                    this._pubProfileSave(p, r === 'overwrite' ? PUB_FIELD_OVERWRITE_MSG : undefined);
                    return;
                }
                if (v === p.bio) return;
                p.bio = v;
                this._pubProfileSave(p);
            });
            // 欄を離れた時もその欄だけ判定する (打って元に戻した欄を届いた値にする・イシュー#901)
            bio.addEventListener('blur', () => { if (this._pubFieldSyncOn()) this._pubFieldCheck('bio'); });
        }
        const url = document.getElementById('pub-profile-link-url');
        const kindSel = document.getElementById('pub-profile-link-kind');
        const check = () => {
            const raw = url ? url.value : '';
            if (!raw.trim()) { setMsg('', false); return null; }
            this._pubLinkAutoKind();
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
        // 欄ごとの確かめ (イシュー#901) で書かなかった時は知らせない・置き換えた時はその文 (決めるのは js/bookshelf.js の change が先)
        if (name) name.addEventListener('change', () => {
            if (!this._pubProfileFlagOn()) return;
            const r = this._pubFieldSyncOn() ? this._pubNameCommitResult : 'save';
            if (r === 'none' || r === 'skip') return;
            this._pubProfileShowSaved(r === 'overwrite' ? PUB_FIELD_OVERWRITE_MSG : undefined);
            this._pubAvatarRender();
        });
        if (name) name.addEventListener('blur', () => { if (this._pubFieldSyncOn()) this._pubFieldCheck('name'); });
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

    // 公開名義が空で公開を止めた時の案内 (イシュー#904・_runPublishExport の門から呼ぶ)。
    // 公開の設定がもう開いている時 (［自分のページに反映］) は確認を出さず、名前の欄へ寄せて欄の下に一言。
    // それ以外は確認を出し、「公開の設定を開く」で今の面の上に公開の設定を積む (記事の公開パネルの「設定で変更」と同じ・下の面は閉じない)。
    async _guidePublicName() {
        const modal = document.getElementById('publish-settings-modal');
        if (!(modal && modal.classList.contains('show'))) {
            const ok = await window.confirmDialog({
                title: PUB_NAME_NEED_TITLE, message: PUB_NAME_NEED_BODY,
                okLabel: '公開の設定を開く', cancelLabel: '閉じる'
            });
            if (!ok) return false;
            this.openPublishSettingsModal();
        }
        this._pubNameNeedShow(true);
        return true;
    }

    // 名前の欄へ focus する (記事の公開パネルの「公開の設定を開く」と案内から)。開いた直後の focus の移りの後にもう一度当てる
    _pubNameFocus() {
        const el = document.getElementById('setting-public-name');
        if (!el) return;
        const go = () => { try { el.focus({ preventScroll: false }); } catch (_) {} };
        go();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go);
    }

    // 名前の欄の下の一言「公開するには公開名義を入れてください。」(#setting-public-name-need)。
    // 形は欄の下の文 (#901 の pub-field-note) と同じ。名前を入れて確定 (change) したら隠す
    _pubNameNeedShow(on) {
        const el = document.getElementById('setting-public-name');
        let note = document.getElementById('setting-public-name-need');
        if (!on) { if (note) { note.hidden = true; note.textContent = ''; } return; }
        if (!el) return;
        if (!note) {
            note = document.createElement('small');
            note.id = 'setting-public-name-need'; note.className = 'publish-config-hint pub-field-note'; note.setAttribute('role', 'status');
        }
        if (el.nextElementSibling !== note) el.insertAdjacentElement('afterend', note);
        note.textContent = PUB_NAME_NEED_NOTE;
        note.hidden = false;
        if (!this._pubNameNeedWired) {
            this._pubNameNeedWired = true;
            el.addEventListener('change', () => {
                if (PublicProfile.publishName({ publicDisplayName: el.value })) this._pubNameNeedShow(false);
            });
        }
        this._pubNameFocus();
        if (typeof note.scrollIntoView === 'function') note.scrollIntoView({ block: 'nearest' });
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

// イシュー#966: push の道では、名前・自己紹介・アイコンはハブの管理画面 (/me?tab=settings・#962) が正本。
// 印 html[data-art-push] は記事一覧と同じ1か所 (_artApplyPushMode) で付け、隠すのは css の1か所。
// 管理画面への1行は送り先がハブの時だけ出す (自前 GitHub には管理画面が無い)。
_PublicProfileMethods.prototype._pubPushApply = function () {
    const on = typeof this._artApplyPushMode === 'function' ? this._artApplyPushMode() : false;
    const row = document.getElementById('pub-push-admin');
    const link = document.getElementById('pub-push-admin-link');
    const hub = typeof this._artPushTarget === 'function' && this._artPushTarget() === 'hub';
    let href = '';
    if (on && hub) {
        try { const b = (SyncConfigManager.load().hub || {}).apiBase; href = b ? `${new URL(b).origin}/me?tab=settings` : ''; } catch (_) { href = ''; }
    }
    if (link) { if (href) link.href = href; else link.removeAttribute('href'); link.hidden = !href; }
    if (row) row.hidden = !(on && hub);
    // ハブの公開の状態を読み直す (一覧を開かずに来た時)。変わったら隠す物を合わせ直す
    if (typeof this._artRefreshPushMode === 'function' && !this._pubPushRefreshing) {
        this._pubPushRefreshing = true;
        const adapter = this.storage && this.storage.adapter;
        if (window.PublishMode && hub && typeof HubStorageAdapter !== 'undefined' && adapter instanceof HubStorageAdapter) {
            window.PublishMode.refreshHub(adapter).then((now) => { if (now !== on) this._pubPushApply(); })
                .catch(() => {}).finally(() => { this._pubPushRefreshing = false; });
        } else this._pubPushRefreshing = false;
    }
    return on;
};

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
            // イシュー#966: push の道 (PublishMode) なら名前・プロフィール・配色・反映を隠し、管理画面への1行を出す
            if (typeof this._pubPushApply === 'function') this._pubPushApply();
            this._pubProfileSetup();
            this._pubLookApply();
            this._pubReflectBarSetup();
            this._pubProfileRender();
            const saved = document.getElementById('pub-profile-saved');
            if (saved) saved.hidden = true;
            this._pubAvatarMsg('', false);
            this._pubPageLoad();
            this._pubPageWatchReload();
        } catch (e) { console.error('公開プロフィールの欄を描けませんでした:', e); }
        return r;
    };
})();
