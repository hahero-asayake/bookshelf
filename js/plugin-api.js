// BookshelfPluginAPI
//
// プラグインから利用する公開 API。`window.bookshelfAPI` に注入される。
// 設計指針:
//   - app 本体の内部実装は隠蔽（メソッド経由でアクセス）
//   - イベントバスでフックポイントを提供
//   - 副作用のあるメソッドは内部で saveUserData / refreshUI まで面倒見る
//   - プラグインは plugins/<id>/index.js から bookshelfAPI を参照する想定
//
// イベント名一覧:
//   book:added       { book }
//   book:updated     { book, prev }       予約・今は発火しない (購読しても呼ばれない・イシュー#809)
//   book:removed     { asin, reason }         reason: 'deleted' | 'excluded' (除外は1冊ずつ・一括とも1冊ごと)。除外した本は
//                                             getBookshelves・getBookshelf・getBookshelfBySlug・getCurrentBookshelf の books からも消える (所属は残り、解除の book:added で戻る・#670)
//   books:changed    {}                       同期完了などで蔵書配列が差し替わった
//   bookshelf:created { meta }
//   bookshelf:updated { meta, prev }
//   bookshelf:removed { internalId }
//   note:updated     { asin, note }
//   export:before    { state }
//   export:after     { result }
//   sync:completed   {}
//   highlights:updated { importedAt?, stats?, reason }  Kindle のハイライトが変わった (reason: 'import' 取り込んだ | 'reload' 保存先から読み直した・イシュー#934)
//   ui:books-rendered      { view }           本一覧の描画完了 (view 系プラグイン用)
//   ui:book-detail-rendered { asin, book, container }  本詳細ペイン描画完了 (推奨)
//   ui:book-modal-opened   { asin }           [非推奨] ui:book-detail-rendered の別名
//
// 拡張レジストリ (forPlugin スコープ API):
//   registerCommand({ id, title, icon, keywords, run })  ⌘K パレットにコマンド追加
//   registerWidget({ id, label, icon, defaultSpan, allowedSizes, defaultLayout?, render })  ダッシュボードに widget 追加 (allowedSpans は互換)
//       defaultLayout { after?, span?, spanMobile?, config? } を渡すと「既定の並び」(並びを一度も保存していない人のホーム・
//       「最初の並びに戻す」) の after の直後 (無ければ末尾) に入る (加算スロット・イシュー#978)。既に並びを持つ人には足さない。
//       span (イシュー#986) はその部品の allowedSizes の列数のどれか (外れ・省略は defaultSpan)。
//       menuItems [{ id, label, icon?, onSelect({ host, config }) }] (イシュー#1000) はカードの「…」のメニューの本体の項目の前に
//       申告の順で出る (加算スロット・3つまで・id は ^[a-z0-9][a-z0-9_-]{0,31}$・label は1〜20字)。押すとメニューを閉じて
//       描き直した後の今のカードの host と行の config の写しを渡す。
//   widgetMenuAvailable(el) → boolean  el の1枚の「…」に自分の menuItems が出るか (イシュー#1000)。カードの外・自分のでない・
//       申告が無い・「…」が出ない形 (bookshelf.flag.homeLayoutOps='0'・編集モード中) は false。口の無い古い本体は関数が無い。
//   setWidgetConfig(el, partial) → Promise<boolean>  自分のウィジェットの置いた1枚 (行) の config に混ぜて保存・描き直さない (イシュー#986)
//   registerDetailSection({ id, render })  本詳細ペインにセクション追加 (render(host, book, ctx))
//   registerArticleLayout({ id, label, description?, icon? }) / registerArticleColor({ id, label, description?, swatch? })
//       記事エディタ「見た目」リストに項目を加算 (加算スロット・既存項目の置換/除去は不可)。
//       色は、本体が描ける id (PublishArticleStore.isKnownColor＝前に本体の選択肢だった12色) だけ選べる。名前と色見本は本体の物を使う (イシュー#1040)。
//       それ以外の色とレイアウトは一覧に出るが選べない (公開側の描画は未対応=07)
//   injectCSS(id, css) / removeCSS(id)     スコープ付き <style> 注入 (unload で自動除去)
//   registerBookFilter(fn) / registerExportTransform(fn)  蔵書フィルタ / エクスポート変換
//   registerActiveFilter({ isActive, reset?, label? })  「自分は今フィルタ中」をコアに申告 (空状態判定が参照)。
//       label (字か、字を返す関数) と reset の両方が在れば、効いている条件の帯に札を出す (イシュー#1127)
//   registerFilterItem({ id, label, options, match, defaultShown?, disabledReason?, onOpen? })  しぼり込みの項目を足す (加算スロット・#982)
//     → 戻り値 { id, refilter() }。データが変わったら refilter() を呼ぶ (その項目で絞っている時だけコアが当て直す)
//   getHighlightAsins()   Promise<Set<asin> | null>  ハイライトが1件以上在る本 (データが無い時 null・#982)
//   registerBookMemoTemplate({ id, label, build, forNew? })  長文メモの本文 (雛形) を返す (属性プロバイダ・イシュー#818/#819)
//       build(book) は本文の文字列を同期で返す。frontmatter はコアが持つ (返りに付いていても捨てる)。
//       forNew (省略時 true) の物だけを新しい長文メモに使う。pluginId → id の辞書順で、空でない本文を返した最初の1つ。
//       forNew に関わらず、全部の登録がアプリ内エディタの「テンプレート」の一覧に出て、選んで入れられる (#819)。
//       版の印 api.bookMemoTemplateApi (2 = forNew と一覧がある。無ければ #818 のコア) で新旧を見分ける。
//   registerSmartShelf({ id, label, icon?, match(book, note), sort?(a, b), emptyText?, description? }) / removeSmartShelf(id)
//       自動の本棚 (条件で中身が決まる本棚) を足す (加算スロット・match/sort は属性プロバイダの形・イシュー#942)。
//       返り { id, key:'~'+id } か null。本体のデータ (bookshelves.json) には書かない。手で足す・外す・並べ替える口は無い。
//       match は除外していない蔵書の1冊ずつに凍った写しで当たり、true の時だけ入れる (例外・真以外は入れない)。
//
// ハイライト (イシュー#934・コアのデータ private/highlights.json の読み取り):
//   getHighlights(asin)   Promise<{ title, author, items:[{text, note?, location?, page?, color?}], declared, limited, limitedNote, importedAt } | null>
//                         取り込んでいない・その本が無い→null／読めない・未接続→例外 (readPluginFile と同じ契約)
//   getHighlightsInfo()   Promise<{ importedAt, stats:{books,items,limitedBooks} } | null>
//
// 描画ヘルパー (イシュー#978):
//   renderMarkdown(text)   Markdown を HTML の文字列にする (長文メモを公開の記事にする時と同じ処理・生 HTML は
//                          エスケープ・リンクは http(s)/mailto だけ・単独の改行は <br>)。包みに class "md-body" を付けると
//                          長文メモのプレビューと同じ見た目になる。

// 面とファイル (イシュー#990):
//   openMarkdownEditor({ title, value, placeholder?, onChange?(text), onDone?(text), onClose?() })
//       → Promise<{ close(), getValue(), setValue(text) } | null>  長文メモと同じツールバー付きの全画面の面を開く。
//       完了・Esc・戻る＝onDone(text) を呼んで閉じる (false を返す・例外なら閉じない)。キャンセル＝変わっていれば確認の後
//       onChange(開いた時の本文) で戻して閉じる。同時に1つ (開いていれば null)・エディタを読めない時も null。
//       キーボードが出ている間は本文の欄がキーボードの上で終わる。プラグインが止められたら閉じる。
//       どの閉じ方でも閉じた後に onClose() を1回呼ぶ。
//   listPluginFiles(dir?)  → Promise<string[]>  plugins/<id>/data/<dir> の直下のファイル名。未接続・読めない→例外
//   deletePluginFile(rel)  → Promise<void>  plugins/<id>/data/<rel> を消す (書く時と同じ直列の道)。無いファイルは成功。
//                            .. 不可・未接続→例外

// 読み取りヘルパー (コア BookManager への薄いラッパ。ADR-043):
//   getAmazonUrl(bookOrAsin, affiliateId?)  Amazon 商品 URL (affiliateId 省略でユーザ設定を自動付与)
//   getProductImageUrl(bookOrAsin)          表紙画像 URL
//   effectiveAsin(bookOrAsin)               表示・リンク用の有効 ASIN (updatedAsin 優先)

class PluginEventBus {
    constructor() {
        this._handlers = new Map();
    }

    on(event, handler) {
        if (!this._handlers.has(event)) this._handlers.set(event, new Set());
        this._handlers.get(event).add(handler);
        return () => this.off(event, handler);
    }

    off(event, handler) {
        const set = this._handlers.get(event);
        if (set) set.delete(handler);
    }

    /** 聞いている数 (イシュー#934: 聞く物が0なら取込の結果に案内を出す) */
    listenerCount(event) {
        const set = this._handlers.get(event);
        return set ? set.size : 0;
    }

    emit(event, data) {
        const set = this._handlers.get(event);
        if (!set) return;
        for (const handler of set) {
            try {
                handler(data);
            } catch (e) {
                console.error(`[pluginAPI] event handler error for "${event}":`, e);
            }
        }
    }
}

class BookshelfPluginAPI {
    constructor(app) {
        this._app = app;
        this._bus = new PluginEventBus();
        this._uiButtons = []; // { id, where, label, onClick, element, _pluginId }
        this._exportTransforms = []; // { fn, _pluginId }
        this._bookFilters = []; // fn(books) => filteredBooks。applyFilters 内で順次適用
        this._activeFilters = []; // { isActive, reset, pluginId } 「フィルタ中」申告 (属性プロバイダ)
        this._commands = [];      // { id, title, icon, keywords, run, pluginId } ⌘K パレット
        this._detailSections = []; // { id, render, pluginId } 本詳細ペインのセクション
        this._bookMemoTemplates = []; // { id, label, build, pluginId } 新しい長文メモの本文 (属性プロバイダ・#818)
        this._articleThemes = { layout: [], color: [] }; // { kind, id, label, description, icon, swatch, pluginId } 記事の見た目リスト (加算スロット)
        this._pluginSettings = new Map(); // pluginId → render(host, api) プラグインごとの設定画面
        // pluginId → 登録トラッキング (unregister で一括解除)
        this._pluginRegistrations = new Map();
        // 自動の本棚の登録簿 (加算スロット・イシュー#942)。本体のデータ (userData.bookshelves) には書かない。
        // 中身は除外していない蔵書 (app.books) から出す。蔵書か notes が変わったら控えを捨てる。
        const SS = (typeof window !== 'undefined' && window.SmartShelves) || null;
        this.smartShelves = SS ? new SS(() => {
            const a = this._app || {};
            let ex = null;
            return {
                books: a.books || [],
                notes: (a.userData && a.userData.notes) || {},
                isExcluded: (asin) => {
                    if (!ex) ex = new Set((a.userData && a.userData._storage && a.userData._storage.exclusions) || []);
                    return ex.has(asin);
                },
            };
        }) : null;
        if (this.smartShelves) {
            this.smartShelves.onChange(() => { try { this._app?._onSmartShelvesChanged?.(); } catch (e) { console.warn('[pluginAPI] smartShelves redraw', e); } });
            for (const ev of ['note:updated', 'books:changed', 'book:added', 'book:removed', 'sync:completed']) {
                this._bus.on(ev, () => this.smartShelves.invalidate());
            }
        }
    }

    /**
     * プラグインスコープ付き API を返す。activate(scopedApi, manifest) に渡される。
     * scopedApi 経由で登録された UI ボタン / イベントハンドラ / エクスポート変換は
     * pluginId 別にトラックされ、unloadPlugin 時に一括解除可能。
     */
    forPlugin(pluginId) {
        if (!pluginId) return this;
        if (!this._pluginRegistrations.has(pluginId)) {
            this._pluginRegistrations.set(pluginId, {
                eventHandlers: [],
                uiButtonIds: new Set(),
                exportTransforms: [],
                bookFilters: [],
                activeFilters: [],
                filterItemIds: new Set(),
                commandIds: new Set(),
                widgetIds: new Set(),
                detailSectionIds: new Set(),
                bookMemoTemplateIds: new Set(),
                styleIds: new Set(),
                pendingSaveNames: new Set(), // イシュー#932: schedulePendingSave で使った name (止める時に 'unload' で実行する)
                settingsRegistered: false
            });
        }
        const reg = this._pluginRegistrations.get(pluginId);
        const self = this;
        // Proxy ではなくシンプルな wrapper を返す（メソッド数が限定的なので明示）
        return {
            on(event, handler) {
                const off = self._bus.on(event, handler);
                reg.eventHandlers.push({ event, handler, off });
                return off;
            },
            off(event, handler) { self._bus.off(event, handler); },
            getBooks: () => self.getBooks(),
            getBook: (asin) => self.getBook(asin),
            getNotes: () => self.getNotes(),
            getNote: (asin) => self.getNote(asin),
            getReadState: (bookOrAsin) => self.getReadState(bookOrAsin),
            getBookshelves: () => self.getBookshelves(),
            getBookshelf: (id) => self.getBookshelf(id),
            getBookshelfBySlug: (slug) => self.getBookshelfBySlug(slug),
            getCurrentBookshelf: () => self.getCurrentBookshelf(),
            getAmazonUrl: (bookOrAsin, affiliateId) => self.getAmazonUrl(bookOrAsin, affiliateId),
            getProductImageUrl: (bookOrAsin) => self.getProductImageUrl(bookOrAsin),
            effectiveAsin: (bookOrAsin) => self.effectiveAsin(bookOrAsin),
            updateNote: (asin, partial) => self.updateNote(asin, partial),
            openBook: (asin) => self.openBook(asin),
            // 重なる画面 (イシュー#367・ADR-041/042 の加算スロット): プラグインが自分の面を 1 枚開く。
            // 大きさは sm|md のみ・コアの面の順序や大きさには触れない。戻り値 { element, close }
            openOverlay: (spec) => self.openOverlay(pluginId, spec),
            openBookshelf: (slug) => self.openBookshelf(slug, pluginId),
            refreshUI: () => self.refreshUI(),
            addUIButton: (opts) => {
                // pluginId を明示的に渡す (base の this._pluginId は未設定のため、
                // 渡さないと entry.pluginId=undefined となり icon override が plugin:undefined で迷子になる)
                const entry = self.addUIButton(opts, pluginId);
                if (entry) reg.uiButtonIds.add(entry.id);
                return entry;
            },
            removeUIButton: (id) => {
                self.removeUIButton(id);
                reg.uiButtonIds.delete(id);
            },
            setUIButtonActive: (id, on) => self.setUIButtonActive(id, on),
            registerExportTransform: (fn) => {
                self.registerExportTransform(fn);
                reg.exportTransforms.push(fn);
            },
            registerBookFilter: (fn) => {
                self.registerBookFilter(fn);
                reg.bookFilters.push(fn);
            },
            registerActiveFilter: (opts) => {
                const entry = self.registerActiveFilter(opts, pluginId);
                if (entry) reg.activeFilters.push(entry);
                return entry;
            },
            registerFilterItem: (def) => {
                const h = self.registerFilterItem(def, pluginId);
                if (h) reg.filterItemIds.add(h.id);
                return h;
            },
            removeFilterItem: (id) => {
                if (!reg.filterItemIds.has(id)) return false;
                reg.filterItemIds.delete(id);
                return self.removeFilterItem(id);
            },
            removeActiveFilter: (entry) => {
                self.removeActiveFilter(entry);
                reg.activeFilters = reg.activeFilters.filter(e => e !== entry);
            },
            registerCommand: (opts) => {
                const entry = self.registerCommand(opts, pluginId);
                if (entry) reg.commandIds.add(entry.id);
                return entry;
            },
            removeCommand: (id) => { self.removeCommand(id); reg.commandIds.delete(id); },
            registerWidget: (opts) => {
                const id = self.registerWidget(opts, pluginId);
                if (id) reg.widgetIds.add(id);
                return id;
            },
            removeWidget: (id) => { self.removeWidget(id, pluginId); reg.widgetIds.delete(id); },
            // イシュー#978: Markdown を描く (長文メモを公開の記事にする時の markdownToHtml をそのまま使う)
            renderMarkdown: (text) => self.renderMarkdown(text),
            registerDetailSection: (opts) => {
                const entry = self.registerDetailSection(opts, pluginId);
                if (entry) reg.detailSectionIds.add(entry.id);
                return entry;
            },
            removeDetailSection: (id) => { self.removeDetailSection(id); reg.detailSectionIds.delete(id); },
            bookMemoTemplateApi: 2, // 版の印 (#819: forNew と一覧から選ぶ面がある。#818 のコアには無い)
            registerBookMemoTemplate: (opts) => {
                const entry = self.registerBookMemoTemplate(opts, pluginId);
                if (entry) reg.bookMemoTemplateIds.add(entry.id);
                return entry;
            },
            removeBookMemoTemplate: (id) => { self.removeBookMemoTemplate(id); reg.bookMemoTemplateIds.delete(id); },
            // 自動の本棚 (加算スロット・イシュー#942)。返りは { id, key } か null (id・label・match が無い／重なった id)
            registerSmartShelf: (opts) => {
                const entry = self.smartShelves ? self.smartShelves.register(opts, pluginId) : null;
                return entry ? { id: entry.id, key: entry.key } : null;
            },
            removeSmartShelf: (id) => { if (self.smartShelves) self.smartShelves.unregister(id, pluginId); },
            registerArticleLayout: (opts) => self._registerArticleTheme('layout', opts, pluginId),
            registerArticleColor: (opts) => self._registerArticleTheme('color', opts, pluginId),
            injectCSS: (id, css) => {
                const styleId = self.injectCSS(id, css, pluginId);
                if (styleId) reg.styleIds.add(styleId);
                return styleId;
            },
            removeCSS: (id) => {
                const styleId = self.removeCSS(id, pluginId);
                if (styleId) reg.styleIds.delete(styleId);
            },
            registerSettings: (render) => { self.registerSettings(render, pluginId); reg.settingsRegistered = true; },
            // イシュー#911: 自分のウィジェットの設定の面を開く (el = render に渡した host かその中の要素)
            openWidgetSettings: (el) => self.openWidgetSettings(el, pluginId),
            // イシュー#1000: el の1枚の「…」に自分の menuItems が出るか (出ない時は自前のボタンを残す)
            widgetMenuAvailable: (el) => self.widgetMenuAvailable(el, pluginId),
            // イシュー#986: 自分のウィジェットの行 (置いた1枚) の config に partial を混ぜて保存する (描き直さない)
            setWidgetConfig: (el, partial) => self.setWidgetConfig(el, partial, pluginId),
            getConfig: () => self.getPluginConfig(pluginId),
            setConfig: (partial) => self.setPluginConfig(pluginId, partial),
            writePluginFile: (rel, text) => self.writePluginFile(pluginId, rel, text),
            readPluginFile: (rel) => self.readPluginFile(pluginId, rel),
            // イシュー#990: 自分のデータのフォルダの一覧と消す口・ツールバー付きの Markdown の面
            listPluginFiles: (dir) => self.listPluginFiles(pluginId, dir),
            deletePluginFile: (rel) => self.deletePluginFile(pluginId, rel),
            openMarkdownEditor: (opts) => self.openMarkdownEditor(pluginId, opts),
            // イシュー#934: Kindle のハイライト (コアのデータ・読むだけ)
            getHighlights: (asin) => self.getHighlights(asin),
            getHighlightsInfo: () => self.getHighlightsInfo(),
            getHighlightAsins: () => self.getHighlightAsins(),
            // イシュー#932: 保存の予約 (道具の口)。本体の PendingSave に plugin:<id>:<name> で載せる。
            // 本体の予約や他のプラグインの予約には触れない (flushAll は出さない)。
            schedulePendingSave: (name, fn, ms) => self._schedulePluginPendingSave(pluginId, reg, name, fn, ms),
            flushPendingSave: (name) => self._flushPluginPendingSave(pluginId, name),
            hasPendingSave: (name) => self._hasPluginPendingSave(pluginId, name)
        };
    }

    // ===== 保存の予約 (イシュー#932・道具の口) =====
    // name は英数字と _ . - の 1〜64 字。合わなければ console.warn して false。
    static PENDING_SAVE_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

    _pluginPendingSaveKey(pluginId, name, method) {
        if (typeof name !== 'string' || !BookshelfPluginAPI.PENDING_SAVE_NAME_RE.test(name)) {
            console.warn(`[plugin:${pluginId}] ${method}: name は英数字と _ . - の1〜64字にしてください`, name);
            return null;
        }
        if (typeof window === 'undefined' || !window.PendingSave) {
            console.warn(`[plugin:${pluginId}] ${method}: 保存の予約が使えません`);
            return null;
        }
        return `plugin:${pluginId}:${name}`;
    }

    _schedulePluginPendingSave(pluginId, reg, name, fn, ms) {
        const key = this._pluginPendingSaveKey(pluginId, name, 'schedulePendingSave');
        if (!key) return false;
        if (typeof fn !== 'function') {
            console.warn(`[plugin:${pluginId}] schedulePendingSave: fn は関数にしてください`);
            return false;
        }
        // ms は 0〜60000 に丸める (数でなければ 400)
        let wait = (typeof ms === 'number' && Number.isFinite(ms)) ? ms : 400;
        wait = Math.min(60000, Math.max(0, wait));
        window.PendingSave.schedule(key, fn, wait);
        reg.pendingSaveNames.add(name);
        return true;
    }

    _flushPluginPendingSave(pluginId, name) {
        const key = this._pluginPendingSaveKey(pluginId, name, 'flushPendingSave');
        if (!key) return false;
        return window.PendingSave.flush(key, 'flush');
    }

    _hasPluginPendingSave(pluginId, name) {
        const key = this._pluginPendingSaveKey(pluginId, name, 'hasPendingSave');
        if (!key) return false;
        return window.PendingSave.has(key);
    }

    /**
     * プラグインが登録した拡張点を一括解除（無効化時に loader が呼ぶ）
     */
    unregisterPlugin(pluginId) {
        const reg = this._pluginRegistrations.get(pluginId);
        if (!reg) return;
        // イシュー#990: このプラグインが開いた Markdown の面は閉じる (onDone は呼ばない＝打った分は onChange で渡し済み)
        if (this._app && typeof this._app._mdFaceClose === 'function') this._app._mdFaceClose(undefined, { owner: `plugin:${pluginId}` });
        // イシュー#932: 残っている保存の予約は捨てずに 'unload' で実行してから外す
        // (入力を捨てない・古い版の予約を残さない＝#839)。外す前に走らせるので fn はまだ口を使える。
        if (reg.pendingSaveNames && reg.pendingSaveNames.size && typeof window !== 'undefined' && window.PendingSave) {
            for (const name of reg.pendingSaveNames) window.PendingSave.flush(`plugin:${pluginId}:${name}`, 'unload');
            reg.pendingSaveNames.clear();
        }
        for (const { off } of reg.eventHandlers) {
            try { off(); } catch (_) {}
        }
        for (const id of reg.uiButtonIds) {
            this.removeUIButton(id);
        }
        // exportTransforms は配列実体から filter で除外
        if (reg.exportTransforms.length > 0) {
            this._exportTransforms = this._exportTransforms.filter(fn => !reg.exportTransforms.includes(fn));
        }
        if (reg.bookFilters && reg.bookFilters.length > 0) {
            this._bookFilters = this._bookFilters.filter(fn => !reg.bookFilters.includes(fn));
        }
        if (reg.activeFilters && reg.activeFilters.length > 0) {
            this._activeFilters = this._activeFilters.filter(e => !reg.activeFilters.includes(e));
        }
        if (reg.filterItemIds) {
            for (const id of reg.filterItemIds) this.removeFilterItem(id);
            reg.filterItemIds.clear();
        }
        if (reg.commandIds) {
            for (const id of reg.commandIds) this.removeCommand(id);
        }
        if (reg.widgetIds) {
            for (const id of reg.widgetIds) this.removeWidget(id, pluginId);
        }
        if (reg.detailSectionIds) {
            for (const id of reg.detailSectionIds) this.removeDetailSection(id);
        }
        if (reg.bookMemoTemplateIds) {
            for (const id of reg.bookMemoTemplateIds) this.removeBookMemoTemplate(id);
            reg.bookMemoTemplateIds.clear();
        }
        if (this.smartShelves) this.smartShelves.unregisterPlugin(pluginId);
        for (const kind of ['layout', 'color']) {
            this._articleThemes[kind] = this._articleThemes[kind].filter(e => e.pluginId !== pluginId);
        }
        if (reg.styleIds) {
            for (const styleId of reg.styleIds) {
                const el = document.getElementById(styleId);
                if (el) el.remove();
            }
        }
        this._pluginSettings.delete(pluginId);
        this._pluginRegistrations.delete(pluginId);
    }

    // ===== イベントバス =====
    on(event, handler) { return this._bus.on(event, handler); }
    off(event, handler) { this._bus.off(event, handler); }
    listenerCount(event) { return this._bus.listenerCount(event); }
    _emit(event, data) { this._bus.emit(event, data); }

    // ===== 蔵書アクセス（読み取り） =====
    getBooks() {
        return Array.isArray(this._app.books) ? this._app.books.slice() : [];
    }
    getBook(asin) {
        return (this._app.books || []).find(b => b.asin === asin) || null;
    }
    getNotes() {
        return { ...(this._app.userData?.notes || {}) };
    }
    getNote(asin) {
        const n = (this._app.userData?.notes || {})[asin];
        return n ? { ...n } : null;
    }
    // 読了か・読了の日 (読むだけ)。読了＝★・Kindle の READ・手で入れた読了日のどれか (イシュー#899)。
    // 利用者が手で選んだ「なし」「不明」(readMark) は★・READ より先、手で入れた読了日はさらに先 (イシュー#903)。
    // 決まりは本体の NoteFields.readState の1か所 (ウィジェットごとに式を書かせない)
    getReadState(bookOrAsin) {
        const asin = typeof bookOrAsin === 'string' ? bookOrAsin : bookOrAsin?.asin;
        if (!asin) return null;
        // 本を渡されたらその本で決める (全件を回すウィジェットで1冊ごとに蔵書を探さない)
        const book = (typeof bookOrAsin === 'object') ? bookOrAsin : this.getBook(asin);
        const note = (this._app.userData?.notes || {})[asin] || null;
        if (!book && !note) return null;
        const NF = (typeof window !== 'undefined' && window.NoteFields) || null;
        return NF ? NF.readState(book, note) : null;
    }

    // ===== 本棚アクセス（読み取り） =====
    // 本棚の写しの books は見える本だけ (除外した本を含まない・イシュー#670)。所属そのものは本体に残り、
    // 除外を解除すると戻る。プラグインに本棚へ書く口は無いので、写しを絞っても所属は消えない。
    _shelfCopy(b) {
        const copy = { ...b };
        if (Array.isArray(b.books) && typeof this._app.shelfVisibleAsins === 'function') copy.books = this._app.shelfVisibleAsins(b);
        return copy;
    }
    getBookshelves() {
        if (!this._app.bookshelfManager) return [];
        return this._app.bookshelfManager.getBookshelves().map(b => this._shelfCopy(b));
    }
    getBookshelf(internalId) {
        if (!this._app.bookshelfManager) return null;
        // getById は internalId→slug フォールバック付き (getByInternalId は BookshelfManager に未定義)
        const b = this._app.bookshelfManager.getById(internalId);
        return b ? this._shelfCopy(b) : null;
    }
    getBookshelfBySlug(slug) {
        if (!this._app.bookshelfManager) return null;
        const b = this._app.bookshelfManager.getBySlug(slug);
        return b ? this._shelfCopy(b) : null;
    }
    // 現在表示中の本棚 (live state の純加算 READ。ADR-043。slug は返り値の .id)。
    // 他の本棚の API と同じく写しを返す (books は見える本だけ・配列は本体と別なので書き換えても本棚は変わらない)
    getCurrentBookshelf() {
        if (!this._app.bookshelfManager || typeof this._app._currentBookshelfInternalId !== 'function') return null;
        const internalId = this._app._currentBookshelfInternalId();
        if (!internalId) return null;
        const b = this._app.bookshelfManager.getById(internalId);
        return b ? this._shelfCopy(b) : null;
    }

    // ===== Amazon / 画像 URL（コア BookManager への薄いラッパ。ADR-043） =====
    // 引数は book オブジェクト または ASIN 文字列。ASIN 文字列は蔵書から解決し、
    // 未所蔵なら { asin } を合成して扱う（関連本など蔵書外 ASIN も渡せる）。
    _resolveBookArg(bookOrAsin) {
        if (bookOrAsin && typeof bookOrAsin === 'object') return bookOrAsin;
        if (!bookOrAsin) return null;
        return this.getBook(bookOrAsin) || { asin: bookOrAsin };
    }
    /** 表示・リンク用の有効 ASIN（updatedAsin 優先） */
    effectiveAsin(bookOrAsin) {
        const bm = this._app.bookManager;
        const b = this._resolveBookArg(bookOrAsin);
        return (bm && b) ? bm.getEffectiveASIN(b) : null;
    }
    /** Amazon 商品画像 URL */
    getProductImageUrl(bookOrAsin) {
        const bm = this._app.bookManager;
        const b = this._resolveBookArg(bookOrAsin);
        return (bm && b) ? bm.getProductImageUrl(b) : null;
    }
    /** Amazon 商品 URL。affiliateId 省略時はユーザ設定の affiliateId を自動付与、
     *  null を明示すると無タグの素 URL を返す。 */
    getAmazonUrl(bookOrAsin, affiliateId) {
        const bm = this._app.bookManager;
        const b = this._resolveBookArg(bookOrAsin);
        if (!bm || !b) return null;
        const tag = affiliateId !== undefined
            ? affiliateId
            : (this._app.userData?.settings?.affiliateId || null);
        return bm.getAmazonUrl(b, tag);
    }

    // ===== 書き込み（副作用あり、内部で sync/redraw 実行） =====
    async updateNote(asin, partial) {
        if (!this._app.userData.notes) this._app.userData.notes = {};
        const prev = this._app.userData.notes[asin] || {};
        // 日付の欄 (ratedAt・memoAt) はプラグインから書けない。★・短文メモが変われば本体が付ける (イシュー#853)
        // 手で入れた読了の日 (readDate)・手で選んだ読了の印 (readMark) も書けない。★を変えても両方残る (イシュー#899・#903)
        const merged = window.NoteFields.stamp(asin, prev, { ...prev, ...window.NoteFields.stripDates(partial) });
        this._app.userData.notes[asin] = merged;
        await this._app.saveUserData();
        this._emit('note:updated', { asin, note: merged });
        if (typeof this._app.updateDisplay === 'function') this._app.updateDisplay();
    }

    async refreshUI() {
        // applyFilters は registerBookFilter (シリーズまとめ等) を再適用してから
        // sort → updateDisplay → updateStats まで行う。フィルタ系プラグインのトグルを
        // 反映するため、updateDisplay 単体ではなく applyFilters を呼ぶ。
        if (typeof this._app.applyFilters === 'function') {
            this._app.applyFilters();
        } else {
            if (typeof this._app.updateDisplay === 'function') this._app.updateDisplay();
            if (typeof this._app.updateStats === 'function') this._app.updateStats();
        }
        if (typeof this._app.renderBookshelfOverview === 'function') this._app.renderBookshelfOverview();
    }

    // ===== ナビゲーション =====
    /** 本詳細ペインを開く */
    /**
     * プラグインの重なる画面 (イシュー#367): 重なり管理役 (window.overlays) に kind:'modal'・owner:'plugin:<id>' で載せる。
     * コアの .modal と同じ骨 (.modal > .modal-content > .modal-header + .modal-body) を作り、× / 枠外 / ESC は管理役の規約に従う。
     * @param {string} pluginId
     * @param {{ title?: string, content?: Node|string, size?: 'sm'|'md', onRequestClose?: (reason:string)=>boolean|Promise<boolean> }} spec
     * @returns {{ element: HTMLElement, close: () => Promise<boolean> } | null}
     */
    openOverlay(pluginId, spec = {}) {
        const ov = window.overlays;
        if (!ov || typeof document === 'undefined') return null;
        const id = `plugin-overlay-${pluginId}`;
        document.getElementById(id)?.remove();
        const root = document.createElement('div');
        root.id = id;
        root.className = 'modal plugin-overlay';
        const content = document.createElement('div');
        content.className = 'modal-content';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button'; closeBtn.className = 'modal-close'; closeBtn.setAttribute('aria-label', '閉じる'); closeBtn.textContent = '×';
        const header = document.createElement('div');
        header.className = 'modal-header';
        const h2 = document.createElement('h2'); h2.textContent = spec.title || ''; header.appendChild(h2);
        const body = document.createElement('div');
        body.className = 'modal-body';
        if (spec.content instanceof Node) body.appendChild(spec.content); else if (spec.content != null) body.textContent = String(spec.content);
        content.append(closeBtn, header, body);
        root.appendChild(content);
        document.body.appendChild(root);
        const size = spec.size === 'sm' ? 'sm' : 'md';
        ov.open(root, {
            kind: 'modal', size, hist: false, owner: `plugin:${pluginId}`,
            onRequestClose: typeof spec.onRequestClose === 'function' ? spec.onRequestClose : null,
            onClose: () => root.remove(),
        });
        closeBtn.addEventListener('click', () => ov.requestClose(id, 'button'));
        root.addEventListener('click', (e) => { if (window.Surface.isBackdrop(e, root)) ov.requestClose(id, 'backdrop'); });
        return { element: body, close: () => ov.requestClose(id, 'program') };
    }

    openBook(asin) {
        const b = this.getBook(asin);
        if (b && typeof this._app.showBookDetail === 'function') this._app.showBookDetail(b);
    }
    /** 本棚を開く (slug 指定) */
    openBookshelf(slug, pluginId = this._pluginId) {
        if (typeof this._app.switchBookshelf !== 'function') return;
        this._app.switchBookshelf(slug);
        this._app._shelfOpenedBy = pluginId || null; // 開き直した時に、このプラグインの絞り込みだけ外す (イシュー#1103)
    }

    // ===== UI 拡張ポイント =====
    // V6 以降、ボタンの可視 DOM はヘッダーカスタマイザ側で都度生成する。
    // ここでは entry の登録 + 内部 pool への参照 wrapper 生成のみを行う。
    //
    // iconName: Lucide アイコン名 (例: 'puzzle', 'rocket')。manifest の icon フィールドから渡される
    //           ことを想定。ユーザは設定モーダルのプラグイン一覧で override 可能 (localStorage)。
    // emoji   : 後方互換用フォールバック (iconName 未指定かつ override 無しの時に使う)
    // `where` パラメータは過去互換で受け取るが利用しない。
    addUIButton({ id, label, title, onClick, iconName, emoji }, pluginId = this._pluginId) {
        if (!id || !label || typeof onClick !== 'function') {
            console.warn('[pluginAPI] addUIButton: id, label, onClick are required');
            return null;
        }
        const existing = this._uiButtons.find(b => b.id === id);
        if (existing) return existing;
        const entry = {
            id,
            label,
            title: title || '',
            onClick,
            iconName: iconName || this._pluginIconNameFromManifest(pluginId),
            emoji: emoji || '',
            pluginId: pluginId,
            active: false, // ON/OFF 型ボタンの現在状態 (setUIButtonActive で更新、再描画でも保持)
            element: null
        };
        this._uiButtons.push(entry);
        this._renderUIButton(entry);
        return entry;
    }

    removeUIButton(id) {
        const idx = this._uiButtons.findIndex(b => b.id === id);
        if (idx < 0) return;
        const [entry] = this._uiButtons.splice(idx, 1);
        const node = entry.wrapper || entry.element;
        if (node && node.parentNode) {
            node.parentNode.removeChild(node);
        }
        // 頭に並べた写しは _applyHeaderLayout が pool から作る＝描き直さないと消えたボタンが頭に残る (イシュー#830)
        if (window.bookshelf && typeof window.bookshelf._applyHeaderLayout === 'function') {
            window.bookshelf._applyHeaderLayout();
        }
    }

    /**
     * ON/OFF 型ボタンの現在状態を設定 (背景色で ON を明示)。
     * シリーズまとめ・背表紙ビュー・ダークテーマ等、トグルで効果を切り替える
     * プラグインが sync() 内で呼ぶ。entry.active に保持し、ヘッダー再描画後も復元される。
     */
    setUIButtonActive(id, isActive) {
        const entry = this._uiButtons.find(b => b.id === id);
        if (!entry) return;
        entry.active = !!isActive;
        // サイドバー配置済みボタン + 内部 pool の両方に反映 (DOM が再生成される前提で都度走査)
        document.querySelectorAll(`[data-header-item="plugin:${CSS.escape(id)}"] .plugin-ui-button`).forEach(btn => {
            btn.classList.toggle('is-on', entry.active);
            btn.setAttribute('aria-pressed', String(entry.active));
        });
    }

    // manifest の icon フィールドを取得 (plugin-loader が _manifest を entry につけている前提)
    _pluginIconNameFromManifest(pluginId = this._pluginId) {
        const manifests = (window.bookshelf && window.bookshelf.pluginLoader && window.bookshelf.pluginLoader.manifests) || {};
        const m = manifests[pluginId];
        return (m && typeof m.icon === 'string') ? m.icon : '';
    }

    // ユーザ override (localStorage) — bookshelf 側 _getPluginIconOverride を呼ぶ
    _getEffectiveIconName(entry) {
        const override = (window.bookshelf && typeof window.bookshelf._getPluginIconOverride === 'function')
            ? window.bookshelf._getPluginIconOverride(entry.pluginId) : '';
        return override || entry.iconName || '';
    }

    _renderUIButton(entry) {
        // 内部 pool (#plugin-buttons, hidden) に登録だけする。
        // ヘッダーへの配置とアイコンボタン化はカスタマイザ + _buildPlacementElement 側で行う。
        const container = document.querySelector('#plugin-buttons');
        if (!container) {
            console.warn('[pluginAPI] addUIButton: #plugin-buttons pool not found');
            return;
        }
        const wrapper = document.createElement('span');
        wrapper.className = 'header-item plugin-button-item';
        wrapper.dataset.headerItem = `plugin:${entry.id}`;
        const btn = document.createElement('button');
        btn.className = 'btn-icon-square plugin-ui-button';
        this._applyIconToButton(btn, entry);
        if (entry.active) btn.classList.add('is-on');
        if (entry.title) btn.title = entry.title;
        btn.addEventListener('click', () => {
            try { entry.onClick(); }
            catch (e) { console.error(`[plugin button "${entry.id}"]`, e); }
        });
        wrapper.appendChild(btn);
        container.appendChild(wrapper);
        entry.element = btn;
        entry.wrapper = wrapper;
        // ヘッダーレイアウト適用を要求（app 側に通知）
        if (window.bookshelf && typeof window.bookshelf._applyHeaderLayout === 'function') {
            window.bookshelf._applyHeaderLayout();
        }
    }

    _applyIconToButton(btn, entry) {
        const iconValue = this._getEffectiveIconName(entry);
        if (iconValue && window.renderIcon) {
            // 任意文字 (Lucide 名 / 絵文字 / 漢字 / 任意文字列) を統一的に描画
            btn.innerHTML = window.renderIcon(iconValue, { size: 20 });
            btn.dataset.iconValue = iconValue; // CDN 後追い差し替え用
            return;
        }
        // フォールバック: ユーザ指定の絵文字があればそれ、無ければ Lucide puzzle (一覧カードと統一・絵文字全廃方針)
        if (window.renderIcon) {
            btn.innerHTML = window.renderIcon(entry.emoji || 'puzzle', { size: 20 });
        } else {
            btn.textContent = entry.emoji || '🧩';
        }
    }

    // ===== コマンド登録 (⌘K パレット) =====
    // { id, title, icon?, keywords?, run } — run() 実行時はパレットを閉じてから呼ばれる
    registerCommand({ id, title, icon, keywords, run } = {}, pluginId = this._pluginId) {
        if (!id || !title || typeof run !== 'function') {
            console.warn('[pluginAPI] registerCommand: id, title, run are required');
            return null;
        }
        if (this._commands.find(c => c.id === id)) return null;
        const entry = { id, title, icon: icon || 'puzzle', keywords: keywords || '', run, pluginId };
        this._commands.push(entry);
        return entry;
    }
    removeCommand(id) {
        this._commands = this._commands.filter(c => c.id !== id);
    }
    /** bookshelf 側パレットが読む: プラグイン登録コマンド一覧 */
    getPluginCommands() {
        return this._commands.slice();
    }

    // ===== ダッシュボード widget 登録 =====
    // { id, label, icon?, defaultSpan?, allowedSizes?, allowedSpans?, settings?, render(host, app, config) }
    // settings (イシュー#911): { fields: [{ key, type: 'number'|'text'|'shelves', label, ... }] }。
    // 整え方は WidgetSettings.normalizeFields (js/ui/widget-settings.js)。値は置いたウィジェットごとの config に入る。
    // dashboard._registry に live で差し込み、ホーム表示中なら再描画する。
    // 大きさ (イシュー#830): allowedSizes = 'sm'|'md'|'lg'|'xl' (dashboard の SIZE_COLS のキー)。
    // 旧い allowedSpans (列数) だけ渡された時は最寄りのキーへ写す。どちらも無ければ4つ全部。
    // 本体の id と、別のプラグインが登録済みの id は受け付けない (同じプラグインの登録し直しは通す)。
    registerWidget({ id, label, icon, defaultSpan, allowedSizes, allowedSpans, settings, defaultLayout, menuItems, render } = {}, pluginId = this._pluginId) {
        if (!id || typeof render !== 'function') {
            console.warn('[pluginAPI] registerWidget: id, render(host, app, config) are required');
            return null;
        }
        const dash = this._app.dashboard;
        if (!dash || !dash._registry) {
            console.warn('[pluginAPI] registerWidget: dashboard 未初期化');
            return null;
        }
        const prev = dash._registry[id];
        if (prev && (!prev.plugin || prev.pluginId !== pluginId)) {
            console.warn(`[pluginAPI] registerWidget: id "${id}" は${prev.plugin ? `プラグイン "${prev.pluginId}" が` : '本体で'}使用中のため登録しません`);
            return null;
        }
        // プラグイン widget であることを示すフラグ付きで登録
        dash._registry[id] = {
            label: label || id,
            icon: icon || 'puzzle',
            defaultSpan: defaultSpan || 6,
            allowedSizes: BookshelfPluginAPI.widgetSizesFrom(allowedSizes, allowedSpans),
            allowedSpans: Array.isArray(allowedSpans) ? allowedSpans : [3, 4, 6, 8, 12],
            plugin: true,
            pluginId,
            settingsFields: (typeof WidgetSettings !== 'undefined') ? WidgetSettings.normalizeFields(settings, undefined, `plugin "${pluginId}" widget "${id}"`) : [],
            defaultLayout: BookshelfPluginAPI.widgetDefaultLayoutFrom(defaultLayout, `plugin "${pluginId}" widget "${id}"`, BookshelfPluginAPI.widgetSizesFrom(allowedSizes, allowedSpans)),
            menuItems: BookshelfPluginAPI.widgetMenuItemsFrom(menuItems, `plugin "${pluginId}" widget "${id}"`),
            render(host, app, config) {
                try { render(host, app, config); }
                catch (e) { console.error(`[plugin widget "${id}"]`, e); host.textContent = 'ウィジェットを出せませんでした'; }
            }
        };
        this._rerenderDashboardIfHome();
        return id;
    }
    // プラグインが自分のウィジェットの設定の面を開く (イシュー#911)。面の中身と保存は dashboard が1か所で持つ。
    // 自分のプラグインのウィジェットでない・設定の宣言が無い・dashboard の口がまだ無い → false
    openWidgetSettings(el, pluginId = this._pluginId) {
        const dash = this._app.dashboard;
        const card = el && typeof el.closest === 'function' ? el.closest('.dashboard-widget') : null;
        if (!dash || !card) return false;
        const uid = card.dataset.widgetId || '';
        const id = uid.split('#')[0];
        const entry = dash._registry && dash._registry[id];
        if (!entry || !entry.plugin || entry.pluginId !== pluginId) {
            console.warn(`[pluginAPI] openWidgetSettings: "${id}" は "${pluginId}" のウィジェットではありません`);
            return false;
        }
        if (!(entry.settingsFields || []).length || typeof dash.openWidgetSettings !== 'function') return false;
        return dash.openWidgetSettings(uid, card) !== false;
    }
    // el の1枚の「…」のメニューに、自分が申告した menuItems が出るか (イシュー#1000)。DOM の「…」は覗かず dashboard の状態で答える。
    // false = カードの外・自分のプラグインのウィジェットでない・申告が1つも残っていない・「…」が出ない形 (切り替え '0'・編集モード中)
    widgetMenuAvailable(el, pluginId = this._pluginId) {
        const dash = this._app.dashboard;
        const card = el && typeof el.closest === 'function' ? el.closest('.dashboard-widget') : null;
        if (!dash || !card || typeof dash.widgetMenuShown !== 'function') return false;
        const id = (card.dataset.widgetId || '').split('#')[0];
        const entry = dash._registry && dash._registry[id];
        if (!entry || !entry.plugin || entry.pluginId !== pluginId) return false;
        if (!(entry.menuItems || []).length) return false;
        return dash.widgetMenuShown() === true;
    }
    // プラグインが自分のウィジェットの行の config に partial を混ぜて保存する (イシュー#986)。描き直さない。
    // el = render に渡した host かその中の要素。行は置いた1枚ごと (同じ部品を2枚置けば別の行)。
    // 自分のプラグインのウィジェットでない・partial が素のオブジェクトでない・カードと行が合わない・保存の失敗 → false
    async setWidgetConfig(el, partial, pluginId = this._pluginId) {
        const dash = this._app.dashboard;
        const card = el && typeof el.closest === 'function' ? el.closest('.dashboard-widget') : null;
        if (!dash || !card || typeof dash._setWidgetConfig !== 'function') return false;
        const id = (card.dataset.widgetId || '').split('#')[0];
        const entry = dash._registry && dash._registry[id];
        if (!entry || !entry.plugin || entry.pluginId !== pluginId) {
            console.warn(`[pluginAPI] setWidgetConfig: "${id}" は "${pluginId}" のウィジェットではありません`);
            return false;
        }
        if (!partial || typeof partial !== 'object' || Array.isArray(partial) || Object.getPrototypeOf(partial) !== Object.prototype) {
            console.warn('[pluginAPI] setWidgetConfig: partial は素のオブジェクトにしてください');
            return false;
        }
        return (await dash._setWidgetConfig(card, JSON.parse(JSON.stringify(partial)))) === true;
    }
    // registerWidget の menuItems (カードの「…」に足す項目・イシュー#1000) を [{ id, label, icon?, onSelect }] に揃える。
    // 配列でない → []。id・label・onSelect が揃わない項目・重なった id (後ろ)・4つ目から は warn して捨てる。icon は文字列なら通す。
    static widgetMenuItemsFrom(menuItems, where = '') {
        if (!Array.isArray(menuItems)) {
            if (menuItems !== undefined && menuItems !== null) console.warn(`[pluginAPI] registerWidget: menuItems が配列でないため使いません (${where})`);
            return [];
        }
        const MAX = 3;
        const out = [];
        const seen = new Set();
        for (const it of menuItems) {
            const bad = (why) => console.warn(`[pluginAPI] registerWidget: menuItems の項目 ${why} のため捨てます (${where})`);
            if (!it || typeof it !== 'object' || Array.isArray(it)) { bad('がオブジェクトでない'); continue; }
            const id = typeof it.id === 'string' ? it.id : '';
            if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) { bad(`の id "${String(it.id)}" が形に合わない`); continue; }
            const label = typeof it.label === 'string' ? it.label.trim() : '';
            if (label.length < 1 || label.length > 20) { bad(`"${id}" の label が1〜20字でない`); continue; }
            if (typeof it.onSelect !== 'function') { bad(`"${id}" の onSelect が関数でない`); continue; }
            if (seen.has(id)) { bad(`"${id}" は id が重なる`); continue; }
            if (out.length >= MAX) { bad(`"${id}" は ${MAX} つを超える`); continue; }
            seen.add(id);
            const item = { id, label, onSelect: it.onSelect };
            if (typeof it.icon === 'string' && it.icon) item.icon = it.icon;
            out.push(item);
        }
        return out;
    }
    // registerWidget の大きさの引数を allowedSizes (SIZE_COLS のキーの配列・SIZE_COLS の順) に揃える (イシュー#830)。
    static widgetSizesFrom(allowedSizes, allowedSpans) {
        const D = (typeof BookshelfDashboard !== 'undefined') ? BookshelfDashboard : null;
        const order = D ? Object.keys(D.SIZE_COLS) : ['sm', 'md', 'lg', 'xl'];
        let keys = [];
        if (Array.isArray(allowedSizes)) keys = allowedSizes.filter(k => order.includes(k));
        else if (Array.isArray(allowedSpans) && D) {
            keys = allowedSpans.map(Number).filter(n => Number.isFinite(n) && n > 0).map(n => D.spanToSizeKey(n));
        }
        keys = order.filter(k => keys.includes(k));
        return keys.length ? keys : order.slice();
    }
    // registerWidget の defaultLayout (既定の並びへの申告・イシュー#978) を { after, span, spanMobile, config } に揃える。
    // 省略は null (申告なし)。形が違う時は warn して申告なしとして扱う (登録そのものは通す)。
    // span (イシュー#986) は allowedSizes の段の列数 (SIZE_COLS) に在る数だけ通す。外れは warn して span なし (= defaultSpan)。
    static widgetDefaultLayoutFrom(dl, where = '', allowedSizes = null) {
        if (dl === undefined || dl === null) return null;
        const bad = (why) => { console.warn(`[pluginAPI] registerWidget: defaultLayout ${why} のため既定の並びには入れません (${where})`); return null; };
        if (typeof dl !== 'object' || Array.isArray(dl)) return bad('はオブジェクトでない');
        if (dl.after !== undefined && (typeof dl.after !== 'string' || !dl.after)) return bad('の after が文字列でない');
        if (dl.spanMobile !== undefined && dl.spanMobile !== 'half' && dl.spanMobile !== 'full') return bad("の spanMobile が 'half'|'full' でない");
        if (dl.config !== undefined && (typeof dl.config !== 'object' || dl.config === null || Array.isArray(dl.config))) return bad('の config がオブジェクトでない');
        let span = null;
        if (dl.span !== undefined) {
            const D = (typeof BookshelfDashboard !== 'undefined') ? BookshelfDashboard : null;
            const cols = D ? (Array.isArray(allowedSizes) ? allowedSizes : Object.keys(D.SIZE_COLS)).map(k => D.SIZE_COLS[k]).filter(Boolean) : [];
            if (typeof dl.span === 'number' && cols.includes(dl.span)) span = dl.span;
            else console.warn(`[pluginAPI] registerWidget: defaultLayout の span ${JSON.stringify(dl.span)} は選べる幅 (${cols.join('/')}) に無いため使いません (${where})`);
        }
        return {
            after: dl.after || null,
            span,
            spanMobile: dl.spanMobile || null,
            config: dl.config ? JSON.parse(JSON.stringify(dl.config)) : null
        };
    }
    // Markdown を描く (イシュー#978)。別の Markdown 処理を作らず、長文メモを公開の記事にする時の
    // PublishArticleGenerator.markdownToHtml を単独の改行を <br> にして呼ぶだけ。
    renderMarkdown(text) {
        if (typeof PublishArticleGenerator === 'undefined') return '';
        return PublishArticleGenerator.markdownToHtml(String(text ?? ''), { breaks: true });
    }
    // 本体の部品と、別のプラグインの部品は消さない (pluginId を渡した時はその持ち主の物だけ・イシュー#830)。
    removeWidget(id, pluginId) {
        const dash = this._app.dashboard;
        const cur = dash && dash._registry && dash._registry[id];
        if (cur && cur.plugin && (pluginId === undefined || cur.pluginId === pluginId)) {
            delete dash._registry[id];
            this._rerenderDashboardIfHome();
        }
    }
    _rerenderDashboardIfHome() {
        const dash = this._app.dashboard;
        if (dash && typeof dash.render === 'function' && document.getElementById('dashboard')) {
            try { dash.render(); } catch (_) {}
        }
    }

    // ===== 記事の見た目リストへの項目登録 (加算スロット) =====
    // 標準の id と重なるもの・同じ id の二重登録は受け付けない (既存項目の置換はできない)。
    _registerArticleTheme(kind, { id, label, description = '', icon = '', swatch = '' } = {}, pluginId = this._pluginId) {
        if (!id || !label) {
            console.warn(`[pluginAPI] registerArticle${kind === 'layout' ? 'Layout' : 'Color'}: id, label are required`);
            return null;
        }
        const builtin = kind === 'layout'
            ? (typeof ARTICLE_LAYOUTS !== 'undefined' ? ARTICLE_LAYOUTS : [])
            : (typeof ARTICLE_COLORS !== 'undefined' ? ARTICLE_COLORS : []);
        if (builtin.includes(id) || this._articleThemes[kind].some(e => e.id === id)) return null;
        const entry = { kind, id: String(id), label: String(label), description: String(description), icon: String(icon), swatch: String(swatch), pluginId };
        this._articleThemes[kind].push(entry);
        return entry;
    }
    /** 記事エディタの見た目リストが読む: 登録済み項目 (kind='layout'|'color') の浅コピー */
    getArticleThemes(kind) {
        return (this._articleThemes[kind] || []).map(e => ({ ...e }));
    }

    // ===== 本詳細ペインのセクション登録 =====
    // { id, render(host, book, ctx) } — showBookDetail のたびに呼ばれる。host は本棚ごとに再生成。
    registerDetailSection({ id, render } = {}, pluginId = this._pluginId) {
        if (!id || typeof render !== 'function') {
            console.warn('[pluginAPI] registerDetailSection: id, render(host, book, ctx) are required');
            return null;
        }
        if (this._detailSections.find(s => s.id === id)) return null;
        const entry = { id, render, pluginId };
        this._detailSections.push(entry);
        return entry;
    }
    removeDetailSection(id) {
        this._detailSections = this._detailSections.filter(s => s.id !== id);
        // 既に描画済みの DOM があれば除去
        document.querySelectorAll(`.plugin-detail-section[data-plugin-section="${id}"]`).forEach(el => el.remove());
    }

    // ===== 新しい長文メモの本文 (属性プロバイダ・イシュー#818) =====
    // { id, label, build(book) } — コアが「長文メモがまだ無い本」の雛形を作る時にだけ逆問い合わせする。
    // build は本文の文字列を同期で返す。frontmatter (ADR-024) はコアが持つ。
    // forNew (省略時 true・#819): false なら新しい長文メモには使わず、エディタの一覧から選んだ時だけ使う。
    registerBookMemoTemplate({ id, label, build, forNew } = {}, pluginId = this._pluginId) {
        if (!id || typeof build !== 'function') {
            console.warn('[pluginAPI] registerBookMemoTemplate: id, build(book) are required');
            return null;
        }
        if (this._bookMemoTemplates.find(t => t.id === id)) return null;
        const entry = { id, label: label || id, build, pluginId, forNew: forNew !== false };
        this._bookMemoTemplates.push(entry);
        return entry;
    }
    removeBookMemoTemplate(id) {
        this._bookMemoTemplates = this._bookMemoTemplates.filter(t => t.id !== id);
    }
    /**
     * コア (新しい長文メモを作る2か所) から呼ばれる。登録を pluginId → id の辞書順に並べ、
     * build({...book}) が空でない本文を返した最初の1つを返す。全部ダメなら null (コアの雛形を使う)。
     * プラグインが返した frontmatter は捨てる (frontmatter はコアが持つ・ADR-024)。
     */
    getBookMemoTemplateBody(book) {
        if (!this._bookMemoTemplates.length) return null;
        for (const t of this._sortedBookMemoTemplates()) {
            if (t.forNew === false) continue; // #819: 一覧から選ぶ時だけの物は新しいメモに使わない
            const body = this._buildBookMemoTemplate(t, book);
            if (body) return body;
        }
        return null;
    }
    // 登録を pluginId → id の辞書順に並べる (ADR-193 の順。一覧の並びも同じ)
    _sortedBookMemoTemplates() {
        const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
        return this._bookMemoTemplates.slice().sort((a, b) =>
            cmp(String(a.pluginId ?? ''), String(b.pluginId ?? '')) || cmp(String(a.id), String(b.id)));
    }
    // 1つの build を守って呼ぶ: 例外は console.error・Promise と文字列以外は console.warn・frontmatter を捨てる・trim・空なら null
    _buildBookMemoTemplate(t, book) {
        let out;
        try {
            out = t.build({ ...(book || {}) });
        } catch (e) {
            console.error(`[pluginAPI] book memo template "${t.id}" (${t.pluginId}) failed:`, e);
            return null;
        }
        if (typeof out !== 'string') {
            if (out != null) console.warn(`[pluginAPI] book memo template "${t.id}" must return a string synchronously (got ${out && typeof out.then === 'function' ? 'Promise' : typeof out})`);
            return null;
        }
        const body = (typeof BookshelfStorage !== 'undefined' && BookshelfStorage.splitFrontmatter)
            ? BookshelfStorage.splitFrontmatter(out).body
            : out;
        return (typeof body === 'string' && body.trim()) ? body.trim() : null;
    }
    /**
     * コア (アプリ内エディタの「テンプレート」の一覧) から呼ばれる (#819)。登録を同じ順で返す。build は渡さない。
     * key = pluginId + '/' + id。
     */
    getBookMemoTemplateList() {
        return this._sortedBookMemoTemplates().map(t => ({
            key: `${t.pluginId}/${t.id}`, label: t.label || t.id, pluginId: t.pluginId, forNew: t.forNew !== false
        }));
    }
    /** 一覧で選んだ1つの本文を作る (#819)。無い key・失敗は null。 */
    buildBookMemoTemplateBodyByKey(key, book) {
        const t = this._bookMemoTemplates.find(x => `${x.pluginId}/${x.id}` === key);
        return t ? this._buildBookMemoTemplate(t, book) : null;
    }

    /** bookshelf 側 showBookDetail から呼ばれる: 登録セクションを container に描画。
     *  bookshelf = 本詳細を開いた文脈の本棚 (ADR-043。null=ホーム/検索など本棚文脈なし) */
    _runDetailSections(container, book, bookshelf) {
        if (!container || !this._detailSections.length) return;
        const shelf = bookshelf ? { ...bookshelf } : null; // プラグインへは浅コピーで渡す
        for (const s of this._detailSections) {
            let host = container.querySelector(`.plugin-detail-section[data-plugin-section="${s.id}"]`);
            if (!host) {
                host = document.createElement('div');
                host.className = 'plugin-detail-section';
                host.dataset.pluginSection = s.id;
                container.appendChild(host);
            }
            host.innerHTML = '';
            try { s.render(host, book, { app: this._app, asin: book && book.asin, bookshelf: shelf }); }
            catch (e) { console.error(`[plugin detailSection "${s.id}"]`, e); }
        }
    }

    // ===== スコープ付き CSS 注入 =====
    // id はプラグイン内で一意。<style id="plugin-style-<pluginId>-<id>"> を head に注入/更新。
    injectCSS(id, css, pluginId = this._pluginId) {
        if (!id) { console.warn('[pluginAPI] injectCSS: id required'); return null; }
        const styleId = `plugin-style-${pluginId}-${id}`;
        let el = document.getElementById(styleId);
        if (!el) {
            el = document.createElement('style');
            el.id = styleId;
            document.head.appendChild(el);
        }
        el.textContent = css || '';
        return styleId;
    }
    removeCSS(id, pluginId = this._pluginId) {
        const styleId = `plugin-style-${pluginId}-${id}`;
        const el = document.getElementById(styleId);
        if (el) el.remove();
        return styleId;
    }

    // ===== プラグインごとの設定画面 =====
    // render(host, api) — 設定モーダルの「プラグイン設定」枠に描画される (プラグインが有効な時のみ)
    registerSettings(render, pluginId = this._pluginId) {
        if (typeof render !== 'function') {
            console.warn('[pluginAPI] registerSettings: render(host, api) function required');
            return;
        }
        this._pluginSettings.set(pluginId, render);
    }
    getPluginSettingsRenderer(pluginId) {
        return this._pluginSettings.get(pluginId) || null;
    }

    // ===== プラグインごとの永続設定 (userData.settings.pluginConfig[id]) =====
    getPluginConfig(pluginId) {
        const all = this._app.userData?.settings?.pluginConfig || {};
        return { ...(all[pluginId] || {}) };
    }
    async setPluginConfig(pluginId, partial) {
        if (!this._app.userData.settings) this._app.userData.settings = {};
        if (!this._app.userData.settings.pluginConfig) this._app.userData.settings.pluginConfig = {};
        const cur = this._app.userData.settings.pluginConfig[pluginId] || {};
        this._app.userData.settings.pluginConfig[pluginId] = { ...cur, ...partial };
        await this._app.saveUserData();
    }

    // ===== プラグインの貢献カテゴリ (管理画面のバッジ用) =====
    // 有効化されているプラグインについて、登録済みの拡張点からカテゴリを推定する。
    getPluginContributions(pluginId) {
        const reg = this._pluginRegistrations.get(pluginId);
        if (!reg) return [];
        const cats = [];
        if (reg.commandIds && reg.commandIds.size) cats.push('command');
        if (reg.widgetIds && reg.widgetIds.size) cats.push('widget');
        if (reg.detailSectionIds && reg.detailSectionIds.size) cats.push('detail');
        if (reg.bookMemoTemplateIds && reg.bookMemoTemplateIds.size) cats.push('memo');
        if (reg.uiButtonIds && reg.uiButtonIds.size) cats.push('button');
        // theme は推定しない (イシュー#951): injectCSS は自分の部品に当てる物で、見た目を変えたかは登録からは分からない。見た目を変えるプラグインは manifest の categories に theme を書く
        if ((reg.bookFilters && reg.bookFilters.length) || (reg.activeFilters && reg.activeFilters.length)) cats.push('filter');
        if (this.smartShelves && this.smartShelves.list().some(e => e.pluginId === pluginId)) cats.push('shelf');
        if (['layout', 'color'].some(kind => this._articleThemes[kind].some(e => e.pluginId === pluginId))) cats.push('article');
        if (reg.exportTransforms && reg.exportTransforms.length) cats.push('export');
        if (reg.settingsRegistered) cats.push('settings');
        return cats;
    }

    // ===== エクスポート変換フック =====
    // fn: (state) => state  ※ state は exporter が組み立て中の構造
    registerExportTransform(fn) {
        if (typeof fn !== 'function') return;
        this._exportTransforms.push(fn);
    }

    _runExportTransforms(state) {
        return this._exportTransforms.reduce((acc, fn) => {
            try { return fn(acc) || acc; }
            catch (e) { console.error('[exportTransform] error:', e); return acc; }
        }, state);
    }

    // ===== 蔵書フィルタフック =====
    // fn: (books) => books  applyFilters の末尾で全フィルタを順次適用
    registerBookFilter(fn) {
        if (typeof fn !== 'function') return;
        this._bookFilters.push(fn);
    }

    // ===== しぼり込みの項目 (加算スロット・ADR-041/042・イシュー#982) =====
    // 項目の表は js/filter-items.js (window.FilterItems)。コアの項目の後ろに足す。
    // 選び・解除・印・空の時の字・設定の行 (しぼり込みに出す項目) はコアの項目と同じ道を通る。
    // unloadPlugin で外れると、その項目の選びも消えて当て直す (切った機能の絞り込みは効かない)。
    registerFilterItem(def, pluginId = this._pluginId) {
        const FI = (typeof window !== 'undefined' && window.FilterItems) || null;
        if (!FI) return null;
        const item = FI.register(def, pluginId);
        if (!item) {
            console.warn('[pluginAPI] registerFilterItem: id/label/options/match が足りないか、id が被っています', def && def.id);
            return null;
        }
        const id = item.id;
        return { id, refilter: () => this.refilterFilterItem(id) };
    }
    removeFilterItem(id) {
        const FI = (typeof window !== 'undefined' && window.FilterItems) || null;
        return !!(FI && FI.unregister(id));
    }
    /** 項目のデータが変わった: コアが節を描き直し、選べなくなったら選びを外し、その項目で絞っている時だけ当て直す */
    refilterFilterItem(id) {
        const app = this._app;
        if (app && typeof app._onFilterItemChanged === 'function') app._onFilterItemChanged(id);
    }

    _runBookFilters(books) {
        return this._bookFilters.reduce((acc, fn) => {
            try {
                const out = fn(acc);
                return Array.isArray(out) ? out : acc;
            } catch (e) {
                console.error('[bookFilter] error:', e);
                return acc;
            }
        }, books);
    }

    // ===== アクティブフィルタ宣言フック（属性プロバイダ。ADR-041/043） =====
    // プラグインが「自分は今、表示を絞り込んでいる」とコアに申告する。コアの空状態判定
    // (filterActive) が登録プロバイダにも尋ね、0 件時の文言と「すべて解除」の導線を正す。
    // { isActive: () => boolean, reset?: () => void, label?: string | () => string }
    //  - label と reset の両方が在れば、効いている間だけ条件の帯に札が出る。× は、その reset だけを呼ぶ。
    //    表示の切り替え (シリーズまとめ等) は label を渡さない (いつも帯が出たままになるため)。
    //  - reset() の契約: 状態クリアのみに留め、再描画 (refreshUI/applyFilters) は呼ばない。
    //    再描画はコアが「すべて解除」押下時に applyFilters で 1 回だけ行う (二重描画回避)。
    //  - reset() は冪等であること (複数回呼ばれても安全)。
    registerActiveFilter({ isActive, reset, label } = {}, pluginId = this._pluginId) {
        if (typeof isActive !== 'function') {
            console.warn('[pluginAPI] registerActiveFilter: isActive() function required');
            return null;
        }
        this._activeFilterSeq = (this._activeFilterSeq || 0) + 1;
        const entry = { isActive, reset: typeof reset === 'function' ? reset : null, label: label ?? null, pluginId, id: `plugin:${this._activeFilterSeq}` };
        this._activeFilters.push(entry);
        return entry;
    }
    removeActiveFilter(entry) {
        this._activeFilters = this._activeFilters.filter(e => e !== entry);
    }
    /**
     * 条件の帯に札を出す申告 (イシュー#1127)。[{ id, text, clear() }]
     * openedBy: いまの一覧を openBookshelf で開いたプラグイン。label を渡さない古い写しでも、その分は「プラグインの絞り込み」と出す
     * (利用者が押した物で絞られているのに、印が何も出ないのを防ぐ)
     */
    namedActiveFilters(openedBy = null) {
        const list = [];
        for (const e of this._activeFilters) {
            if (!e.reset) continue; // 外せない物に × は出さない
            try {
                if (!e.isActive()) continue;
                const text = String((typeof e.label === 'function' ? e.label() : e.label) ?? '').trim()
                    || (openedBy && e.pluginId === openedBy ? 'プラグインの絞り込み' : '');
                if (text) list.push({ id: e.id, text, clear: () => { try { e.reset(); } catch (err) { console.error('[activeFilter] reset error:', err); } } });
            } catch (err) { console.error('[activeFilter] label error:', err); }
        }
        return list;
    }
    /** コアの空状態判定が呼ぶ: いずれかのプラグインが現在フィルタ中か */
    isAnyFilterActive() {
        return this._activeFilters.some(e => {
            try { return !!e.isActive(); }
            catch (err) { console.error('[activeFilter] isActive error:', err); return false; }
        });
    }
    /** コアの「すべて解除」導線が呼ぶ: 登録プロバイダの reset を一括実行
     *  (再描画はコア側で 1 回だけ行う前提。各 reset は状態クリアのみに留める)。pluginId を渡すとそのプラグインの分だけ */
    resetActiveFilters(pluginId = null) {
        for (const e of this._activeFilters) {
            if (!e.reset || (pluginId && e.pluginId !== pluginId)) continue;
            try { e.reset(); }
            catch (err) { console.error('[activeFilter] reset error:', err); }
        }
    }

    // ===== ストレージ補助 =====
    // プラグインが同期先に任意ファイルを書きたい場合のヘルパー。
    // storage adapter 経由なので LocalFS / GitHub どちらでも動く。
    // 制限: plugins/<pluginId>/data/ 配下のみ許可
    _isStorageReady() {
        return typeof this._app._isSyncReady === 'function' && this._app._isSyncReady();
    }
    async writePluginFile(pluginId, relPath, text) {
        if (!pluginId || !relPath) throw new Error('pluginId と relPath が必要です');
        if (relPath.includes('..')) throw new Error('相対パスに .. は不可');
        if (!this._isStorageReady()) throw new Error('保存先が未接続です');
        const path = `plugins/${pluginId}/data/${relPath}`;
        await this._app.storage.syncBatch(
            [{ op: 'put', path, data: String(text == null ? '' : text), kind: 'text' }],
            { message: `chore(plugin): ${pluginId} data write` }
        );
    }

    // ===== ハイライト (イシュー#934) =====
    // 契約: 取り込んでいない・その本が無い→null／読めない・未接続→例外 (readPluginFile と同じ)
    _highlightsStore() {
        if (!this._isStorageReady()) throw new Error('保存先が未接続です');
        const s = this._app.highlights;
        if (!s) throw new Error('ハイライトの保存の口がありません');
        return s;
    }
    async getHighlights(asin) { return this._highlightsStore().get(asin); }
    /** ハイライトが1件以上在る asin の集合。データが無い時は null (読めない時は throw) */
    async getHighlightAsins() {
        // 読みは HighlightsStore に任せる (保存先が無い時は store が null／throw を返す)
        const store = this._app && this._app.highlights;
        if (!store) throw new Error('ハイライトの保存の口がありません');
        const data = await store.load();
        if (!data || !data.books || typeof data.books !== 'object') return null;
        const set = new Set();
        for (const [asin, b] of Object.entries(data.books)) {
            if (b && Array.isArray(b.items) && b.items.length > 0) set.add(asin);
        }
        return set;
    }
    async getHighlightsInfo() { return this._highlightsStore().info(); }

    // イシュー#990: 自分のデータのフォルダ (plugins/<id>/data/) の中だけ。dir も .. 不可
    _pluginDataPath(pluginId, relPath, { allowEmpty = false } = {}) {
        if (!pluginId) throw new Error('pluginId が必要です');
        const rel = String(relPath == null ? '' : relPath).replace(/^\/+|\/+$/g, '');
        if (!rel && !allowEmpty) throw new Error('relPath が必要です');
        if (rel.split('/').some((seg) => seg === '..' || seg === '.')) throw new Error('相対パスに .. は不可');
        if (!this._isStorageReady()) throw new Error('保存先が未接続です');
        return rel ? `plugins/${pluginId}/data/${rel}` : `plugins/${pluginId}/data`;
    }
    async listPluginFiles(pluginId, dir) {
        const path = this._pluginDataPath(pluginId, dir, { allowEmpty: true });
        const names = await this._app.storage.listFiles(path);
        return Array.isArray(names) ? names.map(String) : [];
    }
    async deletePluginFile(pluginId, relPath) {
        const path = this._pluginDataPath(pluginId, relPath);
        await this._app.storage.syncBatch([{ op: 'delete', path }], { message: `chore(plugin): ${pluginId} data delete` });
    }
    async openMarkdownEditor(pluginId, opts = {}) {
        const app = this._app;
        if (!app || typeof app._openMdFace !== 'function' || typeof document === 'undefined') return null;
        const o = opts || {};
        return app._openMdFace({
            owner: `plugin:${pluginId}`,
            title: String(o.title == null ? '' : o.title),
            value: String(o.value == null ? '' : o.value),
            placeholder: String(o.placeholder == null ? '' : o.placeholder),
            onChange: typeof o.onChange === 'function' ? o.onChange : null,
            onDone: typeof o.onDone === 'function' ? o.onDone : null,
            onClose: typeof o.onClose === 'function' ? o.onClose : null,
        });
    }

    async readPluginFile(pluginId, relPath) {
        if (!pluginId || !relPath) throw new Error('pluginId と relPath が必要です');
        if (relPath.includes('..')) throw new Error('相対パスに .. は不可');
        // 契約 (イシュー#809・ADR): ファイルが無い→null／読めない (通信・権限)・未接続→例外。
        // null を「無い」と信じて書き戻すプラグインが、読めなかった時に既存データを消さないため。
        if (!this._isStorageReady()) throw new Error('保存先が未接続です');
        return await this._app.storage.readText(`plugins/${pluginId}/data/${relPath}`);
    }
}

window.PluginEventBus = PluginEventBus;
window.BookshelfPluginAPI = BookshelfPluginAPI;
