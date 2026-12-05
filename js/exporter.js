// BookshelfExporter - 公開記事 (静的 SSG) をユーザの公開 repo / 共有ハブへ push する
// (P1, ADR-030 → 公開v2 記事モデルへ移行, ADR-058 §11)
//
// ホスト型マルチユーザ前提: アプリは 1 箇所 (hahero-asayake.github.io/bookshelf) で配信され、
// 各ユーザは自分の公開 repo (例 <user>/bookshelf-public) に「静的ページ」を push する。
//
// PublishArticleStore (private/publish/articles.json) の記事から PublishArticleGenerator が
// 自己完結 HTML を生成し、それをそのまま push する (旧 PublishPageStore/PublishGenerator 経路は
// 公開v2 S3 で撤去済み)。
//
//   出力構造 (公開 repo のルート):
//     index.html              # 公開記事一覧 (トップ)
//     <publicId>/index.html   # 各公開記事 (URL は publicId・初回公開時に1回だけ発番し以後不変, S6・ADR-076)
//   README.md はルートに残す (削除同期の対象外)。
//   配信は公開 repo の GitHub Pages を想定 (https://<owner>.github.io/<repo>/)。

class BookshelfExporter {
    constructor(app) {
        this.app = app;
    }

    // 公開先の設定を解決。target='github'(自分の repo) | 'hub'(共有ハブ)。
    // owner 既定 = GitHub login。repo は「ユーザが明示的に選んだもの」だけを使う。
    _resolvePublishConfig() {
        const cfg = SyncConfigManager.load();
        const gh = cfg.github || {};
        const pub = cfg.publish || {};
        const target = pub.target === 'github' ? 'github' : 'hub';   // 未設定はハブ (かんたん公開・2026-07-28)
        const owner = pub.owner || gh.login || gh.owner || '';
        const repo = pub.repo || '';
        const branch = pub.branch || 'main';
        return { target, owner, repo, branch, token: gh.token, configured: !!(pub.owner && pub.repo) };
    }

    // 公開 repo を GitHub Pages で配信する想定の URL
    _pagesSiteUrl(owner, repo) {
        const o = String(owner || '').toLowerCase();
        if (repo && String(repo).toLowerCase() === `${o}.github.io`) return `https://${o}.github.io/`;
        return `https://${o}.github.io/${repo}/`;
    }

    /**
     * 公開: 公開記事 (PublishArticleStore) から静的ページを生成し、公開 repo へ push する。
     * @param {object} [opts]
     * @param {boolean} [opts.dryRun] true なら push せず、書き込む/削除するエントリ一覧を返す
     * @param {boolean} [opts.pageOnly] true なら自分のページ (index.html とアイコン) だけを出す (イシュー#816・exportPublishPage)
     * @param {Function} [opts.onProgress] 進み具合 ('load'|'build'|'send') を受ける (pageOnly の時だけ呼ぶ)
     * @returns {Promise<object>}
     */
    async export({ dryRun = false, pageOnly = false, onProgress = null } = {}) {
        const progress = (stage) => { if (pageOnly && typeof onProgress === 'function') { try { onProgress(stage); } catch (_) {} } };
        if (!this.app._isSyncReady()) {
            throw new Error('保存先が未接続です');
        }
        const pub = this._resolvePublishConfig();

        // アフィタグの Plus/Free 出し分けに使う plan を、生成前に最新化する (ハブ接続時のみ・失敗は無視)。
        // これをしないと、直前のプラン変更 (Plus化/失効) が次回リロードまで反映されない。
        if (typeof HubAuth !== 'undefined' && typeof HubAuth.isConnected === 'function' && HubAuth.isConnected()) {
            try { await HubAuth.refreshUsage(); } catch (_) {}
        }

        // 公開記事 → 静的ページ生成 (PublishArticleGenerator)。生成は公開先に依らず共通
        const store = this.app.publishArticleStore;
        const generator = this.app.publishArticleGenerator;
        if (!store || !generator) {
            throw new Error('公開システムが初期化されていません。リロードしてください。');
        }
        // 公開は記事単位 (ADR-058 §11): サイトは「published=true の記事」の集合。
        // 公開中 0 件 (=全記事未公開) も許容し、index のみ push + 削除同期でサイトをクリアする。
        // ただし store.load() 自体の失敗 (通信/認証/権限エラー) は「0件」と区別し、ここで throw して
        // 公開を中止する (握り潰すと、読めなかっただけの記事が削除同期で公開サイトから消える)。
        progress('load');
        const allArticles = await store.load();
        const articles = allArticles.filter(a => a.published);

        // publicId は公開の入口 (_artPublishArticle) で発番するのが基本経路だが、移行データ等で
        // published のまま publicId 未発番の記事が残っていた場合の安全網としてビルド前にも発番する
        // (S6・ADR-076: 既存記事にも publicId が発番されることの担保)。
        for (const a of articles) {
            if (a.publicId) continue;
            try { await store.ensurePublicId(a.id); }
            catch (e) { console.error('公開ID (publicId) の発番に失敗:', a.id, e); }
        }

        // 公開先の絶対 URL (canonical / og:url 用)。hub=bookshelfBase(新)/publicBase(旧)、GitHub=Pages URL。
        // hub のときは siteId も渡す (generator が /go/<siteId>/ アフィリンクを組むのに使う, ADR-034追補)。
        // S6 (ADR-076): username 設定済みなら bookshelf.asayake.org/<username>/、未設定 (移行未了) は
        // 従来どおり hub.asayake.org/public/<siteId>/ 。/go は siteId ベースのまま無改修 (§10.3-v2)。
        let siteBaseUrl = '';
        let siteId = '';
        if (pub.target === 'hub') {
            const hub = SyncConfigManager.load().hub || {};
            siteBaseUrl = hub.bookshelfBase || hub.publicBase || '';
            siteId = hub.siteId || '';
        } else if (pub.owner && pub.repo) {
            siteBaseUrl = this._pagesSiteUrl(pub.owner, pub.repo);
        }

        // プラグインの公開スナップショットを収集 (コード非実行・data/publish.json を読むだけ。ADR-042)
        const publishData = await this._collectPluginPublishData();

        // haltOnReadFailure: 長文メモが読めなかった記事は公開しない (イシュー#134・内容欠落のまま
        // 外に出さないため)。プレビュー (bookshelf.js _artPreview) はこのオプションを渡さず、
        // 読み込めなくても生成を続行して通知のみ行う。
        // ogImage: 公開時だけ OGP 画像 (og.png) を自前生成する (プレビューでは作らない・ADR-098)
        // allowAdTagNone: 記事ごとの「付けない」を効かせてよいか (GitHub 公開 or Plus。Free×ハブは運営タグ固定・イシュー#230)
        const allowAdTagNone = pub.target === 'github' || ((SyncConfigManager.load().hub || {}).plan === 'plus');
        // 本棚トップの配色 (ADR-144・イシュー#408 案A): 保存先はサイト設定(site.json)、反映は公開操作の
        // タイミング(ここ)。読み込み失敗時は既定配色にフォールバックし公開自体は止めない(未設定が通常状態のため)。
        let siteThemeColor = '';
        try { siteThemeColor = await store.loadSiteTheme(); } catch (_) { siteThemeColor = ''; }
        // ogCache: 端末に控えた OGP の絵 (PublishOgpCache・#785)。入力が前と同じ記事は描かずに控えの PNG を og.png にする。
        // 控えが無い環境 (読み込まれていない等) は渡さない＝generator は今までどおり毎回描く。
        const ogCache = (typeof PublishOgpCache !== 'undefined') ? PublishOgpCache.shared() : undefined;
        // 公開プロフィール (イシュー#808): 切り替え bookshelf.flag.pubProfile が入っている時だけ帯を作り、ハブへ名義を送る。
        // 切ってあれば null＝今と同じ出力 (js/screens/public-profile.js _pubProfileForPublish)。
        const pubProfile = (typeof this.app._pubProfileForPublish === 'function') ? this.app._pubProfileForPublish() : null;
        // アイコン (イシュー#814): 切り替え bookshelf.flag.pubAvatar (既定は入・pubProfile が切なら出さない) の時だけ avatar.json を読む。
        // 切の時は記事の頁の書き手の行も出さない (publicByline:false)＝#808 の時と同じ出力。
        // 記事の頁の末尾の「この記事を書いた人」の箱 (イシュー#862) は切り替え bookshelf.flag.pubAuthorBox が切の時 publicAuthorBox:false (箱なし＝前と同じ HTML)。
        // 無い→アイコンなし。読めない (失敗) →アイコンなしで公開を続け、result.avatarLoadFailed で公開の後に知らせる (配色と同じ扱い)。
        const avatarOn = !!pubProfile && typeof PublicProfile !== 'undefined' && PublicProfile.avatarFlagOn();
        let publicAvatar = null;
        let avatarLoadFailed = false;
        if (avatarOn && typeof store.loadAvatar === 'function') {
            try { const a = await store.loadAvatar(); publicAvatar = a ? PublicProfile.normalizeAvatar(a) : null; }
            catch (e) { console.warn('アイコンを読めない (アイコンなしで公開を続ける):', e); avatarLoadFailed = true; publicAvatar = null; }
        }
        progress('build');
        // pageOnly (イシュー#816): 出すのは index.html だけ＝og.png は描かない (index.html は og を使わない・generator の top)
        const result = await generator.build(articles, { siteBaseUrl, target: pub.target, siteId, publishData, haltOnReadFailure: true, ogImage: !pageOnly, allowAdTagNone, siteThemeColor, ogCache, ...(pubProfile ? { publicProfile: pubProfile.publicProfile } : {}), ...(publicAvatar ? { publicAvatar } : {}), ...(pubProfile && !avatarOn ? { publicByline: false } : {}), ...(pubProfile && avatarOn && typeof PublicProfile.authorBoxFlagOn === 'function' && !PublicProfile.authorBoxFlagOn() ? { publicAuthorBox: false } : {}) });
        result._publishedCount = articles.length;
        if (pubProfile) result.hubProfile = avatarOn ? { ...pubProfile.profile, avatar: publicAvatar ? publicAvatar.v : null } : pubProfile.profile;
        if (articles.length > 0 && result.articles.length === 0) {
            // result.errors には具体的な理由 (公開ID未発番・長文メモ読み込み失敗等) が入っている
            // ため、あれば優先して見せる (イシュー#134: 汎用文言だと原因不明のまま再試行させてしまう)。
            const detail = result.errors.length > 0 ? result.errors.join(' / ') : '各記事のブロック内容を確認してください。';
            throw new Error(`公開できる記事がありません。${detail}`);
        }
        if (result.leak.length > 0) {
            throw new Error(`公開記事に個人情報が混入している可能性があります: ${result.leak.join(', ')}`);
        }
        if (pageOnly) return this._exportPageOnly(result, { pub, dryRun, avatarLoadFailed, progress });

        // 公開先で分岐: 共有ハブ (/publish) か、自分の GitHub repo か
        if (pub.target === 'hub') {
            const out = await this._exportToHub(result, { dryRun });
            // 公開プロフィールの「まだ公開に反映していません」を消す目安 (イシュー#808・js/screens/public-profile.js)
            if (!dryRun && result.hubProfile) BookshelfExporter._markPagePublished();
            if (avatarLoadFailed) out.avatarLoadFailed = true;
            return out;
        }

        // === GitHub repo への公開 (既定) ===
        if (!pub.token) {
            throw new Error('公開には GitHub 接続が必要です。設定の「同期 / 公開」で GitHub に接続してください。');
        }
        if (!pub.owner) {
            throw new Error('公開先のアカウントが特定できません。GitHub に接続し直してください。');
        }
        if (!pub.repo) {
            throw new Error('公開先リポジトリが未設定です。設定の「同期 / 公開」で、公開用の GitHub リポジトリ（必ず public リポジトリ）を選んでください。');
        }
        // 公開先が GitHub のときは、同期方式に関わらずトークンを最新化する (publish 専用 refresh)。
        // 同期=ハブ/ローカルでも『公開だけ GitHub』構成があり、失効トークンで 401 になるのを防ぐ。
        if (typeof this.app._ensureFreshGitHubToken === 'function') {
            try { await this.app._ensureFreshGitHubToken({ forPublish: true }); } catch (_) {}
            pub.token = (SyncConfigManager.load().github || {}).token || pub.token;
        }

        // 公開 repo 用アダプタ (第 2 インスタンス。token は GitHub 接続のものを共用)
        const publishAdapter = new GitHubAdapter({
            owner: pub.owner, repo: pub.repo, branch: pub.branch, basePath: '', token: pub.token
        });

        // 削除同期: 公開 repo の現状を列挙し、今回の出力に無いものを削除 (README.md は残す)
        const writePaths = new Set(result.files.map(f => f.path));
        const deletes = [];
        let existingPaths = new Set();
        try {
            const existing = await this._listAllFiles(publishAdapter, '');
            existingPaths = new Set(existing);
            for (const p of existing) {
                if (p === 'README.md') continue;
                if (!writePaths.has(p)) deletes.push(p);
            }
        } catch (e) {
            // 空 repo / 未作成なら _listAllFiles は [] を返す (throw しない)。
            // ここに来る = 403/5xx/認証失効などで「現状を取得できなかった」=削除の取りこぼし確定。
            // 黙って続行すると非公開化したページが公開サイトに残り続けるため、安全のため公開を中止する。
            throw new Error('公開先リポジトリの現在のファイル一覧を取得できませんでした。時間をおいて再試行するか、GitHub を再接続してください。（取りこぼしを防ぐため公開を中止しました）');
        }

        const siteUrl = this._pagesSiteUrl(pub.owner, pub.repo);

        if (dryRun) {
            return {
                dryRun: true,
                target: `${pub.owner}/${pub.repo}@${pub.branch}`,
                articles: result.articles,
                writeEntries: [...writePaths],
                deleteEntries: deletes,
                leak: result.leak,
                siteUrl,
                errors: result.errors
            };
        }

        // バッチ push (1 commit)
        publishAdapter.beginBatch();
        for (const f of result.files) {
            // og.png は入力 (タイトル・タグ・発行者・配色) が前回公開と同じで公開先にも既にあれば blob 書込を省く。
            // writePaths には残っているので削除同期の対象にはならない (省いたことで消えない)。
            if (f.ogUnchanged && existingPaths.has(f.path)) continue;
            publishAdapter.addBatchEntry(f.path, f.content, f.encoding);
        }
        for (const p of deletes) publishAdapter.addBatchDelete(p);
        try {
            // 公開先の adapter は保存先とは別のインスタンスだが、同じ repo・branch なら同じ ref を進める＝保存先への書き込みと同じ行列に並べる (イシュー#667)
            const commitPublish = () => publishAdapter.commitBatch(`chore(bookshelf): publish ${result.articles.length} article(s)`);
            await (this.app.storage ? this.app.storage.serialWrite(commitPublish) : commitPublish());
        } catch (err) {
            // 衝突の判定は StorageAdapter.isRemoteConflict 1つに寄せる (イシュー#616)。公開は生成物なので3択にはしない
            if (window.StorageAdapter ? StorageAdapter.isRemoteConflict(err) : (err && err.name === 'GitHubConflictError')) {
                throw new Error('公開中に公開 repo が更新されました。リロードしてやり直してください。');
            }
            // 初期コミットの無い空 repo: branch ref が 404 → 分かりやすい案内に変換
            if (err && /get ref|404/i.test(String(err.message || ''))) {
                throw new Error('公開先リポジトリが空（初期コミットなし）です。GitHub で「Add a README file」にチェックして初期化してから、もう一度公開してください。');
            }
            throw err;
        }

        // 公開プロフィールの「まだ反映していません」を消す目安 (GitHub でも・イシュー#816 P4)。切り替え pubPageReflect='0' は今の形 (ハブだけ)
        if (result.hubProfile && BookshelfExporter.pageReflectFlagOn()) BookshelfExporter._markPagePublished();

        // 各記事の lastBuiltAt を更新
        const now = Date.now();
        let lastBuiltAtFailed = false;
        for (const a of result.articles) {
            // 公開自体は成功しているため握り潰すが、テストから真因が追えるよう console.error は残す
            // (イシュー#104: 握り潰しで CI 失敗時に lastBuiltAt が null になる理由が追えなかった)。
            // 失敗有無は lastBuiltAtFailed で呼び出し元 (bookshelf.js) に伝え、成功トーストへの
            // 付記に使う (イシュー#150: 付随的な記録失敗を「公開失敗」のエラー表示にしない)。
            try { await store.update(a.id, { lastBuiltAt: now, ogHash: a.ogHash || null }); } catch (e) { console.error('記事のlastBuiltAt更新に失敗 (公開自体は成功):', a.id, e); lastBuiltAtFailed = true; }
        }

        return {
            articles: result.articles,
            published: result.articles.length,
            deletes: deletes.length,
            siteUrl,
            publicUrl: siteUrl,
            errors: result.errors,
            lastBuiltAtFailed,
            ...(avatarLoadFailed ? { avatarLoadFailed: true } : {})
        };
    }

    /** 切り替え bookshelf.flag.pubPageReflect (イシュー#816・既定は入)。'0' で今の形＝頁だけの反映も未反映の1本化も出さない */
    static pageReflectFlagOn() {
        try { return window.localStorage.getItem('bookshelf.flag.pubPageReflect') !== '0'; } catch (_) { return true; }
    }

    /** 自分のページへ反映できた時刻を端末に控える (未反映の印の目安・js/screens/public-profile.js _pubPagePendingAt) */
    static _markPagePublished() {
        try { localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', String(Date.now())); } catch (_) {}
    }

    /** 自分のページ (index.html) に入る物の path か: index.html と avatar-<8桁>.png だけ (記事の頁・og.png は入れない) */
    static isPageFile(path) {
        return path === 'index.html' || /^avatar-[0-9a-f]{8}\.png$/.test(String(path || ''));
    }

    /**
     * 自分のページだけを出す (イシュー#816)。記事を公開せずに名義・自己紹介・リンク・アイコン・配色を index.html へ反映する。
     * 中身の作りは export() と同じ (generator.build で記事の一覧も入った index.html を作る)。送るのは index.html と
     * アイコン (在る時はいつも avatar-<v>.png・同じ版の送り直しはハブで変わらない) だけ。
     *  - ハブ: deleteMissing=false・索引 (index) は送らない・profile は送る。
     *  - GitHub: 一覧を取らず削除なし・1 commit (serialWrite を通す)。
     *  - 記事の lastBuiltAt / ogHash は触らない (記事は出していない)。
     *  - 公開中の記事を build が1本でも落としたら止める (記事の一覧が欠けた index.html を出さない)。
     * ③で記事の頁も出し直す案 (B) になったら、ここに引数を足して export() の通常の経路へ流す。
     * @param {object} [opts] { dryRun, onProgress }
     */
    async exportPublishPage({ dryRun = false, onProgress = null } = {}) {
        return this.export({ dryRun, pageOnly: true, onProgress });
    }

    async _exportPageOnly(result, { pub, dryRun, avatarLoadFailed, progress }) {
        const published = result._publishedCount;
        if ((typeof published === 'number' && result.articles.length < published) || (result.errors && result.errors.length > 0)) {
            const detail = (result.errors && result.errors.length > 0) ? result.errors.join(' / ') : '記事を読み込めませんでした。';
            throw new Error(`公開中の記事を読み込めなかったため、自分のページへの反映を止めました（記事の一覧が欠けるのを防ぐため）。${detail}`);
        }
        const files = result.files.filter(f => BookshelfExporter.isPageFile(f.path));
        if (!files.some(f => f.path === 'index.html')) throw new Error('自分のページを作れませんでした。');
        progress('send');
        if (pub.target === 'hub') {
            const cfg = SyncConfigManager.load();
            const hub = cfg.hub || {};
            if (!hub.key || !hub.apiBase) {
                throw new Error('共有（ハブ）に公開するには、設定の「同期」で Asayake ハブにログインしてください。');
            }
            const siteUrl = hub.bookshelfBase || hub.publicBase || '';
            if (dryRun) return { dryRun: true, pageOnly: true, target: 'hub', writeEntries: files.map(f => f.path), deleteEntries: [], siteUrl };
            const adapter = new HubStorageAdapter({ apiBase: hub.apiBase, getKey: () => (SyncConfigManager.load().hub || {}).key || '' });
            // deleteMissing=false (記事の頁を残す)・index=null (索引を変えない)・profile は送る (名義・アイコンの版)
            const resp = await adapter.publishSite(files, false, result.ownTag || '', null, result.hubProfile || null);
            if (typeof HubAuth !== 'undefined') { try { await HubAuth.refreshUsage(); } catch (_) {} }
            BookshelfExporter._markPagePublished();
            const url = (resp && resp.siteUrl) || siteUrl;
            return { pageOnly: true, files: files.map(f => f.path), siteUrl: url, publicUrl: url, ...(avatarLoadFailed ? { avatarLoadFailed: true } : {}) };
        }
        if (!pub.token) throw new Error('公開には GitHub 接続が必要です。設定の「同期 / 公開」で GitHub に接続してください。');
        if (!pub.owner) throw new Error('公開先のアカウントが特定できません。GitHub に接続し直してください。');
        if (!pub.repo) throw new Error('公開先リポジトリが未設定です。設定の「同期 / 公開」で、公開用の GitHub リポジトリ（必ず public リポジトリ）を選んでください。');
        if (typeof this.app._ensureFreshGitHubToken === 'function') {
            try { await this.app._ensureFreshGitHubToken({ forPublish: true }); } catch (_) {}
            pub.token = (SyncConfigManager.load().github || {}).token || pub.token;
        }
        const siteUrl = this._pagesSiteUrl(pub.owner, pub.repo);
        if (dryRun) return { dryRun: true, pageOnly: true, target: `${pub.owner}/${pub.repo}@${pub.branch}`, writeEntries: files.map(f => f.path), deleteEntries: [], siteUrl };
        const publishAdapter = new GitHubAdapter({ owner: pub.owner, repo: pub.repo, branch: pub.branch, basePath: '', token: pub.token });
        // 一覧を取らない・addBatchDelete を呼ばない (記事の頁を消さない)。index.html とアイコンだけを 1 commit に
        publishAdapter.beginBatch();
        for (const f of files) publishAdapter.addBatchEntry(f.path, f.content, f.encoding);
        try {
            const commitPublish = () => publishAdapter.commitBatch('chore(bookshelf): publish my page');
            await (this.app.storage ? this.app.storage.serialWrite(commitPublish) : commitPublish());
        } catch (err) {
            if (window.StorageAdapter ? StorageAdapter.isRemoteConflict(err) : (err && err.name === 'GitHubConflictError')) {
                throw new Error('公開中に公開 repo が更新されました。リロードしてやり直してください。');
            }
            if (err && /get ref|404/i.test(String(err.message || ''))) {
                throw new Error('公開先リポジトリが空（初期コミットなし）です。GitHub で「Add a README file」にチェックして初期化してから、もう一度公開してください。');
            }
            throw err;
        }
        BookshelfExporter._markPagePublished();
        return { pageOnly: true, files: files.map(f => f.path), siteUrl, publicUrl: siteUrl, ...(avatarLoadFailed ? { avatarLoadFailed: true } : {}) };
    }

    /**
     * 共有ハブ (/publish) へ公開する。GitHub repo は不要 (Google ログインのみ)。
     * sites/<siteId>/ をサーバ側で今回集合に置換 (削除同期は deleteMissing でサーバが担う)。
     */
    async _exportToHub(result, { dryRun = false } = {}) {
        const cfg = SyncConfigManager.load();
        const hub = cfg.hub || {};
        if (!hub.key || !hub.apiBase) {
            throw new Error('共有（ハブ）に公開するには、設定の「同期」で Asayake ハブにログインしてください。');
        }
        const siteUrl = hub.bookshelfBase || hub.publicBase || '';
        if (dryRun) {
            return {
                dryRun: true,
                target: 'hub',
                articles: result.articles,
                writeEntries: result.files.map(f => f.path),
                deleteEntries: [],   // 削除はサーバ側 (deleteMissing) で実施
                leak: result.leak,
                siteUrl,
                errors: result.errors
            };
        }
        const adapter = new HubStorageAdapter({
            apiBase: hub.apiBase,
            getKey: () => (SyncConfigManager.load().hub || {}).key || ''
        });
        // 索引 (ADR-099): ハブ公開の記事だけを公開と同時に索引へ載せる。今回の出力 (published=true の記事) だけを送るので、
        // 公開を取り消した記事は index から外れ、サーバが deleteMissing と同じ集合で索引行を消す。GitHub 公開経路には送らない。
        const nowMs = Date.now();
        const index = result.articles.map(a => ({
            publicId: a.publicId, title: a.title, description: a.description || '', tags: a.tags || [],
            coverUrl: a.coverUrl || '', publishedAt: a.publishedAt || nowMs, modifiedAt: a.updatedAt || nowMs
        }));
        // ownTag を同送: Worker が uid レコードに記録し、Plus 時に /go がクリック時に解決して使う (ADR-034追補)。
        const resp = await adapter.publishSite(result.files, true, result.ownTag || '', index, result.hubProfile || null);
        // 公開後に使用量が変わるのでキャッシュ更新 (バー反映用・失敗は黙殺)
        if (typeof HubAuth !== 'undefined') { try { await HubAuth.refreshUsage(); } catch (_) {} }

        const now = Date.now();
        let lastBuiltAtFailed = false;
        for (const a of result.articles) {
            // 公開自体は成功しているため握り潰すが、テストから真因が追えるよう console.error は残す
            // (イシュー#104: 握り潰しで CI 失敗時に lastBuiltAt が null になる理由が追えなかった)。
            // 失敗有無は lastBuiltAtFailed で呼び出し元 (bookshelf.js) に伝え、成功トーストへの
            // 付記に使う (イシュー#150: 付随的な記録失敗を「公開失敗」のエラー表示にしない)。
            try { await this.app.publishArticleStore.update(a.id, { lastBuiltAt: now, ogHash: a.ogHash || null }); } catch (e) { console.error('記事のlastBuiltAt更新に失敗 (公開自体は成功):', a.id, e); lastBuiltAtFailed = true; }
        }
        const url = (resp && resp.siteUrl) || siteUrl;
        return {
            articles: result.articles,
            published: result.articles.length,
            deletes: 0,
            siteUrl: url,
            publicUrl: url,
            errors: result.errors,
            lastBuiltAtFailed
        };
    }

    // プラグインの公開スナップショットを収集する (ADR-042)。publishable=true のプラグインの
    // plugins/<id>/data/publish.json (純データ JSON) を読むだけで、プラグインのコードは実行しない。
    // 読めない / 壊れた JSON はスキップ。返り値は generator.build の opts.publishData。
    // 受け付けるのは footerNote (文字列) のみ。generator 側が必ず esc して所定スロットへ出す。
    async _collectPluginPublishData() {
        const out = [];
        try {
            if (typeof this.app._collectPublishablePluginIds !== 'function' || !this.app.pluginAPI) return out;
            const ids = await this.app._collectPublishablePluginIds();
            for (const id of ids) {
                let json;
                try {
                    const text = await this.app.pluginAPI.readPluginFile(id, 'publish.json');
                    if (!text) continue;
                    json = JSON.parse(text);
                } catch (_) { continue; }
                const note = json && typeof json.footerNote === 'string' ? json.footerNote.trim() : '';
                if (note) out.push({ id, footerNote: note });
            }
        } catch (_) {}
        return out;
    }

    // adapter の dir 以下の全ファイル path を再帰列挙
    async _listAllFiles(adapter, dir) {
        const out = [];
        const files = await adapter.listFiles(dir);
        for (const f of files) out.push(dir ? `${dir}/${f}` : f);
        let subdirs = [];
        try {
            subdirs = await adapter.listDirs(dir);
        } catch (_) {}
        for (const sub of subdirs) {
            const subPath = dir ? `${dir}/${sub}` : sub;
            const nested = await this._listAllFiles(adapter, subPath);
            out.push(...nested);
        }
        return out;
    }
}

window.BookshelfExporter = BookshelfExporter;
