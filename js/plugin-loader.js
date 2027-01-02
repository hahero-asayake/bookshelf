// BookshelfPluginLoader
//
// 同期フォルダ内の plugins/ をスキャンし、有効なプラグインを動的に読み込む。
// GitHub の repo URL からのインストールにも対応。
//
// プラグイン構造:
//   plugins/<id>/
//     manifest.json    { id, name, version, files: ["index.js"], dependencies: [], publishable, description }
//     index.js         export function activate(api, manifest) { ... }
//     data/            プラグイン固有の任意ファイル
//
// 読み込み判定（オプトアウト方式）:
//   インストール済みは原則すべて自動有効化
//   userData.settings.disabledPlugins に含まれる id だけ無効化
//   userData._storage.main.appliedPlugins → 全本棚共通で適用（無効化されていれば除外）

class BookshelfPluginLoader {
    // 標準機能 (ADR-059・2026-08-14 ハヘロ確定の5個に、イシュー#830 でホームのウィジェットのまとめを足した)。
    // 初回シード + 起動時の欠損復元で「削除不可」を「消しても戻る」で達成する。UI からの削除操作は出さず、
    // 無効化 (disabledPlugins) のみ許す。標準を足す時はこの配列に id を足すだけ (テストもここから読む)。
    static STANDARD_PLUGIN_IDS = ['author-grouping', 'dark-theme', 'highlights-builtin', 'series-grouping', 'memo-templates', 'widget-pack', 'smart-shelves', 'article-colors'];

    constructor(app) {
        this.app = app;
        this.loaded = new Map();        // id → { manifest, deactivate, module }
        this.failedToLoad = new Map();  // id → error message
        // id → { kind: 'network'|'missing'|'deps'|'broken', deps? }。読み込めなかった理由の種類 (画面の字はプラグイン1件のページが決める・イシュー#1165)
        this.failReasons = new Map();
        this._installed = null;         // キャッシュ（listInstalledPlugins）
    }

    /**
     * プラグイン ID から manifest を取り出す helper (plugin-api からアクセスされる)
     * @returns {object|null} manifest or null
     */
    getManifest(id) {
        const rec = this.loaded.get(id);
        return rec ? rec.manifest : null;
    }

    /**
     * Proxy-like: loader.manifests[id] で manifest を取得できるようにする
     * (plugin-api 側が `this.pluginLoader.manifests[pluginId]` を期待しているため)
     */
    get manifests() {
        const map = {};
        for (const [id, rec] of this.loaded) {
            if (rec && rec.manifest) map[id] = rec.manifest;
        }
        return map;
    }

    // ===== インストール済みプラグインを列挙 =====
    async listInstalledPlugins({ refresh = false } = {}) {
        if (!refresh && this._installed) return this._installed;
        if (!this._isReady()) return [];
        let pluginIds;
        try {
            pluginIds = await this.app.storage.listDirs('plugins');
            this.lastListFailed = false;
        } catch (e) {
            console.warn('[pluginLoader] plugins ディレクトリ列挙失敗:', e);
            // 読めなかった印。起動の後半は、次に読込が通った時にもう1回流す (bookshelf.js _runStartupTail・イシュー#677)
            this.lastListFailed = true;
            return (this._installed = []);
        }
        // manifest.json を並列読み込み (逐次 await だと同期先が GitHub のとき特に遅い)。
        // 読めなかった (通信・壊れた JSON) id は unreadableIds に控える。一覧からは落とすが、
        // 起動の種はこれを「欠けている」と見なしてはいけない＝在る index.js を配布の版で上書きしてしまう (イシュー#809 F16)。
        const unreadable = new Set();
        const results = await Promise.all(pluginIds.map(async (id) => {
            try {
                const manifest = await this.app.storage.readJSON(`plugins/${id}/manifest.json`);
                return manifest ? { id, manifest } : null;
            } catch (e) {
                console.warn(`[pluginLoader] "${id}" の manifest.json 読み込み失敗:`, e);
                unreadable.add(id);
                return null;
            }
        }));
        this.unreadableIds = unreadable;
        this._installed = results.filter(Boolean);
        return this._installed;
    }

    _isReady() {
        return typeof this.app._isSyncReady === 'function' && this.app._isSyncReady();
    }

    // ===== 有効なプラグインを起動（オプトアウト: disabledPlugins に無いものを全部有効化） =====
    async loadEnabledPlugins() {
        if (!window.bookshelfAPI) {
            console.warn('[pluginLoader] bookshelfAPI が未生成、スキップ');
            return [];
        }
        const settings = (this.app.userData && this.app.userData.settings) || {};
        const disabledIds = new Set(settings.disabledPlugins || []);

        const installed = await this.listInstalledPlugins({ refresh: true });
        if (installed.length === 0) return [];
        const enabled = installed.filter(p => !disabledIds.has(p.manifest.id || p.id));

        // 依存関係チェック
        const enabledSet = new Set(enabled.map(p => p.manifest.id || p.id));
        const ok = [];
        for (const p of enabled) {
            // 既に有効なもの (起動の後半を読込が通った後に流した時に、設定から入れて有効にしてあったもの) は2回 activate しない (イシュー#677)
            if (this.loaded.has(p.id)) continue;
            const deps = p.manifest.dependencies || [];
            const missing = deps.filter(d => !enabledSet.has(d));
            if (missing.length > 0) {
                const msg = `依存プラグイン不足: ${missing.join(', ')}`;
                console.warn(`[pluginLoader] ${p.id} スキップ: ${msg}`);
                this.failedToLoad.set(p.id, msg);
                this.failReasons.set(p.id, { kind: 'deps', deps: missing });
                continue;
            }
            ok.push(p);
        }

        // index.js を全プラグイン分まとめて並列読み込み (I/O を同時化 → 体感速度を改善)。
        if (typeof this.onProgress === 'function') {
            try { this.onProgress(0, ok.length); } catch (_) {}
        }
        const sources = await Promise.all(ok.map(async (p) => ({
            p,
            src: await this._readPluginFile(p.id, 'index.js')
        })));
        // 読んだ index.js を控える。起動の後半の更新の判定 (getStandardUpdateStatus) が保存先を読み直さずに使う (イシュー#815)
        this._readIndexCache = new Map(sources.filter(x => typeof x.src === 'string').map(x => [x.p.id, x.src]));
        // activate は登録順を保つため逐次実行 (依存プラグインが先に登録される必要があるため)。
        let done = 0;
        for (const { p, src } of sources) {
            await this._activatePlugin(p, src);
            done++;
            if (typeof this.onProgress === 'function') {
                try { this.onProgress(done, sources.length); } catch (_) {}
            }
        }
        return ok;
    }

    // ===== 標準機能 (STANDARD_PLUGIN_IDS) の初回シード・欠損復元 (ADR-059) =====
    // plugins-sample/<id>/ (リポジトリ同梱・本番配信にもそのまま含まれる静的ファイル) から
    // 同期先 plugins/<id>/ へ「欠けていれば書く」。初回起動 (plugins/ が空) も
    // 2回目以降の起動 (一部欠損) も同じ処理で扱う＝別実装は持たない。
    // disabledPlugins (無効化) は尊重して対象から除外する。在るファイルには一切触らない (非破壊)。
    // 配布時ハッシュを plugins/<id>/.seed に記録する (更新の判定 getStandardUpdateStatus が「書き換えたか」を見分けるため・イシュー#815)。
    async ensureStandardPlugins() {
        if (!this._isReady()) return;
        const settings = (this.app.userData && this.app.userData.settings) || {};
        const disabledIds = new Set(settings.disabledPlugins || []);

        let installed;
        try {
            installed = await this.listInstalledPlugins({ refresh: true });
        } catch (e) {
            console.warn('[pluginLoader] 標準機能シード: インストール済み一覧の取得に失敗:', e);
            return;
        }
        const installedIds = new Set(installed.map(p => p.manifest.id || p.id));
        // manifest が読めなかった id は「在るが読めない」＝書き戻さない (利用者の index.js を守る・イシュー#809 F16)
        const unreadableIds = this.unreadableIds || new Set();
        const missing = BookshelfPluginLoader.STANDARD_PLUGIN_IDS.filter(
            id => !installedIds.has(id) && !disabledIds.has(id) && !unreadableIds.has(id)
        );
        if (missing.length === 0) return;

        // id ごとに1まとまり (index.js・.seed・manifest.json)。1個の書き込みが落ちても残りの標準は入る (イシュー#812・storage.syncGroups)。
        // manifest.json は最後＝途中で切れた物を「入っている」と読まず、次の起動で入れ直す (イシュー#1208)
        const groups = [];
        for (const id of missing) {
            try {
                const [manifestText, indexText] = await Promise.all([
                    this._fetchSeedFile(id, 'manifest.json'),
                    this._fetchSeedFile(id, 'index.js')
                ]);
                const seed = await BookshelfPluginLoader._buildSeedText(manifestText, indexText);
                groups.push({ key: id, entries: [
                    { op: 'put', path: `plugins/${id}/index.js`, data: indexText, kind: 'text' },
                    { op: 'put', path: `plugins/${id}/.seed`, data: seed, kind: 'text' },
                    { op: 'put', path: `plugins/${id}/manifest.json`, data: manifestText, kind: 'text' }
                ], files: { 'index.js': indexText, '.seed': seed, 'manifest.json': manifestText } });
            } catch (e) {
                console.warn(`[pluginLoader] 標準機能 "${id}" のシード取得に失敗:`, e);
            }
        }
        if (groups.length === 0) return;

        let res;
        try {
            res = this.app.syncMethod === 'local' ? await this._seedToFolder(groups)
                : await this.app.storage.syncGroups(groups, { message: 'chore(plugin): seed standard plugins' });
        } catch (e) {
            // 流し直さない失敗 (衝突・認証・通信が無い等) とまとまりが1つの時は、今と同じく全部が入らない
            console.warn('[pluginLoader] 標準機能シードの書き込みに失敗:', e);
            return;
        }
        // 見せ方は console.warn だけ (今と同じ)。入らなかった id は次の起動で補う
        for (const f of res.failed) console.warn(`[pluginLoader] 標準機能シードの書き込みに失敗: "${f.key}"`, f.error);
        if (res.ok.length > 0) this._installed = null; // キャッシュ無効化 → 直後の listInstalledPlugins/loadEnabledPlugins が新規分を拾う
    }

    // フォルダは1つずつ書くので、拡張を足す時と同じ口で、id ごとに全部か0かにする (イシュー#1208)。書けないまま残った空の manifest.json は
    // 「在るが読めない」と読まれ、次の起動でも入れ直されないため
    async _seedToFolder(groups) {
        const res = { ok: [], failed: [] };
        for (const { key, files } of groups) {
            try { await this._writePluginFiles(key, files, 'chore(plugin): seed standard plugins'); res.ok.push(key); }
            catch (error) { res.failed.push({ key, error }); }
        }
        return res;
    }

    // ===== 標準機能の更新の判定・受け入れ (イシュー#815・07 L563「標準も明示同意」) =====
    // .seed の本文 ({version, files:{'manifest.json':'sha256:…','index.js':'sha256:…'}})。種と受け入れの両方がこれを使う
    static async _buildSeedText(manifestText, indexText) {
        const [manifestHash, indexHash] = await Promise.all([_sha256Hex(manifestText), _sha256Hex(indexText)]);
        let version = '';
        try { version = JSON.parse(manifestText).version || ''; } catch (_) {}
        return JSON.stringify({
            version,
            files: {
                'manifest.json': `sha256:${manifestHash}`,
                'index.js': `sha256:${indexHash}`
            }
        }, null, 2);
    }

    // 保存先から1ファイル読む。無い→null／読めない・未接続→例外 (_readPluginFile と違い失敗を飲まない＝読めない物を「更新あり」にしない)
    async _readStoreText(path) {
        if (!this._isReady()) throw new Error('保存先が未接続です');
        return await this.app.storage.readText(path);
    }

    // 標準機能 (STANDARD_PLUGIN_IDS) のうち保存先に在る物ごとに、配布 (plugins-sample) と現物を sha256 で比べる。
    // version の数字では判定しない (配布は 0.2.0 のまま中身が変わっている)。
    // 説明の字と版の番号だけの違いは「更新あり」にしない (画面は配布の字を出すので、更新しなくても新しい字が見える・イシュー#1165)。無効 (disabledPlugins) の標準も対象。
    // 返り: [{ id, hasUpdate, edited, newVersion }]。newVersion＝配布の版の番号 (読めなければ '')。edited＝.seed が在り現物と同じ→false／違う→true／.seed が無い・読めない形→'unknown'。
    // 読めない・未接続・配布の取得の失敗はその id を入れない (console.warn)。標準でない物は対象外 (コアは名指ししない)。
    // 結果は this.standardUpdates に控える (設定の入口の件数・一覧の印が読む)。
    async getStandardUpdateStatus({ useReadCache = false } = {}) {
        if (!this._isReady()) return (this.standardUpdates = []);
        const installed = await this.listInstalledPlugins();
        const installedIds = new Set(installed.map(p => p.manifest.id || p.id));
        const ids = BookshelfPluginLoader.STANDARD_PLUGIN_IDS.filter(id => installedIds.has(id));
        const cache = (useReadCache && this._readIndexCache) || new Map();
        const results = await Promise.all(ids.map(async (id) => {
            try {
                const [distManifest, distIndex, curManifest, curIndex, seedText] = await Promise.all([
                    this._fetchSeedFile(id, 'manifest.json'),
                    this._fetchSeedFile(id, 'index.js'),
                    this._readStoreText(`plugins/${id}/manifest.json`),
                    cache.has(id) ? cache.get(id) : this._readStoreText(`plugins/${id}/index.js`),
                    this._readStoreText(`plugins/${id}/.seed`)
                ]);
                if (curManifest == null || curIndex == null) {
                    console.warn(`[pluginLoader] 標準機能 "${id}" の更新の判定: 保存先の manifest.json か index.js が無い`);
                    return null;
                }
                const [dM, dI, cM, cI] = await Promise.all([distManifest, distIndex, curManifest, curIndex].map(_sha256Hex));
                this._rememberDistManifest(id, distManifest);
                const hasUpdate = dI !== cI || (dM !== cM && !_sameExceptTexts(distManifest, curManifest));
                let edited = 'unknown';
                if (seedText != null) {
                    try {
                        const f = (JSON.parse(seedText) || {}).files || {};
                        const sM = f['manifest.json'], sI = f['index.js'];
                        if (typeof sM === 'string' && typeof sI === 'string') {
                            edited = !(sM === `sha256:${cM}` && sI === `sha256:${cI}`);
                        }
                    } catch (_) { /* 壊れた .seed は分からない扱い */ }
                }
                let newVersion = '';
                try { newVersion = String(JSON.parse(distManifest).version || ''); } catch (_) { /* 版の番号が読めない時は出さない */ }
                return { id, hasUpdate, edited, newVersion };
            } catch (e) {
                console.warn(`[pluginLoader] 標準機能 "${id}" の更新の判定に失敗:`, e);
                return null;
            }
        }));
        return (this.standardUpdates = results.filter(Boolean));
    }

    // 更新の件数 (控えの中で hasUpdate の物)。控えが無ければ 0
    getStandardUpdateCount() {
        return (this.standardUpdates || []).filter(r => r.hasUpdate).length;
    }

    // 標準機能 id を配布の版で置き換える。manifest.json・index.js・新しい .seed を1まとまりで書く。plugins/<id>/data/ には触らない。
    // 動いている版は、有効・無効の切り替え (settings.js togglePlugin) と同じ道 (unloadPlugin → listInstalledPlugins → _loadPlugin) で差し替える。
    // disabledPlugins は変えない (無効の物は書くだけ)。失敗は例外で返す (呼び出し側が保存の失敗の出し方で見せる)。
    async acceptStandardUpdate(id) {
        if (!BookshelfPluginLoader.STANDARD_PLUGIN_IDS.includes(id)) throw new Error(`公式のプラグインではありません: ${id}`);
        if (!this._isReady()) throw new Error('保存先が未接続です');
        const [manifestText, indexText] = await Promise.all([
            this._fetchSeedFile(id, 'manifest.json'),
            this._fetchSeedFile(id, 'index.js')
        ]);
        const seed = await BookshelfPluginLoader._buildSeedText(manifestText, indexText);
        await this._writePluginFiles(id, { 'index.js': indexText, '.seed': seed, 'manifest.json': manifestText },
            `chore(plugin): update standard plugin ${id}`);
        this._installed = null;
        if (this._readIndexCache) this._readIndexCache.set(id, indexText);
        if (Array.isArray(this.standardUpdates)) {
            this.standardUpdates = this.standardUpdates.map(r => r.id === id ? { id, hasUpdate: false, edited: false } : r);
        }
        if (this.loaded.has(id)) {
            await this.unloadPlugin(id);
            const installed = await this.listInstalledPlugins({ refresh: true });
            const target = installed.find(p => p.id === id);
            if (target) await this._loadPlugin(target);
        }
    }

    // 拡張のファイル (名前 → 字) を、全部書くか、1つも変えないかにする (イシュー#1208)。拡張を足す時と公式の更新は、必ずここで書く。
    // Asayake アカウントと GitHub は、まとめ保存が1回で全部か0か。フォルダは1つずつ書くので、失敗したら前の中身へ戻す。
    // manifest.json を最後に書く＝途中でページを閉じても、初めて足す拡張は一覧に出ず、前から在る拡張は前の manifest のまま。
    // 失敗は、書けなかった時の例外をそのまま投げる
    async _writePluginFiles(id, files, message) {
        const storage = this.app.storage;
        const entries = Object.entries(files)
            .sort(([a], [b]) => (a === 'manifest.json') - (b === 'manifest.json'))
            .map(([name, data]) => ({ op: 'put', path: `plugins/${id}/${name}`, data, kind: 'text' }));
        if (this.app.syncMethod === 'hub' || this.app.syncMethod === 'github') {
            await storage.syncBatch(entries, { message });
            return;
        }
        const before = new Map();
        for (const { path } of entries) before.set(path, await storage.readText(path));
        try {
            await storage.syncBatch(entries, { message });
        } catch (e) {
            try { await this._restorePluginFiles(entries, before); }
            catch (err) { console.error(`[pluginLoader] ${id} を前の中身へ戻せませんでした:`, err); }
            throw e;
        }
    }

    // フォルダで書けなかった後に、前の中身へ戻す。先に新しく作った分を消す (空きを増やしてから書き戻す)。
    // 今の中身を見て、自分が書いた物だけに触る (書く前に止まった時は何もしない・他の場所で変わった物は上書きしない)。
    // 消すのも書くのもアダプタの口を通す (控えとずれると、次の保存が「他の場所で変わった」と止まる)
    async _restorePluginFiles(entries, before) {
        const storage = this.app.storage;
        await storage.serialWrite(async () => {
            const now = new Map();
            for (const { path } of entries) now.set(path, await storage.adapter.readText(path, { peek: true }));
            for (const { path, data } of entries) {
                if (before.get(path) === null && (now.get(path) === data || now.get(path) === '')) await storage.adapter.deleteFile(path);
            }
            for (const { path, data } of entries) {
                const text = before.get(path);
                if (text === null || now.get(path) === text || (now.get(path) !== data && now.get(path) !== '')) continue;
                try { await storage.adapter.writeText(path, text); }
                catch (_) { // 書き戻す空きも無い: 新しい中身を消して空けてから、もう1回書く
                    await storage.adapter.deleteFile(path);
                    await storage.adapter.writeText(path, text);
                }
            }
        });
    }

    // 公式のプラグイン (STANDARD_PLUGIN_IDS) の配布の manifest。画面の説明の字はこれを出す (イシュー#1165)。
    // 公式でない・読めない時は null (呼び出し側は保存先に入っている manifest の字を出す)。読めた物だけ控える
    async getDistManifest(id) {
        if (!BookshelfPluginLoader.STANDARD_PLUGIN_IDS.includes(id)) return null;
        if (!this._distManifests?.has(id)) {
            try { this._rememberDistManifest(id, await this._fetchSeedFile(id, 'manifest.json')); }
            catch (e) { console.warn(`[pluginLoader] 公式のプラグイン "${id}" の説明を読めませんでした:`, e); }
        }
        return this._distManifests?.get(id) || null;
    }

    _rememberDistManifest(id, text) {
        try { (this._distManifests ||= new Map()).set(id, JSON.parse(text)); } catch (_) { /* 壊れた配布は控えない */ }
    }

    async _fetchSeedFile(id, filename) {
        const r = await fetch(`plugins-sample/${id}/${filename}`);
        if (!r.ok) throw new Error(`plugins-sample/${id}/${filename} を読めませんでした（HTTP ${r.status}）`);
        return await r.text();
    }

    // 単体読み込み (installFromGitHub から使用)。読み込み + activate。
    async _loadPlugin({ id, manifest }) {
        // 同じ id が動いていれば先に止める。止めずに読むと古い版の deactivate が失われ、
        // コマンド等の登録が古い版のまま残り、イベントも二つの版が受けてしまう
        if (this.loaded.has(id)) await this.unloadPlugin(id);
        const indexJs = await this._readPluginFile(id, 'index.js');
        await this._activatePlugin({ id, manifest }, indexJs);
    }

    // 読み込み済みソースを import + activate する (読み込みは呼び出し側が並列化できる)。
    async _activatePlugin({ id, manifest }, indexJs) {
        try {
            if (indexJs === null) throw new Error('index.js が見つかりません');
            // 拡張が端末に置く控えを、別の人に決まる時によけられるように、動かす前に id を覚える (イシュー#1166)
            window.DeviceKeys?.rememberPlugin(id);
            const blob = new Blob([indexJs], { type: 'application/javascript' });
            const url = URL.createObjectURL(blob);
            let mod, deactivate;
            try {
                mod = await import(url);
                const activate = mod.activate || mod.default;
                if (typeof activate === 'function') {
                    // スコープ付き API を渡す（unloadPlugin で一括解除可能にする）
                    const scopedApi = window.bookshelfAPI.forPlugin(id);
                    // 起動の頭で先に当てた見た目を、動かすのと同時に本物へ渡す (イシュー#1213)
                    const run = () => activate(scopedApi, manifest);
                    const result = await (window.BootLook ? window.BootLook.handOver(id, run) : run());
                    deactivate = (result && typeof result.deactivate === 'function')
                        ? result.deactivate
                        : (typeof mod.deactivate === 'function' ? mod.deactivate : null);
                } else {
                    console.warn(`[pluginLoader] ${id} に activate / default export がありません`);
                }
            } finally {
                URL.revokeObjectURL(url);
            }
            this.loaded.set(id, { manifest, deactivate, module: mod });
            this.failedToLoad.delete(id);
            this.failReasons.delete(id);
            window.BootLook?.note(id, manifest); // 次に開いた時のために、今の見た目を控える (イシュー#1213)
            console.log(`[pluginLoader] ${id} v${manifest.version || '?'} 読み込み完了`);
        } catch (e) {
            console.error(`[pluginLoader] ${id} 読み込み失敗:`, e);
            this.failedToLoad.set(id, e.message || String(e));
            this.failReasons.set(id, { kind: indexJs !== null ? 'broken' : (this._readFailed && this._readFailed.has(id) ? 'network' : 'missing') });
        }
    }

    /**
     * プラグインを即時アンロード。
     * - プラグイン自前の deactivate を呼ぶ（あれば）
     * - scopedApi 経由で登録された UI ボタン / イベントハンドラ / エクスポート変換を一括解除
     * - this.loaded から除外
     * - 設定からは外さない（呼び出し側が settings.enabledPlugins を更新する）
     */
    async unloadPlugin(id) {
        window.BootLook?.forget(id); // 読めずに動いていない物を切った時も、控えを消す (イシュー#1213)
        const entry = this.loaded.get(id);
        if (!entry) return false;
        if (typeof entry.deactivate === 'function') {
            try { await entry.deactivate(); }
            catch (e) { console.error(`[pluginLoader] ${id} deactivate 失敗:`, e); }
        }
        if (window.bookshelfAPI && typeof window.bookshelfAPI.unregisterPlugin === 'function') {
            window.bookshelfAPI.unregisterPlugin(id);
        }
        this.loaded.delete(id);
        console.log(`[pluginLoader] ${id} アンロード完了`);
        return true;
    }

    async _readPluginFile(id, filename) {
        if (!this._isReady()) return null;
        if (!this._readFailed) this._readFailed = new Set(); // 読めなかった (無いのではない) id
        try {
            const text = await this.app.storage.readText(`plugins/${id}/${filename}`);
            this._readFailed.delete(id);
            return text;
        } catch {
            this._readFailed.add(id);
            return null;
        }
    }

    // ===== GitHub からインストール =====
    // 受け付ける repo URL 例:
    //   https://github.com/owner/repo                          → main / ルート
    //   https://github.com/owner/repo/tree/branch              → branch / ルート
    //   https://github.com/owner/repo/tree/branch/sub/path     → branch / sub/path
    // opts.sha / opts.path: マーケット導入の SHA ピン + サブパス指定 (ADR-040)。
    // opts.skipConfirm: マーケット UI が自前で確認済みのとき confirm を省く (ワンタップ導入)。
    async installFromGitHub(repoUrl, opts = {}) {
        const raw = this._toRawGitHubBase(repoUrl, opts);
        if (!raw) throw new Error('GitHub の repo の URL ではありません');

        let manifest;
        try {
            const r = await fetch(raw + 'manifest.json');
            if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
            manifest = await r.json();
        } catch (e) {
            throw new Error(`manifest.json を読めませんでした（${e.message}）`);
        }
        if (!manifest.id) throw new Error('manifest.json に "id" がありません');

        const confirmMsg =
            `プラグインを追加しますか？\n\n` +
            `外部のコードが動くため、信頼できる配布元の物だけを追加します。\n\n` +
            `id: ${manifest.id}\n` +
            `name: ${manifest.name || '(未指定)'}\n` +
            `version: ${manifest.version || '(未指定)'}\n\n` +
            `${manifest.description || ''}`;
        if (!opts.skipConfirm && !(await window.confirmDialog({ message: confirmMsg, danger: true, okLabel: '追加する' }))) return null;

        if (!this._isReady()) throw new Error('保存先が未接続です');

        // 配布元から全部読んでから、まとめて書く
        const files = {};
        for (const f of ['manifest.json', ...(manifest.files || ['index.js'])]) {
            const r = await fetch(raw + f);
            if (!r.ok) throw new Error(`${f} を読めませんでした（HTTP ${r.status}）`);
            files[f] = await r.text();
        }
        try {
            await this._writePluginFiles(manifest.id, files, `feat(plugin): install ${manifest.id}${manifest.version ? ' v' + manifest.version : ''}`);
        } catch (e) {
            console.error(`[pluginLoader] ${manifest.id} の書き込みに失敗:`, e);
            throw Object.assign(new Error(window.SyncFailure.writeReason(e, this.app.syncMethod)), { name: 'PluginWriteError' });
        }

        // オプトアウト方式: 新規インストール時に disabledPlugins から除外して即時有効化
        if (!this.app.userData.settings) this.app.userData.settings = {};
        if (Array.isArray(this.app.userData.settings.disabledPlugins)) {
            this.app.userData.settings.disabledPlugins =
                this.app.userData.settings.disabledPlugins.filter(id => id !== manifest.id);
        }
        await this.app.saveUserData();

        // キャッシュ無効化 → 即読み込み
        this._installed = null;
        await this._loadPlugin({ id: manifest.id, manifest });

        return manifest;
    }

    // opts.sha: ref を特定コミット SHA に固定 (マーケット導入の SHA ピン。ADR-040。
    //   「検証したコード = 取得するコード」を保証)。opts.path: repo 内サブパスを上書き
    //   (例 'plugins-sample/dark-theme')。いずれも省略時は repoUrl から解釈した branch/sub を使う。
    _toRawGitHubBase(repoUrl, opts = {}) {
        try {
            const u = new URL(repoUrl);
            if (u.hostname !== 'github.com') return null;
            const parts = u.pathname.split('/').filter(Boolean);
            if (parts.length < 2) return null;
            const owner = parts[0];
            const repo = parts[1].replace(/\.git$/, '');
            let branch = 'main';
            let subPath = '';
            if (parts[2] === 'tree' && parts[3]) {
                branch = parts[3];
                if (parts.length > 4) subPath = parts.slice(4).join('/') + '/';
            }
            if (opts.sha) branch = String(opts.sha);
            if (opts.path) subPath = String(opts.path).replace(/^\/+|\/+$/g, '') + '/';
            return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${subPath}`;
        } catch {
            return null;
        }
    }

    // ===== アンインストール =====
    async uninstall(pluginId) {
        if (!this._isReady()) throw new Error('保存先が未接続です');
        // 先に即時アンロードして UI / イベントハンドラを解除
        await this.unloadPlugin(pluginId);

        // plugins/<id>/ 配下の全ファイルを batch delete でまとめて消す (GitHub なら 1 commit)
        const pluginDir = `plugins/${pluginId}`;
        const filesToDelete = [];
        try {
            const files = await this.app.storage.listFiles(pluginDir);
            for (const f of files) filesToDelete.push(`${pluginDir}/${f}`);
        } catch (_) {}
        try {
            const subDirs = await this.app.storage.listDirs(pluginDir);
            for (const sub of subDirs) {
                try {
                    const subFiles = await this.app.storage.listFiles(`${pluginDir}/${sub}`);
                    for (const f of subFiles) filesToDelete.push(`${pluginDir}/${sub}/${f}`);
                } catch (_) {}
            }
        } catch (_) {}

        if (filesToDelete.length > 0) {
            const entries = filesToDelete.map(p => ({ op: 'delete', path: p }));
            await this.app.storage.syncBatch(entries, {
                message: `chore(plugin): uninstall ${pluginId}`
            });
        }

        const settings = this.app.userData?.settings || {};
        if (Array.isArray(settings.disabledPlugins)) {
            settings.disabledPlugins = settings.disabledPlugins.filter(id => id !== pluginId);
        }
        const main = this.app.userData?._storage?.main || {};
        if (Array.isArray(main.appliedPlugins)) {
            main.appliedPlugins = main.appliedPlugins.filter(id => id !== pluginId);
        }
        await this.app.saveUserData();
        this._installed = null;
    }
}

// 2つの manifest の本文が、画面の説明の字と版の番号を除いて同じか。読めない形なら false (違いとして扱う)
const TEXT_ONLY_FIELDS = ['description', 'about', 'whenOff', 'version'];
function _sameExceptTexts(a, b) {
    const canon = (v) => Array.isArray(v) ? v.map(canon)
        : v && typeof v === 'object' ? Object.keys(v).sort().map(k => [k, canon(v[k])]) : v;
    const rest = (text) => {
        const m = JSON.parse(text);
        for (const k of TEXT_ONLY_FIELDS) delete m[k];
        return JSON.stringify(canon(m));
    };
    try { return rest(a) === rest(b); } catch (_) { return false; }
}

// SHA-256 の16進ダイジェストを返す (ensureStandardPlugins の .seed ハッシュ記録用)
async function _sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

window.BookshelfPluginLoader = BookshelfPluginLoader;
