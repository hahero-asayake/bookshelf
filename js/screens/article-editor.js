// 記事エディタ (js/screens/article-editor.js)
// イシュー#525 (U7): bookshelf.js の VirtualBookshelf が持っていた記事エディタ専用メソッド138個
// (_art* 132個 + openPublishPagesModal/closePublishPagesModal/
// _ensureFreeAffiliateConsent/_handleAdapterWriteStatus など=
// 中身は記事専用だが _art を名乗っていないもの。②判断=責務で決める。docs/char/u7-step1-scope.md §2/§7)
// を、ここへ移した(移動のみ・本文は1行も書き換えていない)。
//
// 取り付け方 (Plan A・docs/char/u7-step1-scope.md §7):
// 下の class 本体に書いたメソッドは、匿名クラスの prototype から記述子を取り出し、
// VirtualBookshelf.prototype へそのまま上書き定義する。class構文のまま(オブジェクトリテラルの
// カンマ区切りに変換しない)なので、各メソッドの見出し・本体は元のbookshelf.jsと一字一句同じ。
// 呼ばれる時の this は今までと同じ VirtualBookshelf インスタンスを指す
// (window.bookshelf._artXxx(...) などは無変更で動く・テストの直接呼び出し・上書きも同様)。
//
// 依存一覧(足場・docs/char/u7-step1-scope.md §3を参照。次の段=クラス化・注入の材料。今回はしない):
//  - VirtualBookshelf 側に残した、記事専用ではないメソッド:
//    _placeAnchoredMenu (汎用のメニュー位置決め・どの画面からも使う)
//    _openMdEditor/_ensureEasyMDELoaded/_mdeToolbarConfig/_mdeApplyToolbarLabels/
//    _mdeToggleHeadingMenu/_mdeCloseHeadingMenu/_mdeCurrentHeadingLevel/_mdeApplyHeadingLevel/
//    _mdeDestroyEditor/_mountFsHeader/openOrCreateBookMemo
//    (本の長文メモの編集でも同じMarkdown部品を使うため共有。記事専用ではない＝U8かそのあとの
//    共通部品の単位で扱う。呼び出し元を実測して確認済み・docs/char/u7-step1-scope.md §2)
//  - VirtualBookshelf 側の状態・入れ物(thisのまま読む): this.storage / this.publishArticleStore /
//    this.publishArticleGenerator / this.bookManager / this.bookshelfManager / this._surface() /
//    this.userData / SyncConfigManager(static import) / confirmDialog / BookshelfEscape.escapeHtml /
//    window.renderIcon / window.applyIcons
//  - プラグインとの橋: window.bookshelfAPI.getArticleThemes(kind) (globalの window.bookshelfAPI 経由。
//    this. ではないため、このファイルを分けても呼び方は変わらない)
//  - VirtualBookshelf のコンストラクタ(bookshelf.js 190〜280行)に this._art* の初期代入は無い
//    (実測・2026-11-04)。_artDraft/_artMode 等 約40種の状態は、下の各メソッドが初回に自分で作る
//    (例: _artSetupUI が this._artBound を代入)。状態の持ち主は今もVirtualBookshelf自身であり、
//    このファイルは別のインスタンスを持たない。コンストラクタ側の変更は無い。
//  - 他画面からこの一覧の名前を直接読み書きする箇所(bookshelf.js側に残る・無変更で動く):
//    js/nav-state.js:201(_artHistHandOver をwrap)。bookshelf.js 内の可視性変化ハンドラ・
//    URLルート表など。一覧は docs/char/u7-step1-scope.md §4 参照。

// イシュー#779: 一覧の並び順を端末が覚える鍵 (端末の下書き bookshelf_art_draft_* と同じ並び・同期しない)
const ART_LIST_SORT_KEY = 'bookshelf_art_list_sort';
const ART_LIST_DIRS_KEY = 'bookshelf_art_list_sort_dirs'; // 並び順ごとに選んだ向き { updated, created, title } (イシュー#1137)
const ART_LIST_SORT_NAMES = Object.freeze({ updated: '更新日', created: '作成日', title: 'タイトル' });
// イシュー#906: 記事の操作の途中の知らせと押せない見た目の理由の文
const ART_OP_NAMES = { publish: '送信', delete: '削除' };
const ART_BUSY_TITLE = '前の操作が終わるまで押せません';
// イシュー#908: 記事を書く入口の開く途中の字 (本の詳細のリンクの字・本棚の角の title)
const ART_START_BUSY_LABEL = '記事を開いています…';
// まとめて入れる本がこの冊数を超える時だけ確かめる (引き出しの「表示中のN冊を追加」と、本棚からの記事の作成・イシュー#1189)
const ART_ADD_CONFIRM_OVER = 50;
// イシュー#908: まとめ操作の種類の字 (途中に届いたカードの押下の知らせ)。tag は #784 のまとめてタグを付ける
const ART_BULK_OP_NAMES = Object.assign({ tag: 'タグ付け' }, ART_OP_NAMES);

// イシュー#1065 artFinish
const ART_REVERT_NONE = '開いてから変えた所はありません。';
const ART_FIN_BUSY_MS = 1000;      // 出る姿を組むのにこれを超えたら「出る姿を作成中」を出す (イシュー#1210)
const ART_NO_COVER_MAX = 5;        // 足りない物の行に並べる、表紙の無い本のタイトルの数
const ART_STATUS_FRESH_MS = 2500; // 変えた直後に「保存済み」を見せておく長さ

class _ArticleEditorMethods {
    /**
     * 記事単位の公開系操作 (push/削除) を直列化するガード (イシュー#374・案D、#906 で知らせを足した)。
     * 同じ記事の操作が実行中に2回目が来たら実行せず falsy を返す。黙って捨てずに「〜が終わっていません」の
     * warn の知らせを出す (#906 案C)。quiet (まとめての push の途中) の時は1本ごとに知らせを出さない
     * (まとめての側は帯のボタンが押せない間に走り、当たるのは単発の操作の途中だけ＝console に残す)。
     * 確認OKの後は _artBeginBusy で ⋯ の項目を押せない見た目にし、状態の行に進行を出す (#906 案A)。
     * 終わり (成功・失敗・途中の return のどれでも) は finally の _artEndBusy で押せる見た目と状態の行を戻す。
     * _artOpInFlight (Set) は常時テストが .size を読む＝名前と形を変えない。種類は _artOpKind (Map) に持つ。
     * @param {string} id
     * @param {function():Promise<*>} task
     * @param {{kind?: 'publish'|'delete', quiet?: boolean}} [opts]
     */
    async _artRunExclusive(id, task, { kind = '', quiet = false } = {}) {
        if (!this._artOpInFlight) this._artOpInFlight = new Set();
        if (!this._artOpKind) this._artOpKind = new Map();
        if (this._artOpInFlight.has(id)) {
            const a = this.publishArticleStore.get(id);
            const running = ART_OP_NAMES[this._artOpKind.get(id)] || '操作';
            const msg = `「${a ? a.title : ''}」の${running}が終わっていません。終わってから、もう一度押してください。`;
            if (quiet) console.warn('[art] 実行中のため飛ばしました:', id, running);
            else toast(msg, { type: 'warn' });
            return;
        }
        this._artOpInFlight.add(id);
        this._artOpKind.set(id, kind);
        try {
            return await task();
        } finally {
            this._artOpInFlight.delete(id);
            this._artOpKind.delete(id);
            this._artEndBusy(id);
        }
    }

    // イシュー#906 案A: 確認OKの後、その記事の操作が終わるまで ⋯ の push・削除を押せなくし、状態の行に進行を出す
    _artBeginBusy(id, text) {
        if (!this._artBusyText) this._artBusyText = new Map();
        this._artBusyText.set(id, text);
        if (this._artEditingId === id) {
            this._artSetSaveStatus(text);
            const st = document.getElementById('art-save-status'); if (st) st.classList.add('is-busy');
            this._artApplyBusyItems();
        }
    }
    _artEndBusy(id) {
        if (!this._artBusyText || !this._artBusyText.has(id)) return;
        this._artBusyText.delete(id);
        this._artApplyBusyItems();
        if (this._artEditingId !== id) return;
        const st = document.getElementById('art-save-status'); if (st) st.classList.remove('is-busy');
        // 状態の行を今の保存の状態へ戻す (#771 ④(b) の保存済みの時刻／公開中・未反映の変更あり)
        if (!this._artRefreshPublishBadge()) {
            const a = this.publishArticleStore.get(id);
            this._artSetSaveStatus(a && a.updatedAt && this._artSavedStampOn() ? this._artSavedStampText(a.updatedAt) : '');
        }
    }
    _artIsBusy(id) { return !!(this._artBusyText && this._artBusyText.has(id)); }
    // 編集の ⋯ の #art-del を、開いている記事が操作の途中なら押せない見た目にする (別の記事を開いた時も戻す)
    _artApplyBusyItems() {
        const busy = !!this._artEditingId && this._artIsBusy(this._artEditingId);
        // 操作の途中の記事を開いた時も状態の行に進行を出す (開いた時の保存の状態の上に重ねる)
        const st = document.getElementById('art-save-status');
        if (busy) { this._artSetSaveStatus(this._artBusyText.get(this._artEditingId)); if (st) st.classList.add('is-busy'); }
        else if (st) st.classList.remove('is-busy');
        const b = document.getElementById('art-del');
        if (!b) return;
        b.disabled = busy;
        if (busy) b.title = ART_BUSY_TITLE; else b.removeAttribute('title');
    }

    /**
     * export → 失敗時ロールバック、の共通パターン (_artPublishArticle/_artDelete が使う・
     * イシュー#374・案D)。published の update 自体は呼び出し元が行う (update成功
     * 直後に draft/badge へ即時反映するタイミングが関数ごとに異なるため、update はここに含めない)。
     * ユーザーに見える文言・toast・URL 案内は呼び出し元が組み立てる (ここでは出さない・
     * 設計書20番ノート§3制約・ADR-041/042＝コアの挙動は変えない)。
     * @param {string} id
     * @param {boolean} wasPublished ロールバック先の状態 (呼び出し元が変更前の値を渡す)
     * @param {object} opts { op: 'publish'|'unpublish' } (イシュー#896): 'publish' はこの記事だけを送り、'unpublish' はこの記事だけを公開先から消す (削除が使う)。
     * @returns {Promise<{ok:true, result:object} | {ok:false, reason:string, error?:Error, rollbackFailed?:boolean}>}
     */
    async _artExportOrRollback(id, wasPublished, { op }) {
        const r = await this._runPublishExport(op === 'unpublish' ? { unpublishIds: [id] } : { publishIds: [id] });
        if (r.ok) return { ok: true, result: r.result };
        let rollbackFailed = false;
        try {
            await this.publishArticleStore.update(id, { published: wasPublished });
        } catch (e) {
            rollbackFailed = true;
            console.error('公開状態のロールバックに失敗:', e);
        }
        return { ok: false, reason: r.reason, error: r.error, rollbackFailed };
    }

    // C2: ハブ無料プランで初めて公開する時、運営アフィリエイトタグが付く旨を明示し同意を取る。
    // 同意は settings.ackFreeAffiliate に記録し、以後は出さない。Plus は不要(true を返す)。
    // 公開先=github (自前 GitHub Pages) は運営タグを入れないので同意不要(true)。
    async _ensureFreeAffiliateConsent() {
        const cfg = SyncConfigManager.load();
        const target = (cfg.publish || {}).target === 'github' ? 'github' : 'hub';   // 既定=ハブに追随
        if (target !== 'hub') return true; // 自前サイトには運営タグを入れない
        const plan = (cfg.hub || {}).plan || 'free';
        if (plan === 'plus') return true;
        if (this.userData && this.userData.settings && this.userData.settings.ackFreeAffiliate) return true;
        const ok = await confirmDialog({
            title: '無料プランの広告について',
            message: '無料プランでは、記事の Amazon 商品リンクに運営（Asayake）のアソシエイト ID が付き、その収益は運営に入ります。\n\n自分の収益にしたい、または広告を付けたくない場合は Plus プランをご利用ください。',
            okLabel: '同意して送信', cancelLabel: 'やめる'
        });
        if (!ok) return false;
        try {
            if (!this.userData.settings) this.userData.settings = {};
            this.userData.settings.ackFreeAffiliate = true;
            await this.saveUserData();
        } catch (_) {}
        return true;
    }

    // ===== 記事エディタ (公開v2 S3, ADR-058 §11) =====

    async openPublishPagesModal() {
        const modal = document.getElementById('publish-pages-modal');
        if (!modal) return;
        if (!this.publishArticleStore) { toast('公開の準備ができていません。読み込み直します。', { type: 'error' }); return; }
        this._artSetupUI();
        // 未接続なら読込を試みない (dirHandle 未設定等の内部エラーをそのまま出さず、
        // 「未接続」の専用通知に任せる。§#art-store-notice)。接続済みでの読込失敗は
        // 「0件」と区別するため _artLoadError に保持し、一覧側でエラー行として出す。
        this._artLoadError = null;
        // イシュー#595: 閉じてすぐ開き直した時、まだ送っていない記事があれば読み直す前に送る。
        // 送れなければ読み直さない(読み直すとメモリにある未送信の記事を捨ててしまう)
        await this._artSettlePendingSave();
        let unsent = false;
        if (this._isSyncReady() && this.publishArticleStore.hasUnsavedChanges()) {
            unsent = !(await this._artFlushRemoteNow({ silent: true })).ok;
        }
        if (this._isSyncReady() && !unsent) {
            let loaded = false;
            // イシュー#771 H2: 送っている途中の書き込み (裏へ回った時の送信等) が終わってから読む。読みの応答が書き込みより
            // 古い中身を返すと、手元の一覧を書く前の中身で上書きしてしまう。記事のファイルに送っている途中の書き込みがある時だけ待つ
            // (行列全体は待たない＝最初の保存の前は他の書き込みの番待ちで一覧が開かなくなった・#771 step6 のリグレ)
            if (this.storage && typeof this.storage.waitPathWrite === 'function') await this.storage.waitPathWrite(window.PUBLISH_ARTICLES_PATH || 'private/publish/articles.json');
            try {
                await this.publishArticleStore.load();
                loaded = true;
            } catch (e) {
                this._artLoadError = e;
                console.error('公開記事の読込に失敗:', e);
            }
            // イシュー#599: 保存先へ届く前にタブが落ちた新規記事を、端末に残った下書きから作り直す
            // (読み込めた時だけ。読み込めなかった時は「一覧に無い」のか「読めなかった」のかを見分けられない)
            if (loaded) await this._artRecoverOrphanDrafts();
            // イシュー#785: 読めた時だけ、store に無い id の絵の控えを消す (読めない時に消すと全部消える)。待たない
            if (loaded) this._artOgpPrune();
        }
        this._artShowList();
        // イシュー#764: 引き出し (スマホの左ナビ) から開いた時は、引き出しを閉じてその段を公開の一覧へ引き継ぐ
        // (17表 K2・下のナビ「設定」#284 K2・設定へ移る時の _closeOverlaysForTransition #760 と同じ型)。
        // 閉じずに重ねると、上で設定を開いた時の引き出しの閉じが設定の push と合流して公開の一覧のエントリを
        // 上書きし、戻る1回で公開の一覧ごと閉じ、進むで引き出しが開いていた。閉じるのは await の後・
        // _surface().open と同じ同期の塊の中 (クリックの handler で先に閉じると、上の await の間に引き出しの
        // go(-1) が microtask で飛び、push→replace の引き継ぎが効かない＝#259 型)。開いていなければ何もしない
        this._closeDrawer();
        // 重なり管理役 (イシュー#367): 一覧は大 (lg)・編集に入ると全画面 (full・_artOpenEditor で setSize)。履歴は従来どおり _modalHistPush/Pop (hist:false)
        // 最初の行き先: 一覧なら最初の記事の行・記事が無ければ「新規作成」 (編集の段で開いた時は管理役の既定)
        this._closeFloatingFaces(); // 開くのを待つ間に開き直した「…」を、上に残さない (イシュー#1129)
        this._overlays().open(modal, { kind: 'modal', size: this._artMode === 'edit' || this._artMode === 'form' ? 'full' : this._artListSize(), hist: false, focus: (root) => this._artListFocusTarget(root) });
        if (typeof window.applyIcons === 'function') window.applyIcons(modal);
        // イシュー#468: #/publish を持たせる。閉じた時に戻す route (開く前にいた画面) を控える
        this._artPublishReturnRoute = (this.router && this.router.current) || { view: 'main' };
        this._surface().open('publish-pages-modal', { close: (o) => this.closePublishPagesModal(o), route: { view: 'publish' } });
    }

    closePublishPagesModal({ fromHistory = false } = {}) {
        // イシュー#511 X1 A-d: 編集画面(edit/form)を×・Escで出る時は、←(#art-back)と同じ行き先
        // (公開の一覧)にする。_artExitEditToListが保存のflushと段の畳み(_artShowList)を行う。
        // 戻る(fromHistory)はここに来ない(art-edit-mode/art-viewingの個別closerが先に段を1つずつ畳む・
        // イシュー#279の多段chainのまま=行き先は「開いた場所」で変えない)
        // artFinish: 閲覧の状態が無いので、保存できない間は ←・Esc のどれでもとどまり、出る道が無くなる。
        // 保存の失敗がもう出ている時の ×・Esc は、前の閲覧の状態と同じく閉じる (下書きは端末に残り、送り直しも続く)
        const failedShown = this._artFinishOn() && this._artMode === 'edit' && !!document.querySelector('#art-save-status.is-error');
        if (!fromHistory && !failedShown && (this._artMode === 'edit' || this._artMode === 'form')) {
            this._artExitEditToList({ ask: false });
            return;
        }
        // イシュー#595: 閲覧状態で題名などを打ってすぐ閉じた時も、保留中の保存を確定してすぐ送る
        // (閉じるのはawaitしない=行き先は変えない。送れなかった時の知らせは_artFlushRemoteが出す)
        // (イシュー#609: 本のメモの予約だけが残っている時も確定する=予約の有無は _artHasPendingSave で見る)
        if (this._artHasPendingSave()) this._artSettlePendingSave().then(() => this._artFlushRemoteNow()).catch(() => {});
        // イシュー#279: ×ボタンは閲覧状態からでも押せるため、残っている履歴段を先に畳む
        // (段を残したまま閉じると、次に開いた時や次回の戻る操作で不整合になる・②指示「段を残さない」)。
        this._artMode = 'view';
        this._artDropCanvasPress();
        // イシュー#779: 検索の語と絞り込みは一覧を閉じたら消す (次に開いた時に記事が消えたように見せない)。並び順は残す
        this._artListResetQuery();
        this._artCloseListSheet(); // イシュー#785 step5: 並び順と絞り込みの画面も一緒に閉じる
        this._artExitBulk(); // イシュー#785 step6: 選ぶ状態もやめる
        // イシュー#785: 一覧の絵の URL を外す (次に開いた時は控えから出す)
        this._artOgpRelease();
        this._overlays().close('publish-pages-modal', { reason: fromHistory ? 'history' : 'button' });
        // × / ESC は台帳が go(-1)・戻る由来 (fromHistory) は台帳が既に外している (旧 _modalHistPop と同じ規則)
        if (fromHistory) return;
        // イシュー#468: 記事サブ状態(art-edit-mode/art-viewing)と
        // publish-pages-modal自体を1 applyでまとめて外しつつ route を戻す(旧実装は個別 _modalHistPop を
        // 複数回=別々の apply 呼び出しに分離していた・#442 step3で広範囲が崩れた原因)
        this.nav.closePublish(this._artPublishReturnRoute || { view: 'main' });
    }

    _artSetupUI() {
        if (this._artBound) return;
        this._artBound = true;
        const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
        // 「←」はブラウザの「戻る」と同じ所に着く＝選択している間は、選択の状態だけを終える (設計書24 I-3 R1・L-2)
        on('publish-pages-close', 'click', () => { if (this._artBulkState().on) this._artExitBulk(); else this.closePublishPagesModal(); });
        on('art-new', 'click', () => { this._artExitBulk(); this._artListResetQuery(); this._artOpenEditor(null); });
        // イシュー#779: 一覧の検索・並べ替え・絞り込み。描き直すのは ul#art-list の中だけ (検索欄は描き直さない＝
        // 入力中のカーソルと変換を壊さない。#art-drawer-search と同じく input ごとに絞る)
        on('art-list-search', 'input', (e) => { this._artListState().query = e.target.value; this._artRenderList(); });
        // イシュー#785 step5: 検索の下の4つのボタン。［タグ］は段の表示の切り替え、［並び順］［絞り込み］は同じ下から出る画面
        on('art-list-tag', 'click', () => {
            const st = this._artListState();
            st.byTag = !st.byTag;
            if (!st.byTag) st.tag = '';
            this._artRenderList();
        });
        // イシュー#785 step6: ［選択］と下の帯。Esc・戻る・［終了］は選択の状態だけを終える (一覧は閉じない)
        on('art-list-select', 'click', () => { if (this._artBulkState().on) this._artExitBulk(); else this._artEnterBulk(); });
        on('art-bulk-all', 'click', () => this._artBulkSelectAll()); // イシュー#795
        on('art-bulk-end', 'click', () => this._artExitBulk());
        on('art-bulk-delete', 'click', () => this._artBulkDelete());
        on('art-bulk-tag', 'click', () => this._artOpenTagSheet({ bulk: this._artBulkIds() })); // イシュー#784
        on('art-bulk-publish', 'click', () => this._artBulkPublish());
        window.Surface.onEsc(document, (e) => {
            if (!this._artBulkState().on) return;
            const open = (id) => { const el = document.getElementById(id); return !!(el && !el.hidden); };
            if (open('art-list-sheet') || open('art-target-sheet') || open('art-tag-sheet') || open('art-row-menu') || open('art-head-menu') || document.querySelector('.cfm-overlay')) return;
            this._artExitBulk();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        on('art-list-sort-btn', 'click', () => this._artOpenListSheet());
        on('art-list-filter-btn', 'click', () => this._artOpenListSheet());
        const listSheet = document.getElementById('art-list-sheet');
        if (listSheet) listSheet.addEventListener('click', (e) => {
            if (e.target.closest('#art-list-dir')) { this._artToggleListDir(); return; }
            const it = e.target.closest('.art-ls-item');
            if (it) {
                const st = this._artListState();
                if (it.dataset.sort) {
                    st.sort = it.dataset.sort;
                    try { window.localStorage.setItem(ART_LIST_SORT_KEY, st.sort); } catch (_) { /* no-op: 覚えられなくても並べ替えは効く */ }
                } else if (it.dataset.filter) st.filter = it.dataset.filter;
                else if (it.dataset.group) { st.byTag = !st.byTag; if (!st.byTag) st.tag = ''; } // artFinish: ［タグ］のボタンの役目 (段で分ける) はここ
                this._artRenderList(); // 選ぶとすぐ一覧に効く (画面は開いたまま＝右上の × で閉じる)
                return;
            }
            if (e.target.closest('[data-close]')) this._artCloseListSheet();
        });
        // 画面が開いている時の Esc は画面だけを閉じる (一覧は閉じない)
        window.Surface.onEsc(document, (e) => {
            const sh = document.getElementById('art-list-sheet');
            if (!sh || sh.hidden) return;
            this._artCloseListSheet();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        on('art-list-clear', 'click', () => { this._artListResetQuery(); this._artRenderList(); });
        // イシュー#1065 artFinish: 「送り先の設定」。一覧の頭の「送り先」と「仕上げとpush」の送り先の行から開く。Esc はこの画面だけを閉じる
        on('art-push-dest', 'click', (e) => { if (e.target.closest('#art-dest-open')) this._artOpenTargetSheet(); });
        on('art-target-sheet', 'click', (e) => {
            const link = e.target.closest('.art-pub-link[data-settings]');
            if (link) { e.preventDefault(); this._openSettingsModal(link.dataset.settings); return; }
            if (e.target.closest('[data-close]')) this._artCloseTargetSheet();
        });
        window.Surface.onEsc(document, (e) => {
            const sh = document.getElementById('art-target-sheet');
            if (!sh || sh.hidden) return;
            this._artCloseTargetSheet();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        // イシュー#1065 artFinish: 「仕上げとpush」の広告の行と、押して開く1枚。Esc はこの画面だけを閉じる
        on('art-fin-ad-row', 'click', () => this._artOpenAdSheet());
        on('art-ad-sheet', 'click', (e) => { if (e.target.closest('[data-close]')) this._artCloseAdSheet(); });
        window.Surface.onEsc(document, (e) => {
            const sh = document.getElementById('art-ad-sheet');
            const target = document.getElementById('art-target-sheet');
            if (!sh || sh.hidden || (target && !target.hidden)) return; // 上に「送り先の設定」が重なっている時は、そちらが先
            this._artCloseAdSheet();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        // イシュー#779: 行の ⋯。項目は記事を開いた時の ⋯ と同じ関数を呼ぶ (確認の文・取り下げ・下書きの後始末を二重に書かない)。
        // Esc と枠外はメニューだけを閉じる (一覧は閉じない)。履歴の段は積まない (戻るは今どおり一覧を閉じ、メニューも一緒に閉じる)
        // イシュー#785 step4: 見出しの ⋯ (管理画面・無料プランの知らせ)。Esc と枠外は ⋯ だけを閉じる
        const headMenu = document.getElementById('art-head-menu');
        on('art-head-more', 'click', (e) => { e.stopPropagation(); this._artToggleHeadMenu(e.currentTarget); });
        if (headMenu) {
            headMenu.addEventListener('click', (e) => {
                // 項目 (管理画面を開く) はリンクそのものが新しいタブで開く
                if (e.target.closest('.art-more-item')) this._artCloseHeadMenu();
            });
            window.Surface.onOutside((e) => {
                if (headMenu.hidden) return;
                if (window.Surface.isOutside(e, headMenu, document.getElementById('art-head-more'))) this._artCloseHeadMenu();
            }, true);
            window.Surface.onEsc(document, (e) => {
                if (headMenu.hidden) return;
                this._artCloseHeadMenu();
                e.stopImmediatePropagation();
                e.preventDefault();
            }, true);
        }
        // イシュー#785 step4: 格子の時、無料プランの知らせは1行に畳み、押すと開く
        const freeNotice = document.getElementById('art-free-notice');
        if (freeNotice) freeNotice.addEventListener('click', () => {
            if (freeNotice.closest('.pp-cards-on')) freeNotice.classList.toggle('is-open');
        });
        const rowMenu = document.getElementById('art-row-menu');
        if (rowMenu) {
            rowMenu.addEventListener('click', (e) => {
                const b = e.target.closest('[data-row-act]');
                if (b && !b.disabled) this._artRowMenuAction(b.dataset.rowAct);
            });
            window.Surface.onOutside((e) => {
                if (rowMenu.hidden) return;
                if (window.Surface.isOutside(e, rowMenu, this._artRowMenuBtn)) this._artCloseRowMenu();
            }, true);
            window.Surface.onEsc(document, (e) => {
                if (rowMenu.hidden) return;
                this._artCloseRowMenu();
                e.stopImmediatePropagation();
                e.preventDefault();
            }, true);
        }
        this._artBindShelfGrips();
        // イシュー#1163: 本棚の全画面の、1冊の行の「…」。閉じ方は上の一覧の ⋯ と同じ (Esc と枠外はメニューだけを閉じ、全画面は閉じない)
        const itemMenu = document.getElementById('art-item-menu');
        if (itemMenu) {
            itemMenu.addEventListener('click', (e) => {
                const b = e.target.closest('[data-item-act]');
                if (b && b.getAttribute('aria-disabled') !== 'true') this._artItemMenuAction(b.dataset.itemAct);
            });
            window.Surface.onOutside((e) => {
                if (!itemMenu.hidden && window.Surface.isOutside(e, itemMenu, this._artItemMoreBtn())) this._artCloseItemMenu();
            }, true);
            window.Surface.onEsc(document, (e) => {
                if (itemMenu.hidden) return;
                this._artCloseItemMenu();
                e.stopImmediatePropagation();
                e.preventDefault();
            }, true);
        }
        on('art-back', 'click', () => this._artExitEditToList());
        // イシュー#595: タブを閉じる・裏に回る時も保留中の保存を確定する(js/bookshelf.js の記事のリモート flush と重なっても、
        // 予約が無ければ何もしない・送信中は publishArticleStore 側で1本にまとまる)
        const settleOnLeave = () => this._artSettleOnLeave();
        window.addEventListener('pagehide', settleOnLeave);
        window.addEventListener('beforeunload', settleOnLeave);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') settleOnLeave();
            else this._artRecheckWaiting();
        });
        this._artSetupDrawerShelfPicker();
        this._artBindViewportScroll(); // K-B (イシュー#276)
        // イシュー#268: ＋シート/ブロックの⋯メニューが開いていれば、Esc はそれだけを閉じる (エディタ本体は閉じない)
        window.Surface.onEsc(document, (e) => {
            const sheet = document.getElementById('art-add-sheet');
            const menu = document.getElementById('art-blk-menu');
            const lk = document.getElementById('art-look-sheet');
            if (sheet && !sheet.hidden) this._artCloseAddSheet();
            else if (lk && !lk.hidden) this._artCloseLookSheet();
            else if (menu && !menu.hidden) this._artCloseBlkMenu();
            else if (e.defaultPrevented) return; // つまみで動かしている間の Esc は、移動だけをやめる (ui/reorder.js が先に受けて印を付ける・イシュー#1163)
            else if (this._artMode === 'form' && !document.querySelector('.cfm-overlay') && !document.querySelector('.mde-heading-menu, .mde-table-menu') && !document.getElementById('art-drawer').classList.contains('is-open')) this._artCloseBlockFs(true);
            else return;
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        on('art-drawer-search', 'input', (e) => {
            this._artDrawerQuery = e.target.value.trim().toLowerCase();
            this._artRenderDrawer();
        });
        on('art-drawer-add-all', 'click', () => this._artOnDrawerAddAllClick());
        // 900px以下のボトムシート (イシュー#165・案C): スクリム/×/Esc で閉じる。
        // イシュー#166: 開く入口だった FAB は廃止・ブロック内の追加ボタン(art-book-pick/art-shelf-add)に一本化。
        on('art-sheet-scrim', 'click', () => this._artCloseSheet());
        on('art-sheet-close', 'click', () => this._artCloseSheet());
        // 900px超限定: 本の引き出しを畳む (イシュー#168)。開くのは本エリア常駐ボタン (_artOpenSheet 経由)。
        on('art-drawer-collapse-btn', 'click', () => this._artSetDrawerUserCollapsed(true));
        on('art-publish-header', 'click', () => this._artOpenPublishPanel());
        on('art-pub-close', 'click', () => this._artClosePublishPanel());
        on('art-pub-cancel', 'click', () => this._artClosePublishPanel());
        on('art-pub-go', 'click', () => this._artPublishFromPanel());
        on('art-pub-copy', 'click', () => this._artCopyPublishUrl());
        on('art-fin-to-list', 'click', () => this._artExitEditToList()); // artFinish: push の後の［一覧へ］(面の段は _artShowList が畳む)
        const pubModal = document.getElementById('art-publish-modal');
        if (pubModal) pubModal.addEventListener('click', (e) => { if (window.Surface.isBackdrop(e, pubModal)) this._artClosePublishPanel(); });
        // ⋯ メニュー (複製・公開の取消・削除)。ESC と枠外クリックはメニューだけを閉じる (エディタは閉じない)
        on('art-more-btn', 'click', (e) => { e.stopPropagation(); this._artToggleMoreMenu(); });
        window.Surface.onOutside((e) => {
            const menu = document.getElementById('art-more-menu');
            const btn = document.getElementById('art-more-btn');
            if (!menu || menu.hidden) return;
            if (btn && btn.contains(e.target)) return;
            this._artToggleMoreMenu(false);
        });
        window.Surface.onEsc(document, (e) => {
            const menu = document.getElementById('art-more-menu');
            if (!menu || menu.hidden) return;
            this._artToggleMoreMenu(false);
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        window.Surface.onEsc(document, (e) => {
            const side = document.getElementById('art-drawer');
            if (!side || !side.classList.contains('is-open')) return;
            // capture + stopImmediatePropagation: 全モーダル共通の Esc ハンドラ (594行, bubbling
            // フェーズ) が `.art-drawer` は `.modal` クラスを持たないため巻き込めず、モーダル自体を
            // 閉じてしまう (ui-standards NV-02「モーダル内モーダルは最前面だけ閉じる」)。シートが開いていなければ何もせず通常の Esc→モーダル閉じを妨げない。
            this._artCloseSheet();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        on('art-save-retry', 'click', async () => {
            // 前の形 (切り替え '0') でぶつかって止めている時は、上書きしてよいか確かめてから送る
            const overwrite = await this._artConfirmOverwrite();
            if (overwrite === null) return;
            await this._artFlushSave();
            await this._artFlushRemoteNow({ overwrite });
        });
        // イシュー#778: ぶつかった時の知らせ (閉じるまで消えない)
        on('art-merge-close', 'click', () => this._artMergeHideNotice());
        // 別の端末で削除されていた記事を残した時の［削除する］＝今の削除の道 (確認の箱つき)
        on('art-merge-delete', 'click', async () => {
            const el = document.getElementById('art-merge-notice');
            const id = el && el.dataset.origId;
            if (!id) return;
            await this._artFlushSave();
            const did = await this._artDelete(id);
            if (!did) return;
            this._artMergeHideNotice();
            if (this._artEditingId === id) this._artShowList({ skipSave: true });
        });
        on('art-merge-open-orig', 'click', () => {
            const el = document.getElementById('art-merge-notice');
            const orig = el && el.dataset.origId;
            this._artFlushSave().then(() => {
                this._artMergeHideNotice();
                if (orig && this.publishArticleStore.get(orig)) location.hash = '#/publish/' + orig;
            });
        });
        on('art-title', 'input', () => this._artOnTitleInput());
        on('art-preview', 'click', () => this._artPreview());
        // イシュー#268: 閲覧⇄編集トグル・＋シート・ブロックの⋯メニュー
        on('art-mode-edit', 'click', () => this._artSetMode('edit'));
        on('art-mode-done', 'click', () => this._artSetMode('view'));
        on('art-fs-done', 'click', () => this._artCloseBlockFs(true));
        on('art-look-btn', 'click', () => this._artOpenLookSheet());
        // 構成A (イシュー#276): 下部アクションバー (600px以下・編集状態)。見た目・公開・完了はヘッダーの
        // ハンドラをそのまま呼ぶ (同じ処理・置き場所だけ違う)。
        // イシュー#279: 「追加」ボタンはブロック間/末尾の「＋ここに追加」(.art-cv-ins-btn) と役割が
        // 重なるため撤去 (3ボタンに削減)。
        on('art-bar-look', 'click', () => this._artOpenLookSheet());
        on('art-bar-publish', 'click', () => this._artOpenPublishPanel());
        on('art-bar-done', 'click', () => this._artSetMode('view'));
        this._artBindTagSheet(); // イシュー#784: 題の下のタグの行とタグを選ぶ画面
        const lookSheet = document.getElementById('art-look-sheet');
        if (lookSheet) lookSheet.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) this._artCloseLookSheet(); });
        on('art-width-preview', 'click', () => { this._artToggleMoreMenu(false); this._artPreview(); }); // 履歴の段も畳む (イシュー#284)
        on('art-fs-cancel', 'click', () => this._artCloseBlockFs(false));
        const addSheet = document.getElementById('art-add-sheet');
        if (addSheet) {
            addSheet.addEventListener('click', (e) => {
                if (e.target.closest('[data-close]')) { this._artCloseAddSheet(); return; }
                const item = e.target.closest('.art-add-sheet-item');
                if (!item || item.disabled) return;
                // イシュー#276 step3: 文章も本棚・本と同じ全画面 (form モード) に入るため、
                // どの型でも追加シートの履歴1段をそのまま _artEditBlock の全画面へ引き継ぐ
                this._artCloseAddSheet({ keepHistory: true });
                // イシュー#1065: ＋を押した後にブロックが減っていても (別の端末の変更が合わさった・古い絵の＋を押した)、足した位置を読み違えない。
                // 位置が今の数を超えたままだと、ブロックは末尾に入るのに added が空になり、全画面が開かず、引き継ぐはずの段だけが残る
                const len = (this._artDraft.blocks || []).length;
                const at = this._artAddIndex == null ? len : Math.min(Math.max(0, this._artAddIndex), len);
                this._artInsertBlock(item.dataset.blockType, at);
                const added = (this._artDraft.blocks || [])[at];
                if (added) this._artEditBlock(added.id);
                // X3(イシュー#529・A-c): 本棚ブロックを足したら引き出しを開く(完了まで閉じない)。
                // handover(_artEditBlock内の_artHistHandOver・art-add-sheet→art-fsのrename)が終わった
                // 後に開くことで、段の積み順を常に art-fs(renameされた段)→art-sheet(新規push) に固定する
                // (#528で一度入れたaf26d73は逆順だったため、完了のgo(-1)が古い段へ戻りart-add-sheetが
                // 開き直る退行があった。back1回でart-sheetだけ畳めることを#529 step2で実測済み)。
                // 完了/キャンセル側はart-fs+art-sheetを1 applyで畳む(_artCloseBlockFs参照)
                if (added && added.type === 'shelf') this._artOpenSheet();
            });
        }
        const blkMenu = document.getElementById('art-blk-menu');
        if (blkMenu) blkMenu.addEventListener('click', (e) => {
            const b = e.target.closest('[data-blk-act]');
            if (b && !b.disabled) this._artBlkMenuAction(b.dataset.blkAct);
        });
        // モーダル内の要素がクリックの伝播を止めることがあるため、キャプチャ段階で枠外クリックを拾う
        window.Surface.onOutside((e) => {
            if (blkMenu && !blkMenu.hidden && window.Surface.isOutside(e, blkMenu)) this._artCloseBlkMenu();
        }, true);
        on('art-dup', 'click', async () => { if (!this._artEditingId) return; await this._artDuplicate(this._artEditingId); this._artToggleMoreMenu(false); this._artShowList(); }); // メニューの段も同じ操作の中で畳む (後から document の click が畳むと戻るが2回に割れ、webkit で一覧へ着かない)
        // イシュー#1065 artFinish: 記事の ⋯ に足した口 (出し分けは _artSyncMoreMenu)
        on('art-copy-url', 'click', () => this._artCopyArticleUrl());
        on('art-revert', 'click', () => this._artRevertToOpened());
        on('art-del', 'click', async () => { if (!this._artEditingId) return; const did = await this._artDelete(this._artEditingId); if (did) this._artShowList({ skipSave: true }); });
        // タグ入力: サジェスト表示・Enter で確定・外側クリックで閉じる
        on('art-tag-input', 'input', () => this._artRenderTagSuggest());
        on('art-tag-input', 'focus', () => this._artRenderTagSuggest());
        on('art-tag-input', 'keydown', (e) => this._artOnTagInputKeydown(e));
        window.Surface.onOutside((e) => {
            const wrap = document.querySelector('.art-tag-input-wrap');
            if (wrap && window.Surface.isOutside(e, wrap)) this._artHideTagSuggest();
            document.querySelectorAll('.art-add-menu').forEach(m => { if (window.Surface.isOutside(e, m.parentElement)) m.hidden = true; });
        });
        // プレビュー別画面 (開閉のみ。生成本体はプレビュー機能のステップで実装)
        on('pp-preview-close', 'click', () => this._artClosePreviewModal());
        on('pp-preview-device', 'click', () => this._artTogglePreviewDevice());
        on('pp-preview-retry', 'click', () => this._artRetryPreview());
        const pm = document.getElementById('pp-preview-modal');
        if (pm) pm.addEventListener('click', (e) => { if (window.Surface.isBackdrop(e, pm)) this._artClosePreviewModal(); });
    }

    // 編集画面を←・×・Escのどれで出ても同じ行き先・同じ保存にする(イシュー#511 X1 A-d・#497 D1に合わせ
    // 確認ダイアログは出さない)。出る前に保存をflushしきり(ローカル反映→リモートへ即送信)、成功した時だけ
    // 公開の一覧へ(_artShowListが編集/閲覧の段を畳む)。失敗した時は、閉じるかを確認の箱で聞く (イシュー#1189。
    // とどまるだけだと、スマホには出る道が無い)。×・Esc (ask:false) は今までどおり、1回目はとどまり、失敗が出ている間の2回目で閉じる
    async _artExitEditToList({ fromHistory = false, ask = true } = {}) {
        // イシュー#595: 閲覧状態でも同じにする(新規作成は閲覧状態で開き、題名はそのまま打てる。
        // 旧実装は編集/フォーム状態の時だけ確定したため、題名を入れて600ms以内に←で戻ると、
        // 記事がまだ作られていない一覧を描いていた)。失敗した時にとどまるのも編集状態と同じ。
        this._artTagLeave();
        await this._artSettlePendingSave();
        const r = await this._artFlushRemoteNow();
        if ((!r || !r.ok) && !(ask && this._artFinishOn() && await this._artConfirmLeaveUnsaved(r && r.error))) {
            // 保存できなかった=その場にとどまる。イシュー#771 artSwipeExit: 戻る(スワイプ)は履歴が先に1段動いているので、
            // 外れた段(閲覧・編集)を積み直して、←の「とどまる」と同じ見え方にする (画面とエラー表示はそのまま)
            // artFinish の段は1つで、false を返すと NavState が積み直す。ここでも積むと2つになり、次の「戻る」が1回何も起きない (イシュー#1189)
            if (fromHistory && !this._artFinishOn()) this._artRepushEditFaces();
            return false;
        }
        // イシュー#771 ② artEntryReturn: 本の詳細・本棚から書き始めた記事は、その入口へ帰る (公開の一覧も閉じる)
        if (this._artEntryRoute && this._artLeaveToEntry()) return fromHistory ? 'left' : true; // 'left'＝行き先は自分で決めた (NavState が着地の route を当てない)
        this._artShowList({ skipSave: true });
        return true;
    }

    // 保存できなかった時の「閉じる」の確認 (イシュー#1189)。別の箱 (食い違いの3択など) が出ている時は重ねずにとどまる。
    // 文は本当の事だけ: 端末の下書きに今の字が書けているか・通信が切れただけか (待てば送られるか) で変える
    async _artConfirmLeaveUnsaved(error) {
        if (document.querySelector('.cfm-overlay')) return false;
        const kept = this._artUnsentKeptOnDevice();
        const message = !kept ? '閉じると、書いた内容が失われます。'
            : `書いた内容はこの端末に残ります。${this._artFailedOffline(error) ? '\n通信が戻ると、もう一度保存します。' : ''}`;
        return confirmDialog({ title: '保存できていません', message, okLabel: '閉じる', danger: !kept });
    }

    // 保存の失敗が、通信が切れたため (電波なし・つながらない・時間切れ) か。サーバが断った時・ログイン切れ・食い違いは false
    _artFailedOffline(error) {
        if (window.OnlineWatcher && !window.OnlineWatcher.isOnline()) return true;
        return !!error && (['TypeError', 'AbortError', 'TimeoutError', 'NetworkError'].includes(error.name) || /タイムアウト/.test(error.message || ''));
    }

    // まだ保存先へ届いていない記事の全部について、端末の下書きに今の中身が書けているか (空きが無いと書けない)
    _artUnsentKeptOnDevice() {
        const store = this.publishArticleStore;
        const M = globalThis.PublishArticleMerge;
        if (!store || !M) return false;
        const norm = (o) => { const f = this._artEditFields(o); return { ...f, title: f.title || '無題の記事', tags: f.tags || [], blocks: f.blocks || [], sourceShelfId: f.sourceShelfId || null, adTag: f.adTag || null }; };
        return store.articles().every((a) => {
            const sent = store.deliveredArticle(a.id);
            if (sent && M.same(norm(sent), norm(a))) return true;
            try {
                const d = JSON.parse(localStorage.getItem(this._artLocalDraftKey(a.id)) || 'null');
                return !!(d && d.draft && M.same(norm(d.draft), norm(a)));
            } catch (_) { return false; }
        });
    }

    // イシュー#771 artSwipeExit: 編集・閲覧からの戻る(スワイプ)を ← と同じ関数・同じ行き先にする (スワイプ1回=←1回)
    _artSwipeExitOn() {
        const ART_SWIPE_EXIT_DEFAULT = true;
        return this._artFlagOn('artSwipeExit', ART_SWIPE_EXIT_DEFAULT);
    }

    // イシュー#771 ② artEntryReturn: ←・×・Esc・スワイプの行き先を、書き始めた本の詳細・本棚にする
    _artEntryReturnOn() {
        const ART_ENTRY_RETURN_DEFAULT = true;
        return this._artFlagOn('artEntryReturn', ART_ENTRY_RETURN_DEFAULT);
    }

    // 編集・閲覧の段を閉じる戻る (art-edit-mode / art-viewing の close fromHistory) の受け口
    _artOnEditFaceBack(o, fallback) {
        if (o && o.fromHistory && this._artSwipeExitOn()) return this._artExitEditToList({ fromHistory: true });
        return fallback(o);
    }

    // 送れなかった戻るの後に、外れた閲覧・編集の段を積み直す (_artShowEditor/_artSetMode と同じ open)
    _artRepushEditFaces() {
        const st = this._modalHistStack || [];
        const has = (id) => st.some((e) => e.id === id);
        if (!has('art-viewing')) this._surface().open('art-viewing', { close: (o) => this._artOnEditFaceBack(o, (x) => this._artShowList(x)), extra: { articleId: this._artEditingId }, route: { view: 'publish', id: this._artEditingId } });
        if (!this._artFinishOn() && (this._artMode === 'edit' || this._artMode === 'form') && !has('art-edit-mode')) this._surface().open('art-edit-mode', { close: (o) => this._artOnEditFaceBack(o, (x) => this._artCompleteEdit(x)), extra: { articleId: this._artEditingId } });
    }

    // イシュー#771 ②: 公開の一覧ごと閉じて入口 (控えた route) へ帰る。閉じ方は × と同じ closePublish (1 apply で記事の段も外す)。
    // 公開パネルが開いている等、closePublish が外さない段がある時は false (呼び出し元は一覧へ戻る今の形)
    _artLeaveToEntry() {
        const route = this._artEntryRoute;
        const st = this._modalHistStack || [];
        if (!route || st.some((e) => e.id === 'art-publish-modal')) return false;
        this._artEntryRoute = null;
        this._artCloseSheet();
        for (const id of ['art-edit-mode', 'art-viewing']) if (st.some((e) => e.id === id)) this._overlays().close(id, { reason: 'program' });
        this._artMode = 'view';
        document.getElementById('art-list-view').hidden = false;
        document.getElementById('art-edit-view').hidden = true;
        const content = document.querySelector('.art-modal-content');
        if (content) content.classList.remove('art-editing');
        this._overlays().setSize('publish-pages-modal', 'lg');
        this._overlays().close('publish-pages-modal', { reason: 'button' });
        this.nav.closePublish(route);
        return true;
    }

    // イシュー#279 (②承認4段構造の3→4): 一覧へ戻る唯一の経路。←ボタン・複製後・削除後・戻る操作
    // (popstate 経由の art-viewing close) のいずれから呼ばれても、まだ畳んでいない「編集状態」
    // 「閲覧状態」の履歴段をここで一括して畳む (history.back相当・②指示「段を残さない」)。
    // 編集中の変更はここで保存してから一覧へ戻す (②指示「編集中に一覧へ戻る時は保存してから戻る」)。
    // skipSave: 削除直後 (_artEditingId が既に削除済みの記事を指す) は保存するとエラーになるため呼び出し元が true を渡す。
    _artShowList({ skipSave = false } = {}) {
        this._artTagLeave();
        this._artDropUndoToast();
        this._artStatesStale = true; // 公開待ちの記事は、一覧を開くたびに1回読み直す (イシュー#1137)
        this._artEntryRoute = null; // イシュー#771 ②: 一覧に出たら入口の控えは消す (以後は一覧から開いた記事と同じ)
        this._artCloseSheet(); // ビュー切替でボトムシートも畳む (開いていなければ no-op)
        // イシュー#595: 戻る操作など await できない経路でも、保留中の保存を確定してから一覧を描き直す
        // (確定はawaitできないので、下の同期の描画のあとで、確定が済んだら一覧をもう一度描く)
        // artFinish: 開いている間はいつも編集の状態＝状態では決めず、予約が在る時だけ確定する (変えていなければ updatedAt を進めない)
        const settleByMode = this._artMode === 'form' || (this._artMode === 'edit' && !this._artFinishOn());
        if (!skipSave && (this._artSaveTimer || settleByMode)) {
            this._artFlushSave().then(() => {
                const lv = document.getElementById('art-list-view');
                if (lv && !lv.hidden) this._artRenderList();
            }).catch(() => {});
        }
        // イシュー#513 S6: 記事のサブ状態(art-viewing/art-edit-mode/art-publish-modal、将来増える
        // ものも含む)は1回のunwind操作でまとめて畳む(「一覧を出す=これらの段は残さない」という
        // 1つの決まりをSurface/NavState側に置く)。全幅化でPCでもこれらの面が段を積むように
        // なった結果、個別にSurface.closeを並べて閉じ忘れが1つでもあると、go(-n)の段数が実際の
        // 段数より少なくなり、着地点がずれてpopstateのreopenで古い面(art-viewing)が開き直って
        // しまう競合があった(実測・#513 step4：公開パネル(art-publish-modal)を開いたまま一覧に
        // 戻る経路で発生)。個別closeの数え漏れという問題のクラス自体をここで無くす。
        const st = this._modalHistStack;
        const ART_SUB_FACE_IDS = ['art-publish-modal', 'art-edit-mode', 'art-viewing'];
        const openArtSubFaces = st ? ART_SUB_FACE_IDS.filter((id) => st.some((e) => e.id === id)) : [];
        for (const id of openArtSubFaces) this._overlays().close(id, { reason: 'program' }); // 重なり(見た目)を先に外す
        if (this.nav && openArtSubFaces.length) this.nav.closeArtSubStates();
        this._artMode = 'view'; // 次に記事を開いた時の _artSetMode 判定のため状態を正規化
        this._artDropCanvasPress();
        this._overlays().handoffFocus('#art-edit-view', () => this._artListFocusTarget()); // 押したボタンが消える＝一覧の最初の行へ
        document.getElementById('art-list-view').hidden = false;
        document.getElementById('art-edit-view').hidden = true;
        const content = document.querySelector('.art-modal-content');
        if (content) content.classList.remove('art-editing');
        this._artApplyListSize(); // 一覧 = 大 (イシュー#367)・格子の PC は全画面 (#785 step8)
        // C2: ハブ公開かつ無料プランのときだけ、運営アフィリエイトタグが付く旨の注記を出す
        const notice = document.getElementById('art-free-notice');
        if (notice) {
            const cfg = SyncConfigManager.load();
            const target = (cfg.publish || {}).target === 'github' ? 'github' : 'hub';
            const plan = (cfg.hub || {}).plan || 'free';
            notice.hidden = !(target === 'hub' && plan !== 'plus');
            notice.classList.remove('is-open');
            const headNote = document.getElementById('art-head-free-note');
            if (headNote) headNote.hidden = notice.hidden;
        }
        this._artPlaceHeadActions();
        this._artRenderList();
        this._artSyncStickyTop();
    }

    // イシュー#785 step4 (ハヘロ 11/29 20:59「上部を畳む」): 格子の時は［＋新規］と ⋯ を見出しの右へ移す。
    // 管理画面と無料プランの知らせは ⋯ の中。切り替え artListTools が '0' なら一覧の上の元の場所へ戻す
    _artPlaceHeadActions() {
        const actions = document.querySelector('#art-list-view .pp-list-head-actions, #publish-pages-modal .modal-header .pp-list-head-actions');
        const hd = document.querySelector('#publish-pages-modal .modal-header');
        const home = document.querySelector('#art-list-view .pp-list-head');
        const content = document.querySelector('#publish-pages-modal .art-modal-content');
        if (!actions || !hd || !home) return;
        const on = this._artListToolsOn();
        if (on && actions.parentElement !== hd) hd.appendChild(actions);
        if (!on && actions.parentElement !== home) home.appendChild(actions);
        if (content) content.classList.toggle('pp-cards-on-hd', on);
        // イシュー#1065 artFinish: 頭は［新しい記事］だけ (⋯ の中身は「送り先の設定」へ)、道具は1行 (検索・並べ方・選ぶ)。出し分けは css .art-fin-list
        const fin = this._artFinishOn();
        if (content) content.classList.toggle('art-fin-list', fin && on);
        if (fin) {
            const lbl = document.querySelector('#art-new .pp-lbl-short');
            if (lbl) lbl.textContent = '新しい記事';
            const q = document.getElementById('art-list-search');
            if (q) q.placeholder = '記事を探す'; // 1行に畳んで欄が狭い (390 では前の長い例が途中で切れる)
            const hd2 = document.querySelector('#art-list-sheet .art-add-sheet-hd');
            if (hd2) hd2.textContent = '並び順と絞り込み';
            const ls = document.getElementById('art-list-sheet');
            if (ls) ls.setAttribute('aria-label', '並び順と絞り込み');
            this._artSetupTargetSheet();
        }
        this._artCloseHeadMenu();
    }

    _artToggleHeadMenu(btn) {
        const menu = document.getElementById('art-head-menu');
        if (!menu || !btn) return;
        if (!menu.hidden) { this._artCloseHeadMenu(); return; }
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        if (typeof window.applyIcons === 'function') window.applyIcons(menu);
        this._placeAnchoredMenu(btn, menu);
    }

    _artCloseHeadMenu() {
        const menu = document.getElementById('art-head-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        const btn = document.getElementById('art-head-more');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    // イシュー#785 step8 (ハヘロ 11/29 22:44「全画面で良い」): 格子 (artListTools on) の PC (>900px) は一覧も全画面 (記事を書く画面と同じ作り)。
    // スマホ・切り替え 0 は今までどおり大 (lg)。幅は開いた時・一覧へ戻った時に測る
    _artListSize() {
        const wide = !!(window.viewport && window.viewport.isWide());
        return this._artListToolsOn() && wide ? 'full' : 'lg';
    }

    // 一覧の大きさを付け直す。幅がスマホ/PC の境目を跨いだら、一覧が出ている間だけ付け直す (編集中は触らない)
    _artApplyListSize() {
        const content = document.querySelector('.art-modal-content');
        const size = this._artListSize();
        if (content) content.classList.toggle('art-list-full', size === 'full');
        this._overlays().setSize('publish-pages-modal', size);
        if (!this._artListSizeBound && window.viewport) {
            this._artListSizeBound = true;
            window.viewport.onChange(() => {
                const lv = document.getElementById('art-list-view');
                const c = document.querySelector('.art-modal-content');
                if (!lv || lv.hidden || !c || c.classList.contains('art-editing')) return;
                if (!this._overlays().has || !this._overlays().has('publish-pages-modal')) return;
                this._artApplyListSize();
                this._artSyncStickyTop();
                this._artSyncBulkUi(); // 帯の段の数も幅で変わる
            });
        }
    }

    // イシュー#785 step8 (ハヘロ 11/29 22:44「ついてくる所と送られる所の境目がわかりにくい」): 送り始めたら、
    // 付いてくる段 (検索・4つのボタン・件数の行) の下端に影を出す。送っていない時は今の見た目のまま
    _artSyncScrolledEdge() {
        const view = document.getElementById('art-list-view');
        const modal = document.getElementById('publish-pages-modal');
        if (!view || !modal) return;
        if (!this._artScrollEdgeBound) {
            this._artScrollEdgeBound = true;
            modal.addEventListener('scroll', (e) => {
                const t = e.target;
                if (!t || typeof t.contains !== 'function' || !t.contains(view)) return;
                view.classList.toggle('pp-scrolled', (t.scrollTop || 0) > 0);
                view.parentElement.classList.toggle('is-scrolled', (t.scrollTop || 0) > 0);
            }, true);
        }
        const content = document.querySelector('.art-modal-content');
        let y = 0;
        for (let el = view.parentElement; el && el !== document.body; el = el.parentElement) y = Math.max(y, el.scrollTop || 0);
        view.classList.toggle('pp-scrolled', y > 0 && !!content);
        view.parentElement.classList.toggle('is-scrolled', y > 0 && !!content);
    }

    // イシュー#785 step4: 検索の行が付いてくる位置＝見出しが上に貼り付いているならその下
    _artSyncStickyTop() {
        this._artSyncScrolledEdge();
        const view = document.getElementById('art-list-view');
        const content = document.querySelector('.art-modal-content');
        if (!view || !content) return;
        const hd = content.querySelector(':scope > .modal-header');
        const apply = () => {
            const stuck = hd && ['sticky', 'fixed'].includes(getComputedStyle(hd).position);
            const top = stuck ? Math.max(0, Math.round(hd.getBoundingClientRect().bottom - content.getBoundingClientRect().top)) : 0;
            view.style.setProperty('--pp-sticky-top', `${top}px`);
        };
        apply();
        // 開いた直後は面の出し入れの途中で高さが 0 のことがある＝描き終えた後にもう一度測る
        requestAnimationFrame(() => requestAnimationFrame(apply));
    }

    // イシュー#279 (②承認4段構造の3): 個別記事 (閲覧/編集) を履歴の1段にする。戻る=一覧に戻る
    // (_artShowList が保存・段の後始末まで一括で行う)。
    // 一覧の最初の行き先 (開いた時・エディタから一覧へ戻った時)。一覧が出ていない時は null (管理役の既定に任せる)
    _artListFocusTarget(root) {
        const r = root || document.getElementById('publish-pages-modal');
        const lv = document.getElementById('art-list-view');
        if (!r || !lv || lv.hidden) return null;
        return r.querySelector('#art-list .pp-card-art') || r.querySelector('#art-list .pp-row [data-act="edit"]') || r.querySelector('#art-new:not([disabled])');
    }

    _artShowEditor() {
        // 押した一覧の行が消える＝エディタの頭 (閲覧なら「編集」) へ移す
        this._overlays().handoffFocus('#art-list-view', () => {
            const v = document.getElementById('art-edit-view');
            return v && [...v.querySelectorAll('#art-mode-edit, #art-mode-done, button, [href], input, select, textarea')].find((el) => el.offsetParent !== null);
        });
        document.getElementById('art-list-view').hidden = true;
        document.getElementById('art-edit-view').hidden = false;
        const content = document.querySelector('.art-modal-content');
        if (content) content.classList.add('art-editing');
        // 編集 = 全画面 (full・イシュー#367)。PC の幅は .art-modal-content.art-editing の専用ルール (min(1240px, 100vw-40px)) が優先、≤600px は元から全画面
        this._overlays().setSize('publish-pages-modal', 'full');
        // イシュー#468: 記事個別ページを開く操作そのものに #/publish/<id> への route 変化を1 applyで乗せる
        // (新規記事は _artOpenEditor が確定した仮id・既存記事は実id。編集/閲覧のサブ状態はURLで区別しない、ADR-147)
        this._surface().open('art-viewing', { close: (o) => this._artOnEditFaceBack(o, (x) => this._artShowList(x)), extra: { articleId: this._artEditingId }, route: { view: 'publish', id: this._artEditingId } });
    }

    // 記事の中の本の状態 (イシュー#669)。蔵書 (this.books) に無く除外一覧にある本は「除外中」＝公開に出ない
    // (generator の publishableLibMap と同じ決まり)。除外中の本の書誌は、除外を含む library (_storage.libraryBooks) から引く。
    // 記事の本の表示 (ブロック・全画面・引き出し)・冊数・公開前チェックは、ここだけで判定する。
    _artBookState(asin) {
        const book = (this.books || []).find(b => b.asin === asin);
        if (book) return { book, excluded: false };
        const st = (this.userData && this.userData._storage) || {};
        const excluded = Array.isArray(st.exclusions) && st.exclusions.includes(asin);
        const lib = excluded && Array.isArray(st.libraryBooks) ? st.libraryBooks.find(b => b.asin === asin) : null;
        return { book: lib || null, excluded };
    }

    // イシュー#779: 一覧の検索・並べ替え・絞り込みの状態。検索の語と絞り込みは一覧を開いている間だけ (閉じる・新規作成・
    // 複製で消す)。並び順と向きだけ端末が覚える (ART_LIST_SORT_KEY・ART_LIST_DIRS_KEY)。記事のデータ (articles.json) には何も足さない
    _artListState() {
        if (!this._artListUi) {
            let sort = 'updated';
            const dirs = {};
            try {
                const v = window.localStorage.getItem(ART_LIST_SORT_KEY);
                if (v && window.PublishArticleList && window.PublishArticleList.SORTS.includes(v)) sort = v;
                const kept = JSON.parse(window.localStorage.getItem(ART_LIST_DIRS_KEY) || 'null');
                for (const k of Object.keys(ART_LIST_SORT_NAMES)) if (kept && ['asc', 'desc'].includes(kept[k])) dirs[k] = kept[k];
            } catch (_) { /* no-op: 既定の並び */ }
            // byTag (［タグ］の段の表示) と tag (段の頭で選んだタグ) は検索の語と同じ寿命 (イシュー#785 step5・端末に覚えない)
            this._artListUi = { query: '', filter: 'all', sort, dirs, byTag: false, tag: '' };
        }
        return this._artListUi;
    }

    // 今の並び順の向き。選んだ事が無い並び順は、始まりの向き (日付は新しい順・タイトルは昇順)
    _artListDir() {
        const st = this._artListState();
        return st.dirs[st.sort] || window.PublishArticleList.SORT_START[st.sort];
    }

    // 向きを逆にして、その並び順の分だけを端末に覚える (並び順 ART_LIST_SORT_KEY と同じ所)
    _artToggleListDir() {
        const st = this._artListState();
        st.dirs[st.sort] = this._artListDir() === 'asc' ? 'desc' : 'asc';
        try { window.localStorage.setItem(ART_LIST_DIRS_KEY, JSON.stringify(st.dirs)); } catch (_) { /* no-op: 覚えられなくても並べ替えは効く */ }
        this._artRenderList();
    }

    _artListDirFace() {
        return this._sortDirectionFace(this._artListState().sort !== 'title', this._artListDir() === 'asc');
    }

    _artListResetQuery() {
        const st = this._artListState();
        st.query = '';
        st.filter = 'all';
        st.byTag = false;
        st.tag = '';
        const input = document.getElementById('art-list-search'); if (input) input.value = '';
    }

    // ===== イシュー#785 step6: 選んでまとめて消す (切り替え artListBulk)。選べるのは未公開の記事だけ =====
    // 選んだ id は検索・絞り込み・段を変えても残る (見えていない物も数える)。一覧を閉じる・［終了］・Esc・戻る・新しい記事で終わる。端末には覚えない
    _artBulkState() {
        if (!this._artBulk) this._artBulk = { on: false, picked: new Set(), busy: false };
        return this._artBulk;
    }

    // 今選んでいる記事の id (在る物すべて・保存の順)。#784 の「まとめてタグを付ける」もこれを読む。
    // which='unpublished' は削除・公開の対象 (未公開)、'published' は公開の取消の対象 (公開中)。混ざった選択ではできる物だけに効かせる
    _artBulkIds(which = 'all') {
        const b = this._artBulkState();
        if (!b.on) return [];
        return this.publishArticleStore.articles()
            .filter(a => a && b.picked.has(String(a.id)) && (which === 'all' || (which === 'published' ? !!a.published : !a.published)))
            .map(a => a.id);
    }

    _artEnterBulk() {
        const b = this._artBulkState();
        if (b.on || !this._artListBulkOn() || !this._isSyncReady()) return;
        b.on = true;
        b.picked = new Set();
        this._artCloseRowMenu();
        const bar = document.getElementById('art-bulk-bar');
        if (bar) bar.hidden = false;
        document.body.classList.add('art-selecting'); // 知らせを帯の上に出す (css)
        this._artWatchBulkBar(bar);
        this._surface().open('art-bulk-bar', { close: (o) => this._artExitBulk(o) });
        this._artRenderList();
    }

    _artExitBulk({ fromHistory = false } = {}) {
        const b = this._artBulkState();
        if (!b.on) return;
        b.on = false;
        b.picked = new Set();
        const bar = document.getElementById('art-bulk-bar');
        const inBar = !!(bar && bar.contains(document.activeElement));
        if (bar) bar.hidden = true;
        document.body.classList.remove('art-selecting');
        this._surface().close('art-bulk-bar', { fromHistory });
        this._artRenderList();
        if (inBar) { const t = document.getElementById('art-list-select'); if (t && t.getClientRects().length) t.focus({ preventScroll: true }); }
    }

    // 帯の今の高さを --ab-h に写す。理由の行と幅で変わるので、測って追う (知らせの位置が読む)
    _artWatchBulkBar(bar) {
        if (!bar || this._artBulkBarRo || typeof ResizeObserver !== 'function') return;
        this._artBulkBarRo = new ResizeObserver(() => {
            if (bar.offsetHeight) document.body.style.setProperty('--ab-h', `${bar.offsetHeight}px`);
        });
        this._artBulkBarRo.observe(bar);
    }

    // まとめての操作が終わった後 (設計書24 L-2・ADR-272): 0件に戻し、選択の状態は続ける。記事が1件も無くなった時は終わる。
    // 途中で失敗した時はここを通さない (送れなかった記事を選択したまま残す)
    _artAfterBulkOp() {
        const b = this._artBulkState();
        if (!b.on) { this._artRenderList(); return; }
        const focusTo = (...ids) => {
            const at = document.activeElement;
            if (at && at !== document.body && at.getClientRects().length && !at.disabled) return;
            const to = ids.map((id) => document.getElementById(id)).find((el) => el && !el.disabled && el.getClientRects().length);
            if (to) to.focus({ preventScroll: true });
        };
        if (!this.publishArticleStore.articles().length) {
            this._artExitBulk();
            focusTo('art-list-select', 'art-new');
            return;
        }
        b.picked = new Set();
        this._artRenderList();
        focusTo('art-bulk-all', 'art-bulk-end');
    }

    // 押したカードを選ぶ／外す。同じ記事のカードが2枚ある時 (［タグ］の段) は全部に付ける。描き直さない (絵をちらつかせない)
    _artBulkToggle(id) {
        const b = this._artBulkState();
        const a = this.publishArticleStore.get(id);
        if (!b.on || !a) return;
        if (b.busy) {
            // イシュー#908 (ADR-210 案C): まとめ操作の途中に届いた押下は捨てずに知らせる (選択は変えない)
            toast(`まとめての${ART_BULK_OP_NAMES[b.busyKind] || '操作'}が終わっていません。終わってから、もう一度押してください。`, { type: 'warn' });
            return;
        }
        const key = String(id);
        if (b.picked.has(key)) b.picked.delete(key); else b.picked.add(key);
        this._artBulkMarkCards(new Set([key]));
        this._artSyncBulkUi();
    }

    // イシュー#908: まとめ操作の途中の印の上げ下げはここだけ (kind＝'publish'|'delete'|'tag'、終わりは null)。
    // カードの押せない見た目もここで当てる (描き直しはしない＝各所の描き直しの順は変えない)
    _artBulkSetBusy(kind) {
        const b = this._artBulkState();
        b.busy = !!kind;
        b.busyKind = kind || null;
        this._artApplyBulkBusyCards();
    }

    // イシュー#908 (ADR-210 案A): まとめ操作の途中は、一覧のカードの選ぶボタンを押せない見た目にする (aria-disabled＋理由の title)。
    // 押下は届ける (_artBulkToggle が知らせる)。戻すのは data-bulk-busy の付いた物だけ (公開中のため選べないカードの aria-disabled は触らない)
    _artApplyBulkBusyCards() {
        const b = this._artBulkState();
        const busy = !!(b.on && b.busy);
        document.querySelectorAll('#art-list .pp-row [data-act="edit"]').forEach(el => {
            if (busy) {
                if (el.hasAttribute('data-bulk-busy') || el.getAttribute('aria-disabled') === 'true') return;
                el.setAttribute('data-bulk-busy', '');
                el.setAttribute('aria-disabled', 'true');
                el.title = ART_BUSY_TITLE;
            } else if (el.hasAttribute('data-bulk-busy')) {
                el.removeAttribute('data-bulk-busy');
                el.removeAttribute('aria-disabled');
                el.removeAttribute('title');
            }
        });
    }

    // カードの選んだ印を picked に合わせる (keys の記事だけ・同じ記事のカードが2枚ある段では全部)。描き直さない
    _artBulkMarkCards(keys) {
        const b = this._artBulkState();
        document.querySelectorAll('#art-list .pp-card').forEach(li => {
            if (!keys.has(li.dataset.id)) return;
            const on = b.picked.has(li.dataset.id);
            li.classList.toggle('is-picked', on);
            const btn = li.querySelector('.pp-card-art');
            if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    // イシュー#795: ［すべて選択］。対象は今の検索・絞り込み・タグの段で表示されている記事だけ (_artListShownIds)。
    // 表示中が全部選ばれていれば表示中だけを外す (［選択をすべて解除］)。見えていない選択には触らない
    _artBulkSelectAll() {
        const b = this._artBulkState();
        if (!b.on || b.busy) return;
        const ids = this._artListShownIds || [];
        if (!ids.length) return;
        const all = ids.every(id => b.picked.has(id));
        ids.forEach(id => { if (all) b.picked.delete(id); else b.picked.add(id); });
        this._artBulkMarkCards(new Set(ids));
        this._artSyncBulkUi();
    }

    // ［すべて選択］の字と押せるかを今の表示と選択に合わせる
    _artSyncBulkAllBtn() {
        const btn = document.getElementById('art-bulk-all');
        if (!btn) return;
        const b = this._artBulkState();
        if (!b.on) return;
        const ids = this._artListShownIds || [];
        const all = ids.length > 0 && ids.every(id => b.picked.has(id));
        btn.textContent = all ? '選択をすべて解除' : 'すべて選択';
        btn.disabled = !ids.length || b.busy;
    }

    // ［選択］のボタンと帯を今の状態に合わせる
    _artSyncBulkUi() {
        const b = this._artBulkState();
        const btn = document.getElementById('art-list-select');
        const avail = this._artListBulkOn();
        if (btn) {
            btn.classList.toggle('is-off', !avail);
            btn.disabled = !avail;
            btn.setAttribute('aria-pressed', b.on ? 'true' : 'false');
            btn.classList.toggle('is-active', b.on);
        }
        const bar = document.getElementById('art-bulk-bar');
        if (bar) bar.hidden = !b.on;
        const view = document.getElementById('art-list-view');
        if (view) view.classList.toggle('pp-bulk-on', b.on);
        this._artSyncBulkAllBtn();
        this._artApplyBulkBusyCards();
        if (!b.on) return;
        const n = this._artBulkIds().length;
        const nUnpub = this._artBulkIds('unpublished').length;
        const nPub = this._artBulkIds('published').length;
        const count = document.getElementById('art-bulk-count');
        if (count) count.textContent = n ? `${n}件を選択中` : '0件';
        const none = document.getElementById('art-bulk-none');
        if (none) none.hidden = n > 0;
        // 段の数は幅だけで決める (901px 以上は1段。一覧は全画面なので、左右の列に挟まれる事が無い)
        bar.classList.toggle('is-two', !(window.viewport && window.viewport.isWide()));
        const set = (id, dis) => { const el = document.getElementById(id); if (el) el.disabled = dis; };
        set('art-bulk-delete', !nUnpub || b.busy);
        // イシュー#795:［push］は、未push・変更あり・push済のどれでも1本選べば押せる
        set('art-bulk-publish', !n || b.busy);
        // イシュー#784: まとめてタグを付ける (artTagRow が新しい形の時だけ)
        const tagBtn = document.getElementById('art-bulk-tag');
        if (tagBtn) { tagBtn.hidden = !this._artTagRowOn(); tagBtn.disabled = !n || b.busy || !this._isSyncReady(); }
        // 削除できない理由の行は、push済の記事が1件でも入っている間だけ出す (設計書24 L-2)
        const note = document.getElementById('art-bulk-note');
        if (note) note.hidden = !nPub;
        const del = document.getElementById('art-bulk-delete');
        if (del) { if (nPub) del.setAttribute('aria-describedby', 'art-bulk-note'); else del.removeAttribute('aria-describedby'); }
    }

    // 確認の文の題の並び (先頭5件・ほか N件)
    _artBulkTitleLines(ids) {
        const store = this.publishArticleStore;
        const titles = ids.map(id => (store.get(id) || {}).title || '無題の記事');
        return titles.slice(0, 5).map(t => `・${t}`).join('\n') + (titles.length > 5 ? `\nほか ${titles.length - 5}件` : '');
    }

    // まとめて公開で、公開の途中に別の版ができて止めた本数の行 (0本なら空)。止めた記事は選んだまま
    _artBulkStoppedLine() {
        const n = this._artBulkStoppedIds ? this._artBulkStoppedIds.size : 0;
        this._artBulkStoppedIds = null;
        return n ? `${n}件は別の端末でも同じ段落が直されていたため、送信を止めました。` : '';
    }

    // まとめて push (イシュー#785 step7・#795)。選んだ記事の全部 (未push・変更あり・push済) が対象。
    // イシュー#896: 未push は1件ずつ _artPublishArticle (確かめ・同意・別の版の検出が1件ごと) で送り、push 済みの分は1回の送りでまとめて送る。
    // 途中で失敗したら、そこで止めて「N件中M件」と出す (N は選択した数＝N−M が帯の件数と合う)。push 済みの記事が送れたかは lastBuiltAt が押した時より後かで見る。
    // できた分は選択から外し、残りは選んだまま
    async _artBulkPublish() {
        const b = this._artBulkState();
        const store = this.publishArticleStore;
        const L = window.PublishArticleList;
        if (!b.on || b.busy || !L) return;
        const plan = L.bulkPublishPlan(store.articles(), b.picked);
        const fresh = plan.fresh.map(a => a.id);
        const pub = plan.changed.concat(plan.same).map(a => a.id);
        const all = fresh.concat(pub);
        if (!all.length) return;
        const ok = await confirmDialog({ title: '記事を送信', message: `選択した${all.length}件を送信します。${this._artPushConfirmLine()}\n\n${this._artBulkTitleLines(all)}`, okLabel: '送信' });
        if (!ok || !b.on || b.busy) return;
        const t0 = Date.now();
        this._artBulkSetBusy('publish');
        this._artSyncBulkUi();
        // 1秒以上かかる操作の合図 (ui-standards FB-01)
        const btn = document.getElementById('art-bulk-publish');
        const orig = btn ? btn.innerHTML : '';
        if (btn) { btn.innerHTML = '<span class="h-icon" data-icon="loader" data-icon-size="14"></span>送信しています…'; if (window.applyIcons) window.applyIcons(btn); }
        this._artBulkPublishNotes = [];
        this._artBulkStoppedIds = new Set();
        this._pushPendingGate = []; // イシュー#973: 公開待ちの知らせは終わりに1回 (_runPublishExport が溜める)
        this._pushPrivateIds = []; // イシュー#1086: 非公開のままの知らせも同じ
        let done = 0;
        let failed = null;
        let exportFailed = false;
        try {
            for (const id of fresh) {
                try { await this._artPublishArticle(id, { quiet: true }); } catch (e) { console.error('記事の公開に失敗:', e); }
                if (this._artBulkStoppedIds.has(String(id))) continue; // 別の版ができて止めた (選んだまま・最後に本数を出す)
                const a = store.get(id);
                if (!a || !a.published) { failed = a || { title: '' }; break; }
                done++;
                b.picked.delete(String(id));
            }
            // 選んだ push 済みの分を1回でまとめて送る (イシュー#896)
            if (!failed && pub.length) {
                let r = null;
                try { r = await this._runPublishExport({ publishIds: pub }); } catch (e) { console.error('記事の再公開に失敗:', e); }
                if (!r || !r.ok) exportFailed = true; // 知らせは _runPublishExport が自分で出す
                else if (r.result && Array.isArray(r.result.errors) && r.result.errors.length) this._artBulkPublishNotes.push(`(注意 ${r.result.errors.length} 件)`);
            }
        } finally {
            this._artBulkSetBusy(null);
            if (btn && btn.isConnected) { btn.innerHTML = orig; if (window.applyIcons) window.applyIcons(btn); }
            const pendingGate = this._pushPendingGate;
            this._pushPendingGate = null;
            const pendingMsg = (pendingGate && pendingGate.length && window.BookshelfExporter) ? window.BookshelfExporter.pushPendingMessage(pendingGate) : null;
            if (pendingMsg) toast(pendingMsg, { type: 'warn' });
            const privateIds = this._pushPrivateIds || [];
            this._pushPrivateIds = null;
            const privateMsg = window.BookshelfExporter ? window.BookshelfExporter.pushPrivateMessage(privateIds.length, { bulk: true }) : null;
            if (privateMsg) toast(`${privateMsg}\n${this._artBulkTitleLines(privateIds)}`, { type: 'warn' });
        }
        // 公開中の記事は lastBuiltAt が押した時より後なら反映済み
        const missed = [];
        for (const id of pub) {
            const a = store.get(id);
            if (a && (Number(a.lastBuiltAt) || 0) >= t0) b.picked.delete(String(id));
            else missed.push(id);
        }
        const notes = this._artBulkPublishNotes || [];
        this._artBulkPublishNotes = null;
        const stopped = this._artBulkStoppedLine();
        if (failed) {
            this._artRenderList();
            this._artSyncBulkUi();
            toast(`${all.length}件中${done}件を送信し、「${failed.title || '無題の記事'}」で止まりました（残りは選択したまま）。${stopped ? `\n${stopped}` : ''}`, { type: 'error' });
            this._artPickTargetIfAsked(failed.id);
            return;
        }
        if (exportFailed) {
            this._artRenderList();
            this._artSyncBulkUi();
            this._artPickTargetIfAsked(pub[0]);
            return;
        }
        if (missed.length) {
            this._artRenderList();
            this._artSyncBulkUi();
            toast(`${missed.length}件を送信できませんでした（残りは選択したまま）。\n${this._artBulkTitleLines(missed)}${stopped ? `\n${stopped}` : ''}`, { type: 'error' });
            return;
        }
        if (stopped) {
            this._artRenderList();
            this._artSyncBulkUi();
            toast(`${(done || pub.length) ? '記事を送信しました。\n' : ''}${stopped}${notes.length ? `\n${notes.join('\n')}` : ''}`, { type: 'warn' });
            return;
        }
        this._artAfterBulkOp();
        toast(`${all.length}件を送信しました。${notes.length ? `\n${notes.join('\n')}` : ''}`, { type: 'success' });
    }

    async _artBulkDelete() {
        const b = this._artBulkState();
        const store = this.publishArticleStore;
        const ids = this._artBulkIds('unpublished');
        if (!b.on || b.busy || !ids.length) return;
        const skip = this._artBulkIds('published').length;
        const ok = await confirmDialog({ title: '記事を削除', message: `${ids.length}件の記事を削除します。取り消せません。${skip ? `\n送信済の${skip}件は削除しません。` : ''}\n${this._artBulkTitleLines(ids)}`, okLabel: '削除', danger: true });
        if (!ok || !b.on) return;
        this._artBulkSetBusy('delete');
        this._artSyncBulkUi();
        let r;
        try {
            // 保存先への書き込みは1回。失敗したら store が手元を戻す (何も消えない)
            r = await store.removeMany(ids);
        } catch (e) {
            this._artBulkSetBusy(null);
            toast('削除できませんでした。保存先への接続を確認してください。', { type: 'error' });
            console.error('記事の削除に失敗:', e);
            this._artRenderList(); // 選んだまま残す
            return;
        }
        this._artBulkSetBusy(null);
        this._artForgetDeleted(r.removed);
        this._artAfterBulkOp();
        if (r.kept.length) toast(`${r.removed.length}件を削除し、別の端末で変更された${r.kept.length}件は残しました。`, { type: 'warn' });
        else toast(`${r.removed.length}件を削除しました。`, { type: 'success' });
    }

    // 消した記事の後始末 (1件の削除とまとめての削除で同じ)：端末の下書き・新規の印 (イシュー#599)・一覧の絵の控えと URL (イシュー#785)
    _artForgetDeleted(ids) {
        const list = (ids || []).filter(Boolean);
        if (!list.length) return;
        const urls = this._artOgpUrls();
        for (const id of list) {
            this._artNewUnsentIds().delete(id);
            this._artSessionDraftIds().delete(id);
            try { localStorage.removeItem(this._artLocalDraftKey(id)); } catch (_) { /* noop */ }
            const v = urls.get(String(id));
            if (v) { try { URL.revokeObjectURL(v.url); } catch (_) { /* noop */ } urls.delete(String(id)); }
        }
        const c = this._artOgpCache();
        if (c) c.removeMany(list).catch(() => {});
    }

    // ===== イシュー#785 step5: 並び順と絞り込みの下から出る画面 (見た目のシート _artOpenLookSheet と同じ型・Surface を通す) =====
    _artOpenListSheet() {
        const sheet = document.getElementById('art-list-sheet');
        if (!sheet || !sheet.hidden) return;
        this._artCloseRowMenu();
        this._artSyncListSheet();
        sheet.hidden = false;
        this._artPlaceUnder(sheet, () => document.getElementById('art-list-sort-btn'));
        this._surface().open('art-list-sheet', { close: (o) => this._artCloseListSheet(o) });
    }

    _artCloseListSheet({ fromHistory = false } = {}) {
        const sheet = document.getElementById('art-list-sheet');
        if (!sheet || sheet.hidden) return;
        sheet.hidden = true;
        this._surface().close('art-list-sheet', { fromHistory });
    }

    // 901px 以上の並び順とブロックを追加は、押したボタンのすぐ下に出す (イシュー#1210)。900px 以下と、ボタンが見つからない時は css の置き場のまま。
    // anchor: ボタンか、画面の座標を写した要素を返す関数 (幅が変わるたびに引き直す)
    _artPlaceUnder(sheet, anchor) {
        const panel = sheet.querySelector('.art-add-sheet-panel');
        const place = () => {
            if (sheet.hidden) { window.removeEventListener('resize', place); return; }
            ['left', 'top', 'maxWidth', 'maxHeight'].forEach((k) => { panel.style[k] = ''; });
            const a = window.viewport.isWide() ? anchor() : null;
            const on = !!(a && a.getClientRects().length);
            sheet.classList.toggle('is-under', on);
            if (on) this._placeAnchoredMenu(a, panel, { gap: 4 });
        };
        window.addEventListener('resize', place);
        place();
    }

    // 画面の印と件数を今の状態に合わせる (一覧を描くたびに呼ぶ)
    _artSyncListSheet(counts) {
        const sheet = document.getElementById('art-list-sheet');
        if (!sheet) return;
        const st = this._artListState();
        if (counts) this._artListCounts = counts;
        const c = this._artListCounts || {};
        sheet.querySelectorAll('.art-ls-item').forEach(it => {
            const on = it.dataset.group ? !!st.byTag : (it.dataset.sort ? it.dataset.sort === st.sort : it.dataset.filter === st.filter);
            it.setAttribute('aria-checked', on ? 'true' : 'false');
            const n = it.querySelector('.art-ls-n');
            if (n) n.textContent = String(c[it.dataset.filter] || 0);
        });
        // 向きのボタンは、選んでいる並び順の行の右端に置く (css .art-ls-dir)
        const dir = document.getElementById('art-list-dir');
        if (dir && window.PublishArticleList) {
            const face = this._artListDirFace();
            dir.style.setProperty('--row', String(window.PublishArticleList.SORTS.indexOf(st.sort)));
            dir.innerHTML = face.html;
            dir.setAttribute('aria-label', `${ART_LIST_SORT_NAMES[st.sort]}の向き：${face.label}`);
        }
    }

    // 一覧に出す記事 (切り替え artListTools が切なら保存の順のまま)。検索の行の件数と絞り込みの数もここで描く
    _artApplyListTools(allArticles, notConnected) {
        const L = window.PublishArticleList;
        if (!this._artListToolsOn() || !L || notConnected || !allArticles.length) return allArticles;
        const st = this._artListState();
        const ctx = {
            bookOf: (asin) => {
                const s = this._artBookState(asin);
                return s.excluded || !s.book ? null : { title: s.book.title || '', author: s.book.authors || '' };
            },
            shelfNameOf: (id) => { const sh = this.bookshelfManager && this.bookshelfManager.getById(id); return (sh && sh.name) || ''; },
        };
        const res = L.apply(allArticles, { ...st, dir: this._artListDir() }, ctx);
        const tools = document.getElementById('art-list-tools');
        if (tools) tools.hidden = false;
        this._artSyncListSheet(res.counts);
        const sortLabel = document.getElementById('art-list-sort-label');
        const fin = this._artFinishOn(); // artFinish: ボタンは［並び順］の1つ。今の並びと絞り込みは件数の行に出す
        if (sortLabel) sortLabel.textContent = fin ? '並び順' : ART_LIST_SORT_NAMES[st.sort];
        const fBtn = document.getElementById('art-list-filter-btn');
        if (fBtn) fBtn.classList.toggle('is-active', st.filter !== 'all'); // 絞っている間は強調
        const tBtn = document.getElementById('art-list-tag');
        if (tBtn) { tBtn.setAttribute('aria-pressed', st.byTag ? 'true' : 'false'); tBtn.classList.toggle('is-active', !!st.byTag); }
        const narrowed = !!L.terms(st.query).length || st.filter !== 'all' || !!st.tag;
        const count = document.getElementById('art-list-count');
        if (count) count.hidden = !narrowed || !res.rows.length;
        const countText = document.getElementById('art-list-count-text');
        const FILTER_NAME = { unpushed: '未送信', changed: '送信後に変更あり', pushed: '送信済' };
        const cond = fin ? [FILTER_NAME[st.filter], st.tag].filter(Boolean).join('・') : '';
        if (countText) countText.textContent = `${res.total}件中 ${res.rows.length}件${cond ? `・${cond}` : ''}`;
        if (tools) tools.classList.toggle('is-narrowed', !!count && !count.hidden);
        const metaCount = document.getElementById('art-list-meta-count');
        if (metaCount) { metaCount.textContent = `${res.rows.length}件`; metaCount.hidden = narrowed; }
        const metaSort = document.getElementById('art-list-meta-sort');
        if (metaSort) metaSort.textContent = `${ART_LIST_SORT_NAMES[st.sort]}：${this._artListDirFace().label}`;
        return res.rows;
    }

    // 除外中の本に付ける印 (ブロック・全画面・引き出しで同じ文言)
    _artExcludedMark() {
        return '<span class="art-item-excluded">除外中・記事に出ません</span>';
    }

    // 除外の確認文に足す1行 (イシュー#669): 公開中の記事に入っている本なら件数を知らせる。
    // 記事はふだん記事の一覧を開いた時に読む。まだ読んでいなければここで読む (未送信の記事がある時は読み直さない)。
    // 読めなければ何も足さない (除外そのものは止めない)。
    async _artPublishedNoteFor(asins) {
        const set = new Set(asins || []);
        const store = this.publishArticleStore;
        if (!store || typeof store.articles !== 'function') return '';
        if (!store.articles().length && this._isSyncReady() && !store.hasUnsavedChanges()) {
            try { await store.load(); } catch (e) { console.warn('[exclude] 記事を読めないため公開中の件数を出さない:', e); }
        }
        const list = store.articles();
        const n = list.filter(a => a && a.published && (a.blocks || []).some(b =>
            (b.type === 'book' && set.has(b.asin)) || (b.type === 'shelf' && (b.items || []).some(it => set.has(it.asin))))).length;
        return n ? `\n\n公開中の記事 ${n} 件に入っています。記事を更新すると、公開からも消えます。` : '';
    }

    _artCountBooks(blocks) {
        const counted = (asin) => (asin && !this._artBookState(asin).excluded ? 1 : 0);
        return (blocks || []).reduce((n, b) => {
            if (b.type === 'book') return n + counted(b.asin);
            if (b.type === 'shelf') return n + (b.items || []).reduce((m, it) => m + counted(it.asin), 0);
            return n;
        }, 0);
    }

    // ===== push (イシュー#966): アプリは記事だけを送り、公開する/しない・名前・一覧のページは送り先が持つ (ADR-230) =====
    // 送り先 (公開パネルの「送り先」で選ぶ target)。既定はハブ
    _artPushTarget() {
        const cfg = SyncConfigManager.load();
        return ((cfg.publish || {}).target) === 'github' ? 'github' : 'hub';
    }
    // 札の3つ (未push・push済・push後に変更あり)。判定は絞り込みと同じ PublishArticleList.pushState
    _artPushState(a) {
        return window.PublishArticleList.pushState(a);
    }
    _artPushBadge(a) {
        const k = this._artPushState(a);
        if (k === 'unpushed') return '<span class="pp-status pp-status-off"><span class="h-icon" data-icon="upload-cloud" data-icon-size="14"></span>未送信</span>';
        if (k === 'changed') return '<span class="pp-status pp-status-stale"><span class="h-icon" data-icon="upload-cloud" data-icon-size="14"></span>送信後に変更あり</span>';
        return '<span class="pp-status pp-status-on"><span class="h-icon" data-icon="check" data-icon-size="14"></span>送信済</span>';
    }
    // イシュー#778: 2台で同じ段落がぶつかって残した2つの記事 (元の記事・別の版) の印
    _artVersionBadge(a) {
        return a.mergeNote ? '<span class="pp-status pp-status-ver"><span class="h-icon" data-icon="copy" data-icon-size="14"></span>2台で変更</span>' : '';
    }
    // push の確認に足す1行 (送り先が自前 GitHub の時だけ・字は #966 step6 で確定)
    _artPushConfirmLine() {
        return this._artPushTarget() === 'github' ? '\nGitHub では、送信した記事がそのまま公開されます。' : '';
    }
    // 管理画面 (読む場のホストの /me?tab=posts・#962)。入口は全部ここを通る。API のホスト (apiBase) に /me は無い (イシュー#1058)。
    // apiBase は「ログインしているか」を見るだけ＝ログインしていなければ空。tab は開くタブ (posts＝記事・settings＝名前などの設定)
    _artHubAdminUrl(tab = 'posts') {
        const hub = (SyncConfigManager.load().hub || {});
        return hub.apiBase ? `${HubAuth.readsOrigin()}/me?tab=${tab}` : '';
    }
    // 印 html[data-art-push] (常時テストが読む・常に付ける) と、送り先の1行・管理画面の入口 (送り先で変わる) を合わせる。
    // Reads の字は自分のページへのリンク (公開 URL)。管理画面は送り先がハブの時だけ (自前 GitHub には無い・行の ⋯ と同じ決まり)
    _artApplyPushMode() {
        document.documentElement.toggleAttribute('data-art-push', true);
        const dest = document.getElementById('art-push-dest');
        const isHub = this._artPushTarget() === 'hub';
        if (dest) {
            const hub = SyncConfigManager.load().hub || {};
            const base = isHub ? (hub.bookshelfBase || hub.publicBase || '') : '';
            const esc = BookshelfEscape.escapeHtml;
            const name = isHub ? 'Asayake Reads' : 'GitHub';
            if (this._artFinishOn()) dest.innerHTML = `<button type="button" id="art-dest-open" class="art-dest-open" aria-haspopup="dialog">送り先：<b>${name}</b><span class="h-icon" data-icon="chevron-right" data-icon-size="14"></span></button>`;
            else dest.innerHTML = `送り先：${base ? `<a href="${esc(base)}" target="_blank" rel="noopener" class="art-pub-link" title="${esc(base)}">${name}</a>` : name}`;
        }
        const admin = isHub ? this._artHubAdminUrl() : '';
        for (const id of ['art-head-admin', 'art-admin-open']) {
            const a = document.getElementById(id);
            if (!a) continue;
            a.hidden = !admin;
            if (admin) a.setAttribute('href', admin); else a.removeAttribute('href');
        }
        // ⋯ は中身が1つも無ければ出さない (押しても空の箱になる)
        const more = document.getElementById('art-head-more');
        const note = document.getElementById('art-head-free-note');
        if (more) more.hidden = !admin && !(note && !note.hidden);
        if (this._artFinishOn() && dest && typeof window.applyIcons === 'function') window.applyIcons(dest);
    }

    // ===== 送り先の設定 (イシュー#1065 artFinish) =====
    // 一度決める物 (送り先・GitHub の出し先・自分の Amazon アソシエイト ID・名前・管理画面) を下から出る1枚にまとめる。
    // 欄は今の物 (id も保存の口も settings.js・bookshelf.js のまま) を1回だけ移す
    _artSetupTargetSheet() {
        const sheet = document.getElementById('art-target-sheet');
        if (!sheet || sheet.dataset.moved) return;
        sheet.dataset.moved = '1';
        const mv = (id, to) => { const el = document.getElementById(id); const host = document.getElementById(to); if (el && host) host.appendChild(el); };
        mv('art-pub-target-edit', 'art-target-slot');
        mv('publish-affiliate', 'art-target-own-slot');
        mv('art-head-admin', 'art-target-links');
        mv('art-head-free-note', 'art-target-links');
    }

    _artOpenTargetSheet({ focusRepo = false } = {}) {
        const sheet = document.getElementById('art-target-sheet');
        if (!sheet || !sheet.hidden) return;
        this._artSetupTargetSheet();
        this._artLoadHubName();
        this._artCloseRowMenu();
        // 開いた所 (一覧か「仕上げとpush」) の中に置く＝その面の上に重なる
        const face = document.getElementById('art-publish-modal');
        const host = face && face.classList.contains('show') ? face : document.querySelector('#publish-pages-modal .art-modal-content');
        if (host && sheet.parentElement !== host) host.appendChild(sheet);
        this._artSyncTargetSheet();
        sheet.hidden = false;
        this._surface().open('art-target-sheet', { close: (o) => this._artCloseTargetSheet(o) });
        this._artWatchSheetKeyboard(sheet);
        const repo = document.getElementById('publish-repo-select');
        const to = focusRepo && repo && repo.getClientRects().length ? repo : document.getElementById('publish-target-select');
        if (to) to.focus({ preventScroll: true });
    }

    _artCloseTargetSheet({ fromHistory = false } = {}) {
        const sheet = document.getElementById('art-target-sheet');
        if (!sheet || sheet.hidden) return;
        if (sheet.contains(document.activeElement)) document.activeElement.blur(); // 打った字の change を、隠す前に届ける
        this._artSheetKbOff();
        sheet.hidden = true;
        this._surface().close('art-target-sheet', { fromHistory });
        const back = document.getElementById(this._artFinOpen() ? 'art-pub-target-change' : 'art-dest-open'); // 描き直しで作り直した口へ戻す
        if (back && back.getClientRects().length) back.focus({ preventScroll: true });
    }

    // 字の欄を持つ1枚 (タグ・送り先の設定) は、開いている間だけキーボードの口を購読し、1枚ごとキーボードの上へ上げて、打っている欄を中で見せる。
    // 書く画面の本体 (_artBindViewportScroll) は寄せない: 口は見える範囲を知らせるだけで仕事は減らず、高さの変わる時機が動くと打った直後の字が消える (イシュー#1189・#1210)
    _artWatchSheetKeyboard(sheet) {
        this._artSheetKbOff();
        const panel = sheet.querySelector('.art-add-sheet-panel');
        const off = window.viewport.watchKeyboard((kb) => {
            const el = document.activeElement;
            const on = kb.open && el !== panel && panel.contains(el) && el.matches('input, textarea');
            sheet.classList.toggle('is-kb', on);
            sheet.style.setProperty('--art-kb', `${kb.inset}px`);
            sheet.style.setProperty('--art-kb-h', `${Math.round(kb.visH)}px`);
            if (!on) return;
            const r = el.getBoundingClientRect();
            const top = panel.querySelector('.art-look-sheet-hd').getBoundingClientRect().bottom + 8;
            const bottom = panel.getBoundingClientRect().bottom - 16;
            if (r.bottom > bottom) panel.scrollTop += r.bottom - bottom;
            else if (r.top < top) panel.scrollTop -= top - r.top;
        });
        this._artSheetKb = () => { off(); sheet.classList.remove('is-kb'); };
    }
    _artSheetKbOff() { if (this._artSheetKb) { this._artSheetKb(); this._artSheetKb = null; } }

    // 「仕上げとpush」の広告の1枚 (選ぶ所・Plus を見る・説明)
    _artOpenAdSheet() {
        const sheet = document.getElementById('art-ad-sheet');
        if (!sheet || !sheet.hidden) return;
        sheet.hidden = false;
        this._surface().open('art-ad-sheet', { close: (o) => this._artCloseAdSheet(o), extra: { articleId: this._artEditingId } });
        document.getElementById('art-ad-sheet-done').focus({ preventScroll: true });
    }
    _artCloseAdSheet({ fromHistory = false } = {}) {
        const sheet = document.getElementById('art-ad-sheet');
        if (!sheet || sheet.hidden) return;
        sheet.hidden = true;
        this._surface().close('art-ad-sheet', { fromHistory });
        const back = document.getElementById('art-fin-ad-row');
        if (back && back.getClientRects().length) back.focus({ preventScroll: true });
    }
    // 「送り先の設定」の中身を今の設定に合わせる
    _artSyncTargetSheet() {
        const ctx = this._artPublishContext();
        this._artSyncTargetControls(ctx);
        const isHub = ctx.target === 'hub';
        const hub = SyncConfigManager.load().hub || {};
        const name = document.getElementById('art-target-name-sec');
        if (name) name.hidden = !isHub;
        const gh = document.getElementById('art-target-gh-note');
        if (gh) gh.hidden = isHub;
        // 共有画像に出す名前 (GitHub の時だけ。Reads の絵はロゴ)。空欄の時に出る名前を欄の中に薄く見せる
        const ogpSec = document.getElementById('art-ogp-name-sec');
        const ogpName = document.getElementById('setting-ogp-site-name');
        if (ogpSec) ogpSec.hidden = isHub;
        if (ogpName) {
            const s = (this.userData || {}).settings || {};
            ogpName.placeholder = PublishArticleGenerator.shareImageName({ ...s, ogpSiteName: '' });
            if (document.activeElement !== ogpName) ogpName.value = s.ogpSiteName || '';
        }
        const nm = document.getElementById('art-target-name');
        if (nm) nm.textContent = this._artHubNameText();
        const page = document.getElementById('art-target-page');
        const base = isHub ? (hub.bookshelfBase || hub.publicBase || '') : '';
        if (page) { page.hidden = !base; if (base) page.setAttribute('href', base); else page.removeAttribute('href'); }
        const note = document.getElementById('art-head-free-note');
        if (note) note.hidden = !(isHub && ctx.plan !== 'plus');
        const sheet = document.getElementById('art-target-sheet');
        if (sheet && typeof window.applyIcons === 'function') window.applyIcons(sheet);
    }

    // 送り先の欄 (選ぶ欄・GitHub の連携の案内・自分の ID の欄) を今の設定に合わせる (push のパネルと「送り先の設定」で同じ)
    _artSyncTargetControls(ctx) {
        const edit = document.getElementById('art-pub-target-edit');
        if (edit) edit.hidden = this._artFinishOn() ? false : !this._artPubTargetOpen;
        const targetSel = document.getElementById('publish-target-select');
        if (targetSel) targetSel.value = ctx.target;
        this._reflectPublishTargetPanels(ctx.target);
        const ghLink = document.getElementById('art-pub-github-link');
        if (ghLink) {
            ghLink.hidden = ctx.githubLinked;
            ghLink.innerHTML = ctx.githubLinked ? '' : 'GitHub が未連携です。<a href="#" class="art-pub-link" data-settings="sync-config-github">設定で連携</a>';
        }
        const repo = document.getElementById('publish-repo-sec');
        if (repo) repo.hidden = !ctx.githubLinked;
        this._reflectAffiliateField(); // 自分の ID の欄 (Plus か GitHub の時だけ)
    }

    _artRenderList() {
        const ul = document.getElementById('art-list');
        if (!ul) return;
        // 行を描き直すとメニューの付け先のボタンが消える＝開いていたら閉じる
        this._artCloseRowMenu();
        this._artApplyPushMode(); // イシュー#966
        this._artSyncBulkUi();
        const esc = BookshelfEscape.escapeHtml;

        this._artRenderStoreNotice();
        this._artRenderWaitNote();

        const notConnected = !this._isSyncReady();
        const newBtn = document.getElementById('art-new');
        if (newBtn) newBtn.disabled = notConnected;
        // イシュー#779: 検索の行は、つながっていて読めた記事が1件以上ある時だけ出す (未接続・読込の失敗では出さない)
        const tools = document.getElementById('art-list-tools');
        if (tools) tools.hidden = true;
        // イシュー#785 step4: 格子の時は上を畳み、一覧は画面全体で送る (切り替え artListTools が '0' なら前の形のまま)
        const listView = document.getElementById('art-list-view');
        if (listView) listView.classList.toggle('pp-cards-on', this._artListToolsOn());

        // 保存先には接続しているが articles.json の読込自体に失敗した (通信/認証/権限エラー)。
        // 「0件」と取り違えないよう、空一覧ではなくエラー行に差し替える。
        if (!notConnected && this._artLoadError) {
            const isAuthErr = this._artLoadError.name === 'HubAuthError';
            const msg = isAuthErr
                ? 'Asayake アカウントのログインが切れています。'
                : '保存先から記事を読み込めませんでした。接続を確認して開き直してください。';
            const actionBtn = isAuthErr
                ? `<button class="btn btn-secondary btn-small" data-act="open-settings" type="button">設定を開く</button>`
                : '';
            ul.innerHTML = `<li class="pp-empty pp-error"><span class="h-icon" data-icon="alert-triangle" data-icon-size="14"></span>${esc(msg)}${actionBtn}</li>`;
            const openBtn = ul.querySelector('[data-act="open-settings"]');
            if (openBtn) openBtn.addEventListener('click', () => this._openRelogin());
            this._artListShownIds = [];
            this._artSyncBulkAllBtn();
            if (newBtn) newBtn.disabled = true;
            if (typeof window.applyIcons === 'function') window.applyIcons(ul);
            return;
        }

        const allArticles = this.publishArticleStore.articles();
        ul.classList.remove('pp-grid'); // 格子は _artRenderCards が付ける (空・0件・前の形の行では外す)
        const articles = this._artApplyListTools(allArticles, notConnected);
        // イシュー#795: 今表示している記事の id (［すべて選択］の対象)。未接続・0件では空
        this._artListShownIds = notConnected ? [] : articles.map(a => String(a.id));
        // 自分のハブ本棚トップ (イシュー#345 C案)。共有ハブ公開中のときだけ存在する＝記事ごとではなく
        // サイト単位で1つ (_artPublicBase() は target=hub なら publicId を含まないユーザートップ URL)。
        // 自前公開 (github) はハブに存在しないため出さない。ボタン列には入れず、URL表示の下に新しい行
        // として足す (差し戻し指摘7: ボタン列に入れると.pp-row-actions圧迫でタイトルが狭幅で潰れるため)。
        const isHubTarget = (SyncConfigManager.load().publish || {}).target === 'hub';
        const hubTopUrl = isHubTarget ? this._artPublicBase() : '';
        if (!allArticles.length) {
            // ボタンの文言に合わせる (格子の時は見出しの［＋新規］・イシュー#785 step7)
            ul.innerHTML = '<li class="pp-empty pp-empty-new">まだ記事がありません。<button class="btn btn-primary btn-small" data-act="new" type="button">新しい記事</button></li>';
            const mk = ul.querySelector('[data-act="new"]');
            if (mk) { mk.disabled = notConnected; mk.addEventListener('click', () => { const t = document.getElementById('art-new'); if (t) t.click(); }); }
        } else if (!articles.length) {
            ul.innerHTML = '<li class="pp-empty pp-empty-filtered">条件に合う記事がありません。<button class="btn btn-secondary btn-small" data-act="clear-cond" type="button">すべて解除</button></li>';
            const clr = ul.querySelector('[data-act="clear-cond"]');
            if (clr) clr.addEventListener('click', () => { this._artListResetQuery(); this._artRenderList(); });
        } else if (this._artListToolsOn()) {
            // イシュー#785: 格子のカード (絵＝OGP と同じ・状態・⋯)。切り替え artListTools が '0' なら下の前の形の行
            this._artRenderCards(ul, articles, notConnected);
        } else {
            // イシュー#779: 行の ⋯ (切り替え artListTools が '0' なら出さない＝前の形)
            const rowMore = this._artListToolsOn()
                ? '<button class="btn btn-secondary btn-small pp-row-more" data-act="more" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="art-row-menu" title="その他の操作" aria-label="その他の操作"><span class="h-icon" data-icon="more-horizontal" data-icon-size="14"></span></button>'
                : '';
            ul.innerHTML = articles.map(a => {
                const pub = !!a.published;
                // イシュー#430 (②承認): 状態を3つにする(公開済み／未公開の変更あり／未公開)。判定は
                // 既存の stale 判定(_artRefreshPublishBadge・エディタヘッダーで使用中)と同じ式
                // updatedAt > lastBuiltAt を一覧側にも適用する(新しい判定基準は作らない)。
                const stale = pub && (a.updatedAt || 0) > (a.lastBuiltAt || 0);
                const badge = this._artPushBadge(a);
                const verBadge = this._artVersionBadge(a);
                const bookCount = this._artCountBooks(a.blocks);
                const tagsMeta = (a.tags || []).length ? ' ・ ' + a.tags.map(esc).join(', ') : '';
                // data-act="republish" のセレクタ・クリックハンドラは変更なし(既存E2E互換)。
                // stale の時だけ強調(btn-primary)+文言「変更を公開」にする(②指摘⑤「更新/完了が曖昧」への対応)。
                const publishActions = pub
                    ? (stale
                        ? `<button class="btn btn-primary btn-small" data-act="republish"><span class="h-icon" data-icon="upload-cloud" data-icon-size="13"></span>変更を公開</button>`
                        : `<button class="btn btn-secondary btn-small" data-act="republish"><span class="h-icon" data-icon="refresh-cw" data-icon-size="13"></span>再公開</button>`)
                    : `<button class="btn btn-primary btn-small" data-act="publish"><span class="h-icon" data-icon="upload-cloud" data-icon-size="13"></span>公開</button>`;
                const url = pub ? this._artPageUrl(a) : '';
                // 公開済みなのに publicId 未発番 (旧 pages.json からの移行データ等、イシュー#154) だと
                // url が空文字になり urlRow が消え「公開したはずなのにリンクが出ない」と映る。
                // 「更新」ボタン (republish→_artPublishArticle) を押せば自動発番されるため、その旨を出す。
                // イシュー#442・ハヘロ指摘②: リンクは記事URLの1本のみ(.pp-row-url)。サイトトップURL(旧.pp-row-hub)は
                // 撤去し、記事ページ(公開パネル)から辿る形に統合(_artRenderPublishPanel・07項目3)。
                const urlRow = url
                    ? `<span class="pp-row-url"><a href="${esc(url)}" target="_blank" rel="noopener"><span class="h-icon" data-icon="external-link" data-icon-size="12"></span>${esc(url)}</a></span>`
                    : (pub && !a.publicId ? '<span class="pp-row-url pp-row-url-pending">公開URLを準備中です。「更新」を押すと発行されます。</span>' : '');
                // ハヘロ指摘②: タイトルが長い時に状態表示と同居すると読めなくなるため、タイトル行と状態行を分離する。
                // タイトルは2行までの折返し(-webkit-line-clamp:2・css/bookshelf.cssの.pp-row-title)で、それを超えたら…。
                return `<li class="pp-row" data-id="${esc(a.id)}">
                  <div class="pp-row-main">
                    <span class="pp-row-title">${esc(a.title)}</span>
                    <div class="pp-row-status-line">
                      ${badge}${this._artWaitSlot(a)}${verBadge}
                      <span class="pp-row-meta">本 ${bookCount} 冊${tagsMeta}</span>
                    </div>
                    ${urlRow}
                  </div>
                  <div class="pp-row-actions">
                    ${publishActions}
                    <button class="btn btn-secondary btn-small" data-act="edit">編集</button>
                    ${rowMore}
                  </div>
                </li>`;
            }).join('');
            ul.querySelectorAll('.pp-row').forEach(row => {
                const id = row.dataset.id;
                const bind = (act, fn) => { const b = row.querySelector(`[data-act=${act}]`); if (b) b.addEventListener('click', fn); };
                // 連打で同じ記事の公開処理が多重に走らないよう実行中 disabled にする (一次防御・
                // ui-standards FB-02・イシュー#374案D)。_artRunExclusive (記事単位 in-flight ガード)
                // は連打以外の経路 (エディタ内の公開等) も含めた最後の防波堤。
                // 成功/失敗いずれでも _artPublishArticle が最後に _artRenderList() を呼び行ごと
                // DOM が再生成されるため、通常は disabled=false への戻しも不要 (新しい行は初期状態)。
                // _ensureFreeAffiliateConsent のキャンセル等、再描画なしで return する早期終了経路の
                // ためだけに finally で戻す (要素が再生成されていれば isConnected===false で no-op)。
                const publishBtn = row.querySelector('[data-act="publish"],[data-act="republish"]');
                const runPublishFromList = async () => {
                    if (publishBtn) publishBtn.disabled = true;
                    try {
                        await this._artPublishFromList(id);
                    } finally {
                        if (publishBtn && publishBtn.isConnected) publishBtn.disabled = false;
                    }
                };
                bind('publish', runPublishFromList);
                bind('republish', runPublishFromList);
                bind('edit', () => this._artOpenEditor(id));
                bind('more', (e) => { e.stopPropagation(); this._artToggleRowMenu(id, e.currentTarget); });
                if (notConnected) row.querySelectorAll('button').forEach(b => { b.disabled = true; });
            });
            if (typeof window.applyIcons === 'function') window.applyIcons(ul);
        }
        // イシュー#795: 検索・絞り込み・段を変えた後も［すべて選択］のラベルを表示中の記事に合わせる
        this._artSyncBulkAllBtn();
        if (!notConnected) this._artLoadStates(); // 公開待ちの札と1行は、読めてから出す (イシュー#1137)
    }

    // ===== 公開待ち (イシュー#1137): push したのに、名前が未設定のため公開されない記事だけを知らせる =====
    // this._artStates: undefined＝まだ読んでいない・null＝読めない (何も出さない)・{ waiting, priv, missing }＝読めた (HubAuth.fetchArticleStates)
    _artIsWaiting(a) {
        return this._artHasState(a, 'waiting');
    }
    _artIsPrivate(a) {
        return this._artHasState(a, 'priv');
    }
    _artHasState(a, kind) {
        return !!this._artStates && this._artPushTarget() === 'hub' && this._artPushState(a) !== 'unpushed' && this._artStates[kind].has(a.publicId);
    }
    _artWaitingCount() {
        return this.publishArticleStore.articles().filter(a => this._artIsWaiting(a)).length;
    }

    // 札の「公開待ち」。読めた時は、この出し入れだけを変える (一覧は描き直さない)
    _artWaitSlot(a) {
        if (this._artPushState(a) === 'unpushed') return '';
        return `<span class="pp-status pp-status-wait" data-wait-id="${BookshelfEscape.escapeHtml(a.id)}"${this._artIsWaiting(a) ? '' : ' hidden'}><span class="h-icon" data-icon="clock" data-icon-size="14"></span>公開待ち</span>`;
    }

    // 状態を1回読む (読んだ後・送り先が GitHub・push した記事が無い時は読まない)。読んでいる途中なら、その終わりを待つ
    _artLoadStates() {
        if (this._artStatesLoading) return this._artStatesLoading;
        if (this._artStatesStale === false || this._artPushTarget() !== 'hub') return Promise.resolve();
        if (!this.publishArticleStore.articles().some(a => this._artPushState(a) !== 'unpushed')) return Promise.resolve();
        this._artStatesStale = false;
        this._artStatesLoading = window.HubAuth.fetchArticleStates().then((states) => {
            this._artStatesLoading = null;
            if (this._artStatesStale) return this._artLoadStates(); // 読んでいる間に push した＝届いた物は古い
            this._artStates = states;
            this._artApplyStates();
            return undefined;
        });
        return this._artStatesLoading;
    }

    // push の応答に在る状態 (publicId → 状態) を、読み直す前に映す
    _artNotePushStates({ states, missing }) {
        const now = this._artStates || { waiting: new Set(), priv: new Set(), missing: [] };
        for (const [publicId, state] of Object.entries(states)) {
            now.waiting.delete(publicId);
            now.priv.delete(publicId);
            if (state === 'pending') now.waiting.add(publicId);
            else if (state === 'private') now.priv.add(publicId);
        }
        if (Array.isArray(missing)) now.missing = missing;
        this._artStates = now;
        if (this._artStatesLoading) this._artStatesStale = true;
    }

    // 管理画面で名前を入力して戻った時に、札と1行が消えるようにする。読み直すのは、公開待ちの記事が在る間だけ
    _artRecheckWaiting() {
        const list = document.getElementById('publish-pages-modal');
        if (this._artStatesLoading || !list || !list.classList.contains('show') || !this._artWaitingCount()) return;
        this._artStatesStale = true;
        this._artLoadStates();
    }

    _artApplyStates() {
        const view = document.getElementById('art-list-view');
        if (view && !view.hidden) {
            view.querySelectorAll('[data-wait-id]').forEach(el => { el.hidden = !this._artIsWaiting(this.publishArticleStore.get(el.dataset.waitId)); });
            this._artRenderWaitNote();
        }
        const panel = document.getElementById('art-publish-modal');
        const done = document.getElementById('art-pub-done');
        if (panel && panel.classList.contains('show') && done && !done.hidden) this._artRenderPublishPanel();
    }

    // 公開に足りない物の字 (一覧の上の1行と、push の後の箱で同じ)
    _artMissingText() {
        const missing = (this._artStates && this._artStates.missing) || [];
        return [missing.includes('username') ? 'ユーザー名' : '', missing.includes('name') ? '名前' : ''].filter(Boolean).join('と');
    }
    _artAdminLink(tab, label = '管理画面') {
        const url = this._artHubAdminUrl(tab);
        return url ? `<a href="${BookshelfEscape.escapeHtml(url)}" target="_blank" rel="noopener" class="art-pub-link">${label}</a>` : label;
    }

    // 一覧の上の1行。数えるのは今の一覧に在る記事だけ (札の数と同じ)
    _artRenderWaitNote() {
        const note = document.getElementById('art-wait-note');
        const text = document.getElementById('art-wait-note-text');
        if (!note || !text) return;
        const n = this._artLoadError || !this._isSyncReady() ? 0 : this._artWaitingCount();
        note.hidden = !n;
        if (!n) { text.textContent = ''; return; }
        const what = this._artMissingText();
        text.innerHTML = `公開待ちの記事が${n}件あります。`
            + (what ? `Asayake Reads での${what}を入力すると公開されます。` : '理由は管理画面で確認します。')
            + ` ${this._artAdminLink(what ? 'settings' : 'posts', '管理画面を開く')}`;
    }

    // 管理画面で決めた名前 (this._artHubName)。undefined＝まだ・null＝読めない・''＝未設定
    _artLoadHubName() {
        if (this._artPushTarget() !== 'hub') return;
        window.HubAuth.fetchPublicName().then((name) => {
            this._artHubName = name;
            const inSheet = document.getElementById('art-target-name');
            if (inSheet) inSheet.textContent = this._artHubNameText();
            const inRow = document.querySelector('#art-pub-target .art-tag-row-val');
            if (inRow) inRow.textContent = this._artTargetText(this._artPushTarget());
        });
    }
    _artHubNameText() {
        if (typeof this._artHubName !== 'string') return '名前は管理画面で確認';
        return this._artHubName || '名前は未設定';
    }
    // 「仕上げとpush」の送り先の行。名前を読めていない間は括弧ごと出さない (「名前は管理画面で確認」は幅390の1行に入りきらない。「送り先の設定」には出る)
    _artTargetText(target) {
        if (target === 'github') return '自分の GitHub';
        return typeof this._artHubName === 'string' ? `Asayake Reads（${this._artHubNameText()}）` : 'Asayake Reads';
    }

    // イシュー#785: 一覧の格子のカード。li は .pp-row と data-id を残す (既存の取り方を保つ)。
    // 上＝絵のボタン (data-act=edit・押すと開く)。絵は OGP の og.png と同じ PNG (PublishOgpCache・引数は ogpArgs の1か所)。
    // 題の文字 .pp-row-title は常に DOM に置き、絵が出ている間は読み上げだけ (.pp-card-has-img)。絵が無い間・作れない端末は枠に題を出す。
    // 下＝状態 (アイコン＋短いラベル。公開待ち・2台で変更は在る時だけ) ・右に ⋯。本 N 冊・タグ・URL・公開/編集のボタンは一覧に出さない。
    _artRenderCards(ul, articles, notConnected) {
        const esc = BookshelfEscape.escapeHtml;
        ul.classList.add('pp-grid');
        const urls = this._artOgpUrls();
        const st = this._artListState();
        const L = window.PublishArticleList;
        // イシュー#785 step5: ［タグ］が on の間は段で描く (段の頭＋その段のカード)。1つのタグに絞っている時は頭に「タグの指定を解除」へ戻る操作
        const groups = st.byTag && L && typeof L.groupByTag === 'function' && !st.tag ? L.groupByTag(articles) : null;
        const head = (g) => `<li class="pp-tag-head" data-tag-key="${esc(g.key)}"><button class="pp-tag-head-btn" type="button" data-tag="${esc(g.label)}"${g.key ? '' : ' disabled'}><span class="h-icon" data-icon="tag" data-icon-size="14"></span><span class="pp-tag-name">${esc(g.key ? g.label : 'タグなし')}</span><span class="pp-tag-n">${g.rows.length}件</span>${g.key ? '<span class="h-icon" data-icon="chevron-right" data-icon-size="14"></span>' : ''}</button></li>`;
        const bulk = this._artBulkState();
        const card = (a, sec = '') => {
            const badge = this._artPushBadge(a);
            const verBadge = this._artVersionBadge(a);
            const known = urls.get(String(a.id));
            const hash = this._artOgpHashOf(a);
            const img = known && known.hash === hash ? known.url : '';
            // イシュー#785 step6: 選ぶ状態の間は、絵を押すと選ぶ／外す (開かない)・⋯ は出さない。公開中の記事は選べない (薄くし、四角を出さない)
            const pickable = bulk.on; // イシュー#785 step7: push済も選べる
            const picked = pickable && bulk.picked.has(String(a.id));
            const bulkCls = bulk.on ? (pickable ? ' pp-card-pickable' : ' pp-card-unpickable') + (picked ? ' is-picked' : '') : '';
            const artAttrs = bulk.on
                ? (pickable ? ` aria-pressed="${picked ? 'true' : 'false'}" aria-label="${esc(a.title || '（無題）')}を選択"` : ` aria-disabled="true" aria-label="${esc(a.title || '（無題）')}（公開中のため選べません）"`)
                : ` aria-label="${esc(a.title || '（無題）')} を開く"`;
            const more = bulk.on ? '' : '<button class="btn btn-secondary btn-small pp-row-more" data-act="more" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="art-row-menu" title="その他の操作" aria-label="その他の操作"><span class="h-icon" data-icon="more-horizontal" data-icon-size="14"></span></button>';
            return `<li class="pp-row pp-card${img ? ' pp-card-has-img' : ''}${bulkCls}" data-id="${esc(a.id)}" data-sec="${esc(sec)}">
              <button class="pp-card-art" data-act="edit" type="button"${artAttrs}>
                <img class="pp-card-img" alt="${esc(a.title || '')}" width="1200" height="630"${img ? ` src="${esc(img)}"` : ' hidden'}>
                <span class="pp-row-title">${esc(a.title)}</span>
                ${pickable ? '<span class="pp-card-check" aria-hidden="true"><span class="h-icon" data-icon="check" data-icon-size="16"></span></span>' : ''}
              </button>
              <div class="pp-card-foot">
                <span class="pp-card-status">${badge}${this._artWaitSlot(a)}${verBadge}</span>
                ${more}
              </div>
            </li>`;
        };
        if (groups) ul.innerHTML = groups.map(g => head(g) + g.rows.map(a => card(a, g.key)).join('')).join('');
        else if (st.byTag && st.tag) ul.innerHTML = `<li class="pp-tag-head pp-tag-head-on"><button class="pp-tag-head-btn" type="button" data-tag-all><span class="h-icon" data-icon="chevron-left" data-icon-size="14"></span><span class="pp-tag-name">タグの指定を解除</span></button><span class="pp-tag-cur"><span class="h-icon" data-icon="tag" data-icon-size="14"></span>${esc(st.tag)}<span class="pp-tag-n">${articles.length}件</span></span></li>` + articles.map(a => card(a)).join('');
        else ul.innerHTML = articles.map(a => card(a)).join('');
        ul.querySelectorAll('.pp-tag-head-btn').forEach(b => b.addEventListener('click', () => {
            st.tag = b.hasAttribute('data-tag-all') ? '' : (b.dataset.tag || '');
            this._artRenderList();
        }));
        // 同じ記事が2つの段に出る＝付け先は押されたカードの中から取る (data-id で探さない)
        ul.querySelectorAll('.pp-row').forEach(row => {
            const id = row.dataset.id;
            const bind = (act, fn) => { const b = row.querySelector(`[data-act=${act}]`); if (b) b.addEventListener('click', fn); };
            bind('edit', () => { if (this._artBulkState().on) this._artBulkToggle(id); else this._artOpenEditor(id); });
            bind('more', (e) => { e.stopPropagation(); this._artToggleRowMenu(id, e.currentTarget); });
            if (notConnected) row.querySelectorAll('button').forEach(b => { b.disabled = true; });
        });
        this._artApplyBulkBusyCards(); // イシュー#908: まとめ操作の途中に描き直されたカードにも押せない見た目を当てる
        this._artBindCardKeys(ul);
        if (typeof window.applyIcons === 'function') window.applyIcons(ul);
        this._artObserveCards(ul, articles);
    }

    // カードの並びは Tab で1回だけ止まり、中は矢印で動く。「…」は今のカードの物だけ Tab で止まる。入れ物は描き直しても同じ＝付けるのは1回だけ。
    // タグの段では同じ記事が2枚出るので、段の名前も鍵に入れる。その段が無くなった時は、同じ記事のほかの1枚へ戻す
    _artBindCardKeys(ul) {
        if (!window.KeyNav) return;
        const li = (el) => el.closest('.pp-card');
        window.KeyNav.rove(ul, {
            item: '.pp-card-art', host: '.pp-card', extra: '.pp-row-more', rows: true,
            key: (el) => JSON.stringify([li(el).dataset.id, li(el).dataset.sec]),
            find: (k) => {
                const [id, sec] = JSON.parse(k);
                const same = [...ul.querySelectorAll('.pp-card-art')].filter((el) => li(el).dataset.id === id);
                return same.find((el) => li(el).dataset.sec === sec) || same[0] || null;
            },
        });
    }

    // ---- 一覧の絵 (イシュー#785) ----
    // blob の URL は id → { hash, url }。同じ hash なら描き直しても同じ URL (ちらつかせない)。
    _artOgpUrls() {
        if (!this._artOgpUrlMap) this._artOgpUrlMap = new Map();
        return this._artOgpUrlMap;
    }

    _artOgpArgs(a) {
        const G = window.PublishArticleGenerator;
        if (!G || typeof G.ogpArgs !== 'function') return null;
        return G.ogpArgs(a, (this.userData || {}).settings || {}, undefined, this._artPushTarget());
    }

    _artOgpHashOf(a) {
        const I = window.PublishOgpImage;
        const g = this._artOgpArgs(a);
        if (!I || !g) return '';
        try { return I.hash(I.layout(g.article, g.theme, g.opts)); } catch (_) { return ''; }
    }

    // ul を送る入れ物＝上で最初に overflow-y が auto/scroll の祖先。無ければ null (画面) (#1020)
    _artListScrollRoot(ul) {
        for (let el = ul && ul.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
            const oy = getComputedStyle(el).overflowY;
            if (oy === 'auto' || oy === 'scroll') return el;
        }
        return null;
    }

    _artOgpCache() {
        return (window.PublishOgpCache && typeof window.PublishOgpCache.shared === 'function') ? window.PublishOgpCache.shared() : null;
    }

    // 画面に入ったカード (少し先まで) だけ、1枚ずつ順に作る。document.fonts.ready の後
    _artObserveCards(ul, articles) {
        if (this._artOgpObserver) { this._artOgpObserver.disconnect(); this._artOgpObserver = null; }
        const cache = this._artOgpCache();
        if (!cache) return;
        const byId = new Map(articles.map(a => [String(a.id), a]));
        this._artOgpQueue = [];
        // 使わなくなった URL (一覧から消えた記事) を外す
        const urls = this._artOgpUrls();
        for (const [id, v] of urls) { if (!byId.has(id)) { try { URL.revokeObjectURL(v.url); } catch (_) {} urls.delete(id); } }
        const want = (row) => {
            const a = byId.get(row.dataset.id);
            if (!a || row.classList.contains('pp-card-has-img')) return;
            if (!this._artOgpQueue.includes(a.id)) this._artOgpQueue.push(a.id);
            this._artOgpPump();
        };
        const rows = Array.from(ul.querySelectorAll('.pp-card'));
        if (typeof IntersectionObserver === 'undefined') { rows.forEach(want); return; }
        // 見るのは一覧を送る入れ物 (#1020)。既定 root (画面) のままだと、入れ物の外のカードは入れ物で切られて
        // rootMargin の先読みが効かず、見えているカードしか作らない (bookshelf.js の表紙の遅延読みと同じ罠)
        const io = new IntersectionObserver((entries) => {
            for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); want(en.target); }
        }, { root: this._artListScrollRoot(ul), rootMargin: '400px 0px' });
        rows.forEach(r => io.observe(r));
        this._artOgpObserver = io;
    }

    async _artOgpPump() {
        if (this._artOgpRunning) return;
        this._artOgpRunning = true;
        try {
            try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) { /* no-op */ }
            const cache = this._artOgpCache();
            while (cache && this._artOgpQueue && this._artOgpQueue.length) {
                const id = this._artOgpQueue.shift();
                const a = this.publishArticleStore.get(id);
                const g = a && this._artOgpArgs(a);
                if (!g) continue;
                let r = null;
                try { r = await cache.ensure(g.article, g.theme, g.opts); } catch (_) { r = null; }
                this._artOgpApply(String(id), r);
                // 1枚ごとに手を離す (スクロールを固めない)
                await new Promise(res => setTimeout(res, 0));
            }
        } finally { this._artOgpRunning = false; }
    }

    _artOgpApply(id, r) {
        // イシュー#785 step5: ［タグ］の段では同じ記事のカードが2枚以上ある＝全部に付ける
        const rows = Array.from(document.querySelectorAll('#art-list .pp-card')).filter(li => li.dataset.id === id);
        if (!r || !r.ok) { rows.forEach(row => row.classList.add('pp-card-no-img')); return; }
        const urls = this._artOgpUrls();
        let v = urls.get(id);
        if (!v || v.hash !== r.hash) {
            if (v) { try { URL.revokeObjectURL(v.url); } catch (_) {} }
            const blob = (typeof Blob !== 'undefined' && r.png instanceof Blob) ? r.png : new Blob([r.bytes || r.png], { type: 'image/png' });
            v = { hash: r.hash, url: URL.createObjectURL(blob) };
            urls.set(id, v);
        }
        for (const row of rows) {
            const img = row.querySelector('.pp-card-img');
            if (img) { img.src = v.url; img.hidden = false; }
            row.classList.add('pp-card-has-img');
            row.classList.remove('pp-card-no-img');
        }
    }

    // 一覧を閉じる時：見張りを止め、URL を全部外す
    _artOgpRelease() {
        if (this._artOgpObserver) { this._artOgpObserver.disconnect(); this._artOgpObserver = null; }
        this._artOgpQueue = [];
        const urls = this._artOgpUrls();
        for (const v of urls.values()) { try { URL.revokeObjectURL(v.url); } catch (_) {} }
        urls.clear();
    }

    // 一覧を開いた時：store に無い id の控えを消す (保存先から消された記事の絵が端末に残らない)
    async _artOgpPrune() {
        const cache = this._artOgpCache();
        if (!cache) return;
        try {
            const live = new Set(this.publishArticleStore.articles().map(a => String(a.id)));
            const gone = (await cache.keys()).filter(k => !live.has(String(k)));
            if (gone.length) await cache.removeMany(gone);
        } catch (_) { /* no-op: 控えは捨てても作り直せる */ }
    }

    // 一覧上部の状態通知 (#art-store-notice)。未接続 (最優先・編集不可) ／ 保存できていない変更あり ／
    // 同期エラーの併記、の優先度で1つにまとめる。ui-standards CP-02・CP-04 (です・ます、専門用語なし)。
    _artRenderStoreNotice() {
        const el = document.getElementById('art-store-notice');
        if (!el) return;
        const textEl = document.getElementById('art-store-notice-text');
        const btn = document.getElementById('art-store-notice-btn');
        const lines = [];
        let btnLabel = '';
        let onClick = null;

        if (!this._isSyncReady()) {
            lines.push(this._syncFallbackFrom === 'hub'
                ? 'Asayake アカウントにログインしていません。設定からログインしてください。'
                : '保存先に接続していないため、記事を作成・編集できません。');
            btnLabel = '保存先を選ぶ';
            onClick = () => this._openSettingsModal('sync-method-select');
        } else if (this.publishArticleStore && this.publishArticleStore.hasUnsavedChanges()) {
            lines.push('保存できていない変更があります。');
            btnLabel = 'もう一度保存';
            onClick = () => this._artRetryStorePersist();
            // ログインが切れている間は、もう一度保存しても届かない (イシュー#1208)
            if (SyncConfigManager.loginExpired()) { btnLabel = 'ログインし直す'; onClick = () => this._openRelogin(); }
        }
        if (this._syncError && this._syncErrorMsg) lines.push(this._syncErrorMsg);

        if (!lines.length) { el.hidden = true; return; }
        el.hidden = false;
        if (textEl) textEl.textContent = lines.join(' ');
        if (btn) {
            btn.hidden = !btnLabel;
            btn.textContent = btnLabel;
            btn.onclick = onClick;
        }
    }

    // 一覧側の「もう一度保存」: どの記事の persist が失敗したか (編集中の記事とは限らない) を
    // 気にせず、ストアがメモリ上に保持している未反映の変更をそのまま書き直す。
    async _artRetryStorePersist() {
        const overwrite = await this._artConfirmOverwrite();
        if (overwrite === null) return;
        try {
            await this.publishArticleStore.retryPersist({ overwrite });
            toast('保存しました。', { type: 'success' });
        } catch (e) {
            toast('保存できませんでした: ' + (e && e.message ? e.message : ''), { type: 'error' });
        }
        this._artRenderList();
    }

    // 「もう一度保存」の前の確認。前の形 (切り替え '0') で保存先とぶつかって止めている時だけ出す (既定の形は合わせるので出ない)。
    // 返す値: false＝止めていない (確認なしで送る)／true＝上書きを選んだ／null＝やめた (送らない)
    async _artConfirmOverwrite() {
        const store = this.publishArticleStore;
        if (!store || typeof store.overwriteHeld !== 'function' || !store.overwriteHeld()) return false;
        const ok = await confirmDialog({
            title: '別の端末の変更を上書きします',
            message: '保存先には、別の端末で保存した新しい内容があります。このまま保存すると、この端末の内容で置き換わります。\n\n別の端末の内容を残したい時は、やめてからページを読み込み直してください。',
            okLabel: '上書きして保存', cancelLabel: 'やめる', danger: true
        });
        return ok ? true : null;
    }

    // 公開先の公開ベース URL (target=hub なら bookshelfBase(新)優先/publicBase(旧)、github なら Pages URL)。
    // 未確定なら '' (S6・ADR-076: username 未設定ユーザは bookshelfBase が null のため publicBase へ落ちる)
    _artPublicBase() {
        const cfg = SyncConfigManager.load();
        const pub = cfg.publish || {};
        if (pub.target === 'hub') {
            const hub = cfg.hub || {};
            return hub.bookshelfBase || hub.publicBase || '';
        }
        const gh = cfg.github || {};
        const owner = pub.owner || gh.login || gh.owner || '';
        const repo = pub.repo || '';
        if (!owner || !repo) return '';
        const o = String(owner).toLowerCase();
        if (String(repo).toLowerCase() === `${o}.github.io`) return `https://${o}.github.io/`;
        return `https://${o}.github.io/${repo}/`;
    }

    // 記事 1 つの公開 URL (ベース + publicId/)。URL に slug (タイトル由来) を出さないのが S6・ADR-076
    // (イシュー#154: 旧実装は a.slug を使っており「.../無題の記事/」のような日本語 URL になっていた)。
    // ベース未確定、または publicId 未発番 (公開直後の安全網が未実行の旧データ等) なら ''
    _artPageUrl(a) {
        const base = this._artPublicBase();
        if (!base || !a || !a.publicId) return '';
        return `${base.replace(/\/?$/, '/')}${a.publicId}/`;
    }

    _artFindBlock(id) {
        return (this._artDraft.blocks || []).find(b => b.id === id) || null;
    }

    _artUsedAsins() {
        const set = new Set();
        for (const b of (this._artDraft.blocks || [])) {
            if (b.type === 'book' && b.asin) set.add(b.asin);
            if (b.type === 'shelf') for (const it of (b.items || [])) set.add(it.asin);
        }
        return set;
    }

    // K-B (イシュー#276): visualViewport (キーボード表示でビューポートが縮む) に合わせて、
    // フォーカス中の入力欄が隠れていれば隠れない位置までスクロールする。記事エディタ本体と
    // 公開パネル (タグ入力) のみが対象＝app全体の全inputへは広げない (影響範囲を絞る)。
    // visualViewport 非対応環境 (旧ブラウザ・PC) では何もしない no-op。
    _artBindViewportScroll() {
        if (this._artViewportBound) return;
        this._artViewportBound = true;
        const vv = window.visualViewport;
        if (!vv) return;
        const inScope = (el) => !!(el && el.matches && el.matches('input, textarea')
            && el.closest('#art-edit-view, #art-publish-modal') && !el.closest('#art-target-sheet, #art-tag-sheet')); // 上の1枚は _artWatchSheetKeyboard
        const findScrollParent = (el) => {
            let node = el && el.parentElement;
            let fits = null; // 送れる入れ物だが、今は中身が全部入っている
            while (node && node !== document.body) {
                const cs = getComputedStyle(node);
                if (/(auto|scroll)/.test(cs.overflowY)) {
                    if (node.scrollHeight > node.clientHeight) return node;
                    fits = fits || node;
                }
                node = node.parentElement;
            }
            // 本棚・本の全画面は、冊数が少ないと1画面に全部入る。それでもキーボードの分だけ縮めれば送れる (イシュー#1163・行が低くなって出やすくなった)
            if (fits && el.closest('.art-fs-block')) return fits;
            return document.scrollingElement || document.documentElement;
        };
        // 構成A (イシュー#276 step3): キーボード表示中はキーボード直上に補助バーを出し、下部アクションバーを隠す。
        // visualViewport がこれだけ縮んだらキーボード表示とみなす (モックのキーボード近似336pxより十分小さい値)。
        const KB_SHRINK_PX = 150;
        const updateKbBar = () => {
            const view = document.getElementById('art-edit-view');
            if (!view) return;
            const shrink = window.innerHeight - vv.height;
            const open = shrink > KB_SHRINK_PX && inScope(document.activeElement);
            view.classList.toggle('is-kb-open', open);
            // イシュー#742: 下から出す公開パネル (data-ov-narrow="fit") は、パネルの入力欄でキーボードが出ている間だけ
            // 今の全画面の形へ広げる (下端に付いたままだとタグの欄がキーボードの裏に入るため)。css の data-ov-kb-open
            const pub = document.getElementById('art-publish-modal');
            if (pub) pub.toggleAttribute('data-ov-kb-open', open && pub.contains(document.activeElement));
            if (open) {
                const bar = document.getElementById('art-kb-bar');
                // ②差し戻し2回目 (2026-10-12・実測): top を可視域の下端にすると、バー自身の高さの分だけ
                // 可視域からはみ出し (=キーボードに隠れた位置に描かれ)、赤枠が空白を囲む見た目になっていた。
                // バーの「下端」を可視域の下端に合わせる (= top は可視域下端 - バー自身の高さ)。
                if (bar) {
                    const barHeight = bar.offsetHeight || 56;
                    bar.style.top = `${Math.round(vv.height + vv.offsetTop - barHeight)}px`;
                }
            }
        };
        // ②差し戻し (2026-10-12・#277実測): 入力欄の下端を可視域 (visualViewport.height) より
        // 8px以上内側に入れる。MARGINは要求の8pxに安全margin分を足した値。
        // 実測した根本原因 (#277): スクロールコンテナ (.art-col 等) はウィンドウ全体の高さを基準に
        // レイアウトされており、visualViewport が縮んでもそれ自体の clientHeight は変わらない。
        // そのため scrollHeight-clientHeight (可動域) がもともと小さい場合、scrollTop をいくら
        // 増やしても可動域の上限 (実測63px) で頭打ちになり、キーボードの下に隠れたままになっていた。
        // 対策: キーボード表示中はスクロールコンテナの max-height を可視域の下端に合わせて縮め、
        // 可動域そのものを広げてからスクロールする (キーボードが閉じたら元に戻す)。
        const KB_REVEAL_MARGIN = 16;
        let kbShrunkScroller = null;
        const reveal = () => {
            updateKbBar();
            const el = document.activeElement;
            if (!inScope(el)) return;
            const visibleBottom = vv.height + vv.offsetTop;
            const scroller = findScrollParent(el);
            if (scroller && scroller !== document.scrollingElement && scroller !== document.documentElement) {
                const top = scroller.getBoundingClientRect().top;
                const maxH = Math.max(80, Math.round(visibleBottom - top));
                scroller.style.maxHeight = `${maxH}px`;
                kbShrunkScroller = scroller;
            }
            const rect = el.getBoundingClientRect();
            const overlap = rect.bottom - visibleBottom + KB_REVEAL_MARGIN;
            if (overlap > 0) {
                const current = scroller.scrollTop || 0;
                const target = Math.round(current + overlap);
                if (scroller.scrollTo) scroller.scrollTo({ top: target });
                else scroller.scrollTop = target;
            }
        };
        const restoreScrollerHeight = () => {
            if (kbShrunkScroller) { kbShrunkScroller.style.maxHeight = ''; kbShrunkScroller = null; }
        };
        vv.addEventListener('resize', reveal);
        document.addEventListener('focusin', (e) => {
            if (!inScope(e.target)) return;
            // キーボードのアニメーション/visualViewport のリサイズ確定を待つ (環境差があるため複数回試行)
            setTimeout(reveal, 50);
            setTimeout(reveal, 250);
            setTimeout(reveal, 450);
        });
        document.addEventListener('focusout', (e) => {
            if (!inScope(e.target)) return;
            // フォーカスが外れてキーボードが閉じるのを少し待ってから判定し直す。
            // スクロールコンテナの高さ縮小 (上記) も元に戻す (閉じたままだと通常時にコンテンツが切れる)
            setTimeout(() => { updateKbBar(); restoreScrollerHeight(); }, 250);
        });
        const kbDone = document.getElementById('art-kb-bar-done');
        if (kbDone) kbDone.addEventListener('click', () => { if (document.activeElement) document.activeElement.blur(); });
    }

    // ===== イシュー#268: 見たまま編集 (案1・閲覧⇄編集トグル) =====
    // 記事は公開生成器の出力を iframe srcdoc でそのまま描く (閲覧=公開ページと1px一致)。
    // 編集状態では iframe 内へ枠・⋯・＋ (.art-cv-ui) を注入する。注入物は閲覧状態では全部取り除く。
    // mode: 'view' | 'edit' | 'form' ('form' は step3 でブロック別編集に置き換えるまでの旧フォーム表示)
    // イシュー#279 (②承認4段構造の2): view→edit の遷移だけを履歴の1段にする (form は art-fs 側 (_artEditBlock/
    // _artHistHandOver) が別途管理するので対象外・prevMode==='form' の時は push/pop どちらの条件にも
    // 合致しない)。edit→view の能動遷移 (#art-mode-done/#art-bar-done) は積んだ段を history.back 相当で畳む。
    _artSetMode(mode) {
        // artFinish: 閲覧の状態を持たない (開いたらすぐ書ける)。編集の段 (art-edit-mode) も積まない
        const fin = this._artFinishOn();
        const newMode = (mode === 'edit' || mode === 'form') ? mode : (fin ? 'edit' : 'view');
        const prevMode = this._artMode;
        // 「編集」⇄「完了」は同じ場所の相手へ (押したボタンが消えるため)
        if (prevMode !== newMode) {
            const ae = document.activeElement;
            const pressed = ae && (ae.id === 'art-mode-edit' || ae.id === 'art-mode-done' || ae.id === 'art-bar-done');
            if (pressed) this._overlays().handoffFocus(ae, newMode === 'view' ? '#art-mode-edit' : '#art-mode-done');
        }
        if (fin) {
            /* no-op: 段は art-viewing の1つだけ */
        } else if (prevMode === 'view' && newMode === 'edit') {
            this._surface().open('art-edit-mode', { close: (o) => this._artOnEditFaceBack(o, (x) => this._artCompleteEdit(x)), extra: { articleId: this._artEditingId } });
        } else if (prevMode === 'edit' && newMode === 'view') {
            this._surface().close('art-edit-mode', {});
        }
        this._artMode = newMode;
        this._artDropCanvasPress();
        const view = document.getElementById('art-edit-view');
        if (view) view.dataset.artMode = this._artMode;
        this._artApplyFlagClasses();
        this._artCloseBlkMenu();
        this._artCloseAddSheet();
        this._artCloseLookSheet();
        if (this._artMode !== 'form') this._artQueueCanvas();
        if (this._artMode === 'edit') this._artDressCanvas();
    }

    // イシュー#279: 戻る操作 (popstate 経由) で「編集状態」の段が閉じられた時の後始末。
    // ②指示どおり「完了扱いで保存し、閲覧状態に戻る」。_artSetMode('view') を能動的に呼ぶ経路とは
    // 別口 (popstate ハンドラは _modalHistStack から既に pop 済みのエントリの close を呼ぶだけなので、
    // ここで再度 _modalHistPop は呼ばない・呼ぶと二重popになる)。
    async _artCompleteEdit({ fromHistory = false } = {}) {
        if (this._artMode !== 'edit') return; // 既に別モードへ遷移済みなら何もしない (二重発火ガード)
        // artFinish: 編集を終える道が無い (ここは予約を見ずに確定する＝変えていなくても updatedAt が進むので通さない)
        if (this._artFinishOn()) return;
        await this._artFlushSave().catch(() => {});
        this._artMode = 'view';
        this._artDropCanvasPress();
        const view = document.getElementById('art-edit-view');
        if (view) view.dataset.artMode = 'view';
        this._artCloseBlkMenu();
        this._artCloseAddSheet();
        this._artCloseLookSheet();
        this._artQueueCanvas();
    }

    // 全画面から戻った時、出ている絵は全画面の間に描いた物で、押しの受け口も ⋯・＋ も無い。描き直し (80ms＋組み立て) を待つ間の
    // 押しが捨てられるので、戻ったその場で付ける。フォーカスの行き先 (_artCanvasFocus) は描き直しの後に使うので残す (イシュー#1226)
    _artDressCanvas() {
        const frame = document.getElementById('art-canvas-frame');
        const doc = frame && frame.contentDocument;
        if (!doc || !doc.body || doc.body.dataset.artCvBound || !doc.querySelector('.article')) return;
        if (this._artCanvasOrder !== this._artBlockOrder()) return; // 並びが違う絵に付けると、別のブロックの ⋯ になる
        const focus = this._artCanvasFocus, grip = this._artGripFocusIdx;
        this._artCanvasFocus = null; this._artGripFocusIdx = null;
        this._artApplyCanvasChrome();
        this._artCanvasFocus = focus; this._artGripFocusIdx = grip;
    }

    _artQueueCanvas() {
        if (this._artCanvasTimer) clearTimeout(this._artCanvasTimer);
        this._artCanvasTimer = setTimeout(() => { this._artCanvasTimer = null; this._artRenderCanvas(); this._artRenderFinPreview(); }, 80);
    }

    _artBlockOrder() { return JSON.stringify(((this._artDraft && this._artDraft.blocks) || []).map((b) => b.id)); }

    // イシュー#1189・#1214: ブロックを動かした・消した・足した・戻した後、描き直すまで (予約の80ms＋組み立て) は、絵の中の番号が今の並びと違う。
    // その間の押しは、番号でなく「押した時に見えていたブロック」に効かせる。⋯・＋ のメニューは押した所に開くので、描き直すまで覚えておく
    _artCanvasStale() {
        return !!(this._artCanvasTimer || this._artCanvasBuilding) && this._artCanvasOrder !== this._artBlockOrder();
    }

    // 今の絵に出ているブロックの id のうち、上から n 番目より後ろ (n を含む)
    _artDrawnFrom(n) { return JSON.parse(this._artCanvasOrder || this._artBlockOrder()).slice(n); }

    // ids のうち、今も在る最初のブロックが今の並びの何番目か。無ければ none
    _artIndexOfIds(ids, none = -1) {
        const now = ((this._artDraft && this._artDraft.blocks) || []).map((b) => b.id);
        const id = ids.find((x) => now.includes(x));
        return id === undefined ? none : now.indexOf(id);
    }

    // 絵の n 番目のブロックは、今の並びの何番目か (消えていれば -1)
    _artDrawnIndex(n) { return this._artIndexOfIds(this._artDrawnFrom(n).slice(0, 1)); }

    // 絵の n 番目の＋の位置 (すぐ下に見えていたブロックの前。それが消えていれば次に在る物の前、無ければ終わり)
    _artDrawnGap(n) { return this._artIndexOfIds(this._artDrawnFrom(n), (this._artDraft.blocks || []).length); }

    // 描き直しを待つ間に押された ⋯・＋ を覚える
    _artOpenAfterDraw(n, isInsert) {
        this._artCloseBlkMenu();
        const face = this._overlays().top();
        this._artCanvasLater = { articleId: this._artEditingId, isInsert, ids: isInsert ? this._artDrawnFrom(n) : this._artDrawnFrom(n).slice(0, 1), face: face && face.id };
    }

    // 覚えた ⋯・＋ のうち、今も開いてよい物を取り出す (別の記事・書く画面でない・ほかの面が開いた・ブロックが消えた、の時は捨てる)
    _artTakeCanvasLater() {
        const later = this._artCanvasLater;
        this._artCanvasLater = null;
        if (!later || later.articleId !== this._artEditingId || this._artMode !== 'edit') return null;
        const face = this._overlays().top();
        if ((face && face.id) !== later.face) return null;
        const at = this._artIndexOfIds(later.ids, later.isInsert ? this._artDraft.blocks.length : -1);
        return at < 0 ? null : { at, isInsert: later.isInsert };
    }

    // 絵を押している間の印。押し始めから、離した後の click まで。印が在る間は絵を書き換えない
    // (押した物が途中で消えると、ブラウザは click を出さない＝1回の押しが捨てられる・イシュー#1214)
    _artPressStart() {
        clearTimeout(this._artPressTimer);
        if (this._artCanvasPress) return;
        const press = {};
        press.done = new Promise((r) => { press.end = r; });
        this._artCanvasPress = press;
    }

    _artPressEnd() {
        clearTimeout(this._artPressTimer);
        const press = this._artCanvasPress;
        this._artCanvasPress = null;
        if (press) press.end();
    }

    _artPressEndIn(ms) {
        if (!this._artCanvasPress) return;
        clearTimeout(this._artPressTimer);
        this._artPressTimer = setTimeout(() => this._artPressEnd(), ms);
    }

    // 画面や記事が替わった: 離した知らせが来なくても押しを終え、覚えた ⋯・＋ も捨てる
    _artDropCanvasPress() {
        this._artCanvasLater = null;
        this._artPressEnd();
    }

    async _artRenderCanvas() {
        const frame = document.getElementById('art-canvas-frame');
        if (!frame || !this._artDraft || !this.publishArticleGenerator) return;
        if (this._artInlineBlockId) return; // 文章をその場で入力中 (blur で描き直す)
        const gen = (this._artCanvasGen || 0) + 1;
        this._artCanvasGen = gen;
        this._artCanvasBuilding = gen;
        try { await this._artDrawCanvas(frame, gen); } finally { if (this._artCanvasBuilding === gen) this._artCanvasBuilding = 0; }
    }

    async _artDrawCanvas(frame, gen) {
        const order = this._artBlockOrder();
        const tempArticle = { ...this._artDraft, id: this._artDraft.id || '_preview', slug: 'preview', publicId: 'preview' };
        let html = '';
        try {
            const result = await this.publishArticleGenerator.build([tempArticle], { state: this._artBuildPreviewState(), markBlocks: true, adNoticeAs: this._artAdNoticeAs() });
            const file = result.files.find(f => f.path === 'preview/index.html');
            // 生成できなかった時は白紙にせず理由を出す (プレビューの失敗表示と同じ文言の型)
            html = file ? file.content : `<p style="padding:1rem;font-family:sans-serif;color:#a33">記事を表示できませんでした。<br>${BookshelfEscape.escapeHtml((result.errors || []).join(' / '))}</p>`;
        } catch (e) {
            console.warn('[art-canvas] build failed:', e);
            if (gen === this._artCanvasGen) this._artCanvasLater = null; // 描き直せなかった＝開く先の絵が無い
            return;
        }
        while (this._artCanvasPress) await this._artCanvasPress.done; // 押している間は書き換えない
        if (gen !== this._artCanvasGen || this._artInlineBlockId) return; // 後から始まった描画がある＝この結果は古い／題を打ち始めた＝終わりの blur で描き直す
        // イシュー#284/#279: WebKit は同じ iframe への srcdoc 再代入をセッション履歴に積むため、スマホの
        // 「戻る」が iframe 側の履歴で消費され、アプリの段が1回おきに空振りする問題があった。
        // イシュー#377: その対策として「iframe要素ごと新しいものに差し替える」実装にしていたが、要素を
        // DOM から外す瞬間に外側 document の activeElement が <body> へ戻り、その「無フォーカスの窓」
        // (計測で60〜90ms、負荷下はさらに伸びる) に届いたキー入力がどこにも処理されず消える不具合と、
        // 同じ差し替えの非同期往復(onload待ち)が負荷下で積み重なり.article要素の取得が収束しない不具合の
        // 両方の根になっていた。document.open/write/close は同じ iframe 要素・同じ Document オブジェクトの
        // ままで中身だけを置き換えられる(=WebKitでもnavigation履歴を積まない・back-nav-matrix.spec.js
        // A17-A22で確認済み)うえに同期的に完了する(onload待ちが無くなる)ため、要素差し替えをやめてこちらに
        // 統一する。
        const doc = frame.contentDocument;
        doc.open();
        doc.write(html);
        doc.close();
        this._artCanvasOrder = order;
        // 並びがまた変わっていれば、次の描き直しまで覚えたままにする
        const later = order === this._artBlockOrder() ? this._artTakeCanvasLater() : null;
        if (later) this._artCanvasFocus = null; // 次の物を押した＝動かした物へフォーカスを戻さない
        if (doc.body && window.ResizeObserver) {
            if (this._artCanvasRO) this._artCanvasRO.disconnect();
            this._artCanvasRO = new ResizeObserver(() => this._artFitCanvas());
            this._artCanvasRO.observe(doc.body);
        }
        this._artApplyCanvasChrome();
        if (!later) return;
        if (later.isInsert) { this._artOpenAddSheet(later.at); return; }
        const more = doc.querySelector(`.art-cv-more[data-blk-idx="${later.at}"]`);
        if (more) this._artOpenBlkMenu(later.at, more);
    }

    // iframe を中身の高さまで伸ばす＝スクロールは外側1本 (二重スクロールにしない)
    _artFitCanvas() {
        const frame = document.getElementById('art-canvas-frame');
        const doc = frame && frame.contentDocument;
        if (!doc || !doc.documentElement) return;
        frame.style.height = `${doc.documentElement.scrollHeight}px`;
    }

    // イシュー#770 (#759-5・案B): PC の文章の全画面で対象が空の時、生成器は section を出さず左のキャンバスに何も出ない。
    // その位置に仮の section「ここに文章が入ります」を出す (地＋青い outline・灰色の点線は付けない)。.art-cv-ui なので次の描画で外れる。
    // キャンバスが見えている時 (幅>0) だけ出す: スマホの文章の全画面 (キャンバスが隠れている) で高さを変えると、
    // webkit 390 で ResizeObserver loop の pageerror が出た (#759 step4)。
    _artCanvasEmptyTextPlaceholder(doc, frame, i) {
        const b = (this._artDraft.blocks || [])[i];
        if (!b || b.type !== 'text' || (b.markdown || '').trim()) return;
        if (!frame.getBoundingClientRect().width) return;
        const article = doc.querySelector('.article');
        if (!article) return;
        let last = null;
        for (let j = i - 1; j >= 0 && !last; j--) last = doc.querySelector(`section[data-art-idx="${j}"]`);
        if (!last) last = article.querySelector(':scope > .tags') || article.querySelector(':scope > h1');
        const style = doc.createElement('style');
        style.className = 'art-cv-ui';
        style.textContent = '.art-cv-text-ph{min-height:64px;display:flex;align-items:center;justify-content:center;color:#596f80;font-size:13px;border-radius:8px;background:rgba(61,82,255,.035);outline:2px solid #3d52ff;outline-offset:6px;margin:1.2em 0}';
        doc.head.appendChild(style);
        const sec = doc.createElement('section');
        sec.className = 'blk art-cv-ui art-cv-text-ph';
        sec.dataset.artPhIdx = String(i);
        sec.textContent = 'ここに文章が入ります';
        if (last && last.parentNode) last.after(sec); else article.appendChild(sec);
    }

    _artApplyCanvasChrome() {
        const frame = document.getElementById('art-canvas-frame');
        const doc = frame && frame.contentDocument;
        if (!doc || !doc.body) return;
        doc.querySelectorAll('.art-cv-ui').forEach(el => el.remove());
        doc.querySelectorAll('.art-cv-blk').forEach(el => el.classList.remove('art-cv-blk'));
        // イシュー#278: PCの文章ブロック右ペイン編集中は、左の記事で対象ブロックを枠で示し、開いた直後だけその位置へ送る
        // (入力のたびには送らない=読んでいる位置が飛ばない)。枠は .art-cv-ui で次の描画時に外れる。
        if (this._artMode === 'form' && this._artFsBlockId) {
            const i = (this._artDraft.blocks || []).findIndex(x => x.id === this._artFsBlockId);
            const sec = i >= 0 ? doc.querySelector(`section[data-art-idx="${i}"]`) : null;
            if (sec) {
                const style = doc.createElement('style');
                style.className = 'art-cv-ui';
                style.textContent = '.art-cv-fs-target{outline:2px solid #3d52ff;outline-offset:6px;border-radius:4px}';
                doc.head.appendChild(style);
                sec.classList.add('art-cv-blk', 'art-cv-fs-target');
                // 左の記事をクリックした後 (フォーカスが iframe 内) でも Esc=完了 が効くよう親へ中継する (スマホ全画面と同じ規則)
                if (!doc.body.dataset.artFsEscBound) {
                    doc.body.dataset.artFsEscBound = '1';
                    window.Shortcuts.attach(doc); // どの画面でも効くキー (⌘K 等) も iframe の中で効かせる (js/ui/shortcuts.js)
                    doc.addEventListener('keydown', (e) => {
                        if (window.Surface.isEsc(e) && this._artMode === 'form') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                    });
                }
                if (this._artFsScrollPending) {
                    this._artFsScrollPending = false;
                    const col = document.querySelector('#art-edit-view .art-col');
                    if (col) col.scrollTop = Math.max(0, frame.offsetTop - col.offsetTop + sec.offsetTop - 16);
                }
            } else if (i >= 0 && this._artSixOn()) {
                this._artCanvasEmptyTextPlaceholder(doc, frame, i);
            }
        }
        if (this._artMode === 'edit') {
            const style = doc.createElement('style');
            style.className = 'art-cv-ui';
            style.textContent = ART_CANVAS_CHROME_CSS;
            doc.head.appendChild(style);
            const article = doc.querySelector('.article');
            const blocks = this._artDraft.blocks || [];
            // タイトル空の記事は生成器が空の<h1>を出す (高さ0pxでタップ不可、イシュー#275)。
            // 編集状態でだけ ::before でプレースホルダを足して、その場入力 (_artEditTitleInline) への入口を作る。
            // 閲覧状態 (このブロックの外) はこの処理を通らないため、公開ページとの1px一致は崩れない。
            const h1 = article && article.querySelector(':scope > h1');
            if (h1) {
                if (!String(this._artDraft.title || '').trim()) { h1.classList.add('art-cv-h1-ph'); h1.setAttribute('data-ph', 'タイトルを入力'); }
                else { h1.classList.remove('art-cv-h1-ph'); h1.removeAttribute('data-ph'); }
            }
            const sections = new Map([...doc.querySelectorAll('section[data-art-idx]')].map(el => [Number(el.dataset.artIdx), el]));
            const pcReorder = window.viewport.isWide(); // 境目はjs/ui/viewport.js(900px)に一本化(イシュー#505)
            // PC はつまみと⋯をブロック枠の上辺の線の上に乗せる (下端=枠線・左右対称)。先頭の見出しの文字と重ならない (イシュー#278 ②指摘)
            doc.body.classList.toggle('art-cv-pc', pcReorder);
            // イシュー#770 (#759-3): ① artSix が on なら「＋ ここに追加」をホバーしなくても常に見せる (ART_CANVAS_CHROME_CSS が body の class で分ける)
            doc.body.classList.toggle('art-cv-six', this._artSixOn() || this._artFinishOn());
            const svg = (name) => (typeof icon === 'function' ? icon(name, { size: 16 }) : '');
            // artFinish: ブロックの間は細い線＋小さな＋ (常に見える・押せる幅は 44px)、末尾だけ字つきの［ブロックを追加］
            const fin = this._artFinishOn();
            const mkInserter = (index, atEnd = false) => {
                const row = doc.createElement('div');
                row.className = 'art-cv-ui art-cv-ins';
                if (fin && !atEnd) {
                    row.classList.add('art-cv-ins-line');
                    row.innerHTML = `<button type="button" class="art-cv-ins-btn" data-ins-index="${index}" aria-label="ここにブロックを追加" title="ここにブロックを追加"><span class="art-cv-ins-dot">${svg('plus')}</span></button>`;
                    return row;
                }
                if (fin) {
                    row.innerHTML = `<button type="button" class="art-cv-ins-btn" data-ins-index="${index}">${svg('plus')}<span>ブロックを追加</span></button>`;
                    return row;
                }
                row.innerHTML = `<button type="button" class="art-cv-ins-btn" data-ins-index="${index}" aria-label="ここに追加">${svg('plus')}<span>ここに追加</span></button>`;
                return row;
            };
            // イシュー#288(ハヘロ2026-10-19 03:51決裁で作り直し): ブロック種別は種類名だけ(空/未選択の接尾辞は出さない。
            // 空であることは案内文言 EMPTY_GUIDE 側で伝える)。アイコンはLucide(#262で使用のfile-text/book/library)。
            // 左上の独立チップはやめ、右上の⋯ボタンと1つのピルに統合する(mkOps 参照)。
            const CHIP_ICON = { text: 'file-text', book: 'book', shelf: 'library' };
            const chipLabel = (b) => {
                if (b.type === 'text') return '文章';
                if (b.type === 'book') return '本';
                const n = (b.items || []).length;
                return n ? `本棚・${n}冊` : '本棚';
            };
            const EMPTY_GUIDE = { text: 'タップして文章を書く', book: 'タップして本を選ぶ', shelf: 'タップして本を追加' };
            // イシュー#770 (#759-5): ① artSix が on なら、空の文章ブロックの案内は「ここに文章（タップして書く）」(記事の上で場所が分かる字)
            if (this._artSixOn()) EMPTY_GUIDE.text = 'ここに文章（タップして書く）';
            // 挿入の基準点: ブロックが1つも描かれていない時はタイトル (とタグ) の直後
            let last = null;
            if (article) last = article.querySelector(':scope > .tags') || article.querySelector(':scope > h1');
            // イシュー#288 ②指摘: 本棚ブロックは0冊でも生成器が(ほぼ高さ0の)sectionを出すため、
            // 「sectionが無い」だけでなく「ブロックが論理的に空」かどうかで判定する(3種とも同じ扱いに揃える)。
            const isEmptyBlock = (b) => (b.type === 'text' && !(b.markdown || '').trim())
                || (b.type === 'book' && !b.asin)
                || (b.type === 'shelf' && !(b.items || []).length);
            blocks.forEach((b, i) => {
                let sec = sections.get(i);
                if (!sec) {
                    // 生成器が何も出さないブロック (空の文章・本未選択) は公開ページには出ない。編集状態でだけ仮の枠を出す
                    sec = doc.createElement('section');
                    sec.className = 'blk art-cv-ui';
                    sec.dataset.artIdx = String(i);
                    if (last && last.parentNode) last.after(sec); else if (article) article.appendChild(sec);
                }
                if (isEmptyBlock(b)) {
                    // 生成器が仮に何か出していても(例: 0冊の本棚)、編集状態では案内1つに統一して上書きする
                    sec.classList.add('art-cv-empty');
                    sec.innerHTML = `<button type="button" class="art-cv-empty-guide" data-blk-idx="${i}">${BookshelfEscape.escapeHtml(EMPTY_GUIDE[b.type] || 'タップして編集')}</button>`;
                } else {
                    sec.classList.remove('art-cv-empty');
                    // 除外中の本 (イシュー#669): 生成器は公開と同じく出さない。編集状態でだけ印を足し、書き手が気づいて外せるようにする
                    const exN = (b.type === 'book' ? [b.asin] : b.type === 'shelf' ? (b.items || []).map(it => it.asin) : [])
                        .filter(a => a && this._artBookState(a).excluded).length;
                    if (exN) {
                        const note = doc.createElement('p');
                        note.className = 'art-cv-ui art-cv-excluded';
                        note.textContent = b.type === 'book' ? '除外中の本です。記事に出ません' : `除外した本 ${exN} 冊は記事に出ません`;
                        sec.appendChild(note);
                    }
                }
                sec.classList.add('art-cv-blk');
                // イシュー#580: iOS WebKit は要素自身か祖先に click リスナーが無いとタップから click を合成しない
                // (document の委譲だけでは数えられず、ブロックの余白タップが無反応になる)。空の受け口を付けて
                // 「クリックできる要素」にする。処理の本体は下の doc の click 委譲のまま (ここでは何もしない)
                if (!sec._artTapBound) { sec.addEventListener('click', () => {}); sec._artTapBound = true; }
                sec.before(mkInserter(i));
                // イシュー#288: 種別アイコン+文言+⋯を1つのピルボタンに統合(ハヘロ2026-10-19決裁「右で3点メニューと統合」)。
                // 押すと従来どおりブロック操作メニュー(編集/上へ/下へ/削除)を開く(.art-cv-more のクリック委譲をそのまま使う)。
                const ops = doc.createElement('div');
                ops.className = 'art-cv-ui art-cv-ops';
                const label = chipLabel(b);
                ops.innerHTML = `<button type="button" class="art-cv-more" data-blk-idx="${i}" aria-label="${BookshelfEscape.escapeHtml(label)}ブロックの操作" aria-haspopup="menu">${svg(CHIP_ICON[b.type] || 'file-text')}<span>${BookshelfEscape.escapeHtml(label)}</span>${svg('more-horizontal')}</button>`;
                sec.appendChild(ops);
                // イシュー#278: PC (900px超) だけブロック左につまみ。マウスでドラッグ・↑↓で並べ替え (スマホは⋯→上へ/下へのまま)
                if (pcReorder) {
                    const grip = doc.createElement('button');
                    grip.type = 'button';
                    grip.className = 'art-cv-ui art-cv-grip';
                    grip.dataset.blkIdx = String(i);
                    grip.dataset.blkId = b.id; // 描き直し前の古いキャンバスで続けて押されても、同じブロックを動かす
                    grip.title = 'ドラッグ・↑↓で移動';
                    grip.setAttribute('aria-label', `${i + 1}番目のブロックを並べ替え（上下矢印で移動）`);
                    grip.innerHTML = svg('grip-vertical');
                    sec.appendChild(grip);
                }
                last = sec;
            });
            const endIns = mkInserter(blocks.length, true);
            if (last && last.parentNode) last.after(endIns); else if (article) article.appendChild(endIns);
            // キーボードで動かした直後は、移動先ブロックのつまみへフォーカスを追従させる
            if (this._artGripFocusIdx != null) {
                const idx = this._artGripFocusIdx;
                const g = doc.querySelector(`.art-cv-grip[data-blk-idx="${idx}"]`);
                this._artGripFocusIdx = null;
                if (g) this._overlays().handoffFocus(null, g, { after: true }); // iframe ごと移す (webkit は中の focus() だけだとキーが届かない時が在る・イシュー#1189)
            }
            // #935: 文章の編集を閉じた後・⋯メニューの上へ/下へ/削除の後は、描き直したキャンバスの中の同じブロックの「◯◯ブロックの操作」へ戻す
            // (押した元・編集の面が消えて BODY や頭へ落ちないように)。ブロックが無ければ、その位置の「ここに追加」
            if (this._artCanvasFocus) {
                const want = this._artCanvasFocus;
                this._artCanvasFocus = null;
                const bi = want.blockId ? blocks.findIndex((x) => x.id === want.blockId) : -1;
                const t = (bi >= 0 && doc.querySelector(`.${want.grip ? 'art-cv-grip' : 'art-cv-more'}[data-blk-idx="${bi}"]`))
                    || doc.querySelector(`.art-cv-ins-btn[data-ins-index="${Math.min(want.insIndex || 0, blocks.length)}"]`);
                if (t) this._overlays().handoffFocus(null, t, { after: true });
            }
            if (!doc.body.dataset.artCvBound) {
                doc.body.dataset.artCvBound = '1';
                window.Shortcuts.attach(doc); // どの画面でも効くキー (⌘K 等) も iframe の中で効かせる (js/ui/shortcuts.js)
                // iframe 内にフォーカスがある時の Esc は親文書へ届かない。シート/メニューを閉じる処理へ中継する
                window.Surface.onEsc(doc, (e) => {
                    // 開いている面がある時だけ中継する (何も開いていない時に中継すると記事エディタごと閉じてしまう)
                    const open = ['art-add-sheet', 'art-look-sheet', 'art-tag-sheet', 'art-blk-menu'].some(id => { const el = document.getElementById(id); return el && !el.hidden; });
                    // artFinish: 書く間のフォーカスはほとんどこの中に在る。題を打っている時の Esc は題を終えるだけ、
                    // 何も打っていない時の Esc は親へ渡す (←と同じく、保存してから一覧へ戻る)
                    const fin = !open && this._artFinishOn() && this._artMode === 'edit';
                    if (fin && e.target && e.target.matches && e.target.matches('input, textarea')) { e.target.blur(); e.preventDefault(); return; }
                    if (open || fin) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                });
                // つまみに合わせて ↑↓・Alt+↑↓ (1つ移動・イシュー#278・#1189)。番号でなく id で引くので、描き直しを待たずに続けて押しても同じブロックが動く
                doc.addEventListener('keydown', (e) => {
                    const g = e.target.closest && e.target.closest('.art-cv-grip');
                    if (!g || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                    e.preventDefault();
                    const from = (this._artDraft.blocks || []).findIndex(x => x.id === g.dataset.blkId);
                    if (from < 0) return;
                    this._artMoveBlock(from, e.key === 'ArrowUp' ? from - 1 : from + 1, { undo: true, announce: true, focusGrip: true });
                });
                // イシュー#278: つまみのドラッグ。挿入位置＝ブロック間の「ここに追加」行の縦中央 (ブロック間の中央) に線を出す
                // イシュー#580: ドラッグ終わりの pointerup に続く click (共通祖先= section 等に届く) でブロック編集が開かないよう、終わった時刻を控える
                let dragEndAt = 0;
                // 絵を押している間の印 (_artPressStart)。click は離したすぐ後に来る。来ない押し (指で送った・長押し等) は、離して100msで終える
                const isKeyPress = (e) => e.key === ' ' && !!e.target.closest && !!e.target.closest('button');
                doc.addEventListener('pointerdown', () => this._artPressStart(), true);
                doc.addEventListener('keydown', (e) => { if (isKeyPress(e)) this._artPressStart(); }, true);
                doc.addEventListener('keyup', (e) => { if (isKeyPress(e)) this._artPressEndIn(100); }, true);
                for (const t of ['pointerup', 'pointercancel']) doc.addEventListener(t, () => this._artPressEndIn(100), true);
                doc.addEventListener('click', () => this._artPressEndIn(0), true);
                doc.defaultView.addEventListener('blur', () => this._artPressEndIn(100));
                doc.addEventListener('pointerdown', (e) => {
                    const g = e.target.closest && e.target.closest('.art-cv-grip');
                    if (!g || e.button !== 0) return;
                    e.preventDefault();
                    this._artCanvasLater = null;
                    const from = Number(g.dataset.blkIdx);
                    const sec = g.closest('section');
                    const art = doc.querySelector('.article');
                    const gaps = [...doc.querySelectorAll('.art-cv-ins')].map(row => { const r = row.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
                    if (!sec || !art || !gaps.length) return;
                    const sr = sec.getBoundingClientRect();
                    const line = doc.createElement('div');
                    line.className = 'art-cv-ui art-cv-dropline';
                    line.style.left = `${sr.left + doc.defaultView.scrollX}px`;
                    line.style.width = `${sr.width}px`;
                    line.hidden = true;
                    doc.body.appendChild(line);
                    sec.classList.add('art-cv-dragging');
                    let target = null;
                    const onMove = (ev) => {
                        let best = 0;
                        gaps.forEach((y, k) => { if (Math.abs(y - ev.clientY) < Math.abs(gaps[best] - ev.clientY)) best = k; });
                        target = best;
                        line.hidden = best === from || best === from + 1; // 元の位置と同じ所には線を出さない
                        line.style.top = `${gaps[best] - 1 + doc.defaultView.scrollY}px`;
                        line.dataset.gap = String(best);
                        // 記事の外側 (.art-col) が縦スクロールの本体。上下端40px以内に来たら少しずつ送る (長い記事で画面外へ運べるように)
                        const col = document.querySelector('#art-edit-view .art-col');
                        const fr = document.getElementById('art-canvas-frame').getBoundingClientRect();
                        if (col) {
                            const y = fr.top + ev.clientY, cr = col.getBoundingClientRect();
                            if (y > cr.bottom - 40) col.scrollTop += 16;
                            else if (y < cr.top + 40) col.scrollTop -= 16;
                        }
                    };
                    const onUp = (ev) => {
                        dragEndAt = Date.now();
                        doc.removeEventListener('pointermove', onMove);
                        doc.removeEventListener('pointerup', onUp);
                        doc.removeEventListener('pointercancel', onUp);
                        line.remove();
                        sec.classList.remove('art-cv-dragging');
                        if (ev.type === 'pointercancel' || target == null || target === from || target === from + 1) return;
                        // 絵の番号を今の並びに読み替える (描き直しを待つ間に引いた時は違う)
                        const at = this._artDrawnIndex(from);
                        const to = this._artDrawnGap(target);
                        if (at >= 0) this._artMoveBlock(at, to > at ? to - 1 : to, { undo: true, announce: true });
                    };
                    doc.addEventListener('pointermove', onMove);
                    doc.addEventListener('pointerup', onUp);
                    doc.addEventListener('pointercancel', onUp);
                });
                // 記事の絵の余白のタップでも ⋯ のメニューを閉じる (iPhone は余白で click が来ない・イシュー#1115)
                window.Surface.onMissedClick(doc, () => this._artCloseBlkMenu());
                doc.addEventListener('click', (e) => {
                    this._artCanvasLater = null; // 続けて別の物を押したら、後の押しだけを使う
                    this._artCanvasFocus = null; // 描き直しの後に、前のブロックへフォーカスを戻さない
                    const h1 = this._artMode === 'edit' && !e.target.closest('.art-cv-title') ? e.target.closest('.article > h1') : null;
                    if (h1) { e.preventDefault(); this._artEditTitleInline(h1); return; }
                    const ins = e.target.closest('.art-cv-ins-btn');
                    const more = ins ? null : e.target.closest('.art-cv-more');
                    if (ins || more) {
                        e.preventDefault();
                        const n = Number(ins ? ins.dataset.insIndex : more.dataset.blkIdx);
                        if (this._artCanvasStale()) { this._artOpenAfterDraw(n, !!ins); return; }
                        if (ins) { this._artOpenAddSheet(this._artDrawnGap(n)); return; }
                        const at = this._artDrawnIndex(n);
                        if (at >= 0) this._artOpenBlkMenu(at, more);
                        return;
                    }
                    // イシュー#288: 空ブロックの案内 (文章/本/本棚いずれも) をタップしたら、そのブロックの編集を開く
                    const guide = e.target.closest('.art-cv-empty-guide');
                    if (guide) { e.preventDefault(); this._artCloseBlkMenu(); const gb = (this._artDraft.blocks || [])[this._artDrawnIndex(Number(guide.dataset.blkIdx))]; if (gb) this._artEditBlock(gb.id); return; }
                    // 編集状態でブロックの本文をタップしたら、そのブロックの編集 (文章=全画面EasyMDE・本棚/本=全画面フォーム) を開く。
                    // イシュー#580: 以前は文章だけだった (#276 step3) ため、本の入った本棚/本ブロックはタップしても何も起きず、
                    // 空の案内 (.art-cv-empty-guide) が消えた途端に本を足す入口が「⋯→編集」だけになっていた。種類に依らず同じ規則にする。
                    // ブロック内の操作部品 (つまみ・⋯ピル等の .art-cv-ui。仮枠の section 自身は除く) はそれぞれの操作を優先し、ドラッグ直後の click は捨てる。
                    // 書影・書名リンクは編集中は外へ出さない (下の preventDefault) だけで操作が無かったため、ブロックの編集を開く側に含める
                    const sec = this._artMode === 'edit' && !e.target.closest('.art-cv-ui:not(section)') && Date.now() - dragEndAt > 400 ? e.target.closest('section.art-cv-blk') : null;
                    const tb = sec ? (this._artDraft.blocks || [])[this._artDrawnIndex(Number(sec.dataset.artIdx))] : null;
                    if (tb) { e.preventDefault(); this._artCloseBlkMenu(); this._artEditBlock(tb.id); return; }
                    if (this._artMode === 'edit' && e.target.closest('a')) e.preventDefault(); // 編集中は書影・書名のリンクで外へ出ない
                    this._artCloseBlkMenu();
                });
            }
        }
        this._artFitCanvas();
    }

    _artOpenAddSheet(index) {
        const sheet = document.getElementById('art-add-sheet');
        if (!sheet) return;
        this._artCloseBlkMenu();
        this._artAddIndex = index;
        const hasAnyShelf = this.bookshelfManager.getBookshelves().length > 0;
        const shelfItem = sheet.querySelector('[data-block-type="shelf"]');
        if (shelfItem) {
            shelfItem.disabled = !hasAnyShelf;
            shelfItem.title = hasAnyShelf ? '' : '本棚がまだありません。先に本棚を作ります。';
        }
        sheet.hidden = false;
        const frame = document.getElementById('art-canvas-frame');
        const plus = () => frame && frame.contentDocument && frame.contentDocument.querySelector(`.art-cv-ins-btn[data-ins-index="${index}"]`);
        this._artPlaceUnder(sheet, () => { const b = plus(); return b ? this._artFrameAnchor(b) : null; });
        const first = sheet.querySelector('.art-add-sheet-item:not([disabled])');
        if (first) first.focus();
        this._surface().open('art-add-sheet', { close: (o) => this._artCloseAddSheet(o), opener: plus(), extra: { articleId: this._artEditingId, menuIndex: index } });
    }

    // keepHistory: 続けて全画面を開く時は、積んだ履歴1段をそのまま全画面へ引き継ぐ (_artHistHandOver)。
    // history.back() の直後に pushState すると、非同期の back が新しい段を消してしまう (イシュー#259 と同じ罠)
    _artCloseAddSheet({ fromHistory = false, keepHistory = false } = {}) {
        const sheet = document.getElementById('art-add-sheet');
        if (!sheet || sheet.hidden) return;
        sheet.hidden = true;
        this._surface().close('art-add-sheet', { fromHistory, hist: !keepHistory });
        // 続けて全画面を開く時は、開いた＋ (iframe の中) へ戻ったフォーカスを外す＝残すと、全画面の Esc が iframe の中へ行って効かない
        if (keepHistory && document.activeElement === document.getElementById('art-canvas-frame')) document.activeElement.blur();
    }

    // スマホの「戻る」履歴: from の段を消さずに to の閉じ処理へ付け替える (積み直さない＝history を動かさない)
    _artHistHandOver(fromId, toId, close) {
        if (this.nav) { // 段階③: 段の付け替えは台帳 (rename → 写しを replace)
            if (!this.nav.hasFace(fromId)) return false;
            this.nav.rename(fromId, toId, close);
            return true;
        }
        const st = this._modalHistStack;
        const e = st && st.find((x) => x.id === fromId);
        if (!e) return false;
        e.id = toId;
        e.close = close;
        return true;
    }

    // iframe の中のボタンの位置を、親文書の座標へ写した透明なアンカー (_placeAnchoredMenu に渡す)
    _artFrameAnchor(btnInFrame) {
        const anchor = document.getElementById('art-blk-menu-anchor');
        const fr = document.getElementById('art-canvas-frame').getBoundingClientRect();
        const br = btnInFrame.getBoundingClientRect();
        Object.assign(anchor.style, { top: `${fr.top + br.top}px`, left: `${fr.left + br.left}px`, width: `${br.width}px`, height: `${br.height}px` });
        return anchor;
    }

    _artOpenBlkMenu(idx, btnInFrame) {
        const menu = document.getElementById('art-blk-menu');
        const anchor = document.getElementById('art-blk-menu-anchor');
        const frame = document.getElementById('art-canvas-frame');
        if (!menu || !anchor || !frame) return;
        const blocks = this._artDraft.blocks || [];
        this._artMenuBlkIdx = idx;
        this._artFrameAnchor(btnInFrame);
        menu.querySelector('[data-blk-act="up"]').disabled = idx <= 0;
        menu.querySelector('[data-blk-act="down"]').disabled = idx >= blocks.length - 1;
        menu.hidden = false;
        this._placeAnchoredMenu(anchor, menu);
        // ⋯は iframe 内のボタン＝押した直後のフォーカスは iframe の中。Esc/キーボード操作が親へ届くよう項目へ移す
        const first = menu.querySelector('.art-more-item:not([disabled])');
        if (first) first.focus();
        this._surface().open('art-blk-menu', { close: (o) => this._artCloseBlkMenu(o), opener: btnInFrame, extra: { articleId: this._artEditingId } }); // 閉じたら同じブロックの⋯へ戻す (#952)
    }

    _artCloseBlkMenu({ fromHistory = false, keepHistory = false } = {}) {
        const menu = document.getElementById('art-blk-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        this._surface().close('art-blk-menu', { fromHistory, hist: !keepHistory });
    }

    _artBlkMenuAction(act) {
        const idx = this._artMenuBlkIdx;
        const blocks = this._artDraft.blocks || [];
        const b = blocks[idx];
        // 本棚/本の「編集」は全画面へ移る＝⋯メニューの履歴1段をそのまま全画面へ引き継ぐ
        const toFs = act === 'edit' && b && b.type !== 'text';
        this._artCloseBlkMenu({ keepHistory: toFs });
        if (!b) return;
        // #935: 動かした・消した後の行き先 (描き直しの後に _artRenderCanvas が入れる)。消した時は直前のブロック、無ければその位置の「ここに追加」
        if (act === 'up' || act === 'down') this._artCanvasFocus = { blockId: b.id };
        else if (act === 'delete') this._artCanvasFocus = { blockId: idx > 0 ? blocks[idx - 1].id : null, insIndex: idx };
        if (act === 'up' || act === 'down') {
            this._artMoveBlock(idx, act === 'up' ? idx - 1 : idx + 1, { undo: this._artFinishOn() }); // artFinish: ⋯ で動かした時も［元に戻す］を出す
        } else if (act === 'delete') {
            this._artRemoveBlock(b.id);
        } else if (act === 'edit') {
            this._artEditBlock(b.id);
        }
    }

    // ブロックの編集: 文章・本棚・本のいずれも全画面で一括確定 (キャンセル/完了・イシュー#276 step3で統一)。
    // 全画面の中身は既存の部品 (本の行・短文メモ・チップ・本の引き出し/リストピッカー・文章はEasyMDE) をそのまま使う＝
    // 旧フォーム (#art-blocks) を対象ブロック1つだけに絞って出す ('form' モード)。
    _artEditBlock(blockId) {
        const blocks = this._artDraft.blocks || [];
        const b = blocks.find(x => x.id === blockId);
        if (!b) return;
        this._artFsBlockId = blockId;
        this._artFsSnapshot = JSON.stringify(b);
        this._artMemoSaved = new Set(); // 開いた時は「保存済み」を出さない
        this._artWatchUnsent();
        if (b.type === 'shelf') this._artActiveShelfBlockId = blockId;
        if (b.type === 'book' && !b.asin) this._artPendingBookBlockId = blockId;
        const t = document.getElementById('art-fs-title');
        if (t) t.textContent = b.type === 'shelf' ? '本棚を編集' : b.type === 'book' ? '本を編集' : '文章を編集';
        // イシュー#278: ブロック種別を data-art-fs-type に出す (900px超の文章は CSS で右ペイン表示＋左に記事)
        const ev = document.getElementById('art-edit-view');
        if (ev) ev.dataset.artFsType = b.type;
        this._artFsScrollPending = b.type === 'text';
        this._artSetMode('form');
        if (b.type === 'text') this._artQueueCanvas();
        this._artRenderBlocks();
        this._artRenderDrawer();
        // スマホの「戻る」= 完了 (Esc と同じ・②決裁)。直前のシート/⋯メニューの段があれば引き継ぐ
        const closeFs = (o) => this._artCloseBlockFs(true, o);
        if (!this._artHistHandOver('art-add-sheet', 'art-fs', closeFs) && !this._artHistHandOver('art-blk-menu', 'art-fs', closeFs)) {
            this._surface().open('art-fs', { close: closeFs, extra: { articleId: this._artEditingId, blockId } });
        } else {
            // イシュー#291: handover(段を引き継ぐ)経路は _modalHistPush を通らず history も触らない
            // ため、state に blockId が入らない。進むで開き直せるよう、現在の段を blockId 付きで
            // replaceState しておく(段数・位置は変えない)。
            if (this.nav) this.nav.setExtra('art-fs', { blockId });
            else history.replaceState(Object.assign({}, history.state, { blockId }), '', location.href);
        }
        const col = document.querySelector('#art-edit-view .art-col');
        if (col) col.scrollTop = 0;
        // イシュー#276 step3: 文章ブロックは長文メモと同じ EasyMDE を全画面で開く (#247の遅延読込を流用)
        if (b.type === 'text') this._artOpenTextFsEditor(b);
        // ② artBookBlock (#767-c・d): 本ブロックの全画面の間は引き出しの対象をこのブロックにする (asin が有っても)。
        // 「＋ ここに追加→本」で作ったばかりで asin が空なら、本棚ブロック (art-fs→art-sheet) と同じ順で引き出しを開く
        if (b.type === 'book' && this._artBookBlockOn()) {
            this._artPendingBookBlockId = blockId;
            this._artRenderDrawer();
            if (this._artNewBookMarkId === blockId && !b.asin) {
                this._artNewBookMarkId = null;
                this._artOpenSheet();
            }
        }
    }

    // 文章ブロックの全画面編集 (EasyMDE)。長文メモの _openBookMemoInAppEditor と同型。
    // 変更は codemirror の change イベントで都度 b.markdown へ反映 (_artScheduleSave のみ・
    // _artRenderBlocks は呼ばない=呼ぶとエディタが作り直されてカーソル位置が飛ぶため、
    // shelfの短文メモ入力と同じ方針)。
    async _artOpenTextFsEditor(b) {
        try {
            await this._ensureEasyMDELoaded();
        } catch (e) {
            console.error('EasyMDE読み込みに失敗:', e);
            const host = document.querySelector('.art-fs-text-editor');
            if (host) host.insertAdjacentHTML('afterbegin', '<p class="art-fs-note">エディタを読み込めませんでした。接続を確かめて開き直します。</p>');
            return;
        }
        // 読込中に閉じられた/別ブロックへ切り替わっていたら何もしない
        if (this._artFsBlockId !== b.id || this._artMode !== 'form') return;
        const ta = document.getElementById('art-text-fs-textarea');
        if (!ta) return;
        if (this._artTextFsEditor) {
            this._mdeFlushInput(this._artTextFsEditor); // 開き直す前に、打ったばかりの字を下書きへ (イシュー#1055)
            this._mdeDestroyEditor(this._artTextFsEditor);
            this._artTextFsEditor = null;
        }
        ta.value = b.markdown || '';
        // 右ペインで開いているか = 文章ブロックの form で #art-blocks がペイン配置 (position:absolute) になっているか
        const blocksHost = document.getElementById('art-blocks');
        const inPane = !!blocksHost && getComputedStyle(blocksHost).position === 'absolute';
        // イシュー#279: EasyMDE生成は _openMdEditor (長文メモと共通)。保存方式は自動保存のまま
        // (onChange で都度 markdown へ反映)・フォーカスは PC (900px超・右ペイン) のみ (イシュー#278踏襲)。
        if (this._artTextFsKbOff) this._artTextFsKbOff();
        this._artTextFsKbOff = this._watchFsKeyboard(document.getElementById('art-edit-view'), () => this._artTextFsEditor); // 読書ノートと同じ口。キーボードの上で欄を終える (イシュー#1189)
        this._artTextFsEditor = this._openMdEditor({
            textareaEl: ta, compact: inPane, showStatus: false, autoFocusIfWide: true,
            onChange: (md) => {
                const blocks = this._artDraft.blocks || [];
                const idx = blocks.findIndex(x => x.id === b.id);
                if (idx < 0) return;
                blocks[idx].markdown = md;
                this._artScheduleSave();
                this._artQueueCanvas();
            },
        });
    }

    // commit=false (キャンセル) は全画面を開いた時点のブロックへ戻す。変更があれば確認を出す
    // (C・イシュー#276: P21 対応)。「編集に戻る」を選んだら閉じず false を返す (popstate 経由の
    // 呼び出しなら汎用モーダル履歴ハンドラ (6210行台) が history を積み直す)。短文メモ (.art-fs-memo)
    // はこのスナップショットに含まれず、300ms の予約で saveNote() する別経路 (画面を離れる時は
    // _artSettlePendingSave が確定する・イシュー#609) のため、確認の対象外
    // (ここで戻すのはブロック自体の並び・追加・削除・表示トグルのみ・決めたルールは04へ記載)。
    async _artCloseBlockFs(commit, { fromHistory = false } = {}) {
        if (this._artMode !== 'form') return;
        this._artCloseItemMenu();
        this._mdeFlushInput(this._artTextFsEditor); // 打ったばかりの字を先に下書きへ＝変更の有無の判定に入れる (イシュー#1055)
        const id = this._artFsBlockId;
        const blocks = this._artDraft.blocks || [];
        const i = id ? blocks.findIndex(x => x.id === id) : -1;
        if (!commit && i >= 0 && this._artFsSnapshot) {
            const changed = JSON.stringify(blocks[i]) !== this._artFsSnapshot;
            if (changed) {
                const type = blocks[i].type;
                const message = type === 'shelf'
                    ? 'この本棚で行った変更（並び替え・追加・削除）を取り消します。\nひとことは本ごとに保存しているため残ります。'
                    : type === 'book'
                        ? 'この本で行った変更を取り消します。'
                        : 'この文章で行った変更を取り消します。'; // イシュー#276 step3: 文章ブロック (EasyMDE) も同じ確認に揃える
                const ok = await confirmDialog({
                    title: '変更を破棄しますか？',
                    message,
                    okLabel: '変更を破棄',
                    cancelLabel: '編集を続ける',
                    danger: true
                });
                if (!ok) return false; // 閉じなかった
            }
        }
        this._artDropUndoToast(); // 閉じる事が決まった後 (「編集を続ける」なら残す)・イシュー#1163
        this._artBulkUndo = null;
        // X3(イシュー#529・A-c): art-sheet(本棚ブロックの引き出し)も一緒に積まれていれば、1回の
        // applyで両方を畳む(nav.closeArtFsSheet・unwind:true)。個別closeを2回呼ぶとgoが重ねがけに
        // なり画面が壊れる副作用があった(#528 step4で実測)ため避ける。戻る由来(fromHistory)は
        // 台帳が既に外しているのでhistory操作はしない(DOM/overlayの後始末だけ)
        const sheetAlsoOpen = this.nav && this.nav.hasFace('art-sheet');
        if (sheetAlsoOpen) {
            const ov = window.overlays;
            if (ov) { ov.close('art-fs', { reason: 'program' }); ov.close('art-sheet', { reason: 'program' }); }
            const side = document.getElementById('art-drawer');
            if (side) side.classList.remove('is-open');
            const scrim = document.getElementById('art-sheet-scrim');
            if (scrim) scrim.classList.remove('is-open');
            if (!fromHistory) this.nav.closeArtFsSheet();
        } else {
            this._surface().close('art-fs', { fromHistory });
        }
        if (!commit && i >= 0 && this._artFsSnapshot) {
            blocks[i] = JSON.parse(this._artFsSnapshot);
            this._artScheduleSave();
        }
        // #935: 閉じた後は、編集していたブロックの「◯◯ブロックの操作」へ戻す (無くなっていればその位置の「ここに追加」)
        if (id) this._artCanvasFocus = { blockId: id, insIndex: Math.max(0, i) };
        this._artFsBlockId = null;
        this._artFsSnapshot = null;
        this._artFsScrollPending = false;
        this._artPendingBookBlockId = null;
        const ev = document.getElementById('art-edit-view');
        if (ev) delete ev.dataset.artFsType;
        if (this._artTextFsEditor) { this._mdeDestroyEditor(this._artTextFsEditor); this._artTextFsEditor = null; }
        if (this._artTextFsKbOff) { this._artTextFsKbOff(); this._artTextFsKbOff = null; }
        this._artSetMode('edit');
        this._artRenderBlocks();
    }

    // 記事タイトルのその場入力 (②決裁 step4: タイトルは記事の上で直接打つ)。値はヘッダーの #art-title に流し、
    // 既存の input ハンドラ (下書き反映・自動保存) をそのまま通す
    _artEditTitleInline(h1) {
        const doc = h1.ownerDocument;
        const src = document.getElementById('art-title');
        if (!src) return;
        const inp = doc.createElement('textarea'); // 長い題を折り返して全部見せる (イシュー#1189)。題に改行は入れない
        inp.rows = 1;
        inp.enterKeyHint = 'done';
        inp.className = 'art-cv-ui art-cv-title';
        inp.value = src.value;
        inp.placeholder = 'タイトルを入力';
        inp.setAttribute('aria-label', '記事タイトル');
        h1.style.display = 'none';
        h1.after(inp);
        this._artInlineBlockId = '__title';
        const fit = () => { inp.style.height = 'auto'; inp.style.height = `${inp.scrollHeight + inp.offsetHeight - inp.clientHeight}px`; };
        const oneLine = (s) => s.replace(/[\r\n]+$/, '').replace(/[\r\n]+/g, ' ');
        inp.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || window.Surface.isComposing(e)) return;
            e.preventDefault();
            inp.blur();
        });
        // まとめて入った字 (貼り付け・音声入力など) の改行を空白にするのは、全部が入り終わってから。
        // WebKit は、字と改行を1つずつ、そのつど input を出しながら入れる事が在り、途中で欄を書き換えると残りの字が入らない
        let tidy = 0;
        // 画面のキーボードには、Enter の keydown が届かず改行だけが来る物が在る
        inp.addEventListener('beforeinput', (e) => {
            if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
            if (tidy) return; // 改行を含む字がまとめて入っている途中 (下の tidy)
            e.preventDefault();
            if (!window.Surface.isComposing(e)) inp.blur();
        });
        inp.addEventListener('input', () => {
            if (!tidy) tidy = setTimeout(() => {
                tidy = 0;
                if (!/[\r\n]/.test(inp.value)) return;
                const at = oneLine(inp.value.slice(0, inp.selectionStart) + '|').length - 1;
                inp.value = oneLine(inp.value);
                inp.setSelectionRange(at, at);
                fit();
            }, 0);
            fit();
            src.value = oneLine(inp.value);
            src.dispatchEvent(new Event('input', { bubbles: true }));
        });
        let width = 0;
        const ro = window.ResizeObserver ? new ResizeObserver(() => { if (inp.clientWidth !== width) { width = inp.clientWidth; fit(); } }) : null;
        inp.addEventListener('blur', () => { if (ro) ro.disconnect(); this._artInlineBlockId = null; this._artQueueCanvas(); });
        fit();
        if (ro) ro.observe(inp);
        inp.focus();
    }

    // イシュー#1065: 別の記事を開く時、前の記事の絵 (題・＋・⋯) をキャンバスに残さない。
    // 新しい形 (artFinish) は開いたらすぐ書ける＝次の絵が出るまで (描く予約＋組み立て) の間に前の絵を押すと、前の記事の位置で操作が走った
    // (前の記事の題を押すと「その場で入力中」の印が付いて次の絵も止まり、前の記事の＋は今の記事に無い位置を渡した)。
    // 初めて開く時と同じ空の文書に戻し、「その場で入力中」の印と、前の記事の組み立ての結果 (後から届く分) も捨てる。
    _artResetCanvas() {
        this._artDropCanvasPress();
        this._artInlineBlockId = null;
        this._artCanvasGen = (this._artCanvasGen || 0) + 1;
        const frame = document.getElementById('art-canvas-frame');
        const doc = frame && frame.contentDocument;
        if (!doc) return;
        if (this._artCanvasRO) { this._artCanvasRO.disconnect(); this._artCanvasRO = null; }
        doc.open();
        doc.write('<!DOCTYPE html><html><head></head><body></body></html>');
        doc.close();
    }

    _artOpenEditor(id) {
        const fromTop = !id || id !== this._artEditingId; // 別の記事は一番上から出す (同じ記事の開き直しは触らない・イシュー#1189)
        this._artTagLeave(); // 前の記事の打ちかけのタグを、前の記事に付けてから替える
        this._artResetCanvas();
        this._artEntryRoute = null; // イシュー#771 ②: 別の記事を開いたら入口の控えは消す (_artStartNewArticle が開いた後に入れ直す)
        // イシュー#595: 前の記事の保存予約が残っていれば、下書きを差し替える前に確定する
        // (残したままだと、予約が次に開いた記事の下書きで発火し、前の記事の入力が消える)
        this._artSettlePendingSave().catch(() => {});
        this._artCloseSheet(); // 前回の編集セッションのシート開閉状態を持ち越さない (開いていなければ no-op)
        // 900px超の畳み状態だけは記憶を復元する (900px以下は上の _artCloseSheet() で毎回閉じた状態から
        // 始まる・イシュー#168)。_artRenderDrawer() が wrap へクラス適用する。
        try { this._artDrawerUserCollapsed = localStorage.getItem(ART_DRAWER_COLLAPSE_KEY) === '1'; } catch (_) { this._artDrawerUserCollapsed = false; }
        // イシュー#468: 新規記事は開いた直後に仮idを確定する(②承認・案2=クライアントでuuid採番、
        // ストアには登録しない)。これにより #/publish/<仮id> へ即座に遷移できる(brief「作成直後」の要求)。
        // 既存記事(id指定あり)は this._artPendingId=null のまま(ストアに実在するidを使う)。
        this._artPendingId = id ? null : PublishArticleStore._newId('art');
        const effectiveId = id || this._artPendingId;
        this._artEditingId = effectiveId;
        // イシュー#599: 新規記事は、保存先へ届くまで「保存先でまだ確かめていない新規記事」として覚える (下書きに印を付ける)
        if (!id) this._artNewUnsentIds().add(effectiveId);
        this._artPendingBookBlockId = null;
        this._artActiveShelfBlockId = null;
        this._artShelfSel = {};
        this._artDropUndoToast();
        this._artBulkUndo = null;
        this._artBlockUndo = null; // D (イシュー#276): ブロック削除の Undo トースト。エディタを開き直したら破棄する
        this._artCollapsed = new Set(); // 畳み状態はエディタを開いている間だけのUI状態 (保存しない・イシュー#230)
        this._artLookQuery = '';
        this._artKeptColors = new Set(); // イシュー#1040: 前に開いた記事の色の行を持ち越さない
        this._artDrawerQuery = '';
        const drawerSearch = document.getElementById('art-drawer-search'); if (drawerSearch) drawerSearch.value = '';
        if (id) {
            const a = this.publishArticleStore.get(id);
            this._artDraft = JSON.parse(JSON.stringify(a));
        } else {
            const shelves = this.bookshelfManager.getBookshelves();
            const allShelf = shelves.find(s => s.isSpecial) || shelves[0] || null;
            this._artDraft = {
                id: effectiveId, // イシュー#468: 仮id (ストア未登録。_artFlushSave の最初の保存でこのidのまま create する)
                title: '', tags: [], blocks: [],
                // イシュー#251: 3テンプレ既定は「書影を大きく」。イシュー#1022: 配色は新しい記事の既定 (Reads と同じ顔)
                theme: { layout: 'book-a-shelf-a', color: ARTICLE_DEFAULT_COLOR },
                sourceShelfId: allShelf ? (allShelf.internalId || allShelf.id) : null,
                published: false
            };
        }
        const restoredFromDraft = this._artRestoreLocalDraftIfNewer(id);
        // イシュー#778: 下書きが「どの中身の上に書いたか」(エディタが最後に store と揃えた編集項目)。保存はここからの変更分を当てる。
        // 端末の下書きから戻した時は store の今の記事 (今までどおり下書きの変更を採る)
        const storedNow = id && this.publishArticleStore ? this.publishArticleStore.get(id) : null;
        this._artDraftBase = storedNow ? this._artEditFields(storedNow) : null;
        // イシュー#780: 端末の下書きに書く base は「保存先に届いた中身」から取り直す (前の記事の値を持ち越さない)
        this._artDraftRemoteBase = null;
        this._artSyncDraftRemoteBase();
        this._artMergeHideNotice();
        if (this.publishArticleStore && PublishArticleStore._mergeOn()) {
            this.publishArticleStore.onMerge = (info) => this._artOnStoreMerge(info);
        }
        // 見た目は一度決めればあまり触らないため、既存記事 (ブロック2個以上) を開いた時は畳んで始める。
        // 新規記事 (ブロック0〜1個) は開いて始める。畳み状態は保存しない UI 状態 (イシュー#230・②差し戻し)
        if (id && (this._artDraft.blocks || []).length >= 2) this._artCollapsed.add('look');
        // X3(イシュー#528): ⋯は編集中も出す。旧仕様(id=既存記事のみ)は新規作成直後に隠れていた。
        const ops = document.getElementById('art-page-ops'); if (ops) ops.hidden = false;
        document.getElementById('art-title').value = this._artDraft.title || '';
        this._artSyncHeadTitle();
        this._artRenderTags();
        this._artRenderBlocks();
        this._artRenderDrawerShelfSelect();
        this._artRenderDrawer();
        // イシュー#771 ④: 既存の記事を開いた時は、最後に保存した時刻を出しておく (新規は空)
        const openedArt = id && this._artSavedStampOn() && this.publishArticleStore ? this.publishArticleStore.get(id) : null;
        this._artSetSaveStatus(openedArt && openedArt.updatedAt && !restoredFromDraft ? this._artSavedStampText(openedArt.updatedAt) : '');
        this._artApplyBusyItems(); // イシュー#906: 前に開いた記事の押せない見た目を持ち越さない
        this._artRefreshPublishBadge(); // U1 (イシュー#276): 公開中・未反映の変更ありなら開いた直後から出す
        this._artSetMode('view'); // イシュー#268: 開いた直後は閲覧状態 (公開ページと同じ見た目)
        this._artShowEditor();
        if (fromTop) this._artScrollToTop();
        this._artTakeOpenSnap(); // 画面が埋める項目 (元の本棚など) も入った後の姿を控える
        if (restoredFromDraft) {
            // 拾った下書きをリロードなしで確実に残す: メモリ反映→即リモートへフラッシュして
            // localStorage の下書きを消す (喪失窓を塞ぐ対策として必須、イシュー#142)
            this._artFlushSave().then(() => this._artFlushRemoteNow());
        }
    }

    // 記事の絵の入れ物と、絵の中の送り位置を一番上へ。送る入れ物は幅で変わるので、絵から面までの全部を戻す
    _artScrollToTop() {
        const frame = document.getElementById('art-canvas-frame');
        const inner = frame && frame.contentDocument && frame.contentDocument.scrollingElement;
        if (inner) inner.scrollTop = 0;
        const modal = document.getElementById('publish-pages-modal');
        for (let el = frame; el && el !== modal; el = el.parentElement) el.scrollTop = 0;
        if (modal) modal.scrollTop = 0;
    }

    // ===== 記事下書きの localStorage バックアップ (イシュー#142) =====
    //
    // リモートPUTを ART_REMOTE_FLUSH_DEBOUNCE_MS だけデバウンスする分、タブを閉じる等での
    // 喪失窓が広がる。その対策として、編集のたびデバウンス無しで localStorage に下書きを
    // 同期書き込みし、次回このエディタを開いた時にリモートより新しければ復元する。

    _artLocalDraftKey(id) {
        return `${ART_LOCAL_DRAFT_PREFIX}${id || 'new'}`;
    }

    _artSaveDraftToLocalStorage() {
        if (SyncConfigManager.pageMoved()) return; // 別のタブで保存先が替わった (イシュー#1166)
        try {
            const payload = {
                id: this._artEditingId || null,
                updatedAt: Date.now(),
                draft: {
                    title: this._artDraft.title || '',
                    tags: this._artDraft.tags || [],
                    blocks: this._artDraft.blocks || [],
                    theme: this._artDraft.theme,
                    sourceShelfId: this._artDraft.sourceShelfId,
                    adTag: this._artDraft.adTag || null
                },
                // イシュー#778: 下書きが「どの中身の上に書いたか」。復元はこれを共通の元に store の記事と3方向で合わせる。
                // イシュー#780: _artDraftBase (store の今の記事＝まだ届いていない直しを含む) ではなく、保存先に届いた中身を書く
                // (届いていない直しを base に入れると、復元が「この端末は何も変えていない」と読んで直しを捨てる)
                base: this._artDraftRemoteBase || null
            };
            // イシュー#780: base が「届いた中身」だという印。印の無い base (#778 の版が書いた下書き) は復元で時刻で決める
            if (payload.base) payload.baseKind = 'delivered';
            // イシュー#599: 保存先でまだ確かめていない新規記事の印。届く前にタブが落ちた時、この印の下書きから作り直す
            if (this._artNewUnsentIds().has(this._artEditingId)) payload.newUnsent = true;
            localStorage.setItem(this._artLocalDraftKey(this._artEditingId), JSON.stringify(payload));
            this._artSessionDraftIds().add(this._artEditingId);
        } catch (e) {
            console.error('記事下書きの localStorage 保存に失敗:', e);
        }
    }

    // イシュー#599: 保存先でまだ確かめていない新規記事の id (新規作成で開いた時に入れ、保存先へ届いたら抜く)
    _artNewUnsentIds() {
        if (!this._artNewUnsent) this._artNewUnsent = new Set();
        return this._artNewUnsent;
    }

    // イシュー#599: この起動中に下書きを書いた (または下書きから作り直した) 記事の id。保存先へ届いた時に下書きを
    // 消してよいのは、この記事だけ (前の起動から残っている別の記事の下書きは、まだ送っていない直しなので、
    // その記事を開いた時の復元に任せる)
    _artSessionDraftIds() {
        if (!this._artSessionDrafts) this._artSessionDrafts = new Set();
        return this._artSessionDrafts;
    }

    // イシュー#599: 保存先へ届いた記事 (sentIds) の下書きを片付ける。送り始めた時刻 (sentAt) より後に書かれた下書きは
    // まだ送っていない入力なので残し、新規記事の印だけ外す (印が残ると、別の端末で削除された記事が甦る)
    _artSettleDeliveredDrafts(sentIds, sentAt) {
        if (SyncConfigManager.pageMoved()) return; // 別のタブで保存先が替わった (イシュー#1166)
        const unsent = this._artNewUnsentIds();
        const written = this._artSessionDraftIds();
        sentIds.forEach((id) => {
            unsent.delete(id);
            if (!written.has(id)) return;
            const key = this._artLocalDraftKey(id);
            try {
                const raw = localStorage.getItem(key);
                const saved = raw ? JSON.parse(raw) : null;
                if (saved && saved.updatedAt > sentAt) {
                    if (saved.newUnsent) { delete saved.newUnsent; localStorage.setItem(key, JSON.stringify(saved)); }
                    return;
                }
                localStorage.removeItem(key);
                written.delete(id);
            } catch (_) { /* noop */ }
        });
    }

    // イシュー#599: 保存先へ届く前にタブが落ちた新規記事 (孤児の下書き) を、同じ id の記事として作り直す。
    // 保存先から読み直せた直後 (openPublishPagesModal) に呼ぶ。孤児 = 下書きに新規記事の印 (newUnsent) があり、
    // 読み込んだ一覧にその id が無いもの。印の無い下書きは拾わない (別の端末で削除された記事と見分けられない)。
    // 作り直した記事はすぐ保存先へ送り、届いたら下書きを消す (届かなければ残り、次に開いた時にまた拾う。id が同じなので
    // 二重にはならない)。題名も本文も空の下書きは拾わずに消す。
    async _artRecoverOrphanDrafts() {
        if (SyncConfigManager.pageMoved() || this._deviceUnclaimed()) return 0; // 別のタブで保存先が替わった・前の人の下書き (イシュー#1166)
        const unsent = this._artNewUnsentIds();
        let recovered = 0;
        try {
            const keys = Object.keys(localStorage).filter((k) => k.startsWith(ART_LOCAL_DRAFT_PREFIX));
            for (const key of keys) {
                let saved = null;
                try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { continue; }
                if (!saved || !saved.draft || !saved.newUnsent) continue;
                const id = key.slice(ART_LOCAL_DRAFT_PREFIX.length);
                if (this.publishArticleStore.get(id)) {
                    // 保存先に届いていた (届いた後、下書きを消す前にタブが落ちた)。印だけ外し、中身は開いた時の復元に任せる
                    unsent.delete(id);
                    delete saved.newUnsent;
                    localStorage.setItem(key, JSON.stringify(saved));
                    continue;
                }
                const d = saved.draft;
                if (!(d.title || '').trim() && !(d.blocks || []).length && !(d.tags || []).length) {
                    unsent.delete(id);
                    localStorage.removeItem(key);
                    continue;
                }
                await this.publishArticleStore.create(
                    { title: d.title, tags: d.tags, blocks: d.blocks, theme: d.theme, sourceShelfId: d.sourceShelfId, adTag: d.adTag },
                    { persist: false, id }
                );
                unsent.add(id);
                this._artSessionDraftIds().add(id);
                recovered += 1;
            }
        } catch (e) {
            console.error('記事下書きからの作り直しに失敗:', e);
        }
        if (recovered > 0) {
            toast(`保存先へ届く前に閉じた記事を戻しました（${recovered}件）`, { type: 'success' });
            // すぐ保存先へ送る。送っている間に描いた一覧には「保存できていない変更があります。」が出るので、
            // 送信が済んだら (届いても届かなくても) 一覧を描き直す
            this._artFlushRemoteNow({ silent: true }).catch(() => {}).then(() => {
                const lv = document.getElementById('art-list-view');
                if (lv && !lv.hidden) this._artRenderList();
            });
        }
        return recovered;
    }

    // 端末に残った記事の下書きを、記事を開かずに保存先へ送る (ログインし直した後・イシュー#1208)。送るのは、届いた中身 (base) が分かり、
    // 保存先の今の記事とぶつからない物だけ。ぶつかる物・base の無い古い物・開いている記事は残し、開いた時の復元に任せる
    async _artSendLeftDrafts() {
        const store = this.publishArticleStore;
        const M = globalThis.PublishArticleMerge;
        if (!store || !M || !PublishArticleStore._mergeOn() || !this._isSyncReady()) return;
        const keys = Object.keys(localStorage).filter((k) => k.startsWith(ART_LOCAL_DRAFT_PREFIX));
        if (!keys.length) return;
        await store.load();
        if (SyncConfigManager.pageMoved() || this._deviceUnclaimed()) return;
        let edited = false;
        for (const key of keys) {
            const id = key.slice(ART_LOCAL_DRAFT_PREFIX.length);
            let saved = null;
            try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { continue; }
            const now = store.get(id);
            if (!saved || !saved.draft || !saved.base || saved.baseKind !== 'delivered' || !now || id === this._artEditingId) continue;
            const r = M.mergeArticle(this._artEditFields(saved.base), this._artEditFields(saved.draft), this._artEditFields(now));
            if (r.conflicts.length) continue;
            this._artSessionDraftIds().add(id); // 届いたら下書きを片付ける
            edited = true;
            if (!M.same(this._artEditFields(now), r.article)) store.applyEdit(id, saved.base, { ...saved.draft, title: saved.draft.title || '無題の記事' });
        }
        if (edited) await this._artFlushRemoteNow({ silent: true });
        await this._artRecoverOrphanDrafts();
    }

    // localStorage の下書きがリモートより新しければ this._artDraft へ反映して true を返す。
    // 古い下書きは掃除する。新規記事 (id=null) は比較対象が無いため下書きがあれば無条件で拾う。
    _artRestoreLocalDraftIfNewer(id) {
        // イシュー#599: 保存先でまだ確かめていない新規記事は、ストアの中身が下書きと同じ (同じ下書きから作った) なので
        // 復元しない。下書きも消さない (届く前にまたタブが落ちた時に、ここから作り直す)
        if (id && this._artNewUnsentIds().has(id)) return false;
        if (SyncConfigManager.pageMoved() || this._deviceUnclaimed()) return false; // 別のタブで保存先が替わった・前の人の下書き (イシュー#1166)
        const key = this._artLocalDraftKey(id);
        let saved;
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return false;
            saved = JSON.parse(raw);
        } catch (e) {
            console.error('記事下書きの復元チェックに失敗:', e);
            return false;
        }
        if (!saved || !saved.draft) { try { localStorage.removeItem(key); } catch (_) {} return false; }
        // イシュー#778: base のある下書きは時刻で決めず、base・下書き・store の記事の3方向で合わせる (どちらの文も消さない)。
        // ぶつかった所は下書きの文を採る (保存先の文は保存先に残っている)。base の無い古い下書きは今までどおり時刻で決める
        const M = globalThis.PublishArticleMerge;
        const storedArt = id ? this.publishArticleStore.get(id) : null;
        // イシュー#780: 3方向にするのは印 baseKind:'delivered' の base だけ (印の無い base は届いていない直しを含みうる)
        if (saved.base && saved.baseKind === 'delivered' && storedArt && M && PublishArticleStore._mergeOn()) {
            const r = M.mergeArticle(this._artEditFields(saved.base), this._artEditFields(saved.draft), this._artEditFields(storedArt));
            const merged = r.conflicts.length ? M.applyLocal(r.article, r.conflicts) : r.article;
            this._artDraft = { ...this._artDraft, ...JSON.parse(JSON.stringify(merged)) };
            try { localStorage.removeItem(key); } catch (_) { /* noop */ }
            return true;
        }
        const remoteUpdatedAt = id ? (this.publishArticleStore.get(id) || {}).updatedAt || 0 : 0;
        if (!id || saved.updatedAt > remoteUpdatedAt) {
            this._artDraft = {
                ...this._artDraft,
                title: saved.draft.title,
                tags: saved.draft.tags,
                blocks: saved.draft.blocks,
                theme: saved.draft.theme,
                sourceShelfId: saved.draft.sourceShelfId
            };
            // 拾った下書きの所有権はメモリ(_artDraft)に移った。新規記事は create() 後に
            // 新しい id のキーで再保存されるため、古いキー ("new" 固定 or 旧 id) をここで消さないと
            // 永久にゴミとして残る (イシュー#142 実装中に E2E で実測)。
            try { localStorage.removeItem(key); } catch (_) { /* noop */ }
            return true;
        }
        try { localStorage.removeItem(key); } catch (_) { /* noop */ }
        return false;
    }

    // ===== 見た目 (レイアウト × 配色) = キャンバス先頭の固定ブロック・縦リスト (イシュー#230) =====
    // 標準項目＋プラグインが registerArticleLayout/Color で加算した項目 (加算スロット)。
    // プラグインの項目で選べるのは、本体が描ける色 (PublishArticleStore.isKnownColor) だけ。それ以外の色と
    // レイアウトは公開側の描画が無いので、一覧に出すが選べない (07 に積み残し)。
    // イシュー#1040: 今の色を出すプラグインが読まれていない時は、今の色の行を末尾に残す (from:'kept')。一度でも今の色だった色は
    // その記事を開いている間 (_artKeptColors・_artOpenEditor が空に戻す) 残る＝別の色を押した後も元の色へ戻せる。
    _artThemeItems(kind) {
        // イシュー#251: 3テンプレ(本A×棚A・本C×棚C・本C×棚D)。表示名は平易な日本語(②承認2026-09-29)
        const LAYOUT_LABELS = { 'book-a-shelf-a': '表紙を大きく', 'book-c-shelf-c': '文章に表紙を添える', 'book-c-shelf-d': '番号つきで並べる' };
        const LAYOUT_ICONS = { 'book-a-shelf-a': 'layout-grid', 'book-c-shelf-c': 'layout-list', 'book-c-shelf-d': 'list-ordered' };
        // イシュー#260: 「系統・地」の短い名前に簡素化 (和名は廃止、②承認2026-09-29)。
        // *-dark→黒地・*-white→白地・*-comp→地の色の名前 (イシュー#1210)。キー名・値(色)は変えない。同じ字を plugins-sample/article-colors も持つ。
        const COLOR_LABELS = {
            'reads-white': '深緑・白地',   // イシュー#1022: Reads と同じ顔 (新しい記事の既定)
            'gold-dark': '金・黒地', 'gold-white': '金・白地', 'gold-comp': '金・薄青地',
            'aqua-dark': '水色・黒地', 'aqua-white': '水色・白地', 'aqua-comp': '水色・ベージュ地',
            'lime-dark': 'ライム・黒地', 'lime-white': 'ライム・白地', 'lime-comp': 'ライム・薄紫地',
            'rose-dark': 'ローズ・黒地', 'rose-white': 'ローズ・白地', 'rose-comp': 'ローズ・薄緑地'
        };
        const std = kind === 'layout'
            ? ARTICLE_LAYOUTS.map(id => ({ id, label: LAYOUT_LABELS[id] || id, icon: LAYOUT_ICONS[id] || 'layout-template', provider: '標準', selectable: true }))
            : ARTICLE_COLORS.map(id => ({ id, label: COLOR_LABELS[id] || id, provider: '標準', selectable: true }));
        const api = window.bookshelfAPI;
        const plug = (api && typeof api.getArticleThemes === 'function') ? api.getArticleThemes(kind) : [];
        const items = std.concat(plug.map(e => {
            const selectable = kind === 'color' && PublishArticleStore.isKnownColor(e.id);
            // 公式のプラグインが足した色は、本体の色と同じ見た目で並べる
            const official = selectable && typeof BookshelfPluginLoader !== 'undefined' && BookshelfPluginLoader.STANDARD_PLUGIN_IDS.includes(e.pluginId);
            return {
                id: e.id, label: (selectable && COLOR_LABELS[e.id]) || e.label, description: e.description, icon: e.icon || 'layout-template', swatch: e.swatch,
                provider: official ? '標準' : e.pluginId, selectable, plugin: !official, from: 'plugin'
            };
        }));
        if (kind !== 'color') return items;
        const kept = this._artKeptColors || (this._artKeptColors = new Set());
        if (this._artDraft) kept.add(PublishArticleStore.normalizeTheme(this._artDraft.theme).color);
        return items.concat([...kept].filter(id => !items.some(it => it.id === id))
            .map(id => ({ id, label: COLOR_LABELS[id] || id, description: 'この記事で使っていた色', provider: '標準', selectable: true, from: 'kept' })));
    }

    _artThemeSummary() {
        const theme = PublishArticleStore.normalizeTheme(this._artDraft.theme);
        const l = this._artThemeItems('layout').find(x => x.id === theme.layout);
        const c = this._artThemeItems('color').find(x => x.id === theme.color);
        return `${l ? l.label : theme.layout}／${c ? c.label : theme.color}`;
    }

    _artRenderLookBlock() {
        const esc = BookshelfEscape.escapeHtml;
        const theme = PublishArticleStore.normalizeTheme(this._artDraft.theme);
        const collapsed = this._artCollapsedSet().has('look');
        const row = (kind, it) => {
            const checked = (kind === 'layout' ? theme.layout : theme.color) === it.id;
            let th;
            if (kind === 'layout') th = `<span class="art-look-th"><span class="h-icon" data-icon="${esc(it.icon)}" data-icon-size="20"></span></span>`;
            else {
                const t = (typeof ARTICLE_COLOR_TOKENS !== 'undefined' && ARTICLE_COLOR_TOKENS[it.id]) || null;
                const bg = t ? t.bg : (it.swatch || 'transparent');
                const acc = t ? t.acc : (it.swatch || 'transparent');
                const txt = t ? t.txt : 'inherit';
                th = `<span class="art-look-th is-color" style="background:${esc(bg)};color:${esc(txt)}"><i>Aa</i><span class="art-look-th-bar" style="background:${esc(acc)}"></span></span>`;
            }
            return `<button type="button" class="art-look-row" role="radio" aria-checked="${checked}" data-look-kind="${kind}" data-look-id="${esc(it.id)}" data-look-name="${esc(it.label)}"${it.selectable ? '' : ' disabled'}>
                ${th}
                <span class="art-look-nm"><b>${esc(it.label)}</b>${it.description ? `<small>${esc(it.description)}</small>` : ''}</span>
                <span class="art-look-pv${it.plugin ? ' is-plugin' : ''}">${esc(it.provider)}</span>
                <span class="art-look-mk" aria-hidden="true"></span>
            </button>`;
        };
        const layouts = this._artThemeItems('layout');
        const colors = this._artThemeItems('color');
        const q = (this._artLookQuery || '').trim();
        const search = colors.length >= 7
            ? `<input type="search" class="art-look-search" placeholder="配色を検索" aria-label="配色を検索" value="${esc(q)}">`
            : '';
        const body = collapsed ? '' : `<div class="art-block-body art-look-body">
                <section class="art-look-sec">
                    <div class="art-look-hd"><h4>レイアウト</h4><span class="art-look-cnt">${layouts.length}件</span></div>
                    <div class="art-look-list" role="radiogroup" aria-label="レイアウト">${layouts.map(it => row('layout', it)).join('')}</div>
                </section>
                <section class="art-look-sec">
                    <div class="art-look-hd"><h4>配色</h4><span class="art-look-cnt">${colors.length}件</span>${search}</div>
                    <div class="art-look-list" role="radiogroup" aria-label="配色">${colors.map(it => row('color', it)).join('')}</div>
                </section>
            </div>`;
        return `<div class="art-look-block${collapsed ? ' is-collapsed' : ''}" data-look-block="1">
            ${this._artBlockBar({ id: 'look', kind: '見た目', icon: 'palette', summary: this._artThemeSummary(), fixed: true })}
            ${body}
        </div>`;
    }

    _artBindLookEvents(host) {
        const el = host.querySelector('.art-look-block');
        if (!el) return;
        el.querySelectorAll('.art-look-row').forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                const theme = PublishArticleStore.normalizeTheme(this._artDraft.theme);
                theme[btn.dataset.lookKind] = btn.dataset.lookId;
                this._artDraft.theme = PublishArticleStore.normalizeTheme(theme);
                this._artRenderBlocks();
                this._artScheduleSave();
            });
        });
        const search = el.querySelector('.art-look-search');
        const applyFilter = () => {
            const q = (this._artLookQuery || '').trim().toLowerCase();
            el.querySelectorAll('.art-look-row[data-look-kind="color"]').forEach(r => {
                const hit = !q || r.dataset.lookName.toLowerCase().includes(q) || r.dataset.lookId.toLowerCase().includes(q);
                r.hidden = !hit;
            });
        };
        if (search) search.addEventListener('input', () => { this._artLookQuery = search.value; applyFilter(); });
        applyFilter();
    }

    _artOnTitleInput() {
        this._artDraft.title = document.getElementById('art-title').value;
        this._artSyncHeadTitle();
        this._artScheduleSave();
    }

    // ===== タグ (入力サジェスト + 使用数表示・新規作成は候補の最下段, §11.6) =====

    _artRenderTags() {
        this._artRenderTagRow(); // イシュー#784: 題の下の行も同じ時に描き直す
        const ul = document.getElementById('art-tags');
        if (!ul) return;
        const esc = BookshelfEscape.escapeHtml;
        ul.innerHTML = (this._artDraft.tags || []).map((t, i) =>
            `<li class="art-tag" data-idx="${i}">${esc(t)}<button type="button" class="art-tag-x" title="削除">×</button></li>`
        ).join('');
        ul.querySelectorAll('.art-tag').forEach(li => {
            li.querySelector('.art-tag-x').addEventListener('click', () => {
                const draft = this._artDraft;
                const at = Number(li.dataset.idx);
                const [label] = draft.tags.splice(at, 1);
                this._artRenderTags();
                this._artScheduleSave();
                this._artToastUndo(`「${label}」を外しました。`, () => {
                    if (this._artDraft !== draft) return;
                    const tags = draft.tags || (draft.tags = []);
                    if (tags.some(t => this._artTagKey(t) === this._artTagKey(label))) return; // その間に付け直した
                    tags.splice(Math.min(at, tags.length), 0, label);
                    this._artRenderTags();
                    this._artScheduleSave();
                });
            });
        });
    }

    _artRenderTagSuggest() {
        const input = document.getElementById('art-tag-input');
        const box = document.getElementById('art-tag-sugg');
        if (!input || !box) return;
        const q = input.value.trim();
        const qKey = PublishArticleStore.normalizeTagKey(q);
        const existingKeys = new Set((this._artDraft.tags || []).map(t => PublishArticleStore.normalizeTagKey(t)));
        const all = this.publishArticleStore.allTags().filter(t => !existingKeys.has(t.key));
        const matched = q ? all.filter(t => PublishArticleStore.normalizeTagKey(t.label).includes(qKey)) : all;
        const esc = BookshelfEscape.escapeHtml;
        const items = matched.slice(0, 8).map(t =>
            `<div class="art-sugg-item" data-label="${esc(t.label)}"><span>${esc(t.label)}</span><span class="art-sugg-count">使用 ${t.count}</span></div>`
        ).join('');
        const canCreate = q && !existingKeys.has(qKey) && !all.some(t => t.key === qKey);
        const newItem = canCreate ? `<div class="art-sugg-item art-sugg-new" data-label="${esc(q)}">＋「${esc(q)}」を新しいタグにする</div>` : '';
        if (!items && !newItem) { box.hidden = true; box.innerHTML = ''; return; }
        box.innerHTML = items + newItem;
        box.hidden = false;
        box.querySelectorAll('.art-sugg-item').forEach(el => {
            el.addEventListener('mousedown', (e) => { e.preventDefault(); this._artAddTag(el.dataset.label); });
        });
    }

    _artHideTagSuggest() {
        const box = document.getElementById('art-tag-sugg');
        if (box) { box.hidden = true; box.innerHTML = ''; }
        const input = document.getElementById('art-tag-input');
        if (input) input.value = '';
    }

    _artAddTag(label) {
        const l = String(label || '').trim();
        if (!l) return;
        const key = PublishArticleStore.normalizeTagKey(l);
        if (!this._artDraft.tags) this._artDraft.tags = [];
        if (this._artDraft.tags.some(t => PublishArticleStore.normalizeTagKey(t) === key)) { this._artHideTagSuggest(); return; }
        this._artDraft.tags.push(l);
        this._artRenderTags();
        this._artHideTagSuggest();
        this._artScheduleSave();
    }

    _artOnTagInputKeydown(e) {
        if (window.Surface.isComposing(e)) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            const input = document.getElementById('art-tag-input');
            const box = document.getElementById('art-tag-sugg');
            const first = box && !box.hidden && box.querySelector('.art-sugg-item');
            if (first) { this._artAddTag(first.dataset.label); return; }
            if (input.value.trim()) this._artAddTag(input.value.trim());
        } else if (window.Surface.isEsc(e)) {
            this._artHideTagSuggest();
        }
    }

    // ===== イシュー#784: 題の下のタグの行とタグを選ぶ画面 (T1・上限は PublishOgpImage.TAG_LIMITS) =====
    // 上限を掛けるのはこの画面だけ (store の create・update では弾かない＝上限を超えた今までの記事のタグを消さない)。
    // 切り替え: 全員を前の形 (公開パネルの入力欄だけ) に戻す時は ART_TAG_ROW_DEFAULT を false にする (1行)。
    // 端末ごと: localStorage 'bookshelf.flag.artTagRow' が '0' = 前の形 (行も画面も出さない)・'1' = 新しい形・それ以外 = 既定。
    _artTagRowOn() {
        const ART_TAG_ROW_DEFAULT = true;
        try {
            const v = window.localStorage.getItem('bookshelf.flag.artTagRow');
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return ART_TAG_ROW_DEFAULT;
    }

    // 0.5 字は「12.5」のように出す
    _artTagNum(n) { return Number.isInteger(n) ? String(n) : n.toFixed(1); }

    _artTagKey(t) { return PublishArticleStore.normalizeTagKey(t); }

    // 題の下の行。タグなし＝薄い字で「タグを付ける」・上限超え＝行の下に知らせ
    _artRenderTagRow() {
        const on = this._artTagRowOn() && !!this._artDraft;
        // 案1 (②承認 2026-11-29): 公開パネルのタグ欄も同じ行に置き換える。'0' の時は今の入力欄 (上限なし) のまま
        const bar = document.getElementById('art-pub-tagbar');
        if (bar) bar.hidden = on;
        const tags = on ? (this._artDraft.tags || []).map(t => PublishOgpImage._oneLine(t)).filter(Boolean) : [];
        const L = PublishOgpImage.TAG_LIMITS;
        const isOver = on && PublishOgpImage.tagRoom(tags).over;
        // 公開パネル (ハヘロ 2026-11-30): タグ1つにつき1行 (アイコン＋名前)。無ければ「タグなし」の1行
        const list = document.getElementById('art-pub-tag-list');
        if (list && on) {
            list.replaceChildren(...(tags.length ? tags : [null]).map((t) => {
                const li = document.createElement('li');
                li.className = 'art-pub-tag-item' + (t == null ? ' is-empty' : '');
                const ic = document.createElement('span');
                ic.className = 'h-icon';
                ic.dataset.icon = 'tag';
                ic.dataset.iconSize = '16';
                const nm = document.createElement('span');
                nm.className = 'art-pub-tag-name';
                nm.textContent = t == null ? 'タグなし' : t;
                li.append(ic, nm);
                return li;
            }));
            if (typeof window.applyIcons === 'function') window.applyIcons(list);
        }
        for (const pre of ['art-tag-row', 'art-pub-tag-row']) {
            const wrap = document.getElementById(`${pre}-wrap`);
            if (!wrap) continue;
            wrap.hidden = !on;
            if (!on) continue;
            const val = document.getElementById(`${pre}-val`);
            if (val) {
                val.textContent = tags.length ? tags.join('・') : 'タグを付ける';
                val.classList.toggle('is-empty', !tags.length);
            }
            const over = document.getElementById(`${pre}-over`);
            if (over) {
                over.hidden = !isOver;
                over.textContent = isOver ? `上限（${L.count}個・合計${L.total}字・1個${L.each}字）を超えています。絵には先頭から入る分だけ出ます` : '';
            }
        }
    }

    // 「仕上げと送信」の面が開いていれば、その上に重ねる (広告・送り先の設定と同じ)。閉じると下の面がそのまま出る (イシュー#1210)
    // bulk: 一覧でまとめて付ける対象の id (四角は全部空から・付けるだけ・下の［n本に付ける］で書く)
    _artOpenTagSheet({ bulk = null } = {}) {
        const sheet = document.getElementById('art-tag-sheet');
        const isBulk = Array.isArray(bulk);
        if (!sheet || !sheet.hidden || !this._artTagRowOn() || (isBulk ? !bulk.length : !this._artDraft)) return;
        // 行の並びは開いた時に決め、開いている間は動かさない: 付いているタグ (付けた順) → ほか (使っている記事が多い順)
        const counts = new Map();
        const order = [];
        const seen = new Set();
        const push = (label) => { const k = this._artTagKey(label); if (!k || seen.has(k)) return; seen.add(k); order.push(PublishOgpImage._oneLine(label)); };
        if (!isBulk) (this._artDraft.tags || []).forEach(push);
        const all = this.publishArticleStore ? this.publishArticleStore.allTags() : [];
        all.forEach(t => { counts.set(t.key, t.count); push(t.label); });
        this._artTagSheet = { order, counts, bulk: isBulk ? bulk.slice() : null, pick: [] };
        const input = document.getElementById('art-tag-new');
        this._artTagComposing = false;
        if (input) input.value = isBulk ? '' : this._typedTake(this._artTagTypedKey());
        const face = document.getElementById('art-publish-modal');
        const host = !isBulk && face && face.classList.contains('show') ? face : document.querySelector('#publish-pages-modal .art-modal-content');
        if (host && sheet.parentElement !== host) host.appendChild(sheet);
        this._artRenderTagSheet();
        sheet.hidden = false;
        this._surface().open('art-tag-sheet', { close: (o) => this._artCloseTagSheet(o), extra: isBulk ? null : { articleId: this._artEditingId } });
        this._artWatchSheetKeyboard(sheet);
    }

    // 閉じる前に、打ちかけの字をタグに付ける。上限を超えていて付けられない時は閉じずに false を返す (「戻る」なら NavState が段を積み直す)。
    // まとめて付ける形は、付けるのは［n件に付ける］だけ＝打ちかけも付けずに閉じる
    _artCloseTagSheet({ fromHistory = false } = {}) {
        const sheet = document.getElementById('art-tag-sheet');
        if (!sheet || sheet.hidden) return;
        if (!(this._artTagSheet && this._artTagSheet.bulk) && this._artTagSettle() === 'over') return false;
        sheet.hidden = true;
        this._artSheetKbOff();
        this._artTagSheet = null;
        this._surface().close('art-tag-sheet', { fromHistory });
        const back = document.getElementById('art-tag-row');
        if (this._artFinOpen() && back && back.getClientRects().length) back.focus({ preventScroll: true });
    }

    // 記事から離れる時 (一覧へ・別の記事へ) に開いたままなら、打ちかけを付けて畳む。段は離れる側がまとめて外す。
    // 付けられない字は控え (_typedKeep) に残り、同じ記事で開き直すと欄に出る
    _artTagLeave() {
        const sheet = document.getElementById('art-tag-sheet');
        if (!sheet || sheet.hidden || !this._artTagSheet || this._artTagSheet.bulk) return;
        this._artTagSettle();
        sheet.hidden = true;
        this._artSheetKbOff();
        this._artTagSheet = null;
        this._surface().close('art-tag-sheet', { hist: false });
    }

    // 欄に打ちかけの字をタグにする。'none' = 字が無い・'added' = 付けた (もう付いている名前も)・'over' = 上限を超えて付けられない
    _artTagSettle() {
        const input = document.getElementById('art-tag-new');
        if (!input || !this._artTagSheet) return 'none';
        if (this._artTagComposing) { input.blur(); this._artTagComposing = false; } // 変換の途中で閉じた: 見えている字で確定する
        const p = this._artTagTyped();
        if (!p.label) return 'none';
        if (p.msg) { this._artRenderTagSheet(); input.focus({ preventScroll: true }); return 'over'; }
        this._artTagNewCommit();
        return 'added';
    }

    // 欄の字の判定。label = 付ける名前 (今あるタグと同じ名前ならその書き方)・dup = もう付いている・msg = 付けられない理由 (1つだけ・1個の上限が先)
    _artTagTyped() {
        const input = document.getElementById('art-tag-new');
        const tags = this._artTagSheetTarget();
        const typed = PublishOgpImage._oneLine(input ? input.value : '');
        if (!typed || !tags) return { label: '', dup: false, msg: '' };
        const P = PublishOgpImage, L = P.TAG_LIMITS;
        const k = this._artTagKey(typed);
        if (tags.some(t => this._artTagKey(t) === k)) return { label: typed, dup: true, msg: '' };
        const label = this._artTagSheet.order.find(l => this._artTagKey(l) === k) || typed;
        const r = P.tagCanAdd(tags, label);
        const u = P.tagUnits(label);
        const over = (kind, max, n) => `${kind}${max}字までです（${this._artTagNum(n)}字超過）。`;
        const msg = r.reason === 'each' ? over('1個', L.each, u - L.each)
            : r.reason === 'count' ? `${L.count}個までです`
            : r.reason === 'total' ? over('合計', L.total, P.tagRoom(tags).total + u - L.total) : '';
        return { label, dup: false, msg };
    }

    _artTagTypedKey() { return `tag:${this._artEditingId}`; }

    // ===== 打ちかけの字の控え (イシュー#1210) =====
    // まだ確定していない字を、このタブの sessionStorage に置く。設定へ移る・読み直す、で欄が空になっても戻せる。
    // uid = 打った時にログインしていた人。ログアウトしている間に書き足しても、前の人の印を保つ
    // (空で上書きすると、次に入った別の人の欄に前の人の字が出る)。
    _typedAll() { try { return JSON.parse(sessionStorage.getItem('bookshelf_typed') || '{}') || {}; } catch (_) { return {}; } }
    _typedUid() { return (SyncConfigManager.load().hub || {}).uid || ''; }
    _typedKeep(key, text) {
        const all = this._typedAll();
        if (!text && !all[key]) return;
        if (text) all[key] = { text, uid: this._typedUid() || (all[key] || {}).uid || '' };
        else delete all[key];
        try { sessionStorage.setItem('bookshelf_typed', JSON.stringify(all)); } catch (_) { /* 書けない端末では、控えが無いだけ */ }
    }
    // 控えの字。打った人と今の人が違えば、出さずに消す (どちらかが空なら出す＝ログインして戻ってきた人の字を消さない)
    _typedTake(key) {
        const rec = this._typedAll()[key];
        if (!rec) return '';
        const uid = this._typedUid();
        if (rec.uid && uid && rec.uid !== uid) { this._typedKeep(key, ''); return ''; }
        return String(rec.text || '');
    }

    // タグを選ぶ画面が書き換える先 (書く画面＝下書きのタグ・まとめて付ける＝選んだタグの控え)。無ければ null
    _artTagSheetTarget() {
        const st = this._artTagSheet;
        if (st && st.bulk) return st.pick;
        if (!this._artDraft) return null;
        if (!this._artDraft.tags) this._artDraft.tags = [];
        return this._artDraft.tags;
    }

    _artRenderTagSheet() {
        const st = this._artTagSheet;
        const host = document.getElementById('art-tag-sheet-list');
        const target = this._artTagSheetTarget();
        if (!st || !host || !target) return;
        const P = PublishOgpImage, L = P.TAG_LIMITS;
        const esc = BookshelfEscape.escapeHtml;
        const tags = P._tagList(target);
        const keys = new Set(tags.map(t => this._artTagKey(t)));
        const room = P.tagRoom(tags);
        const input = document.getElementById('art-tag-new');
        const typed = input ? input.value : '';
        const composing = !!this._artTagComposing;
        const pend = this._artTagTyped(); // 打った字は切らず、付けられない理由を欄の下に出す
        const full = room.count >= L.count;
        if (input) {
            input.disabled = full && !typed && !composing; // 字が残っている間は直せるようにする (閉じられなくなるのを防ぐ)
            input.setAttribute('aria-invalid', String(!!pend.msg));
            input.placeholder = full ? `${L.count}個までです` : '新しいタグ';
        }
        const addBtn = document.getElementById('art-tag-new-add');
        if (addBtn) addBtn.disabled = !pend.label || !!pend.msg || composing;
        const note = document.getElementById('art-tag-sheet-note');
        if (note) {
            const msg = pend.msg ? pend.msg : room.over ? '上限を超えています。外すと収まります' : (full ? `${L.count}個までです` : '');
            note.hidden = !msg;
            note.textContent = msg;
            note.classList.toggle('is-ng', !!pend.msg);
        }
        // 打った字で絞る (今の候補の箱 _artRenderTagSuggest と同じ＝normalizeTagKey の部分一致)
        const q = this._artTagKey(typed.trim());
        const rows = st.order.filter(label => !q || this._artTagKey(label).includes(q)).map(label => {
            const k = this._artTagKey(label);
            const on = keys.has(k);
            const u = P.tagUnits(label);
            const can = on || P.tagCanAdd(tags, label).ok;
            const n = st.counts.get(k);
            const right = !on && !can ? '入りきらない' : (n ? `${n}本` : '');
            return `<button type="button" class="art-ls-item art-tag-item" role="checkbox" aria-checked="${on}"${can ? '' : ' aria-disabled="true"'} data-tag-label="${esc(label)}"><span class="art-ls-mark art-tag-mark"></span><span class="h-icon" data-icon="tag" data-icon-size="14"></span><span class="art-ls-name">${esc(label)}</span><span class="art-tag-units">${this._artTagNum(u)}字</span><span class="art-ls-n">${esc(right)}</span></button>`;
        }).join('');
        host.innerHTML = rows;
        const rest = document.getElementById('art-tag-sheet-rest');
        if (rest) rest.textContent = room.over ? '' : `あと ${this._artTagNum(Math.max(0, L.total - room.total))}字・${Math.max(0, L.count - room.count)}個`;
        // まとめて付ける形: 下に［n本に付ける］・× は付けずに閉じる
        const foot = document.getElementById('art-tag-bulk-foot');
        const apply = document.getElementById('art-tag-bulk-apply');
        if (foot) foot.hidden = !st.bulk;
        if (apply && st.bulk) {
            apply.textContent = `${st.bulk.length}件に付ける`;
            apply.disabled = !!st.busy || composing || !!pend.msg || !(tags.length || pend.label); // 打ちかけも付けてから送る
        }
        if (typeof window.applyIcons === 'function') window.applyIcons(host);
    }

    // 付いているタグを外す・付いていないタグを付ける (上限を超える物は付けない)。保存の道は _artAddTag と同じ。
    // 欄の字は行を絞るために打った物なので、行を押したら空にする (閉じた時に要らないタグにしない・イシュー#1210)
    _artToggleTagFromSheet(label) {
        const target = this._artTagSheetTarget();
        if (!target) return;
        const k = this._artTagKey(label);
        if (!k) return;
        const i = target.findIndex(t => this._artTagKey(t) === k);
        let removed = null;
        if (i >= 0) [removed] = target.splice(i, 1);
        else {
            if (!PublishOgpImage.tagCanAdd(target, label).ok) return;
            target.push(PublishOgpImage._oneLine(label));
        }
        this._artTagClearNew();
        this._artAfterTagChange();
        if (removed && !(this._artTagSheet && this._artTagSheet.bulk)) this._artToastTagRemoved(removed, i);
    }

    // 欄と控えを空にする
    _artTagClearNew() {
        const input = document.getElementById('art-tag-new');
        if (input) input.value = '';
        if (!(this._artTagSheet && this._artTagSheet.bulk)) this._typedKeep(this._artTagTypedKey(), '');
    }

    // 外したタグを元の位置へ戻せる知らせ。次にタグを付け外ししたら消える (_artAfterTagChange)
    _artToastTagRemoved(label, at) {
        const draft = this._artDraft;
        this._artToastUndo(`${label}を外しました。`, () => {
            if (this._artDraft !== draft) return;
            const tags = draft.tags || (draft.tags = []);
            if (tags.some(t => this._artTagKey(t) === this._artTagKey(label)) || !PublishOgpImage.tagCanAdd(tags, label).ok) return; // その間に別の端末の分が入った
            tags.splice(Math.min(at, tags.length), 0, label);
            this._artAfterTagChange();
        }, 'tag');
    }

    _artAfterTagChange() {
        this._artDropUndoToast('tag');
        // まとめて付ける形は選んだタグの控えだけ (記事へは［n本に付ける］で書く・背後のキャンバスは無い)
        if (this._artTagSheet && this._artTagSheet.bulk) { this._artRenderTagSheet(); return; }
        this._artRenderTags();
        this._artRenderTagSheet();
        this._artScheduleSave();
        this._artRenderBlocks(); // 背後のキャンバスへ即反映 (見た目のシートと同じ)
    }

    // 新しいタグの欄の確定 (Enter・＋・閉じる時)。今あるタグと同じ名前ならその行を付けるだけ
    _artTagNewCommit() {
        const st = this._artTagSheet;
        const tags = this._artTagSheetTarget();
        if (!st || !tags || this._artTagComposing) return;
        const p = this._artTagTyped();
        if (!p.label || p.msg) return;
        this._artTagClearNew();
        if (p.dup) { this._artRenderTagSheet(); return; }
        const k = this._artTagKey(p.label);
        if (!st.order.some(l => this._artTagKey(l) === k)) {
            // 新しい行は付いているタグの並びの末尾に足す (ほかの行は動かさない)
            const at = st.order.filter(l => tags.some(t => this._artTagKey(t) === this._artTagKey(l))).length;
            st.order.splice(at, 0, p.label);
        }
        tags.push(p.label);
        this._artAfterTagChange();
    }

    // 欄に打つたび: 控えに書き、理由と行の絞り込みを描き直す (変換の途中の字も控える)
    _artTagNewInput() {
        const input = document.getElementById('art-tag-new');
        if (!input || !this._artTagSheet) return;
        if (!this._artTagSheet.bulk) this._typedKeep(this._artTagTypedKey(), input.value);
        this._artRenderTagSheet();
    }

    // イシュー#784 step4: まとめて付けるの［n本に付ける］。判定は PublishOgpImage.tagBulkPlan (純関数)、書き込みは store.updateTagsMany の1回。
    // 入りきらない記事には何も付けない。失敗したら何も付けずに知らせ、画面と選んだ状態は残す。終わったら0件に戻し、選択の状態は続ける (まとめての削除と同じ)
    async _artBulkTagApply() {
        const st = this._artTagSheet;
        const b = this._artBulkState();
        const store = this.publishArticleStore;
        if (!st || !st.bulk || st.busy || !store) return;
        if (this._artTagSettle() === 'over' || !st.pick.length) return;
        const arts = st.bulk.map(id => store.get(id)).filter(Boolean);
        const plan = PublishOgpImage.tagBulkPlan(arts, st.pick, (t) => this._artTagKey(t));
        st.busy = true; this._artBulkSetBusy('tag');
        this._artRenderTagSheet(); this._artSyncBulkUi();
        try {
            if (plan.add.length) await store.updateTagsMany(plan.add);
        } catch (e) {
            st.busy = false; this._artBulkSetBusy(null);
            this._artRenderTagSheet(); this._artSyncBulkUi();
            toast('タグを付けられませんでした。保存先への接続を確認してください。', { type: 'error' });
            console.error('まとめてタグを付けるのに失敗:', e);
            return;
        }
        this._artBulkSetBusy(null);
        this._artCloseTagSheet();
        this._artAfterBulkOp();
        const n = plan.add.length;
        if (plan.skip.length) {
            // どの記事に付かなかったかを読めるよう、閉じるまで残す
            const titles = plan.skip.map(id => (store.get(id) || {}).title || '無題の記事');
            const lines = titles.slice(0, 3).map(t => `・${t}`).join('\n') + (titles.length > 3 ? `\nほか${titles.length - 3}件` : '');
            toast(`${n}件にタグを付けました（上限を超える${plan.skip.length}件を除く）。\n${lines}`, { type: 'warn', duration: Infinity });
        } else if (n) toast(`${n}件にタグを付けました。`, { type: 'success' });
        else toast('選択した記事には、タグが付いています。', { type: 'info' });
    }

    _artBindTagSheet() {
        const row = document.getElementById('art-tag-row');
        if (row) row.addEventListener('click', () => this._artOpenTagSheet());
        const pubRow = document.getElementById('art-pub-tag-row');
        if (pubRow) pubRow.addEventListener('click', () => this._artOpenTagSheet());
        const sheet = document.getElementById('art-tag-sheet');
        if (sheet) sheet.addEventListener('click', (e) => {
            const it = e.target.closest('.art-tag-item');
            if (it) {
                if (it.getAttribute('aria-disabled') === 'true') return;
                this._artToggleTagFromSheet(it.dataset.tagLabel);
                return;
            }
            if (e.target.closest('#art-tag-new-add')) { this._artTagNewCommit(); return; }
            if (e.target.closest('#art-tag-bulk-apply')) { this._artBulkTagApply(); return; }
            if (e.target.closest('[data-close]')) this._artCloseTagSheet();
        });
        const input = document.getElementById('art-tag-new');
        if (input) {
            input.addEventListener('compositionstart', () => { this._artTagComposing = true; });
            input.addEventListener('compositionend', () => { this._artTagComposing = false; this._artTagNewInput(); });
            input.addEventListener('input', (e) => { if (e.isComposing) this._artTagComposing = true; this._artTagNewInput(); });
            input.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' || window.Surface.isComposing(e) || this._artTagComposing) return;
                e.preventDefault();
                this._artTagNewCommit();
            });
        }
        // 画面が開いている時の Esc は画面だけを閉じる (書く画面・一覧は閉じない)
        window.Surface.onEsc(document, (e) => {
            const sh = document.getElementById('art-tag-sheet');
            if (!sh || sh.hidden || sh.closest('.is-under-page')) return; // 設定の下に残っている時 (まとめて付ける) は、上の設定の Esc
            this._artCloseTagSheet();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
    }

    // ===== ブロック列 (文章/本/本棚の3種のみ, §11.2) =====

    _artCollapsedSet() {
        if (!this._artCollapsed) this._artCollapsed = new Set();
        return this._artCollapsed;
    }

    // 全ブロック共通の見出し行 (イシュー#230): ハンドル | ▸▾＋種別＋要約 | 付加操作 | 複製 | 削除。
    // ハンドル・複製・削除は畳んでも常に出す。fixed (見た目ブロック) は並べ替え・複製・削除できないため空セルで列だけ保つ。
    _artBlockBar({ id, kind, icon, summary = '', extra = '', fixed = false }) {
        const esc = BookshelfEscape.escapeHtml;
        const collapsed = this._artCollapsedSet().has(id);
        const cell = '<span class="art-block-cell" aria-hidden="true"></span>';
        return `<div class="art-block-bar">
            ${fixed ? cell : '<span class="art-block-grip h-icon" data-icon="grip-vertical" data-icon-size="14" title="ドラッグで並べ替え"></span>'}
            <button type="button" class="art-block-tg" aria-expanded="${!collapsed}" title="${collapsed ? '開く' : '畳む'}">
                <span class="art-block-chev h-icon" data-icon="${collapsed ? 'chevron-right' : 'chevron-down'}" data-icon-size="14"></span>
                <span class="art-block-kind">${icon ? `<span class="h-icon" data-icon="${icon}" data-icon-size="13"></span>` : ''}${esc(kind)}</span>
                <span class="art-block-sum">${esc(summary)}</span>
            </button>
            <span class="art-block-extra">${extra}</span>
            ${fixed ? cell + cell : `<button type="button" class="art-block-ic art-block-dup" title="複製"><span class="h-icon" data-icon="copy" data-icon-size="14"></span></button>
            <button type="button" class="art-block-ic art-block-del" title="削除"><span class="h-icon" data-icon="trash-2" data-icon-size="14"></span></button>`}
        </div>`;
    }

    _artBlockSummary(b) {
        if (b.type === 'text') {
            const line = String(b.markdown || '').split('\n').map(x => x.replace(/^#+\s*/, '').trim()).find(Boolean) || '';
            return line || '（空の文章）';
        }
        const titleOf = (asin) => { const bk = this.books.find(x => x.asin === asin); return bk ? bk.title : asin; };
        if (b.type === 'book') return b.asin ? titleOf(b.asin) : '本が未選択';
        if (b.type === 'shelf') {
            const items = (b.items || []).slice().sort((x, y) => x.order - y.order);
            return items.length ? `${items.length}冊・${titleOf(items[0].asin)}…` : '0冊';
        }
        return '';
    }

    _artRenderBlocks() {
        this._artSyncNeeds();
        this._artQueueCanvas(); // イシュー#268: 下書きが変わるたびにキャンバス (公開ページと同じ見た目) を描き直す
        const host = document.getElementById('art-blocks');
        if (!host) return;
        const tpl = document.getElementById('art-add-menu-tpl');
        const addHtml = tpl ? tpl.innerHTML : '';
        const blocks = this._artDraft.blocks || [];
        const col = this._artCollapsedSet();
        const allIds = ['look', ...blocks.map(b => b.id)];
        const allCollapsed = allIds.every(id => col.has(id));
        let html = `<div class="art-canvas-head">
            <span class="art-canvas-count">${blocks.length}ブロック</span>
            <button type="button" class="btn btn-secondary btn-small art-collapse-all" data-mode="${allCollapsed ? 'open' : 'close'}">${allCollapsed ? 'すべて開く' : 'すべて畳む'}</button>
        </div>`;
        html += this._artRenderLookBlock();
        html += addHtml;
        if (!blocks.length) {
            html += '<p class="pp-empty art-empty">まだブロックがありません。「＋ ブロックを追加」から文章・本棚・本を選んで積み上げ、本は「本の引き出し」から配置します。</p>';
        }
        blocks.forEach((b, i) => { html += this._artRenderBlock(b, i); html += addHtml; });
        host.innerHTML = html;
        if (this._artFsBlockId) {
            const t = host.querySelector(`.art-block[data-block-id="${CSS.escape(this._artFsBlockId)}"]`);
            if (t) t.classList.add('is-fs-target');
            this._artFsBindPending = true; // イベント結線 (_artBindBlocksEvents) の後で全画面専用の結線をする
        }
        const allBtn = host.querySelector('.art-collapse-all');
        if (allBtn) allBtn.addEventListener('click', () => {
            if (allBtn.dataset.mode === 'open') col.clear();
            else allIds.forEach(id => col.add(id));
            this._artRenderBlocks();
        });
        // 見た目ブロックは並べ替え・複製・削除の対象外なので .art-block を名乗らない (ドラッグ先・件数に混ざらない)
        host.querySelectorAll('.art-block, .art-look-block').forEach(el => {
            const id = el.dataset.lookBlock ? 'look' : el.dataset.blockId;
            const tg = el.querySelector(':scope > .art-block-bar .art-block-tg');
            if (tg && id) tg.addEventListener('click', (e) => {
                e.stopPropagation();
                if (col.has(id)) col.delete(id); else col.add(id);
                this._artRenderBlocks();
            });
        });
        this._artBindLookEvents(host);
        this._artBindBlocksEvents();
        if (this._artFsBindPending) { this._artFsBindPending = false; this._artBindShelfFs(host); }
        if (typeof window.applyIcons === 'function') window.applyIcons(host);
    }

    // ===== イシュー#268 step4: 見た目シート (テンプレ3種=縦一列・配色12案=4列グリッド)。名前と色は _artThemeItems の実値 =====
    _artOpenLookSheet() {
        const sheet = document.getElementById('art-look-sheet');
        if (!sheet) return;
        this._artRenderLookSheet();
        // ③ artLookList (イシュー#770・#769＝#741 案B): 選択肢を縦一列にする。CSS は #art-look-sheet.is-look-list の時だけ効く
        sheet.classList.toggle('is-look-list', this._artLookListOn());
        sheet.hidden = false;
        { const pm = document.getElementById('art-publish-modal'); if (pm) { pm.classList.toggle('is-looking', this._artFinOpen()); } }
        if (this._artFinOgpOn()) this._artFinSetView('sp'); // 共有画像は見た目で変わらない＝選ぶ間は記事の姿を見せる
        this._artFinScrollToBook(); // 選ぶ間は、見た目の違いが出る所 (1冊目の表紙) を見せる (イシュー#1210)
        this._artPlaceLookSheet();
        if (!this._artLookPlaceBound) {
            // setInterval では計らない。開いた時・resize・引き出しの開閉の時だけ計る
            this._artLookPlaceBound = () => this._artPlaceLookSheet();
            window.addEventListener('resize', this._artLookPlaceBound);
        }
        this._surface().open('art-look-sheet', { close: (o) => this._artCloseLookSheet(o), extra: { articleId: this._artEditingId } });
    }

    _artCloseLookSheet({ fromHistory = false } = {}) {
        const sheet = document.getElementById('art-look-sheet');
        if (!sheet || sheet.hidden) return;
        sheet.hidden = true;
        { const pm = document.getElementById('art-publish-modal'); if (pm) pm.classList.remove('is-looking'); }
        this._surface().close('art-look-sheet', { fromHistory });
    }

    // ③ artLookList の PC の置き場 (#741 案B の place() と同じ式)。記事の列と本の引き出しの間の空きが
    // 200px 以上なら空きに置き、未満なら記事の列の右端に重ねる (幅228・top 53)。900px以下・off の時は CSS に任せる。
    _artPlaceLookSheet() {
        const sheet = document.getElementById('art-look-sheet');
        if (!sheet || sheet.hidden) return;
        const panel = sheet.querySelector('.art-add-sheet-panel');
        if (!panel) return;
        const clear = () => { ['left', 'top', 'width', 'height', 'maxHeight'].forEach(k => { panel.style[k] = ''; }); delete panel.dataset.lookPlace; };
        if (!sheet.classList.contains('is-look-list') || window.innerWidth <= 900 || this._artFinOn_inFace(sheet)) { clear(); return; }
        const col = document.querySelector('#art-edit-view .art-col');
        const dr = document.getElementById('art-drawer');
        const c = col && col.getBoundingClientRect();
        const d = dr && dr.getClientRects().length ? dr.getBoundingClientRect() : null;
        const colRight = c ? c.right : window.innerWidth / 2;
        const drLeft = d && d.width ? d.left : window.innerWidth - 16;
        const gap = drLeft - colRight;
        let left; let width;
        if (gap >= 200) { left = colRight + 8; width = gap - 16; } else { width = 228; left = drLeft - 8 - width; }
        const top = 53;
        const h = Math.min(window.innerHeight - top - 16, 760);
        panel.dataset.lookPlace = [Math.round(left), Math.round(width), top, Math.round(h)].join(',');
        Object.assign(panel.style, { left: left + 'px', width: width + 'px', top: top + 'px', height: h + 'px', maxHeight: h + 'px' });
    }

    _artRenderLookSheet() {
        const host = document.getElementById('art-look-sheet-body');
        if (!host) return;
        const esc = BookshelfEscape.escapeHtml;
        const theme = PublishArticleStore.normalizeTheme(this._artDraft.theme);
        this._artRenderLookRow();
        const lay = this._artThemeItems('layout').filter(it => it.selectable).map(it => `<button type="button" class="art-lk-lay" role="radio" aria-checked="${theme.layout === it.id}" data-look-kind="layout" data-look-id="${esc(it.id)}"><span class="h-icon" data-icon="${esc(it.icon)}" data-icon-size="20"></span><span>${esc(it.label)}</span></button>`).join('');
        const colors = this._artThemeItems('color').filter(it => it.selectable);
        const col = colors.map(it => {
            const t = (typeof ARTICLE_COLOR_TOKENS !== 'undefined' && ARTICLE_COLOR_TOKENS[it.id]) || {};
            return `<button type="button" class="art-lk-col" role="radio" aria-checked="${theme.color === it.id}" data-look-kind="color" data-look-id="${esc(it.id)}" title="${esc(it.label)}"><span class="art-lk-th" style="background:${esc(t.bg || '#fff')};color:${esc(t.txt || '#222')}"><i>Aa</i><b style="background:${esc(t.acc || '#888')}"></b></span><span>${esc(it.label)}${it.from === 'kept' ? `<small>${esc(it.description)}</small>` : ''}</span></button>`;
        }).join('');
        // イシュー#1040: 色を足すプラグインが1つも読まれていない時だけ、ほかの色の選び方を1行で出す
        const hint = colors.some(it => it.from === 'plugin') ? '' : '<p class="art-lk-hint">ほかの色は、設定のプラグイン「記事の配色」で選べます。</p>';
        host.innerHTML = `<div class="art-lk-sec">テンプレート</div><div class="art-lk-lays" role="radiogroup" aria-label="テンプレート">${lay}</div>
            <div class="art-lk-sec">配色</div><div class="art-lk-cols" role="radiogroup" aria-label="配色">${col}</div>${hint}`;
        host.querySelectorAll('[data-look-kind]').forEach(btn => btn.addEventListener('click', () => {
            const th = PublishArticleStore.normalizeTheme(this._artDraft.theme);
            th[btn.dataset.lookKind] = btn.dataset.lookId;
            this._artDraft.theme = PublishArticleStore.normalizeTheme(th);
            this._artScheduleSave();
            this._artRenderLookSheet();
            this._artRenderBlocks(); // 背後のキャンバスへ即反映
        }));
        if (typeof window.applyIcons === 'function') window.applyIcons(host);
    }

    // full=true (既定): 本ブロック(1冊)用の3チップ。full=false: 本棚(各行)用の2チップ (長文メモを選べない, イシュー#238)。
    // 本ブロックのチップ順を「短文メモ→評価→長文メモ」にしているのは、本棚の2チップ(短文メモ/評価)が
    // 本ブロックの先頭2チップと同じ列位置(left)に揃うようにするため(②承認 2026-09-28・列トラック
    // --art-cols 自体は変えず .art-chips 側だけ2列に絞る。実測は tmp/verify-shots/238)。
    _artChips(show, cls, extraAttrs = '', full = true) {
        const one = (key, label) => `<button type="button" class="art-chip-toggle ${cls}${show[key] ? ' is-on' : ''}" data-show-key="${key}"${extraAttrs} aria-pressed="${show[key] ? 'true' : 'false'}">${label}</button>`;
        return `<div class="art-chips art-shelf-item-toggles">${one('shortMemo', 'ひとこと')}${one('rating', '評価')}${full ? one('longMemo', '読書ノート') : ''}</div>`;
    }

    _artRenderBlock(b, index) {
        const esc = BookshelfEscape.escapeHtml;
        const collapsed = this._artCollapsedSet().has(b.id);
        const summary = this._artBlockSummary(b);
        if (b.type === 'text') {
            // イシュー#276 step3: 編集対象 (全画面) は EasyMDE。それ以外 (畳んだ一覧表示等) は旧表示のまま
            if (this._artFsBlockId === b.id) return this._artRenderTextFs(b, index);
            return `<div class="art-block${collapsed ? ' is-collapsed' : ''}" data-block-id="${esc(b.id)}" data-index="${index}">
                ${this._artBlockBar({ id: b.id, kind: '文章', summary })}
                ${collapsed ? '' : `<div class="art-block-body art-block-text">
                    <textarea class="art-text-input" placeholder="見出しや本文をMarkdownで書く…">${esc(b.markdown || '')}</textarea>
                </div>`}
            </div>`;
        }
        if (b.type === 'book') {
            // イシュー#166: 対象が常に明確な「本を選ぶ/差し替え」の入口をブロック内に置く (FAB廃止に伴う代替)。
            // 押したブロックへ入るよう _artPendingBookBlockId をここでセットしてからシートを開く (900px超は右パネル常時表示)。
            // ② artBookBlock (#767・#758 memo754): 全画面「本を編集」の対象では、入口を本の下の1つのボタン
            // (本棚の「本を追加」と同じ .art-fs-add) にし、バーの入口と空の時の「+ 本を選ぶ」は描かない。短文メモの欄も置く
            const fsBook = this._artFsBlockId === b.id && this._artBookBlockOn();
            const pickBtn = fsBook ? '' : `<button type="button" class="art-block-ic art-book-pick" title="${b.asin ? 'この本を選び直す' : 'この本を選ぶ'}"><span class="h-icon" data-icon="${b.asin ? 'refresh-cw' : 'book-plus'}" data-icon-size="14"></span></button>`;
            const bar = this._artBlockBar({ id: b.id, kind: '本', summary, extra: pickBtn });
            const fsPick = fsBook ? `<div class="art-block-body art-book-fs-body"><div class="art-fs-actions"><button type="button" class="art-fs-add art-book-pick"><span class="h-icon" data-icon="${b.asin ? 'refresh-cw' : 'plus'}" data-icon-size="16"></span>${b.asin ? '本を替える（本棚・リストから選ぶ）' : '本を選ぶ（本棚・リストから選ぶ）'}</button></div></div>` : '';
            if (!b.asin) {
                return `<div class="art-block${collapsed ? ' is-collapsed' : ''}" data-block-id="${esc(b.id)}" data-index="${index}">
                    ${bar}
                    ${collapsed || fsBook ? '' : '<div class="art-block-body"><button type="button" class="pp-empty pp-empty-btn art-book-pick" title="この本を選ぶ">+ 本を選ぶ</button></div>'}
                    ${fsPick}
                </div>`;
            }
            const { book, excluded } = this._artBookState(b.asin);
            const title = book ? book.title : b.asin;
            const author = book ? (book.authors || '') : '';
            const cover = book && book.productImage ? `<img src="${esc(book.productImage)}" alt="">` : esc(title);
            const show = b.show || { shortMemo: false, longMemo: false, rating: false };
            return `<div class="art-block${collapsed ? ' is-collapsed' : ''}" data-block-id="${esc(b.id)}" data-index="${index}">
                ${bar}
                ${collapsed ? '' : `<div class="art-block-body art-block-book-body art-gx">
                    <div class="art-cover">${cover}</div>
                    <div class="art-block-book-info">
                        <div class="art-item-title">${esc(title)}</div>
                        <div class="art-item-author">${esc(author)}</div>
                        ${fsBook ? `<input type="text" class="art-fs-memo" data-asin="${esc(b.asin)}" value="${esc(this._artMemoShown(b.asin))}" placeholder="ひとことを入力" aria-label="${esc(title)}のひとこと">` : ''}
                        ${excluded ? this._artExcludedMark() : ''}
                    </div>
                    ${this._artChips(show, 'art-book-show-toggle')}
                </div>`}
                ${collapsed ? '' : fsPick}
            </div>`;
        }
        if (b.type === 'shelf') return this._artRenderShelfBlock(b, index);
        return '';
    }

    // 選択中アイテム id の集合 (draft には保存しない・エディタ開いている間だけのUI状態)
    _artShelfSelSet(blockId) {
        if (!this._artShelfSel) this._artShelfSel = {};
        if (!this._artShelfSel[blockId]) this._artShelfSel[blockId] = new Set();
        return this._artShelfSel[blockId];
    }

    // 本棚ブロックの本・並び・チェックを変える直前の状態を1段だけ保持する (イシュー#55: Undo は確認ダイアログに勝る、Nielsen #3)。
    // 一括適用・外す・動かす・並び順を揃える、で同じ控えを使い、次の操作が来ると上書きする (多段 Undo はスコープ外)。
    // ひとことの文は蔵書の物なので控えない＝元に戻しても、その間に打った字は残る (イシュー#1163)
    _artSnapshotBulk(blockId, block) {
        this._artBulkUndo = {
            blockId,
            items: (block.items || []).map(it => (it.show ? { ...it, show: { ...it.show } } : { ...it }))
        };
    }

    // 本棚ブロックの知らせと［元に戻す］。itemId: 戻した後に見せる本
    _artToastShelfUndo(text, itemId = null) {
        this._artToastUndo(text, () => this._artUndoBulk(itemId), this._artBulkUndo.blockId);
    }

    _artToastBulkApplied(count) {
        this._artToastShelfUndo(`${count}冊に適用しました`);
    }

    // ［元に戻す］付きの知らせは1つだけ出す (控えが1段なので、前の知らせのボタンを残すと別の操作を戻してしまう・イシュー#1163)
    _artToastUndo(text, onUndo, blockId = null) {
        this._artDropUndoToast();
        const el = window.toast(text, {
            type: 'success',
            action: { label: '元に戻す', onClick: () => { this._artUndoToast = null; onUndo(); } },
            duration: 8000
        });
        this._artUndoToast = { el, blockId };
    }

    // 戻す相手が無くなる時 (全画面を閉じた・ブロックを消した・記事から離れた) に、知らせごと消す。blockId を渡すとそのブロックの分だけ
    _artDropUndoToast(blockId = null) {
        const t = this._artUndoToast;
        if (!t || (blockId && t.blockId !== blockId)) return;
        t.el.remove();
        this._artUndoToast = null;
    }

    _artUndoBulk(itemId = null) {
        const undo = this._artBulkUndo;
        this._artBulkUndo = null;
        const block = undo && this._artFindBlock(undo.blockId);
        if (!block) return;
        // 操作の後に足した本は控えに無い。消さずに末尾へ残す
        const had = new Set(undo.items.map(it => it.id));
        const added = (block.items || []).filter(it => !had.has(it.id)).sort((a, b) => a.order - b.order);
        const base = undo.items.reduce((m, it) => Math.max(m, it.order + 1), 0);
        added.forEach((it, i) => { it.order = base + i; });
        block.items = [...undo.items, ...added];
        this._artRenderBlocks();
        this._artRenderDrawer();
        const row = itemId && document.querySelector(`#art-blocks .art-fs-row[data-item-id="${CSS.escape(itemId)}"]`);
        if (row) {
            row.scrollIntoView({ block: 'nearest' });
        }
        // 押した［元に戻す］は消えるので、戻した本の「…」(並び順の時は「並び順を揃える」) へ移る
        if (document.activeElement && document.activeElement.closest('.toast')) {
            const next = row ? row.querySelector('.art-fs-more') : document.querySelector('#art-blocks .art-fs-sort-btn');
            if (next) next.focus({ preventScroll: true });
        }
        this._artScheduleSave();
    }

    // イシュー#276 step3: 文章ブロックの全画面 (EasyMDE)。中身は _artOpenTextFsEditor が
    // #art-text-fs-textarea に対して生やす (非同期・遅延読込のため、ここでは空の textarea だけ置く)。
    _artRenderTextFs(b, index) {
        const esc = BookshelfEscape.escapeHtml;
        return `<div class="art-block art-fs-block is-fs-target" data-block-id="${esc(b.id)}" data-index="${index}">
            <div class="art-fs-text-editor">
                <textarea id="art-text-fs-textarea"></textarea>
            </div>
        </div>`;
    }

    // 表示は1行1冊のリストのみ (密度トグルはチップ固定幅と両立しないため撤去・イシュー#230)。
    // 一括操作 (短文/長文メモの表示・並び順) は選択式 (イシュー#55): 1件以上選択したときだけ選択バーを出す。
    // 本棚の全画面のチェック1つ (イシュー#1163・設計書24 L-4)。state は 'true' / 'false' / 'mixed' (見出しの行だけ)。
    // 押しても変わるのは記事に載せるか (show) だけで、蔵書のひとこと・評価には触らない
    _artFsCheck(key, state, cls, ariaLabel, attrs = '') {
        const label = key === 'shortMemo' ? 'ひとこと' : '評価';
        const mark = state === 'true' ? '<span class="h-icon" data-icon="check" data-icon-size="14"></span>' : '';
        return `<button type="button" role="checkbox" class="art-fs-ck ${cls}${state === 'true' ? ' is-on' : ''}${state === 'mixed' ? ' is-mixed' : ''}" data-show-key="${key}" aria-checked="${state}" aria-label="${BookshelfEscape.escapeHtml(ariaLabel(label))}"${attrs}><span class="art-fs-ck-box" aria-hidden="true">${mark}</span>${label}</button>`;
    }

    // 本棚の全画面の見出しの行「記事に載せる項目」(イシュー#770 の「全部の本で」の段の作り直し・イシュー#1163)。
    // 全部入＝✓・一部＝横線。押すと全部入、全部入なら全部切 (① artSix・1冊以上の時)
    _artFsBulkRowHtml(items) {
        const ck = (key) => {
            const n = items.filter(it => it.show && it.show[key]).length;
            const state = n === items.length ? 'true' : (n > 0 ? 'mixed' : 'false');
            return this._artFsCheck(key, state, 'art-fs-ck-all', (label) => `${label}：すべての本`);
        };
        return `<p class="art-fs-desc">チェックの無い項目は記事に載りません。蔵書のひとこと・評価は残ります。<br>ひとことの文を変更すると、蔵書にも反映されます。</p>
            <div class="art-fs-bulk" role="group" aria-label="記事に載せる項目"><span class="art-fs-bulk-lbl"><b>記事に載せる項目</b><span>すべての本</span></span>${ck('shortMemo')}${ck('rating')}</div>`;
    }

    // 本棚の全画面 (イシュー#268・形は設計書24 L-4・イシュー#1163)。1冊の行＝表紙・つまみ・題／著者とチェック2つ／ひとことの欄・「…」
    _artRenderShelfFs(b, index) {
        const esc = BookshelfEscape.escapeHtml;
        const items = (b.items || []).slice().sort((x, y) => x.order - y.order);
        const ic = (name, size) => `<span class="h-icon" data-icon="${name}" data-icon-size="${size}"></span>`;
        const rows = items.map((it) => {
            const { book, excluded } = this._artBookState(it.asin);
            const title = book ? book.title : it.asin;
            const author = book ? (book.authors || book.author || '') : '';
            const cover = book && book.productImage ? `<img src="${esc(book.productImage)}" alt="">` : `<span>${esc(title)}</span>`;
            const memo = this._artMemoShown(it.asin);
            const show = it.show || { shortMemo: false, rating: false };
            const au = Array.isArray(author) ? author.join('、') : author;
            const ck = (key) => this._artFsCheck(key, show[key] ? 'true' : 'false', 'art-item-show-toggle',
                (label) => `${label}：${title}`, ` data-asin="${esc(it.asin)}"`);
            const saved = this._artMemoSaved && this._artMemoSaved.has(it.asin) ? ' is-saved' : '';
            return `<div class="art-shelf-item art-fs-row" data-item-id="${esc(it.id)}">
                <div class="art-fs-cover">${cover}</div>
                <button type="button" class="art-fs-grip" title="ドラッグ・↑↓で移動" aria-label="${esc(title)}を移動">${ic('grip-vertical', 14)}</button>
                <div class="art-fs-t"><div class="art-fs-ttl">${esc(title)}</div>${excluded ? this._artExcludedMark() : ''}</div>
                <div class="art-fs-l2"><span class="art-fs-au">${esc(au)}</span>${ck('shortMemo')}${ck('rating')}</div>
                <button type="button" class="art-fs-more" aria-haspopup="menu" aria-expanded="false" aria-controls="art-item-menu" title="操作" aria-label="${esc(title)}の操作">${ic('more-horizontal', 16)}</button>
                <div class="art-fs-in${saved}"><input type="text" class="art-fs-memo" data-asin="${esc(it.asin)}" value="${esc(memo)}" placeholder="ひとことを入力" aria-label="${esc(title)}のひとこと"><span class="art-fs-saved">保存済み</span></div>
            </div>`;
        }).join('');
        // イシュー#530(1)でのis-single(1冊だけを旧「本」ブロックと同じ大きさで見せるCSS分岐)撤去は残す
        // (公開ページの_renderShelfBlockが常に小さいタイル並びなのに編集画面だけ大きく見える食い違いの
        // 解消)。ただし#530で足した本棚⇄本の切替ボタンはイシュー#539でハヘロ判断により撤去した
        // (「本」単体ブロックは不満が無く、追加シートの入口を#528前の形に戻したため不要)。
        return `<div class="art-block art-fs-block is-fs-target is-add-target" data-block-id="${esc(b.id)}" data-index="${index}">
            <div class="art-fs-sec">本（${items.length}冊）</div>
            ${this._artSixOn() && items.length ? this._artFsBulkRowHtml(items) : ''}
            <div class="art-shelf-list art-fs-list">${rows}</div>
            <div class="art-fs-actions">
                <button type="button" class="art-shelf-add art-fs-add">${ic('plus', 16)}本を追加（本棚・リストから選ぶ）</button>
                <button type="button" class="art-fs-sort-btn" aria-expanded="false"${items.length < 2 ? ' disabled' : ''}>並び順を揃える</button>
            </div>
            <div class="art-fs-sort-opts" hidden>
                <button type="button" class="art-fs-sort-opt" data-sort="added">追加順</button>
                <button type="button" class="art-fs-sort-opt" data-sort="rating">評価順</button>
                <button type="button" class="art-fs-sort-opt" data-sort="title">タイトル順</button>
            </div>
            <p class="art-fs-note">読書ノートは、本棚ブロックには載せられません。「本」ブロックで載せられます。</p>
        </div>`;
    }

    // 全画面の並び順とひとことの入力。ひとことは本ごとの1つ (ALL 1段・ADR-007) なので saveNote で保存する
    _artBindShelfFs(host) {
        const el = host.querySelector('.art-fs-block');
        if (!el) return;
        const block = (this._artDraft.blocks || []).find(x => x.id === el.dataset.blockId);
        if (!block) return;
        // 並び順を揃える (旧: チェックボックス一括バーのセレクト)。全画面では本棚の全冊が対象
        const sortBtn = el.querySelector('.art-fs-sort-btn');
        const sortOpts = el.querySelector('.art-fs-sort-opts');
        if (sortBtn && sortOpts) {
            sortBtn.addEventListener('click', () => {
                sortOpts.hidden = !sortOpts.hidden;
                sortBtn.setAttribute('aria-expanded', String(!sortOpts.hidden));
            });
            sortOpts.querySelectorAll('.art-fs-sort-opt').forEach(b => b.addEventListener('click', () => {
                this._artSnapshotBulk(block.id, block);
                this._artSortShelfItems(block, b.dataset.sort, null);
                this._artToastShelfUndo(`並び順を${b.textContent}に変更しました。`);
            }));
        }
        el.querySelectorAll('.art-fs-memo').forEach(inp => this._artBindMemoInput(inp));
        el.querySelectorAll('.art-fs-more').forEach(btn => btn.addEventListener('click', () => this._artToggleItemMenu(block, btn)));
    }

    // ===== 本棚の全画面の、1冊の行のつまみ (イシュー#1163・設計書24 L-4) =====
    // 入れ物 (#art-blocks) は描き直しても残るので、結ぶのは1回だけ。6px 動くまで始めず、取り消された時は並びを変えない
    // (ADR-113 でつまみをやめた理由＝指で送っただけで並びが変わる事を、ui/reorder.js の決まりで防ぐ)
    _artBindShelfGrips() {
        const host = document.getElementById('art-blocks');
        if (!host) return;
        const gripOf = (e) => (e.target.closest ? e.target.closest('.art-fs-row > .art-fs-grip') : null);
        // マウスで速く引くと、6px の判定の前に行の外へ出て、判定が行へ届かない。つまみに受けさせ続ける
        host.addEventListener('pointerdown', (e) => {
            const grip = gripOf(e);
            if (grip && e.button === 0) { try { grip.setPointerCapture(e.pointerId); } catch (_) { /* 試験の作り物の pointer は捕まえられない */ } }
        });
        this._bindPointerReorder(host, {
            itemSelector: '.art-fs-row',
            canDrag: (row, e) => !!gripOf(e),
            immediateSelector: '.art-fs-grip', // css で touch-action: none
            dragClass: 'is-dragging',
            zoneMode: 'segment',
            zoneClassPrefix: 'art-fs-drop-',
            computeZone: (row, y) => { const r = row.getBoundingClientRect(); return y < r.top + r.height / 2 ? 'before' : 'after'; },
            getKey: (row) => row.dataset.itemId,
            scrollContainer: () => host.closest('.art-col'),
            onDrop: (key, targetKey, zone) => {
                const order = [...host.querySelectorAll('.art-fs-row')].map(r => r.dataset.itemId).filter(id => id !== key);
                const at = order.indexOf(targetKey);
                if (at >= 0) this._artMoveByGrip(key, zone === 'after' ? at + 1 : at);
            }
        });
        // つまみに合わせて ↑↓ (ブロックのつまみに合わせて Alt+↑↓ も同じ)
        host.addEventListener('keydown', (e) => {
            const grip = gripOf(e);
            if (!grip || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.preventDefault();
            this._artMoveByGrip(grip.parentElement.dataset.itemId, e.key === 'ArrowUp' ? 'up' : 'down');
        });
    }

    // つまみで動かす (op は _artEditShelfItems と同じ)。描き直した後も、その本のつまみに居る
    _artMoveByGrip(itemId, op) {
        const block = this._artFsBlockId && this._artFindBlock(this._artFsBlockId); // 動かす間に全画面が閉じた時は何もしない
        if (!block || !this._artEditShelfItems(block, itemId, op)) return;
        const grip = document.querySelector(`#art-blocks .art-fs-row[data-item-id="${CSS.escape(itemId)}"] > .art-fs-grip`);
        if (grip) grip.focus({ preventScroll: true });
    }

    // ===== 本棚の全画面の、1冊の行の「…」(イシュー#1163・設計書24 L-4) =====
    _artToggleItemMenu(block, btn) {
        const menu = document.getElementById('art-item-menu');
        if (!menu) return;
        const itemId = btn.closest('.art-fs-row').dataset.itemId;
        const same = !menu.hidden && this._artItemMenuAt.itemId === itemId;
        this._artCloseItemMenu();
        if (same) return;
        const rows = [...document.querySelectorAll('#art-blocks .art-fs-row')];
        const index = rows.findIndex(r => r.dataset.itemId === itemId);
        this._artItemMenuAt = { blockId: block.id, itemId, index };
        menu.setAttribute('aria-label', btn.getAttribute('aria-label'));
        const off = { first: index === 0, up: index === 0, down: index === rows.length - 1, last: index === rows.length - 1 };
        menu.querySelectorAll('[data-item-act]').forEach(it => {
            if (off[it.dataset.itemAct]) it.setAttribute('aria-disabled', 'true'); else it.removeAttribute('aria-disabled');
        });
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        this._placeAnchoredMenu(btn, menu, { align: 'end', gap: 4 });
        window.overlays.open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', esc: false, backdrop: 'ignore', opener: () => this._artItemMoreBtn(), onClose: () => this._artCloseItemMenu() });
        menu.querySelector('.art-more-item').focus({ preventScroll: true }); // opener が関数の面は、管理役が先頭の項目へ入れない
    }

    // メニューを開いた本の「…」。描き直した後も本で探す。外した後は、その位置に来た本 (無ければ1つ前の本・「本を追加」)
    _artItemMoreBtn() {
        const at = this._artItemMenuAt;
        if (!at) return null;
        const rows = [...document.querySelectorAll('#art-blocks .art-fs-row')];
        const row = rows.find(r => r.dataset.itemId === at.itemId) || rows[Math.min(at.index, rows.length - 1)];
        return row ? row.querySelector('.art-fs-more') : document.querySelector('#art-blocks .art-fs-add');
    }

    _artCloseItemMenu() {
        const menu = document.getElementById('art-item-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true; // 先に隠す = overlays の onClose から戻って来ても二重に閉じない
        const btn = this._artItemMoreBtn();
        if (btn && btn.classList.contains('art-fs-more')) btn.setAttribute('aria-expanded', 'false');
        window.overlays.close('art-item-menu');
    }

    _artItemMenuAction(act) {
        const at = this._artItemMenuAt;
        const block = at && this._artFindBlock(at.blockId);
        if (block) this._artEditShelfItems(block, at.itemId, act);
        this._artCloseItemMenu(); // 描き直した後に閉じる = フォーカスが新しい行の「…」へ戻る
    }

    // ひとことの欄に出す字: まだ保存していない字 (300ms の予約) が在ればそれ、無ければ保存データの字。
    // 保存データだけを見ると、打ってすぐ描き直した時に打った字が欄から消え、次の1字で保存データからも消える (イシュー#1163)
    _artMemoShown(asin) {
        const pending = this._artMemoTimers && this._artMemoTimers.get(asin);
        return pending ? pending.value : (this.bookshelfManager.resolveMemo(asin) || '');
    }

    // ひとことの欄 (本棚の行・本ブロック) を保存の予約へ結ぶ。memoBase・memoComposing は、別の端末の変更を欄へ
    // 当て直す時 (_refreshOpenDetailMemo) に、打っている途中の字を消さないために見る (イシュー#1163)
    _artBindMemoInput(inp) {
        const asin = inp.dataset.asin;
        inp.memoBase = this.bookshelfManager.resolveMemo(asin) || '';
        inp.addEventListener('compositionstart', () => { inp.memoComposing = true; });
        inp.addEventListener('compositionend', () => { inp.memoComposing = false; });
        inp.addEventListener('input', () => {
            this._artScheduleMemoSave(asin, inp.value);
            this._artMarkMemoSaved(asin, false);
            // 同じ本を2行に置いた時は、もう1つの欄も同じ字にする (古い字のまま残すと、そこへ打った時に消える)
            document.querySelectorAll(`.art-fs-memo[data-asin="${CSS.escape(asin)}"]`).forEach(o => { if (o !== inp) o.value = inp.value; });
        });
    }

    // 本棚の行の欄の右端の「保存済み」(イシュー#1163・設計書24 L-4)。次に打つまで出しておく・描き直しても残す
    _artMarkMemoSaved(asin, on) {
        if (!this._artMemoSaved) this._artMemoSaved = new Set();
        if (on) this._artMemoSaved.add(asin); else this._artMemoSaved.delete(asin);
        document.querySelectorAll(`.art-fs-in > .art-fs-memo[data-asin="${CSS.escape(asin)}"]`).forEach(inp => {
            const atEnd = inp === document.activeElement && inp.selectionStart === inp.value.length;
            inp.parentElement.classList.toggle('is-saved', on);
            if (atEnd) inp.scrollLeft = inp.scrollWidth; // 長い文の末尾とカーソルが「保存済み」の下に入らないように
        });
    }

    // 保存先へ送れていない間 (状態バーに保存の失敗の行が在る間) の印を、記事を書く画面に付ける
    _artWatchUnsent() {
        const bar = document.getElementById('app-status-bar');
        const view = document.getElementById('art-edit-view');
        if (!bar || !view || this._artUnsentWatch) return;
        const mark = () => view.classList.toggle('is-unsent', !!bar.querySelector('[data-sync-failure]'));
        this._artUnsentWatch = new MutationObserver(mark);
        this._artUnsentWatch.observe(bar, { childList: true, subtree: true });
        mark();
    }

    // 本の詳細の保存の字と同じ時機 (saveNote が終わった時) に出す。保存先へ書けない間は出さない (ui-standards FB-05)
    _artMemoSavedNow(asin) {
        if (this._artMemoTimers && this._artMemoTimers.has(asin)) return; // もう次の字を打っている
        // 送って失敗した時は css が隠す (_artWatchUnsent の印が在る間だけ。送り直せたらまた見える)
        if (this._isSyncReady() && !SyncConfigManager.conflict()) this._artMarkMemoSaved(asin, true);
    }

    _artRenderShelfBlock(b, index) {
        if (this._artFsBlockId === b.id) return this._artRenderShelfFs(b, index);
        const esc = BookshelfEscape.escapeHtml;
        const collapsed = this._artCollapsedSet().has(b.id);
        const items = (b.items || []).slice().sort((x, y) => x.order - y.order);
        // #133: どの本棚から作ったブロックか判定する (イシュー#170でアイコン/テキストは撤去、
        // shelf不在時の警告表示にのみ使う)。棚が削除済みなら明示する。
        const shelf = this.bookshelfManager.getById(b.shelfId);
        // イシュー#155: shelfId が最初から無い (未選択のまま保存された旧データ) 場合と、
        // 一度は設定されたが本棚が削除された場合とで文言を分ける (前者を「削除済み」と言うのは誤り)。
        const shelfLabel = shelf ? (shelf.isSpecial ? shelf.name : this.bookshelfManager.getPathLabel(b.shelfId)) : (b.shelfId ? '削除済の本棚' : '未選択の本棚');
        // イシュー#168で本棚名のテキスト表示を撤去(ハヘロ「名前出るのいらなくない？」)、
        // イシュー#170でアイコンも撤去(ハヘロ「本棚アイコンを持つ必要あるだろうか」)。対象ブロックの
        // 明示は .is-add-target ハイライト (下) と引き出し側ヒント _artRenderDrawerTargetHint が
        // 独立して担っており、アイコン/テキストの有無に依存しないことを実測で確認済み (#168/#170 step1)。
        // shelf 不在 (削除済み/未選択) はデータ異常の警告のため、識別用装飾とは別物として例外的に
        // テキストのまま残す (ADR-095 の異常表示を維持)。
        const shelfHtml = shelf
            ? `<span class="art-block-shelf"></span>`
            : `<span class="art-block-shelf is-shelf-missing">
                <span class="art-block-shelf-path">${esc(shelfLabel)}</span>
            </span>`;
        const sel = this._artShelfSelSet(b.id);
        for (const id of [...sel]) { if (!items.some(it => it.id === id)) sel.delete(id); }
        const itemsHtml = items.map((it, i) => {
            const { book, excluded } = this._artBookState(it.asin);
            const title = book ? book.title : it.asin;
            const cover = book && book.productImage ? `<img src="${esc(book.productImage)}" alt="">` : esc(title);
            const show = it.show || { shortMemo: false, rating: false };
            const checked = sel.has(it.id);
            return `<div class="art-shelf-item${checked ? ' is-selected' : ''}" data-item-id="${esc(it.id)}">
                <input type="checkbox" class="art-item-check" aria-label="${esc(title)}を選択"${checked ? ' checked' : ''}>
                <span class="art-shelf-item-grip h-icon" data-icon="grip-vertical" data-icon-size="12"></span>
                <div class="art-cover">${cover}</div>
                <div class="art-shelf-item-title">${esc(title)}${excluded ? this._artExcludedMark() : ''}</div>
                ${this._artChips(show, 'art-item-show-toggle', ` data-asin="${esc(it.asin)}"`, false)}
                <div class="art-shelf-item-order-btns">
                    <button type="button" class="art-shelf-item-ic art-item-to-first" title="先頭へ"${i === 0 ? ' disabled' : ''}><span class="h-icon" data-icon="chevron-up" data-icon-size="12"></span></button>
                    <button type="button" class="art-shelf-item-ic art-item-to-last" title="末尾へ"${i === items.length - 1 ? ' disabled' : ''}><span class="h-icon" data-icon="chevron-down" data-icon-size="12"></span></button>
                </div>
                <button type="button" class="art-shelf-item-remove" title="外す">×</button>
            </div>`;
        }).join('');
        const selCount = sel.size;
        const allSelected = items.length > 0 && selCount === items.length;
        // 一括バーのチップ: 選択中の本すべてで ON なら押下表示・一部だけ ON なら混在表示。押すと全部 ON (全部 ON なら全部 OFF)。
        const selItems = items.filter(it => sel.has(it.id));
        const selChip = (key, label) => {
            const on = selItems.filter(it => it.show && it.show[key]).length;
            const all = selItems.length > 0 && on === selItems.length;
            const mixed = on > 0 && !all;
            return `<button type="button" class="art-chip-toggle art-sel-chip${all ? ' is-on' : ''}${mixed ? ' is-mixed' : ''}" data-show-key="${key}" aria-pressed="${all ? 'true' : (mixed ? 'mixed' : 'false')}">${label}</button>`;
        };
        const selbarHtml = (selCount > 0 && !collapsed) ? `
            <div class="art-shelf-selbar art-gx">
                <label class="checkbox-label art-shelf-selbar-master">
                    <input type="checkbox" class="art-shelf-select-all"${allSelected ? ' checked' : ''} aria-label="すべて選択">
                    <span>${selCount}冊を選択中</span>
                </label>
                <div class="art-chips">${selChip('shortMemo', 'ひとこと')}${selChip('rating', '評価')}</div>
                <div class="art-shelf-selbar-ops">
                    <select class="art-shelf-sort-sel" title="選択した本の並び順を揃える">
                        <option value="">並び順で揃える…</option>
                        <option value="added">追加順</option>
                        <option value="rating">評価順</option>
                        <option value="title">タイトル順</option>
                    </select>
                    <span class="art-block-bar-sp"></span>
                    <button type="button" class="art-sel-all-btn">すべて選択</button>
                    <button type="button" class="art-sel-clear-btn">選択解除</button>
                </div>
            </div>` : '';
        // #133 項目3: 引き出しからの追加先ブロックを視覚的に示す (Nielsen #1 システム状態の可視性)。
        const isAddTarget = b.id === this._artActiveShelfBlockId;
        // イシュー#168: 「このブロックに追加」の入口をバー(操作アイコン列)から本一覧そのものへ移設。
        // #166 時点はバー内 (.art-block-ic・複製/削除と同一視覚言語) に置いたため見つけにくいという
        // 実機フィードバックが出た (step1 設計レポート参照)。本があれば一覧末尾の+タイル、無ければ
        // 大型の破線ボタンにして、本が並ぶ領域そのものに常駐させる。クリックハンドラは既存の
        // .art-shelf-add クラスに依存するクエリのまま (querySelector で1個だけ拾う設計・イベント側は無変更)。
        const addTileHtml = items.length
            ? `<button type="button" class="art-shelf-add art-shelf-add-tile" title="このブロックに本を追加">
                <span class="h-icon" data-icon="book-plus" data-icon-size="18"></span>
                <span class="art-shelf-add-tile-label">本を追加</span>
            </button>`
            : '';
        // イシュー#530(1): is-single(#528)は撤去済み(1875行のコメント参照)。
        const bodyHtml = items.length
            ? `<div class="art-shelf-list">${itemsHtml}${addTileHtml}</div>`
            : `<button type="button" class="art-shelf-add art-shelf-add-empty pp-empty pp-empty-btn" title="このブロックに本を追加">
                <span class="h-icon" data-icon="book-plus" data-icon-size="20"></span>
                <span>このボタンから本を追加します</span>
            </button>`;
        return `<div class="art-block${collapsed ? ' is-collapsed' : ''}${isAddTarget ? ' is-add-target' : ''}" data-block-id="${esc(b.id)}" data-index="${index}">
            ${this._artBlockBar({ id: b.id, kind: '本棚', summary: this._artBlockSummary(b), extra: shelf ? '' : shelfHtml })}
            ${selbarHtml}
            ${collapsed ? '' : `<div class="art-block-body">${bodyHtml}</div>`}
        </div>`;
    }

    _artBindBlocksEvents() {
        const host = document.getElementById('art-blocks');
        if (!host) return;

        host.querySelectorAll('.art-block').forEach(el => {
            const blockId = el.dataset.blockId;
            const block = this._artFindBlock(blockId);
            if (!block) return;

            const ta = el.querySelector('.art-text-input');
            if (ta) ta.addEventListener('input', () => { block.markdown = ta.value; this._artScheduleSave(); });

            const dup = el.querySelector('.art-block-dup');
            if (dup) dup.addEventListener('click', () => this._artDuplicateBlock(blockId));
            const del = el.querySelector('.art-block-del');
            if (del) del.addEventListener('click', () => this._artRemoveBlock(blockId));

            // イシュー#166: 本ブロックの「選ぶ/差し替え」入口 (asin無しは空状態ボタン+バーアイコンの2箇所に同じクラスが乗る)。
            el.querySelectorAll('.art-book-pick').forEach(btn => {
                btn.addEventListener('click', () => {
                    this._artPendingBookBlockId = blockId;
                    this._artRenderDrawer();
                    this._artOpenSheet();
                });
            });
            // ② artBookBlock (#758 memo754): 本ブロックの短文メモの欄は本棚の行と同じ保存予約へ結ぶ (新しい保存の処理は作らない)
            if (block.type === 'book') {
                el.querySelectorAll('.art-fs-memo').forEach(inp => this._artBindMemoInput(inp));
            }
            // イシュー#166: 本棚ブロックの「このブロックに追加」入口。バー内クリックは既存の
            // ブロック全体クリック (アクティブ化のみ) とバブリングするため stopPropagation で二重実行を防ぐ。
            const shelfAddBtn = el.querySelector('.art-shelf-add');
            if (shelfAddBtn) shelfAddBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                // 直前に「本を選ぶ」を開いてキャンセルした場合の差し替え待ちが残っていると
                // ヒント表示・クリック時の追加先解決の両方が誤るため、ここで明示的に解除する。
                this._artPendingBookBlockId = null;
                this._artActiveShelfBlockId = blockId;
                this._artRenderBlocks();
                this._artRenderDrawer();
                // イシュー#952: 描き直しで押したボタンが入れ替わる＝閉じた時の戻し先は、閉じる時に同じブロックのボタンを引く
                this._artOpenSheet({ opener: () => document.querySelector(`#art-blocks [data-block-id="${CSS.escape(blockId)}"] .art-shelf-add`) });
            });

            const sortSel = el.querySelector('.art-shelf-sort-sel');
            if (sortSel) sortSel.addEventListener('change', () => {
                const mode = sortSel.value;
                if (!mode) return;
                const ids = this._artShelfSelSet(blockId);
                const count = ids.size;
                this._artSnapshotBulk(blockId, block);
                this._artSortShelfItems(block, mode, ids);
                this._artToastBulkApplied(count);
            });

            el.querySelectorAll('.art-book-show-toggle').forEach(btn => {
                btn.addEventListener('click', () => {
                    const key = btn.dataset.showKey;
                    block.show = block.show || { shortMemo: false, longMemo: false, rating: false };
                    block.show[key] = !block.show[key];
                    this._artRenderBlocks();
                    this._artScheduleSave();
                });
            });

            // 選択バー (1件以上選択したときだけ描画される、イシュー#55)
            const selMaster = el.querySelector('.art-shelf-select-all');
            if (selMaster) {
                const selSize = this._artShelfSelSet(blockId).size;
                const mixed = selSize > 0 && selSize < (block.items || []).length;
                selMaster.indeterminate = mixed;
                // :indeterminate 疑似クラスは el.indeterminate の動的変更で再描画されないことがある (実測)。
                // 見た目は明示クラスで決める (indeterminate プロパティ自体はスクリーンリーダー等のため残す)。
                selMaster.classList.toggle('is-mixed', mixed);
                selMaster.addEventListener('change', () => {
                    const set = this._artShelfSelSet(blockId);
                    if (selMaster.checked) (block.items || []).forEach(it => set.add(it.id));
                    else set.clear();
                    this._artRenderBlocks();
                });
            }
            const selAllBtn = el.querySelector('.art-sel-all-btn');
            if (selAllBtn) selAllBtn.addEventListener('click', () => {
                const set = this._artShelfSelSet(blockId);
                (block.items || []).forEach(it => set.add(it.id));
                this._artRenderBlocks();
            });
            const selClearBtn = el.querySelector('.art-sel-clear-btn');
            if (selClearBtn) selClearBtn.addEventListener('click', () => {
                this._artShelfSelSet(blockId).clear();
                this._artRenderBlocks();
            });
            // イシュー#770 (#759-4): 全部の本で一括 (選択バーのチップと同じ順で呼ぶ)
            el.querySelectorAll('.art-fs-ck-all').forEach(chip => {
                chip.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const key = chip.dataset.showKey;
                    const targets = block.items || [];
                    const next = chip.getAttribute('aria-checked') !== 'true';
                    this._artSnapshotBulk(blockId, block);
                    targets.forEach(it => {
                        it.show = it.show || { shortMemo: false, rating: false };
                        it.show[key] = next;
                    });
                    this._artRenderBlocks();
                    if (e.detail === 0) document.querySelector(`#art-blocks .art-fs-ck-all[data-show-key="${key}"]`)?.focus(); // キーで押した時
                    this._artScheduleSave();
                    this._artToastBulkApplied(targets.length);
                });
            });
            el.querySelectorAll('.art-sel-chip').forEach(chip => {
                chip.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const key = chip.dataset.showKey;
                    const ids = this._artShelfSelSet(blockId);
                    const targets = (block.items || []).filter(it => ids.has(it.id));
                    const next = chip.getAttribute('aria-pressed') !== 'true';
                    this._artSnapshotBulk(blockId, block);
                    targets.forEach(it => {
                        it.show = it.show || { shortMemo: false, rating: false };
                        it.show[key] = next;
                    });
                    this._artRenderBlocks();
                    this._artScheduleSave();
                    this._artToastBulkApplied(targets.length);
                });
            });

            el.querySelectorAll('.art-shelf-item').forEach(itemEl => {
                const itemId = itemEl.dataset.itemId;
                const item = (block.items || []).find(it => it.id === itemId);
                if (!item) return;
                const check = itemEl.querySelector('.art-item-check');
                if (check) check.addEventListener('change', () => {
                    const set = this._artShelfSelSet(blockId);
                    if (check.checked) set.add(itemId); else set.delete(itemId);
                    this._artRenderBlocks();
                });
                itemEl.querySelectorAll('.art-item-show-toggle').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        const key = btn.dataset.showKey;
                        item.show = item.show || { shortMemo: false, rating: false };
                        item.show[key] = !item.show[key];
                        this._artRenderBlocks();
                        // キーで押した時は、描き直した後も同じチェックに居る (イシュー#1163)
                        if (e.detail === 0) document.querySelector(`#art-blocks .art-shelf-item[data-item-id="${CSS.escape(itemId)}"] .art-fs-ck[data-show-key="${key}"]`)?.focus();
                        this._artScheduleSave();
                    });
                });
                const rm = itemEl.querySelector('.art-shelf-item-remove');
                if (rm) rm.addEventListener('click', () => this._artEditShelfItems(block, itemId, 'remove'));
                const toFirst = itemEl.querySelector('.art-item-to-first');
                if (toFirst) toFirst.addEventListener('click', (e) => { e.stopPropagation(); this._artEditShelfItems(block, itemId, 'first'); });
                const toLast = itemEl.querySelector('.art-item-to-last');
                if (toLast) toLast.addEventListener('click', (e) => { e.stopPropagation(); this._artEditShelfItems(block, itemId, 'last'); });
                if (!itemEl.classList.contains('art-fs-row')) this._artBindDrag(itemEl.querySelector('.art-shelf-item-grip'), itemEl, '.art-shelf-item', (fromEl, toEl) => {
                    this._artEditShelfItems(block, fromEl.dataset.itemId, [...toEl.parentElement.querySelectorAll('.art-shelf-item')].indexOf(toEl));
                });
            });

            this._artBindDrag(el.querySelector('.art-block-grip'), el, '.art-block', (fromEl, toEl) => {
                this._artReorderBlocks(fromEl.dataset.blockId, toEl.dataset.blockId);
            });
            if (block.type === 'shelf') {
                el.addEventListener('click', () => {
                    if (this._artActiveShelfBlockId === blockId) return;
                    this._artActiveShelfBlockId = blockId;
                    this._artRenderBlocks();
                    this._artRenderDrawer();
                });
            }
        });

        // イシュー#155: 本棚が1つも無い状態では、本棚ブロックを作っても「どの本棚を指すか」を
        // 解決しようがなく shelfId:null のまま保存されてしまう。_artResolveSourceShelfId() の
        // 自己修復が効かない唯一のケースなので、その手前で追加自体を止める (無効化+理由表示)。
        // all(isSpecial) 本棚に限定しない (isSpecial 本棚は同期書き出し時に無ければ生成されるだけで
        // 常設が保証されておらず、「真の初回」= 通常本棚を1つ作った直後でも isSpecial は無いままの
        // ケースがある。critical-path.spec.js で実測・_artResolveSourceShelfId() と同じ基準に揃える)。
        const hasAnyShelf = this.bookshelfManager.getBookshelves().length > 0;
        host.querySelectorAll('.art-add').forEach(addEl => {
            const btn = addEl.querySelector('.art-add-btn');
            const menu = addEl.querySelector('.art-add-menu');
            if (!btn || !menu) return;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const wasHidden = menu.hidden;
                host.querySelectorAll('.art-add-menu').forEach(m => { m.hidden = true; m.classList.remove('is-up'); });
                menu.hidden = !wasHidden;
                if (!menu.hidden) this._placeAnchoredMenu(addEl, menu);
            });
            menu.querySelectorAll('.art-add-menu-item').forEach(item => {
                if (item.dataset.blockType === 'shelf' && !hasAnyShelf) {
                    item.disabled = true;
                    item.title = '本棚がまだありません。先に本棚を作ります。';
                    return;
                }
                item.addEventListener('click', () => {
                    const type = item.dataset.blockType;
                    const index = [...host.querySelectorAll('.art-add')].indexOf(addEl);
                    this._artInsertBlock(type, index);
                    menu.hidden = true;
                });
            });
        });
    }

    // ドラッグハンドルからの簡易 D&D (Pointer Events, ADR-011 のポインタ方式を踏襲)。
    // itemSelector に一致する祖先へドロップすると onDrop(fromEl, toEl) を呼ぶ。
    // pointermove/pointerup は handle ではなく document へ登録する (C-293系の教訓: 数px の
    // グリップ要素だけに登録すると、setPointerCapture が効かない環境でドラッグが即終了する)。
    // is-dragging 中は CSS 側で pointer-events:none にし、elementFromPoint が自分自身ではなく
    // 真下の要素を返すようにする (A-1 回帰修正)。
    _artBindDrag(handle, itemEl, itemSelector, onDrop) {
        if (!handle) { console.warn('[_artBindDrag] handle 要素が見つからないため D&D を無効化しました:', itemSelector, itemEl); return; }
        handle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            itemEl.classList.add('is-dragging');
            const clearOver = () => document.querySelectorAll(itemSelector + '.is-drag-over').forEach(el => el.classList.remove('is-drag-over'));
            const onMove = (ev) => {
                const under = document.elementFromPoint(ev.clientX, ev.clientY);
                const target = under && under.closest(itemSelector);
                clearOver();
                if (target && target !== itemEl) target.classList.add('is-drag-over');
            };
            const onUp = (ev) => {
                itemEl.classList.remove('is-dragging');
                clearOver();
                const under = document.elementFromPoint(ev.clientX, ev.clientY);
                const target = under && under.closest(itemSelector);
                if (target && target !== itemEl) onDrop(itemEl, target);
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                document.removeEventListener('pointercancel', onUp);
            };
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onUp);
        });
    }

    _artInsertBlock(type, index) {
        let newBlock;
        if (type === 'text') newBlock = { id: PublishArticleStore._newId('blk'), type: 'text', markdown: '' };
        else if (type === 'book') {
            newBlock = { id: PublishArticleStore._newId('blk'), type: 'book', asin: null, show: { shortMemo: false, longMemo: false, rating: false } };
            this._artPendingBookBlockId = newBlock.id;
        } else if (type === 'shelf') {
            // sourceShelfId が未設定/削除済みでも _artResolveSourceShelfId() が all 本棚へ自動補正する
            // (イシュー#155: 補正前は shelfId:null のまま保存され「どの本棚か分からないブロック」になっていた)。
            // 本棚が1つも無い場合のみ null が残るが、その状態ではメニュー側で本棚ブロックの追加自体を無効化している。
            newBlock = { id: PublishArticleStore._newId('blk'), type: 'shelf', shelfId: this._artResolveSourceShelfId(), items: [] };
            // 追加直後は「本の引き出し」からの追加先として即アクティブにする (ブロックをクリックしなくても使える)
            this._artActiveShelfBlockId = newBlock.id;
        } else return;
        // ② artBookBlock (#767-c): 「＋ ここに追加→本」で作った本ブロックの印 (全画面で開いた時に引き出しを自分で開く・次の挿入で消す)
        this._artNewBookMarkId = type === 'book' ? newBlock.id : null;
        if (!this._artDraft.blocks) this._artDraft.blocks = [];
        this._artDraft.blocks.splice(index, 0, newBlock);
        this._artRenderBlocks();
        if (type === 'shelf') this._artRenderDrawer();
        // 本ブロックは asin 確定まで保存しない (normalizeBlocks が asin 無しを捨てるため)
        if (type !== 'book') this._artScheduleSave();
    }

    _artDuplicateBlock(blockId) {
        const blocks = this._artDraft.blocks || [];
        const i = blocks.findIndex(b => b.id === blockId);
        if (i < 0) return;
        const copy = JSON.parse(JSON.stringify(blocks[i]));
        copy.id = PublishArticleStore._newId('blk');
        if (copy.type === 'shelf') {
            copy.items = (copy.items || []).map(it => ({ ...it, id: PublishArticleStore._newId('pl'), blockId: copy.id }));
        }
        blocks.splice(i + 1, 0, copy);
        this._artRenderBlocks();
        this._artScheduleSave();
    }

    // D (イシュー#276): 削除直後に Undo トースト (約5秒) を出す。1段だけ保持 (_artBulkUndo と同型・イシュー#55)。
    _artRemoveBlock(blockId) {
        const blocks = this._artDraft.blocks || [];
        const i = blocks.findIndex(b => b.id === blockId);
        if (i < 0) return;
        const [removed] = blocks.splice(i, 1);
        if (this._artActiveShelfBlockId === blockId) this._artActiveShelfBlockId = null;
        if (this._artShelfSel) delete this._artShelfSel[blockId];
        this._artDropUndoToast(blockId);
        this._artRenderBlocks();
        this._artRenderDrawer();
        this._artScheduleSave();
        this._artBlockUndo = { block: removed, index: i };
        window.toast('ブロックを削除しました', {
            type: 'success',
            action: { label: '元に戻す', onClick: () => this._artUndoRemoveBlock() },
            duration: 5000
        });
    }

    // ブロックを from→to へ1回で移す (⋯の上へ/下へ・PCのドラッグ・Alt+↑↓ の共通経路・イシュー#278)。
    // undo: #276 の Undo トースト (削除と同じ1段保持の _artBlockUndo) を出す。⋯の上へ/下へは従来どおり出さない。
    // announce: 結果を aria-live で読み上げる。focusGrip: 描き直し後に移動先のつまみへフォーカスを戻す。
    _artMoveBlock(from, to, { undo = false, announce = false, focusGrip = false } = {}) {
        const blocks = this._artDraft.blocks || [];
        if (from < 0 || from >= blocks.length || to < 0 || to >= blocks.length || from === to) return false;
        const before = blocks.map(b => b.id);
        const [b] = blocks.splice(from, 1);
        blocks.splice(to, 0, b);
        if (focusGrip) this._artGripFocusIdx = to;
        this._artRenderBlocks();
        this._artScheduleSave();
        if (announce) {
            const name = b.type === 'shelf' ? '本棚ブロック' : b.type === 'book' ? '本ブロック' : '文章ブロック';
            this._artAnnounce(`${name}を${to + 1}番目に移動しました（全${blocks.length}ブロック）`);
        }
        if (undo) {
            this._artBlockUndo = { order: before };
            window.toast('ブロックを移動しました', {
                type: 'success',
                action: { label: '元に戻す', onClick: () => this._artUndoRemoveBlock() },
                duration: 5000
            });
        }
        return true;
    }

    // スクリーンリーダー向けの読み上げ (aria-live=polite)。キャンバスは描き直しで中身が消えるため親文書側に1つ置く
    _artAnnounce(text) {
        let el = document.getElementById('art-live');
        if (!el) {
            el = document.createElement('div');
            el.id = 'art-live';
            el.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0';
            el.setAttribute('aria-live', 'polite');
            el.setAttribute('role', 'status');
            document.body.appendChild(el);
        }
        el.textContent = '';
        requestAnimationFrame(() => { el.textContent = text; });
    }

    _artUndoRemoveBlock() {
        const undo = this._artBlockUndo;
        if (!undo) return;
        this._artBlockUndo = null;
        if (undo.order) { // 並べ替えの取り消し (イシュー#278): 移動前の並びへ戻す
            const blocks = this._artDraft.blocks || [];
            const byId = new Map(blocks.map(b => [b.id, b]));
            this._artDraft.blocks = [...undo.order.map(id => byId.get(id)).filter(Boolean), ...blocks.filter(b => !undo.order.includes(b.id))];
            this._artRenderBlocks();
            this._artScheduleSave();
            return;
        }
        if (!this._artDraft.blocks) this._artDraft.blocks = [];
        const blocks = this._artDraft.blocks;
        const at = Math.min(undo.index, blocks.length);
        blocks.splice(at, 0, undo.block);
        this._artRenderBlocks();
        this._artRenderDrawer();
        this._artScheduleSave();
    }

    _artReorderBlocks(fromId, toId) {
        const blocks = this._artDraft.blocks || [];
        const fromI = blocks.findIndex(b => b.id === fromId);
        const toI = blocks.findIndex(b => b.id === toId);
        if (fromI < 0 || toI < 0 || fromI === toI) return;
        const [moved] = blocks.splice(fromI, 1);
        blocks.splice(toI, 0, moved);
        this._artRenderBlocks();
        this._artScheduleSave();
    }

    // 本棚ブロックの1冊を動かす・外す口 (イシュー#1163)。「…」・つまみ・畳んだ形の行の × と矢印が、みなここを通る。
    // op: 'first' / 'up' / 'down' / 'last' / 動かした後の位置 (0 始まりの数) / 'remove'。変わったら true
    _artEditShelfItems(block, itemId, op) {
        const items = (block.items || []).slice().sort((a, b) => a.order - b.order);
        const from = items.findIndex(it => it.id === itemId);
        if (from < 0) return false;
        const removing = op === 'remove';
        const to = removing ? -1 : ({ first: 0, up: from - 1, down: from + 1, last: items.length - 1 }[op] ?? op);
        if (!removing && (to < 0 || to >= items.length || to === from)) return false;
        const inFs = this._artFsBlockId === block.id;
        if (inFs) this._artSnapshotBulk(block.id, block);
        const [item] = items.splice(from, 1);
        if (removing) this._artShelfSelSet(block.id).delete(itemId);
        else items.splice(to, 0, item);
        items.forEach((it, i) => { it.order = i; });
        block.items = items;
        this._artRenderBlocks();
        if (removing) this._artRenderDrawer();
        else document.querySelector(`#art-blocks .art-fs-row[data-item-id="${CSS.escape(itemId)}"]`)?.scrollIntoView({ block: 'nearest' });
        this._artScheduleSave();
        if (inFs) {
            const { book } = this._artBookState(item.asin);
            this._artToastShelfUndo(removing ? `「${book ? book.title : item.asin}」を外しました。` : '本を移動しました。', itemId);
        }
        return true;
    }

    _artSortComparatorFor(mode) {
        if (mode === 'added') return (a, b) => (a.addedAt || 0) - (b.addedAt || 0);
        if (mode === 'rating') return (a, b) => (this.userData.notes[b.asin]?.rating || 0) - (this.userData.notes[a.asin]?.rating || 0);
        if (mode === 'title') {
            const titleOf = (it) => (this.books.find(x => x.asin === it.asin) || {}).title || '';
            return (a, b) => titleOf(a).localeCompare(titleOf(b), 'ja');
        }
        return null;
    }

    // 並び替え支援 (B): 追加順(addedAt)/評価順(高い順)/タイトル順(50音)で並べ直してから手で微調整できる。
    // ids を渡すと、それらの本が今占めている位置の中だけで並べ替える (イシュー#55: 選択した本だけを対象にした一括ソート)。
    // ids 省略時は全体を並べ替える (従来挙動、= 選択バーの「すべて選択」後と等価)。
    _artSortShelfItems(block, mode, ids) {
        const comparator = this._artSortComparatorFor(mode);
        if (!comparator) return;
        const ordered = (block.items || []).slice().sort((a, b) => a.order - b.order);
        if (ids && ids.size) {
            const slots = [];
            ordered.forEach((it, i) => { if (ids.has(it.id)) slots.push(i); });
            const subset = slots.map(i => ordered[i]).sort(comparator);
            slots.forEach((slot, k) => { ordered[slot] = subset[k]; });
        } else {
            ordered.sort(comparator);
        }
        ordered.forEach((it, i) => { it.order = i; });
        block.items = ordered;
        this._artRenderBlocks();
        this._artScheduleSave();
    }

    // ===== 右ペイン: 本の引き出し (この本棚の全部の本・多重配置可・新規バッジ・0件で畳む, §11.1) =====

    // 選択中の引き出し元本棚IDを解決する。削除済み等で参照先が無ければ all 本棚へフォールバックし、
    // ドラフトの sourceShelfId 自体もその場で補正する (次回保存時に自然と永続化される)。
    _artResolveSourceShelfId() {
        const bm = this.bookshelfManager;
        if (bm.getById(this._artDraft.sourceShelfId)) return this._artDraft.sourceShelfId;
        // イシュー#155: all(isSpecial) 本棚は同期書き出し時に無ければ生成される (_prepareSyncEntries)
        // だけで、userData.bookshelves の初期値としては保証されていない。実機の「真の初回」
        // (本棚をまだ1つも作っていない状態) では isSpecial 本棚が存在しないことがある
        // (critical-path.spec.js で実測)。_artOpenEditor の新規記事初期化 (8100行付近) と同じ
        // フォールバック順 (all → 先頭の本棚 → null) に揃える。
        const shelves = bm.getBookshelves();
        const allShelf = shelves.find(s => s.isSpecial) || shelves[0] || null;
        const fallback = allShelf ? bm._keyOf(allShelf) : null;
        this._artDraft.sourceShelfId = fallback;
        return fallback;
    }

    // 引き出し上部の本棚セレクタを構築する。既存の #bookshelf-parent と同じ「フラットな <select>」の型
    // (index.html:733-738) を踏襲し、左ペインツリーと同じ深さ優先順 (renderBookshelfList と同じロジック)
    // で並べる。ALL は特殊本棚として先頭固定・既定値のまま (仕様どおり既存挙動を変えない)。
    // #99 で <select> として追加。#133: 別階層に同名本棚を作れる (ADR-008) ため名前だけでは
    // 区別できず、パス表記+アイコンが要る。<option> には要素を入れられないため、_renderBulkShelfList
    // (1188行) の .bookshelf-popover-item + .bs-popover-icon 型を流用したボタン+ポップオーバーへ
    // 置換 (新しい見た目を発明しない・E2E 追随は #art-drawer-shelf 系3箇所のみで済んだ)。
    _artRenderDrawerShelfSelect() {
        const btn = document.getElementById('art-drawer-shelf-btn');
        const iconEl = document.getElementById('art-drawer-shelf-icon');
        const labelEl = document.getElementById('art-drawer-shelf-label');
        const listHost = document.getElementById('art-drawer-shelf-list');
        if (!btn || !listHost) return;
        const bm = this.bookshelfManager;
        const shelves = bm.getBookshelves();
        const allShelf = shelves.find(s => s.isSpecial);
        // renderBookshelfList (7026行) と同じグルーピング: ALL も byParent に含めておかないと、
        // ALL 直下 (=実質トップ階層) の本棚が「parent===ALLのinternalId」で拾えなくなる。
        const byParent = new Map();
        shelves.forEach(bs => {
            const key = bs.parent || null;
            if (!byParent.has(key)) byParent.set(key, []);
            byParent.get(key).push(bs);
        });
        const rows = [];
        const walk = (bs) => {
            if (!bs.isSpecial) rows.push(bs);
            (byParent.get(bm._keyOf(bs)) || []).forEach(c => walk(c));
        };
        (byParent.get(null) || []).forEach(r => walk(r));
        const esc = BookshelfEscape.escapeHtml;
        const currentId = this._artResolveSourceShelfId();

        const itemHtml = (bs, isAll) => {
            const key = esc(bm._keyOf(bs));
            const label = isAll ? bs.name : bm.getPathLabel(bm._keyOf(bs));
            const iconName = bs.iconName || 'library';
            const isCurrent = bm._keyOf(bs) === currentId;
            return `<button type="button" class="art-drawer-shelf-item bookshelf-popover-item${isCurrent ? ' is-current' : ''}" data-shelf-internal="${key}" role="option" aria-selected="${isCurrent ? 'true' : 'false'}" title="${esc(label)}">
                <span class="bs-popover-icon" data-icon-value="${esc(iconName)}">${window.renderIcon(iconName, { size: 16 })}</span>
                <span class="art-drawer-shelf-item-label">${esc(label)}</span>
            </button>`;
        };
        listHost.innerHTML = (allShelf ? itemHtml(allShelf, true) : '') + rows.map(bs => itemHtml(bs, false)).join('');
        listHost.querySelectorAll('[data-shelf-internal]').forEach(item => {
            item.addEventListener('click', () => {
                this._artOnDrawerShelfChange(item.dataset.shelfInternal);
                const pop = document.getElementById('art-drawer-shelf-popover');
                if (pop) pop.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
                btn.focus();
            });
        });

        // トリガーボタンの表示 (現在選択中の棚のアイコン+パス)
        const current = bm.getById(currentId);
        if (current) {
            const iconName = current.iconName || 'library';
            if (iconEl) { iconEl.innerHTML = window.renderIcon(iconName, { size: 14 }); iconEl.dataset.iconValue = iconName; }
            if (labelEl) labelEl.textContent = current.isSpecial ? current.name : bm.getPathLabel(currentId);
        } else if (labelEl) {
            // _artResolveSourceShelfId() は本棚が1つも無い場合のみ null を返す (全て解決失敗)。
            labelEl.textContent = '(本棚がありません)';
            if (iconEl) iconEl.innerHTML = '';
        }
    }

    // ポップオーバーの開閉・キーボード操作 (Esc で閉じてトリガーへフォーカス返却・_artSetupUI から1回だけ bind)。
    // 位置決めは _placeAnchoredMenu を再利用しビューポート内に収める (ui-standards OV-01)。
    _artSetupDrawerShelfPicker() {
        const btn = document.getElementById('art-drawer-shelf-btn');
        const pop = document.getElementById('art-drawer-shelf-popover');
        if (!btn || !pop) return;
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const willShow = pop.hidden;
            pop.hidden = !willShow;
            btn.setAttribute('aria-expanded', willShow ? 'true' : 'false');
            if (willShow) this._placeAnchoredMenu(btn, pop);
        });
        window.Surface.onOutside((e) => {
            if (!pop.hidden && window.Surface.isOutside(e, pop, btn)) {
                pop.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
            }
        });
        // capture フェーズ + stopImmediatePropagation: 全モーダル共通の Esc ハンドラ (502行, bubbling
        // フェーズ・アプリ起動時に1回だけ登録され必ずこれより先に存在する) がモーダル自体を閉じてしまう
        // 前に、ポップオーバーだけを閉じて消費する (CI実行で実際に競合し `btn.focus()` が効かない回帰を検出・修正した)。
        window.Surface.onEsc(document, (e) => {
            if (pop.hidden) return;
            pop.hidden = true;
            btn.setAttribute('aria-expanded', 'false');
            btn.focus();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        // イシュー#756: スマホ幅のシートが開く transition の途中で押されると、滑っている途中のボタンの位置で置かれ、
        // 止まった後にボタンから離れる (実測 240px)。開き終わった時に、吹き出しが開いていれば置き直す。
        // 閉じている時・シートを閉じる transition では何もしない。
        const side = document.getElementById('art-drawer');
        if (side) side.addEventListener('transitionend', (e) => {
            if (e.target !== side || e.propertyName !== 'transform') return;
            if (pop.hidden || !side.classList.contains('is-open')) return;
            this._placeAnchoredMenu(btn, pop);
        });
    }

    _artOnDrawerShelfChange(shelfInternalId) {
        this._artDraft.sourceShelfId = shelfInternalId || null;
        this._artScheduleSave();
        this._artRenderDrawerShelfSelect();
        this._artRenderDrawer();
    }

    // #133 項目3: 引き出し側にも「どこに追加されるか」の手掛かりを出す (Nielsen #1)。
    // 本棚ブロックのうち何番目か (同名の棚から複数ブロックを作った場合も番号で区別できる)。
    // X3(イシュー#528・A-a/A-b): 入れ先は「いま選んでいるブロック」(_artActiveShelfBlockId)に固定済み
    // (2207〜2214行のブロッククリック・2076行の「本を追加」タイル・2298行の新規作成で切り替わる)。
    // ここでは固定された入れ先に「このブロックにN冊」を加えて出す(今までは冊数が無かった)。
    _artRenderDrawerTargetHint() {
        const hintEl = document.getElementById('art-drawer-target-hint');
        if (!hintEl) return;
        const esc = BookshelfEscape.escapeHtml;
        // イシュー#166: 本ブロックの「選ぶ/差し替え」待ちのときは、本棚ブロックの追加先より優先して対象を明示する。
        if (this._artPendingBookBlockId) {
            const pending = this._artFindBlock(this._artPendingBookBlockId);
            if (pending && pending.type === 'book') {
                // 本が未選択なら足す先、本が在るなら差し替わる本の題を出す (イシュー#1189)
                const book = pending.asin ? this._artBookState(pending.asin).book : null;
                const [label, name] = pending.asin ? ['差し替える本:', book ? book.title : pending.asin] : ['追加先:', '本ブロック'];
                hintEl.innerHTML = `<span class="art-drawer-target-label">${label}</span> <span class="art-drawer-target-name">${esc(name)}</span>`;
                return;
            }
        }
        const block = this._artFindBlock(this._artActiveShelfBlockId);
        if (!block || block.type !== 'shelf') {
            hintEl.innerHTML = '<span class="art-drawer-target-label">追加先:</span> <span class="art-drawer-target-name">新しい本棚ブロックを作成</span>';
            return;
        }
        const count = (block.items || []).length;
        // イシュー#530(2・案i): 全画面で1ブロックを編集している間は、元本棚名+「本棚ブロックN」の行を
        // 消し、冊数だけにする。直上の絞り込み「すべての本」ボタン(art-drawer-shelf-btn)と文字列が
        // 重複して紛らわしい(②指摘)件の解消。ブロック未選択時/本ブロック差し替え中は元本棚名を使わず
        // 混同が起きないため現状維持(上の2分岐)。
        if (this._artFsBlockId === block.id) {
            hintEl.innerHTML = `<span class="art-drawer-target-count">このブロックに${count}冊</span>`;
            return;
        }
        const shelfBlocks = (this._artDraft.blocks || []).filter(b => b.type === 'shelf');
        const orderIndex = shelfBlocks.findIndex(b => b.id === block.id);
        const shelf = this.bookshelfManager.getById(block.shelfId);
        const iconName = shelf ? (shelf.iconName || 'library') : null;
        const label = shelf ? (shelf.isSpecial ? shelf.name : this.bookshelfManager.getPathLabel(block.shelfId)) : (block.shelfId ? '削除済の本棚' : '未選択の本棚');
        hintEl.innerHTML = `<span class="art-drawer-target-label">追加先:</span>
            ${iconName ? `<span class="art-drawer-target-icon" data-icon-value="${esc(iconName)}">${window.renderIcon(iconName, { size: 12 })}</span>` : ''}
            <span class="art-drawer-target-name">${esc(label)}（本棚ブロック${orderIndex + 1}）</span>
            <span class="art-drawer-target-count">このブロックに${count}冊</span>`;
    }

    // #133 項目5: 棚選択+検索絞り込み後に実際に表示されている asin のみを対象にする
    // (783冊の "all" を検索無しで全追加しようとしても、ここでは絞り込み結果しか返らない)。
    _artDrawerFilteredAsins() {
        const shelf = this.bookshelfManager.getById(this._artResolveSourceShelfId());
        // 見える本だけ (除外した本は所属に残るが、引き出しには並べず N にも数えない・イシュー#670)
        const asins = this.shelfVisibleAsins(shelf);
        const query = this._artDrawerQuery || '';
        if (!query) return asins;
        return asins.filter(asin => {
            const { book } = this._artBookState(asin);
            const searchText = `${book ? book.title : asin} ${book ? book.authors : ''}`.toLowerCase();
            return searchText.includes(query);
        });
    }

    // ===== 本の引き出しのボトムシート化 (900px以下限定・イシュー#165・案C) =====
    // 履歴統合 (物理戻る/スワイプバックでシートを閉じる) はイシュー#170で対応した。
    // シートは publish-pages-modal というモーダルの「中」で開く入れ子構造のため、汎用の
    // _modalHistPush/_modalHistPop (_modalHistStack) で2段積むと、シートを能動的に閉じた際
    // (fromHistory:false→history.back()) に発生する popstate を汎用ハンドラ (5923行台。スタック末尾を
    // 無条件 pop する設計) が処理し、既に自分で splice 済みの次の要素 (publish-pages-modal) を誤って
    // 閉じてしまう実測バグがあった (二重 pop・#165で発見・実機のE2Eで再現確認済み)。既存21箇所の
    // 履歴統合ロジックを無変更で通すため、当時は抑制カウンタで二重popを解消した。イシュー#284 で
    // 段に深さを持たせて数え合わせる方式 (_onModalHistPopstate) に置き換え、カウンタは廃止した。
    // イシュー#168: 900px超では本の引き出しが「畳める」ようになったため、本エリアの常駐ボタン
    // (art-shelf-add/art-book-pick) から共通で呼べるよう、ここで「開く」意味に幅で分岐させる。
    // _artCloseSheet() 側は分岐させない (ビュー切替時の自動クローズ等・900px以下専用の複数箇所から
    // 呼ばれており、900px超に広げるとユーザーが畳んだ状態を意図せず上書きしてしまうため)。
    _artOpenSheet({ opener = null } = {}) {
        if (!this._artDrawerAsSheet()) { this._artSetDrawerUserCollapsed(false); return; }
        const side = document.getElementById('art-drawer');
        const scrim = document.getElementById('art-sheet-scrim');
        if (!side) return;
        // イシュー#330: 冪等化(安全策)。既に開いていれば何もしない。
        if (side.classList.contains('is-open')) return;
        side.classList.add('is-open');
        if (scrim) scrim.classList.add('is-open');
        this._surface().open('art-sheet', { close: (o) => this._artCloseSheet(o), opener, isMobile: () => this._artDrawerAsSheet(), extra: { articleId: this._artEditingId, menuBlockId: this._artActiveShelfBlockId } });
    }

    _artCloseSheet({ fromHistory = false } = {}) {
        const side = document.getElementById('art-drawer');
        if (!side || !side.classList.contains('is-open')) return;
        // イシュー#330: 「戻る」で閉じ直す時だけ閉じるtransitionを無効化する(②決裁2026-10-23)。
        if (fromHistory) this._histNoAnimOnce(side);
        side.classList.remove('is-open');
        const scrim = document.getElementById('art-sheet-scrim');
        if (scrim) scrim.classList.remove('is-open');
        this._surface().close('art-sheet', { fromHistory });
    }

    _artIsDrawerNarrow() {
        return window.viewport.isNarrow(); // 境目はjs/ui/viewport.js(900px)に一本化(イシュー#505)
    }

    // イシュー#770 (#759-1): 本の引き出しをシート (is-open＋幕＋Surface 'art-sheet') の道で開くか。
    // 900px以下は今までどおり。① artSix が on の時は PC でも同じ道で開き、CSS (#art-edit-view.is-six) が画面の真ん中に出す。
    // _artIsDrawerNarrow は幅の判定のまま残す (畳む状態の記憶等、幅で分けている所はそのまま)。
    _artDrawerAsSheet() {
        return this._artIsDrawerNarrow() || this._artSixOn();
    }

    // イシュー#770: 公開エディタ一式の切り替え (#757 の _detailShelfTreeOn と同じ型・21_UIUX方針の「承認までは前の形に戻せる」)。
    // 全員を前の形に戻す時は各 *_DEFAULT を false にする (1行)。
    // 端末ごと: localStorage 'bookshelf.flag.<名>' が '0' = 前の形・'1' = 新しい形・それ以外 = 既定。
    _artFlagOn(name, def) {
        try {
            const v = window.localStorage.getItem('bookshelf.flag.' + name);
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return def;
    }

    // イシュー#1065 artFinish (案イ): エディタを「開いたらすぐ書ける」形にし、出す前の事を「仕上げとpush」へ寄せる。
    // 閲覧の状態と［編集］［完了］を持たない (段は art-viewing の1つ・戻る1回で一覧)。案イの全部をこの1本で分ける。
    _artFinishOn() {
        const ART_FINISH_DEFAULT = true;
        return this._artFlagOn('artFinish', ART_FINISH_DEFAULT);
    }

    // artFinish: 頭の題 (読むだけ・#art-title-text) を下書きの題に揃える。題を打つ所は記事の中 (_artEditTitleInline)
    _artSyncHeadTitle() {
        const txt = document.getElementById('art-title-text');
        if (!txt) return;
        const t = (this._artDraft && this._artDraft.title) || '';
        txt.textContent = t || '無題の記事';
        txt.classList.toggle('is-empty', !t);
        if (t) txt.title = t; else txt.removeAttribute('title');
        this._artSyncNeeds();
    }

    // ① artSix: #759 の6つ (PC の引き出しを真ん中に・編集状態では出さない・ここに追加を常に・本棚の一括の段・空のブロックの案内・表のボタン)
    _artSixOn() {
        const ART_SIX_DEFAULT = true;
        return this._artFlagOn('artSix', ART_SIX_DEFAULT);
    }

    // イシュー#779 artListTools: 一覧の検索・並べ替え・絞り込み。'0' = 前の形 (検索の行を出さない・保存の順のまま)
    _artListToolsOn() {
        const ART_LIST_TOOLS_DEFAULT = true;
        return this._artFlagOn('artListTools', ART_LIST_TOOLS_DEFAULT);
    }

    // イシュー#785 artListBulk: 一覧の［選ぶ］(選んでまとめて消す)。'0' = その端末だけ［選ぶ］なし。artListTools が '0' の時は出ない
    _artListBulkOn() {
        const ART_LIST_BULK_DEFAULT = true;
        return this._artListToolsOn() && this._artFlagOn('artListBulk', ART_LIST_BULK_DEFAULT);
    }

    // ② artBookBlock: #767 (本ブロックの選ぶ・替えるボタン・引き出しの自動開閉) と本ブロックの短文メモ (#758)
    _artBookBlockOn() {
        const ART_BOOK_BLOCK_DEFAULT = true;
        return this._artFlagOn('artBookBlock', ART_BOOK_BLOCK_DEFAULT);
    }

    // ③ artLookList: #769 (記事の「見た目」の選択肢を縦一列に)
    _artLookListOn() {
        const ART_LOOK_LIST_DEFAULT = true;
        return this._artFlagOn('artLookList', ART_LOOK_LIST_DEFAULT);
    }

    // ⑤ writeEntry: 本の詳細「この本で記事を書く」・本棚の画面の角ボタン (#758・#768 の 9)
    _artWriteEntryOn() {
        const ART_WRITE_ENTRY_DEFAULT = true;
        return this._artFlagOn('writeEntry', ART_WRITE_ENTRY_DEFAULT);
    }

    // イシュー#771 ③(a)→題の初期値: 本の詳細・本棚から作った記事の題を、本の題名・本棚名で始める
    // (一覧で見分けて消しやすくするため・ハヘロ決裁 2026-11-24)。人が書き換えたらそちらを使う。公開の一覧の「新しい記事」は無題のまま
    _artEntryTitleOn() {
        const ART_ENTRY_TITLE_DEFAULT = true;
        return this._artFlagOn('artEntryTitle', ART_ENTRY_TITLE_DEFAULT);
    }

    // イシュー#771 ④(b): 保存の状態をいつも出す (送る前は「保存中…」・送れたら「✓ 保存済み 21:00」を残す・送れない時は今のエラー文)
    _artSavedStampOn() {
        const ART_SAVED_STAMP_DEFAULT = true;
        return this._artFlagOn('artSavedStamp', ART_SAVED_STAMP_DEFAULT);
    }

    // イシュー#776: 保存の失敗の出し方 (上部バーは短い状態だけ・幅が足りなければ省略・エディタが見えている間は toast を出さない)
    _artStatusFitOn() {
        const ART_STATUS_FIT_DEFAULT = true;
        return this._artFlagOn('artStatusFit', ART_STATUS_FIT_DEFAULT);
    }

    // イシュー#776: 保存の失敗の文言はここ1か所で作る (short=上部バー・long=toast と上部バーの title)
    _artSaveFailText(kind) {
        if (kind === 'remoteChanged') {
            return { short: '他の場所で更新されています',
                long: 'この記事は他の場所で更新されています。内容を確認してから、もう一度保存してください。' };
        }
        if (kind === 'auth') {
            return { short: '保存できませんでした（再ログインが必要）',
                long: 'Asayake アカウントのログインが切れました。ログインし直してください。' };
        }
        return { short: '保存できませんでした',
            long: '保存できませんでした。保存先への接続を確認してください。' };
    }

    // イシュー#778: 2台で同じ記事がぶつかった時の知らせの文言はここ1か所で作る (step2 の頁でハヘロが承認した文)。
    //   kind 'copy' (同じ段落がぶつかり、この端末の文を別の版として残した)・'auto' (自動でまとまった)
    _artMergeText(kind, { title = '' } = {}) {
        if (kind === 'copy') {
            const head = '別の端末でも、同じ段落が直されていました';
            const body = `この端末で書いた文は、別の記事「${title}」として残しました。いま開いているのはこちらです。`;
            return { head, body, long: `${head}。${body}` };
        }
        // 公開の途中で同じ段落がぶつかり、別の版ができたので公開を止めた (ハヘロ決裁 2026-12-06・案A)
        if (kind === 'publishStopped') {
            const head = '記事の送信は止めました';
            const body = '別の端末でも、同じ段落が直されていました。この端末の文は別の記事として残しています。内容を確かめてから、もう一度送信してください。';
            return { head, body, long: `${head}。${body}` };
        }
        // 別の端末で削除された記事を、この端末で直していたので残した (ハヘロ決裁 2026-12-06・案A)
        if (kind === 'deletedKept') {
            const head = '別の端末で削除されていました';
            const body = 'この記事は別の端末で削除されていました。この端末で直していたため、残しています。';
            return { head, body, long: `${head}。この端末で直していたため、${title ? `「${title}」を` : ''}残しています。` };
        }
        // 別の端末で削除された記事を開いていて、この端末に直しが無かった (記事の一覧へ戻る)
        if (kind === 'deletedGone') {
            return { head: '', body: '', long: 'この記事は別の端末で削除されました。' };
        }
        return { head: '', body: '', long: '別の端末の直しも取り込みました' };
    }

    // イシュー#778: エディタが編集する項目の写し (下書きの base)
    _artEditFields(a) {
        const o = {};
        for (const k of PublishArticleStore.EDIT_FIELDS) if (a && a[k] !== undefined) o[k] = JSON.parse(JSON.stringify(a[k]));
        return o;
    }

    // イシュー#780: 端末の下書きに書く base (_artDraftRemoteBase) を、store の「保存先に届いた中身」へ揃える。
    // 呼ぶのは下書きが store の今の記事を取り込み済みと分かる時だけ (開いた時・store へ揃え直した時・保存の後で同じだった時)。
    // 届いた中身に無い記事 (まだ届いていない新規・別の版) は今の値を持ち越す
    _artSyncDraftRemoteBase() {
        const store = this.publishArticleStore;
        const id = this._artEditingId;
        const d = id && store && typeof store.deliveredArticle === 'function' ? store.deliveredArticle(id) : null;
        if (d) this._artDraftRemoteBase = this._artEditFields(d);
    }

    // イシュー#778: いま何かを入力中か (入力欄・キャンバスの中・全画面のブロック)。入力中は下書きを外から書き換えない
    _artTyping() {
        if (this._artInlineBlockId || this._artFsBlockId) return true;
        const el = document.activeElement;
        if (!el) return false;
        const view = document.getElementById('art-edit-view');
        if (!view || !view.contains(el)) return false;
        // 記事の中は、字を打つ欄に居る時だけ。［完了］の後に戻る「…」などのボタンに居るだけで止めると、別の端末の直しが画面に出ない (イシュー#1189)
        const at = el.tagName === 'IFRAME' ? (el.contentDocument && el.contentDocument.activeElement) : el;
        return !!at && (at.tagName === 'INPUT' || at.tagName === 'TEXTAREA' || !!at.isContentEditable);
    }

    // イシュー#778: 保存 (applyEdit) の後。store の記事が下書きと同じなら base を進める。相手の変更が入って違っていたら、
    // 入力中でなければ下書きと base を store の中身へ揃え直して描き直す (入力中なら両方そのまま＝次の保存も同じ3方向で相手の文が残る)
    _artAfterApplyEdit(stored) {
        const cur = this._artEditFields(stored);
        const mine = this._artEditFields(this._artDraft);
        const M = globalThis.PublishArticleMerge;
        if (M && M.same(cur, mine)) { this._artDraftBase = cur; this._artSyncDraftRemoteBase(); return; }
        this._artResyncFromStore();
    }

    _artResyncFromStore() {
        if (!this._artEditingId || !this._artDraft || this._artTyping()) return false;
        // 保存の予約が残っている＝まだ store に渡していない字が下書きに在る。ここで置き換えると消えるので待つ。
        // 予約が発火すると3方向で合わさり、その後の _artAfterApplyEdit がもう一度ここへ来る (イシュー#1189)
        if (this._artSaveTimer) return false;
        const a = this.publishArticleStore.get(this._artEditingId);
        if (!a) return false;
        const cur = this._artEditFields(a);
        // 描き直しで、記事の中のボタンに在ったフォーカスを落とさない (同じブロックの「…」へ。つまみに居た時はつまみへ＝↑↓ を続けて押せる)
        const fr = document.activeElement;
        const at = fr && fr.id === 'art-canvas-frame' && fr.contentDocument ? fr.contentDocument.activeElement : null;
        const grip = !!at && at.classList.contains('art-cv-grip');
        const was = at && at.dataset && at.dataset.blkIdx !== undefined ? (grip ? { id: at.dataset.blkId } : (this._artDraft.blocks || [])[Number(at.dataset.blkIdx)]) : null;
        if (was && !this._artCanvasFocus) { this._artCanvasFocus = { blockId: was.id, insIndex: Number(at.dataset.blkIdx), grip }; if (grip) this._artGripFocusIdx = null; }
        this._artAbsorbIntoOpenSnap(this._artEditFields(this._artDraft), cur);
        Object.assign(this._artDraft, JSON.parse(JSON.stringify(cur)));
        this._artDraftBase = cur;
        this._artSyncDraftRemoteBase();
        const t = document.getElementById('art-title'); if (t) t.value = this._artDraft.title || '';
        this._artSyncHeadTitle();
        this._artRenderTags();
        this._artRenderTagSheet(); // 開いているタグの面も、届いた中身の数と上限で描き直す (開いていなければ何もしない・イシュー#1210)
        this._artRenderBlocks();
        this._artSaveDraftToLocalStorage();
        return true;
    }

    // 別の版ができた時、下書きの題が、送った題 (別の版の題から「（別の版 …）」を外した物) とも、最後に store とそろえた題とも
    // 違うか＝送った後に続きを打ったか (イシュー#1189)
    _artTitleTypedSince(copyTitle) {
        const mine = this._artDraft.title || '無題の記事';
        const sent = String(copyTitle || '').replace(/（別の版[^（）]*）$/, '');
        return mine !== sent && mine !== ((this._artDraftBase || {}).title || '無題の記事');
    }

    // イシュー#778: store が合わせた (送信のぶつかり・読み直し) 知らせ。開いている記事に別の版ができたら、エディタは別の版
    // (この端末の文の方) へ移る。画面の文は変えない・base は移る前のまま持ち越す (次の保存で相手のぶつからなかった直しが入る)
    _artOnStoreMerge(info) {
        if (!info) return;
        // 公開の途中の印: 公開しようとしている記事を元に別の版ができたら記録する (送信が畳まれて合わせが何回起きても拾う)
        const watch = this._artPublishWatch;
        if (watch) for (const c of (info.copies || [])) if (watch.has(c.from) && !watch.get(c.from)) watch.set(c.from, c.to);
        const store = this.publishArticleStore;
        const id = this._artEditingId;
        const copy = id ? (info.copies || []).find((c) => c.from === id) : null;
        if (copy) {
            const ca = store.get(copy.to);
            const oldId = id;
            this._artEditingId = copy.to;
            if (this._artDraft) {
                this._artDraft.id = copy.to;
                this._artDraft.slug = ca ? ca.slug : this._artDraft.slug;
                this._artDraft.published = false;
                // 題は別の版の題 (「〇〇（別の版 M/D H:MM）」) にする。base の題は元のまま＝次の保存で題がぶつからない。
                // 題を打っている間と、送った後に題の続きを打っていた時は触らない (打った題が次の保存で題になる・イシュー#1189)
                const tIn = document.getElementById('art-title');
                if (ca && this._artOpenSnap) this._artOpenSnap.title = ca.title; // 別の版の題は「この記事を開いた時点に戻す」でも残す
                if (ca && this._artInlineBlockId !== '__title' && !(tIn && document.activeElement === tIn) && !this._artTitleTypedSince(ca.title)) {
                    this._artDraft.title = ca.title;
                    if (tIn) tIn.value = ca.title || '';
                    this._artSyncHeadTitle();
                    if (!this._artTyping()) this._artRenderBlocks();
                }
            }
            // イシュー#780: 下書きに書く base (_artDraftRemoteBase) も移る前のまま持ち越す (別の版はまだ保存先に無い。届いた後の
            // 最初の揃え直し _artSyncDraftRemoteBase で別の版の届いた中身へ進む)
            // 端末の下書きの鍵を移す (旧 id を消し、新 id で書く。届く前にタブが落ちても #599 の作り直しで拾える)
            try { localStorage.removeItem(this._artLocalDraftKey(oldId)); } catch (_) { /* no-op */ }
            this._artSessionDraftIds().delete(oldId);
            this._artNewUnsentIds().add(copy.to);
            this._artSaveDraftToLocalStorage();
            // URL は置き換え (履歴は積まない・← の行き先は変えない)
            if (location.hash === '#/publish/' + oldId) {
                try { history.replaceState(history.state, '', '#/publish/' + copy.to); } catch (_) { /* no-op */ }
            }
            this._artRefreshPublishBadge();
            const text = this._artMergeText('copy', { title: ca ? ca.title : '' });
            this._artMergeShowNotice(text, oldId);
            if (!this._artEditorVisible()) toast(text.long, { type: 'warn' });
        } else if ((info.copies || []).length) {
            // 開いていない記事に別の版ができた (一覧の印で分かる・知らせは toast だけ)
            const c = info.copies[0];
            const ca = store.get(c.to);
            toast(this._artMergeText('copy', { title: ca ? ca.title : '' }).long, { type: 'warn' });
        } else if ((info.changedIds || []).length) {
            if (id && info.changedIds.includes(id)) this._artResyncFromStore();
            toast(this._artMergeText('auto').long);
        }
        // 別の端末で削除された記事を、この端末で直していたので残した (合わせの決まり)。開いている記事なら箱、そうでなければ toast
        for (const n of (info.notes || [])) {
            if (!n || n.kind !== 'keptLocalEdit' || !n.articleId) continue;
            this._artShowDeletedKept(n.articleId);
        }
        const lv = document.getElementById('art-list-view');
        if (lv && !lv.hidden) this._artRenderList();
    }

    // 別の端末で削除された記事を残した知らせ (［削除する］［閉じる］)。開いていない記事は toast だけ
    _artShowDeletedKept(articleId) {
        const a = this.publishArticleStore.get(articleId);
        if (this._artEditingId === articleId && this._artEditorVisible()) {
            this._artMergeShowNotice(this._artMergeText('deletedKept'), articleId, { mode: 'deleted' });
        } else {
            toast(this._artMergeText('deletedKept', { title: a ? a.title : '' }).long, { type: 'warn' });
        }
    }

    // 公開の途中の印を立てる/下ろす。下ろす時に、その間にできた別の版の id (無ければ null) を返す
    _artPublishWatchStart(id) {
        if (!this._artPublishWatch) this._artPublishWatch = new Map();
        if (!this._artPublishWatch.has(id)) this._artPublishWatch.set(id, null);
    }

    _artPublishWatchEnd(id) {
        const m = this._artPublishWatch;
        if (!m || !m.has(id)) return null;
        const to = m.get(id);
        m.delete(id);
        return to;
    }

    // 公開の途中で別の版ができて公開を止めた時の後始末と知らせ。書き出しは呼ばない・成功の知らせも出さない。
    // quiet (まとめて公開) の時は1件ごとの知らせを出さず、まとめての側が止めた本数を最後に出す
    _artPublishStopped(origId, copyTo, { quiet = false } = {}) {
        if (this._artEditingId === origId || this._artEditingId === copyTo) {
            if (this._artDraft) this._artDraft.published = this._artEditingId === origId ? !!(this.publishArticleStore.get(origId) || {}).published : false;
            this._artRefreshPublishBadge();
        }
        this._artClosePublishPanel();
        const lv = document.getElementById('art-list-view');
        if (lv && !lv.hidden) this._artRenderList();
        if (quiet) { if (this._artBulkStoppedIds) this._artBulkStoppedIds.add(String(origId)); return; }
        const text = this._artMergeText('publishStopped');
        if (this._artEditorVisible() && this._artEditingId === copyTo) this._artMergeShowNotice(text, origId);
        else toast(text.long, { type: 'warn' });
    }

    // イシュー#778: 上部バーの下の知らせ (閉じるまで消えない・［元の記事を開く］［閉じる］)
    //   mode 'deleted' (別の端末で削除されていた記事を残した) の時は［削除する］［閉じる］
    _artMergeShowNotice(text, origId, { mode = 'copy' } = {}) {
        const el = document.getElementById('art-merge-notice');
        if (!el) return;
        el.querySelector('.art-merge-notice-head').textContent = text.head;
        el.querySelector('.art-merge-notice-body').textContent = text.body;
        el.dataset.origId = origId;
        el.dataset.mode = mode;
        const open = document.getElementById('art-merge-open-orig'); if (open) open.hidden = mode === 'deleted';
        const del = document.getElementById('art-merge-delete'); if (del) del.hidden = mode !== 'deleted';
        el.hidden = false;
    }

    _artMergeHideNotice() {
        const el = document.getElementById('art-merge-notice');
        if (el) { el.hidden = true; delete el.dataset.origId; delete el.dataset.mode; }
    }

    // イシュー#776: 記事エディタ (上部バー) が今見えているか
    _artEditorVisible() {
        const view = document.getElementById('art-edit-view');
        return !!(view && !view.hidden && view.getClientRects().length > 0);
    }

    // イシュー#771 ④: 「✓ 保存済み HH:MM」(端末の時刻・24時間)
    _artSavedStampText(ms) {
        const d = new Date(ms || Date.now());
        return `✓ 保存済み ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    }

    // イシュー#771 ③: 入口から作った記事の題の初期値を入れる (題がまだ空の時だけ)
    _artApplyEntryTitle(title) {
        if (!this._artEntryTitleOn() || !this._artDraft || this._artDraft.title) return;
        const t = String(title || '').trim();
        if (!t) return;
        this._artDraft.title = t;
        const el = document.getElementById('art-title');
        if (el) el.value = t;
        this._artSyncHeadTitle();
    }

    // ⑤ writeEntry: 新しい記事を開いて編集の状態にする (本の詳細と本棚の画面の入口で共通)。
    // 公開の一覧を開くのは左ナビの「公開」(#sidebar-publish) と同じ道 (#760: 設定等の面を閉じてから開く)。
    // srcKey があれば記事の元の本棚にする (すべての本は除く・_artOnDrawerShelfChange と同じ欄)。
    async _artStartNewArticle(srcKey) {
        if (typeof this._closePageFacesForNav === 'function') this._closePageFacesForNav();
        await this.openPublishPagesModal();
        // イシュー#771 ②: 入口 (公開の一覧を開く前にいた画面＝本の詳細 #book/・本棚) を控える。_artOpenEditor が消すので後で入れる
        const entryRoute = this._artEntryReturnOn() ? this._artPublishReturnRoute : null;
        this._artOpenEditor(null);
        this._artEntryRoute = entryRoute || null;
        if (this._artMode !== 'edit') this._artSetMode('edit');
        const src = srcKey ? this.bookshelfManager.getById(srcKey) : null;
        if (src && !src.isSpecial) this._artDraft.sourceShelfId = src.internalId || src.id;
        return !!this._artDraft;
    }

    // 本棚の画面が出ている時の、その本棚の key (すべての本・本棚の画面でない時は null)
    _artShelfViewKey() {
        const v = document.getElementById('view-bookshelf');
        if (!v || !v.getClientRects().length || getComputedStyle(v).display === 'none') return null;
        const id = this.currentBookshelf;
        const s = id ? (this.bookshelfManager.getBySlug?.(id) || this.bookshelfManager.getById(id)) : null;
        return s && !s.isSpecial ? (s.internalId || s.id) : null;
    }

    // イシュー#908 (ADR-210 案A＋C): 記事を書く入口 (本の詳細「この本で記事を書く」・本棚の「…」の「この本棚の記事を作成」) の開く途中。
    // 上げ下げはここだけ。見た目は _artApplyStartBusy の1か所で当てる (描き直された入口にも当たるよう、描く所からも呼ぶ)
    _artSetStartBusy(on) {
        this._artStartBusy = !!on;
        this._artApplyStartBusy();
    }
    // 開く途中は押せない見た目 (aria-disabled＋aria-busy・どちらも字を替える)。終わったら元に戻す。
    // disabled にしない (<a href="#"> に効かない・押下を届けて知らせを出す・フォーカスを落とさない)
    _artApplyStartBusy() {
        const busy = !!this._artStartBusy;
        const set = (el) => {
            if (busy) { el.setAttribute('aria-disabled', 'true'); el.setAttribute('aria-busy', 'true'); }
            else { el.removeAttribute('aria-disabled'); el.removeAttribute('aria-busy'); }
        };
        document.querySelectorAll('.bd-write-article').forEach(a => {
            set(a);
            const lbl = a.querySelector('.bd-write-lbl');
            if (lbl) lbl.textContent = busy ? ART_START_BUSY_LABEL : 'この本で記事を書く';
        });
        const row = document.querySelector('#shelf-more-menu [data-act="write"]');
        if (row) { set(row); row.querySelector(':scope > span:last-child').textContent = busy ? ART_START_BUSY_LABEL : 'この本棚の記事を作成'; }
    }
    // 開く途中に届いた押下は捨てずに知らせる (「もう一度押して」と書かない＝1回目の記事がこのあと開くので、押し直すと2本になる)
    _artStartRefuse() {
        if (!this._artStartBusy) return false;
        toast('記事を開いています。', { type: 'warn' });
        return true;
    }
    // ⑤ 本の詳細「この本で記事を書く」(#758・entry.js と同じ結果): 本ブロック1つ (show は全部 false) の新しい記事。
    // 本棚の画面から開いた詳細なら、その本棚を記事の元の本棚にする
    async _artStartFromBook(asin) {
        if (!asin) return;
        if (this._artStartRefuse()) return;
        this._artSetStartBusy(true);
        try {
            const srcKey = this._artShelfViewKey();
            if (!(await this._artStartNewArticle(srcKey))) return;
            this._artDraft.blocks = [{ id: PublishArticleStore._newId('blk'), type: 'book', asin, show: { shortMemo: false, longMemo: false, rating: false } }];
            const { book } = this._artBookState(asin);
            this._artApplyEntryTitle(book && book.title);
            this._artRenderBlocks();
            this._artRenderDrawer();
            this._artScheduleSave();
        } finally { this._artSetStartBusy(false); }
    }

    // ⑤ 本棚の画面の「…」の「この本棚の記事を作成」(#768 の 9・#1129・shelf754 と同じ結果): その本棚の本を全部入れた本棚ブロック1つ。
    // 50冊を超える時は、記事を作る前に引き出しと同じ箱で確かめる (キャンセル＝記事を作らない)。本は、本棚の画面で
    // 見えている並び順で入れる (イシュー#1189)。引き出しがシートなら閉じる
    async _artStartFromShelf(key) {
        if (!key) return;
        if (this._artStartRefuse()) return;
        const shelf = this.bookshelfManager.getById(key);
        const asins = this.shelfVisibleAsinsInViewOrder(shelf);
        if (!(await this._artConfirmAddMany(asins.length, 'この本棚'))) return; // 検索・絞り込みで狭めていても本棚の全部が入る＝「表示中」とは言わない
        this._artSetStartBusy(true);
        try {
            if (!(await this._artStartNewArticle(key))) return;
            this._artApplyEntryTitle(shelf && shelf.name);
            this._artClearDrawerSearch();
            this._artInsertBlock('shelf', 0);
            this._artAddBooksToShelf(asins);
            if (this._artDrawerAsSheet()) this._artCloseSheet();
        } finally { this._artSetStartBusy(false); }
    }

    // 切り替えの class を編集画面に付ける (CSS はこの class の時だけ効く)。モードを替える所から呼ぶ。
    _artApplyFlagClasses() {
        const view = document.getElementById('art-edit-view');
        if (view) view.classList.toggle('is-six', this._artSixOn());
        // artFinish: 頭は ← ・題 (読むだけ)・状態・［仕上げとpush］・⋯ (出し分けは css #art-edit-view.is-finish)
        const fin = this._artFinishOn();
        if (view) view.classList.toggle('is-finish', fin);
        const pub = document.getElementById('art-publish-header');
        if (pub) {
            const label = fin ? '仕上げと送信' : '送信';
            const lbl = pub.querySelector('.art-hd-lbl');
            if (lbl && lbl.textContent !== label) lbl.textContent = label;
            pub.title = label;
            pub.setAttribute('aria-label', label);
        }
        this._artSyncHeadTitle();
        // artFinish: push のパネルを「仕上げとpush」の面にする。見た目・タグの口 (id はそのまま) と見た目のシートを面の中へ移す
        const pm = document.getElementById('art-publish-modal');
        if (pm) {
            pm.classList.toggle('is-finish', fin);
            if (fin && !pm.dataset.finMoved) {
                pm.dataset.finMoved = '1';
                const mv = (id, to) => { const el = document.getElementById(id); const host = document.getElementById(to); if (el && host) host.appendChild(el); };
                mv('art-look-btn', 'art-fin-look-slot');
                mv('art-tag-row-wrap', 'art-fin-tag-slot');
                mv('art-pub-target', 'art-fin-target-slot');
                mv('art-pub-ad', 'art-ad-slot');
                // 見た目の口も、ほかの3つと同じ1行 (アイコン・名前・今の値・›) にする
                const look = document.getElementById('art-look-btn');
                if (look) {
                    look.className = 'art-tag-row art-edit-only';
                    look.innerHTML = '<span class="h-icon" data-icon="palette" data-icon-size="16"></span><span class="art-tag-row-lbl">見た目</span><span id="art-fin-look-val" class="art-tag-row-val"></span><span class="h-icon" data-icon="chevron-right" data-icon-size="16"></span>';
                    look.removeAttribute('aria-label');
                    look.setAttribute('aria-haspopup', 'dialog');
                }
                // 並びは 頭 → (push の後) 記事の URL → 足りない物 → 出る姿 → 4行 → push。← は頭の行の中に置いて題と中央をそろえる
                const body = pm.querySelector('.art-pub-body');
                const head = pm.querySelector('.modal-header');
                const el = (id) => document.getElementById(id);
                if (body) body.prepend(el('art-pub-done'), el('art-pub-check'));
                if (head) { head.prepend(el('art-pub-close')); head.append(el('art-fin-note')); }
                const sheet = document.getElementById('art-look-sheet');
                if (sheet) pm.appendChild(sheet);
                const close = document.getElementById('art-pub-close');
                if (close) { close.innerHTML = '<span class="h-icon" data-icon="arrow-left" data-icon-size="18"></span>'; close.setAttribute('aria-label', '戻る'); close.title = '戻る'; }
                const w = (id, v) => { const el = document.getElementById(id); if (el) el.addEventListener('click', () => this._artFinSetView(v)); };
                w('art-fin-w-sp', 'sp'); w('art-fin-w-pc', 'pc'); w('art-fin-w-ogp', 'ogp');
                // ［PC幅］は 900px 以下では出さない (css)。PC幅のまま狭くなったら、スマホ幅へ戻す (イシュー#1210)
                window.viewport.onChange(() => {
                    const box = document.getElementById('art-fin-pv-box');
                    if (window.viewport.isNarrow() && box && box.classList.contains('is-pc')) this._artFinSetView('sp');
                });
                const retry = document.getElementById('art-fin-pv-retry');
                if (retry) retry.addEventListener('click', () => this._artRenderFinPreview());
                if (typeof window.applyIcons === 'function') window.applyIcons(pm);
            }
        }
    }

    // ===== 「仕上げとpush」の面 (イシュー#1065 artFinish) =====
    _artFinOn_inFace(el) { return !!(el && el.closest('#art-publish-modal')); }

    _artFinOpen() {
        const m = document.getElementById('art-publish-modal');
        return !!(m && m.classList.contains('is-finish') && m.classList.contains('show'));
    }

    // 出る姿。エディタのキャンバスと同じ口 (generator.build) で組み、編集用の印 (markBlocks) を付けない
    async _artRenderFinPreview() {
        const frame = document.getElementById('art-fin-frame');
        if (!frame || !this._artDraft || !this.publishArticleGenerator || !this._artFinOpen()) return;
        const gen = (this._artFinGen || 0) + 1;
        this._artFinGen = gen;
        this._artRenderFinOgp();
        const tempArticle = { ...this._artDraft, id: this._artDraft.id || '_preview', slug: 'preview', publicId: 'preview' };
        let html = '';
        // 組めなかった・止まった時は、空のままにせず［再試行］を出す (前のプレビューの窓と同じ道)
        const stall = document.getElementById('art-fin-pv-stall');
        const showStall = (on) => { if (stall && gen === this._artFinGen) stall.hidden = !on; };
        // 1秒を超えた時だけ「出る姿を作成中」(イシュー#1210)。続けて替えた時は、前の回で出した字を消さずに引き継ぐ
        const busy = document.getElementById('art-fin-pv-busy');
        const showBusy = (on) => { if (busy && gen === this._artFinGen) busy.hidden = !on; };
        showStall(false);
        const busyTimer = setTimeout(() => showBusy(true), ART_FIN_BUSY_MS);
        const timer = setTimeout(() => { clearTimeout(busyTimer); showBusy(false); showStall(true); }, this._artPreviewStallMs || ART_PREVIEW_STALL_MS);
        try {
            const result = await this.publishArticleGenerator.build([tempArticle], { state: this._artBuildPreviewState(), adNoticeAs: this._artAdNoticeAs() });
            const file = result.files.find(f => f.path === 'preview/index.html');
            html = file ? file.content : `<p style="padding:1rem;font-family:sans-serif">記事を表示できませんでした。<br>${BookshelfEscape.escapeHtml((result.errors || []).join(' / '))}</p>`;
        } catch (e) {
            console.warn('[art-fin] build failed:', e);
            showStall(true);
            return;
        } finally {
            clearTimeout(timer);
            clearTimeout(busyTimer);
            showBusy(false);
        }
        if (gen !== this._artFinGen) return;
        showStall(false);
        const y = frame.contentWindow.scrollY; // 見ている所を保つ (見た目を替えて見比べる間に頭へ飛ばない)
        const doc = frame.contentDocument; // 同じ枠の中身だけを書き換える (srcdoc の入れ直しは履歴に積まれる・イシュー#284)
        doc.open(); doc.write(html); doc.close();
        const look = document.getElementById('art-look-sheet');
        if (look && !look.hidden) this._artFinScrollToBook(); // 見た目を選ぶ間は、替えるたびに1冊目の表紙へ
        else if (y) frame.contentWindow.scrollTo(0, y);
        const th = PublishArticleStore.normalizeTheme(this._artDraft.theme);
        frame.dataset.look = `${th.layout}/${th.color}`;
    }

    _artFinScrollTop() {
        const frame = document.getElementById('art-fin-frame');
        if (frame && frame.contentWindow) frame.contentWindow.scrollTo(0, 0);
    }

    // 出る姿を、1冊目の表紙の上16の所まで送る (本が無ければ一番上)。見た目の面を開いた時と替えた時 (イシュー#1210)
    _artFinScrollToBook() {
        const frame = document.getElementById('art-fin-frame');
        const win = frame && frame.contentWindow;
        if (!win) return;
        const cover = frame.contentDocument.querySelector('.bk-cover');
        win.scrollTo(0, cover ? Math.max(0, cover.getBoundingClientRect().top + win.scrollY - 16) : 0);
    }

    // 見た目の行の今の値 (「表紙を大きく・深緑・白地」)
    _artRenderLookRow() {
        const val = document.getElementById('art-fin-look-val');
        if (!val || !this._artDraft) return;
        const th = PublishArticleStore.normalizeTheme(this._artDraft.theme);
        const name = (kind) => { const it = this._artThemeItems(kind).find((x) => x.id === th[kind]); return it ? it.label : ''; };
        val.textContent = [name('layout'), name('color')].filter(Boolean).join('・');
    }

    // 広告の行の今の値。無料プランで外せない事は、開かなくても行で読めるようにする
    _artRenderAdRow(ctx) {
        const val = document.getElementById('art-fin-ad-val');
        if (!val) return;
        const eff = this._artEffectiveAdTag(ctx);
        if (eff === 'operator') val.textContent = '運営の広告つき（無料では外せません）';
        else if (eff === 'own') val.textContent = `自分の ID（${ctx.ownTag}）`;
        else if (eff === 'unset') val.textContent = 'ID は未登録（「広告」の表示あり）';
        else val.textContent = ctx.target === 'github' ? '付けない（運営の広告も付きません）' : '付けない';
    }

    // 出る姿の見方: 'sp' スマホ幅・'pc' PC幅・'ogp' 共有画像
    _artFinSetView(v) {
        const box = document.getElementById('art-fin-pv-box');
        if (!box) return;
        box.classList.toggle('is-pc', v === 'pc');
        box.classList.toggle('is-ogp', v === 'ogp');
        for (const k of ['sp', 'pc', 'ogp']) {
            const b = document.getElementById(`art-fin-w-${k}`);
            if (b) b.setAttribute('aria-pressed', k === v ? 'true' : 'false');
        }
        box.scrollTop = 0;
        this._artRenderFinOgp();
    }

    _artFinOgpOn() { const box = document.getElementById('art-fin-pv-box'); return !!(box && box.classList.contains('is-ogp')); }

    // 共有画像 (リンクを貼った時に出る絵)。一覧の絵・push の og.png と同じ口 (_artOgpArgs → ogpArgs) と同じ控えで作る＝push した時と同じ絵
    async _artRenderFinOgp() {
        const img = document.getElementById('art-fin-ogp-img');
        const msg = document.getElementById('art-fin-ogp-msg');
        const cache = this._artOgpCache();
        if (!img || !msg || !this._artDraft || !this._artFinOpen() || !this._artFinOgpOn()) return;
        const gen = (this._artFinOgpGen || 0) + 1;
        this._artFinOgpGen = gen;
        try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) { /* no-op */ }
        let r = null;
        // 控えは同じ記事の作りかけを1本に畳む＝前の設定の絵が返ることがある。今の設定の hash になるまで作る
        for (let i = 0; i < 3; i++) {
            if (gen !== this._artFinOgpGen || !this._artDraft) return;
            const a = { ...this._artDraft };
            const g = cache && this._artOgpArgs(a);
            if (!g) break;
            try { r = await cache.ensure(g.article, g.theme, g.opts); } catch (_) { r = null; }
            if (!r || !r.ok || r.hash === this._artOgpHashOf(a)) break;
        }
        if (gen !== this._artFinOgpGen) return;
        const ok = !!(r && r.ok);
        if (ok && img.dataset.hash !== r.hash) {
            if (this._artFinOgpUrl) URL.revokeObjectURL(this._artFinOgpUrl);
            this._artFinOgpUrl = URL.createObjectURL(r.png instanceof Blob ? r.png : new Blob([r.bytes || r.png], { type: 'image/png' }));
            img.src = this._artFinOgpUrl;
            img.dataset.hash = r.hash;
        }
        const mark = this._artPushTarget() === 'hub' ? 'Asayake Reads' : PublishArticleGenerator.shareImageName((this.userData || {}).settings || {});
        img.alt = `共有画像（右下は「${mark}」）`;
        img.hidden = !ok;
        msg.textContent = ok ? 'リンクを SNS などに貼った時に出る絵です。' : 'この端末では作れません。共有画像なしで送信します。';
    }

    // 足りない物の行を押した時の直す所。題・本はエディタへ戻る、タグはその場で選ぶ
    _artFinFix(key) {
        if (key === 'tags') { this._artOpenTagSheet(); return; }
        if (key === 'repo') { this._artOpenTargetSheet({ focusRepo: true }); return; }
        if (key === 'username') { this._openSettingsModal('account-section'); return; } // 面を閉じて段を引き継ぐのは _openSettingsModal の側
        this._artClosePublishPanel();
    }

    // 900px超限定のユーザー操作による畳み (イシュー#168)。棚が空のとき自動で隠す
    // .art-drawer-collapsed (_artRenderDrawer 内) とは別クラス・別状態で管理する
    // (自動判定とユーザー操作を混ぜると、畳みを開いたつもりでも棚が空だと隠れたままになる等の
    // 事故を招くため、意図的に分離した設計・step1 で承認済み)。
    _artSetDrawerUserCollapsed(collapsed) {
        this._artDrawerUserCollapsed = !!collapsed;
        try { localStorage.setItem(ART_DRAWER_COLLAPSE_KEY, this._artDrawerUserCollapsed ? '1' : '0'); } catch (_) { /* noop */ }
        const wrap = document.querySelector('.art-wrap');
        if (wrap) wrap.classList.toggle('art-drawer-user-collapsed', this._artDrawerUserCollapsed);
    }

    _artToggleDrawerCollapsed() {
        this._artSetDrawerUserCollapsed(!this._artDrawerUserCollapsed);
    }

    _artRenderDrawer() {
        const wrap = document.querySelector('.art-wrap');
        const listHost = document.getElementById('art-drawer-list');
        const badgeEl = document.getElementById('art-drawer-badge');
        const addAllBtn = document.getElementById('art-drawer-add-all');
        if (!listHost) return;
        // イシュー#168: ユーザー操作の畳み (art-drawer-user-collapsed) を毎回の再描画で反映する。
        // 棚が空のときの自動 art-drawer-collapsed (この直後) とは別クラスなので独立して付け外しできる。
        if (wrap) wrap.classList.toggle('art-drawer-user-collapsed', !!this._artDrawerUserCollapsed);
        this._artPlaceLookSheet(); // ③ 引き出しの開閉で見た目の縦一列の置き場が変わる
        this._artRenderDrawerTargetHint();
        const shelf = this.bookshelfManager.getById(this._artResolveSourceShelfId());
        // 見える本だけ (除外した本は所属に残るが、引き出しには並べず N にも数えない・イシュー#670)
        const asins = this.shelfVisibleAsins(shelf);
        if (!asins.length) {
            if (wrap) wrap.classList.add('art-drawer-collapsed');
            listHost.innerHTML = '';
            if (badgeEl) badgeEl.hidden = true;
            if (addAllBtn) addAllBtn.hidden = true;
            return;
        }
        if (wrap) wrap.classList.remove('art-drawer-collapsed');
        const usedAsins = this._artUsedAsins();
        const addedToTarget = this._artDrawerAddedToTargetAsins(); // K (イシュー#276)
        const esc = BookshelfEscape.escapeHtml;
        // X3(イシュー#528・②判断4): 「新着N」バッジは、NEWバッジ撤去(#430)の一部として外す。
        // #art-drawer-badge自体は常に隠す(HTML側の要素は残すが、JSからは出さない)。
        if (badgeEl) badgeEl.hidden = true;
        const filteredAsins = this._artDrawerFilteredAsins();
        if (!filteredAsins.length) {
            // 検索で0件の時だけ、検索の字を消すボタンを出す (イシュー#1189)
            listHost.innerHTML = `<div class="art-drawer-empty"><p>条件に合う本がありません</p>${this._artDrawerQuery ? '<button type="button" id="art-drawer-clear" class="btn btn-secondary btn-small">検索の字を消す</button>' : ''}</div>`;
            document.getElementById('art-drawer-clear')?.addEventListener('click', () => {
                const search = this._artClearDrawerSearch();
                this._artRenderDrawer();
                if (search) search.focus();
            });
            if (addAllBtn) addAllBtn.hidden = true;
            return;
        }
        if (addAllBtn) {
            // ② artBookBlock (#767): 本ブロックが対象の時は1冊なので「表示中のN冊を追加」を出さない
            addAllBtn.hidden = !!(this._artPendingBookBlockId && this._artBookBlockOn());
            addAllBtn.textContent = `表示中の${filteredAsins.length}冊を追加`;
        }
        // X3(イシュー#528・U6統合): 1件の中身はBookList.drawerItemInnerHtmlへ寄せた(#430のNEWバッジ撤去を反映)。
        // 外側のdiv・data-asin・titleとクリックハンドラの結線はここに残す。
        listHost.innerHTML = filteredAsins.map(asin => {
            const st = this._artBookState(asin);
            const book = st.book || { asin, title: asin };
            // K (イシュー#276): 追加先のブロックに既に入っている本は「追加済み」を出す。
            // 同じ本を複数回配置する多重配置 (ADR-058 §11.1) は既存仕様のため、印を付けるだけでクリックは禁じない。
            const inTarget = addedToTarget.has(asin);
            // X3(イシュー#528・A-b): 入れ先ブロックに限らず、記事のどこかに既に入っている本すべてに印を付ける。
            const inArticle = usedAsins.has(asin);
            const inner = window.BookList.drawerItemInnerHtml(book, { inTarget, inArticle });
            const cls = inTarget ? ' is-added' : (inArticle ? ' is-used' : '');
            return `<div class="art-drawer-item${cls}" data-asin="${esc(asin)}" title="${inTarget ? 'クリックでもう一度追加' : 'クリックで記事に追加'}">${inner}${st.excluded ? this._artExcludedMark() : ''}</div>`;
        }).join('');
        listHost.querySelectorAll('.art-drawer-item').forEach(el => {
            el.addEventListener('click', () => this._artOnDrawerBookClick(el.dataset.asin));
        });
        if (typeof window.applyIcons === 'function') window.applyIcons(listHost);
    }

    // K (イシュー#276): 現在の追加先ブロック (_artActiveShelfBlockId の本棚ブロック / _artPendingBookBlockId
    // の本ブロック) に既に入っている asin の集合。追加先がまだ無い (新規本棚ブロックを作る) ときは空集合。
    _artDrawerAddedToTargetAsins() {
        if (this._artPendingBookBlockId) {
            const pending = this._artFindBlock(this._artPendingBookBlockId);
            return new Set(pending && pending.type === 'book' && pending.asin ? [pending.asin] : []);
        }
        const block = this._artFindBlock(this._artActiveShelfBlockId);
        if (block && block.type === 'shelf') return new Set((block.items || []).map(it => it.asin));
        return new Set();
    }

    // ART_ADD_CONFIRM_OVER 冊を超える時だけ、冊数を出して確かめる (783冊の "all" 誤爆防止)。引き出しのまとめて追加と、
    // 本棚からの記事の作成 (イシュー#1189) が同じ線・同じ文で聞く。入れてよければ true
    async _artConfirmAddMany(count, from = '表示中') {
        if (count <= ART_ADD_CONFIRM_OVER) return true;
        return !!(await confirmDialog({
            title: 'まとめて追加',
            message: `${from}の${count}冊をまとめて追加します。よろしいですか？`,
            okLabel: '追加する'
        }));
    }

    // 引き出しの検索の字を空にする (描き直しは呼ぶ側)。返り値は検索の欄
    _artClearDrawerSearch() {
        const search = document.getElementById('art-drawer-search');
        if (search) search.value = '';
        this._artDrawerQuery = '';
        return search;
    }

    // 対象は _artDrawerFilteredAsins() = 棚選択+検索絞り込み後に表示中の本のみ。
    async _artOnDrawerAddAllClick() {
        const asins = this._artDrawerFilteredAsins();
        if (!asins.length) return;
        if (!(await this._artConfirmAddMany(asins.length))) return;
        this._artAddBooksToShelf(asins);
        // X3(イシュー#529・A-c): 本棚ブロックへの追加は「完了」を押すまで引き出しを閉じない。
        // 旧イシュー#165の自動クローズ(900px以下)はここで廃止する(単発クリック追加は元々閉じない経路のまま)。
    }

    // ② artBookBlock (#767): 全画面「本を編集」の本ブロック。off・全画面でない・本でない時は null
    _artFsBookBlock() {
        if (!this._artFsBlockId || !this._artBookBlockOn()) return null;
        const ev = document.getElementById('art-edit-view');
        if (!ev || ev.dataset.artMode !== 'form') return null;
        const b = this._artFindBlock(this._artFsBlockId);
        return b && b.type === 'book' ? b : null;
    }

    _artOnDrawerBookClick(asin) {
        // ② artBookBlock (#767-d): 全画面の本ブロックの間は、押した本をいつもそのブロックへ差し替える (本棚ブロックを作らない)
        const fsBook = this._artFsBookBlock();
        if (fsBook) this._artPendingBookBlockId = fsBook.id;
        if (this._artPendingBookBlockId) {
            const block = this._artFindBlock(this._artPendingBookBlockId);
            this._artPendingBookBlockId = null;
            if (block && block.type === 'book') {
                block.asin = asin;
                // ② (#767-d): 全画面の間は引き出しの対象をこのブロックのままにする (PC の右の列で2冊目を押しても差し替え)
                if (fsBook) this._artPendingBookBlockId = fsBook.id;
                this._artRenderBlocks();
                this._artRenderDrawer();
                this._artScheduleSave();
                // イシュー#165: 本単体ブロックは1冊選べば操作完結。900px以下ではシートを開いたままにすると
                // スクリムが本文を覆い続け「選んだら画面が触れなくなる」体験になるため自動で閉じる
                // (900px超・シート未オープン時は _artCloseSheet が no-op なので無害)。
                this._artCloseSheet();
                return;
            }
        }
        this._artAddBookToShelf(asin);
    }

    _artAddBookToShelf(asin) {
        this._artAddBooksToShelf([asin]);
    }

    // #133 項目5: まとめて追加も1冊クリックと同じ追加先解決経路 (_artActiveShelfBlockId) を通す。
    _artAddBooksToShelf(asins) {
        if (!asins.length) return;
        let block = this._artFindBlock(this._artActiveShelfBlockId);
        if (!block || block.type !== 'shelf') {
            // イシュー#155: _artInsertBlock と同じ理由で _artResolveSourceShelfId() を通す。
            block = { id: PublishArticleStore._newId('blk'), type: 'shelf', shelfId: this._artResolveSourceShelfId(), items: [] };
            if (!this._artDraft.blocks) this._artDraft.blocks = [];
            this._artDraft.blocks.push(block);
            this._artActiveShelfBlockId = block.id;
        }
        block.items = block.items || [];
        let order = block.items.length;
        asins.forEach(asin => {
            block.items.push({ id: PublishArticleStore._newId('pl'), blockId: block.id, asin, order: order++, show: { shortMemo: false, rating: false }, addedAt: Date.now() });
        });
        this._artRenderBlocks();
        this._artRenderDrawer();
        this._artScheduleSave();
    }

    // ===== 保存 (autosave, debounce) / 公開 =====

    _artScheduleSave() {
        this._artSetSaveStatus(this._artSavedStampOn() ? '保存中…' : '編集中…');
        if (this._artSaveTimer) clearTimeout(this._artSaveTimer);
        this._artSaveTimer = setTimeout(() => this._artFlushSave(), 600);
        this._artSyncNeeds();
        this._artMarkStatusFresh();
    }

    // イシュー#609: 本棚の全画面の短文メモ(.art-fs-memo)の保存予約(300ms)。本ごとに1つ持ち、確定に要る値も持つ
    // (本の詳細の _noteAutoSaveTimers と同じ形)。画面を離れる時は _artSettlePendingSave がまとめて確定する
    _artScheduleMemoSave(asin, value) {
        if (!this._artMemoTimers) this._artMemoTimers = new Map();
        const pending = this._artMemoTimers.get(asin);
        if (pending) clearTimeout(pending.timer);
        const timer = setTimeout(() => this._artSettlePendingMemos(asin), 300);
        this._artMemoTimers.set(asin, { timer, value });
    }

    // イシュー#609: 本のメモの保存予約を今すぐ確定する(asin を渡すとその本だけ=予約の発火・渡さなければ全部)。
    // saveNote は最初の await より前にメモリと localStorage へ書くので、タブを閉じる時に呼んでも端末に残る。
    // 予約が無い時は何もしない=無変更で saveNote を呼ばない
    _artSettlePendingMemos(onlyAsin) {
        const timers = this._artMemoTimers;
        if (!timers || !timers.size) return;
        const asins = onlyAsin === undefined ? [...timers.keys()] : [onlyAsin].filter(a => timers.has(a));
        if (!asins.length) return;
        asins.forEach(asin => {
            const { timer, value } = timers.get(asin);
            clearTimeout(timer);
            timers.delete(asin);
            // まだ保存先へ送っていない編集の控え: seq＝その時の保存の成功の番号・from＝編集の前の字 (イシュー#1163)
            if (!this._artMemoEdits) this._artMemoEdits = new Map();
            const seq = this._syncOkSeq || 0;
            const prev = this._artMemoEdits.get(asin);
            if (!prev || prev.seq !== seq) this._artMemoEdits.set(asin, { seq, from: this.bookshelfManager.resolveMemo(asin) || '' });
            this.saveNote(asin, value).then(() => this._artMemoSavedNow(asin));
            document.querySelectorAll(`.art-fs-memo[data-asin="${CSS.escape(asin)}"]`).forEach(i => { i.memoBase = value; });
        });
        // 短文メモの有無で絞っている時は当て直す (イシュー#982 K8・後ろの一覧は打っている欄とは別の面)
        if (typeof this._refilterIfUsing === 'function') this._refilterIfUsing(['memo']);
        this._artQueueCanvas();
    }

    // イシュー#609: 確定が要る保存予約(記事の _artSaveTimer・本のメモの _artMemoTimers)が残っているか
    _artHasPendingSave() {
        return !!this._artSaveTimer || !!(this._artMemoTimers && this._artMemoTimers.size);
    }

    // イシュー#595: 保留中の保存予約(_artSaveTimer)を今すぐ確定する。画面を離れる経路(←・×/Esc・戻る・
    // 別の記事を開く・タブを閉じる)はここを通す。予約が無い時は何もしない=無変更で update() を呼ばない
    // (呼ぶと updatedAt が進み、公開済みの記事が「公開中・未反映の変更あり」に化ける。#384/#511 A-d の罠)
    // イシュー#609: 本のメモの予約も同じ決まりでここで確定する(await の前に同期で行う)
    async _artSettlePendingSave() {
        this._artSettlePendingMemos();
        if (!this._artSaveTimer) return;
        await this._artFlushSave();
    }

    // イシュー#595: タブを閉じる・裏に回る時(pagehide/beforeunload/visibilitychange=hidden)。await できないので、
    // 先に localStorage へ下書きを同期で書いてから、メモリ反映とリモート送信を走らせる(届けば下書きは消える)
    _artSettleOnLeave() {
        if (this._artHasPendingSave()) {
            const memoPending = !!(this._artMemoTimers && this._artMemoTimers.size);
            if (this._artSaveTimer) this._artSaveDraftToLocalStorage(); // 記事の下書きは、記事の予約がある時だけ書く
            this._artSettlePendingSave().then(() => this._artFlushRemoteNow()).catch(() => {});
            // イシュー#609: 本のメモは利用者データの同期で送る。同期の予約(800ms)を待たずに、すぐ送る
            if (memoPending) this.flushSync().catch(() => {});
        } else if (this._artRemoteFlushTimer) {
            this._artFlushRemoteNow();
        }
    }

    // メモリへの反映のみ (persist:false)。GitHub への実書込は _artScheduleRemoteFlush() が
    // ART_REMOTE_FLUSH_DEBOUNCE_MS だけデバウンスして行う (編集のたび即コミットしていたのを解消、
    // イシュー#142)。データを失わないよう、反映のたび localStorage にも下書きを同期保存する。
    async _artFlushSave() {
        if (this._artSaveTimer) { clearTimeout(this._artSaveTimer); this._artSaveTimer = null; }
        // イシュー#595: 確定の途中で別の記事が開かれても、この下書きだけを確定する(開いた記事の状態を書き換えない)
        const draft = this._artDraft;
        const editingId = this._artEditingId;
        const pendingId = this._artPendingId;
        const patch = {
            title: draft.title || '無題の記事',
            tags: draft.tags || [],
            blocks: draft.blocks || [],
            theme: draft.theme,
            sourceShelfId: draft.sourceShelfId,
            adTag: draft.adTag || null
        };
        try {
            // 確定済みの記事なのに手元から消えた (別の端末で削除され、読み直しで消えた)。「接続を確認」の誤った文を出さない
            if (editingId && !pendingId && !this.publishArticleStore.get(editingId)) {
                await this._artFlushSaveDeleted(draft, editingId, patch);
                return;
            }
            if (editingId && !pendingId) {
                const store = this.publishArticleStore;
                if (typeof store.applyEdit === 'function' && PublishArticleStore._mergeOn()) {
                    // イシュー#778 入口⑥: 下書きの変更分を store の今の記事へ3方向で当てる (合わせで入った相手の変更を
                    // 古い下書きで上書きしない)。計算と反映は store の同期の口1つ (間に await を挟まない)
                    const stored = store.applyEdit(editingId, this._artDraftBase, patch);
                    if (this._artDraft === draft) this._artAfterApplyEdit(stored);
                } else {
                    await store.update(editingId, patch, { persist: false });
                }
            } else {
                // イシュー#468: _artPendingId(仮id)があればそのidのまま create する。URLの#/publish/<id>と
                // ストアの実idが一致する(採番し直さない)。無ければ従来どおりストア側で新規発行する。
                const created = await this.publishArticleStore.create(patch, { persist: false, id: pendingId || undefined });
                draft.id = created.id;
                draft.slug = created.slug;
                if (this._artDraft === draft) {
                    this._artEditingId = created.id;
                    this._artPendingId = null; // 確定した
                    const ops = document.getElementById('art-page-ops'); if (ops) ops.hidden = false;
                }
            }
            if (this._artDraft === draft) this._artSaveDraftToLocalStorage();
            this._artScheduleRemoteFlush();
        } catch (e) {
            // メモリ反映自体の失敗 (未読込状態での書込等、稀)。リモートエラーと同じ表示にする。
            const isAuthErr = e && e.name === 'HubAuthError';
            this._artSetSaveStatus(
                isAuthErr
                    ? 'Asayake アカウントのログインが切れました。ログインし直してください。'
                    : '保存できませんでした。保存先への接続を確認してください。',
                { error: true, retry: true }
            );
            console.error('記事のメモリ反映に失敗:', e);
        }
    }

    // _artFlushSave の中で、開いている記事が手元から消えていた時。直しが有れば同じ id・未公開で作り直して残し
    // (合わせの決まり「消した端末と直した端末がぶつかったら直した方を残す」と同じ)、無ければ知らせて一覧へ戻る
    async _artFlushSaveDeleted(draft, id, patch) {
        const M = globalThis.PublishArticleMerge;
        // 開いた時に画面が埋める項目 (元の本棚) は、base に無ければ直しに数えない
        const mine = this._artEditFields(draft);
        const base = this._artDraftBase || null;
        if (base && base.sourceShelfId === undefined) delete mine.sourceShelfId;
        const edited = !(M && base && M.same(mine, base));
        if (edited) {
            const created = await this.publishArticleStore.create(patch, { persist: false, id });
            draft.slug = created.slug;
            draft.published = false;
            if (this._artDraft === draft) {
                this._artDraftBase = this._artEditFields(created);
                this._artRefreshPublishBadge();
                this._artSaveDraftToLocalStorage();
            }
            this._artNewUnsentIds().add(id);
            this._artShowDeletedKept(id);
            this._artScheduleRemoteFlush();
            return;
        }
        this._artForgetDeleted([id]);
        toast(this._artMergeText('deletedGone').long, { type: 'warn' });
        if (this._artDraft === draft) this._artShowList({ skipSave: true });
    }

    _artScheduleRemoteFlush() {
        if (this._artRemoteFlushTimer) clearTimeout(this._artRemoteFlushTimer);
        this._artRemoteFlushTimer = setTimeout(() => this._artFlushRemote(), ART_REMOTE_FLUSH_DEBOUNCE_MS);
    }

    // 保留中のリモートフラッシュがあれば即座に実行する。エディタを閉じる/公開実行/
    // visibilitychange=hidden/手動再試行のいずれからも呼ばれる (イシュー#142)。
    // E2E からも window.bookshelf._artFlushRemoteNow() で明示的に呼べる。
    async _artFlushRemoteNow(opts) {
        if (this._artRemoteFlushTimer) { clearTimeout(this._artRemoteFlushTimer); this._artRemoteFlushTimer = null; }
        if (!this.publishArticleStore || !this.publishArticleStore.hasUnsavedChanges()) return { ok: true };
        return this._artFlushRemote(opts);
    }

    // 通信の失敗で止まった記事の送信を、電波が戻った時・タブに戻った時に1回送り直す (_watchSyncRecovery の kick から呼ぶ)。
    // エディタを閉じた後でも動く。送信は store の列で同時に1本＝続けて呼ばれても二重には送らない
    _artRecoverRemoteSave() {
        if (!this._artRemoteRetryable) return;
        // 前の形に戻す切り替え (ownWriteMatch='0'・artMerge='0') の時は自動で送らない＝前の形のまま (押した時だけ送る)
        if (!StorageAdapter.ownWriteMatchOn() || !StorageAdapter.artMergeOn()) return;
        if (window.OnlineWatcher && !window.OnlineWatcher.isOnline()) return;
        // 別の経路 (本体のまとめ保存等) で既に届いていれば送らない。一覧の帯だけ今の状態で描き直す
        if (!this.publishArticleStore || !this.publishArticleStore.hasUnsavedChanges()) { this._artRemoteRetryable = false; this._artRenderStoreNotice(); return; }
        if (this._artRemoteRecovering) return;
        this._artRemoteRecovering = true;
        this._artFlushRemoteNow({ silent: !this._artEditorVisible() }).catch(() => {}).finally(() => { this._artRemoteRecovering = false; });
    }

    // silent: true の場合、失敗してもエラー toast は出さずステータス欄のみ更新し、呼び出し元に
    // { ok:false, error } を返す。公開フロー (_artPublish) 内から呼ぶときに使う (イシュー#150) ——
    // 公開自体が成功した後に付随する下書き反映の失敗は、公開成功 toast と別の「保存できませんでした」
    // エラー toast を独立に出さず、呼び出し元 (_artPublishArticle) の成功表示へ 1 本化して伝える。
    async _artFlushRemote({ silent = false, overwrite = false } = {}) {
        if (this._artRemoteFlushTimer) { clearTimeout(this._artRemoteFlushTimer); this._artRemoteFlushTimer = null; }
        try {
            // イシュー#599: この送信に含まれる記事と、送り始めた時刻を控える (届いたら、その記事の下書きを片付ける。
            // 今開いている記事だけを消すと、別の記事へ移った後に届いた時、前の記事の下書きが残る)
            const sentAt = Date.now();
            const sentIds = this.publishArticleStore.articles().map((a) => a.id);
            await this.publishArticleStore.retryPersist({ overwrite });
            this._artRemoteRetryable = false;
            this._artRenderStoreNotice(); // 一覧の「保存できていない変更があります」の帯を今の状態で描き直す (自動の送り直しで届いた時も)
            this._artSetSaveStatus(this._artSavedStampOn() ? this._artSavedStampText() : '保存しました');
            // U1: 公開中・未反映のままなら「保存しました」をこの表示で上書きする (artFinish の時は、数秒「保存済み」を見せてから)
            if (this._artFinishOn()) this._artMarkStatusFresh(); else this._artRefreshPublishBadge();
            this._artSettleDeliveredDrafts(sentIds, sentAt);
            return { ok: true };
        } catch (e) {
            // create() の書込 (persist) が失敗しても、記事オブジェクト自体は id/slug 確定済みで
            // メモリ上の store には既に積まれている (store.create() は persist 前に push するため)。
            // ここで id を拾っておかないと、次の保存 (「もう一度保存」や継続入力での再試行) が
            // create() をもう一度呼んでしまい、同じ記事が重複作成される。
            // (イシュー#599: エディタを一度も開いていない時は拾わない。一覧を開いた時に下書きから作り直した記事の
            //  送信が失敗するとここに来るが、開いている下書きが無いので拾う相手がいない)
            if (!this._artEditingId && this._artDraft && this.publishArticleStore.hasUnsavedChanges()) {
                const pending = this.publishArticleStore.articles().slice(-1)[0];
                if (pending) {
                    this._artEditingId = pending.id;
                    this._artDraft.id = pending.id;
                    this._artDraft.slug = pending.slug;
                    const ops = document.getElementById('art-page-ops'); if (ops) ops.hidden = false;
                }
            }
            // ui-standards FB-03・FB-04: リトライ中/回復/最終失敗を区別する。GitHubRemoteChangedError /
            // HubRemoteChangedError は 409/412 リトライがリモート側の実変更を検知して上書きを
            // 中止したケース (他タブ/他デバイスの編集と衝突) で、通信エラーとは原因が違うため
            // 専用文言にする (イシュー#142。下のConflictError分岐=L5427と同じくGitHub/ハブ両対応・
            // イシュー#381で判定漏れを修正=以前はHub経由だとこの分岐に入らず汎用の接続エラー文言になっていた)。
            const isAuthErr = e && e.name === 'HubAuthError';
            const isRemoteChanged = StorageAdapter.isRemoteChanged(e); // 判定は1か所 (イシュー#616)
            const kind = isRemoteChanged ? 'remoteChanged' : (isAuthErr ? 'auth' : 'network');
            // 通信の失敗の時だけ、電波が戻った時・タブに戻った時に自動で送り直す (見張りは _watchSyncRecovery の1か所)。
            // 他の場所で更新されています・認証切れは自動で送らない (押した時だけ)
            this._artRemoteRetryable = kind === 'network';
            if (this._artRemoteRetryable && typeof this._watchSyncRecovery === 'function') this._watchSyncRecovery();
            const { short, long } = this._artSaveFailText(kind);
            if (!this._artStatusFitOn()) {
                // 前の形 (切り替え '0'): 上部バーに長い文・toast も常に出す
                this._artSetSaveStatus(long, { error: true, retry: true });
                if (!silent) toast(long, { type: 'error' });
            } else {
                // イシュー#776: エディタが見えている間は上部バーだけ (短い状態＋もう一度保存・長い説明は title)。
                // 閉じた後 (上部バーが見えない) の失敗だけ toast で長い説明を出す＝同じ知らせを2か所に出さない
                this._artSetSaveStatus(short, { error: true, retry: true, detail: long });
                if (!silent && !this._artEditorVisible()) toast(long, { type: 'error' });
            }
            console.error('記事の保存に失敗:', e);
            return { ok: false, error: e };
        }
    }

    // GitHubAdapter からの 409 リトライ通知 (path, status) を受けてステータス表示に反映する。
    // 記事保存 (PUBLISH_ARTICLES_PATH) 以外は今回のスコープ外。
    _handleAdapterWriteStatus(path, status) {
        if (path !== (window.PUBLISH_ARTICLES_PATH || 'private/publish/articles.json')) return;
        if (status === 'retrying') {
            this._artSetSaveStatus('保存を再試行しています…');
        }
    }

    _artSetSaveStatus(text, { error = false, retry = false, stale = false, detail = '' } = {}) {
        const el = document.getElementById('art-save-status');
        window.SaveStatus.set(el, text); // イシュー#518: SaveStatus経由(記事)。state未指定=テキストのみ変更
        if (el) {
            // スマホで「あと n つ」と並ぶ時は「保存済み」だけを見せる (印と時刻は css で隠す・イシュー#1189)
            const saved = /^(✓ )(保存済み)( .+)$/.exec(text || '');
            if (saved) el.replaceChildren(...saved.slice(1).map((t, i) => { const sp = document.createElement('span'); if (i !== 1) sp.className = 'art-ss-sub'; sp.textContent = t; return sp; }));
            el.classList.toggle('is-error', error);
            el.classList.toggle('is-stale', stale);
            // イシュー#776: 幅が足りない時は省略して ←・⋯ に重ならない (css .art-save-status.is-fit)
            const fit = this._artStatusFitOn();
            el.classList.toggle('is-fit', fit);
            const tip = fit ? (detail || text || '') : '';
            if (tip) el.title = tip; else el.removeAttribute('title');
        }
        const retryBtn = document.getElementById('art-save-retry');
        if (retryBtn) retryBtn.hidden = !retry;
        this._artSyncNeeds(); // 「あと n つ」と1行に入るかを見直す
    }

    // U1 (イシュー#276): updatedAt > lastBuiltAt (公開中かつ未反映の変更あり) のときだけヘッダーに
    // 「公開中・未反映の変更あり」を出し、公開ボタンの表記を「更新」にする (条件は分析 15_…L222 のとおり
    // 厳密に updatedAt > lastBuiltAt のときだけ＝公開済みでも反映済みなら「公開する」のまま)。
    // 保存成功後 (_artFlushRemote) ・公開成功後 (_artPublishArticle) ・エディタを開いた直後 (_artOpenEditor)
    // の3箇所から呼ぶ。公開パネルの見出し/ボタン文言は _artRenderPublishPanel が別途同じ条件で出す。
    _artRefreshPublishBadge() {
        const article = this._artEditingId ? this.publishArticleStore.get(this._artEditingId) : null;
        const stale = !!(article && article.published && (article.updatedAt || 0) > (article.lastBuiltAt || 0));
        this._artPublishStale = stale;
        // 押す所の字はいつも「push」(#966 の決め「動作の字は push」・字は index.html)。変更ありの印は is-stale と保存の札で出す
        const barBtn = document.getElementById('art-bar-publish');
        if (barBtn) barBtn.classList.toggle('is-stale', stale);
        if (stale) {
            this._artSetSaveStatus('● 送信後に変更あり', { stale: true });
        } else {
            const el = document.getElementById('art-save-status');
            if (el && el.classList.contains('is-stale')) this._artSetSaveStatus('');
        }
        return stale;
    }

    // 記事 1 つの公開 URL (siteUrl + publicId/)。siteUrl の末尾スラッシュ有無を問わない (イシュー#152:
    // result.siteUrl はサイトのトップであり、案内すべきは記事個別の URL のため呼び出し側で組み立てる)。
    _artArticleUrl(siteUrl, publicId) {
        return `${String(siteUrl || '').replace(/\/?$/, '/')}${publicId}/`;
    }

    // 記事を push する (published=true にして、この記事だけを送る)。2回目以降の push もここを通る。
    // エディタ内「公開する」・一覧の「公開/更新」の共通実体 (旧 _ppPublishPage と同じ役割分担)。
    // opts.draftFlushFailed: 公開直前の下書きリモート反映 (_artFlushRemoteNow) が失敗していた場合に
    // _artPublish から渡される。公開自体の成否とは別に、成功 toast への付記に使う (イシュー#150)。
    async _artPublishArticle(id, { draftFlushFailed = false, quiet = false } = {}) {
        return this._artRunExclusive(id, async () => {
            const article = this.publishArticleStore.get(id);
            if (!article) return;
            // C2: 無料プランの公開では運営(Asayake)のアフィリエイトタグが付く旨を一度だけ明示・同意取得する。
            if (!(await this._ensureFreeAffiliateConsent())) return;
            // S6 (ADR-076): 共有ハブ公開は username が無いと公開URLが確定しない (旧 siteId ベースのまま
            // 配信され続ける) ため、公開前にブロックして設定を促す。username はハブの概念なので、この
            // ゲートはハブ公開時のみ (自分の GitHub repo / ローカル書き出しには適用しない)。
            const pub = this.exporter._resolvePublishConfig();
            if (pub.target === 'hub') {
                const hub = (SyncConfigManager.load().hub) || {};
                if (!hub.username) {
                    await this._confirmOpenSettings('記事の送信には、URLのユーザー名が要ります。設定の「アカウント」で決めます。', 'account-section');
                    return;
                }
            }
            // 公開 URL の publicId は初回公開時に1回だけ発番し以後不変 (S6・ADR-076)
            this._artBeginBusy(id, '送信しています…'); // イシュー#906 案A: 同意・名前の確認を通った後から
            if (!article.publicId) {
                try { await this.publishArticleStore.ensurePublicId(id); }
                catch (e) { toast('公開IDの発行に失敗しました: ' + e.message, { type: 'error' }); return; }
            }
            const wasPublished = !!article.published;   // 元の状態 (更新=true / 新規公開=false)
            this._artPublishWatchStart(id);
            try { await this.publishArticleStore.update(id, { published: true }); }
            catch (e) { this._artPublishWatchEnd(id); toast('保存に失敗: ' + e.message, { type: 'error' }); return; }
            // 公開の印を送る間に、同じ段落がぶつかって別の版ができたら公開を止め、元の記事の公開の状態を押す前へ戻す
            const copyTo = this._artPublishWatchEnd(id);
            if (copyTo) {
                const store = this.publishArticleStore;
                try {
                    if (store.get(id) && !!store.get(id).published !== wasPublished) await store.update(id, { published: wasPublished });
                    if (store.get(copyTo) && store.get(copyTo).published) await store.update(copyTo, { published: false });
                } catch (e) {
                    console.error('公開の状態の復元に失敗:', e);
                    toast('公開の状態を戻せず、一覧の表示が実際と違う事があります。', { type: 'error' });
                }
                this._artPublishStopped(id, copyTo, { quiet });
                return;
            }
            if (this._artEditingId === id) {
                this._artDraft.published = true;
            }
            // export→失敗時ロールバックの共通実体 (_artDelete と共通化・イシュー#374案D)
            const r = await this._artExportOrRollback(id, wasPublished, { op: 'publish' });
            if (!r.ok) {
                // 失敗時は「元の状態」へ戻す (更新の取り消しで実サイトからの誤消去を防ぐ)
                if (r.rollbackFailed) {
                    toast('公開の状態を戻せず、一覧の表示が実際と違う事があります。', { type: 'error' });
                }
                if (this._artEditingId === id) {
                    this._artDraft.published = wasPublished;
                }
                this._artRenderList();
                return;
            }
            // lastBuiltAt 更新は _runPublishExport → exporter 内で1回だけ行う (送った記事だけ・#896)
            // (イシュー#150: ここで再度 update() していたのは exporter 側
            // と同じ書き込みの二重実行=公開1回でarticles.jsonへの書込が連続することが409の発生確率を
            // 上げていたため一本化して削除。#104 の console.error は exporter.js 側に残っている)。
            const lastBuiltAtFailed = !!r.result.lastBuiltAtFailed;
            // ui-standards FB-04: 公開自体が成功した以上、付随する記録の失敗は独立したエラー toast に
            // せず、成功 toast に「何が起きたか」を付記して 1 本化する (イシュー#150。公開成功なのに
            // 「保存できませんでした」エラー toast が後から出て上書きし、公開失敗と誤認させていた再発)。
            const notes = [];
            if (draftFlushFailed) notes.push('直前の編集を保存できませんでした。');
            if (lastBuiltAtFailed) notes.push('公開日時を記録できませんでした（表示はそのまま・次の保存で直ります）。');
            const noteSummary = notes.length > 0 ? `\n（${notes.join(' ')}）` : '';
            const errSummary = r.result.errors.length > 0 ? `\n(注意 ${r.result.errors.length} 件)` : '';
            // この記事自身の URL を案内する (イシュー#152: siteUrl はサイトのトップで記事へ直接飛べなかった)。
            // 長文メモ読込失敗等でこの記事が生成対象から除外されていた場合は articles に含まれないため、
            // その時だけサイトのトップへフォールバックする (errSummary の注意件数で気づける)。
            const published = (r.result.articles || []).find(a => a.id === id);
            const publishUrl = published ? this._artArticleUrl(r.result.siteUrl, published.publicId) : r.result.siteUrl;
            // quiet (まとめて公開・#785 step8): 1件ごとの成功の知らせは出さず、まとめての側が最後に1回だけ出す (注意は付記して残す)
            if (!quiet) toast(`「${article.title}」を送信しました。${errSummary}${noteSummary}`, { type: 'success' }); // イシュー#966: URL は出さない (公開する/しないはハブ)
            else if (errSummary || noteSummary) this._artBulkPublishNotes = (this._artBulkPublishNotes || []).concat(`「${article.title}」${errSummary}${noteSummary}`);
            this._artRenderList();
            if (this._artEditingId === id) this._artRefreshPublishBadge(); // U1: lastBuiltAt 更新を受けて「未反映の変更あり」を消す
            return publishUrl;
        }, { kind: 'publish', quiet });
    }

    async _artPublish() {
        if (this._artSaveTimer) await this._artFlushSave();
        if (!this._artEditingId) await this._artFlushSave();
        if (!this._artEditingId) { toast('保存に失敗したため送信できません。', { type: 'error' }); return; }
        // 公開前に保留中の下書きを確実にリモートへ反映する (イシュー#142)。silent: true にし、
        // 失敗しても独立したエラー toast は出さず _artPublishArticle の成功表示へ集約する (イシュー#150)。
        // 直前の送信で同じ段落がぶつかり別の版へ移ったら (エディタは別の版を開いている)、どちらも公開しない
        const origId = this._artEditingId;
        this._artPublishWatchStart(origId);
        let flushResult;
        let copyTo = null;
        try { flushResult = await this._artFlushRemoteNow({ silent: true }); }
        finally { copyTo = this._artPublishWatchEnd(origId); }
        if (copyTo || this._artEditingId !== origId) {
            this._artPublishStopped(origId, copyTo || this._artEditingId);
            return;
        }
        return this._artPublishArticle(this._artEditingId, { draftFlushFailed: !flushResult.ok });
    }

    _artToggleMoreMenu(force) {
        const menu = document.getElementById('art-more-menu');
        const btn = document.getElementById('art-more-btn');
        if (!menu || !btn) return;
        const open = typeof force === 'boolean' ? force : menu.hidden;
        const wasOpen = !menu.hidden;
        menu.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        if (open) { this._artSyncMoreMenu(); this._artLoadStates(); this._placeAnchoredMenu(btn, menu); } // 公開の状態は「記事の URL をコピー」が使う
        // 戻る=メニューだけ閉じる (D01)。開いた時だけ1段積み、閉じたら畳む
        if (open && !wasOpen) this._surface().open('art-more-menu', { opener: btn, close: (o) => this._artToggleMoreMenu(false, o), extra: { articleId: this._artEditingId } });
        else if (!open && wasOpen) this._surface().close('art-more-menu', { fromHistory: !!(arguments[1] && arguments[1].fromHistory) });
    }

    // artFinish: 記事の ⋯ の項目を、開いている記事の今の状態に合わせる。push はここに置かない
    // (記事を開いて push する時は「仕上げとpush」で出る姿を見る)。push 済みの時だけ URL・管理画面 (送り先が Asayake Reads の時だけ)
    _artSyncMoreMenu() {
        const fin = this._artFinishOn();
        const a = this._artEditingId ? this.publishArticleStore.get(this._artEditingId) : null;
        const url = fin ? this._artPushedUrl(a) : '';
        const copy = document.getElementById('art-copy-url');
        if (copy) copy.hidden = !url;
        const admin = document.getElementById('art-open-admin');
        if (admin) {
            const href = fin && this._artPushState(a) !== 'unpushed' && this._artPushTarget() === 'hub' ? this._artHubAdminUrl() : '';
            admin.hidden = !href;
            if (href) admin.setAttribute('href', href); else admin.removeAttribute('href');
        }
        const rev = document.getElementById('art-revert');
        if (rev) {
            rev.hidden = !fin;
            const lbl = document.getElementById('art-revert-lbl');
            if (lbl) lbl.textContent = this._artRevertLabel();
            const can = fin && this._artChangedSinceOpen();
            if (can) { rev.removeAttribute('aria-disabled'); rev.removeAttribute('title'); }
            else { rev.setAttribute('aria-disabled', 'true'); rev.title = ART_REVERT_NONE; }
        }
    }

    // push 済みの記事の URL (今の送り先のサイト＋publicId)。push していない・送り先のサイトが分からない時は空
    _artPushedUrl(a) {
        if (this._artPushState(a) === 'unpushed') return '';
        let base = '';
        if (this._artPushTarget() === 'hub') {
            const hub = SyncConfigManager.load().hub || {};
            base = hub.bookshelfBase || hub.publicBase || '';
        } else {
            const pub = this.exporter._resolvePublishConfig();
            if (pub.owner && pub.repo) base = this.exporter._pagesSiteUrl(pub.owner, pub.repo);
        }
        return base ? this._artArticleUrl(base, a.publicId) : '';
    }

    async _artCopyArticleUrl(id = this._artEditingId) {
        const a = id ? this.publishArticleStore.get(id) : null;
        const url = this._artPushedUrl(a);
        if (!url) return;
        // 開けない URL は渡さない (イシュー#1137)。状態を読めない時は、そのままコピーする
        await this._artLoadStates();
        const waiting = this._artIsWaiting(a);
        if (waiting || this._artIsPrivate(a)) {
            this._artStatesStale = true; // 管理画面で公開した後にもう一度押した時は、読み直してから決める
            toast(waiting ? '公開待ちのため、記事の URL はまだ開けません。' : '非公開のため、記事の URL は開けません。', { type: 'info' });
            return;
        }
        try { await navigator.clipboard.writeText(url); toast('記事の URL をコピーしました。', { type: 'success' }); }
        catch (_) { toast(`コピーできませんでした。\n${url}`, { type: 'error' }); }
    }

    // ===== この記事を開いた時点に戻す (イシュー#1065 artFinish) =====
    // 控え (_artOpenSnap) は記事を開いた時の編集項目の写し。端末の中だけに持ち、保存しない (再読込・開き直しで取り直す)
    _artTakeOpenSnap() {
        this._artOpenSnap = this._artFinishOn() ? this._artEditFields(this._artDraft) : null;
        this._artOpenSnapAt = Date.now();
    }

    // 「この記事を開いた時点（17:58）に戻す」。時刻は控えを採った時 (端末の時刻・24時間)
    _artRevertLabel(tail = 'に戻す') {
        const d = new Date(this._artOpenSnapAt || Date.now());
        const two = (n) => String(n).padStart(2, '0');
        return `この記事を開いた時点（${two(d.getHours())}:${two(d.getMinutes())}）${tail}`;
    }

    _artChangedSinceOpen() {
        if (!this._artOpenSnap || !this._artDraft) return false;
        const M = globalThis.PublishArticleMerge;
        const norm = (o) => ({ ...o, adTag: o.adTag || null }); // 無い と null は同じ (保存の時に null で埋まる)
        const now = norm(this._artEditFields(this._artDraft));
        const then = norm(this._artOpenSnap);
        return M ? !M.same(now, then) : JSON.stringify(now) !== JSON.stringify(then);
    }

    // 下書きを store の中身へ揃え直す時 (別の端末の変更が合わさった時)、増えた分だけを控えにも足す
    // ＝「この記事を開いた時点に戻す」で別の端末の変更を消さない。同じ所を両方が変えていた時は別の端末の文を採る
    _artAbsorbIntoOpenSnap(before, after) {
        const M = globalThis.PublishArticleMerge;
        if (!this._artOpenSnap || !M || M.same(before, after)) return;
        this._artOpenSnap = this._artEditFields(M.mergeArticle(before, this._artOpenSnap, after).article);
    }

    async _artRevertToOpened() {
        if (!this._artOpenSnap || this._artFsBlockId) return;
        if (!this._artChangedSinceOpen()) { toast(ART_REVERT_NONE, { type: 'info' }); return; }
        const draft = this._artDraft;
        const ok = await confirmDialog({
            title: this._artRevertLabel(),
            message: 'この記事を開いてから変えた、タイトル・ブロック・見た目・タグが全部消えます。\n本のひとことと、別の端末で変えた所は残ります。',
            okLabel: '戻す', danger: true
        });
        if (!ok || this._artDraft !== draft) return;
        // 途中の変更を確定して store と揃えてから戻す (まだ取り込んでいない別の端末の変更が、ここで控えにも入る)
        await this._artSettlePendingSave();
        if (this._artDraft !== draft || !this._artEditorVisible()) return;
        this._artResyncFromStore();
        const snap = JSON.parse(JSON.stringify(this._artOpenSnap));
        for (const k of PublishArticleStore.EDIT_FIELDS) { if (snap[k] === undefined) delete draft[k]; else draft[k] = snap[k]; }
        // 消えたブロックを指す途中の状態を持ち越さない
        this._artBlockUndo = null;
        this._artDropUndoToast();
        this._artBulkUndo = null;
        this._artActiveShelfBlockId = null;
        this._artPendingBookBlockId = null;
        this._artShelfSel = {};
        const t = document.getElementById('art-title'); if (t) t.value = draft.title || '';
        this._artSyncHeadTitle();
        this._artRenderTags();
        this._artRenderBlocks();
        this._artRenderDrawerShelfSelect();
        this._artRenderDrawer();
        this._artScheduleSave(); // 保存は今の予約の道 (applyEdit) を通す
        toast(`${this._artRevertLabel('に戻しました')}。`, { type: 'success' });
    }

    // artFinish: 状態の行の「あと n つ：題・本」。push を止める物は push 前チェックと同じ関数で決める。続けて呼ばれても1回にまとめる
    _artSyncNeeds() {
        if (this._artNeedsQueued) return;
        this._artNeedsQueued = true;
        setTimeout(() => {
            this._artNeedsQueued = false;
            const el = document.getElementById('art-needs');
            if (!el) return;
            const ng = this._artFinishOn() && this._artDraft ? this._artPublishCheck().rows.filter((x) => x.required && !x.ok) : [];
            el.hidden = !ng.length;
            el.textContent = ng.length ? this._artNeedsText(el, ng.map((x) => x.label)) : '';
            if (ng.length) el.title = `送信できません。${ng.map((x) => x.ng).join('・')}`; else el.removeAttribute('title');
            if (el.parentElement) {
                el.parentElement.classList.toggle('has-needs', !!ng.length);
                el.parentElement.classList.toggle('is-tight', !!ng.length && !this._artHeadFits(el));
            }
        }, 0);
    }

    // 頭の字を縦に積む幅 (スマホ) か。積む時は題の下の1行に「保存済み・あと1つ」を並べる
    _artHeadStacked(host) { return getComputedStyle(host).flexWrap === 'wrap'; }

    // スマホの題の下の1行に「〈保存の状態〉・あと n つ」が入るか。入らない幅 (360) は2つを順に出す (css .is-tight・イシュー#1189)
    _artHeadFits(el) {
        const host = el.parentElement;
        const room = host.clientWidth;
        if (!room || !this._artHeadStacked(host)) return true;
        if (window.innerWidth < 375) return false; // 360 は書体しだいで入ったり入らなかったりする＝いつも順に出す
        const st = document.getElementById('art-save-status');
        // 「保存済み」と「保存中…」で並べ方が変わらないように、短い字の時は「保存済み」の幅で決める
        const now = st && !/保存済み|保存中/.test(st.textContent) ? st.textContent : '';
        const probe = document.createElement('span');
        probe.className = 'art-needs is-probe';
        probe.setAttribute('aria-hidden', 'true');
        probe.style.display = 'inline-block'; // 保存の状態に譲っている間の display:none に負けると、幅が 0 になり何でも「入る」と読む
        probe.textContent = `${now || '保存済み'}・${el.textContent}`;
        host.appendChild(probe);
        const w = Math.ceil(probe.getBoundingClientRect().width);
        probe.remove();
        return w <= room;
    }

    // 「あと n つ」の字。題と状態が横に並ぶ広い幅は名前まで並べ、縦に積むスマホは数だけ (名前は題の下の1行に入らない・イシュー#1189)
    _artNeedsText(el, names) {
        const head = `あと${names.length}つ`;
        const host = el.parentElement;
        if (host && window.ResizeObserver && !this._artNeedsRO) { // 幅が変わった (画面の向き・面が見えた) 時は選び直す
            let w = host.clientWidth;
            this._artNeedsRO = new ResizeObserver(() => { if (host.clientWidth !== w) { w = host.clientWidth; this._artSyncNeeds(); } });
            this._artNeedsRO.observe(host);
        }
        return host && this._artHeadStacked(host) ? head : `${head}：${names.join('・')}`;
    }

    // artFinish: 変えた直後の数秒は保存の状態を見せる (360 は1行に1つしか出せない・css .is-tight と .is-save-fresh)。過ぎたら「あと n つ」・変更ありの札へ戻す
    _artMarkStatusFresh() {
        const host = document.querySelector('#art-edit-view .art-hd-title');
        if (!host || !this._artFinishOn()) return;
        host.classList.add('is-save-fresh');
        clearTimeout(this._artFreshTimer);
        this._artFreshTimer = setTimeout(() => {
            host.classList.remove('is-save-fresh');
            const el = document.getElementById('art-save-status');
            // 保存の途中・失敗・操作の途中の字は消さない (保存が届いた時にもう一度ここへ来る)
            if (!el || el.classList.contains('is-error') || el.classList.contains('is-busy') || this._artHasPendingSave() || this.publishArticleStore.hasUnsavedChanges()) return;
            this._artRefreshPublishBadge();
        }, ART_STATUS_FRESH_MS);
    }

    // ===== 公開パネル (イシュー#230): 公開前チェック / 公開先 / タグ / 広告 =====
    _artPublishCheck() {
        const d = this._artDraft || {};
        const blocks = d.blocks || [];
        const asins = [];
        blocks.forEach(b => {
            if (b.type === 'book' && b.asin) asins.push(b.asin);
            if (b.type === 'shelf') (b.items || []).forEach(it => it.asin && asins.push(it.asin));
        });
        // 除外中の本は公開に出ない (イシュー#669)＝「本」「表紙」には数えず、冊数の横に知らせる
        const excludedN = asins.filter(a => this._artBookState(a).excluded).length;
        const pubAsins = asins.filter(a => !this._artBookState(a).excluded);
        const exNote = excludedN ? `（除外した本 ${excludedN} 冊は公開に出ません）` : '';
        // 表紙の無い本 (同じ本を2か所に置いても1冊)。どの本かを行に並べる (イシュー#1210)
        const noCover = [...new Set(pubAsins)].map(a => ({ a, bk: this._artBookState(a).book })).filter(({ bk }) => !(bk && bk.productImage)).map(({ a, bk }) => (bk && bk.title) || a);
        // artFinish: 題を打たないまま保存すると「無題の記事」が題に入る＝題が在る事にはしない (「あと n つ」から題が勝手に消えない)
        const title = String(d.title || '').trim();
        const rows = [
            { key: 'title', label: 'タイトル', required: true, ok: !!title && !(this._artFinishOn() && title === '無題の記事'), ng: 'タイトルがありません' },
            // 名前は問わない (イシュー#966・ハブの管理画面が正本＝ハブの門が見る)
            { key: 'books', label: '本', required: true, ok: pubAsins.length > 0, ng: `本がありません${exNote}`, okText: `${pubAsins.length}冊${exNote}` },
            { key: 'cover', label: '表紙', required: false, ok: noCover.length === 0, ng: `表紙の無い本が${noCover.length}冊あります`, titles: noCover },
            { key: 'tags', label: 'タグ', required: false, ok: (d.tags || []).length > 0, ng: 'タグを付けると見つけてもらいやすくなります' },
        ];
        // artFinish: URL に使うユーザー名 (送り先が Asayake Reads の時だけ要る) も、足りない物の一覧に出す。前の形では［pushする］を押した後の箱で知らせていた
        if (this._artFinishOn() && this._artPushTarget() === 'hub' && !((SyncConfigManager.load().hub || {}).username)) {
            rows.splice(2, 0, { key: 'username', label: 'ユーザー名', required: true, ok: false, ng: 'URLに使うユーザー名がまだです' });
        }
        // artFinish: 送り先が GitHub で、連携かリポジトリがまだの時も、push を止める物の1つ (押すと「送り先の設定」)
        if (this._artFinishOn() && this._artPubTargetMissing()) {
            rows.splice(2, 0, { key: 'repo', label: 'リポジトリ', required: true, ok: false, ng: '送り先のリポジトリがまだです' });
        }
        return { rows, blocked: rows.some(r => r.required && !r.ok), warns: rows.filter(r => !r.required && !r.ok).length };
    }

    _artPublishContext() {
        const cfg = SyncConfigManager.load();
        const hub = cfg.hub || {};
        const target = ((cfg.publish || {}).target) === 'github' ? 'github' : 'hub';
        const settings = (this.userData && this.userData.settings) || {};
        return {
            target,
            plan: hub.plan === 'plus' ? 'plus' : 'free',
            githubLinked: !!(cfg.github && cfg.github.token),
            ownTag: String(settings.affiliateId || '').trim(),
            name: PublicProfile.publishName(settings),
        };
    }

    // 記事ごとの広告タグの実効値。ハブ×Free は運営タグ固定 ('operator')。Plus/GitHub は own/none で、
    // 未選択なら自分のタグが登録済みの時 own。未登録の時は、GitHub なら none (リンクに何も付かず「広告」も出ない)、
    // ハブ×Plus なら 'unset' (タグは付かないが、リンクは /go を通り「広告」が出る＝push した記事と同じ・イシュー#1065)。none にするのは本人が「付けない」を選んだ時だけ。
    _artEffectiveAdTag(ctx) {
        if (ctx.target === 'hub' && ctx.plan === 'free') return 'operator';
        const v = this._artDraft && this._artDraft.adTag;
        if (v === 'own' && ctx.ownTag) return 'own';
        if (v === 'none') return 'none';
        if (ctx.ownTag) return 'own';
        return ctx.target === 'hub' ? 'unset' : 'none';
    }

    _artRenderPublishPanel() {
        const esc = BookshelfEscape.escapeHtml;
        this._artRefreshPublishBadge();
        const pushNote = document.getElementById('art-pub-push-note'); // イシュー#966: 1本の push にも、自前 GitHub ならそのまま公開される旨の1行
        if (pushNote) { const line = this._artPushConfirmLine().trim(); pushNote.textContent = line; pushNote.hidden = !line; }
        const check = this._artPublishCheck();
        const det = document.getElementById('art-pub-check');
        const sum = document.getElementById('art-pub-check-sum');
        const list = document.getElementById('art-pub-check-list');
        if (det && sum && list) {
            const reqNg = check.rows.filter(r => r.required && !r.ok).length;
            sum.innerHTML = `<span class="h-icon" data-icon="${reqNg ? 'circle-alert' : 'circle-check'}" data-icon-size="15"></span>送信前チェック：${reqNg ? `送信できません（${reqNg}件）` : (check.warns ? `確認が${check.warns}件` : '問題ありません')}`;
            det.classList.toggle('is-ng', reqNg > 0);
            // NG (必須の欠け) の時だけ自動で開く
            det.open = reqNg > 0;
            // 表紙の無い本のタイトル (5冊まで・「…」で切らずに折り返す) と、送信を止めない事の1文
            const noCoverHtml = (titles) => `<span class="art-pub-nc">${titles.slice(0, ART_NO_COVER_MAX).map(t => `<span>${esc(t)}</span>`).join('')}${titles.length > ART_NO_COVER_MAX ? `<span>ほか${titles.length - ART_NO_COVER_MAX}冊</span>` : ''}</span><span class="art-pub-nc-note">送信はできます。表紙の代わりにタイトルが出ます。</span>`;
            list.innerHTML = check.rows.map(r => `<li class="art-pub-check-row ${r.ok ? 'is-ok' : (r.required ? 'is-ng' : 'is-warn')}" data-check="${r.key}">
                <span class="h-icon" data-icon="${r.ok ? 'check' : (r.required ? 'x' : 'triangle-alert')}" data-icon-size="14"></span>
                <span class="art-pub-check-k">${esc(r.label)}</span>
                <span class="art-pub-check-v">${esc(r.ok ? (r.okText || 'OK') : r.ng)}${!r.ok && r.titles ? noCoverHtml(r.titles) : ''}</span>
                <span class="art-pub-check-rq">${r.required ? '必須' : '推奨'}</span>
            </li>`).join('');
        }
        const go = document.getElementById('art-pub-go');
        if (go) go.disabled = check.blocked;
        const finFace = this._artFinishOn();
        if (finFace && det && list) {
            // artFinish: 足りない物が在る時だけ開き、直す行だけを出す (そろっている行は中でもう1段畳む)。押すと直す所へ。push を止める理由は［pushする］の title にも出す
            const okRows = [...list.querySelectorAll('.art-pub-check-row.is-ok')];
            if (okRows.length) {
                const li = document.createElement('li');
                li.innerHTML = `<details class="art-fin-ok"><summary>そろっている物（${okRows.length}件）</summary><ul class="art-pub-check-list"></ul></details>`;
                li.querySelector('ul').append(...okRows);
                list.appendChild(li);
            }
            const reqNg = check.rows.filter(r => r.required && !r.ok);
            if (sum) sum.innerHTML = `<span class="h-icon" data-icon="${reqNg.length ? 'circle-alert' : 'circle-check'}" data-icon-size="15"></span>${reqNg.length ? `送信できません。あと${reqNg.length}つ：${reqNg.map(r => r.short || r.label).join('・')}` : `足りない物はありません${check.warns ? `（確認が${check.warns}件）` : ''}`}`;
            list.querySelectorAll('.art-pub-check-row:not(.is-ok)').forEach(li => {
                const key = li.dataset.check;
                if (key === 'cover') return;
                // 行の全体を覆う本物のボタンを重ねる (キーの扱いはボタンに任せる)
                li.classList.add('is-fix');
                const btn = document.createElement('button');
                btn.type = 'button'; btn.className = 'art-pub-check-fixbtn';
                btn.setAttribute('aria-label', `${li.textContent.replace(/\s+/g, ' ').trim()}（直す所へ）`);
                btn.addEventListener('click', () => this._artFinFix(key));
                li.insertAdjacentHTML('beforeend', '<span class="h-icon art-pub-check-go" data-icon="chevron-right" data-icon-size="16" aria-hidden="true"></span>'); // 押すと直す所へ行ける印
                li.appendChild(btn);
            });
            if (go) { if (reqNg.length) go.title = `送信できません。${reqNg.map(r => r.ng).join('・')}`; else go.removeAttribute('title'); }
            const tt = document.getElementById('art-pub-title-text');
            const pm = document.getElementById('art-publish-modal');
            const pushed = !!(pm && pm.classList.contains('is-pushed'));
            if (tt) tt.textContent = pushed ? '送信しました' : '仕上げと送信';
            // push の後は主のボタンを［一覧へ］にする (［pushする］は出さない。見た目・タグを開くと元の面へ戻る)
            const toList = document.getElementById('art-fin-to-list');
            if (toList) { toList.classList.toggle('btn-primary', pushed); toList.classList.toggle('btn-secondary', !pushed); }
            const adm = document.getElementById('art-fin-admin');
            if (adm) {
                const url = this._artPushTarget() === 'hub' ? this._artHubAdminUrl() : '';
                adm.hidden = !url;
                adm.innerHTML = url ? `公開する・やめるは<a href="${esc(url)}" target="_blank" rel="noopener" class="art-pub-link">管理画面</a>で決めます。` : '';
            }
        }
        // push の後の箱: 記事が非公開のままなら、開けない URL と［コピー］の代わりに、公開に戻す場所を出す (イシュー#1086・見え方は css の .is-private)。
        // URL の href と字は入れたままにする。artFinish が切の時も出す
        const pubDone = document.getElementById('art-pub-done');
        const priv = document.getElementById('art-pub-private');
        if (pubDone && priv) {
            const isPrivate = !pubDone.hidden && !!this._pushedPrivateIds && this._pushedPrivateIds.has(String(this._artEditingId));
            // 公開待ち (イシュー#1137) も同じ箱で、公開されない理由を出す
            const isWaiting = !pubDone.hidden && !isPrivate && this._artIsWaiting(this.publishArticleStore.get(this._artEditingId));
            pubDone.classList.toggle('is-private', isPrivate || isWaiting);
            priv.hidden = !(isPrivate || isWaiting);
            if (isPrivate) priv.innerHTML = `非公開のままです。公開するには、${this._artAdminLink('posts')}で「公開する」を選びます。`;
            else if (isWaiting) {
                const what = this._artMissingText();
                priv.innerHTML = what
                    ? `公開待ち：Asayake Reads での${what}が未設定です。`
                        + `${this._artAdminLink('settings')}で${what}を入力すると公開されます。`
                    : `公開待ちです。理由は${this._artAdminLink('posts')}で確認します。`;
            } else priv.innerHTML = '';
        }

        const ctx = this._artPublishContext();
        const tgt = document.getElementById('art-pub-target');
        if (tgt) {
            const label = ctx.target === 'github' ? '自分の GitHub' : 'Asayake Reads';
            // イシュー#442: サイトトップ(ハブ)URLは記事カード(.pp-row-hub)から撤去し、記事ページ(公開パネル)から辿る形に統合(07項目3)
            const hubTopUrl = (ctx.target === 'hub' && this._artDraft && this._artDraft.published) ? this._artPublicBase() : '';
            // 名前は管理画面が正本 (アプリに名前の欄は無い)＝管理画面へ送る (イシュー#984)
            const adminUrl = ctx.target === 'hub' ? this._artHubAdminUrl() : '';
            const adminA = (t) => adminUrl ? `<a href="${esc(adminUrl)}" target="_blank" rel="noopener" class="art-pub-link art-pub-admin-link">${t}</a>` : '';
            const nameLine = (ctx.name ? `${esc(ctx.name)} として送信します${adminUrl ? `（名前は${adminA('管理画面')}で変えます）` : ''}。` : `名前が未設定です。${adminA('管理画面で決めます')}`);
            tgt.innerHTML = `<p class="art-pub-line"><span>送り先：<b>${label}</b>（いつもの）</span><button type="button" class="art-pub-link art-pub-link-btn" id="art-pub-target-change" aria-controls="art-pub-target-edit" aria-expanded="${this._artPubTargetOpen ? 'true' : 'false'}">変更</button></p>
                ${hubTopUrl ? `<p class="art-pub-note"><a href="${esc(hubTopUrl)}" target="_blank" rel="noopener" title="${esc(hubTopUrl)}" class="art-pub-link art-pub-hub-link"><span class="h-icon" data-icon="external-link" data-icon-size="12"></span>${esc(ART_PP_HUB_LINK_TEXT)}</a></p>` : ''}
                ${ctx.target === 'github' ? '<p class="art-pub-note">この公開先の記事は、Asayake Reads の一覧・タグ検索に載りません。</p>' : ''}
                <p class="art-pub-note art-pub-name-line">${nameLine}</p>`;
            // artFinish: 送り先は1行 (押すと「送り先の設定」)。切り替えの欄と名前の変え方はその中に在る
            if (finFace) tgt.innerHTML = `<button type="button" id="art-pub-target-change" class="art-tag-row art-fin-target" aria-haspopup="dialog"><span class="h-icon" data-icon="send" data-icon-size="16"></span><span class="art-tag-row-lbl">送り先</span><span class="art-tag-row-val">${esc(this._artTargetText(ctx.target))}</span><span class="h-icon" data-icon="chevron-right" data-icon-size="16"></span></button>`;
            document.getElementById('art-pub-target-change').addEventListener('click', () => this._artTogglePubTarget());
        }
        // イシュー#1022: 送り先の切り替え (前は公開の設定の画面)。GitHub の連携の案内は、送り先に GitHub を選んでいて未連携の時だけ
        this._artSyncTargetControls(ctx);
        this._artRenderPubAd(ctx, finFace);
        document.querySelectorAll('#art-publish-modal .art-pub-link[data-settings]').forEach(a => a.addEventListener('click', (e) => {
            if (a.closest('#art-target-sheet')) return; // 「送り先の設定」の中は、その画面の側で受ける
            e.preventDefault();
            const id = a.dataset.settings;
            // パネルを閉じる処理は _openSettingsModal 側で段の引き継ぎと一緒に行う (D05)
            this._openSettingsModal(id);
        }));
        const m = document.getElementById('art-publish-modal');
        if (m && typeof window.applyIcons === 'function') window.applyIcons(m);
    }

    // 広告の節 (選ぶ所と説明)
    _artRenderPubAd(ctx, finFace = this._artFinishOn()) {
        const esc = BookshelfEscape.escapeHtml;
        const ad = document.getElementById('art-pub-ad');
        if (ad) {
            const eff = this._artEffectiveAdTag(ctx);
            let html;
            if (eff === 'operator') {
                html = `<p class="art-pub-lock"><span class="h-icon" data-icon="lock" data-icon-size="14"></span>商品リンクに運営の広告が付きます（無料プランでは外せません）</p>
                    <p class="art-pub-note"><a href="#" class="art-pub-link" data-settings="account-section">Plus を見る</a></p>`;
            } else if (finFace && !ctx.ownTag) {
                // ID が未登録: 選べない丸を並べず、登録する口と「付けない」だけ (イシュー#1210)。送り先が GitHub の時は、付く広告が無いので「付けない」も出さない
                html = `<div class="art-pub-own"><span>ID：未登録</span><button type="button" class="art-pub-link art-pub-link-btn" id="art-fin-own-set">自分の ID を登録する</button></div>
                    ${ctx.target === 'github' ? '<p class="art-pub-note">運営の広告は付きません。</p>'
                        : `<label class="art-pub-radio"><input type="checkbox" id="art-pub-ad-off"${eff === 'none' ? ' checked' : ''}><span>付けない</span></label>`}`;
            } else {
                const radio = (v, label, disabled) => `<label class="art-pub-radio${disabled ? ' is-disabled' : ''}"><input type="radio" name="art-pub-adtag" value="${v}"${eff === v ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>${label}</span></label>`;
                html = `<div class="art-pub-radios" role="radiogroup" aria-label="この記事の Amazon リンク">
                        ${radio('own', esc(this._artOwnTagLabel(ctx.ownTag)), !ctx.ownTag)}
                        ${radio('none', '付けない', false)}
                    </div>
                    ${ctx.target === 'github' ? '<p class="art-pub-note">運営の広告は付きません。</p>' : ''}`;
            }
            html += `<p class="art-pub-note" id="art-pub-ad-note">${this._artAdNoteText(eff)}</p>`;
            // artFinish: 無料プランの確かめは push を止める物に入れず、広告の行で先に知らせる
            if (finFace && eff === 'operator' && !(this.userData && this.userData.settings && this.userData.settings.ackFreeAffiliate)) html += '<p class="art-pub-note" id="art-fin-ad-first">初めて送信する時に、1度だけ確かめが出ます。</p>';
            ad.innerHTML = html;
            { const own = document.getElementById('art-fin-own-set'); if (own) own.addEventListener('click', () => this._artOpenTargetSheet()); }
            this._artRenderAdRow(ctx);
            this._artRenderLookRow();
            ad.querySelectorAll('input[name="art-pub-adtag"]').forEach(r => r.addEventListener('change', () => {
                this._artDraft.adTag = r.value;
                this._artScheduleSave();
                this._artRenderPublishPanel();
            }));
            const off = document.getElementById('art-pub-ad-off');
            if (off) off.addEventListener('change', () => {
                this._artDraft.adTag = off.checked ? 'none' : 'own';
                this._artScheduleSave();
                // 押したチェックを作り直さない (フォーカスが残る)。字だけを合わせる
                const now = this._artPublishContext();
                document.getElementById('art-pub-ad-note').textContent = this._artAdNoteText(this._artEffectiveAdTag(now));
                this._artRenderAdRow(now);
                this._artRenderFinPreview();
            });
        }
    }

    // 送り先に GitHub を選んでいて、連携かリポジトリがまだ (このままでは push できない)
    _artPubTargetMissing() {
        const cfg = SyncConfigManager.load();
        return this._artPushTarget() === 'github' && !((cfg.github || {}).token && (cfg.publish || {}).repo);
    }

    _artTogglePubTarget(open = !this._artPubTargetOpen) {
        if (this._artFinishOn()) { this._artOpenTargetSheet(); return; }
        this._artPubTargetOpen = open;
        this._artRenderPublishPanel();
        const to = document.getElementById(open ? 'publish-target-select' : 'art-pub-target-change'); // ［変更］は描き直しで作り直される
        if (to) to.focus();
    }

    // 送り先・リポジトリ・自分のタグを変えた後 (bookshelf.js・settings.js の保存の口から)。開いている公開パネルと一覧の行を合わせる
    _artOnPublishConfigChanged() {
        this._artApplyPushMode();
        { const sh = document.getElementById('art-target-sheet'); if (sh && !sh.hidden) this._artSyncTargetSheet(); }
        const m = document.getElementById('art-publish-modal');
        if (m && m.classList.contains('show') && this._artDraft) this._artRenderPublishPanel();
        this._artRenderFinPreview(); // 「広告」の行と共有画像は送り先で変わる (面が開いている時だけ描く)
        // 一覧の絵も今の送り先の姿にする
        const lv = document.getElementById('art-list-view');
        if (lv && !lv.hidden && lv.getClientRects().length) this._artRenderList();
    }

    // 自分のタグの欄を変えた後。欄から直接ラジオを押すと、欄の change はその押下の途中に来る＝ここで節を描き直すと
    // 押した先が消えて効かない。ラジオの節は作り直さず、字と選べるかどうかだけを合わせる
    _artOnOwnTagChanged() {
        const own = document.querySelector('#art-pub-ad input[name="art-pub-adtag"][value="own"]');
        if (!this._artDraft) return;
        const ctx = this._artPublishContext();
        if (this._artFinishOn() && !!own !== !!ctx.ownTag) { // 登録した・消した: 選ぶ所の形が替わる。欄は上の1枚に在るので、ここを描き直しても押した先は消えない
            this._artRenderPubAd(ctx);
            return;
        }
        if (!own) return;
        own.disabled = !ctx.ownTag;
        const label = own.closest('.art-pub-radio');
        label.classList.toggle('is-disabled', !ctx.ownTag);
        label.querySelector('span').textContent = this._artOwnTagLabel(ctx.ownTag);
        const eff = this._artEffectiveAdTag(ctx);
        document.querySelectorAll('#art-pub-ad input[name="art-pub-adtag"]').forEach(r => { r.checked = r.value === eff; });
        const note = document.getElementById('art-pub-ad-note');
        if (note) note.textContent = this._artAdNoteText(eff);
        this._artRenderAdRow(ctx);
    }
    _artOwnTagLabel(tag) { return `自分の Amazon アソシエイト ID（${tag || '未登録'}）`; }
    _artAdNoteText(eff) {
        if (eff === 'unset') return 'ID が未登録でも、Amazon のリンクがあれば「広告」ラベルが出ます。';
        return eff === 'none' ? 'アソシエイト ID を付けないため、「広告」ラベルは出ません。'
            : '広告のリンクがある時は、記事の冒頭に「広告」ラベルを自動で表示します。';
    }

    // push しようとして公開先のリポジトリが未設定だった時、確かめの箱の［送り先を選ぶ］の後 (_runPublishExport が印を立てる)。
    // 送り先の節の在る公開パネルを、その記事で開く。一覧から push した時は記事を開いてから
    _artPickTargetIfAsked(id) {
        if (!this._pubTargetAsked) return;
        this._pubTargetAsked = false;
        if (this._artFinishOn()) { // 選ぶ所は「送り先の設定」＝記事を開かず、今の面の上に出す
            if (this._artBulkState().on) this._artExitBulk();
            this._artOpenTargetSheet({ focusRepo: true });
            return;
        }
        const m = document.getElementById('art-publish-modal');
        if (!m.classList.contains('show')) {
            if (!id || !this.publishArticleStore.get(id)) return;
            if (this._artBulkState().on) this._artExitBulk();
            this._artOpenEditor(id);
            this._artSetMode('edit');
            this._artOpenPublishPanel();
        }
        this._artTogglePubTarget(true);
        const repo = document.getElementById('publish-repo-select');
        if (repo) repo.focus();
    }

    async _artOpenPublishPanel() {
        const m = document.getElementById('art-publish-modal');
        if (!m) return;
        const done = document.getElementById('art-pub-done'); if (done) done.hidden = true;
        this._artLoadHubName();
        this._artPubTargetOpen = this._artPubTargetMissing(); // 送り先の切り替えは畳んで開く。GitHub で決め残しがある時だけ初めから開く
        m.removeAttribute('data-ov-kb-open'); // イシュー#742: 前に開いた時のキーボード中の印を残さない
        this._artRenderTags();
        this._artRenderPublishPanel();
        // 重なり管理役 (イシュー#367): 中 (md)。記事エディタ (publish-pages-modal) の上に data-layer で積まれる (旧 CSS の z-index 1150 は撤去)
        // イシュー#742: 狭幅 (<=900px) は中身の高さのシートとして下から出す (narrow:'fit')。切り替えは _artPubSheetOn
        const finFace = this._artFinishOn(); // artFinish: 全画面の面 (下から出るシートにしない)
        m.classList.remove('is-pushed', 'is-looking');
        if (finFace && this._artFinOgpOn()) this._artFinSetView('sp'); // 開き直した時は記事の姿から
        this._overlays().open(m, { kind: 'modal', size: finFace ? 'full' : 'md', hist: false, narrow: !finFace && this._artPubSheetOn() ? 'fit' : undefined });
        if (finFace) { this._artRenderTagRow(); this._artRenderPublishPanel(); this._artRenderFinPreview(); }
        this._surface().open('art-publish-modal', { close: (o) => this._artClosePublishPanel(o), extra: { articleId: this._artEditingId } });
    }

    // イシュー#742: スマホの公開パネルを中身の高さで下から出すかの切り替え (ハヘロが iPhone で使って承認するまで残す)。
    // 全員を前の形 (全画面) に戻す時は ART_PUB_SHEET_DEFAULT を false にする (1行)。
    // 端末ごと: localStorage 'bookshelf.flag.pubSheet' が '0' = 前の形・'1' = 新しい形・それ以外 = 既定。
    _artPubSheetOn() {
        const ART_PUB_SHEET_DEFAULT = true;
        try {
            const v = window.localStorage.getItem('bookshelf.flag.pubSheet');
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return ART_PUB_SHEET_DEFAULT;
    }

    _artClosePublishPanel({ fromHistory = false } = {}) {
        const m = document.getElementById('art-publish-modal');
        if (!m || !m.classList.contains('show')) return;
        m.removeAttribute('data-ov-kb-open');
        this._overlays().close('art-publish-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('art-publish-modal', { fromHistory });
    }

    async _artPublishFromPanel() {
        const go = document.getElementById('art-pub-go');
        if (this._artPublishCheck().blocked) { this._artRenderPublishPanel(); return; }
        if (go) go.disabled = true;
        try {
            const url = await this._artPublish();
            if (url) {
                const done = document.getElementById('art-pub-done');
                const a = document.getElementById('art-pub-url');
                if (a) { a.textContent = url; a.href = url; }
                if (done) done.hidden = false;
                const pm = document.getElementById('art-publish-modal');
                if (pm && this._artFinishOn()) { // artFinish: 同じ面が「pushしました」に変わる。URL は一番上＝下へ送った所から押した時も見えるように頭へ戻す
                    pm.classList.add('is-pushed');
                    pm.querySelector('.art-pub-content').scrollTop = 0;
                    this._artFinScrollTop();
                }
            }
        } finally {
            this._artRenderPublishPanel();
        }
        this._artPickTargetIfAsked(this._artEditingId);
    }

    async _artCopyPublishUrl() {
        const a = document.getElementById('art-pub-url');
        const url = a ? a.textContent : '';
        if (!url) return;
        try { await navigator.clipboard.writeText(url); toast('記事の URL をコピーしました。', { type: 'success' }); }
        catch (_) { toast('コピーできませんでした。URLを選んでコピーしてください。', { type: 'error' }); }
    }

    // ===== 一覧の行の ⋯ (イシュー#779) =====
    _artToggleRowMenu(id, btn) {
        const menu = document.getElementById('art-row-menu');
        if (!menu || !btn) return;
        const same = !menu.hidden && this._artRowMenuId === id;
        this._artCloseRowMenu();
        if (same) return;
        const a = this.publishArticleStore.get(id);
        if (!a) return;
        this._artRowMenuId = id;
        this._artRowMenuBtn = btn;
        // イシュー#906 案A: 操作の途中の記事は push・削除を押せない見た目＋理由 (title)
        { const busy = this._artIsBusy(id);
          for (const act of ['publish', 'del']) { const it = menu.querySelector(`[data-row-act="${act}"]`); if (it) { it.disabled = busy; if (busy) it.title = ART_BUSY_TITLE; else it.removeAttribute('title'); } } }
        // イシュー#785: 格子のカードでは push も ⋯ へ (前の形の行は行のボタンのまま)
        const cards = !!btn.closest('.pp-card');
        const pubItem = menu.querySelector('[data-row-act="publish"]');
        if (pubItem) {
            pubItem.hidden = !cards;
            pubItem.dataset.act = a.published ? 'republish' : 'publish';
        }
        // イシュー#966: ⋯ に「管理画面で開く」(読む場の /me?tab=posts)。送り先が GitHub なら出さない
        const adminItem = menu.querySelector('[data-row-act="admin"]');
        if (adminItem) {
            // artFinish: push 済みの記事だけに出す (未push の記事は管理画面に無い)
            const url = this._artPushTarget() === 'hub' && (!this._artFinishOn() || this._artPushState(a) !== 'unpushed') ? this._artHubAdminUrl() : '';
            adminItem.hidden = !url;
            if (url) adminItem.setAttribute('href', url); else adminItem.removeAttribute('href');
        }
        { const u = menu.querySelector('[data-row-act="url"]'); if (u) u.hidden = !(this._artFinishOn() && this._artPushedUrl(a)); } // artFinish: 記事の URL
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        if (typeof window.applyIcons === 'function') window.applyIcons(menu);
        this._placeAnchoredMenu(btn, menu);
        // イシュー#952: メニューのキー (↑↓・Home/End・Tab で閉じて⋯へ) は overlays の menuKeys に載せる (ホームの「…」と同じ型)。
        // Esc と枠外は今の口 (Surface.onEsc / isOutside) のまま = esc:false・backdrop:'ignore'
        if (window.overlays) window.overlays.open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', esc: false, backdrop: 'ignore', opener: btn, onClose: () => this._artCloseRowMenu() });
    }

    _artCloseRowMenu() {
        const menu = document.getElementById('art-row-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true; // 先に隠す = overlays の onClose から戻って来ても二重に閉じない
        if (window.overlays) window.overlays.close('art-row-menu');
        if (this._artRowMenuBtn && this._artRowMenuBtn.isConnected) this._artRowMenuBtn.setAttribute('aria-expanded', 'false');
        this._artRowMenuBtn = null;
    }

    // 中身は記事を開いた時の ⋯ (art-del) と同じ関数。終わったら一覧を描き直す
    async _artRowMenuAction(act) {
        const id = this._artRowMenuId;
        this._artCloseRowMenu();
        if (act === 'admin') return; // リンクそのものが新しいタブで開く (admin＝イシュー#966 の管理画面)
        if (act === 'url') { await this._artCopyArticleUrl(id); return; }
        if (!id || !this._isSyncReady()) return;
        if (act === 'publish') {
            await this._artPublishFromList(id);
        } else if (act === 'del') {
            const did = await this._artDelete(id);
            if (did) this._artRenderList();
        }
    }

    async _artPublishFromList(id) {
        await this._artPublishArticle(id);
        this._artPickTargetIfAsked(id);
    }

    async _artDelete(id) {
        return this._artRunExclusive(id, async () => {
            const a = this.publishArticleStore.get(id);
            // push 済みの記事の削除 (ADR-099): ハブならハブの記事を消してから削除する (R2 と索引から即座に消える)。
            // 自前公開 (GitHub) は記事だけ削除し、公開先のページは残る (次の push でも消えない＝送るのは選んだ記事だけ・#896)。
            const wasPublished = !!(a && a.published);
            const viaHub = wasPublished && this.exporter._resolvePublishConfig().target === 'hub';
            const note = viaHub ? '\nAsayake Reads からも消えます。'
                : (wasPublished ? '\n自分の GitHub のページは残ります。消す時は、GitHub のリポジトリで消します。' : '');
            const ok = await confirmDialog({ title: '記事を削除', message: `「${a ? a.title : ''}」を削除します。取り消せません。${note}`, okLabel: '削除', danger: true });
            if (!ok) return false;
            this._artBeginBusy(id, '削除しています…');
            if (viaHub) {
                // published=false にしてから、ハブの記事を消す。失敗したら公開状態を戻し、記事は削除しない。
                try { await this.publishArticleStore.update(id, { published: false }); }
                catch (e) { toast('保存に失敗: ' + e.message, { type: 'error' }); return false; }
                // export→失敗時ロールバックの共通実体 (_artPublishArticle と共通化・イシュー#374案D)
                const r = await this._artExportOrRollback(id, true, { op: 'unpublish' });
                if (!r.ok) {
                    if (r.rollbackFailed) {
                        toast('公開の状態を戻せず、一覧の表示が実際と違う事があります。', { type: 'error' });
                    }
                    this._artRenderList();
                    return false;
                }
            }
            try {
                await this.publishArticleStore.remove(id);
            } catch (e) {
                toast('削除できませんでした。保存先への接続を確認してください。', { type: 'error' });
                console.error('記事の削除に失敗:', e);
                return false;
            }
            // 送る時の合わせで、別の端末が直していた記事が保存先から戻って来た＝消さずに残した (まとめての削除と同じ知らせ)
            if (this.publishArticleStore.get(id)) {
                toast(`「${a ? a.title : ''}」は別の端末で変更されていたため残しました。`, { type: 'warn' });
                this._artRenderList();
                return false;
            }
            // イシュー#599・#785: 削除した記事の下書き・新規の印・一覧の絵の控えと URL を消す (まとめての削除と同じ後始末)
            this._artForgetDeleted([id]);
            toast(`「${(a && a.title) || '無題の記事'}」を削除しました。`, { type: 'success' });
            return true;
        }, { kind: 'delete' });
    }

    async _artDuplicate(id) {
        try {
            const src = this.publishArticleStore.get(id);
            await this.publishArticleStore.duplicate(id);
            toast(`「${(src && src.title) || '無題の記事'}」を複製しました。`, { type: 'success' });
            // イシュー#779: 作った複製が条件に合わず見えなくならないよう、検索の語と絞り込みを消す
            this._artListResetQuery();
        } catch (e) {
            toast('複製できませんでした。保存先への接続を確認してください。', { type: 'error' });
            console.error('記事の複製に失敗:', e);
        }
    }

    // ===== プレビュー (ボタン式・ステップ1の判断: PublishArticleGenerator.build() の readBookMemo IO が
    // 本の冊数に比例するため、キー入力ごとのリアルタイム反映は避ける。旧 _ppPreview/_buildPreviewState と
    // 同じパターンで、メモリ上データ (未保存の編集も含む) から state を組み IO を最小化する) =====

    // プレビュー用の state をメモリ上のデータから組む (未保存編集も反映・未接続でも動く)。
    // 旧 _buildPreviewState (公開ページ管理 UI) と同一ロジック。
    // イシュー#1022: キャンバスとプレビューにも、公開した時と同じ条件で「広告」の1行を出す材料 (exporter と同じ値)。
    // 読めない時は null＝今までどおり出さない。
    _artAdNoticeAs() {
        try {
            const ex = this.exporter;
            return ex && typeof ex.adNoticeContext === 'function' ? ex.adNoticeContext() : null;
        } catch (_) { return null; }
    }

    _artBuildPreviewState() {
        const ud = this.userData || {};
        const shelves = ud.bookshelves || [];
        const metas = shelves.map(b => {
            const key = b.internalId || b.id;
            return {
                internalId: key, slug: b.id, name: b.name,
                description: b.description || '', isSpecial: !!b.isSpecial
            };
        });
        const allShelf = shelves.find(b => b.isSpecial);
        const bookshelfFiles = {};
        for (const b of shelves) {
            if (b.isSpecial) continue;
            const key = b.internalId || b.id;
            bookshelfFiles[key] = { books: b.books || [], notes: b.notes || {} };
        }
        return {
            library: { books: this.books || [] },
            // 除外の判定は generator の publishableLibMap に寄せる (公開の loadAll と同じ形の state・イシュー#669)
            exclusions: { excludedASINs: ((ud._storage && ud._storage.exclusions) || []).slice() },
            bookshelvesMeta: { bookshelves: metas },
            allBookshelf: { books: (allShelf && allShelf.books) || [] },
            bookshelfFiles,
            notes: ud.notes || {},
            privateSettings: ud.settings || {}
        };
    }

    async _artPreview() {
        if (!this._artDraft || !(this._artDraft.blocks || []).length) {
            toast('ブロックがありません。', { type: 'warn' });
            return;
        }
        this._artHidePreviewStall();
        // イシュー#156: 起動ハンドラ発火の計測点(1)。「起動処理」のまま秒数付き表示 (_artRunPreviewBuild
        // 側の1秒ティック) に切り替わらない＝容疑者①(_artRunPreviewBuild未到達)が濃厚、と実機1回で
        // 切り分けられるようにするため、_artRunPreviewBuild側の文言とあえて区別する。
        this._artSetPreviewProgress('生成中…（起動処理）');
        this._artOpenPreviewModal();
        await this._artRunPreviewBuild();
    }

    /** ストール表示の「再試行」ボタンから呼ばれる。新しい試行として _artPreview と同じ経路を再実行する。 */
    _artRetryPreview() {
        this._artHidePreviewStall();
        this._artSetPreviewProgress('生成中…（起動処理）');
        this._artRunPreviewBuild();
    }

    /**
     * generator.build() を実行し、進捗表示＋ストール検知を伴って結果をプレビューへ反映する (イシュー#143)。
     * 世代カウンタ (_artPreviewGeneration) で「このビルドが最新の試行か」を判定し、再試行で新しい
     * ビルドが始まった後に古いビルドの結果が遅れて到着しても表示を上書きしない。
     */
    async _artRunPreviewBuild() {
        const generation = (this._artPreviewGeneration || 0) + 1;
        this._artPreviewGeneration = generation;
        const isCurrent = () => this._artPreviewGeneration === generation;

        // イシュー#156: 段階トレース(世代単位)。ストール発火時に「最後に通過した段階名＋その段階に
        // 入ってからの経過ms」を画面へ必ず出すための記録。console.warnにも全trace配列を出す
        // (#153の「console.warnに段階名+経過msを残す」作法を踏襲・devtoolsを開かせない設計は画面表示側)。
        const trace = [];
        this._artPreviewTrace = trace;

        const tempArticle = { ...this._artDraft, id: this._artDraft.id || '_preview', slug: 'preview', publicId: 'preview' };
        const startedAt = Date.now();
        // (2) _artRunPreviewBuild 冒頭到達の計測点。容疑者①(未到達)は、この行に来ない限り
        // lastProgress/trace が更新されず、_artPreview側の「生成中…（起動処理）」表示のまま
        // 1秒ティックの秒数表示にも切り替わらないことで実機から判別できる。
        let lastProgress = { stage: 'build-entered' };
        let stageEnteredAt = startedAt;
        let stalled = false;
        let stallTimer = null;
        const stallMs = this._artPreviewStallMs || ART_PREVIEW_STALL_MS;
        const hardDeadlineMs = this._artPreviewHardDeadlineMs || ART_PREVIEW_HARD_DEADLINE_MS;

        // イシュー#163: timer-lag/timer-lag-summary は上の pushTrace(onProgress経路)を通さず、
        // trace への直接追記だけを行う専用経路にする。pushTrace は stageEnteredAt/lastProgress を
        // 更新し画面の段階表示(「この段階N秒」)に使われる副作用を持つため、タイマー凍結から復帰した
        // 瞬間に溜まった通知が一括発火すると、まさに診断したい場面で段階経過秒がリセットされ・
        // lastProgress が上書きされて段階表示が巻き戻る事故になる(実測前に静的解析で発見・②指摘)。
        // build完了後に遅延発火する通知もありうるが、その場合もここは trace への追記のみ＝
        // 画面文言・stall判定には一切影響しない。
        const pushTimerLagTrace = (info) => {
            trace.push({ ts: Date.now(), ...info });
            if (info.phase !== 'timer-lag-summary') return;
            const warnMs = this._artTimerLagWarnMs || ART_TIMER_LAG_WARN_MS;
            if (info.pending > 0 || info.maxLagMs >= warnMs) {
                console.warn(`[記事プレビュー] タイマー遅延を検知しました(生成自体は完了・診断用の記録): 発行${info.yields}件中${info.overCount}件が閾値超過・最大遅延${info.maxLagMs}ms・build完了時点で未発火${info.pending}件`, info);
            }
        };

        const pushTrace = (progress) => {
            stageEnteredAt = Date.now();
            trace.push({ ts: stageEnteredAt, ...progress });
        };
        pushTrace(lastProgress);

        const renderGenerating = () => {
            const elapsed = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
            const stageElapsedSec = Math.max(0, Math.round((Date.now() - stageEnteredAt) / 1000));
            const progressText = ART_PREVIEW_STAGE_LABEL(lastProgress);
            this._artSetPreviewProgress(`生成中…（${progressText}この段階${stageElapsedSec}秒・全体${elapsed}秒経過）`);
        };
        const tickTimer = setInterval(() => {
            if (!isCurrent()) { clearInterval(tickTimer); return; }
            if (!stalled) renderGenerating();
        }, 1000);
        const triggerStall = () => {
            if (!isCurrent() || stalled) return;
            stalled = true;
            const elapsed = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
            const stageElapsedMs = Date.now() - stageEnteredAt;
            this._artShowPreviewStall(lastProgress, elapsed, stageElapsedMs, trace);
        };
        // 個々の読込/変換ステップが返るたびにリセットされる検知 (連続する読込の谷間が長い場合に早期発見)。
        const scheduleStall = () => { clearTimeout(stallTimer); stallTimer = setTimeout(triggerStall, stallMs); };
        scheduleStall();
        // イシュー#160: tickTimer(setInterval)・stallTimer/hardDeadlineTimer(setTimeout)は、いずれも
        // メインスレッドが同期占有されている間はコールバック自体が発火しない(#153/#156の構造そのもの)。
        // onProgressは各同期ブロックの境界(reading/rendering各ステップ)で必ず呼ばれるため、そのたびに
        // (1)tickTimerの1秒待ちに依存せず画面文言を即時更新し、(2)hardDeadlineを既に過ぎていればタイマーの
        // 発火を待たずその場でstallを起こす、という自己回復を行う。「占有中はタイマーが発火しない」構造を
        // 前提に、次にJSが動く瞬間(=onProgress呼び出し時)を検知の代替トリガーにする設計。
        const onProgressTick = () => {
            if (!isCurrent()) return;
            if (stalled) return;
            if (Date.now() - startedAt >= hardDeadlineMs) { triggerStall(); return; }
            renderGenerating();
        };
        // ビルド開始からの絶対経過時間で発火する上限 (onProgressが何度呼ばれても消えない)。
        // イシュー#153: onProgressのたびにscheduleStallをリセットするだけでは、個々のステップが
        // stallMs未満で返り続ける限りビルド全体が何分かかっても検知されない欠陥があったため、
        // 個別リセット式のscheduleStallとは独立に、開始時刻を基準とする固定タイマーを併設する。
        // stallMsと同じ値にすると「遅いだけの正常系を誤検知しない」という個別検知の設計意図と
        // 矛盾する(実測に基づきstallMsの5倍=100秒を既定にした、ART_PREVIEW_HARD_DEADLINE_MS参照)。
        const hardDeadlineTimer = setTimeout(triggerStall, hardDeadlineMs);

        const finish = () => { clearTimeout(stallTimer); clearTimeout(hardDeadlineTimer); clearInterval(tickTimer); };

        try {
            const result = await this.publishArticleGenerator.build([tempArticle], {
                state: this._artBuildPreviewState(),
                adNoticeAs: this._artAdNoticeAs(),
                onProgress: (p) => { lastProgress = p; pushTrace(p); if (isCurrent() && !stalled) scheduleStall(); onProgressTick(); },
                onTimerLag: pushTimerLagTrace
            });
            finish();
            if (!isCurrent()) return; // 再試行で新しい世代が始まっている＝この結果は古い
            this._artHidePreviewStall();
            this._artHidePreviewProgress();
            const file = result.files.find(f => f.path === 'preview/index.html');
            if (file) {
                this._artSetPreview(file.content);
                pushTrace({ stage: 'dom' }); // (6) DOM反映完了の計測点
                // 長文メモの読み込みに失敗があっても生成は続行する (haltOnReadFailure を渡していない)。
                // 公開HTMLの中身は変えず、アプリ側の通知だけで気づけるようにする (イシュー#134)。
                if (result.articles[0] && result.articles[0].memoReadFailed) {
                    toast('一部の読書ノートを読み込めず、空欄で表示しています。', { type: 'warn' });
                }
                // 強調記号の解析が上限を超えた場合、一部が装飾なしで表示される (イシュー#153)。
                // console.warnだけでは本人が気づけないため、memoReadFailedと同じ作法でtoastも出す
                // (公開HTMLの中身は変えず通知だけ)。
                if (result.articles[0] && result.articles[0].markdownDegraded) {
                    toast('長文の一部を、装飾なしで表示しています。', { type: 'warn' });
                }
            } else {
                // ui-standards FB-04: 何が起きたか (errors 全件、無ければその事実自体) ＋ 次の一手を必ず出す。
                // result.errors[0] || '' で理由が空欄のまま出ていた設計が原因究明を遅らせた反省 (イシュー#152)。
                const reason = result.errors.length > 0
                    ? result.errors.map(e => BookshelfEscape.escapeHtml(e)).join('<br>')
                    : '生成結果にプレビュー用のページが含まれていませんでした（原因不明）。';
                this._artHidePreviewProgress();
                this._artSetPreview(`<p style="padding:1rem;font-family:sans-serif;color:#a33">プレビューを生成できませんでした。<br>${reason}<br>通信を確かめて、プレビューを開き直します。</p>`);
            }
        } catch (e) {
            finish();
            if (!isCurrent()) return;
            this._artHidePreviewStall();
            this._artHidePreviewProgress();
            this._artSetPreview(`<p style="padding:1rem;font-family:sans-serif;color:#a33">プレビューに失敗しました。<br>${BookshelfEscape.escapeHtml(e.message)}<br>通信を確かめて、プレビューを開き直します。</p>`);
        }
    }

    /**
     * ストール検知の発火時表示 (ui-standards FB-04: 何が起きたか＋次にどうすればよいか)。
     * イシュー#156: 「最後に通過した段階名＋その段階に入ってからの経過ms」を画面メッセージに必ず出す
     * (console だけに出す設計にしない＝devtools を開かせずに実機1回で読める形にするのが本計装の核)。
     * stageElapsedMs/trace は省略可 (既定 undefined/[]) — 呼び出し元を増やさず既存動作も壊さない。
     */
    _artShowPreviewStall(lastProgress, elapsedSec, stageElapsedMs, trace) {
        // イシュー#153/#156: 段階名 (reading/rendering/assembling 等) と経過ms・全trace配列を
        // console にも必ず残す。本人が実機で1回試すだけで「どの段階で何ms掛かったか」を後から拾える最後の砦。
        console.warn(`[記事プレビュー] 生成が停止しています。最終段階=${lastProgress.stage || '不明'} 全体経過=${elapsedSec}秒 この段階の経過=${stageElapsedMs ?? '不明'}ms`, { lastProgress, trace });
        this._artHidePreviewProgress();
        const el = document.getElementById('pp-preview-stall');
        const msgEl = document.getElementById('pp-preview-stall-msg');
        if (!el || !msgEl) return;
        const stageText = ART_PREVIEW_STAGE_LABEL(lastProgress);
        const stageLabel = stageText ? stageText.replace(/・$/, '') : (lastProgress && lastProgress.stage) || '不明';
        const progressText = stageElapsedMs != null
            ? `（最後に通過した段階「${stageLabel}」に入ってから${stageElapsedMs}ms経過）`
            : (stageText ? `（最後の進捗: ${stageLabel}）` : '');
        msgEl.textContent = `プレビューの生成が止まっているようです（全体${elapsedSec}秒経過${progressText}）。\n通信が不安定な可能性があります。`;
        el.hidden = false;
    }

    _artHidePreviewStall() {
        const el = document.getElementById('pp-preview-stall');
        if (el) el.hidden = true;
    }

    _artSetPreview(html) {
        const old = document.getElementById('pp-preview-frame');
        if (!old) return;
        // WebKit は同じ iframe への srcdoc 再代入をセッション履歴に積み、スマホの「戻る」が iframe 側で消費されて
        // プレビューが閉じなかった (イシュー#284 A30)。キャンバスと同じく新しい要素へ差し替える
        const frame = old.cloneNode(false);
        frame.removeAttribute('srcdoc');
        frame.srcdoc = html || '<p style="padding:1rem;color:#5b6270;font-family:sans-serif">「プレビュー」を押すと表示されます</p>';
        old.replaceWith(frame);
    }

    // イシュー#161: #160でブロック境界ごとに進捗表示を更新するようにしたため、進捗のたびに
    // frame.srcdoc(iframe再パースを伴う)へ代入する回数が実測で5倍(2回→10回)に増えていた
    // (②見立て4)。進捗の「文言更新」は親DOM(#pp-preview-progress)への同期textContent書き換えに
    // 変え、iframeの破棄・再生成は generator の最終結果反映(_artSetPreview)時の1回だけに戻す。
    _artSetPreviewProgress(text) {
        const el = document.getElementById('pp-preview-progress');
        const msgEl = document.getElementById('pp-preview-progress-msg');
        if (!el || !msgEl) return;
        msgEl.textContent = text;
        el.hidden = false;
    }

    _artHidePreviewProgress() {
        const el = document.getElementById('pp-preview-progress');
        if (el) el.hidden = true;
    }

    _artOpenPreviewModal() {
        const m = document.getElementById('pp-preview-modal');
        if (!m) return;
        const btn = document.getElementById('pp-preview-device');
        const stage = m.querySelector('.pp-preview-stage');
        if (btn) { btn.dataset.mode = 'desktop'; btn.innerHTML = '<span class="h-icon" data-icon="smartphone" data-icon-size="14"></span>モバイル幅'; }
        if (stage) stage.classList.remove('pp-stage-mobile');
        // 重なり管理役 (イシュー#367): 全画面 (full)。公開パネル/記事エディタの上に data-layer で積まれる (旧 CSS の z-index 1200 は撤去)
        this._overlays().open(m, { kind: 'modal', size: 'full', hist: false, sizeTarget: '.pp-preview-dialog' });
        if (typeof window.applyIcons === 'function') window.applyIcons(m);
        this._surface().open('pp-preview-modal', { close: (o) => this._artClosePreviewModal(o), extra: { articleId: this._artEditingId } });
    }
    _artClosePreviewModal({ fromHistory = false } = {}) {
        this._overlays().close('pp-preview-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('pp-preview-modal', { fromHistory });
        // 進行中のビルド (進捗表示/ストール検知タイマー) を無効化する。build() 自体は裏で続いてよいが、
        // 結果が来ても閉じた後のプレビューへは反映しない (イシュー#143)。
        this._artPreviewGeneration = (this._artPreviewGeneration || 0) + 1;
    }
    _artTogglePreviewDevice() {
        const btn = document.getElementById('pp-preview-device');
        const stage = document.querySelector('#pp-preview-modal .pp-preview-stage');
        if (!btn || !stage) return;
        const toMobile = btn.dataset.mode === 'desktop';
        btn.dataset.mode = toMobile ? 'mobile' : 'desktop';
        stage.classList.toggle('pp-stage-mobile', toMobile);
        btn.innerHTML = toMobile
            ? '<span class="h-icon" data-icon="monitor" data-icon-size="14"></span>PC 幅'
            : '<span class="h-icon" data-icon="smartphone" data-icon-size="14"></span>モバイル幅';
        if (typeof window.applyIcons === 'function') window.applyIcons(btn);
    }

    // ===== U7の移し残し(イシュー#291「進む」で記事側の面を開き直す10メソッド)をU8fでここへ移動 =====
    // イシュー#547 (U8f・②指示): U7(#525)の_art*138メソッド移動の対象に入っていなかった
    // _reopenArt*クラスタ(「進む」での記事エディタ面の開き直し)を、U8を移し残しなしで閉じるために
    // ここへ追加した(移動のみ・本文は1行も書き換えていない・既存のメソッドは1つも変更していない)。
    // 呼び出し元(bookshelf.js側の_navReopen。this.xxxのまま無変更)はdocs/char/u8f-step1-scope.md §2参照。

    // イシュー#291: 「進む」で記事のブロック全画面(フォーム)を開き直す。記事自体(articleId)が
    // 開いていなければ publish-pages-modal → 該当記事の順に積み直してから対象ブロックを開く。
    async _reopenArtFs(state) {
        if (!(await this._reopenArtContext(state))) return;
        const blockId = state.blockId;
        const block = blockId && (this._artDraft.blocks || []).find((b) => b.id === blockId);
        if (!block) return;
        this._artEditBlock(block.id);
    }

    // イシュー#291: 記事一覧・記事閲覧/編集状態を state.articleId から積み直す共通処理。
    // publish-pages-modal(一覧)が開いていなければ開き、_artEditingId が対象と違えば開き直す。
    // 戻り値 false = articleId が無い、または記事が見つからない(開き直せない)。
    async _reopenArtContext(state) {
        const id = state && state.articleId;
        const showEditorIfHidden = () => { if (document.getElementById('art-edit-view').hidden) this._artShowEditor(); };
        if (id == null) {
            // 新規記事(自動保存の600msデバウンス前)は push 時点では articleId が未確定。進むで
            // 着地するまでの間に自動保存が完了して確定することがあるため、articleId の有無ではなく
            // 「その下書きが(同じ _artDraft のまま)まだ開いているか」で判定する。
            if (!(this._artDraft && document.getElementById('publish-pages-modal').classList.contains('show'))) return false;
            showEditorIfHidden();
            if ((state.artMode === 'edit' || this._artFinishOn()) && this._artMode !== 'edit' && this._artMode !== 'form') this._artSetMode('edit');
            return true;
        }
        if (!document.getElementById('publish-pages-modal').classList.contains('show')) {
            await this.openPublishPagesModal();
        }
        if (this._artEditingId !== id || !this._artDraft) {
            const exists = this.publishArticleStore.get(id);
            if (!exists) {
                // イシュー#468 (②指示a): ストアに無いidで開いた(保存前の仮idで再読込・既に削除済み等)。
                // 白画面/例外にせず #/publish へ replace して一覧を出す(一覧モーダルは既に開いている)
                if (this.router) this.router.navigatePublish(null, { replace: true });
                return false;
            }
            this._artOpenEditor(id);
        } else {
            // 戻るで _artShowList まで戻った後の「進む」: 同じ記事はまだ開いているが
            // 一覧ビューに表示が切り替わっているため、編集ビューを再表示する(push し直すのは
            // _artShowEditor 自身・_modalHistPush の二重オープン防止で安全・イシュー#291)。
            showEditorIfHidden();
        }
        if ((state.artMode === 'edit' || this._artFinishOn()) && this._artMode !== 'edit' && this._artMode !== 'form') this._artSetMode('edit');
        return true;
    }

    // イシュー#291: 記事閲覧状態(art-viewing)を開き直す。
    async _reopenArtViewing(state) { await this._reopenArtContext(Object.assign({}, state, { artMode: 'view' })); }
    // イシュー#291: 記事編集状態(art-edit-mode)を開き直す。
    async _reopenArtEdit(state) { await this._reopenArtContext(Object.assign({}, state, { artMode: 'edit' })); }

    // イシュー#291: ＋追加シート(art-add-sheet)を開き直す。
    async _reopenArtAddSheet(state) {
        if (!(await this._reopenArtContext(state))) return;
        const idx = typeof state.menuIndex === 'number' ? state.menuIndex : (this._artDraft.blocks || []).length;
        this._artOpenAddSheet(idx);
    }
    // イシュー#291: 見た目シート(art-look-sheet)を開き直す。
    async _reopenArtLookSheet(state) {
        if (!(await this._reopenArtContext(state))) return;
        this._artOpenLookSheet();
    }
    // イシュー#784: タグを選ぶ画面(art-tag-sheet)を開き直す。下の「仕上げと送信」は、先に art-publish-modal の段が開き直している。
    async _reopenArtTagSheet(state) {
        if (!(await this._reopenArtContext(state))) return;
        this._artOpenTagSheet();
    }
    // イシュー#291: 本棚ブロックの引き出しシート(art-sheet)を開き直す。
    async _reopenArtSheet(state) {
        if (!(await this._reopenArtContext(state))) return;
        if (state.menuBlockId) this._artActiveShelfBlockId = state.menuBlockId;
        // イシュー#330: 「進む」で開き直す時は開くtransitionを無効化する(②決裁2026-10-23)。
        this._histNoAnimOnce(document.getElementById('art-drawer'));
        this._artOpenSheet();
    }
    // イシュー#291: 公開パネル(art-publish-modal)を開き直す。
    async _reopenArtPublishPanel(state) {
        if (!(await this._reopenArtContext(state))) return;
        this._artOpenPublishPanel();
    }
    // イシュー#291: プレビュー(pp-preview-modal)を開き直す。
    async _reopenArtPreview(state) {
        if (!(await this._reopenArtContext(state))) return;
        this._artOpenPreviewModal();
    }
    // イシュー#291: ブロック⋯メニュー(art-blk-menu)・記事⋯メニュー(art-more-menu)・見出しメニュー
    // (mde-heading-menu)は、開くのに iframe 内 DOM 要素(アンカー位置)が要るため、メニュー自体の
    // 再現は見送り、親の記事編集状態まで開き直す(メニューは開かない)。D06 の history.back() は
    // 呼ばない(呼ぶと「一瞬映って消える」が残るため・②指示)。
    async _reopenArtContextOnly(state) { await this._reopenArtContext(Object.assign({}, state, { artMode: 'edit' })); }
}

const _artEditorDescriptors = Object.getOwnPropertyDescriptors(_ArticleEditorMethods.prototype);
delete _artEditorDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _artEditorDescriptors);
