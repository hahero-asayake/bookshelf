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
    async _prepare() {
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
        // store.load() 自体の失敗 (通信/認証/権限エラー) は「0件」と区別し、ここで throw して公開を中止する。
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
        // ogCache: 端末に控えた OGP の絵 (PublishOgpCache・#785)。入力が前と同じ記事は描かずに控えの PNG を og.png にする。
        // 控えが無い環境 (読み込まれていない等) は渡さない＝generator は今までどおり毎回描く。
        const ogCache = (typeof PublishOgpCache !== 'undefined') ? PublishOgpCache.shared() : undefined;
        // 記事の頁は v2 の印の形 (イシュー#966・名前を焼かない)。名前・自己紹介・アイコンはハブの管理画面が正本 (D1・#959)＝
        // 一覧のページ・帯・アイコン・profile は作らず送らない。自前 GitHub も同じ形 (印は空のまま・差し込む者がいない)。
        const buildOpts = { siteBaseUrl, target: pub.target, siteId, publishData, haltOnReadFailure: true, allowAdTagNone, ogCache, v2: true };
        return { pub, store, generator, allArticles, buildOpts, siteBaseUrl };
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

    // ===== 記事ごとの公開 (イシュー#896) =====
    // 記事は1本ずつ独立して送る: 記事 A の push で、push 済みの記事 B のページは送らない (B は前に送った内容のまま)。
    // 送るのは記事の頁と og.png だけ。一覧のページ・名前・アイコンはハブが持つ (イシュー#966・#1004)。

    /**
     * ハブの門で公開待ちに留まった時の知らせの字 (イシュー#973・決め1)。gate はハブの gateReasons の欠けている物。
     * 'username' を先に見る (URL が決まらないと名前があっても出ない)。どちらも無ければ null (知らせない)
     */
    static pushPendingMessage(gate) {
        const g = Array.isArray(gate) ? gate : [];
        if (g.includes('username')) return 'ユーザー名が未設定のため公開待ちです（設定の「アカウント」で決めます）。';
        if (g.includes('name')) return '名前が未設定のため公開待ちです（管理画面で名前を入力すると公開されます）。';
        return null;
    }

    /** push した記事が非公開のままの時の知らせの字 (イシュー#1086)。n は非公開のままの本数。まとめて push は bulk: true で本数を頭に付ける。0本なら null */
    static pushPrivateMessage(n, { bulk = false } = {}) {
        if (!(n > 0)) return null;
        return `${bulk ? `${n}件は` : ''}非公開のままです（管理画面で「公開する」を選ぶと公開されます）。`;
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

    /** 公開先ごとの送り口 (hub / github)。readIndex・send({ files, deletes, index, ownTag, message }) → { siteUrl, states?, gate? } */
    async _perArticleTarget(prep) {
        const { pub } = prep;
        if (pub.target === 'hub') {
            const hub = SyncConfigManager.load().hub || {};
            if (!hub.key || !hub.apiBase) throw new Error('ログインしていません。設定の「アカウント」でログインしてください。');
            const siteUrl = hub.bookshelfBase || hub.publicBase || '';
            const adapter = new HubStorageAdapter({ apiBase: hub.apiBase,
                getKey: () => SyncConfigManager.hubKeyOf(hub.uid), // 送っている間に別の人が入っても、その人の鍵では送らない (イシュー#1208)
                onUnauthorized: (key) => SyncConfigManager.noteRejectedKey(key) });
            return {
                target: 'hub', siteUrl,
                readIndex: () => adapter.readPublishFile('index.html'),
                send: async ({ files, deletes, index, ownTag }) => {
                    // deleteMissing=false: 送らない記事のページは公開先に残す。消すのは deletes で名指しした記事だけ
                    const resp = await adapter.publishSite(files, false, ownTag || '', index, null, { deletes });
                    if (typeof HubAuth !== 'undefined') { try { await HubAuth.refreshUsage(); } catch (_) {} }
                    // push の道 (イシュー#973): ハブの門の結果 (states＝publicId ごとの公開の状態・gate＝欠けている物) も返す
                    return { siteUrl: (resp && resp.siteUrl) || siteUrl, states: (resp && resp.states) || null, gate: (resp && Array.isArray(resp.gate)) ? resp.gate : null };
                }
            };
        }
        if (!pub.token) throw new Error('公開には、設定の「同期」での GitHub 接続が必要です。');
        if (!pub.owner) throw new Error('公開先のアカウントが特定できません。GitHub に接続し直してください。');
        if (!pub.repo) throw new Error('公開先リポジトリが未設定です。「送り先」で選んでください（public のみ）。');
        if (typeof this.app._ensureFreshGitHubToken === 'function') {
            try { await this.app._ensureFreshGitHubToken({ forPublish: true }); } catch (_) {}
            pub.token = (SyncConfigManager.load().github || {}).token || pub.token;
        }
        const siteUrl = this._pagesSiteUrl(pub.owner, pub.repo);
        const publishAdapter = new GitHubAdapter({ owner: pub.owner, repo: pub.repo, branch: pub.branch, basePath: '', token: pub.token });
        return {
            target: `${pub.owner}/${pub.repo}@${pub.branch}`, siteUrl,
            readIndex: () => publishAdapter.readText('index.html'),
            // 公開先の直下の一覧 index.html とアイコン (avatar-<8桁>.png)。前に置いた物を消すため (イシュー#966)。読めない時は [] (消さずに続ける)
            listTopPage: async () => {
                try { return (await publishAdapter.listFiles('')).filter(p => BookshelfExporter._isTopPagePath(p)); } catch (_) { return []; }
            },
            send: async ({ files, deletes, deletePaths, message }) => {
                publishAdapter.beginBatch(); // 1 commit
                for (const f of files) publishAdapter.addBatchEntry(f.path, f.content, f.encoding);
                for (const p of (deletePaths || [])) publishAdapter.addBatchDelete(p);
                try {
                    const commitPublish = () => publishAdapter.commitBatch(message);
                    await (this.app.storage ? this.app.storage.serialWrite(commitPublish) : commitPublish());
                } catch (err) {
                    if (window.StorageAdapter ? StorageAdapter.isRemoteConflict(err) : (err && err.name === 'GitHubConflictError')) {
                        throw new Error('送信の途中で、公開先のリポジトリが更新されました。リロードしてやり直してください。');
                    }
                    if (err && /get ref|404/i.test(String(err.message || ''))) {
                        throw new Error('公開先リポジトリが空（初期コミットなし）です。GitHub で「Add a README file」にチェックして初期化してから、もう一度送信してください。');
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

    async _savePublishedQuiet(store, data) {
        try { await store.savePublished(data); return true; }
        catch (e) { console.warn('[publish] 公開した記事の控えを書けない (公開自体は成功):', e); return false; }
    }

    /**
     * 記事の公開 (イシュー#896)。ids の記事だけを組んで送る。他の公開中の記事のページは送らない。
     * 送る物: 対象の記事の <publicId>/index.html・og.png だけ。
     * @param {string[]} ids 記事 id
     */
    async publishArticles(ids, { dryRun = false } = {}) {
        const want = new Set((ids || []).map(String));
        const prep = await this._prepare();
        const { store, generator } = prep;
        const targets = prep.allArticles.filter(a => want.has(String(a.id)) && a.published);
        if (!targets.length) throw new Error('送信する記事がありません。');
        await this._ensurePublicIds(store, targets);
        const to = await this._perArticleTarget(prep);
        const seed = await this._loadOrSeedPublished(prep, to);
        const now = Date.now();
        const items = { ...seed.data.items };
        for (const a of targets) {
            const prev = items[a.id];
            items[a.id] = { publicId: a.publicId, title: a.title || '', builtAt: now, publishedAt: (prev && prev.publishedAt) || a.lastBuiltAt || now };
        }
        const result = await generator.build(targets, { ...prep.buildOpts, ogImage: true });
        if (result.articles.length < targets.length) {
            const detail = result.errors.length > 0 ? result.errors.join(' / ') : '各記事のブロック内容を確認してください。';
            throw new Error(`送信できない記事があります。${detail}`);
        }
        if (result.leak.length > 0) throw new Error(`公開記事に個人情報が混入している可能性があります: ${result.leak.join(', ')}`);
        const index = result.articles.map(a => ({
            publicId: a.publicId, title: a.title, description: a.description || '', tags: a.tags || [],
            coverUrl: a.coverUrl || '', publishedAt: (items[a.id] && items[a.id].publishedAt) || now, modifiedAt: a.updatedAt || now
        }));
        // 控えに一覧のカードの欄を残す (イシュー#909 B・公開した時の説明・タグ・絵の版)
        for (const a of result.articles) if (items[a.id]) items[a.id] = { ...items[a.id], ...BookshelfExporter._cardFieldsFromBuilt(a) };
        // 自前 GitHub (イシュー#966): 前に置いた一覧 index.html とアイコンは同じ 1 commit で消す。知らせは控えの印 ghTopRemovedAt が無い時の1回だけ (result.topPageRemoved)
        const files = result.files;
        let deletePaths = [];
        let topPageRemoved = false;
        const marks = seed.data.ghTopRemovedAt ? { ghTopRemovedAt: seed.data.ghTopRemovedAt } : {};
        if (to.listTopPage) {
            deletePaths = await to.listTopPage();
            if (deletePaths.length && !marks.ghTopRemovedAt) { topPageRemoved = true; marks.ghTopRemovedAt = now; }
        }
        if (dryRun) return { dryRun: true, target: to.target, articles: result.articles, writeEntries: files.map(f => f.path), deleteEntries: deletePaths, leak: result.leak, siteUrl: to.siteUrl, errors: result.errors, seed };
        const sent = await to.send({ files, deletes: [], deletePaths, index, ownTag: result.ownTag, message: `chore(bookshelf): publish ${result.articles.length} article(s)` });
        const url = sent.siteUrl;
        // ハブの門で公開待ちに留まった記事 (イシュー#973・決め1): 名前が未設定等。知らせは呼び手 (_runPublishExport) が1回出す
        const pendingIds = sent.states ? result.articles.filter(a => sent.states[a.publicId] === 'pending').map(a => a.id) : [];
        // 非公開のままの記事 (イシュー#1086): 管理画面で非公開にした・「push 時に自動で公開」を切っている。push しても公開されない
        const privateIds = sent.states ? result.articles.filter(a => sent.states[a.publicId] === 'private').map(a => a.id) : [];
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
            ...(privateIds.length ? { privateIds } : {}),
            ...(sent.states ? { states: sent.states, missing: sent.gate } : {}), // 送った記事の公開の状態 (publicId → 状態) と足りない物 (イシュー#1137)
            ...(seed.seeded ? { seeded: seed.seedSource, seedStale: seed.seedStale } : {})
        };
    }

    /**
     * 公開先から記事を消す (イシュー#896)。push 済みの記事を削除する時に使う (取り消しの操作は無い・#1004)。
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
        const result = await generator.build([], { ...prep.buildOpts, ogImage: false }); // 送る頁は無い (ownTag だけを使う)
        const files = result.files;
        let deletePaths = [];
        if (to.listUnder) for (const pid of removed) deletePaths.push(...await to.listUnder(pid));
        deletePaths = deletePaths.filter(p => p !== 'README.md');
        if (dryRun) return { dryRun: true, target: to.target, writeEntries: files.map(f => f.path), deleteEntries: to.listUnder ? deletePaths : removed, siteUrl: to.siteUrl, seed };
        const { siteUrl: url } = await to.send({ files, deletes: removed, deletePaths, index: null, ownTag: result.ownTag, message: `chore(bookshelf): unpublish ${removed.length} article(s)` });
        const publishedSaved = await this._savePublishedQuiet(store, { v: 1, items });
        return { unpublished: removed.length, removed, siteUrl: url, publicUrl: url, publishedSaved, files: files.map(f => f.path), ...(seed.seeded ? { seeded: seed.seedSource, seedStale: seed.seedStale } : {}) };
    }

    /** 公開先の直下の一覧 index.html とアイコン avatar-<8桁>.png か (イシュー#966・自前 GitHub で消す物) */
    static _isTopPagePath(path) {
        return path === 'index.html' || /^avatar-[0-9a-f]{8}\.png$/.test(String(path || ''));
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
