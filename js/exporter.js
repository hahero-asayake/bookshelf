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

    /**
     * 公開した時に「広告」の1行が出るかを決める材料 (送り先・siteId・記事ごとの「付けない」が許されるか)。
     * 公開 (_prepare) と、エディタのキャンバス・プレビュー (generator.build の adNoticeAs) が同じ値を使う (イシュー#1022)。
     */
    adNoticeContext(pub = this._resolvePublishConfig()) {
        const hub = SyncConfigManager.load().hub || {};
        return {
            target: pub.target,
            siteId: pub.target === 'hub' ? (hub.siteId || '') : '',
            // 記事ごとの「付けない」(GitHub 公開 or Plus。Free×ハブは運営タグ固定・イシュー#230)
            allowAdTagNone: pub.target === 'github' || hub.plan === 'plus'
        };
    }

    // 公開 repo を GitHub Pages で配信する想定の URL
    _pagesSiteUrl(owner, repo) {
        const o = String(owner || '').toLowerCase();
        if (repo && String(repo).toLowerCase() === `${o}.github.io`) return `https://${o}.github.io/`;
        return `https://${o}.github.io/${repo}/`;
    }

    /**
     * 公開の組み立ての前準備 (export と記事ごとの公開・取り消し・反映で共通・イシュー#896 で export から切り出し)。
     * 返す buildOpts は generator.build へ渡す opts (ogImage は呼び手が足す)。
     */
    async _prepare(progress = () => {}) {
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
        const allowAdTagNone = this.adNoticeContext(pub).allowAdTagNone;
        // 本棚トップの配色 (ADR-144・イシュー#408 案A): 保存先はサイト設定(site.json)、反映は公開操作の
        // タイミング(ここ)。読み込み失敗時は既定配色にフォールバックし公開自体は止めない(未設定が通常状態のため)。
        let siteThemeColor = '';
        try { siteThemeColor = await store.loadSiteTheme(); } catch (_) { siteThemeColor = ''; }
        // ogCache: 端末に控えた OGP の絵 (PublishOgpCache・#785)。入力が前と同じ記事は描かずに控えの PNG を og.png にする。
        // 控えが無い環境 (読み込まれていない等) は渡さない＝generator は今までどおり毎回描く。
        const ogCache = (typeof PublishOgpCache !== 'undefined') ? PublishOgpCache.shared() : undefined;
        // 公開プロフィール (イシュー#808): 切り替え bookshelf.flag.pubProfile が入っている時だけ帯を作り、ハブへ名義を送る。
        // 切ってあれば null＝今と同じ出力 (js/screens/public-profile.js _pubProfileForPublish)。
        // push の道 (イシュー#966・送り先がハブで PublishMode が push): 記事の頁は v2 の印の形 (名前を焼かない)。
        // 名前・自己紹介・アイコンはハブの管理画面が正本 (D1・#959)＝帯もアイコンも profile も作らず送らない。
        // 自前 GitHub の push の道 (bookshelf.flag.pushGithub) も v2 の印の形＝名前は入れない (印は空のまま・差し込む者がいない)。
        const pushV2 = typeof PublishMode !== 'undefined' && PublishMode.isPush(pub.target === 'hub' ? 'hub' : 'github');
        const pubProfile = (!pushV2 && typeof this.app._pubProfileForPublish === 'function') ? this.app._pubProfileForPublish() : null;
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
        const buildOpts = { siteBaseUrl, target: pub.target, siteId, publishData, haltOnReadFailure: true, allowAdTagNone, siteThemeColor, ogCache, ...(pushV2 ? { v2: true } : {}), ...(pubProfile ? { publicProfile: pubProfile.publicProfile } : {}), ...(publicAvatar ? { publicAvatar } : {}), ...(pubProfile && !avatarOn ? { publicByline: false } : {}), ...(pubProfile && avatarOn && typeof PublicProfile.authorBoxFlagOn === 'function' && !PublicProfile.authorBoxFlagOn() ? { publicAuthorBox: false } : {}) };
        // 自己紹介・リンク (イシュー#959): ハブへも送り D1 profiles に持たせる (正本を D1 へ移す口・見た目と道は変えない)。
        // 送るのは帯に出すのと同じ PublicProfile.normalize の後の値。GitHub の送り口は profile を読まない (ハブだけに届く)。
        const hubTexts = (pubProfile && typeof PublicProfile !== 'undefined' && typeof PublicProfile.normalize === 'function')
            ? PublicProfile.normalize(pubProfile.publicProfile) : null;
        const hubBase = pubProfile ? { ...pubProfile.profile, ...(hubTexts ? { bio: hubTexts.bio, links: hubTexts.links.map(l => ({ kind: l.kind, url: l.url })) } : {}) } : null;
        const hubProfile = pubProfile ? (avatarOn ? { ...hubBase, avatar: publicAvatar ? publicAvatar.v : null } : hubBase) : null;
        return { pub, store, generator, allArticles, buildOpts, pubProfile, hubProfile, avatarLoadFailed, siteBaseUrl };
    }

    // publicId は公開の入口 (_artPublishArticle) で発番するのが基本経路だが、移行データ等で
    // published のまま publicId 未発番の記事が残っていた場合の安全網としてビルド前にも発番する
    // (S6・ADR-076: 既存記事にも publicId が発番されることの担保)。
    async _ensurePublicIds(store, articles) {
        for (const a of articles) {
            if (a.publicId) continue;
            try { await store.ensurePublicId(a.id); }
            catch (e) { console.error('公開ID (publicId) の発番に失敗:', a.id, e); }
        }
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
        // 記事ごとの公開 (イシュー#896・切り替え bookshelf.flag.pubPerArticle): 自分のページだけの反映は reflectProfile へ
        if (pageOnly && BookshelfExporter.perArticleFlagOn()) return this.reflectProfile({ dryRun, onProgress });
        const progress = (stage) => { if (pageOnly && typeof onProgress === 'function') { try { onProgress(stage); } catch (_) {} } };
        const prep = await this._prepare(progress);
        const { pub, store, generator, avatarLoadFailed, pubProfile } = prep;
        const articles = prep.allArticles.filter(a => a.published);
        await this._ensurePublicIds(store, articles);
        progress('build');
        // 一覧の並び (イシュー#909): 控え (published.json) の「初めて公開した時刻」を優先する。読めなければ lastBuiltAt で並ぶ。
        const publishedAtById = await BookshelfExporter._publishedAtByIdQuiet(store);
        // pageOnly (イシュー#816): 出すのは index.html だけ＝og.png は描かない (index.html は og を使わない・generator の top)
        const result = await generator.build(articles, { ...prep.buildOpts, ogImage: !pageOnly, publishedAtById });
        result._publishedCount = articles.length;
        if (pubProfile) result.hubProfile = prep.hubProfile;
        if (articles.length > 0 && result.articles.length === 0) {
            // result.errors には具体的な理由 (公開ID未発番・長文メモ読み込み失敗等) が入っている
            // ため、あれば優先して見せる (イシュー#134: 汎用文言だと原因不明のまま再試行させてしまう)。
            const detail = result.errors.length > 0 ? result.errors.join(' / ') : '各記事のブロック内容を確認してください。';
            throw new Error(`公開できる記事がありません。${detail}`);
        }
        if (result.leak.length > 0) {
            throw new Error(`公開記事に個人情報が混入している可能性があります: ${result.leak.join(', ')}`);
        }
        if (pageOnly) return this._exportPageOnly(result, { pub, dryRun, avatarLoadFailed, progress, prep });

        // 公開先で分岐: 共有ハブ (/publish) か、自分の GitHub repo か
        if (pub.target === 'hub') {
            const out = await this._exportToHub(result, { dryRun });
            // 公開プロフィールの「まだ公開に反映していません」を消す目安 (イシュー#808・js/screens/public-profile.js)
            if (!dryRun && result.hubProfile) { const pageKey = await this._recordPagePublished(store, prep); if (pageKey && out) out.pageKey = pageKey; }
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
        const pageKey = (result.hubProfile && BookshelfExporter.pageReflectFlagOn()) ? await this._recordPagePublished(store, prep) : null;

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

        await this._recordPublishedAll(result.articles, now);
        return {
            articles: result.articles,
            published: result.articles.length,
            deletes: deletes.length,
            siteUrl,
            publicUrl: siteUrl,
            errors: result.errors,
            lastBuiltAtFailed,
            ...(avatarLoadFailed ? { avatarLoadFailed: true } : {}),
            ...(pageKey ? { pageKey } : {})
        };
    }

    // ===== 記事ごとの公開 (イシュー#896) =====
    // 記事は1本ずつ独立して公開する: 記事 A の公開で、公開中の記事 B のページは送らない (B は前に公開した内容のまま)。
    // 一覧 (index.html) は公開した版の控え private/publish/published.json から組む＝B は公開した時の題で並ぶ。
    // 書いた人の部分は profile.json (部品) で送り、ハブが記事のページを配る時に差し込む (cf-worker/author-part.js)。
    // GitHub へ出す道は差し込めないので、記事のページは公開した時の値のまま (反映は一覧だけ)。

    /** 切り替え bookshelf.flag.pubPerArticle (イシュー#896・既定は入)。'0' で今の全記事の出し直し */
    static perArticleFlagOn() {
        try { return window.localStorage.getItem('bookshelf.flag.pubPerArticle') !== '0'; } catch (_) { return true; }
    }

    /**
     * ハブの門で公開待ちに留まった時の知らせの字 (イシュー#973・決め1)。gate はハブの gateReasons の欠けている物。
     * 'username' を先に見る (URL が決まらないと名前があっても出ない)。どちらも無ければ null (知らせない)
     */
    static pushPendingMessage(gate) {
        const g = Array.isArray(gate) ? gate : [];
        if (g.includes('username')) return 'ユーザー名が未設定のため公開待ちです（設定の「アカウント」で決めます）。';
        if (g.includes('name')) return '名前が未設定のため公開待ちです（管理画面で名前を入れると公開されます）。';
        return null;
    }

    /** 一覧 (generator._indexHtml の出力) から { publicId: 題 } を読む。形が合わなければ null */
    static parseIndexTitles(html) {
        if (typeof html !== 'string' || !html.includes('index-list')) return null;
        const out = {};
        if (typeof DOMParser !== 'undefined') {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const list = doc.querySelector('ul.index-list');
            if (!list) return null;
            // 古い形 (li > a) と新しいカードの形 (li.card h2 > a・イシュー#909 B) の両方を読む。
            // カードの li の直下の a は絵のリンク (a.cover-link・イシュー#912) なので題として読まない
            // (札の中の順が変わって絵のリンクが題より後になると、題が空で上書きされるため)。
            for (const a of list.querySelectorAll('li:not(.card) > a, li.card h2 > a')) {
                const m = /^\.\/([^/]+)\/$/.exec(a.getAttribute('href') || '');
                if (m) out[m[1]] = a.textContent || '';
            }
            return out;
        }
        const ul = /<ul class="index-list">([\s\S]*?)<\/ul>/.exec(html);
        if (!ul) return null;
        const unesc = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
        for (const m of ul[1].matchAll(/<li><a href="\.\/([^"/]+)\/">([\s\S]*?)<\/a><\/li>/g)) out[unesc(m[1])] = unesc(m[2]);
        for (const m of ul[1].matchAll(/<h2><a href="\.\/([^"/]+)\/">([\s\S]*?)<\/a><\/h2>/g)) out[unesc(m[1])] = unesc(m[2]);
        return out;
    }

    /**
     * 公開した版の控えを読む。無ければ今公開中の一覧から作る (初めての時・書くのは公開先へ出せた後)。
     * 読めない (例外) 時は止める＝控えを空と取り違えて一覧から記事を落とさない。
     * @returns {Promise<{data, seeded:boolean, seedSource?:'index'|'store', seedStale?:number}>}
     */
    async _loadOrSeedPublished(prep, ctx) {
        const { store, allArticles } = prep;
        let data;
        try { data = await store.loadPublished(); }
        catch (e) { throw new Error(`公開した記事の控えを読めませんでした。時間をおいて、もう一度試してください。（${(e && e.message) || e}）`); }
        if (data) return { data, seeded: false };
        let titles = null;
        try {
            const html = await ctx.readIndex();
            titles = html ? BookshelfExporter.parseIndexTitles(html) : null;
        } catch (e) { console.warn('[publish] 公開中の一覧を読めない (控えは今の保存内容から作る):', e); titles = null; }
        const items = {};
        let stale = 0;
        for (const a of allArticles) {
            if (!a.published || !a.publicId) continue;
            if (titles) {
                if (!Object.prototype.hasOwnProperty.call(titles, a.publicId)) continue;   // 一覧に無い＝公開先に出ていない
                items[a.id] = { publicId: a.publicId, title: titles[a.publicId], builtAt: a.lastBuiltAt || 0, publishedAt: a.lastBuiltAt || 0, ...BookshelfExporter._seedCardFields(a) };
            } else {
                if (!a.lastBuiltAt) continue;   // 一度も出していない
                if ((a.updatedAt || 0) > a.lastBuiltAt) stale++;
                items[a.id] = { publicId: a.publicId, title: a.title || '', builtAt: a.lastBuiltAt, publishedAt: a.lastBuiltAt, ...BookshelfExporter._seedCardFields(a) };
            }
        }
        if (!titles) console.warn(`[publish] 公開した記事の控えを今の保存内容から作った (未反映の変更があった記事 ${stale}件は今の題で一覧に並ぶ)`);
        return { data: { v: 1, items }, seeded: true, seedSource: titles ? 'index' : 'store', seedStale: titles ? 0 : stale };
    }

    /**
     * 一覧に並べる物: store の記事の順で、控えに在る記事だけ ({ publicId, title, updatedAt, publishedAt })。
     * 並べ替えは generator._indexHtml (sortIndexItems・イシュー#909) がする＝ここは store の順 (同じ時刻の時の決め手) のまま渡す。
     */
    static indexItemsFrom(allArticles, items) {
        const out = [];
        for (const a of allArticles) {
            const it = items[a.id];
            if (!it) continue;
            const row = { publicId: it.publicId, title: it.title, updatedAt: it.builtAt || 0, publishedAt: it.publishedAt || 0 };
            // カードの欄 (イシュー#909 B): 控えに在る時だけ (無ければ題だけのカード)
            if (typeof it.description === 'string') row.description = it.description;
            if (Array.isArray(it.tags)) row.tags = it.tags;
            if (it.ogHash) row.ogHash = it.ogHash;
            out.push(row);
        }
        return out;
    }

    /** 控えを作り直す時 (seed) のカードの欄: 絵の版 ogHash だけ記事から入れる。説明・タグは入れない＝未公開の編集を混ぜない (イシュー#909 B) */
    static _seedCardFields(a) {
        return (a && typeof a.ogHash === 'string' && a.ogHash) ? { ogHash: a.ogHash } : {};
    }

    /** 公開した記事 (generator の built) から控えに残すカードの欄 (イシュー#909 B) */
    static _cardFieldsFromBuilt(b) {
        const out = {
            description: String((b && b.description) || '').slice(0, 1000),
            tags: (Array.isArray(b && b.tags) ? b.tags : []).filter(t => typeof t === 'string' && t).slice(0, 10)
        };
        if (b && typeof b.ogHash === 'string' && b.ogHash) out.ogHash = b.ogHash;
        return out;
    }

    /** 控え (published.json) から { <記事id>: publishedAt }。無い・読めない時は null (全記事の出し直しを止めない・イシュー#909) */
    static async _publishedAtByIdQuiet(store) {
        try {
            const data = store && typeof store.loadPublished === 'function' ? await store.loadPublished() : null;
            if (!data || !data.items) return null;
            const out = {};
            for (const [id, it] of Object.entries(data.items)) if (it && it.publishedAt > 0) out[id] = it.publishedAt;
            return out;
        } catch (e) { console.warn('[publish] 公開した記事の控えを読めない (一覧は最後に組んだ時刻で並ぶ):', e); return null; }
    }

    /** 公開先ごとの送り口 (hub / github)。readIndex・send({ files, deletes, index, profile, message }) → { siteUrl, states?, gate? } */
    async _perArticleTarget(prep) {
        const { pub } = prep;
        if (pub.target === 'hub') {
            const hub = SyncConfigManager.load().hub || {};
            if (!hub.key || !hub.apiBase) throw new Error('ログインしていません。設定の「アカウント」でログインしてください。');
            const siteUrl = hub.bookshelfBase || hub.publicBase || '';
            const adapter = new HubStorageAdapter({ apiBase: hub.apiBase, getKey: () => (SyncConfigManager.load().hub || {}).key || '' });
            return {
                target: 'hub', siteUrl,
                readIndex: () => adapter.readPublishFile('index.html'),
                send: async ({ files, deletes, index, profile, ownTag }) => {
                    // deleteMissing=false: 送らない記事のページは公開先に残す。消すのは deletes で名指しした記事だけ
                    const resp = await adapter.publishSite(files, false, ownTag || '', index, profile || null, { deletes });
                    if (typeof HubAuth !== 'undefined') { try { await HubAuth.refreshUsage(); } catch (_) {} }
                    // push の道 (イシュー#973): ハブの門の結果 (states＝publicId ごとの公開の状態・gate＝欠けている物) も返す
                    return { siteUrl: (resp && resp.siteUrl) || siteUrl, states: (resp && resp.states) || null, gate: (resp && Array.isArray(resp.gate)) ? resp.gate : null };
                }
            };
        }
        if (!pub.token) throw new Error('公開には GitHub 接続が必要です。設定の「同期 / 公開」で GitHub に接続してください。');
        if (!pub.owner) throw new Error('公開先のアカウントが特定できません。GitHub に接続し直してください。');
        if (!pub.repo) throw new Error('公開先リポジトリが未設定です。設定の「同期 / 公開」で、公開用の GitHub リポジトリ（必ず public リポジトリ）を選んでください。');
        if (typeof this.app._ensureFreshGitHubToken === 'function') {
            try { await this.app._ensureFreshGitHubToken({ forPublish: true }); } catch (_) {}
            pub.token = (SyncConfigManager.load().github || {}).token || pub.token;
        }
        const siteUrl = this._pagesSiteUrl(pub.owner, pub.repo);
        const publishAdapter = new GitHubAdapter({ owner: pub.owner, repo: pub.repo, branch: pub.branch, basePath: '', token: pub.token });
        return {
            target: `${pub.owner}/${pub.repo}@${pub.branch}`, siteUrl,
            readIndex: () => publishAdapter.readText('index.html'),
            // 公開先の直下の一覧 index.html とアイコン (avatar-<8桁>.png)。push の道で前に置いた物を消すため (イシュー#966)。読めない時は [] (消さずに続ける)
            listTopPage: async () => {
                try { return (await publishAdapter.listFiles('')).filter(p => BookshelfExporter._isTopPagePath(p)); } catch (_) { return []; }
            },
            send: async ({ files, deletes, deletePaths, message }) => {
                // GitHub は差し込めない＝profile.json は置かない (記事のページは公開した時の値のまま)。1 commit
                publishAdapter.beginBatch();
                for (const f of files) {
                    if (f.path === 'profile.json') continue;
                    publishAdapter.addBatchEntry(f.path, f.content, f.encoding);
                }
                for (const p of (deletePaths || [])) publishAdapter.addBatchDelete(p);
                try {
                    const commitPublish = () => publishAdapter.commitBatch(message);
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
                return { siteUrl };
            },
            // 取り消す記事の下のファイル (GitHub は名指しで消す)
            listUnder: async (publicId) => {
                try { return await this._listAllFiles(publishAdapter, publicId); } catch (_) { return [`${publicId}/index.html`, `${publicId}/og.png`]; }
            }
        };
    }

    // 全記事の出し直し (切り替え pubPerArticle='0' の道) の後も控えを今回の集合に揃える (切り替えを戻した時に一覧が食い違わない)
    async _recordPublishedAll(builtArticles, now) {
        const store = this.app.publishArticleStore;
        if (!store || typeof store.savePublished !== 'function') return;
        let prev = null;
        try { prev = await store.loadPublished(); } catch (_) { prev = null; }
        const items = {};
        for (const a of builtArticles) {
            const p = prev && prev.items[a.id];
            items[a.id] = { publicId: a.publicId, title: a.title || '', builtAt: now, publishedAt: (p && p.publishedAt) || a.publishedAt || now, ...BookshelfExporter._cardFieldsFromBuilt(a) };
        }
        await this._savePublishedQuiet(store, { v: 1, items });
    }

    async _savePublishedQuiet(store, data) {
        try { await store.savePublished(data); return true; }
        catch (e) { console.warn('[publish] 公開した記事の控えを書けない (公開自体は成功):', e); return false; }
    }

    /**
     * 記事の公開 (イシュー#896)。ids の記事だけを組んで送る。他の公開中の記事のページは送らない。
     * 送る物: 対象の記事の <publicId>/index.html・og.png、一覧 index.html、profile.json (部品)、アイコン。
     * @param {string[]} ids 記事 id
     */
    async publishArticles(ids, { dryRun = false } = {}) {
        const want = new Set((ids || []).map(String));
        const prep = await this._prepare();
        const { store, generator } = prep;
        const targets = prep.allArticles.filter(a => want.has(String(a.id)) && a.published);
        if (!targets.length) throw new Error('公開する記事がありません。');
        await this._ensurePublicIds(store, targets);
        const to = await this._perArticleTarget(prep);
        const seed = await this._loadOrSeedPublished(prep, to);
        const now = Date.now();
        const items = { ...seed.data.items };
        for (const a of targets) {
            const prev = items[a.id];
            items[a.id] = { publicId: a.publicId, title: a.title || '', builtAt: now, publishedAt: (prev && prev.publishedAt) || a.lastBuiltAt || now };
        }
        const indexItems = BookshelfExporter.indexItemsFrom(prep.allArticles, items);
        const result = await generator.build(targets, { ...prep.buildOpts, ogImage: true, indexItems, authorCount: indexItems.length, profilePart: !!prep.pubProfile });
        if (result.articles.length < targets.length) {
            const detail = result.errors.length > 0 ? result.errors.join(' / ') : '各記事のブロック内容を確認してください。';
            throw new Error(`公開できない記事があります。${detail}`);
        }
        if (result.leak.length > 0) throw new Error(`公開記事に個人情報が混入している可能性があります: ${result.leak.join(', ')}`);
        const index = result.articles.map(a => ({
            publicId: a.publicId, title: a.title, description: a.description || '', tags: a.tags || [],
            coverUrl: a.coverUrl || '', publishedAt: (items[a.id] && items[a.id].publishedAt) || now, modifiedAt: a.updatedAt || now
        }));
        // 控えに一覧のカードの欄を残す (イシュー#909 B・公開した時の説明・タグ・絵の版)
        for (const a of result.articles) if (items[a.id]) items[a.id] = { ...items[a.id], ...BookshelfExporter._cardFieldsFromBuilt(a) };
        // 自前 GitHub の push の道 (イシュー#966): 一覧 index.html とアイコンを置かない (記事の頁と og.png だけ)。
        // 前に置いた一覧とアイコンは同じ 1 commit で消す。知らせは控えの印 ghTopRemovedAt が無い時の1回だけ (result.topPageRemoved)
        const ghPush = prep.pub.target !== 'hub' && prep.buildOpts.v2 === true;
        let files = result.files;
        let deletePaths = [];
        let topPageRemoved = false;
        const marks = seed.data.ghTopRemovedAt ? { ghTopRemovedAt: seed.data.ghTopRemovedAt } : {};
        if (ghPush) {
            files = files.filter(f => /^[^/]+\//.test(f.path));
            deletePaths = to.listTopPage ? await to.listTopPage() : [];
            if (deletePaths.length && !marks.ghTopRemovedAt) { topPageRemoved = true; marks.ghTopRemovedAt = now; }
        }
        if (dryRun) return { dryRun: true, target: to.target, articles: result.articles, writeEntries: files.map(f => f.path), deleteEntries: deletePaths, leak: result.leak, siteUrl: to.siteUrl, errors: result.errors, seed };
        const sent = await to.send({ files, deletes: [], deletePaths, index, profile: prep.hubProfile, ownTag: result.ownTag, message: `chore(bookshelf): publish ${result.articles.length} article(s)` });
        const url = sent.siteUrl;
        // ハブの門で公開待ちに留まった記事 (イシュー#973・決め1): 名前が未設定等。知らせは呼び手 (_runPublishExport) が1回出す
        const pendingIds = sent.states ? result.articles.filter(a => sent.states[a.publicId] === 'pending').map(a => a.id) : [];
        const pageKey = prep.hubProfile ? await this._recordPagePublished(store, prep) : null;
        let lastBuiltAtFailed = false;
        for (const a of result.articles) {
            try { await store.update(a.id, { lastBuiltAt: now, ogHash: a.ogHash || null }); } catch (e) { console.error('記事のlastBuiltAt更新に失敗 (公開自体は成功):', a.id, e); lastBuiltAtFailed = true; }
        }
        const publishedSaved = await this._savePublishedQuiet(store, { v: 1, items, ...marks });
        return {
            articles: result.articles, published: result.articles.length, deletes: 0, siteUrl: url, publicUrl: url, errors: result.errors,
            lastBuiltAtFailed, publishedSaved, files: files.map(f => f.path),
            ...(topPageRemoved ? { topPageRemoved: true } : {}),
            ...(pendingIds.length ? { pendingIds, gate: sent.gate || [] } : {}),
            ...(seed.seeded ? { seeded: seed.seedSource, seedStale: seed.seedStale } : {}),
            ...(prep.avatarLoadFailed ? { avatarLoadFailed: true } : {}),
            ...(pageKey ? { pageKey } : {})
        };
    }

    /**
     * 記事の公開の取り消し (イシュー#896)。ids の記事を公開先から消し、一覧と profile.json (件数) を出し直す。
     * 呼び手は先に記事の published を false にしておく (store の印は変えない)。
     */
    async unpublishArticles(ids, { dryRun = false } = {}) {
        const want = new Set((ids || []).map(String));
        const prep = await this._prepare();
        const { store, generator } = prep;
        const to = await this._perArticleTarget(prep);
        const seed = await this._loadOrSeedPublished(prep, to);
        const items = { ...seed.data.items };
        const removed = [];
        for (const id of want) {
            const it = items[id];
            const a = prep.allArticles.find(x => String(x.id) === id);
            const pid = (it && it.publicId) || (a && a.publicId) || '';
            if (pid) removed.push(pid);
            delete items[id];
        }
        const indexItems = BookshelfExporter.indexItemsFrom(prep.allArticles, items);
        const result = await generator.build([], { ...prep.buildOpts, ogImage: false, indexItems, authorCount: indexItems.length, profilePart: !!prep.pubProfile });
        const files = result.files.filter(f => !/^[^/]+\//.test(f.path));   // 一覧・profile.json・アイコンだけ
        let deletePaths = [];
        if (to.listUnder) for (const pid of removed) deletePaths.push(...await to.listUnder(pid));
        deletePaths = deletePaths.filter(p => p !== 'README.md');
        if (dryRun) return { dryRun: true, target: to.target, writeEntries: files.map(f => f.path), deleteEntries: to.listUnder ? deletePaths : removed, siteUrl: to.siteUrl, seed };
        const { siteUrl: url } = await to.send({ files, deletes: removed, deletePaths, index: null, profile: prep.hubProfile, ownTag: result.ownTag, message: `chore(bookshelf): unpublish ${removed.length} article(s)` });
        // 一覧と profile.json を今のプロフィールで送った＝自分のページへの反映と同じ (イシュー#900)
        const pageKey = prep.hubProfile ? await this._recordPagePublished(store, prep) : null;
        const publishedSaved = await this._savePublishedQuiet(store, { v: 1, items });
        return { unpublished: removed.length, removed, siteUrl: url, publicUrl: url, publishedSaved, files: files.map(f => f.path), ...(seed.seeded ? { seeded: seed.seedSource, seedStale: seed.seedStale } : {}), ...(pageKey ? { pageKey } : {}) };
    }

    /**
     * 自分のページへの反映 (イシュー#896・今の _exportPageOnly の置き換え)。一覧＋profile.json＋アイコンだけを送る。
     * 記事のページは送らない (ハブは配る時に新しい部品を差し込む。GitHub は一覧だけ新しくなる)。
     */
    async reflectProfile({ dryRun = false, onProgress = null } = {}) {
        const progress = (stage) => { if (typeof onProgress === 'function') { try { onProgress(stage); } catch (_) {} } };
        const prep = await this._prepare(progress);
        const { store, generator } = prep;
        const to = await this._perArticleTarget(prep);
        const seed = await this._loadOrSeedPublished(prep, to);
        const indexItems = BookshelfExporter.indexItemsFrom(prep.allArticles, seed.data.items);
        progress('build');
        const result = await generator.build([], { ...prep.buildOpts, ogImage: false, indexItems, authorCount: indexItems.length, profilePart: !!prep.pubProfile });
        const files = result.files.filter(f => !/^[^/]+\//.test(f.path));
        if (!files.some(f => f.path === 'index.html')) throw new Error('自分のページを作れませんでした。');
        progress('send');
        if (dryRun) return { dryRun: true, pageOnly: true, target: to.target, writeEntries: files.map(f => f.path), deleteEntries: [], siteUrl: to.siteUrl };
        const { siteUrl: url } = await to.send({ files, deletes: [], index: null, profile: prep.hubProfile, ownTag: result.ownTag, message: 'chore(bookshelf): publish my page' });
        const pageKey = await this._recordPagePublished(store, prep);
        // 初めて作った控えは、出せた後に書く (次から一覧を読みに行かない)
        const publishedSaved = seed.seeded ? await this._savePublishedQuiet(store, seed.data) : true;
        return { pageOnly: true, files: files.map(f => f.path), siteUrl: url, publicUrl: url, publishedSaved, ...(seed.seeded ? { seeded: seed.seedSource, seedStale: seed.seedStale } : {}), ...(prep.avatarLoadFailed ? { avatarLoadFailed: true } : {}), ...(pageKey ? { pageKey } : {}) };
    }

    /** 切り替え bookshelf.flag.pubPageReflect (イシュー#816・既定は入)。'0' で今の形＝頁だけの反映も未反映の1本化も出さない */
    static pageReflectFlagOn() {
        try { return window.localStorage.getItem('bookshelf.flag.pubPageReflect') !== '0'; } catch (_) { return true; }
    }

    /** 自分のページへ反映できた時刻を端末に控える (未反映の印の目安・js/screens/public-profile.js _pubPagePendingAt) */
    static _markPagePublished() {
        try { localStorage.setItem('bookshelf.pubProfile.lastPublishedAt', String(Date.now())); } catch (_) {}
    }

    /**
     * 自分のページへ出せた後の控え (イシュー#900)。端末の時刻 (_markPagePublished・今まで通り) に加えて、保存先の
     * private/publish/page.json に出した中身の指紋 { v:1, key, at } を書く。key は送った build の入力 (prep) から作る
     * (送った後に読み直さない＝送る間の編集を混ぜない)。書けなくても公開は成功のまま (warn だけ)。衝突は1回だけ読み直して書き直す。
     * 切り替え bookshelf.flag.pubPageKey='0' では書かない。返り値は key (書かなかった時は null)。
     */
    async _recordPagePublished(store, prep) {
        BookshelfExporter._markPagePublished();
        if (typeof PublicProfile === 'undefined' || typeof PublicProfile.pageKey !== 'function' || !PublicProfile.pageKeyFlagOn()) return null;
        const bo = (prep && prep.buildOpts) || {};
        let key;
        try { key = PublicProfile.pageKey({ pubProfile: (prep && prep.pubProfile) || null, avatar: bo.publicAvatar || null, themeColor: bo.siteThemeColor || '' }); }
        catch (e) { console.warn('自分のページの指紋を作れませんでした (公開自体は成功):', e); return null; }
        if (!store || typeof store.savePagePublished !== 'function') return key;
        const rec = { v: 1, key, at: Date.now() };
        try {
            await store.savePagePublished(rec);
        } catch (e) {
            const conflict = window.StorageAdapter ? StorageAdapter.isRemoteConflict(e) : false;
            try {
                if (!conflict) throw e;
                await store.loadPagePublished();
                await store.savePagePublished(rec);
            } catch (e2) {
                console.warn('自分のページの控え (page.json) を書けませんでした (公開自体は成功):', e2);
            }
        }
        return key;
    }

    /** 公開先の直下の一覧 index.html とアイコン avatar-<8桁>.png か (イシュー#966・自前 GitHub の push の道で消す物) */
    static _isTopPagePath(path) {
        return path === 'index.html' || /^avatar-[0-9a-f]{8}\.png$/.test(String(path || ''));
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

    async _exportPageOnly(result, { pub, dryRun, avatarLoadFailed, progress, prep }) {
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
                throw new Error('ログインしていません。設定の「アカウント」でログインしてください。');
            }
            const siteUrl = hub.bookshelfBase || hub.publicBase || '';
            if (dryRun) return { dryRun: true, pageOnly: true, target: 'hub', writeEntries: files.map(f => f.path), deleteEntries: [], siteUrl };
            const adapter = new HubStorageAdapter({ apiBase: hub.apiBase, getKey: () => (SyncConfigManager.load().hub || {}).key || '' });
            // deleteMissing=false (記事の頁を残す)・index=null (索引を変えない)・profile は送る (名義・アイコンの版)
            const resp = await adapter.publishSite(files, false, result.ownTag || '', null, result.hubProfile || null);
            if (typeof HubAuth !== 'undefined') { try { await HubAuth.refreshUsage(); } catch (_) {} }
            const pageKey = await this._recordPagePublished(prep && prep.store, prep);
            const url = (resp && resp.siteUrl) || siteUrl;
            return { pageOnly: true, files: files.map(f => f.path), siteUrl: url, publicUrl: url, ...(avatarLoadFailed ? { avatarLoadFailed: true } : {}), ...(pageKey ? { pageKey } : {}) };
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
        const pageKey = await this._recordPagePublished(prep && prep.store, prep);
        return { pageOnly: true, files: files.map(f => f.path), siteUrl, publicUrl: siteUrl, ...(avatarLoadFailed ? { avatarLoadFailed: true } : {}), ...(pageKey ? { pageKey } : {}) };
    }

    /**
     * 共有ハブ (/publish) へ公開する。GitHub repo は不要 (Google ログインのみ)。
     * sites/<siteId>/ をサーバ側で今回集合に置換 (削除同期は deleteMissing でサーバが担う)。
     */
    async _exportToHub(result, { dryRun = false } = {}) {
        const cfg = SyncConfigManager.load();
        const hub = cfg.hub || {};
        if (!hub.key || !hub.apiBase) {
            throw new Error('ログインしていません。設定の「アカウント」でログインしてください。');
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
        await this._recordPublishedAll(result.articles, now);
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
