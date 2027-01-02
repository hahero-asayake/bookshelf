// 設定画面 (js/screens/settings.js)
// イシュー#537 (U8a): bookshelf.js の VirtualBookshelf が持っていた設定モーダル専用メソッド97個
// (骨格10 + ヘッダーカスタマイズ19 + プラグイン一覧/マーケット16 + 同期・GitHub・Hub・アカウントの
// 画面側52 = 97。範囲の確定は docs/char/u8a-step1-scope.md §1) を、ここへ移した
// (移動のみ・本文は1行も書き換えていない)。
//
// イシュー#544 (U8a補完): U8aの棚卸しが見落としていたプラグイン管理5件
// (_renderPluginsList/_refreshPluginCardStatus/installPluginFromInput/togglePlugin/
// uninstallPluginById。範囲の確定は docs/char/u8a2-step1-scope.md) を追加で移した
// (移動のみ・本文は1行も書き換えていない)。うち _renderPluginsList/_refreshPluginCardStatus は
// 見えない旧一覧 #plugins-list を描くだけだったため、イシュー#829 で削除した。同じ7件のうちshowPluginsModal/closePluginsModalは
// 呼び出し元0件・対応モーダルDOMも無いデッドコードのため、bookshelf.jsから削除した(移していない)。
//
// 取り付け方 (Plan A・U7(article-editor.js)と同じ形・docs/char/u7-step1-scope.md §7参照):
// 下の class 本体に書いたメソッドは、匿名クラスの prototype から記述子を取り出し、
// VirtualBookshelf.prototype へそのまま上書き定義する。class構文のまま(オブジェクトリテラルの
// カンマ区切りに変換しない)なので、各メソッドの見出し・本体は元のbookshelf.jsと一字一句同じ。
// 呼ばれる時の this は今までと同じ VirtualBookshelf インスタンスを指す
// (window.bookshelf._openSettingsModal(...) などは無変更で動く・テストの直接呼び出しも同様)。
//
// 依存一覧(足場・docs/char/u8a-step1-scope.md §3を参照):
//  - VirtualBookshelf 側に残した、設定画面専用ではないメソッド・static:
//    openIconPicker (汎用アイコンピッカー・本棚フォーム等からも呼ばれる共有部品。
//    tests/e2e/standard-ops.spec.js:588 が bookshelf.openIconPicker を直接呼ぶ)
//    _placeAnchoredMenu・_openMdEditor/_mde*群 (記事エディタ・長文メモ共有。設定画面からは
//    呼ばれていない・実測済み＝今回は js/ui/ へ出さない。docs/char/u8a-step1-scope.md §7)
//    static HEADER_ICON_OVERRIDES_KEY・static SETTINGS_CATEGORIES
//    (VirtualBookshelf クラス自身の static プロパティのため Plan A では移せない。U7の
//    ART_LOCAL_DRAFT_PREFIX等と同じ扱い＝bookshelf.js側に残し、このファイルは
//    VirtualBookshelf.HEADER_ICON_OVERRIDES_KEY / VirtualBookshelf.SETTINGS_CATEGORIES として
//    グローバル経由でそのまま参照する。index.htmlの読み込み順はbookshelf.js→settings.jsなので解決される)
//  - 同期の実行コア(画面ではない・bookshelf.js側に残る・今回は移さない):
//    initSync/initCloudSync/initGitHubSync/initObsidianSync/loadFromObsidianFile/
//    syncToObsidianFolder/flushSync/_runPendingSync/_scheduleSync/saveUserData/
//    updateSyncStatus 等(docs/char/u8a-step1-scope.md §2参照)。設定画面側のボタンハンドラ
//    (_connectToGitHub・_saveGitHubRepo・_useHub・_disconnectHub 等)は、接続設定を保存して
//    location.reload() するだけで、実データの読み込みは起動シーケンス側のこれらのコアが行う
//  - VirtualBookshelf のコンストラクタに設定系メソッドの初期代入は含まれていない(他は未確認。
//    U7では確認済みだったが、このイシューでは踏査していない＝次段の課題)
//  - VirtualBookshelf 側の状態・入れ物(thisのまま読む): this.userData / this.pluginLoader /
//    this._isSyncReady / this.storage / this.bookManager / this.bookshelfManager /
//    this._surface() / SyncConfigManager(static import) / confirmDialog / toast
//  - プラグインとの橋: window.bookshelfAPI 経由ではなく、plugin-api.js が直接
//    window.bookshelf._applyHeaderLayout() を
//    呼ぶ(js/plugin-api.js:461-462/491-492)。ファイルを分けても呼び方は変わらないため影響なし
//  - 他画面からこの一覧の名前を直接読み書きする箇所(bookshelf.js側・js/ui/側に残る・無変更で動く):
//    js/ui/surface.js:130/145 が h._bindSettingsPopstate() を直接呼ぶ(コメント27行目に明記)。
//    一覧は docs/char/u8a-step1-scope.md §4 参照

// 支払い管理 (Stripe Billing Portal) からの戻りでプランを取り直す (ADR-035 追補・イシュー#604)。
// Portal の戻り先は Worker がクエリを落とすので URL では見分けられない → 出る前に sessionStorage へ印と
// プランの写しを置き、戻り (起動時・bfcache からの復元) で印を見て、写しと違いが出るまで間隔を空けて取り直す
// (解約などは Webhook が後から KV に書くため、戻った直後はまだ古いことがある)。上限まで違いが出なければ静かに終える
// (管理のページで何も変えずに戻った時)。
const BILLING_PORTAL_MARK_KEY = 'bookshelf.billingPortalReturn';
const AFTER_RELOAD_KEY = 'bookshelf.afterReload';   // ログアウトの読み直しの後も設定に残る印 (イシュー#1110)
const AFTER_RELOAD_TTL_MS = 60 * 1000;
const BILLING_PORTAL_MARK_TTL_MS = 60 * 60 * 1000;                     // これより古い印は拾わない
const BILLING_PORTAL_RECHECK_DELAYS_MS = [0, 2000, 4000, 8000, 16000];  // 最大5回・指数で間隔を空ける (計 30 秒)

class _SettingsMethods {
    // 保存先セレクトで選んだ方式のパネルだけを出す
    _showSyncPanel(method) {
        const localPanel = document.getElementById('sync-config-local');
        const githubPanel = document.getElementById('sync-config-github');
        const hubPanel = document.getElementById('sync-config-hub');
        if (localPanel) localPanel.hidden = (method !== 'local');
        const linkOnly = !!this._githubLinkOnly && method !== 'github';
        if (githubPanel) {
            githubPanel.hidden = (method !== 'github') && !linkOnly;
            githubPanel.classList.toggle('is-link-only', linkOnly);
        }
        const linkNote = document.getElementById('github-link-note');
        if (linkNote) linkNote.hidden = !linkOnly;
        if (hubPanel) hubPanel.hidden = (method !== 'hub');
        if (method === 'hub') this._renderHubAuthState();
        if (method === 'github') this._reflectGitHubUseRow();
        if (method === 'local') this._reflectFolderUseRow();
        this._reflectSyncMethodDesc();
    }

    // 記事の「設定で連携」から来た時: 保存先の欄は今の値のまま、GitHub の箱を「接続だけ」の形で出す (イシュー#1216)。
    // 保存先が GitHub の人は普通の形。欄を替えた時・項目を離れた時に戻す
    _setGitHubLinkOnly(on) {
        on = on && SyncConfigManager.load().method !== 'github';
        if (!!this._githubLinkOnly === on) return;
        this._githubLinkOnly = on;
        const sel = document.getElementById('sync-method-select');
        if (sel) this._showSyncPanel(sel.value);
    }

    // 保存先の説明。ログイン中の人に「ログインが必要です」とは出さない (イシュー#1113)
    _reflectSyncMethodDesc() {
        const desc = document.getElementById('sync-method-desc');
        const sel = document.getElementById('sync-method-select');
        if (!desc || !sel) return;
        const hub = SyncConfigManager.load().hub || {};
        desc.textContent = sel.value === 'local' ? '「この端末のフォルダ」の対応環境は、パソコン版の Chrome と Edge です。'
            : sel.value === 'github' ? '接続した GitHub アカウントのリポジトリに保存します。'
                : (hub.key && hub.apiBase) ? '' : 'Asayake アカウントの使用には、Google アカウントでのログインが必要です。';
    }

    // 保存先セレクトの表示を、保存してある設定に合わせる。起動時と、ローカルのフォルダを
    // 保存先の設定に記録した時 (_recordLocalSyncChoice) に呼ぶ (イシュー#592)。
    _applySyncMethodView() {
        const selector = document.getElementById('sync-method-select');
        if (!selector) return;
        const localUnsupported = !('showDirectoryPicker' in window);
        const config = this.syncConfig || SyncConfigManager.load();
        let viewMethod = config.method || 'local';
        // まだ保存先を決めていない人には、いちばん簡単なハブを最初に見せる (ADR-056 ハブ推し。
        // GitHub は上級者向け)。実 method (この端末だけのキャッシュ動作) は据え置き。
        // local 非対応環境 (モバイル等) で local 表示になる場合も同様にハブへ寄せる。
        if (!SyncConfigManager.isConfigured()) viewMethod = 'hub';
        else if (localUnsupported && viewMethod === 'local') viewMethod = 'hub';
        selector.value = viewMethod;
        this._showSyncPanel(viewMethod);
    }

    _setupSyncMethodUI() {
        const selector = document.getElementById('sync-method-select');
        const localPanel = document.getElementById('sync-config-local');
        const githubPanel = document.getElementById('sync-config-github');
        if (!selector || !localPanel || !githubPanel) return;

        // ローカル保存は PC (Chrome/Edge) 限定。showDirectoryPicker 非対応環境 (モバイル /
        // Firefox / Safari) では行き止まりを避けるため local オプションを選べなくする。
        // Android ネイティブ (Capacitor/APK) は廃止 → モバイルの保存先は GitHub / ハブの 2 択。
        const localUnsupported = !('showDirectoryPicker' in window);
        if (localUnsupported) {
            const localOpt = selector.querySelector('option[value="local"]');
            if (localOpt) localOpt.disabled = true;
        }

        const showPanel = (method) => this._showSyncPanel(method);
        this._applySyncMethodView();

        this._renderGitHubAuthState();
        this._renderHubAuthState();
        this._setupHubUI();

        // 選んだだけでは何も変えない。3つの保存先とも、それぞれの行の［変更を適用］で決まる (イシュー#1208)
        selector.addEventListener('change', () => {
            if (this._githubLinkOnly) { this._githubLinkOnly = false; this._rememberSettingsCat('sync-section'); }
            showPanel(selector.value);
        });

        const connectBtn = document.getElementById('github-connect-btn');
        if (connectBtn) connectBtn.addEventListener('click', () => this._connectToGitHub());

        const cancelBtn = document.getElementById('github-cancel-auth-btn');
        if (cancelBtn) cancelBtn.addEventListener('click', () => this._cancelGitHubAuth());

        const copyBtn = document.getElementById('github-copy-code-btn');
        if (copyBtn) copyBtn.addEventListener('click', () => this._copyDeviceCode());

        const disconnectBtn = document.getElementById('github-disconnect-btn');
        if (disconnectBtn) disconnectBtn.addEventListener('click', () => this._disconnectGitHub());

        const saveRepoBtn = document.getElementById('github-save-repo-btn');
        if (saveRepoBtn) saveRepoBtn.addEventListener('click', () => this._saveGitHubRepo());

        const reloadReposBtn = document.getElementById('github-reload-repos-btn');
        if (reloadReposBtn) reloadReposBtn.addEventListener('click', () => this._loadGitHubRepos());

        const reloadAfterInstallBtn = document.getElementById('github-reload-after-install-btn');
        if (reloadAfterInstallBtn) reloadAfterInstallBtn.addEventListener('click', () => this._loadGitHubRepos());

        const publishRepoSel = document.getElementById('publish-repo-select');
        if (publishRepoSel) publishRepoSel.addEventListener('change', () => this._onPublishRepoSelected());

        const publishTargetSel = document.getElementById('publish-target-select');
        if (publishTargetSel) {
            publishTargetSel.value = (SyncConfigManager.load().publish || {}).target || 'hub';   // 既定=ハブ (かんたん公開・2026-07-28)
            publishTargetSel.addEventListener('change', () => this._onPublishTargetSelected());
            this._reflectPublishTargetPanels(publishTargetSel.value);
        }

        // basePath ブラウザ
        const browseBtn = document.getElementById('github-basepath-browse-btn');
        if (browseBtn) browseBtn.addEventListener('click', () => {
            if (document.getElementById('github-basepath-browser')?.hidden) this._openBasepathBrowser();
            else this._closeBasepathBrowser();
        });
        // 欄に打った名前は、そのまま「変更を適用」で使う。一覧で選んだ階層は「このフォルダを指定」で欄に入る
        const basePathInput = document.getElementById('github-base-path');
        if (basePathInput) basePathInput.addEventListener('input', () => { this._basepathTyped = true; this._reflectBasePathNow(); this._reflectGitHubUseRow(); });

        const upBtn = document.getElementById('basepath-up-btn');
        if (upBtn) upBtn.addEventListener('click', () => {
            const cur = this._basepathCurrentPath || '';
            const parts = cur.split('/').filter(Boolean);
            parts.pop();
            this._loadBasepathBrowser(parts.join('/'));
        });

        const applyBtn = document.getElementById('basepath-apply-btn');
        if (applyBtn) applyBtn.addEventListener('click', () => {
            const input = document.getElementById('github-base-path');
            if (input && !this._basepathTyped) input.value = this._basepathCurrentPath || '';
            this._closeBasepathBrowser();
            this._reflectGitHubUseRow();
        });

        // GitHub App インストールリンク
        const installLink = document.getElementById('github-install-link');
        if (installLink) {
            const appUrl = GitHubDeviceAuth.getAppPublicUrl();
            if (appUrl) installLink.href = appUrl;
            else installLink.removeAttribute('href');

            // install link クリック後にこのタブへ戻ってきたら自動で再取得
            // (反映ラグ対策: GitHub 側の install 反映に少しラグがあるので focus から少し待って実行)
            installLink.addEventListener('click', () => {
                this._pendingInstallReloadAt = Date.now();
                const status = document.getElementById('github-status');
                if (status) status.textContent = 'インストールしてこのタブに戻ると、自動で読み直します。';
            });
        }

        // window focus 検知: 直近 10 分以内に install link を押していたら自動再取得
        if (!this._githubFocusBound) {
            this._githubFocusBound = true;
            window.addEventListener('focus', () => {
                const pendingAt = this._pendingInstallReloadAt || 0;
                if (!pendingAt) return;
                if (Date.now() - pendingAt > 10 * 60 * 1000) {
                    this._pendingInstallReloadAt = 0;
                    return;
                }
                const settingsModal = document.getElementById('settings-modal');
                if (!settingsModal || !settingsModal.classList.contains('show')) return;
                this._pendingInstallReloadAt = 0;
                const status = document.getElementById('github-status');
                if (status) status.textContent = '3秒後に読み直します…';
                setTimeout(() => {
                    if (status) status.textContent = '読み直し中';
                    this._loadGitHubRepos();
                }, 3000);
            });
        }
    }

    _openBasepathBrowser() {
        const browser = document.getElementById('github-basepath-browser');
        if (!browser) return;
        browser.hidden = false;
        this._reflectBasePathNow();
        const startPath = (document.getElementById('github-base-path')?.value || '').trim();
        this._loadBasepathBrowser(startPath);
    }

    _closeBasepathBrowser() {
        const browser = document.getElementById('github-basepath-browser');
        if (browser) browser.hidden = true;
        this._reflectBasePathNow();
    }

    // 「フォルダ」の行の今の値と、欄の開閉のボタン
    _reflectBasePathNow() {
        const now = document.getElementById('github-base-path-now');
        const path = (document.getElementById('github-base-path')?.value || '').trim();
        if (now) now.textContent = path || '最上位の階層';
        const btn = document.getElementById('github-basepath-browse-btn');
        const open = document.getElementById('github-basepath-browser')?.hidden === false;
        if (btn) { btn.setAttribute('aria-expanded', String(open)); btn.textContent = open ? '閉じる' : '選択'; }
    }

    // 欄で選んでいるリポジトリ・ブランチ・フォルダが、どれも今の保存先と同じか (イシュー#1208)。ブランチの一覧を読んでいる間・読めない時は、ブランチは今のまま
    _gitHubFormIsCurrent() {
        const cfg = SyncConfigManager.load();
        const g = cfg.github || {};
        if (cfg.method !== 'github' || !SyncConfigManager.isConfigured()) return false;
        const form = this._collectGitHubRepoForm();
        const branch = document.getElementById('github-branch-select')?.value;
        const dir = (p) => (p || '').replace(/^\/+|\/+$/g, ''); // アダプタと同じ読み方
        return form.owner === g.owner && form.repo === g.repo && (!branch || branch === (g.branch || 'main')) && dir(form.basePath) === dir(g.basePath);
    }

    // 「保存先を GitHub に変更」の行。リポジトリを選ぶまでと、今の保存先と同じ間は押せない (理由を出す)
    _reflectGitHubUseRow() {
        const btn = document.getElementById('github-save-repo-btn');
        const status = document.getElementById('github-status');
        const ready = !!(document.getElementById('github-repo-select') || {}).value;
        const current = ready && this._gitHubFormIsCurrent();
        if (btn) btn.setAttribute('aria-disabled', String(!ready || current));
        if (status) status.textContent = !ready ? 'リポジトリの選択が必要です。'
            : current ? '現在の保存先は「GitHub」です。' : '適用後、保存先が GitHub に変わります。';
    }

    // 「保存先をこの端末のフォルダに変更」の行と、選んだフォルダの名前 (イシュー#1208)。フォルダを選ぶまでは押せない (理由を出す)
    _reflectFolderUseRow() {
        const btn = document.getElementById('local-use-btn');
        const desc = document.getElementById('local-use-desc');
        const path = document.getElementById('obsidian-sync-path');
        if (!btn || !desc || !path) return;
        const picked = this._pickedFolder;
        btn.setAttribute('aria-disabled', String(!picked || !!this._folderApplying));
        const current = SyncConfigManager.isConfigured() && SyncConfigManager.load().method === 'local';
        desc.textContent = picked ? '適用後、保存先がこの端末のフォルダに変わります。'
            : current && this.obsidianDirHandle ? '現在の保存先は「この端末のフォルダ」です。' : 'フォルダの選択が必要です。';
        // ほかの保存先を使っている間にこの欄を見ている時は、その保存先の名前 (「Asayake アカウント」など) をフォルダの名前として出さない
        const fromOther = this.syncMethod !== 'local' && document.getElementById('sync-method-select')?.value === 'local';
        if (picked || fromOther) {
            path.textContent = picked ? picked.name : '未選択';
            path.title = picked ? picked.name : '';
            path.classList.remove('is-error');
        }
    }

    async _loadBasepathBrowser(path) {
        this._basepathCurrentPath = path || '';
        this._basepathTyped = false;
        const curEl = document.getElementById('basepath-current');
        const listEl = document.getElementById('basepath-browser-list');
        if (curEl) curEl.textContent = '/' + (this._basepathCurrentPath || '');
        if (!listEl) return;
        const note = (text) => { listEl.innerHTML = `<li class="ui-row-desc">${BookshelfEscape.escapeHtml(text)}</li>`; };
        note('読み込み中');

        const config = SyncConfigManager.load();
        const token = config.github && config.github.token;
        const fullSel = document.getElementById('github-repo-select');
        const fullName = fullSel ? fullSel.value : '';
        if (!fullName || !token) {
            note('リポジトリの選択が必要です。');
            return;
        }
        const [owner, repo] = fullName.split('/');
        const branchSel = document.getElementById('github-branch-select');
        const branch = (branchSel && branchSel.value) || 'main';
        const segments = (this._basepathCurrentPath || '').split('/').filter(Boolean);
        const encodedPath = segments.map(encodeURIComponent).join('/');
        const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
        try {
            const res = await fetch(url, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28'
                }
            });
            if (res.status === 404) {
                note('フォルダはありません');
                return;
            }
            if (!res.ok) throw new Error(await this._ghErrorDetail(res));
            const items = await res.json();
            if (!Array.isArray(items)) {
                note('フォルダでなくファイルです');
                return;
            }
            items.sort((a, b) => {
                if (a.type === b.type) return a.name.localeCompare(b.name);
                return a.type === 'dir' ? -1 : 1;
            });
            listEl.innerHTML = '';
            if (items.length === 0) {
                note('フォルダはありません');
                return;
            }
            for (const item of items) {
                const li = document.createElement('li');
                const dir = item.type === 'dir';
                li.className = dir ? 'basepath-dir' : 'basepath-file';
                const row = document.createElement(dir ? 'button' : 'div');
                row.className = dir ? 'ui-row ui-row-go' : 'ui-row';
                row.innerHTML = '<span class="ui-row-main"><span class="ui-row-name"></span></span><span class="ui-row-end"></span>';
                row.querySelector('.ui-row-name').textContent = item.name;
                row.querySelector('.ui-row-end').innerHTML = `<span class="h-icon">${window.renderIcon(dir ? 'chevron-right' : 'file-text', { size: 16 })}</span>`;
                if (dir) {
                    row.type = 'button';
                    row.addEventListener('click', () => this._loadBasepathBrowser(item.path));
                }
                li.appendChild(row);
                listEl.appendChild(li);
            }
        } catch (e) {
            note(`読み込めませんでした（${e.message}）。`);
        }
    }

    _renderGitHubAuthState() {
        const disc = document.getElementById('github-auth-disconnected');
        const pend = document.getElementById('github-auth-pending');
        const conn = document.getElementById('github-auth-connected');
        if (!disc || !pend || !conn) return;

        const config = SyncConfigManager.load();
        const token = config.github && config.github.token;
        const login = config.github && config.github.login;

        if (token) {
            disc.hidden = true;
            pend.hidden = true;
            conn.hidden = false;
            const loginEl = document.getElementById('github-connected-login');
            if (loginEl) loginEl.textContent = login || '(ユーザ取得中)';
            const g = config.github || {};
            const basePathEl = document.getElementById('github-base-path');
            if (basePathEl) basePathEl.value = g.basePath || '';
            this._reflectBasePathNow();
            // repo / branch select はリストを GitHub から取得して詰める
            this._loadGitHubRepos();
        } else {
            disc.hidden = false;
            pend.hidden = true;
            conn.hidden = true;
        }
    }

    async _loadGitHubRepos() {
        const sel = document.getElementById('github-repo-select');
        const branchSel = document.getElementById('github-branch-select');
        const installPrompt = document.getElementById('github-install-prompt');
        if (!sel) return;
        await this._ensureFreshGitHubToken();
        const token = (SyncConfigManager.load().github || {}).token;
        if (!token) return;
        sel.innerHTML = '<option value="">読み込み中</option>';
        if (branchSel) branchSel.innerHTML = '<option value="">選択不可</option>';
        try {
            const { installations, repos } = await this._fetchAccessibleRepos(token);
            if (installations.length === 0) {
                sel.innerHTML = '<option value="">選択不可</option>';
                if (installPrompt) installPrompt.hidden = false;
                this._reflectGitHubUseRow();
                if (this.syncMethod === 'github') {   // GitHub が現在の同期先のときだけ上部バーに反映
                    this._syncError = true;
                    this._syncErrorMsg = 'GitHub アプリ（bookshelf-sync）が未インストールです。';
                    this._updateStatusBar();
                }
                return;
            }
            if (installPrompt) installPrompt.hidden = repos.length > 0;
            repos.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
            const current = SyncConfigManager.load().github || {};
            const currentFull = current.owner && current.repo ? `${current.owner}/${current.repo}` : '';
            sel.innerHTML = '';
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = repos.length === 0 ? '選択不可' : '選択してください';
            sel.appendChild(placeholder);
            for (const r of repos) {
                const opt = document.createElement('option');
                opt.value = r.full_name;
                opt.textContent = `${r.full_name}${r.private ? ' ' : ''}`;
                opt.dataset.defaultBranch = r.default_branch;
                if (r.full_name === currentFull) opt.selected = true;
                sel.appendChild(opt);
            }
            sel.onchange = () => { this._reflectGitHubUseRow(); this._onGitHubRepoSelected(); };
            this._reflectGitHubUseRow();
            this._populatePublishRepoSelect(repos);
            if (currentFull && repos.some(r => r.full_name === currentFull)) {
                await this._loadGitHubBranches(currentFull, current.branch);
            }
            // 取得成功 → 一覧の取得の失敗の印を解く (GitHub が同期先のとき)。保存の失敗・保存先へ書くのを止めている間 (_syncFail) は
            // 一覧とは別の理由なので消さない (イシュー#639)
            if (this.syncMethod === 'github' && !this._syncFail) {
                this._syncError = false;
                this._syncErrorMsg = '';
                this._updateStatusBar();
            }
        } catch (e) {
            const msg = e.message || String(e);
            sel.innerHTML = '<option value="">選択不可</option>';
            this._reflectGitHubUseRow();
            const status = document.getElementById('github-status');
            if (status) status.textContent = `リポジトリの一覧を読み込めませんでした（${msg}）。`;
            // 権限系エラーは GitHub の反映ラグの可能性が高い
            if (/not accessible|forbidden|permission/i.test(msg) && installPrompt) {
                installPrompt.hidden = false;
            }
            // 取得失敗 (401 Bad credentials 等) は同期エラーとして上部バーに出す (GitHub が同期先のとき)
            if (this.syncMethod === 'github') {
                this._syncError = true;
                this._syncErrorMsg = /401|bad credential|invalid|token|unauthor/i.test(msg)
                    ? 'GitHub のトークンが無効です。再接続してください。'
                    : 'GitHub の保存先を取得できません。';
                this._updateStatusBar();
            }
        }
    }

    async _onGitHubRepoSelected() {
        const sel = document.getElementById('github-repo-select');
        if (!sel || !sel.value) return;
        await this._loadGitHubBranches(sel.value);
    }

    // 公開先リポジトリのセレクタを、同期 repo 一覧と同じ accessible repos で埋める (T09)
    _populatePublishRepoSelect(repos) {
        const sel = document.getElementById('publish-repo-select');
        if (!sel) return;
        const cur = SyncConfigManager.load().publish || {};
        const curFull = cur.owner && cur.repo ? `${cur.owner}/${cur.repo}` : '';
        sel.innerHTML = '';
        const ph = document.createElement('option');
        ph.value = '';
        ph.textContent = '— 公開先リポジトリを選択 —';
        sel.appendChild(ph);
        for (const r of repos) {
            const opt = document.createElement('option');
            opt.value = r.full_name;
            opt.textContent = `${r.full_name}${r.private ? ' （非公開・公開不可）' : ''}`;
            opt.dataset.defaultBranch = r.default_branch || 'main';
            opt.dataset.private = r.private ? '1' : '';
            if (r.full_name === curFull) opt.selected = true;
            sel.appendChild(opt);
        }
        // 設定済みだが一覧に無い (App のアクセス対象に未追加) 場合も選択を保持しつつ警告
        if (curFull && !repos.some(r => r.full_name === curFull)) {
            const opt = document.createElement('option');
            opt.value = curFull;
            opt.textContent = `${curFull}（アプリのアクセス対象に未追加？）`;
            opt.selected = true;
            sel.appendChild(opt);
        }
        this._reflectPublishRepoStatus();
    }

    _onPublishRepoSelected() {
        const sel = document.getElementById('publish-repo-select');
        if (!sel) return;
        const full = sel.value;
        const cfg = SyncConfigManager.load();
        if (!full) {
            cfg.publish = { ...(cfg.publish || {}), owner: '', repo: '' };
            SyncConfigManager.save(cfg);
            this._reflectPublishRepoStatus();
            return;
        }
        const [owner, repo] = full.split('/');
        const opt = sel.selectedOptions[0];
        const branch = (opt && opt.dataset.defaultBranch) || 'main';
        cfg.publish = { ...(cfg.publish || {}), owner, repo, branch };
        SyncConfigManager.save(cfg);
        this._reflectPublishRepoStatus();
    }

    // 公開先 (github / hub) の選択を保存し、対応する設定ブロックを出し分ける
    _onPublishTargetSelected() {
        const sel = document.getElementById('publish-target-select');
        if (!sel) return;
        const target = sel.value === 'hub' ? 'hub' : 'github';
        const cfg = SyncConfigManager.load();
        const last = (cfg.publish || {}).lastPublishedTarget;
        cfg.publish = { ...(cfg.publish || {}), target };
        SyncConfigManager.save(cfg);
        this._reflectPublishTargetPanels(target);
        // 前の送り先に記事が残っている時の知らせ (自動では消さない)。書くのは実際にできる手順だけ (イシュー#1022):
        // Reads は管理画面の「非公開にする」で読めなくなる。自分の GitHub の記事を消す操作はアプリに無い
        this._publishSwitchWarn = !last || last === target ? ''
            : last === 'hub' ? '前に送信した記事が、Asayake Reads に残っています。読めなくするには、管理画面で非公開にします。'
                : '前に送信した記事が、自分の GitHub に残っています。アプリからは消せないので、GitHub のリポジトリで消します。';
        if (this._publishSwitchWarn) toast(this._publishSwitchWarn, { type: 'warn' });
        this._reflectPublishSwitchWarn();
        this._artOnPublishConfigChanged(); // 送り先の字・自分のタグの欄 (github=プラン不問) を合わせる (イシュー#1022)
    }

    // 公開先切替の残存警告を該当パネルに常設表示 (toast は消えるため)
    _reflectPublishSwitchWarn() {
        const el = document.getElementById('publish-switch-warn');
        if (!el) return;
        el.textContent = this._publishSwitchWarn || '';
        el.hidden = !this._publishSwitchWarn;
        // 送り先が GitHub の間は管理画面の入口がほかに出ない＝残っている記事へ行けるよう、ここに置く (イシュー#1022)
        const admin = this._artPushTarget() === 'github' ? this._artHubAdminUrl() : '';
        if (this._publishSwitchWarn && admin) {
            const a = document.createElement('a');
            Object.assign(a, { href: admin, target: '_blank', rel: 'noopener', className: 'art-pub-link', textContent: '管理画面を開く' });
            el.append(a);
        }
    }

    _reflectPublishTargetPanels(target) {
        const ghBlock = document.getElementById('publish-config-github');
        if (ghBlock) ghBlock.hidden = (target !== 'github');
        this._reflectPublishSwitchWarn();
    }

    _reflectPublishRepoStatus() {
        const sel = document.getElementById('publish-repo-select');
        const status = document.getElementById('publish-repo-status');
        if (!sel || !status) return;
        const opt = sel.selectedOptions[0];
        if (!sel.value) { status.textContent = ''; return; }
        if (opt && opt.dataset.private === '1') {
            status.textContent = '非公開リポジトリは公開モードで読めません。public を選んでください';
        } else {
            status.textContent = `公開先: ${sel.value}`;
        }
    }

    async _loadGitHubBranches(fullName, preferBranch) {
        const branchSel = document.getElementById('github-branch-select');
        if (!branchSel) return;
        const token = (SyncConfigManager.load().github || {}).token;
        if (!token) return;
        branchSel.innerHTML = '<option value="">読み込み中</option>';
        try {
            const [owner, repo] = fullName.split('/');
            const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28'
                }
            });
            if (!res.ok) throw new Error(await this._ghErrorDetail(res));
            const branches = await res.json();
            const repoSel = document.getElementById('github-repo-select');
            const opt = repoSel ? repoSel.selectedOptions[0] : null;
            const defaultBranch = opt ? (opt.dataset.defaultBranch || null) : null;
            branches.sort((a, b) => {
                if (a.name === defaultBranch) return -1;
                if (b.name === defaultBranch) return 1;
                return a.name.localeCompare(b.name);
            });
            branchSel.innerHTML = '';
            for (const b of branches) {
                const o = document.createElement('option');
                o.value = b.name;
                o.textContent = b.name === defaultBranch ? `${b.name} (default)` : b.name;
                if (b.name === preferBranch) o.selected = true;
                branchSel.appendChild(o);
            }
            if (!preferBranch && defaultBranch) branchSel.value = defaultBranch;
            branchSel.onchange = () => this._reflectGitHubUseRow();
            this._reflectGitHubUseRow();
        } catch (e) {
            branchSel.innerHTML = '<option value="">選択不可</option>';
            const status = document.getElementById('github-status');
            if (status) status.textContent = `ブランチの一覧を読み込めませんでした（${e.message}）。`;
        }
    }

    // GitHub App 経由でアクセス可能なリポジトリのみ取得 (installation 経由)
    async _fetchAccessibleRepos(token) {
        const headers = {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28'
        };
        const instRes = await fetch('https://api.github.com/user/installations?per_page=100', { headers });
        if (!instRes.ok) {
            throw new Error(`/user/installations: ${await this._ghErrorDetail(instRes)}`);
        }
        const instData = await instRes.json();
        const installations = instData.installations || [];
        const repos = [];
        for (const inst of installations) {
            let page = 1;
            while (page < 10) {
                const url = `https://api.github.com/user/installations/${inst.id}/repositories?per_page=100&page=${page}`;
                const res = await fetch(url, { headers });
                if (!res.ok) {
                    throw new Error(`/user/installations/${inst.id}/repositories: ${await this._ghErrorDetail(res)}`);
                }
                const data = await res.json();
                const batch = data.repositories || [];
                repos.push(...batch);
                if (batch.length < 100) break;
                page++;
            }
        }
        return { installations, repos };
    }

    async _ghErrorDetail(res) {
        let detail = `${res.status} ${res.statusText}`;
        try {
            const data = await res.json();
            if (data && data.message) detail += `: ${data.message}`;
        } catch (_) {}
        return detail;
    }

    async _connectToGitHub() {
        const disc = document.getElementById('github-auth-disconnected');
        const pend = document.getElementById('github-auth-pending');
        const codeEl = document.getElementById('github-user-code');
        const linkEl = document.getElementById('github-verification-link');
        const statusEl = document.getElementById('github-auth-pending-status');

        if (!GitHubDeviceAuth.isClientIdConfigured()) {
            toast('GitHub の接続の設定がありません。');
            return;
        }

        try {
            const device = await GitHubDeviceAuth.requestDeviceCode();
            this._currentDeviceAuth = { cancelled: false, device };

            if (disc) disc.hidden = true;
            if (pend) pend.hidden = false;
            if (codeEl) codeEl.textContent = device.user_code;
            if (linkEl) linkEl.href = device.verification_uri;
            if (statusEl) statusEl.textContent = 'GitHub での承認待ち';

            const startedAt = Date.now();
            const token = await GitHubDeviceAuth.pollAccessToken(device, {
                shouldCancel: () => this._currentDeviceAuth && this._currentDeviceAuth.cancelled,
                onTick: (state) => {
                    if (!statusEl) return;
                    const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
                    const base = state === 'slow'
                        ? 'GitHub での承認待ち・混雑のため間隔を延長中'
                        : 'GitHub での承認待ち';
                    statusEl.textContent = `${base}（${elapsedSec}秒経過）`;
                }
            });

            let user = null;
            try {
                user = await GitHubDeviceAuth.fetchUser(token.access_token);
            } catch (_) {
                // ユーザ取得失敗は致命的ではないので続行
            }

            const now = Date.now();
            const merged = SyncConfigManager.load();
            merged.github = {
                ...(merged.github || {}),
                token: token.access_token,
                // 「Expire user authorization tokens」有効時のみ返る (8h 失効 + 自動 refresh 用)
                refreshToken: token.refresh_token || '',
                tokenExpiresAt: token.expires_in ? now + token.expires_in * 1000 : null,
                refreshTokenExpiresAt: token.refresh_token_expires_in ? now + token.refresh_token_expires_in * 1000 : null,
                login: user ? user.login : null
            };
            // つないだだけでは保存先を決めない (method も決めた印も書かない)。保存先を GitHub に決めるのは
            // 「変更を適用」(_saveGitHubRepo) だけ = ハブの「ログイン」と「変更を適用」の2段と同じ形。
            // ハブ・フォルダを保存先にしている人が公開のためだけにつないでも、保存先は変わらない (イシュー#630)
            SyncConfigManager.save(merged);
            this._currentDeviceAuth = null;
            this._renderGitHubAuthState();
            toast(`GitHub に接続しました${user ? ` (${user.login})` : ''}。\n${this._githubLinkOnly ? 'リポジトリは、記事の「送り先の設定」で選びます。' : 'リポジトリを選んで「変更を適用」を押すと、本のデータの保存先になります。'}`);
        } catch (e) {
            this._currentDeviceAuth = null;
            if (e.message === 'AUTH_CANCELLED') {
                this._renderGitHubAuthState();
                return;
            }
            if (e.message === 'AUTH_DENIED') {
                toast('GitHub での承認が拒否されました。');
            } else if (e.message === 'AUTH_EXPIRED') {
                toast('コードの期限が切れました。');
            } else {
                toast(`GitHub に接続できませんでした（${e.message}）。`);
            }
            this._renderGitHubAuthState();
        }
    }

    _cancelGitHubAuth() {
        if (this._currentDeviceAuth) {
            this._currentDeviceAuth.cancelled = true;
        }
        this._renderGitHubAuthState();
    }

    async _copyDeviceCode() {
        const codeEl = document.getElementById('github-user-code');
        if (!codeEl) return;
        const text = codeEl.textContent.trim();
        try {
            await navigator.clipboard.writeText(text);
            toast('コードをコピーしました。', { type: 'success' });
        } catch (e) {
            console.warn('clipboard write failed:', e);
            toast('コピーできませんでした。表示中のコードを入力してください。', { type: 'error' });
        }
    }

    async _disconnectGitHub() {
        // 保存先が GitHub の人だけ、切断で保存先が変わる。ハブ・この端末のフォルダの人 (公開のためだけにつないだ人)
        // は接続情報が消えるだけ = 文面も出し分ける (イシュー#630)
        const before = SyncConfigManager.load();
        const wasMethod = before.method;
        let message = wasMethod === 'github'
            ? 'GitHub との接続を切断しますか？\n接続情報を削除し、保存先を「この端末のフォルダ」に戻します。'
            : 'GitHub との接続を切断しますか？\n接続情報を削除します。本のデータの保存先は変わりません。';
        if ((before.publish || {}).target === 'github') message += '\n自分の GitHub リポジトリへの公開は、もう一度接続するまでできません。';
        const ok = await window.confirmDialog({ message, danger: true, okLabel: '切断する' });
        if (!ok) return;
        const merged = SyncConfigManager.load();
        if (merged.github) {
            merged.github = {
                ...merged.github,
                token: '',
                refreshToken: '',
                tokenExpiresAt: null,
                refreshTokenExpiresAt: null,
                login: null
            };
        }
        if (wasMethod === 'github') {
            // 切断して local に戻った = 保存先を決めていない扱いに戻す (決めた印を外す・イシュー#596)
            SyncConfigManager.resetMethod(merged);
        } else {
            // 保存先は GitHub ではない = method も決めた印も変えず、接続情報だけを消す (_disconnectHub と同じガード)
            SyncConfigManager.save(merged);
        }
        location.reload();
    }

    // ===== Asayake ハブ接続 UI (ADR-032/033) =====

    // 保存先＝Asayake アカウントの行。未ログイン＝「アカウント」へ／ログイン中で別の保存先＝「変更を適用」／使用中＝今のアカウント
    _renderHubAuthState() {
        const goto = document.getElementById('hub-goto-account');
        const account = document.getElementById('hub-account-row');
        const use = document.getElementById('hub-use-row');
        if (!goto || !account || !use) return;
        const cfg = SyncConfigManager.load();
        const hub = cfg.hub || {};
        const expired = SyncConfigManager.loginExpired();
        const connected = !!(hub.key && hub.apiBase) && !expired;
        const active = cfg.method === 'hub';
        goto.hidden = connected;
        const gotoValue = document.getElementById('hub-goto-value');
        if (gotoValue) gotoValue.textContent = expired ? 'ログイン切れ' : '未ログイン';
        account.hidden = !(connected && active);
        use.hidden = !(connected && !active);
        document.getElementById('hub-connected-email').textContent = hub.email || '（接続済）';
        document.getElementById('hub-use-desc').textContent = !SyncConfigManager.isConfigured() ? '現在、保存先は未設定です。'
            : `現在の保存先は「${cfg.method === 'github' ? 'GitHub' : 'この端末のフォルダ'}」です。`;
        this._reflectSyncMethodDesc();
        this._reflectAffiliateField(); // プランが変われば、アソシエイト ID の欄の出し方も変わる
    }

    // アフィタグ入力欄(Plus限定)の表示可否と値を最新化。プラン変化・設定再オープンに追従
    _reflectAffiliateField() {
        const affInput = document.getElementById('setting-affiliate-id');
        const affWrap = document.getElementById('publish-affiliate');
        if (!affInput || !affWrap) return;
        const cfg = SyncConfigManager.load();
        const plan = (cfg.hub || {}).plan || 'free';
        const target = (cfg.publish || {}).target === 'github' ? 'github' : 'hub';   // 既定=ハブに追随
        // 自前 GitHub Pages はユーザの自己責任サイト → プラン不問で自分のタグ可 (運営タグは入れない)。
        // ハブは運営ホスト → 自分のタグは Plus 特典 (無料は運営タグ)。
        affWrap.hidden = !((target === 'github') || (plan === 'plus'));
        // ヒントは表示状態に合わせて出し分け (全状態で事実と一致させる: ハブ無料=運営タグ固定は欄ごと非表示)
        const hint = document.getElementById('affiliate-hint');
        if (hint) {
            // 公開先 (GitHub / Asayake Reads) は同じ画面の上の選択で見えている＝ヒントは対象者と空欄の時だけ (イシュー#1013)
            hint.textContent = 'Amazon アソシエイト参加者向けの設定です。空欄なら広告を付けません。';
        }
        // 入力中はユーザの編集を尊重して上書きしない
        if (document.activeElement !== affInput) {
            affInput.value = this._typedTake('affiliate') || this._affiliateSaved(); // 打ちかけ・直していない誤った字が先 (イシュー#1210)
            this._affiliateError(!this._affiliateOk(affInput.value));
        }
    }

    // ===== 自分の Amazon アソシエイト ID の欄 (イシュー#1210) =====
    // 使えない字・33字以上は、欄の字を変えず、保存せず、欄の下に理由を出す。打った字は確定するまで控え (_typedKeep) に置く
    _affiliateSaved() { return (this.userData && this.userData.settings && this.userData.settings.affiliateId) || ''; }
    _affiliateOk(v) { return /^[A-Za-z0-9_-]{0,32}$/.test(v.trim()); } // ハブの側の検証と同じ
    _affiliateError(on) {
        const input = document.getElementById('setting-affiliate-id');
        const err = document.getElementById('affiliate-err');
        if (input) input.setAttribute('aria-invalid', String(on));
        if (err) err.hidden = !on;
    }
    _affiliateBind(input) {
        // 理由は打った時に出し入れする。欄を離れた時に出すと、面の高さが変わり、押しかけたリンクが指の下から動いて効かない
        const typed = () => {
            this._typedKeep('affiliate', input.value === this._affiliateSaved() ? '' : input.value);
            this._affiliateError(!this._affiliateOk(input.value));
        };
        input.addEventListener('input', (e) => {
            if (window.Surface.isComposing(e)) this._typedKeep('affiliate', input.value); // 変換の途中は理由を出さない
            else typed();
        });
        input.addEventListener('compositionend', typed);
        input.addEventListener('change', () => {
            if (!this._affiliateOk(input.value)) { this._affiliateError(true); return; }
            const id = input.value.trim();
            if (input.value !== id) input.value = id;
            this._affiliateError(false);
            this._affiliateCommit(id);
        });
        // 打ってすぐ読み直した・閉じた時は change が来ない＝正しい字なら同じ保存をここで1回。
        // 打った人と今の人が違う時は何もしない (別の人の保存先とハブへ送らない)
        window.PendingSave.beforeLeave(() => {
            const rec = this._typedAll().affiliate;
            if (!rec || rec.uid !== this._typedUid() || !this._affiliateOk(rec.text)) return;
            this._affiliateCommit(rec.text.trim());
        });
    }
    _affiliateCommit(id) {
        this._typedKeep('affiliate', '');
        if (!this.userData.settings) this.userData.settings = {};
        this.userData.settings.affiliateId = id;
        this.saveUserData();
        this._sendAffiliateTagToHub(id);
        this._artOnOwnTagChanged(); // 公開パネルの広告の節の字を合わせる (イシュー#1022)
    }

    _formatBytes(n) {
        n = Number(n) || 0;
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
        if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
        return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    _setupHubUI() {
        if (this._hubUIBound) return;
        this._hubUIBound = true;
        const useBtn = document.getElementById('hub-use-btn');
        if (useBtn) useBtn.addEventListener('click', () => this._useHub());
    }

    // ===== アカウント (ログイン/状態) — 同期方式と独立した第一級のログイン面 (A) =====
    // 設定の「アカウント」セクションとサイドバーのチップに状態を反映する。
    // 「同期=ハブ」を選ばなくてもここからログインできる (= 旧来「同期からしか入れない」の解消)。

    _setupAccountUI() {
        if (this._accountUIBound) return;
        this._accountUIBound = true;
        const logout = document.getElementById('account-logout-btn');
        if (logout) logout.addEventListener('click', () => this._logoutAccount());
        document.getElementById('account-expired-logout')?.addEventListener('click', () => this._logoutAccount());
        const del = document.getElementById('account-delete-btn');
        if (del) del.addEventListener('click', () => this._deleteAccount());
        document.getElementById('device-wipe-btn')?.addEventListener('click', () => this._wipeDevice());
        const wiped = window.DeviceWipe.takeNotice();
        if (wiped === 'done') toast('この端末のデータを消しました。', { type: 'success' });
        else if (wiped === 'failed') this._showWipeFailed();
        const refresh = document.getElementById('account-usage-refresh');
        if (refresh) refresh.addEventListener('click', () => this._refreshHubUsage({ notify: true }));
        // 公開URLのユーザー名 (S6・ADR-076)
        const usernameSave = document.getElementById('account-username-save');
        if (usernameSave) usernameSave.addEventListener('click', () => this._saveAccountUsername());
        const usernameEdit = document.getElementById('account-username-edit');
        if (usernameEdit) usernameEdit.addEventListener('click', () => this._toggleAccountUsernameForm());
        // 同意の前の「ログイン」は押せない。押した時は、要る操作 (同意のチェック) へ動かす
        const locked = document.getElementById('account-login-locked');
        if (locked) locked.addEventListener('click', () => document.getElementById('account-consent-check')?.focus());
        const usernameInput = document.getElementById('account-username-input');
        if (usernameInput) usernameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !window.Surface.isComposing(e)) this._saveAccountUsername(); });
        // 31字目からを黙って切らず、欄の下に理由を出す (イシュー#1216)。変換の途中は出さない。ほかの判定は送った後
        const usernameTyped = () => this._accountUsernameError(usernameInput.value.trim().length > 30 ? '3〜30字で入力してください。' : '');
        if (usernameInput) {
            usernameInput.addEventListener('input', (e) => { if (!window.Surface.isComposing(e)) usernameTyped(); });
            usernameInput.addEventListener('compositionend', usernameTyped);
        }
        // 変更の欄を開いている間の Esc は欄だけを閉じる (項目のページは閉じない・イシュー#1147)
        window.Surface.onEsc(document.getElementById('account-username') || document.createElement('div'), (e) => {
            if (e.defaultPrevented || document.getElementById('account-username-form')?.hidden !== false) return;
            e.preventDefault();
            this._toggleAccountUsernameForm(false);
            usernameEdit?.focus();
        });
        // 課金 (Stripe, ADR-035): アップグレード / 支払い管理 (解約)
        const upM = document.getElementById('account-upgrade-monthly');
        if (upM) upM.addEventListener('click', () => this._startCheckout('monthly'));
        const upY = document.getElementById('account-upgrade-yearly');
        if (upY) upY.addEventListener('click', () => this._startCheckout('yearly'));
        const manage = document.getElementById('account-manage-billing');
        if (manage) manage.addEventListener('click', () => this._openBillingPortal());
        // 管理者: プラン手動切替 (ADR-038)。表示は isAdmin のときだけ (設定→管理者カテゴリ・_reflectAdminSection・#409)
        const admPlus = document.getElementById('account-admin-plus');
        if (admPlus) admPlus.addEventListener('click', () => this._adminSetPlan('plus'));
        const admFree = document.getElementById('account-admin-free');
        if (admFree) admFree.addEventListener('click', () => this._adminSetPlan('free'));
        const admReset = document.getElementById('account-admin-reset');
        if (admReset) admReset.addEventListener('click', async () => {
            const email = (document.getElementById('account-admin-email') || {}).value || '';
            if (!email.trim()) { toast('対象のメールアドレスを入力してください。', { type: 'warn' }); return; }
            if (await window.confirmDialog({ message: `${email.trim()} の Stripe の連携を解除し、無料に変更します。\nStripe 側の課金は止まりません。`, okLabel: '無料に変更', startOnCancel: true })) this._adminSetPlan('free', true);
        });
        // 決済・支払い管理からの戻りを処理 (起動時に1回。bfcache から復元した時も同じ入口で受ける・イシュー#604)
        this._handleBillingReturn();
        if (this._settingsReturn && this._settingsReturn.kind === 'logout') toast('ログアウトしました。', { type: 'success' });
        window.addEventListener('pageshow', (ev) => { if (ev && ev.persisted) this._handleBillingReturn(); });
        // 起動時にプランを取り直す (ハブにログイン済みなら、保存先や読み込みの成否に関係なく1回・イシュー#604)。
        // 別のタブ・別の端末・Webhook の後着で変わったプランを、次に開いた時に拾う。未ログインなら通信しない
        this._refreshHubUsage();
        // 公開記事フッタの「通報」リンク (?report=<記事URL>) から来たら通報ダイアログを開く (ADR-099)
        this._handleReportParam();
        // 同期節の「アカウントでログイン」誘導 → アカウントカテゴリへ切替 (設定は既に開いている)
        const openAccount = () => this._activateSettingsCategory('account-section', { push: true });
        const goto = document.getElementById('hub-goto-account');
        if (goto) goto.addEventListener('click', openAccount);
        const accountRow = document.getElementById('hub-account-row');
        if (accountRow) accountRow.addEventListener('click', openAccount);
        const chip = document.getElementById('sidebar-account');
        if (chip) chip.addEventListener('click', () => this._openSettingsModal('account-section'));
        // 能動同意: 規約/プライバシーへの同意チェックが入って初めて Google ログインボタンを描画する。
        const consent = document.getElementById('account-consent-check');
        if (consent) consent.addEventListener('change', async () => {
            if (consent.checked) {
                try {
                    if (!this.userData.settings) this.userData.settings = {};
                    this.userData.settings.ackTermsPrivacy = { at: new Date().toISOString(), v: 'v1.0' };
                    // 端末にだけ書く。同意のチェックを「端末の変更」に数えない＝未反映の印を立てない (イシュー#1166・M-4 の条件1)
                    await this.saveUserData({ deviceOnly: true });
                } catch (_) {}
            }
            this._ensureAccountSignInButton();
        });
    }

    // Google ログインボタンを描画 (GIS 遅延読込)。アカウントセクション用。
    // 能動同意: 規約/プライバシーの同意チェックが入るまでボタンを出さない (GIS ボタンはクリックで即認証に進むため)。
    _ensureAccountSignInButton() {
        if (typeof HubAuth === 'undefined') return;
        if (HubAuth.isConnected && HubAuth.isConnected() && !SyncConfigManager.loginExpired()) return; // 接続済みは不要
        const host = document.getElementById('account-gsi-button');
        if (!host) return;
        const check = document.getElementById('account-consent-check');
        const hint = document.getElementById('account-consent-hint');
        const consented = !!(check && check.checked);
        host.hidden = !consented;
        const locked = document.getElementById('account-login-locked');
        if (locked) locked.hidden = consented;
        if (hint) hint.textContent = consented ? 'Google の認証画面を表示します。' : 'ログインには、利用規約とプライバシーポリシーへの同意が必要です。';
        if (!consented) return;          // 未同意: ボタンは描画しない
        if (this._accountSignInRendered) return;
        this._accountSignInRendered = true;
        HubAuth.renderSignInButton(host, {
            onConnected: (session) => {
                this._renderAccountSection();
                this._renderHubAuthState();
                this._renderUsageAlert(); // 別の人の容量に替わる
                this._decideDestinationOnLogin(session);
            },
            onError: (e) => toast(e.message, { type: 'error' })
        });
    }

    // 閉じるまで残す知らせを、出した面 (face) を離れた時にも消す。残したままだと、次に開いた画面の下の端のボタンに重なって押せない
    // (幅390の「手動で本を追加」の［追加］・イシュー#1166)。面が隠れると大きさが0になる事で見る (戻る・Esc・節の切り替えのどれでも同じ)
    _dropNoticeOnLeave(notice, face) {
        if (!notice || !face || !face.offsetHeight || typeof ResizeObserver !== 'function') return;
        const watch = new ResizeObserver(() => {
            if (notice.isConnected && face.offsetHeight) return;
            watch.disconnect();
            notice.remove();
        });
        watch.observe(face);
    }

    // ログインした時に、保存先をどうするかを決める (イシュー#1166・設計書24 の N-3)。分け方は SyncConfigManager.loginPlan の1か所。
    // 保存先を書く前に聞く: アカウントの中身を1回読んで (書かない)、読めた時だけ保存先を書いて読み直す。
    // 読めなかった時・箱で断った時は、設定を書いていないので、このアカウントへ送る道が無い
    async _decideDestinationOnLogin(session) {
        const hub = SyncConfigManager.load().hub || {};
        const plan = SyncConfigManager.loginPlan({
            configured: SyncConfigManager.isConfigured(), localHas: this._localHasData(), mark: SyncConfigManager.destinationMark(hub)
        });
        const changed = !!(session && session.accountChanged);
        // 読み直して知らせる。保存先が替わったページは前の人の中身を持っているので、どの出口でも読み直す (イシュー#1208)
        const reloadWith = (kind) => {
            try { sessionStorage.setItem('bookshelf_destNotice', JSON.stringify({ kind, at: Date.now() })); } catch (_) { /* 知らせが出ないだけ */ }
            this._markAfterReload({ kind: 'login', cat: 'account-section' });
            location.reload();
        };
        // 切れた後に別の人で入った: 保存先は未設定のまま (saveLogin が戻してある)。端末に何も無いか、端末の物がこの人の物の時だけ先へ進む
        if (changed && plan !== 'auto' && plan !== 'restore') { reloadWith('switched'); return; }
        if (plan === 'keep' && SyncConfigManager.load().method === 'hub') {
            // 保存先のアカウントに同じ人が戻った。読み込み済みのページは、読み直さずに送り直す。読めていないページは読み直す
            if (this.syncMethod !== 'hub' || this._loadedDestination !== this._syncBaseTarget() || SyncConfigManager.pageMoved({ quiet: true })) { reloadWith('login'); return; }
            toast(this._loginNotice(), { type: 'success' });
            this._resumeAfterLogin();
            return;
        }
        if (plan === 'keep' || plan === 'stay') { toast(this._loginNotice(), { type: 'success' }); return; }
        let format;
        try {
            const adapter = SyncConfigManager.buildAdapter({ method: 'hub', hub });
            if (!adapter) throw new Error('hub adapter');
            format = await new BookshelfStorage(adapter).detectFormat();
        } catch (e) {
            console.warn('ログインの後の先読み:', e);
            if (changed) { reloadWith('unreadable'); return; }
            this._dropNoticeOnLeave(toast(SyncConfigManager.destinationNotice('unreadable'), { type: 'warn', duration: Infinity }), document.getElementById('account-section'));
            return;
        }
        // 先読みの間に、保存先が決まった・ログアウトした (別の操作・別のタブ) 時は、何もしない
        const now = SyncConfigManager.load().hub || {};
        if (SyncConfigManager.isConfigured() || now.uid !== hub.uid || !now.key) { if (changed) location.reload(); return; }
        if (plan === 'ask' && format === 'empty') {
            const ok = await window.confirmDialog(SyncConfigManager.destinationPrompt({ counts: this._localCounts(), mark: 'none', email: hub.email }));
            if (!ok) { toast(SyncConfigManager.destinationNotice('unset'), { type: 'info' }); return; }
            const after = SyncConfigManager.load().hub || {};
            if (SyncConfigManager.isConfigured() || after.uid !== hub.uid || !after.key) return;
            SyncConfigManager.setMethod('hub', undefined, { via: 'login-save', confirmed: true });
        } else {
            SyncConfigManager.setMethod('hub', undefined, { via: { auto: 'login-auto', restore: 'login-restore', ask: 'login-ask' }[plan] });
        }
        location.reload();
    }

    // アカウントセクション本体 + サイドバーチップを現在の接続状態で描画
    _renderAccountSection() {
        const hub = (SyncConfigManager.load().hub) || {};
        const expired = SyncConfigManager.loginExpired(); // 切れている間は、ログインの箱を上に出す (イシュー#1208)
        const hasKey = !!(hub.key && hub.apiBase);
        const connected = hasKey && !expired;
        const disc = document.getElementById('account-disconnected');
        const conn = document.getElementById('account-connected');
        if (disc && conn) {
            document.getElementById('account-plans').hidden = expired;
            document.getElementById('account-expired').hidden = !expired;
            document.getElementById('account-expired-email').textContent = hub.email || '（メールアドレス不明）';
            document.getElementById('account-login-lead').textContent = expired
                ? `ログインが切れました。${hub.email || '同じアカウント'}でログインすると、保存を再開します。`
                : 'Asayake アカウントへの保存、公開、プラン管理にはログインが必要です。';
            disc.hidden = connected;
            conn.hidden = !connected;
            if (connected) {
                const emailEl = document.getElementById('account-email');
                if (emailEl) emailEl.textContent = hub.email || '（ログイン済）';
                this._renderAccountUsageBar(hub);
                this._renderAccountUsername(hub);
            } else {
                // 前に同意した人には、同意の印を入れた形で出す (ログインのたびに押し直させない)。
                // 節を開いている時だけ＝起動の時に Google の部品を先に読まない
                const check = document.getElementById('account-consent-check');
                const acked = !!(this.userData && this.userData.settings && this.userData.settings.ackTermsPrivacy);
                if (check && acked && !this._consentRestored && document.getElementById('account-section')?.classList.contains('pane-active')) {
                    this._consentRestored = true; // 外した印を、描き直しで入れ直さない
                    check.checked = true;
                }
                this._ensureAccountSignInButton();
            }
        }
        this._reflectAdminSection(connected ? hub : null);
        this._reflectAccountChip(hub, hasKey);
        this._refreshSettingsNow();
    }

    _renderAccountUsageBar(hub) {
        hub = hub || (SyncConfigManager.load().hub) || {};
        const used = Number(hub.usedBytes) || 0;
        const quota = Number(hub.quotaBytes) || 0;
        const plus = hub.plan === 'plus';
        const badge = document.getElementById('account-plan-badge');
        if (badge) {
            const cycle = { year: '・年額', month: '・月額' }[hub.interval] || '';
            badge.textContent = plus ? `Plus${cycle}` : '無料';
        }
        const usedEl = document.getElementById('account-usage-used');
        const quotaEl = document.getElementById('account-usage-quota');
        if (usedEl) usedEl.textContent = this._formatBytes(used);
        if (quotaEl) quotaEl.textContent = quota ? this._formatBytes(quota).replace(/(\.\d)0 GB$/, '$1 GB') : '—'; // 3.00 GB → 3.0 GB
        const fill = document.getElementById('account-usage-fill');
        if (fill) {
            const ratio = quota > 0 ? Math.min(1, used / quota) : 0;
            fill.style.width = `${(ratio * 100).toFixed(1)}%`;
            fill.classList.toggle('is-warn', ratio >= 0.8 && ratio < 0.98);
            fill.classList.toggle('is-full', ratio >= 0.98);
        }
        // 課金導線 (ADR-035): Free=アップグレード提示 / Plus=課金状態 + 管理。接続済みのみ
        const billing = document.getElementById('account-billing');
        const plusBox = document.getElementById('account-plus');
        if (plusBox) plusBox.hidden = !plus;
        const upgrade = document.getElementById('account-upgrade');
        const manage = document.getElementById('account-manage-billing');
        if (billing) billing.hidden = false;
        if (upgrade) upgrade.hidden = plus;
        // 「支払いの管理」(Stripe Billing Portal) は実際に Stripe サブスクがある時だけ。
        // 管理者付与の Plus (comp) や未払いは Stripe 顧客が無く Portal を開けないので出さない (ADR-039)。
        if (manage) manage.hidden = !(plus && hub.billingManaged);
        // comp (管理者付与 Plus, billingManaged=false) 向けの案内 (イシュー#231)。
        // billingManaged だけでは comp と stale (Stripe リンク残骸) を区別できないため、
        // hub.planSource (イシュー#248・ADR-038/039) で振り分ける。旧 hub は planSource が
        // 無く null で返るため、その間は従来どおり comp 側を表示する (フロント先行でもデグレしない)。
        const compNotice = document.getElementById('account-comp-notice');
        if (compNotice) compNotice.hidden = !(plus && !hub.billingManaged && hub.planSource !== 'stale');
        // stale (Stripe のリンクが掃除された残骸で plan だけ plus が残った状態) 向けの案内 (イシュー#248)。
        // billingManaged=false のうち、comp (planSource:'comp') でない方をここで拾う。
        const staleNotice = document.getElementById('account-stale-notice');
        if (staleNotice) staleNotice.hidden = !(plus && !hub.billingManaged && hub.planSource === 'stale');
        // 支払い遅延警告 (任意項目・イシュー#231)。hub.subStatus は Stripe のサブスク status を
        // そのまま転写したもの (applyStripeEvent) なので 'past_due' 判定に使える。
        const pastDueNotice = document.getElementById('account-past-due-notice');
        if (pastDueNotice) pastDueNotice.hidden = !(plus && hub.billingManaged && hub.subStatus === 'past_due');
        this._renderPlanDetail(hub, plus);
    }

    // 設定の「管理者」カテゴリ (admin-section) の出し分け (ADR-038/#409)。左の項目一覧 (settings-master) の
    // ボタンと節自体の hidden をここ1か所で同期する。_renderAccountSection から常に (connected でなくても)
    // 呼ばれるので、ログアウト・非管理者に戻った再描画で確実に hidden へ戻る。
    _reflectAdminSection(hub) {
        const isAdmin = !!(hub && hub.isAdmin);
        const adminSection = document.getElementById('admin-section');
        if (adminSection) adminSection.hidden = !isAdmin;
        const navBtn = document.querySelector('#settings-master .settings-cat[data-cat="admin-section"]');
        if (navBtn) navBtn.hidden = !isAdmin;
        if (isAdmin && !this._reportReviewLoadedAt) this._loadReportReview();
    }

    // 公開URLのユーザー名 (S6・ADR-076): 現在値表示。未設定は目立たせる (公開ボタンでブロックされるため)。
    _renderAccountUsername(hub) {
        hub = hub || (SyncConfigManager.load().hub) || {};
        const cur = document.getElementById('account-username-current');
        if (cur) {
            if (hub.username) {
                cur.textContent = (hub.bookshelfBase || hub.username).replace(/^https?:\/\//, '');
            } else {
                cur.textContent = '未設定（公開には設定が必要です）';
            }
        }
    }

    // 「変更」で行の下に欄を開き、もう一度押すと閉じる。開いた時は今の名前から直せるようにする
    _toggleAccountUsernameForm(open) {
        const form = document.getElementById('account-username-form');
        const btn = document.getElementById('account-username-edit');
        const input = document.getElementById('account-username-input');
        if (!form || !btn || !input) return;
        const show = open === undefined ? form.hidden : open;
        form.hidden = !show;
        btn.setAttribute('aria-expanded', String(show));
        btn.textContent = show ? '閉じる' : '変更';
        this._accountUsernameError('');
        if (!show) return;
        input.value = (SyncConfigManager.load().hub || {}).username || '';
        input.focus();
        input.select();
    }

    // 欄の下の理由。空なら消す
    _accountUsernameError(text) {
        const err = document.getElementById('account-username-error');
        if (err) { err.textContent = text; err.hidden = !text; }
        document.getElementById('account-username-input')?.setAttribute('aria-invalid', String(!!text));
    }

    // username 設定/変更フォームの送信 (POST <hub>/username へ接続, S6・ADR-076)。
    // ここで見るのは字数だけ (外なら送らない・イシュー#1216)。使える字・予約語・重複は送った先の判定に任せる
    async _saveAccountUsername() {
        const input = document.getElementById('account-username-input');
        const btn = document.getElementById('account-username-save');
        if (!input) return;
        const val = input.value.trim();
        this._accountUsernameError(!val ? 'ユーザー名を入力してください。' : val.length < 3 || val.length > 30 ? '3〜30字で入力してください。' : '');
        if (!val || val.length < 3 || val.length > 30) return;
        if (typeof HubAuth === 'undefined') return;
        if (btn) btn.disabled = true;
        try {
            const { username } = await HubAuth.setUsername(val);
            toast(`ユーザー名を「${username}」に設定しました。`, { type: 'success' });
            this._renderAccountUsername();
            this._toggleAccountUsernameForm(false);
            document.getElementById('account-username-edit')?.focus();
        } catch (e) {
            this._accountUsernameError(e.message);
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    // Plus の次の更新日と解約予約を表示する (ADR-035 追補)。年額・月額は「プラン」の行が出す。
    // データは Worker が Stripe webhook から KV に保存し /usage で返す。古い Worker・未取得なら何も出さない。
    _renderPlanDetail(hub, plus) {
        const wrap = document.getElementById('account-plan-detail');
        const periodEl = document.getElementById('account-plan-period');
        const cancelEl = document.getElementById('account-plan-cancel');
        if (!wrap || !periodEl || !cancelEl) return;
        const end = Number(hub.currentPeriodEnd) || 0;   // unix 秒
        wrap.hidden = !(plus && end);
        cancelEl.hidden = !(plus && end && hub.cancelAtPeriodEnd);
        periodEl.textContent = end ? this._formatDate(end * 1000) : '';
    }

    // unix ミリ秒 → 2027年12月28日 (ローカル)
    _formatDate(ms) {
        const d = new Date(ms);
        if (isNaN(d.getTime())) return '';
        return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    }

    _reflectAccountChip(hub, connected) {
        hub = hub || (SyncConfigManager.load().hub) || {};
        if (connected === undefined) connected = !!(hub.key && hub.apiBase);
        const label = document.getElementById('sidebar-account-label');
        const plan = document.getElementById('sidebar-account-plan');
        if (label) label.textContent = connected ? (hub.email || 'ログイン中') : 'ログイン';
        if (plan) {
            const plus = hub.plan === 'plus';
            plan.hidden = !connected;
            plan.textContent = plus ? 'Plus' : '無料';
            plan.classList.toggle('is-plus', plus);
        }
        const chip = document.getElementById('sidebar-account');
        if (chip) chip.classList.toggle('is-connected', connected);
    }


    _initUsageAlert() {
        const close = document.getElementById('usage-alert-close');
        if (close) close.addEventListener('click', () => {
            if (this._usageAlertWho) window.UsageAlertClosed.close({ who: this._usageAlertWho, rank: this._usageAlertLevelRank(this._usageAlertLevel) });
            const banner = document.getElementById('usage-alert-banner');
            if (banner) banner.hidden = true;
        });
        const upgrade = document.getElementById('usage-alert-upgrade');
        if (upgrade) upgrade.addEventListener('click', () => this._openSettingsModal('account-section'));
        const exp = document.getElementById('usage-alert-export');
        if (exp) exp.addEventListener('click', () => this.exportUnifiedData());
        this._renderUsageAlert();   // 起動時はキャッシュ (bookshelf_sync の hub) から描画
    }

    _usageAlertLevelRank(level) { return { warn: 1, strong: 2, over: 3 }[level] || 0; }

    _renderUsageAlert(hub) {
        const banner = document.getElementById('usage-alert-banner');
        if (!banner) return;
        hub = hub || (SyncConfigManager.load().hub) || {};
        const connected = !!(hub.key && hub.apiBase);
        const used = Number(hub.usedBytes) || 0;
        const quota = Number(hub.quotaBytes) || 0;
        const plus = hub.plan === 'plus';
        const level = connected ? VirtualBookshelf.usageAlertLevel(used, quota, hub.plan) : null;
        this._usageAlertLevel = level;
        // 閉じた段階は端末が覚える。より深刻な段階に上がった時だけ再表示する (js/usage-alert-closed.js・イシュー#1216)
        this._usageAlertWho = connected ? SyncConfigManager.destinationKey({ method: 'hub', hub }) : null;
        const known = connected && quota > 0 && hub.usedBytes != null;
        if (!window.UsageAlertClosed.shows({ who: this._usageAlertWho, rank: this._usageAlertLevelRank(level), known })) { banner.hidden = true; return; }
        const msg = document.getElementById('usage-alert-msg');
        const upgrade = document.getElementById('usage-alert-upgrade');
        const exp = document.getElementById('usage-alert-export');
        const pct = quota > 0 ? Math.round((used / quota) * 100) : 0;
        if (level === 'over') {
            if (msg) msg.textContent = `Asayake アカウントの容量を超え、保存できません（${this._formatBytes(used)}／上限 ${this._formatBytes(quota)}）。`;
        } else if (level === 'strong') {
            if (msg) msg.textContent = `Asayake アカウントの容量が残りわずかです（${pct}% 使用）。`;
        } else {
            if (msg) msg.textContent = `Asayake アカウントの容量の 80% を使用中です（${this._formatBytes(used)} / ${this._formatBytes(quota)}）。`;
        }
        if (upgrade) upgrade.hidden = plus;
        if (exp) exp.hidden = (level !== 'over');
        banner.classList.toggle('is-critical', level === 'over' || level === 'strong');
        banner.hidden = false;
    }

    // ===== この端末のデータを消す (イシュー#1228) =====
    // 箱の字と、消す仕組みは js/device-wipe.js。ここは、今の状態を渡す所と、押した後の順番だけ
    _deviceWipePrompt() {
        const cfg = SyncConfigManager.load();
        const configured = SyncConfigManager.isConfigured();
        const mark = configured ? null : SyncConfigManager.deviceMark() || window.DeviceWipe.stoppedFrom();
        const unsent = DeviceKeys.unsent(['local', this._bookMemoDest(), mark].filter(Boolean)); // 'local' = 保存先が未設定の間に書いた物
        if (this._pendingSync || this._syncInProgress) unsent.changed = true;
        return window.DeviceWipe.prompt({
            method: configured ? cfg.method : null, folder: (this.obsidianDirHandle && this.obsidianDirHandle.name) || '',
            login: !!(cfg.hub && cfg.hub.key), github: !!(cfg.github && cfg.github.token), mark, counts: this._localCounts(), unsent
        });
    }

    _showWipeFailed() {
        if (this._wipeFailed) this._wipeFailed.remove();
        this._wipeFailed = toast('この端末のデータを消せませんでした。', { type: 'error', duration: Infinity, action: { label: 'もう一度', onClick: () => this._wipeDevice() } });
    }

    // 送っている途中の1本が終わるのを待つ。終わったら true。上限を超えたら false
    _waitWriting(ms) {
        return Promise.race([this.storage._writeTail.then(() => true), new Promise((r) => { setTimeout(() => r(false), ms); })]);
    }

    async _wipeDevice() {
        const btn = document.getElementById('device-wipe-btn');
        if (!btn || btn.disabled) return;
        if (!(await window.confirmDialog(this._deviceWipePrompt()))) return;
        btn.disabled = true;
        btn.textContent = '消しています…';
        const held = this.storage ? this.storage._writeHold : null;
        let ok = true;
        if (this.storage) {
            this.storage.holdWrites('page-moved'); // 新しい保存は始めない
            // フォルダは1件ずつ書くので、途中で切ると半端に残る＝消すのをやめる。ハブと GitHub は1回の送信で全部が入るので、切っても半端にならない
            ok = await this._waitWriting(10000) || this.syncMethod !== 'local';
        }
        const from = SyncConfigManager.isConfigured() ? this.syncMethod : SyncConfigManager.deviceMark() || window.DeviceWipe.stoppedFrom();
        if (!ok || !window.DeviceWipe.request(from)) {
            if (this.storage) { if (held) this.storage.holdWrites(held); else this.storage.releaseWrites(); }
            btn.disabled = false;
            btn.textContent = '消す';
            this._showWipeFailed();
            return;
        }
        HubAuth.stopAutoSelect();
        window.DeviceWipe.reloadHome();
    }

    async _logoutAccount() {
        if (!(await window.confirmDialog({ message: 'ログアウトしますか？\nAsayake アカウントとこの端末のデータは残ります。\nこの端末のデータは、「同期」で消せます。ログアウトすると、ページを読み直します。', okLabel: 'ログアウトする', startOnCancel: true }))) return;
        this._disconnectHub();   // 切断 + 同期=hub なら local に戻す + reload
    }

    // DELETE /account を送る。失敗したら、そのまま見せる文 (「何が起きたか」と「次の手」・FB-04) を持つ Error を投げる
    async _requestAccountDelete(hub) {
        let res;
        try {
            res = await fetch(`${hub.apiBase}/account`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${hub.key}` }
            });
        } catch (_) { // 応答が届いていない = 消えたかどうかは、こちらでは分からない
            throw new Error('アカウントを削除できたか分かりません。通信を確かめて、もう一度お試しください。');
        }
        if (res.ok) return;
        const sentence = await HubAuth.errorSentence(res);
        if (sentence) throw new Error(sentence);
        if (res.status === 401) throw new Error('アカウントがもう無いか、ログインが切れています。ログインし直してお試しください。');
        throw new Error('アカウントを削除できませんでした。時間をおいて、もう一度お試しください。');
    }

    // アカウント削除 (E): ハブ上の保存データと公開サイトを消す。Worker の DELETE /account が前提。
    async _deleteAccount() {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!(hub.key && hub.apiBase)) { toast('未ログインのため、削除できません。', { type: 'warn' }); return; }
        const btn = document.getElementById('account-delete-btn');
        // イシュー#518: confirmDialog は Promise のため、確認待ち中の連打で2回 DELETE が飛ばないよう
        // confirm の前に disabled にする (ネイティブ confirm はブロッキングのため問題化していなかった)。
        if (btn) btn.disabled = true;
        if (this._accountDeleteNotice) this._accountDeleteNotice.remove(); // やり直す時は、前の失敗の知らせを片付ける (重ねない)
        const billing = hub.plan === 'plus' && hub.billingManaged ? 'Plus プランの支払いは停止します。\n' : ''; // 支払いの在る人だけ
        if (!(await window.confirmDialog({ message: `アカウントを削除しますか？\n\nAsayake アカウントのデータと公開サイトを全部消します。取り消せません。\n${billing}GitHub とこの端末のデータは残ります。この端末のデータは、「同期」で消せます。\n\n削除すると、ページを読み直します。`, danger: true, okLabel: '削除する' }))) {
            if (btn) btn.disabled = false;
            return;
        }
        try {
            await this._requestAccountDelete(hub);
        } catch (e) {
            if (btn) btn.disabled = false;
            // 長い文が返ることがあるので、閉じるまで残す (イシュー#1107)
            this._accountDeleteNotice = toast(e.message, { type: 'error', duration: Infinity });
            return;
        }
        // この人のよけた控え (届いていない下書きなど) も消す。ほかの保存先の人の控えは残す (イシュー#1166)
        DeviceKeys.discard(SyncConfigManager.destinationKey({ method: 'hub', hub }));
        window.UsageAlertClosed.forget();
        toast('アカウントを削除しました。', { type: 'success' });
        this._disconnectHub({ stay: false }); // ローカル接続情報も消去して再読み込み
    }

    // 使用量を再取得し、バーを更新 (失敗は黙殺 or notify 時のみ通知)
    async _refreshHubUsage({ notify = false } = {}) {
        if (typeof HubAuth === 'undefined') return;
        try {
            const hub = await HubAuth.refreshUsage();
            if (hub) {
                this._reflectAffiliateField();
                this._renderAccountUsageBar(hub);
                this._reflectAccountChip(hub, true);
                this._renderUsageAlert(hub);
                if (notify) toast('使用量を更新しました。', { type: 'success' });
            }
        } catch (e) {
            console.warn('ハブ使用量の取得に失敗:', e);
            if (notify) toast(`使用量を読めませんでした（${e.message}）。`, { type: 'error' });
        }
    }

    // ===== 課金 (Stripe Checkout / Billing Portal, ADR-035) =====
    // 決済の実体は Stripe ホスト画面。アプリは Worker でセッションを作り、その URL へ遷移するだけ。

    // 決済・支払い管理のページの URL を作らせる。準備中 (503) は null。失敗したら、そのまま見せる文 (FB-04) を持つ Error を投げる。
    // failed = 「何が起きたか」の1文 (「次の手」はここで足す・イシュー#1108)
    async _requestBillingUrl(hub, path, body, failed) {
        const res = await fetch(`${hub.apiBase}${path}`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${hub.key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, returnUrl: location.href.split('?')[0].split('#')[0] })
        }).catch(() => null);
        if (!res) throw new Error(`${failed}通信を確かめて、もう一度お試しください。`);
        if (res.status === 503) return null;
        const sentence = res.ok ? '' : await HubAuth.errorSentence(res);
        if (sentence) throw new Error(sentence);
        if (res.status === 401) throw new Error('Asayake アカウントのログインが切れました。ログインし直してください。');
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (!data || !data.url) throw new Error(`${failed}時間をおいて、もう一度お試しください。`);
        return data.url;
    }

    // Plus にアップグレード: Worker に Checkout セッションを作らせ、Stripe へ遷移
    async _startCheckout(plan) {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!(hub.key && hub.apiBase)) { toast('先にログインしてください。', { type: 'warn' }); return; }
        const btns = ['account-upgrade-monthly', 'account-upgrade-yearly'].map(id => document.getElementById(id));
        btns.forEach(b => { if (b) b.disabled = true; });
        try {
            const url = await this._requestBillingUrl(hub, '/billing/checkout', { plan }, 'Plus の申し込みへ進めませんでした。');
            if (!url) { toast('Plus の決済は準備中です。', { type: 'warn' }); return; }
            location.href = url;   // Stripe Checkout へ遷移
        } catch (e) {
            toast(e.message, { type: 'error' });
        } finally {
            btns.forEach(b => { if (b) b.disabled = false; });
        }
    }

    // 支払い方法・解約の管理: Stripe Billing Portal へ遷移
    async _openBillingPortal() {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!(hub.key && hub.apiBase)) { toast('先にログインしてください。', { type: 'warn' }); return; }
        const btn = document.getElementById('account-manage-billing');
        if (btn) btn.disabled = true;
        try {
            const url = await this._requestBillingUrl(hub, '/billing/portal', {}, '支払い管理を開けませんでした。');
            if (!url) { toast('支払い管理は現在準備中です。', { type: 'warn' }); return; }
            // 戻った時に取り直すための印と、出る前のプランの写し (_handleBillingReturn が読む)
            try { sessionStorage.setItem(BILLING_PORTAL_MARK_KEY, JSON.stringify({ at: Date.now(), snap: this._billingPlanSnapshot(hub) })); } catch (_) {}
            location.href = url;
        } catch (e) {
            toast(e.message, { type: 'error' });
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    // 決済直後のプラン反映を指数バックオフで確認 (WP-B4)。全滅時は案内を出して黙って諦めない
    async _pollPlusActivation() {
        if (await this._pollHubPlan([2000, 4000, 8000, 16000, 30000], (hub) => hub.plan === 'plus')) {
            toast('Plus が有効になりました。', { type: 'success' });
            return;
        }
        toast('Plus の反映を確かめられませんでした（数分後に読み直してください）。', { type: 'error' });
    }

    // 外の決済のページから戻った後の取り直し (決済・支払い管理で共用・イシュー#604)。delays の間隔で
    // プランを取り直して画面へ反映し、isDone(hub) が真になったら true で終える。上限まで届かなければ false
    async _pollHubPlan(delays, isDone) {
        for (const ms of delays) {
            if (ms) await new Promise(r => setTimeout(r, ms));
            try {
                if (typeof HubAuth === 'undefined') break;
                const hub = await HubAuth.refreshUsage();
                if (hub) {
                    this._reflectAffiliateField();
                    this._renderAccountUsageBar(hub);
                    this._reflectAccountChip(hub, true);
                    this._renderUsageAlert(hub);
                    if (isDone(hub)) return true;
                }
            } catch (_) { /* 一時失敗は次の試行へ */ }
        }
        return false;
    }

    // 支払い管理で変わりうるプランの項目 (表示に使うもの) を1つの文字列にする。出る前と戻った後の比較用
    _billingPlanSnapshot(hub) {
        const h = hub || {};
        return JSON.stringify([h.plan || 'free', h.interval || null, h.currentPeriodEnd || null, !!h.cancelAtPeriodEnd, h.subStatus || null, !!h.billingManaged, h.planSource || null]);
    }

    // 外の決済のページからの戻りを受ける入口 (起動時と bfcache からの復元で呼ぶ・イシュー#604)。
    // Checkout は戻り先の ?billing=success|cancel、Billing Portal は出る前に置いた sessionStorage の印で見分ける。
    // プラン反映は Webhook 経由なので使用量 (プラン) を取り直す
    _handleBillingReturn() {
        let mark = null;
        try {
            const raw = sessionStorage.getItem(BILLING_PORTAL_MARK_KEY);
            if (raw) { sessionStorage.removeItem(BILLING_PORTAL_MARK_KEY); mark = JSON.parse(raw); }
        } catch (_) { mark = null; }
        if (mark && Date.now() - Number(mark.at) < BILLING_PORTAL_MARK_TTL_MS) {
            // 出る前の写しと違いが出るまで取り直す。上限まで同じなら静かに終える (何も変えずに戻った時)
            this._pollHubPlan(BILLING_PORTAL_RECHECK_DELAYS_MS, (hub) => this._billingPlanSnapshot(hub) !== mark.snap);
        }
        if (this._billingReturnHandled) return;
        let params;
        try { params = new URLSearchParams(location.search); } catch (_) { return; }
        const billing = params.get('billing');
        if (!billing) return;
        this._billingReturnHandled = true;
        // クエリを URL から除去 (リロードで再通知しない)。段階③: 台帳の写し (history.state) は保つ (H4)
        try {
            params.delete('billing');
            const qs = params.toString();
            history.replaceState(this.nav ? history.state : null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
        } catch (_) {}
        if (billing === 'success') {
            toast('お支払いが完了しました（Plus を反映中）。', { type: 'success' });
            // Webhook 反映の遅れを指数バックオフで最大 ~60 秒待つ (WP-B4)
            this._pollPlusActivation();
        } else if (billing === 'cancel') {
            toast('アップグレードはキャンセルされました。', { type: 'info' });
        }
    }

    _disconnectHub({ stay = true } = {}) {
        const wasMethod = SyncConfigManager.load().method;
        HubAuth.disconnect();
        if (wasMethod === 'hub') {
            // 切断して local に戻った = 保存先を決めていない扱いに戻す (決めた印を外す・イシュー#596)
            SyncConfigManager.resetMethod();
        }
        if (stay) this._markAfterReload({ kind: 'logout', cat: (document.querySelector('#settings-detail .settings-section.pane-active') || {}).id || 'account-section' });
        location.reload();
    }

    // 読み直しをまたいで設定に残る印 (イシュー#1110)。1回だけ・60秒まで。読むのは起動の前半 (_readSettingsReturn)
    _markAfterReload(v) {
        try { sessionStorage.setItem(AFTER_RELOAD_KEY, JSON.stringify({ ...v, at: Date.now() })); } catch (_) { /* no-op: 控えられない時は知らせが出ないだけ */ }
    }

    // 起動の前半 (台帳の boot より前) に1回。ログアウトの読み直し・支払いの戻りなら、開く節を返す
    _readSettingsReturn() {
        let after = null;
        try {
            const raw = sessionStorage.getItem(AFTER_RELOAD_KEY);
            if (raw) { sessionStorage.removeItem(AFTER_RELOAD_KEY); after = JSON.parse(raw); }
        } catch (_) { after = null; }
        if (after && Date.now() - Number(after.at) < AFTER_RELOAD_TTL_MS) return { kind: after.kind, cat: after.cat || 'account-section' };
        let billing = null, portal = null;
        try { billing = new URLSearchParams(location.search).get('billing'); } catch (_) {}
        try { portal = JSON.parse(sessionStorage.getItem(BILLING_PORTAL_MARK_KEY) || 'null'); } catch (_) {}
        if (billing || (portal && Date.now() - Number(portal.at) < BILLING_PORTAL_MARK_TTL_MS)) return { kind: 'billing', cat: 'account-section' };
        return null;
    }

    // 着地で開く節。写しに節の段 (settings-cat) が残っていればそれ・無ければ戻りの節 (1回だけ)
    _takeSettingsLandCat() {
        const face = this.nav && this.nav.state.faces.find((f) => f.id === 'settings-cat');
        const ret = this._settingsReturn;
        this._settingsReturn = null;
        // 段を積まずに開いた節 (パソコン・外から直に開いた時) は、設定の段の控えから読む (イシュー#1113)
        const base = this.nav && this.nav.state.faces.find((f) => f.id === 'settings-modal');
        return (face && face.extra && face.extra.cat) || (ret && ret.cat) || (base && base.extra && base.extra.cat) || null;
    }

    _useHub() {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!(hub.key && hub.apiBase)) {
            toast('先に Asayake アカウントにログインしてください。', { type: 'warn' });
            return;
        }
        SyncConfigManager.setMethod('hub', undefined, { via: 'apply' });
        location.reload();
    }

    _collectGitHubRepoForm() {
        const sel = document.getElementById('github-repo-select');
        const fullName = sel ? sel.value : '';
        let owner = '', repo = '';
        if (fullName && fullName.includes('/')) {
            const parts = fullName.split('/');
            owner = parts[0];
            repo = parts.slice(1).join('/');
        }
        const branchSel = document.getElementById('github-branch-select');
        const branch = (branchSel && branchSel.value) || 'main';
        const val = (id) => (document.getElementById(id)?.value || '').trim();
        return {
            owner,
            repo,
            branch,
            basePath: val('github-base-path')
        };
    }

    async _saveGitHubRepo() {
        const status = document.getElementById('github-status');
        const repo = this._collectGitHubRepoForm();
        const config = SyncConfigManager.load();
        const token = config.github && config.github.token;
        if (!token) {
            if (status) status.textContent = '先に「GitHub に接続」を押してください。';
            return;
        }
        if (!repo.owner || !repo.repo) {
            if (status) status.textContent = 'リポジトリの選択が必要です。';
            return;
        }
        if (this._gitHubFormIsCurrent()) return; // 今の保存先と同じ: 変える物が無い (_reflectGitHubUseRow)
        if (status) status.textContent = '接続を確認中';
        try {
            const adapter = new GitHubAdapter({ ...repo, token });
            await adapter.testConnection();
        } catch (e) {
            if (status) status.textContent = e instanceof GitHubAuthError ? 'GitHub のトークンが無効です。再接続してください。' : `接続できませんでした（${e.message}）。`;
            return;
        }
        const merged = SyncConfigManager.load();
        merged.github = {
            ...(merged.github || {}),
            owner: repo.owner,
            repo: repo.repo,
            branch: repo.branch,
            basePath: repo.basePath
        };
        // 「変更を適用」= 保存先を GitHub に決めた (決めた印も一緒に立てる・イシュー#596)
        SyncConfigManager.setMethod('github', merged, { via: 'apply' });
        if (status) status.textContent = '保存しました。ページを読み直します…';
        setTimeout(() => location.reload(), 800);
    }

    _loadHeaderIconOverrides() {
        try {
            const raw = localStorage.getItem(VirtualBookshelf.HEADER_ICON_OVERRIDES_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch { return {}; }
    }

    // 無くした設定の保存データを片付ける (イシュー#1165)。一覧の並び替えと、プラグインのアイコンの変更。ほかのボタンの分は残す
    _dropRemovedPluginPrefs() {
        try {
            localStorage.removeItem('pluginOrderV1');
            localStorage.removeItem('pluginContribCacheV1');
            const map = this._loadHeaderIconOverrides();
            const rest = Object.fromEntries(Object.entries(map || {}).filter(([k]) => !k.startsWith('plugin:')));
            if (Object.keys(rest).length !== Object.keys(map || {}).length) localStorage.setItem(VirtualBookshelf.HEADER_ICON_OVERRIDES_KEY, JSON.stringify(rest));
        } catch (_) { /* 保存領域が使えない端末には、残っている物も無い */ }
    }

    /**
     * ヘッダーアイテムに紐づく override を取得 ('' なら未設定)
     * @param {string} key  'back-to-main', 'view-toggle:covers' など
     */
    getHeaderIconOverride(key) {
        if (!key) return '';
        const map = this._loadHeaderIconOverrides();
        return map[key] || '';
    }

    // 項目の一覧 (master) を 1 度だけ構築。どの幅でも「一覧 → 項目のページ」の2段 (ADR-273・イシュー#1147)
    _buildSettingsMaster() {
        const host = document.getElementById('settings-master');
        if (!host || host._built) return;
        host._built = true;
        host.innerHTML = '';
        for (const cat of VirtualBookshelf.SETTINGS_CATEGORIES) {
            if (!cat.page && !document.getElementById(cat.id)) continue; // 節が無ければスキップ (page = 専用のページへ行く行)
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'settings-cat';
            btn.dataset.cat = cat.id;
            btn.innerHTML =
                `<span class="settings-cat-ic"><span class="h-icon" data-icon="${cat.icon}" data-icon-size="20"></span></span>` +
                `<span class="settings-cat-tx"><span class="settings-cat-tt"></span><span class="settings-cat-ds"></span></span>` +
                `<span class="settings-cat-chev"><span class="h-icon" data-icon="chevron-right" data-icon-size="16"></span></span>`;
            btn.querySelector('.settings-cat-tt').textContent = cat.label;
            btn.addEventListener('click', () => this._activateSettingsCategory(cat.id, { push: true }));
            let group = host.querySelector(`[data-group="${cat.group}"]`);
            if (!group) {
                group = document.createElement('div');
                group.className = 'settings-cat-group';
                group.dataset.group = cat.group;
                host.appendChild(group);
            }
            group.appendChild(btn);
        }
        if (typeof window.applyIcons === 'function') window.applyIcons(host);
    }

    // 節の一覧の2段目に出す今の値 (イシュー#1113)。値を作る所はここ1つ。error = 赤い字で出す
    _settingsNow(id) {
        switch (id) {
            case 'account-section': {
                const hub = SyncConfigManager.load().hub || {};
                if (!(hub.key && hub.apiBase)) return { text: '未ログイン' };
                const size = (n) => this._formatBytes(n).replace(/\.0+ /, ' '); // 12.0 MB → 12 MB
                const plan = hub.plan === 'plus' ? 'Plus' : '無料';
                return { text: Number(hub.quotaBytes) ? `${plan}・${size(hub.usedBytes)} / ${size(hub.quotaBytes)}` : plan };
            }
            case 'sync-section': { const v = this._syncStateView(); return { text: v ? v.short : '保存先 未設定', error: !!(v && v.error) }; }
            case 'library-section': {
                const st = (this.userData && this.userData._storage) || {};
                return { text: `登録 ${(this.books || []).length}冊・除外 ${(st.exclusions || []).length}冊` };
            }
            case 'display-section': {
                const sel = document.getElementById('setting-default-view');
                const opt = sel && sel.selectedOptions[0];
                return { text: opt ? `本棚の表示形式：${opt.textContent}` : '' };
            }
            case 'longmemo-section': return { text: '起動先・エディタ' };
            case 'plugins-section': {
                const L = this.pluginLoader;
                const n = L && typeof L.getStandardUpdateCount === 'function' ? L.getStandardUpdateCount() : 0;
                return { text: n > 0 ? `更新 ${n}件` : '追加・削除・有効化' };
            }
            case 'guide-section': return { text: '使用方法・開発ガイド' };
            case 'about-section': {
                const rel = document.querySelector('[data-app-release]');
                return { text: `${rel ? `${rel.textContent}・` : ''}規約・問い合わせ` };
            }
            case 'admin-section': return { text: Number.isInteger(this._reportPendingCount) ? `未審査の通報 ${this._reportPendingCount}件` : '' };
            default: return { text: '' };
        }
    }

    // 保存状態の見え方。節の一覧の2段目と「保存状態」の行 (_renderSyncState) の両方がここから描く。未設定は null。
    // short=一覧の短い字 / value=行の右の値 / title=何が起きたか / reason=理由と次の手 / error=赤 / action=行のボタン
    _syncStateView() {
        const fail = (title, reason, action) => ({ short: '保存できませんでした', error: true, title, reason: reason || '', action });
        const retry = { id: 'retry-sync', label: '再試行' };
        const hold = (reason) => fail('この端末のデータと保存先のデータが一致していません', reason, { id: 'resolve-hold', label: '使用するデータを選択' });
        const f = this._syncError ? this._syncFail : null;
        if (f) {
            if (f.phase === 'quiet' || f.phase === 'retrying') return { short: '再試行中', reason: window.SyncFailure.RETRYING_MESSAGE, action: retry };
            // ログインが切れた時は、起動の読込で分かった時も保存で分かった時も同じ形 (イシュー#1208)
            if (f.kind === 'auth' && this.syncMethod === 'hub') return { short: 'ログイン切れ', error: true, title: f.message, action: { id: 'relogin', label: f.actionLabel } };
            return f.hold ? hold(f.detail) : fail('保存できませんでした', f.detail || f.message, f.retryable ? retry : null);
        }
        const { kind, detail } = this._syncStatusBase || {};
        if (this._initLoadFailed) return { ...fail('保存先のデータを読み込めませんでした', this._initLoadFailed.message || detail, { id: 'retry-load', label: '再試行' }), short: '読み込めませんでした' };
        if (kind === 'loading') return { short: '読み込み中', value: '読み込み中' };
        if (kind === 'synced') {
            const d = new Date(this._syncSavedAt);
            const saved = `保存済み ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
            return { short: saved, value: saved, ok: true };
        }
        if (kind === 'held') return hold(detail);
        if (kind === 'failed') return fail('保存できませんでした', detail);
        // 「フォルダを選択」の案内は、保存先がこの端末のフォルダの時だけ (ハブ・GitHub にはその操作が無い)
        if (kind === 'reconnect' && !detail && this.syncMethod !== 'local') return fail('保存できませんでした', '');
        if (kind === 'reconnect') return { short: '要再接続', error: true, title: detail || '保存を続けるには「フォルダを選択」で選び直します。' };
        return null;
    }

    // 節の一覧の2段目を今の値に描き直す。一覧をまだ作っていない (設定を開いていない) 時は何もしない
    _refreshSettingsNow() {
        const host = document.getElementById('settings-master');
        if (!host || !host._built) return;
        const excluded = document.getElementById('exclusions-count');
        if (excluded) excluded.textContent = `${((this.userData && this.userData._storage && this.userData._storage.exclusions) || []).length}冊`;
        host.querySelectorAll('.settings-cat').forEach((btn) => {
            const ds = btn.querySelector('.settings-cat-ds');
            const now = this._settingsNow(btn.dataset.cat);
            ds.textContent = now.text;
            ds.hidden = !now.text;
            ds.classList.toggle('is-error', !!now.error);
        });
    }

    // イシュー#762: 設定の外から「設定の中の画面(節)」へ直接開いた時、戻る1回で設定ごと閉じるかの切り替え
    // (ハヘロ決裁 2026-11-23 案A。ハヘロが iPhone で使って承認するまで残す・21_UIUX方針 (c)-2)。
    // 全員を前の形 (17表 D11＝戻る1回目は設定の一覧) に戻す時は SETTINGS_JUMP_CLOSE_DEFAULT を false にする (1行)。
    // 端末ごと: localStorage 'bookshelf.flag.settingsJumpClose' が '0' = 前の形・'1' = 新しい形・それ以外 = 既定。
    _settingsJumpCloseOn() {
        const SETTINGS_JUMP_CLOSE_DEFAULT = true;
        try {
            const v = window.localStorage.getItem('bookshelf.flag.settingsJumpClose');
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return SETTINGS_JUMP_CLOSE_DEFAULT;
    }

    // イシュー#943: 説明の末尾などの「(registerDetailSection)」型の括弧 (英字の名前だけ) を説明から外して返す
    _splitPluginDescApis(text) {
        const apis = [];
        const re = /\s*[(（]\s*([A-Za-z_$][\w.$]*(?:\s*[,、/]\s*[A-Za-z_$][\w.$]*)*)\s*[)）]/g;
        const out = String(text).replace(re, (_, names) => {
            names.split(/\s*[,、/]\s*/).forEach(n => { if (n && !apis.includes(n)) apis.push(n); });
            return '';
        });
        return { text: out, apis };
    }

    // イシュー#943: プラグインの専用ページを開く入口 (設定の行・#/plugins の着地・進むで開き直す)。
    // 親 (設定の一覧) が開いていなければ先に開く (直に開いた時も←・ESC・戻るの行き先を設定の一覧にそろえる)
    async _openPluginsPage() {
        const modal = document.getElementById('plugins-page');
        if (!modal) return;
        const settings = document.getElementById('settings-modal');
        if (!(settings && settings.classList.contains('show'))) await this._openSettingsModal();
        if (this._overlays().has('plugins-page')) return;
        modal.classList.add('settings-fullpage');
        this._overlays().open(modal, { kind: 'modal', size: 'lg', hist: false, onClose: () => this._setPluginsView(null) });
        if (typeof window.applyIcons === 'function') window.applyIcons(modal);
        this._surface().open('plugins-page', { close: (o) => this._closePluginsPage(o), route: { view: 'plugins' } });
        if (!modal.dataset.bound) {
            modal.dataset.bound = '1';
            const back = document.getElementById('plugins-page-back');
            if (back) back.addEventListener('click', () => (this._inPluginPage() ? this._closePluginPage() : this._closePluginsPage()));
            this._bindPluginListEvents();
            // 幅が境目をまたぐと、左の列の下のボタンの並び (縦・横) が変わる
            window.viewport.onChange(() => this._renderPluginOrderRows());
        }
        this._renderPluginListSection().catch(e => console.warn('plugin list render failed', e));
    }

    // イシュー#943: ←・ESC・戻るで閉じる。行き先は Surface の define の親 (設定の一覧)
    _closePluginsPage({ fromHistory = false } = {}) {
        this._overlays().close('plugins-page', { reason: fromHistory ? 'history' : 'button' });
        if (fromHistory) return;
        this._surface().close('plugins-page', { route: this._surface().parent('plugins-page') || { view: 'settings' } });
    }

    // 設定の上に載っているページ (本棚管理・本を取り込む) を閉じて、下の設定を出す。載っていなければ false
    _closePageOverSettings() {
        const top = this._topPageFace();
        if (top === 'shelves-page') this._closeShelvesPage();
        else if (top === 'import-modal') this.closeImportModal();
        else return false;
        return true;
    }

    // 設定を閉じた時に戻す URL。記事エディタの上に積んだ時は、下に残っている一覧・記事の URL へ戻す
    // (イシュー#1065: いつも main に戻すと、Esc で閉じた後の段だけ URL が合わず、次の ← が一覧へ着かなかった)
    _settingsParentRoute() {
        const ov = this._overlays();
        const below = [...ov.stack].reverse().find((x) => ['shelves-page', 'import-modal'].includes(x.id)); // 設定のすぐ下のページ
        if (below) return { view: below.id === 'import-modal' ? 'import' : 'shelves' };
        if (!(ov && ov.has && ov.has('publish-pages-modal'))) {
            // 下に見えている本棚へ戻す (イシュー#1147)。slug の決め方は switchBookshelf と同じ
            const id = this.currentBookshelf;
            if (!id || !document.body.classList.contains('app-view-bookshelf')) return { view: 'main' };
            const bs = this.bookshelfManager?.getById?.(id) || this.bookshelfManager?.getByInternalId?.(id);
            return { view: 'bookshelf', slug: (bs && bs.slug) || id };
        }
        const ev = document.getElementById('art-edit-view');
        return ev && !ev.hidden && this._artEditingId ? { view: 'publish', id: this._artEditingId } : { view: 'publish' };
    }

    // 「仕上げと送信」の上の1枚 (広告・送り先の設定・タグ・見た目) から設定へ移る時 (イシュー#1065・#1210)。打ちかけのタグは控えに在り、開き直すと欄に出る。
    //1枚と面を続けて閉じると、段の go(-1) が
    // 設定の段を書いた後に走って設定が閉じる (#513 S6 と同じ競合)。見た目だけここで閉じ、段は switchTo の1回の replace で移す
    _artFacesToSettings() {
        if (!this.nav) return null;
        const sheets = ['art-target-sheet', 'art-ad-sheet', 'art-tag-sheet', 'art-look-sheet'].filter((id) => this.nav.hasFace(id));
        if (!sheets.length || !this.nav.hasFace('art-publish-modal')) return null;
        const at = document.activeElement;
        if (at && at.closest('#art-target-sheet')) at.blur(); // 打った字の change を、隠す前に届ける
        this._artSheetKbOff();
        for (const id of sheets) document.getElementById(id).hidden = true;
        this._artTagSheet = null;
        document.getElementById('art-publish-modal').classList.remove('is-looking');
        document.getElementById('art-publish-modal').removeAttribute('data-ov-kb-open');
        this._overlays().close('art-publish-modal', { reason: 'program' });
        return [...sheets, 'art-publish-modal'];
    }

    async _openSettingsModal(targetId, { switchFrom, reopen } = {}) {
        const modal = document.getElementById('settings-modal');
        if (!modal) return;
        // イシュー#762: 開く前に設定が開いていたか (外から開くのか・設定の中からの移動か)
        const wasOpen = modal.classList.contains('show');
        if (wasOpen && this._closePageOverSettings()) { if (!targetId) return; } // 設定は下に在る = 上のページを閉じて戻る
        this._buildSettingsMaster();
        this._refreshSettingsNow();
        // 標準機能の更新の件数を入口 (プラグインの行の説明) に出す。判定を待たない (イシュー#815・ハヘロ決裁「2イ」)
        this._refreshPluginUpdateHint().catch(e => console.warn('plugin update hint failed', e));
        // 設定は「別の仕事」= 公開まわりの面を閉じてから開く (§6-4「移る前に閉じる」・イシュー#367)。入口ごとの
        // 個別の閉じ方 (旧: ここで公開パネルだけ・_confirmOpenSettings で公開モーダルだけ) をこの 1 か所に寄せた
        if (!switchFrom) switchFrom = this._artFacesToSettings() || undefined;
        this._closeOverlaysForTransition();
        // イシュー#435: 「アプリのページ」として開く(#430の統一方針の横展開)。技術基盤(overlays.open/NavState)は
        // そのまま、見た目だけ全画面+サイドバー残存+×なしにする(css/bookshelf.css「設定を全画面ページとして開く」節)。
        modal.classList.add('settings-fullpage');
        // イシュー#513 S6: switchFrom(呼び手が既に閉じた公開系の面のid配列)が渡された時は、段は
        // Surface.switchToの1回のreplaceに任せる(下のswitchTo呼び出し)。hist:falseにしてここでは
        // 重ねてpushしない(二重に段を積まないため)。
        const hasSwitchFrom = Array.isArray(switchFrom) && switchFrom.length > 0;
        // 重なり管理役: 大 (lg・左に項目一覧・右に中身)。hist:true = 履歴の段 (settings-modal) は管理役の hooks 経由で
        // _modalHistPush/Pop (NavState) に積む。戻る/×/ESC で閉じた後片付け (一覧へ戻す) は onClose。
        // イシュー#468では route/returnRoute付与で back-nav-matrix X08 が新規に落ち撤回したが、イシュー#494 step2で
        // 原因を実測特定(settings-cat段のclose(go・遅延)とsettings-modal段のclose+route復元(closeFace3・replace・
        // 即時)が同じEsc操作内で2回 individually apply され実行タイミングが噛み合わない→段が余る)。
        // _modalHistPop側(id==='settings-modal'の分岐)でsettings-cat残存時は1回のnav.closeSettingsにまとめて
        // 解消済み(#442のclosePublish3と同じ形)。onCloseは「settings-catのpop」を呼ばない(DOM後片付けのみ)。
        this._overlays().open(modal, {
            kind: 'modal', size: 'lg', hist: !hasSwitchFrom,
            route: { view: 'settings' }, returnRoute: this._surface().parent('settings-modal') || { view: 'main' }, // イシュー#494・親はSurfaceのdefineで決める(イシュー#511 X1)
            onClose: () => {
                this._showSettingsMaster();
                this._landOnRemovedShelf();
                this._updateSidebarActive(); // 左の列の色を元の本棚へ戻す (イシュー#1110)
            },
        });
        this._updateSidebarActive(); // 開いている間は「設定」に色 (イシュー#1110)
        if (hasSwitchFrom) {
            // イシュー#513 S6: close直後にopenする2回apply構成(go予約→push)は、goがmicrotaskで未消化の
            // まま次のpushがreplaceへ変換され、残ったgoが書き換え済みの段を後から巻き戻す競合を起こす
            // (実測・#513 step3)。段だけSurface.switchToの1回のreplaceで差し替える。
            this._surface().switchTo(switchFrom, 'settings-modal', {
                close: (o) => this._overlays().close('settings-modal', { reason: 'history', fromHistory: !!(o && o.fromHistory) }),
                route: { view: 'settings' },
            });
        }
        // 開くたびに最新化 (プラン変化・別端末更新に追従)。軽い再描画のみ。重い market/プラグイン一覧は
        // プラグインカテゴリを開いた時だけ描画する (毎回全再描画をやめる, ADR-047 P2)。
        this._reflectAffiliateField();
        this._setupErrReportSwitch();
        this._setupAccountUI();
        this._renderAccountSection();
        // 初期表示: targetId があればその節へ / 無ければ一覧
        if (targetId) {
            // イシュー#762: 外から節へ直接開いた時は詳細の段 (settings-cat) を積まない＝戻る1回で設定ごと閉じる。
            // 進むの開き直し (reopen) と設定の中からの移動は今どおり積む。
            const jump = !wasOpen && !reopen && this._settingsJumpCloseOn();
            this._scrollSettingsTo(targetId, { push: !jump });
        } else {
            this._showSettingsMaster();
        }
    }

    // イシュー#584: 「エラー情報を運営に送信」(アプリ情報の節)。端末ごとの設定で、押したらすぐ効く。
    // 見せ方はオン＝送る。保存する値は「送らない」の印のまま (イシュー#1113 で見せ方だけ逆にした)。
    // エラーは起動の途中でも起きるので userData (同期) には乗せず localStorage 直書き ('1'=送らない・戻したらキーを消す)。
    // 送ってよいかの判定は js/ui-feedback.js errorReportEnabled() の1か所 (このキーが '1' なら必ず送らない)。
    _setupErrReportSwitch() {
        const cb = document.getElementById('setting-err-report-on');
        if (!cb) return;
        const KEY = 'bookshelf_errReportOff';
        try { cb.checked = localStorage.getItem(KEY) !== '1'; } catch (_) { cb.checked = true; }
        if (cb.dataset.bound) return;
        cb.dataset.bound = '1';
        cb.addEventListener('change', () => {
            try {
                if (cb.checked) localStorage.removeItem(KEY);
                else localStorage.setItem(KEY, '1');
            } catch (_) { /* localStorage 不可の端末はそもそも送らない (ui-feedback.js markErrorReported) */ }
        });
    }

    // 開いたカテゴリだけ重い描画 (毎回のプラグイン一覧の再描画を回避)。
    // マーケット描画は C-251 で撤去 (_renderMarketSection は温存・呼ばないだけ)
    _renderSettingsCategory(id) {
        if (id === 'plugins-section') {
            this._renderPluginListSection().catch(e => console.warn('plugin list render failed', e));
        } else if (id === 'account-section') {
            this._setupAccountUI();
            this._renderAccountSection();
        } else if (id === 'sync-section') {
            // ハブパネルが表示中ならここで GIS ボタンを実体化する (ブート時は先読みしないため、
            // セレクト変更なしで同期節を開いた場合の受け皿がここになる)
            this._renderHubAuthState();
        } else if (id === 'longmemo-section') {
            this._renderLongmemoTplRow(); // イシュー#819
            this._reflectBookMemoEditor();
        }
    }

    // 「使用するエディタ」の欄。Obsidian と外部エディタは、保存先がこの端末のフォルダの間だけ選べる。それ以外の間は、
    // 実際に効く「アプリ内エディタ」を出し、保存した値は変えない (フォルダに戻すと元の値・イシュー#1216)
    _reflectBookMemoEditor() {
        const sel = document.getElementById('book-memo-open-with');
        if (!sel) return;
        const folder = SyncConfigManager.isConfigured() && SyncConfigManager.load().method === 'local';
        for (const o of sel.options) o.disabled = !folder && o.value !== 'app-editor';
        sel.value = (folder && this.userData?.settings?.bookMemoOpenWith) || 'app-editor';
    }

    // 設定→Kindle・読書ノートの「読書ノートのテンプレート」の行 (イシュー#819)。テンプレートを登録したプラグインが設定の画面を
    // 持つ時だけ出す。押すとテンプレートのページを開く (エディタの一覧の下と同じ行き先)。
    _renderLongmemoTplRow() {
        const row = document.getElementById('longmemo-tpl-row');
        if (!row) return;
        const list = this.pluginAPI?.getBookMemoTemplateList?.() || [];
        const ids = this._bookMemoTplManagers(list);
        const first = document.getElementById('longmemo-tpl-open');
        row.querySelectorAll('.ui-row').forEach((el) => { if (el !== first) el.remove(); });
        ids.forEach((id, i) => {
            const btn = i === 0 ? first : first.cloneNode(true);
            if (i > 0) { btn.removeAttribute('id'); row.appendChild(btn); }
            // 登録したプラグインが2つ以上の時だけ、どれの物かを名前に足す
            btn.querySelector('.ui-row-name').textContent = ids.length > 1 ? `読書ノートのテンプレート（${this._getPluginManifest(id)?.name || id}）` : '読書ノートのテンプレート';
            btn.onclick = () => this._openBookMemoTplPage(id);
        });
        row.hidden = ids.length === 0;
    }

    // 項目のページを開く (pane 表示 + ヘッダー差し替え + 遅延描画)。一覧→項目で履歴を 1 段積む (戻る/スワイプで一覧へ)。
    // cat = 読み直しで開き直す時の行き先 (節の id か、節の中の要素の id)
    _activateSettingsCategory(id, { push = true, cat: land = id } = {}) {
        // イシュー#943: プラグインは専用ページ #/plugins へ移る
        if (id === 'plugins-section') { this._openPluginsPage(); return; }
        const content = document.querySelector('.settings-modal-content');
        const detail = document.getElementById('settings-detail');
        const target = document.getElementById(id);
        if (!content || !detail || !target || !detail.contains(target)) return;
        // 一覧→項目で1段積む (戻る=一覧へ)。項目から別の項目へは積み増さない
        if (push) {
            this._surface().open('settings-cat', { extra: { cat: land }, close: () => this._showSettingsMaster() });
            // 節から別の節へ移った時は段を積み増さないので、控えだけ今の節に替える (読み直しで前の節が開かないように)
            const face = this.nav && this.nav.state.faces.find((f) => f.id === 'settings-cat');
            if (face && face.extra && face.extra.cat !== land) this.nav.setExtra('settings-cat', { cat: land });
        }
        else this._rememberSettingsCat(land);
        this._setGitHubLinkOnly(land === 'sync-config-github');
        detail.querySelectorAll('.settings-section.pane-active').forEach(el => el.classList.remove('pane-active'));
        target.classList.add('pane-active');
        const cat = VirtualBookshelf.SETTINGS_CATEGORIES.find(c => c.id === id);
        const titleEl = document.getElementById('settings-md-title');
        const backBtn = document.getElementById('settings-back');
        // 縦に送る所は一覧と共通 (.settings-md-body)。項目のページは上から出し、一覧へ戻った時は元の位置に戻す
        const body = content.querySelector('.settings-md-body');
        if (body && content.dataset.settingsView === 'master') this._settingsListTop = body.scrollTop;
        content.dataset.settingsView = 'detail';
        // 頭は「←」と、その項目の絵と名前
        if (titleEl) this._setSettingsTitle(titleEl, cat ? cat.label : '設定', cat ? cat.icon : 'settings');
        if (backBtn) backBtn.hidden = false;
        this._renderSettingsCategory(id);
        if (body) body.scrollTop = 0;
        this._updateStatusBar(); // 読込の失敗の行の置き場所 (_loadFailureInSettings・イシュー#1166)
    }

    // 頭の題。アイコンはパソコンだけ出す (狭い幅は css が隠す)
    _setSettingsTitle(titleEl, label, icon = 'settings') {
        titleEl.innerHTML = `<span class="h-icon" data-icon="${icon}" data-icon-size="20"></span>`;
        titleEl.appendChild(document.createTextNode(label));
        if (typeof window.applyIcons === 'function') window.applyIcons(titleEl);
    }

    // 一覧 (master) ビューへ戻す。
    _showSettingsMaster() {
        const content = document.querySelector('.settings-modal-content');
        if (!content) return;
        const wasDetail = content.dataset.settingsView === 'detail';
        content.dataset.settingsView = 'master';
        const body = content.querySelector('.settings-md-body');
        if (body && wasDetail) body.scrollTop = this._settingsListTop || 0;
        const detail = document.getElementById('settings-detail');
        if (detail) detail.querySelectorAll('.settings-section.pane-active').forEach(el => el.classList.remove('pane-active'));
        const titleEl = document.getElementById('settings-md-title');
        if (titleEl) this._setSettingsTitle(titleEl, '設定');
        const backBtn = document.getElementById('settings-back');
        if (backBtn) backBtn.hidden = true;
        this._setGitHubLinkOnly(false);
        this._updateStatusBar(); // 読込の失敗の行の置き場所 (_loadFailureInSettings・イシュー#1166)
    }

    // 設定の、項目のページを見ている間か (上に別のページや窓が載っていない事は呼び手が見る)
    _inSettingsDetail() {
        const content = document.querySelector('.settings-modal-content');
        return this._overlays().has('settings-modal') && !!content && content.dataset.settingsView === 'detail';
    }

    // 項目のページの「←」と Esc (イシュー#1113・#1147)。ブラウザの「戻る」と同じ所へ着く:
    // 一覧から入った時は一覧へ、外から節へ直に入った時は設定ごと閉じて元の画面へ。URL を直に開いて前の画面が無い時だけ一覧へ
    _settingsBack() {
        const nav = this.nav;
        const face = nav && nav.state.faces.find((f) => f.id === 'settings-modal');
        if (nav && !nav.hasFace('settings-cat') && face && (!face.landed || face.back)) { nav.back(); return; }
        this._settingsToList();
    }

    // 節のページから設定の一覧へ。節の段が在れば外す (「←」・Esc と、左の列・下のメニューの「設定」)
    _settingsToList() {
        if (this.nav && this.nav.hasFace('settings-cat')) this._surface().close('settings-cat');
        else this._rememberSettingsCat(null);
        this._showSettingsMaster();
    }

    // 段を積まずに開いた節を、設定の段に控える (読み直し・「進む」で同じ節を開く)
    _rememberSettingsCat(cat) {
        const face = this.nav && this.nav.state.faces.find((f) => f.id === 'settings-modal');
        if (face && ((face.extra && face.extra.cat) || null) !== cat) this.nav.setExtra('settings-modal', { cat });
    }

    // 「←」を 1 度だけ配線。popstate は NavState (nav.start()) が唯一の聞き手 (イシュー#407)。
    _bindSettingsPopstate() {
        if (this._settingsPopstateBound) return;
        this._settingsPopstateBound = true;
        const backBtn = document.getElementById('settings-back');
        if (backBtn) backBtn.addEventListener('click', () => this._settingsBack());
    }

    // 設定モーダル内の特定要素/節へジャンプ (該当カテゴリを開いて要素へフォーカス)。
    // 引数 targetId は要素 id (節そのものでも、節の中の要素でも可)。
    // push=false は項目の段を積まない (外から直接開いた時・イシュー#762)。
    _scrollSettingsTo(targetId, { push = true } = {}) {
        if (targetId === 'plugins-section') { this._activateSettingsCategory(targetId); return; }
        const el = targetId && document.getElementById(targetId);
        if (!el) return;
        const section = el.closest('.settings-section');
        if (section && section.id) this._activateSettingsCategory(section.id, { push, cat: targetId === 'sync-config-github' ? targetId : section.id });
        if (el !== section) {
            // 折りたたみ (details) の中の項目へ案内するときは、祖先を開いてから見せる (例: 公開先の変更)
            for (let d = el.parentElement && el.parentElement.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            try { if (typeof el.focus === 'function') el.focus({ preventScroll: true }); } catch (_) {}
        }
    }


    _defaultHeaderLayout() {
        // 既定は空。有効プラグインの UI ボタンは _currentHeaderLayout で自動追加される (ADR-047 P1)。
        return { items: [] };
    }

    _newPlacementId() {
        return 'p_' + Math.random().toString(36).slice(2, 10);
    }

    _loadHeaderLayout() {
        try {
            const raw = localStorage.getItem(VirtualBookshelf.HEADER_LAYOUT_STORAGE_KEY);
            if (!raw) return null;
            const p = JSON.parse(raw);
            if (!p || !Array.isArray(p.items)) return null;
            return {
                items: p.items
                    .filter(it => it && typeof it.key === 'string')
                    .map(it => ({ id: it.id || this._newPlacementId(), key: it.key }))
            };
        } catch (_) { return null; }
    }

    _saveHeaderLayout(layout) {
        try {
            localStorage.setItem(VirtualBookshelf.HEADER_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
        } catch (_) {}
    }

    /**
     * 利用可能なヘッダー項目一覧 (静的 + プラグイン)
     */
    _enumerateHeaderItems() {
        const meta = VirtualBookshelf.HEADER_ITEMS_META;
        const list = Object.keys(meta).map(key => ({
            key,
            label: meta[key].label,
            emoji: meta[key].emoji || '',
            required: !!meta[key].required,
            duplicatable: !!meta[key].duplicatable,
            needsBookshelf: !!meta[key].needsBookshelf,
            isPlugin: false
        }));
        if (this.pluginAPI && Array.isArray(this.pluginAPI._uiButtons)) {
            for (const btn of this.pluginAPI._uiButtons) {
                list.push({
                    key: `plugin:${btn.id}`,
                    label: btn.label,
                    emoji: btn.emoji || '🧩',
                    required: false,
                    duplicatable: false,
                    needsBookshelf: false,
                    isPlugin: true,
                    buttonId: btn.id
                });
            }
        }
        return list;
    }

    _getItemMeta(key) {
        if (key.startsWith('plugin:')) {
            return { duplicatable: false, required: false };
        }
        const m = VirtualBookshelf.HEADER_ITEMS_META[key];
        return m ? { duplicatable: !!m.duplicatable, required: !!m.required } : null;
    }

    /**
     * 現在のレイアウト (検証 + open-settings 自動補完)
     */
    // ===== プラグインボタンの表示/非表示 (有効のままアイコンだけ隠す) =====
    // settings.hiddenPluginButtons = [pluginId, ...]。プラグインは読み込んだまま (機能は有効)、
    // サイドバーの UI ボタンだけ描画しない。
    _isPluginButtonHidden(pluginId) {
        const arr = this.userData?.settings?.hiddenPluginButtons;
        return Array.isArray(arr) && arr.includes(pluginId);
    }

    async _setPluginButtonHidden(pluginId, hidden) {
        if (!this.userData.settings) this.userData.settings = {};
        const set = new Set(this.userData.settings.hiddenPluginButtons || []);
        if (hidden) set.add(pluginId); else set.delete(pluginId);
        this.userData.settings.hiddenPluginButtons = [...set];
        await this.saveUserData();
        this._applyHeaderLayout();
    }

    _currentHeaderLayout() {
        let layout = this._loadHeaderLayout();
        if (!layout) layout = this._defaultHeaderLayout();

        // 未知 key を除去
        const knownKeys = new Set(this._enumerateHeaderItems().map(i => i.key));
        layout.items = layout.items.filter(it => knownKeys.has(it.key));

        // 非 duplicatable の重複を除去 (古い stored 互換)
        const seenNonDup = new Set();
        layout.items = layout.items.filter(it => {
            const m = this._getItemMeta(it.key);
            if (m && !m.duplicatable) {
                if (seenNonDup.has(it.key)) return false;
                seenNonDup.add(it.key);
            }
            return true;
        });

        for (const it of layout.items) if (!it.id) it.id = this._newPlacementId();

        // 有効プラグインの UI ボタンを自動追加 (ヘッダーカスタマイザ廃止後は明示配置しないため)。
        // 既に配置済みのものは位置を保持、新規は末尾へ追加。
        if (this.pluginAPI && Array.isArray(this.pluginAPI._uiButtons)) {
            const placed = new Set(layout.items.map(it => it.key));
            for (const btn of this.pluginAPI._uiButtons) {
                const key = `plugin:${btn.id}`;
                if (placed.has(key)) continue;
                if (this._isPluginButtonHidden(btn.pluginId)) continue; // 非表示設定のプラグインは自動追加しない
                layout.items.push({ id: this._newPlacementId(), key });
            }
        }

        // required アイテム (open-settings) の存在保証
        for (const [key, meta] of Object.entries(VirtualBookshelf.HEADER_ITEMS_META)) {
            if (meta.required && !layout.items.some(it => it.key === key)) {
                layout.items.push({ id: this._newPlacementId(), key });
            }
        }
        // (旧仕様) 「設定」を常に末尾に強制していたが、D&D で動かしても戻ってしまい
        // 「設定だけ並び替えできない」状態になっていたため撤廃。設定も自由に並び替え可能。
        return layout;
    }

    /**
     * 起動時に静的アイテムの DOM テンプレートを記録 (元 DOM は除去)。
     * 全静的アイテムをテンプレ化することで、_applyHeaderLayout は常にクリーンビルドできる。
     */
    _initHeaderTemplates() {
        if (this._headerTemplates) return;
        this._headerTemplates = new Map();
        const staticKeys = Object.keys(VirtualBookshelf.HEADER_ITEMS_META);
        for (const key of staticKeys) {
            const el = document.querySelector(`[data-header-item="${key}"]:not(.plugin-button-item)`);
            if (!el) continue;
            this._headerTemplates.set(key, el);
            el.remove();
        }
    }

    /**
     * placement の DOM 要素を取得 (全アイテム non-duplicatable のためテンプレート実体を返す)。
     * 静的アイテム / プラグイン共通で、override があれば適用する。
     */
    _buildPlacementElement(item) {
        const { key, id: placementId } = item;
        if (key.startsWith('plugin:')) {
            const btnId = key.slice('plugin:'.length);
            const entry = this.pluginAPI?._uiButtons?.find(b => b.id === btnId);
            if (!entry) return null;
            if (this._isPluginButtonHidden(entry.pluginId)) return null; // 「アイコンを表示」OFF → 描画しない
            const span = document.createElement('span');
            span.className = 'header-item plugin-button-item';
            span.dataset.headerItem = key;
            span.dataset.placementId = placementId;
            const btn = document.createElement('button');
            btn.className = 'btn-icon-square plugin-ui-button';
            // ON/OFF 型ボタンの現在状態 (再描画後も復元)。入っている間は押した形にする
            if (entry.active) btn.classList.add('is-on');
            if (entry.active !== undefined) btn.setAttribute('aria-pressed', String(!!entry.active));
            // 絵の右に短い字を付ける (イシュー#1129・設計書24 外75)。絵は後から差し替わるので、字と別の箱に入れる
            const ico = document.createElement('span');
            ico.className = 'plugin-ui-icon';
            // pluginAPI 側に icon 適用を委譲 (override 優先, manifest.icon, emoji の順)
            if (typeof this.pluginAPI?._applyIconToButton === 'function') {
                this.pluginAPI._applyIconToButton(ico, entry);
            } else {
                ico.textContent = entry.emoji || '🧩';
            }
            const label = document.createElement('span');
            label.className = 'plugin-ui-label';
            label.textContent = entry.label || entry.title || '';
            btn.append(ico, label);
            btn.title = entry.title || entry.label;
            // 絵だけの時 (イシュー#1147) は、乗せた時の字に名前を入れる。名前の字は CSS で見えなくするだけで、読み上げの名前は変わらない
            if (this._pluginButtonIconOnly() && !btn.title.includes(label.textContent)) btn.title = `${label.textContent}：${btn.title}`;
            btn.addEventListener('click', () => {
                try { entry.onClick(); }
                catch (e) { console.error(`[plugin button "${entry.id}"]`, e); }
            });
            span.appendChild(btn);
            return span;
        }
        const meta = VirtualBookshelf.HEADER_ITEMS_META[key];
        if (!meta) return null;
        const tpl = this._headerTemplates?.get(key);
        if (!tpl) return null;
        tpl.dataset.placementId = placementId;
        // 静的アイテムにも override を適用
        {
            const override = this.getHeaderIconOverride(key);
            const btn = tpl.querySelector('button');
            if (btn) {
                if (override) {
                    btn.innerHTML = window.renderIcon(override, { size: 20 });
                    btn.dataset.iconValue = override;
                    // 後で applyIcons が data-icon を再 inject しないように属性を一旦消す
                    btn.removeAttribute('data-icon');
                } else {
                    // override 解除時: 元の data-icon を復元する必要がある (テンプレ DOM は同一実体なので)
                    if (btn.dataset.iconValue) {
                        delete btn.dataset.iconValue;
                    }
                    // 静的なデフォルトアイコンを HEADER_ITEMS_META から取り戻す
                    const defaultIcon = VirtualBookshelf.HEADER_ITEMS_META[key]?.defaultIcon;
                    if (defaultIcon) {
                        btn.setAttribute('data-icon', defaultIcon);
                        btn.innerHTML = '';
                    }
                }
            }
        }
        return tpl;
    }

    /**
     * ヘッダーレイアウトを DOM に適用 (linear flow)
     */
    _applyHeaderLayout() {
        if (!this._headerTemplates) this._initHeaderTemplates();
        const layout = this._currentHeaderLayout();
        // 正規化済みレイアウト (plugin ボタン自動追加・ID 補完済み) を永続化。
        // これで DOM の data-placement-id が安定し、サイドバー D&D 並び替えが一致する。
        this._saveHeaderLayout(layout);
        const header = document.getElementById('header-controls');
        if (!header) return;
        header.classList.toggle('is-icon-only', this._pluginButtonIconOnly());

        // ヘッダーから既存要素を全 detach (static は _headerTemplates に保持されているので OK)
        Array.from(header.querySelectorAll('[data-header-item]')).forEach(el => el.remove());

        // 順に追加
        for (const item of layout.items) {
            const el = this._buildPlacementElement(item);
            if (el) header.appendChild(el);
        }

        // clone された data-icon 要素に SVG を inject
        if (typeof window.applyIcons === 'function') window.applyIcons(header);

        // サイドバーユーティリティ上で直接 D&D 並び替え (ヘッダーカスタマイザ画面は廃止)
        this._bindSidebarUtilityDnD(header);
    }

    /**
     * サイドバー下部ユーティリティのボタンを D&D で並び替え (Pointer Events化=イシュー#337)。
     * 各 .header-item は data-placement-id を持つ。order は headerLayoutV8 に保存。
     */
    _bindSidebarUtilityDnD(host) {
        this._bindPointerReorder(host, {
            itemSelector: '.header-item',
            dragClass: 'hdr-item-dragging',
            zoneMode: 'index',
            indicatorClass: 'hdr-utility-drop-indicator',
            computeInsertIndex: (container, clientX, clientY) => {
                const items = Array.from(container.querySelectorAll('.header-item'));
                for (let i = 0; i < items.length; i++) {
                    const r = items[i].getBoundingClientRect();
                    if (clientY < r.top) return i;                       // この行より上
                    if (clientY <= r.bottom && clientX < r.left + r.width / 2) return i; // 同じ行で左寄り
                }
                return items.length;
            },
            getKey: (el) => el.dataset.placementId || null,
            onDrop: (pid, idx) => { if (pid) this._reorderHeaderPlacement(pid, idx); },
        });
    }

    // ===== 標準機能の更新 (イシュー#815・07 L563「標準も明示同意」) =====
    // 判定の控え (pluginLoader.standardUpdates) を返す。起動の判定が走っていれば待ち、無ければここで1回流す
    async _ensureStandardUpdates() {
        const L = this.pluginLoader;
        if (!L || typeof L.getStandardUpdateStatus !== 'function' || !this._isSyncReady()) return [];
        try {
            if (L._standardUpdatePromise) await L._standardUpdatePromise;
            if (!Array.isArray(L.standardUpdates)) await L.getStandardUpdateStatus();
        } catch (e) {
            console.warn('[plugin-list] 標準機能の更新の判定に失敗:', e);
        }
        return Array.isArray(L.standardUpdates) ? L.standardUpdates : [];
    }

    // 標準機能の更新の判定を待ってから、節の一覧の今の値 (プラグインの行の「更新 N件」) を描き直す
    async _refreshPluginUpdateHint() {
        await this._ensureStandardUpdates();
        this._refreshSettingsNow();
    }

    // 「更新する」を押した時。書き換えたか分からない・書き換えた物は確かめを出す。見送りでは何も書かない
    async _acceptStandardUpdateFromUi(id) {
        const L = this.pluginLoader;
        const row = (L.standardUpdates || []).find(r => r.id === id);
        const rec = (await L.listInstalledPlugins()).find(p => p.id === id);
        const name = (rec && rec.manifest && rec.manifest.name) || id;
        if (!row || row.edited !== false) {
            const ok = await window.confirmDialog({
                title: `公式のプラグイン「${name}」を更新しますか？`,
                message: '配布中の新しい版に置き換えます。\n自分で書き換えた所は消えます。',
                okLabel: '更新する',
                danger: true // 自分で書き換えた所が消える (イシュー#1103)
            });
            if (!ok) return;
        }
        this._setPluginBusy(id, 'update');
        try {
            await L.acceptStandardUpdate(id);
            this._applyHeaderLayout();
            toast(`公式のプラグイン「${name}」を更新しました。`);
        } catch (err) {
            toast(`更新できませんでした（${err.message}）。`, { type: 'error' });
        } finally {
            this._setPluginBusy(id, null);
        }
        await this._renderPluginPage();
        await this._renderPluginListSection();
        await this._refreshPluginUpdateHint();
    }

    // 一覧 (設計書24 の M-3)。「公式」の箱と「拡張」の箱に、1件1行で描く。refresh: 保存先の一覧を読み直す
    async _renderPluginListSection({ refresh = true } = {}) {
        this._syncPluginInstallAvailability();
        const host = document.getElementById('plugin-list-section');
        if (!host) return;
        const turn = this._pluginListTurn = (this._pluginListTurn || 0) + 1;
        const ready = this._isSyncReady();
        let list = [];
        if (this.pluginLoader && ready) {
            try { list = await this.pluginLoader.listInstalledPlugins({ refresh }); }
            catch (e) { console.warn('[plugin-list] listInstalledPlugins failed:', e); }
        }
        // 更新の判定 (イシュー#815)。読めない物は結果に無い＝「更新あり」を出さない
        const updates = new Set((list.length ? await this._ensureStandardUpdates() : []).filter(r => r.hasUpdate).map(r => r.id));
        const dist = new Map(await Promise.all(list.map(async p => [p.id, await this.pluginLoader.getDistManifest(p.id)])));
        if (turn !== this._pluginListTurn) return; // 後から始めた描き直しに任せる
        const official = new Set(BookshelfPluginLoader.STANDARD_PLUGIN_IDS);
        list = list.slice().sort((a, b) => (a.id || '').localeCompare(b.id || ''));
        const own = list.filter(p => !official.has(p.id));
        const active = document.activeElement;
        const held = active && host.contains(active) && active.closest('.plugin-row'); // 描き直した後に同じ所へ戻す
        const heldSel = held && `.plugin-row[data-plugin-id="${CSS.escape(held.dataset.pluginId)}"] ${active.matches('input') ? 'input' : '.plugin-row-open'}`;
        const box = (key) => host.querySelector(`[data-plugin-group="${key}"] [data-plugin-rows]`);
        const officialRows = list.filter(p => official.has(p.id));
        box('official').innerHTML = officialRows.map(p => this._pluginRowHtml(p, updates.has(p.id), dist.get(p.id))).join('');
        box('official').closest('.ui-group').hidden = !officialRows.length;
        box('own').innerHTML = own.map(p => this._pluginRowHtml(p, false)).join('');
        box('own').hidden = !own.length;
        document.getElementById('plugin-search-row').hidden = !own.length;
        if (!own.length) document.getElementById('plugin-search').value = '';
        const note = document.getElementById('plugin-list-note');
        note.textContent = ready ? 'プラグインはまだありません。' : '保存先が未設定です（「同期」で選びます）。';
        note.hidden = list.length > 0;
        this._applyPluginSearchFilter();
        if (heldSel) host.querySelector(heldSel)?.focus({ preventScroll: true });
    }

    // 1行。行の全体がページを開くボタンで、切り替えはその上に重ねた別の部品 (押しても行には伝わらない)
    _pluginRowHtml({ id, manifest }, hasUpdate, dist) {
        const m = manifest || {};
        const esc = BookshelfEscape.escapeHtml;
        const name = m.name || id;
        const enabled = this._isPluginEnabled(id);
        const failed = this._isPluginFailed(id);
        const desc = this._pluginPageTexts(m, dist).short;
        return `<div class="plugin-row" data-plugin-id="${esc(id)}" data-search-text="${esc(`${name} ${desc}`.toLowerCase())}">`
            + `<button type="button" class="ui-row ui-row-go plugin-row-open">${this._pluginIconHtml(m, 'plugin-row-icon')}`
            + `<span class="ui-row-main"><span class="ui-row-name plugin-row-name"><span>${esc(name)}</span>${hasUpdate ? '<span class="plugin-update-badge">更新あり</span>' : ''}</span>`
            + `<span class="ui-row-desc${failed ? ' is-error' : ''}">${failed ? '読み込めませんでした' : esc(desc)}</span></span>`
            + `<span class="ui-row-end"><span class="h-icon">${window.renderIcon('chevron-right', { size: 16 })}</span></span></button>`
            + `<label class="toggle-switch plugin-row-toggle"><input type="checkbox" role="switch" aria-label="「${esc(name)}」を有効にする" data-toggle-plugin="${esc(id)}"${enabled ? ' checked' : ''}${this._pluginToggling?.has(id) ? ' disabled' : ''}><span class="toggle-switch-track"><span class="toggle-switch-thumb"></span></span></label></div>`;
    }

    // 有効なのに動いていない。起動の読み込みが終わる前は、まだ分からないので false
    _isPluginFailed(id) {
        return this._isPluginEnabled(id) && !!this._pluginsLoadedOnce && !this.pluginLoader?.loaded?.has(id);
    }

    // ===== マーケット (公式カタログ。ADR-040 Phase1) =====
    // ⚠️ C-251 (2026-07-27) でマーケット UI は撤去 (アプリ内カタログ非表示・#plugin-market-section も index.html から削除済み)。
    //    以下の描画コードと hub 側カタログ API・seed 12 個は「将来の再追加」に備えて温存 — 呼び出し側が無いだけ。
    // ハブの公開レジストリ GET /plugins を読み、カード一覧 + ワンタップ導入 (SHA ピン) を出す。
    // 認証不要 (公開) なのでハブ未接続でも閲覧可。導入は同期先の接続が必要。
    async _renderMarketSection() {
        const host = document.getElementById('plugin-market-section');
        if (!host) return;
        const apiBase = (SyncConfigManager.load().hub?.apiBase) || 'https://hub.asayake.org';
        const icoBtn = (n, s = 14) => `<span class="h-icon">${window.renderIcon(n, { size: s })}</span>`;
        host.innerHTML = '<p style="color:var(--muted);">マーケットを読み込み中</p>';
        let plugins = [];
        try {
            const res = await fetch(`${apiBase}/plugins`, { method: 'GET' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            plugins = Array.isArray(data.plugins) ? data.plugins : [];
        } catch (e) {
            host.innerHTML = `<p style="color:var(--muted);">マーケットを読み込めませんでした（${BookshelfEscape.escapeHtml(e.message)}）。 <button type="button" class="btn btn-small" id="market-retry">再試行</button></p>`;
            host.querySelector('#market-retry')?.addEventListener('click', () => this._renderMarketSection());
            return;
        }
        if (plugins.length === 0) {
            host.innerHTML = '<p style="color:var(--muted);">公開中のプラグインはまだありません。</p>';
            return;
        }
        let installedIds = new Set();
        if (this.pluginLoader && this._isSyncReady()) {
            try { installedIds = new Set((await this.pluginLoader.listInstalledPlugins()).map(p => p.id)); } catch (_) {}
        }
        const esc = BookshelfEscape.escapeHtml;
        host.innerHTML = plugins.map(p => {
            const installed = installedIds.has(p.id);
            const catBadges = this._renderPluginCategoryBadges(Array.isArray(p.categories) ? p.categories : []);
            const action = installed
                ? `<span class="plugin-state muted">${icoBtn('check', 12)}インストール済</span>`
                : `<button type="button" class="btn btn-small btn-primary market-install-btn" data-market-id="${esc(p.id)}">${icoBtn('download')}インストール</button>`;
            return `
                <div class="plugin-card-v2" data-market-card="${esc(p.id)}">
                    <div class="pcard-head">
                        <span class="pcard-icon">${window.renderIcon(p.icon || 'puzzle', { size: 18 })}</span>
                        <div class="pcard-headtext">
                            <div class="pcard-name"><strong>${esc(p.name || p.id)}</strong></div>
                            ${p.author ? `<div class="pcard-meta"><span class="pcard-version">${esc(p.author)}</span></div>` : ''}
                        </div>
                    </div>
                    ${catBadges}
                    ${p.description ? `<div class="plugin-card-desc">${esc(p.description)}</div>` : ''}
                    <div class="plugin-card-actions">${action}</div>
                </div>`;
        }).join('');
        host.querySelectorAll('.market-install-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.marketId;
                const entry = plugins.find(p => p.id === id);
                if (!entry) return;
                if (!this._isSyncReady()) { toast('先に「同期」で保存先を接続してください。'); return; }
                btn.disabled = true;
                btn.innerHTML = `${icoBtn('loader')}インストール中`;
                try {
                    // SHA ピンで取得 (検証コード = 取得コード)。skipConfirm: マーケットの「導入」が確認の代わり
                    const m = await this.pluginLoader.installFromGitHub(entry.repoUrl, { sha: entry.sha, path: entry.path, skipConfirm: true });
                    if (m) {
                        toast(this._pluginInstalledMessage(id, `「${entry.name || id}」をインストールしました。`, m));
                        await this._renderPluginListSection();
                        await this._renderMarketSection();
                    } else {
                        btn.disabled = false;
                        btn.innerHTML = `${icoBtn('download')}インストール`;
                    }
                } catch (e) {
                    toast(e.name === 'PluginWriteError' ? `インストールできませんでした。${e.message}` : `インストールできませんでした（${e.message}）。`);
                    btn.disabled = false;
                    btn.innerHTML = `${icoBtn('download')}インストール`;
                }
            });
        });
    }

    /** プラグインの manifest を取得 (loaded でも disabled でも) */
    _getPluginManifest(id) {
        const loaded = this.pluginLoader?.getManifest?.(id);
        if (loaded) return loaded;
        const rec = (this.pluginLoader?._installed || []).find(p => p.id === id);
        return (rec && rec.manifest) || {};
    }

    // ===== プラグイン1件のページ (面 plugin-page・イシュー#1165・設計書24 の M-3) =====
    // #plugins-page の中で、一覧 (#plugins-page-body) と出し分ける。段は1つ積む (戻る・「←」・Esc で一覧へ)。URL は #/plugins のまま

    _isPluginEnabled(id) { return !(this.userData?.settings?.disabledPlugins || []).includes(id); }

    async _openPluginPage(id) {
        if (!id) return;
        if (!this._overlays().has('plugins-page')) await this._openPluginsPage();
        if (!this._overlays().has('plugins-page')) return;
        this._setPluginsView(id);
        this._surface().open('plugin-page', { extra: { pluginId: id }, close: () => this._showPluginList() });
        document.getElementById('plugins-page-back')?.focus({ preventScroll: true });
        await this._renderPluginPage();
        // 更新の判定がまだの時は、終わってから情報の箱だけを描き直す
        if (this.pluginLoader && !Array.isArray(this.pluginLoader.standardUpdates)) {
            await this._ensureStandardUpdates();
            await this._renderPluginInfoRows();
        }
    }

    // 「プラグインを追加」のページ。段は1件のページと同じ plugin-page で、extra の add で見分ける
    async _openPluginAddPage() {
        if (!this._overlays().has('plugins-page')) await this._openPluginsPage();
        if (!this._overlays().has('plugins-page')) return;
        this._setPluginsView(null, { add: true });
        this._surface().open('plugin-page', { extra: { add: true }, close: () => this._showPluginList() });
        document.getElementById('plugins-page-back')?.focus({ preventScroll: true });
    }

    _inPluginPage() { return !!this._pluginPageId || !!this._pluginAddOpen; }

    // 「←」と Esc。ブラウザの「戻る」は段の close (_showPluginList) だけを呼ぶ
    _closePluginPage() {
        this._surface().close('plugin-page');
        this._showPluginList();
    }

    _showPluginList() {
        const id = this._pluginPageId;
        if (!this._inPluginPage()) return;
        this._setPluginsView(null);
        this._renderPluginListSection().then(() => {
            if (this._inPluginPage()) return;
            const body = document.getElementById('plugins-page-body');
            if (body) body.scrollTop = this._pluginListTop || 0;
            document.querySelector(id ? `#plugin-list-section .plugin-row[data-plugin-id="${CSS.escape(id)}"] .plugin-row-open` : '#plugin-add-open')?.focus({ preventScroll: true });
        }).catch(e => console.warn('plugin list render failed', e));
    }

    // 一覧 (id = null)・1件のページ・「プラグインを追加」(add) の出し分け
    _setPluginsView(id, { add = false } = {}) {
        const content = document.querySelector('.plugins-page-content');
        const title = document.getElementById('plugins-page-title');
        const list = document.getElementById('plugins-page-body');
        const page = document.getElementById('plugin-page-body');
        if (!content || !title || !list || !page) return;
        if ((id || add) && !this._inPluginPage()) this._pluginListTop = list.scrollTop;
        this._pluginPageId = id || null;
        this._pluginAddOpen = add;
        content.dataset.view = id ? 'item' : add ? 'add' : 'list';
        page.innerHTML = '';
        page.scrollTop = 0;
        if (add) {
            document.getElementById('plugin-add-body').scrollTop = 0;
            document.getElementById('plugin-repo-url').value = '';
            this._setPluginInstallError('');
            this._syncPluginInstallAvailability();
        }
        if (!id) { this._setSettingsTitle(title, add ? 'プラグインを追加' : 'プラグイン', 'puzzle'); return; }
        const m = this._getPluginManifest(id);
        this._setPluginPageTitle(m, id);
    }

    // プラグインの絵。data-icon-value は、まだ読めていない絵を後から差し替える目印 (js/icons.js renderIcon)
    _pluginIconHtml(m, cls = '') {
        const name = m.icon || 'puzzle';
        return `<span class="h-icon ${cls}" data-icon-value="${BookshelfEscape.escapeHtml(name)}" data-icon-size="20">${window.renderIcon(name, { size: 20 })}</span>`;
    }

    _setPluginPageTitle(m, id) {
        const title = document.getElementById('plugins-page-title');
        title.innerHTML = this._pluginIconHtml(m);
        title.appendChild(document.createTextNode(m.name || id));
    }

    // 起動のプラグインの読込が済んだ時 (bookshelf.js _runStartupTail)。読み直しで先に開いていたページを、読めた中身で描き直す
    _onPluginsLoaded() {
        if (this._pluginPageId) this._renderPluginPage().catch(e => console.warn('plugin page render failed', e));
        else if (this._overlays().has('plugins-page')) this._renderPluginListSection().catch(e => console.warn('plugin list render failed', e));
    }

    // 更新中・削除中の印。1件のページを離れて戻っても、走っている間は同じ字を出す
    _setPluginBusy(id, kind) {
        if (!this._pluginBusy) this._pluginBusy = new Map();
        if (kind) this._pluginBusy.set(id, kind); else this._pluginBusy.delete(id);
        if (this._pluginPageId === id) this._renderPluginInfoRows().catch(e => console.warn('plugin page render failed', e));
    }

    // 画面に出す説明の字。about・whenOff は manifest の任意の欄。公式の物は配布の manifest (dist) の字を出し、
    // 読めない時と自分で追加した物は、保存先に入っている manifest (installed) の字を出す
    _pluginPageTexts(installed, dist = null) {
        const text = (v) => (typeof v === 'string' ? v.trim() : '');
        const manifest = dist || installed;
        const short = this._splitPluginDescApis(text(manifest.description)).text.trim();
        return {
            short,
            about: text(manifest.about) || short,
            whenOff: text(manifest.whenOff) || 'オフの間、このプラグインの機能は使えません。',
        };
    }

    // 読み込めなかった理由。元の例外の文は console にだけ出す
    _pluginFailText(id) {
        const r = this.pluginLoader?.failReasons?.get(id) || {};
        if (r.kind === 'deps') {
            const names = r.deps.map((d) => `「${this._getPluginManifest(d).name || d}」`).join('');
            return `プラグイン${names}が必要です。入っていないか、オフになっています。`;
        }
        if (r.kind === 'missing') return 'プラグインのファイルが足りません。';
        if (r.kind === 'broken') return 'プラグインの中身に誤りがあります。';
        return '通信の状態を確認し、もう一度読み込んでください。';
    }

    async _renderPluginPage() {
        const id = this._pluginPageId;
        const host = document.getElementById('plugin-page-body');
        if (!id || !host || !this.pluginLoader) return;
        const rec = (await this.pluginLoader.listInstalledPlugins()).find(p => p.id === id);
        const dist = rec && await this.pluginLoader.getDistManifest(id);
        if (this._pluginPageId !== id) return; // 待つ間に離れた
        if (!rec) {
            // 起動の途中はまだ一覧が無い。読み終わっても無い id (消した物) なら一覧へ
            if (this._pluginsLoadedOnce) this._closePluginPage();
            else host.innerHTML = '<div class="ui-stack"><p class="muted-hint">読み込み中</p></div>';
            return;
        }
        const m = rec.manifest || {};
        const esc = BookshelfEscape.escapeHtml;
        const enabled = this._isPluginEnabled(id);
        const loaded = this.pluginLoader.loaded.has(id);
        const failed = this._isPluginFailed(id);
        const texts = this._pluginPageTexts(m, dist);
        this._setPluginPageTitle(m, id);
        const held = document.activeElement?.closest?.('#plugin-page-body [data-act]')?.dataset.act; // 描き直した後に同じ所へ戻す
        const isTpl = loaded && this._bookMemoTplManagers(this.pluginAPI?.getBookMemoTemplateList?.() || []).includes(id);
        const renderer = loaded && !isTpl ? this.pluginAPI.getPluginSettingsRenderer(id) : null;
        const hasButton = loaded && !!this.pluginAPI?._uiButtons?.some(b => b.pluginId === id);
        const row = (name, desc, end = '', descClass = '') => `<div class="ui-row"><span class="ui-row-main"><span class="ui-row-name">${esc(name)}</span><span class="ui-row-desc${descClass}">${esc(desc)}</span></span>${end ? `<span class="ui-row-end">${end}</span>` : ''}</div>`;
        const toggle = (name, desc, act, on) => `<label class="ui-row"><span class="ui-row-main"><span class="ui-row-name">${esc(name)}</span><span class="ui-row-desc">${esc(desc)}</span></span><span class="ui-row-end"><span class="toggle-switch"><input type="checkbox" role="switch" data-act="${act}"${on ? ' checked' : ''}><span class="toggle-switch-track"><span class="toggle-switch-thumb"></span></span></span></span></label>`;
        const group = (key, title, rows) => `<section class="ui-group" data-plugin-box="${key}"><h3 class="ui-group-title">${title}</h3><div class="ui-box">${rows}</div></section>`;
        host.innerHTML = `<div class="ui-stack">${group('feature', '機能',
            (failed ? row('読み込めませんでした', this._pluginFailText(id), '<button type="button" class="btn btn-secondary" data-act="reload">再読み込み</button>', ' is-error') : '')
            + (texts.about ? row('説明', texts.about) : '')
            + toggle('有効', texts.whenOff, 'enable', enabled)
            + (isTpl ? '<button type="button" class="ui-row ui-row-go" data-act="templates"><span class="ui-row-main"><span class="ui-row-name">読書ノートのテンプレート</span></span><span class="ui-row-end"><span class="h-icon" data-icon="chevron-right" data-icon-size="16"></span></span></button>' : '')
            + (renderer ? '<div class="plugin-page-custom"></div>' : ''))}${hasButton
            ? group('button', '左の列の下のボタン', `<div class="ui-rows" data-order-rows></div>${toggle('ボタンを表示', 'オフの間も、プラグインの機能は使えます。', 'show-button', !this._isPluginButtonHidden(id))}`) : ''}${group('info', '情報', '')}</div>`;
        this._renderPluginOrderRows();
        await this._renderPluginInfoRows();
        if (this._pluginPageId !== id) return;
        const custom = host.querySelector('.plugin-page-custom');
        if (custom) {
            try { renderer(custom, this.pluginAPI.forPlugin(id)); }
            catch (e) { console.error('[plugin-page] 設定を描けない:', e); custom.innerHTML = '<p class="ui-row-error">設定を表示できませんでした。</p>'; }
        }
        if (typeof window.applyIcons === 'function') window.applyIcons(host);
        if (!host.dataset.bound) {
            host.dataset.bound = '1';
            host.addEventListener('change', (e) => this._onPluginPageAct(e, 'change'));
            host.addEventListener('click', (e) => this._onPluginPageAct(e, 'click'));
        }
        if (held) host.querySelector(`[data-act="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
    }

    // 情報の箱 (版・更新・削除)。更新の判定と、更新中・削除中の印が変わった時は、ここだけを描き直す
    async _renderPluginInfoRows() {
        const id = this._pluginPageId;
        const box = document.querySelector('#plugin-page-body [data-plugin-box="info"] .ui-box');
        if (!id || !box) return;
        const esc = BookshelfEscape.escapeHtml;
        const m = this._getPluginManifest(id);
        const busy = this._pluginBusy?.get(id);
        const isStandard = BookshelfPluginLoader.STANDARD_PLUGIN_IDS.includes(id);
        const upd = isStandard ? (this.pluginLoader.standardUpdates || []).find(r => r.id === id && r.hasUpdate) : null;
        const ver = m.version || '不明';
        const held = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.act : null;
        box.innerHTML = `<div class="ui-row"><span class="ui-row-main"><span class="ui-row-name">バージョン</span><span class="ui-row-desc">${esc(upd ? `今の版 ${ver}${upd.newVersion ? `・新しい版 ${upd.newVersion}` : ''}` : ver)}</span></span>${upd
            ? `<span class="ui-row-end"><button type="button" class="btn btn-secondary" data-act="update"${busy ? ' aria-disabled="true"' : ''}>${busy === 'update' ? '更新中' : '更新'}</button></span>` : ''}</div>${isStandard
            ? '' : `<button type="button" class="ui-row plugin-page-delete" data-act="delete"${busy ? ' aria-disabled="true"' : ''}><span class="ui-row-main"><span class="ui-row-name">${busy === 'delete' ? '削除中' : '削除'}</span></span></button>`}`;
        if (held) box.querySelector(`[data-act="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
    }

    // 左の列の下に出ているボタン (出ている順)
    _pluginButtonItems() {
        return Array.from(document.querySelectorAll('#header-controls .plugin-button-item'));
    }

    // ボタンが縦に並んでいるか。字の長さと幅で折り返しが変わるので、実際の位置で見る (1つでも横に並べば横)。左の列を畳んでいて測れない時は、表示の設定から決める
    _pluginButtonsStacked(items) {
        const r = items.map((el) => el.getBoundingClientRect());
        if (r.some((b) => !b.height)) return !this._pluginButtonIconOnly() && window.viewport.isWide();
        return r.length > 1 ? r.every((b, i) => i === 0 || b.top >= r[i - 1].bottom - 1) : !this._pluginButtonIconOnly() && window.viewport.isWide();
    }

    _renderPluginOrderRows() {
        const id = this._pluginPageId;
        const host = document.querySelector('#plugin-page-body [data-order-rows]');
        if (!id || !host) return;
        const esc = BookshelfEscape.escapeHtml;
        const items = this._pluginButtonItems();
        const stacked = this._pluginButtonsStacked(items);
        const own = new Set((this.pluginAPI?._uiButtons || []).filter(b => b.pluginId === id).map(b => `plugin:${b.id}`));
        const btn = (key, dir, label, off) => `<button type="button" class="btn btn-secondary" data-act="${dir}:${esc(key)}"${off ? ' aria-disabled="true"' : ''}>${label}</button>`;
        host.innerHTML = items.map((el, i) => {
            const key = el.dataset.headerItem;
            if (!own.has(key)) return '';
            const name = el.querySelector('.plugin-ui-label')?.textContent || '';
            return `<div class="ui-row"><span class="ui-row-main"><span class="ui-row-name">「${esc(name)}」の順番</span><span class="ui-row-desc">${items.length}個のうち${stacked ? '上' : '左'}から${i + 1}番目</span></span><span class="ui-row-end">${btn(key, 'prev', stacked ? '上へ' : '左へ', i === 0)}${btn(key, 'next', stacked ? '下へ' : '右へ', i === items.length - 1)}</span></div>`;
        }).join('');
        host.hidden = !host.firstChild;
        host.dataset.stacked = String(stacked);
        this._watchPluginButtonLayout();
    }

    // 窓の幅や左の列の開閉でボタンの並びが縦横入れ替わったら、順番の字 (上から／左から) も合わせる
    _watchPluginButtonLayout() {
        const controls = document.getElementById('header-controls');
        if (this._pluginButtonWatch || !controls || typeof ResizeObserver !== 'function') return;
        this._pluginButtonWatch = new ResizeObserver(() => {
            const host = document.querySelector('#plugin-page-body [data-order-rows]');
            if (!this._pluginPageId || !host || host.dataset.stacked === String(this._pluginButtonsStacked(this._pluginButtonItems()))) return;
            const held = host.contains(document.activeElement) ? document.activeElement.dataset.act : null;
            this._renderPluginOrderRows();
            if (held) host.querySelector(`[data-act="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
        });
        this._pluginButtonWatch.observe(controls);
    }

    _movePluginButton(key, dir) {
        const items = this._pluginButtonItems();
        const i = items.findIndex((el) => el.dataset.headerItem === key);
        const other = items[i + (dir === 'prev' ? -1 : 1)];
        if (i < 0 || !other) return;
        const layout = this._currentHeaderLayout().items;
        const at = layout.findIndex((it) => it.id === other.dataset.placementId);
        if (at < 0) return;
        this._reorderHeaderPlacement(items[i].dataset.placementId, dir === 'prev' ? at : at + 1);
        this._renderPluginOrderRows();
        document.querySelector(`#plugin-page-body [data-act="${CSS.escape(`${dir}:${key}`)}"]`)?.focus({ preventScroll: true });
    }

    // そのプラグイン1個を読み直す (有効にした時と同じ道)
    async _loadPluginAgain(id) {
        const target = (await this.pluginLoader.listInstalledPlugins({ refresh: true })).find(p => p.id === id);
        if (target) await this.pluginLoader._loadPlugin(target);
    }

    async _onPluginPageAct(e, type) {
        const el = e.target.closest?.('[data-act]');
        const id = this._pluginPageId;
        if (!el || !id || (type === 'change') !== (el.type === 'checkbox')) return;
        if (el.getAttribute('aria-disabled') === 'true') return;
        const act = el.dataset.act;
        if (act === 'enable') {
            const next = el.checked;
            el.disabled = true; // 書き込みの間の連打で、オンとオフが入れ違わない
            try { await this.togglePlugin(id, next); }
            catch (err) { toast(`${next ? '有効に' : '無効に'}できませんでした（${err.message}）。`, { type: 'error' }); }
            this._applyHeaderLayout();
            await this._renderPluginPage();
            if (this._pluginPageId === id) document.querySelector('#plugin-page-body [data-act="enable"]')?.focus({ preventScroll: true });
        } else if (act === 'show-button') {
            await this._setPluginButtonHidden(id, !el.checked);
            this._renderPluginOrderRows();
        } else if (act === 'reload') {
            el.setAttribute('aria-disabled', 'true');
            el.textContent = '読み込み中';
            await this._loadPluginAgain(id);
            this._applyHeaderLayout();
            const ok = this.pluginLoader.loaded.has(id);
            const name = this._getPluginManifest(id).name || id;
            if (ok) toast(`プラグイン「${name}」を読み込みました。`);
            else toast(`プラグイン「${name}」を読み込めませんでした。`, { type: 'error' });
            await this._renderPluginPage();
        } else if (act === 'templates') {
            this._openBookMemoTplPage(id);
        } else if (act === 'update' || act === 'delete') {
            if (this._pluginActing) return; // 確認が出る前の連打で2つ出さない
            this._pluginActing = true;
            try { await (act === 'update' ? this._acceptStandardUpdateFromUi(id) : this.uninstallPluginById(id)); }
            finally { this._pluginActing = false; }
        } else if (act.startsWith('prev:') || act.startsWith('next:')) {
            this._movePluginButton(act.slice(5), act.slice(0, 4));
        }
    }

    // 自分で追加した物の絞り込み (名前と説明)。0件の時は「該当なし」を出す
    _applyPluginSearchFilter() {
        const rows = document.querySelector('[data-plugin-group="own"] [data-plugin-rows]');
        const q = (document.getElementById('plugin-search')?.value || '').toLowerCase().trim();
        if (!rows) return;
        let hits = 0;
        rows.querySelectorAll('.plugin-row').forEach(row => {
            row.hidden = !!q && !row.dataset.searchText.includes(q);
            if (!row.hidden) hits++;
        });
        rows.querySelector('.plugin-search-none')?.remove();
        if (q && !hits) rows.insertAdjacentHTML('beforeend', '<div class="ui-row plugin-search-none"><span class="ui-row-main"><span class="ui-row-name">該当なし</span></span><span class="ui-row-end"><button type="button" class="btn btn-secondary" data-plugin-search-clear>検索の語を消去</button></span></div>');
    }

    // 一覧と「プラグインを追加」のページの結び付け (1回だけ)
    _bindPluginListEvents() {
        const host = document.getElementById('plugin-list-section');
        const input = document.getElementById('plugin-search');
        input.addEventListener('input', () => this._applyPluginSearchFilter());
        // 押してもフォーカスを欄に残す (スマホのキーボードを閉じない)
        const CLEAR = '#plugin-search-clear, [data-plugin-search-clear]';
        const keep = (e) => { if (e.target.closest(CLEAR)) e.preventDefault(); };
        host.addEventListener('pointerdown', keep);
        host.addEventListener('mousedown', keep);
        host.addEventListener('click', (e) => {
            if (e.target.closest(CLEAR)) {
                input.value = '';
                this._applyPluginSearchFilter();
                input.focus({ preventScroll: true });
            } else if (e.target.closest('#plugin-add-open')) {
                this._openPluginAddPage();
            } else if (e.target.closest('.plugin-row-open')) {
                this._openPluginPage(e.target.closest('.plugin-row').dataset.pluginId);
            }
        });
        host.addEventListener('change', async (e) => {
            const el = e.target.closest('[data-toggle-plugin]');
            if (!el) return;
            const id = el.dataset.togglePlugin;
            const next = el.checked;
            if (!this._pluginToggling) this._pluginToggling = new Set();
            this._pluginToggling.add(id);
            el.disabled = true; // 書き込みの間の連打で、オンとオフが入れ違わない
            try { await this.togglePlugin(id, next); }
            catch (err) { toast(`${next ? '有効に' : '無効に'}できませんでした（${err.message}）。`, { type: 'error' }); }
            this._pluginToggling.delete(id);
            this._applyHeaderLayout();
            const stay = !document.activeElement || document.activeElement === document.body; // 押せなくした間に外れたフォーカスを戻す
            await this._renderPluginListSection({ refresh: false });
            if (stay && !this._inPluginPage()) host.querySelector(`[data-toggle-plugin="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        });
        document.getElementById('plugin-repo-url').addEventListener('input', () => this._setPluginInstallError(''));
    }

    /** サイドバーユーティリティの D&D 並び替えで呼ばれる。placement を index へ移動して保存・再適用。 */
    _reorderHeaderPlacement(placementId, index) {
        const layout = this._currentHeaderLayout();
        const fromIdx = layout.items.findIndex(it => it.id === placementId);
        if (fromIdx < 0) return;
        const [item] = layout.items.splice(fromIdx, 1);
        const insertAt = Math.max(0, Math.min(index > fromIdx ? index - 1 : index, layout.items.length));
        layout.items.splice(insertAt, 0, item);
        this._saveHeaderLayout(layout);
        this._applyHeaderLayout();
    }

    _closeSettingsModal(opts = {}) {
        const modal = document.getElementById('settings-modal');
        if (!modal) return;
        // 重なり管理役経由 (イシュー#367): .show を外し → onClose (一覧表示へ戻すDOM後片付け) → hooks.onClose
        // (settings-modal の段。settings-cat が残っていれば nav.closeSettings で一括除去・イシュー#494)
        const fromHistory = !!opts.fromHistory;
        if (this._overlays().close('settings-modal', { reason: fromHistory ? 'history' : 'button', fromHistory })) {
            // 「仕上げと送信」の上の1枚から移った時は、管理役が段を持っていない (switchTo で積んだ)＝ここで外す。残すと、移った先で URL が変わらない (イシュー#1210)
            if (!fromHistory && this.nav && this.nav.hasFace('settings-modal')) this._surface().close('settings-modal', { route: this._surface().parent('settings-modal') || { view: 'main' } });
            return;
        }
        // 管理役に載っていない (読み込み前等) 時の従来の閉じ方
        modal.classList.remove('show');
        this._surface().close('settings-cat');
        this._surface().close('settings-modal', { fromHistory });
        this._showSettingsMaster(); // 次回開いた時のために一覧へ戻す
    }

    // 公開などで設定が未完のとき、警告だけで終わらせず confirmDialog から設定の該当箇所へ誘導する。
    async _confirmOpenSettings(message, targetId) {
        const ok = await confirmDialog({ title: '設定が必要です', message, okLabel: '設定を開く', cancelLabel: '閉じる' });
        if (!ok) return;
        // 確認を経て設定へ行く = 公開の仕事をやめる入口なので、開いている公開系の面を閉じてから開く。
        // イシュー#513 S6: 「close直後にopen」の2回apply構成(go予約→push)は、全幅化でPCでも段を積む
        // ようになった結果、goがmicrotaskで未消化のまま次のpushがreplaceへ変換され、残ったgoが
        // 書き換え済みの段を後から巻き戻す競合を起こす(実測・#513 step3・username-publish-gate等)。
        // 重なり(見た目)だけここで閉じ、段はSurface.switchTo(_openSettingsModalのswitchFrom)で1回に。
        // 記事編集中の設定リンクは閉じずに上に積む (_closeOverlaysForTransition・イシュー#367)
        const PUBLISH_FACE_IDS = ['art-edit-mode', 'art-viewing', 'art-publish-modal', 'publish-pages-modal'];
        // イシュー#513 S6 step5(②承認時の実測で発見・修正): 見た目(overlays)で実際に開いている
        // ものを閉じる判定は、段(nav.hasFace)とは別に取る(見た目と段は別の台帳＝片方だけを見て閉じ忘れない・
        // overlay-front.spec.js「確認ダイアログ経由は公開モーダルを閉じる」)。
        const ov = this._overlays();
        const openOverlayIds = PUBLISH_FACE_IDS.filter((id) => ov.has(id));
        for (const id of openOverlayIds) ov.close(id, { reason: 'program' });
        // 段の操作(Surface.switchTo)は、実際にfacesにある面だけを対象にする(空なら_openSettingsModalは通常のhist:trueの道)
        const openFaceIds = this.nav ? PUBLISH_FACE_IDS.filter((id) => this.nav.hasFace(id)) : [];
        if (openOverlayIds.length) this._artMode = 'view';
        await this._openSettingsModal(targetId, { switchFrom: openFaceIds });
    }

    // ===== プラグイン管理 UI (U8a補完・イシュー#544。U8a(#537)の棚卸し漏れ。
    // showPluginsModal/closePluginsModalは呼び出し元0件・対応モーダルDOMも無い
    // デッドコードだったため削除。詳細はdocs/char/u8a2-step1-scope.md。
    // 見えない旧一覧 #plugins-list を描く _renderPluginsList/_refreshPluginCardStatus も
    // 人が押せない古い入れ物だったため削除した＝イシュー#829。一覧は _renderPluginListSection) =====

    // イシュー#990: 保存先が無い間は URL の欄と［追加］を押せない形 (aria-disabled) にし、理由の1行を横に出す。
    // aria-disabled の作法 (フォーカスは残す・押すと installPluginFromInput が同じ意味の toast を出す)
    _syncPluginInstallAvailability() {
        const ready = this._isSyncReady();
        const input = document.getElementById('plugin-repo-url');
        const btn = document.getElementById('install-plugin-btn');
        for (const el of [input, btn]) {
            if (!el) continue;
            if (ready) el.removeAttribute('aria-disabled'); else el.setAttribute('aria-disabled', 'true');
        }
        if (input) input.readOnly = !ready;
        const reason = document.getElementById('plugin-install-reason');
        if (reason) reason.hidden = ready;
    }

    // イシュー#990: 入れた直後の知らせに、種類ごとの行き先を1文足す (作る所はここ1つ)。種類が読めない時は base のまま
    _pluginInstalledMessage(id, base, manifest = null) {
        const PLACE = {
            widget: 'ホームの「ウィジェットを追加」',
            command: `コマンドパレット${window.Shortcuts.hintParen('palette.toggle')}`,
            detail: '本の詳細',
            memo: '読書ノートのテンプレート',
            filter: '本棚の絞り込み',
            shelf: '本棚の一覧',
            settings: 'プラグインのページ',
        };
        let cats = [];
        try { cats = this.pluginAPI?.getPluginContributions?.(id) || []; } catch (_) { cats = []; }
        if (!cats.length && Array.isArray(manifest?.categories)) cats = manifest.categories;
        const places = [...new Set(cats.map(c => PLACE[c]).filter(Boolean))];
        return places.length ? `${base}${places.join('・')}から使えます。` : base;
    }

    _setPluginInstallError(text) {
        const el = document.getElementById('plugin-install-error');
        el.textContent = text;
        el.hidden = !text;
        const input = document.getElementById('plugin-repo-url');
        if (text) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }

    async installPluginFromInput() {
        if (this._pluginAdding) return; // 読み込みの間の連打で2回入れない
        this._pluginAdding = true;
        try { await this._installPluginFromInput(); } finally { this._pluginAdding = false; }
    }

    async _installPluginFromInput() {
        const input = document.getElementById('plugin-repo-url');
        const url = (input.value || '').trim();
        // 保存先が無い間は欄が押せない形 (#990)＝URL が空でも先に保存先の理由を知らせる
        if (!this._isSyncReady()) {
            toast('先に「同期」で保存先を選んでください。');
            return;
        }
        if (!url) {
            this._setPluginInstallError('プラグインがある GitHub の場所（URL）を入力してください。');
            input.focus({ preventScroll: true });
            return;
        }
        try {
            const manifest = await this.pluginLoader.installFromGitHub(url);
            if (manifest) {
                toast(this._pluginInstalledMessage(manifest.id, `${manifest.name || manifest.id} v${manifest.version || '?'} を追加しました。`, manifest));
                // 新規プラグインをサイドバー(ボタン)と一覧に反映
                this._applyHeaderLayout();
                input.value = '';
                if (this._pluginAddOpen) this._closePluginPage(); // 一覧へ戻ると、追加した物の行が出る
                else await this._renderPluginListSection();
            }
        } catch (e) {
            toast(e.name === 'PluginWriteError' ? `追加できませんでした。${e.message}` : `追加できませんでした（${e.message}）。`, { type: 'error' });
        }
    }

    async togglePlugin(id, enabled) {
        if (!this.userData.settings) this.userData.settings = {};
        if (!Array.isArray(this.userData.settings.disabledPlugins)) this.userData.settings.disabledPlugins = [];
        const list = this.userData.settings.disabledPlugins;
        // オプトアウト: enabled=true なら disabled から除去、false なら追加
        if (enabled) {
            this.userData.settings.disabledPlugins = list.filter(x => x !== id);
        } else if (!list.includes(id)) {
            list.push(id);
        }
        await this.saveUserData();
        // 即時反映: 有効化→_loadPlugin, 無効化→unloadPlugin（リロード不要）
        if (enabled && !this.pluginLoader.loaded.has(id)) {
            const installed = await this.pluginLoader.listInstalledPlugins({ refresh: true });
            const target = installed.find(p => p.id === id);
            if (target) await this.pluginLoader._loadPlugin(target);
        } else if (!enabled) { // 読めずに動いていない物も通す (次に開いた時の見た目の控えを消す・イシュー#1213)
            await this.pluginLoader.unloadPlugin(id);
        }
    }

    // 確認はここで1回だけ出す・呼ぶ側では出さない（イシュー#829）。
    // 成功でも失敗でも、その後にヘッダーと一覧（#plugin-list-section）を描き直す。
    async uninstallPluginById(id) {
        // 確認の形は「更新する」（#815）にそろえる＝題が問い・本文が起きる事・ボタンが動詞。
        // 保存先（ハブ・GitHub・この端末のフォルダ）で文を分けない（イシュー#835）。
        const rec = (await this.pluginLoader.listInstalledPlugins()).find(p => p.id === id);
        const name = (rec && rec.manifest && rec.manifest.name) || id;
        const ok = await window.confirmDialog({
            title: `プラグイン「${name}」を削除しますか？`,
            message: `保存先にあるファイル（plugins/${id}/）も削除されます。取り消せません。`,
            okLabel: '削除する',
            danger: true
        });
        if (!ok) return;
        let done = false;
        this._setPluginBusy(id, 'delete');
        try {
            await this.pluginLoader.uninstall(id);
            done = true;
        } catch (e) {
            toast(`削除できませんでした（${e.message}）。`, { type: 'error' });
            // 消す前に止めた物を、ファイルが残っていれば動かし直す
            if (this._isPluginEnabled(id)) await this._loadPluginAgain(id);
        } finally {
            this._setPluginBusy(id, null);
        }
        if (done) {
            if (this._pluginPageId === id) this._closePluginPage();
            toast(`プラグイン「${name}」を削除しました。`);
        } else await this._renderPluginPage();
        try {
            this._applyHeaderLayout();
            await this._renderPluginListSection();
        } catch (err) {
            toast(`一覧を読み直せませんでした（${err.message}）。`, { type: 'error' });
        }
    }

}

const _settingsDescriptors = Object.getOwnPropertyDescriptors(_SettingsMethods.prototype);
delete _settingsDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _settingsDescriptors);
