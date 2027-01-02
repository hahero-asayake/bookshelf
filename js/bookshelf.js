// Virtual Bookshelf - Main JavaScript
// Debug flag system
const DEBUG = false; // Set to false for production

// kindle_bookshelf_exporter 拡張の配布URL。未確定の間は空文字（取込モーダルではリンク非表示・代替文言を表示）
// iOS 完成版「Kindle取込ショートカット」の配布URL。未確定の間は空文字（追加ボタン非表示・代替文言を表示）
const KINDLE_SHORTCUT_URL = '';
// 各レーンの毎回操作に添える操作GIFのURL。空のレーンはスロットを描画しない（空箱を出さない）
const KINDLE_IMPORT_MEDIA = { ios: '', android: '', pc: '' };

// 記事エディタ: メモリ反映は即時のまま、リモートPUTだけこの間隔でデバウンスする (イシュー#142)。
// 編集のたび GitHub へ直接コミットしていた (2秒間隔・履歴が汚れる) のを解消する。
const ART_REMOTE_FLUSH_DEBOUNCE_MS = 10000;
// イシュー#387 (ADR-137): 見た目の好み (表示系設定) は端末ごとに覚える＝localStorage のみに置き、同期先 (private/settings.json) へは書かない。
// それ以外の settings と bookOrder は全端末共通で、キー (本棚) ごとの更新時刻 settings._updatedAt で新しい方を採る。
const DEVICE_SETTING_KEYS = ['sortOrder', 'sortDirection', 'sortDirections', 'defaultView', 'coverSize', 'booksPerPage', 'paneState', 'memoVisibility', 'starOverlay', 'starVisibility', 'detailSectionOrder', 'hiddenPluginButtons', 'pluginButtonLabel', 'bookMemoOpenWith', 'kindleOpenWith', 'filterItems'];
const DEVICE_SETTINGS_STORAGE_KEY = 'virtualBookshelf_deviceSettings';
// 並び順を選んだ時の初めの向き (イシュー#1132)。カスタム順は向きを持たないので、ここに無い
const SORT_START_DIRECTION = Object.freeze({ acquiredTime: 'desc', title: 'asc', authors: 'asc' });
const ART_LOCAL_DRAFT_PREFIX = 'bookshelf_art_draft_';
// 保存先とこの端末の両方が変わった時の選択ダイアログの定義 (イシュー#635)。気づいた場面 (読込時＝#load-conflict-dialog・
// 書き込み時＝#sync-conflict-dialog・長文メモ＝#memo-conflict-dialog) によらず、題・本文・ボタン・並び・最初のフォーカスはここから出す (_showConflictChoiceDialog)。
// 読み込む・上書きはどちらも片方の変更を消すので危険な操作の見た目。最初のフォーカス (Enter) は何も消えない「書き出す」。
// Esc・枠外クリックは選ばずに閉じる。読込時・書き込み時とも同じ3つを出す (書き込み時の上書きはイシュー#645 から)
const CONFLICT_DIALOG = Object.freeze({
    title: '保存先とこの端末の両方が変わっています',
    // 起きた事は題が言い、「書き出す」は最初のボタン＝本文は消える物だけを言う (イシュー#956・ui-standards CP-08)
    message: () => '選ばなかった方の変更は消えます。',
    // まとめ保存の箱に「両方で変えた所」の行が出る時の本文 (イシュー#1197)。行に出た所だけが消えると読ませない
    messageWide: '選ばなかった方は、ほかの変更も消えます。',
    choices: Object.freeze([
        { value: 'remote', cls: 'cfm-remote', variant: 'btn-danger', label: '保存先の内容を読み込む' },
        { value: 'local', cls: 'cfm-local', variant: 'btn-danger', label: 'この端末の内容で保存先を上書き' },
        { value: 'export', cls: 'cfm-export', variant: 'btn-primary', label: 'この端末の内容を書き出す' }
    ]),
    first: 'export',
    exported: 'この端末の内容を書き出しました。',
    // 書き込み時に上書きを選んだが、保存先を読み直せなかった時 (何も書いていない・選び直せる)
    overwriteFailed: '保存先を読み込めず、上書きを止めました。通信が戻ったら選び直してください。',
    // 本文の上に出す、両方が違う値にした所 (イシュー#1197)。分からない時は行ごと出さない
    place: (what) => `両方で変えた所：${what}`
});
// 食い違いの箱で、何がぶつかったかを言う字 (イシュー#1197)。notes.json の欄の名前・保存先のファイル → 画面の字と同じ語
const CONFLICT_NOTE_FIELDS = Object.freeze({
    memo: 'ひとこと', rating: '評価', readDate: '読了日', readMark: '読了日', hasDetailMemo: '読書ノート', hideMemo: '記事に載せる項目', hideDetailMemo: '記事に載せる項目'
});
const CONFLICT_FILES = Object.freeze({
    'private/library.json': '蔵書', 'private/exclusions.json': '除外した本', 'private/bookshelves.json': '本棚の一覧',
    'private/settings.json': '設定', 'private/main.json': 'ホーム'
});

// 本の引き出し (900px超) をユーザーが畳んだかどうかの記憶キー (イシュー#168)。
// 900px以下は毎回閉じたボトムシートから始まる設計のため対象外 (_artIsDrawerNarrow 参照)。
const ART_DRAWER_COLLAPSE_KEY = 'bookshelf_art_drawer_collapsed';
// ハブの管理画面の［編集］で着いた記事の publicId を、保存先に接続するまで持つ (イシュー#966・開いたら消す)
const ART_LAND_PID_KEY = 'bookshelf_land_pid';

// 公開パネルの記事行から自分のハブ本棚トップへの導線 (イシュー#345 C案)。宣伝文言は並行中の
// コンセプト整理イシュー(#344)が未決のため仮置き。確定後はここ1箇所を差し替える
// (js/publish-article-generator.js の CTA_TO_* と対になる定数・ビルド無しのため手動同期)。
const ART_PP_HUB_LINK_TEXT = 'Asayake Reads で見る';

// イシュー#268: 見たまま編集の編集状態でキャンバス (iframe) 内へ注入する部品のCSS。
// 生成器の .blk の box-model (margin/padding) は一切変えない＝outline と absolute/行の追加だけ。
// 色は記事の配色トークン (--acc/--line/--sub) を使い、どの配色12案の上でも馴染ませる。
const ART_CANVAS_CHROME_CSS = `
.art-cv-blk{position:relative;outline:1.5px dashed var(--acc);outline-offset:4px;border-radius:6px;padding-top:26px}
.art-cv-ops{position:absolute;top:-14px;right:4px;z-index:10}
.art-cv-grip{position:absolute;top:-32px;left:4px;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;background:var(--bg);border:1px solid var(--line);color:var(--sub);cursor:grab;padding:0;touch-action:none;z-index:10}
.art-cv-grip:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
.art-cv-dragging{opacity:.45}
body.art-cv-pc .art-cv-ops{top:-32px}
.art-cv-dropline{position:absolute;height:2px;background:var(--acc);border-radius:1px;pointer-events:none;z-index:20}
/* イシュー#288(ハヘロ2026-10-19 03:51決裁): 種別アイコン+文言+⋯を1つの不透明ピルに統合。
   枠の上辺の線上(つまみと同じ型・負のtopで枠の外側)、つまみ(左)とは左右反対側。タップ領域は縦28px+外側8pxの::afterで44px以上。 */
.art-cv-more{position:relative;display:inline-flex;align-items:center;gap:4px;height:28px;min-height:28px;padding:0 10px;border-radius:999px;background:var(--bg);border:1px solid var(--line);color:var(--fg2);cursor:pointer;font-size:12px;font-weight:600;white-space:nowrap;box-sizing:border-box}
.art-cv-more svg{width:14px;height:14px;flex:0 0 auto}
.art-cv-more::after{content:'';position:absolute;inset:-8px}
.art-cv-ins{min-height:44px;display:flex;align-items:center;justify-content:center;margin:0 0 8px}
.art-cv-ins-btn{min-height:44px;min-width:44px;padding:0 16px;border-radius:999px;border:1.5px solid var(--acc);background:var(--bg);color:var(--acc);display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;font-size:13px;font-weight:700}
/* イシュー#442 07項目(②承認済み採用): 「ここに追加」はホバー/フォーカス時だけ表示(常時点線を解消)。
   既存の.book-item:hover .drag-handleと同型。ホバー不可(タッチ)端末は従来どおり常時表示のまま(安全側)。
   イシュー#770 (#759-3): 切り替え① artSix が on (body.art-cv-six) の時は隠さず常に見せる。 */
/* イシュー#1065 artFinish: ブロックの間は細い線＋小さな＋ (常に見える)。押せる所は 44px のまま、丸だけ小さく見せる。
   PC はつまみ (左上) と種類の札 (右上) が線と同じ高さに来るので、線を中ほどだけに引いて重ねない。 */
.art-cv-ins-line{position:relative}
.art-cv-ins-line::before{content:'';position:absolute;left:0;right:0;top:50%;border-top:1px solid var(--line)}
body.art-cv-pc .art-cv-ins-line::before{left:150px;right:150px}
.art-cv-ins-line .art-cv-ins-btn{position:relative;width:44px;height:44px;padding:0;border:0;background:none}
.art-cv-ins-dot{width:26px;height:26px;border-radius:50%;border:1px solid var(--line);background:var(--bg);display:grid;place-items:center;box-sizing:border-box}
.art-cv-ins-btn:hover .art-cv-ins-dot,.art-cv-ins-btn:focus-visible .art-cv-ins-dot{border-color:var(--acc)}
@media (hover:hover) and (pointer:fine){
body:not(.art-cv-six) .art-cv-ins-btn{opacity:0;transition:opacity .12s}
.art-cv-ins:hover .art-cv-ins-btn,.art-cv-ins:focus-within .art-cv-ins-btn{opacity:1}
}
/* イシュー#770 (#759-5・案B): 切り替え① artSix が on なら空のブロックに薄い地と角丸を付ける。灰色の点線は付けない (線は .art-cv-blk の青い点線1本) */
body.art-cv-six .art-cv-empty{border-radius:8px;background:rgba(61,82,255,.035)}
.art-cv-empty{min-height:64px;padding-top:26px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;box-sizing:border-box}
.art-cv-empty-guide{display:inline-flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:38px;border:none;background:transparent;color:var(--sub);font:inherit;font-size:13px;cursor:pointer;padding:8px;text-align:center}
.art-cv-empty-guide:hover{color:var(--acc)}
.art-cv-empty-editing{display:block}
.art-cv-ta{display:block;width:100%;min-height:120px;font:inherit;font-size:16px;line-height:1.9;color:var(--txt);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 10px;resize:none;overflow:hidden}
.art-cv-ta:focus{outline:2px solid var(--acc);outline-offset:1px}
.article>h1{cursor:text}
.article>h1.art-cv-h1-ph::before{content:attr(data-ph);color:var(--sub)}
/* 題の欄: 枠と余白の分だけ外へ広げる＝字の位置と折り返す幅が、読む時の題と同じ (イシュー#1189) */
.art-cv-title{display:block;font:inherit;font-size:34px;line-height:1.28;font-weight:700;color:var(--txt);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:2px 8px;margin:-3px -9px 9px;width:calc(100% + 18px);resize:none;overflow:hidden;overflow-wrap:break-word}
@media(max-width:640px){.art-cv-title{font-size:26px;line-height:1.4}}
`;

// 記事プレビューのストール検知 (イシュー#143・#153)。build() が失敗も成功もせず無期限に pending
// した場合、「生成中…」が永久に残ってしまう。二段構え: (1) 進捗 (長文メモの読込完了) が一定時間
// まったく進まないことで発火する検知＝10冊×遅い回線のような正常系(遅いだけ)を誤ってストール扱い
// しない。(2) それとは独立に、ビルド開始からの絶対経過時間で必ず発火する検知＝onProgressが
// stallMs未満の間隔で呼ばれ続ける限り(1)が永久にリセットされてしまう欠陥(イシュー#153実測)を
// 構造的に塞ぐ。テストから注入できるよう VirtualBookshelf インスタンスの
// _artPreviewStallMs を優先し、無ければこの既定値を使う。
const ART_PREVIEW_STALL_MS = 20000; // 20秒: 目安値 (issue依頼のとおり)

// (2)の全体上限は(1)と別値にする(イシュー#153差し戻し対応)。同じ値だと「遅いだけの正常系を
// 誤検知しない」という(1)の設計意図と矛盾する(20秒で(2)が必ず発火し、10冊×遅い回線のような
// 正常系でもストール表示に落ちてしまう)。実測(Playwright, 直列読込のため理論値と一致):
// 10冊×500ms/冊=5013ms、50冊(「まとめて追加」のconfirm閾値, js/bookshelf.js:9083)×2000ms/冊
// (ADR-081実測の通常応答上限)=100018ms。実運用最悪ケースの100秒を上回る値として stallMs の
// 5倍(100秒)を採用する。テストから注入できるよう _artPreviewHardDeadlineMs を優先する。
const ART_PREVIEW_HARD_DEADLINE_MS = ART_PREVIEW_STALL_MS * 5; // 100秒

// イシュー#163: timer-lag-summary(build完了時点の集計)からconsole.warnを出すかどうかの閾値。
// generator側の個別記録閾値(250ms、ART_TIMER_LAG_EVENT_MS)は「trace肥大抑制」用の細かい粒度で、
// 重い記事では次ブロックの同期処理時間が乗るだけで健全時でも超えうる(実測で確認済み)。ここは
// 「人間に警告する」ための粗い粒度＝pending(build完了時点で未発火)が残るか、桁が秒単位に達した
// 場合だけに絞り、健全時の誤警告(診断ノイズ)を避ける。テストから注入できるよう
// _artTimerLagWarnMs を優先する(既存の stallMs/hardDeadlineMs と同じ作法)。
const ART_TIMER_LAG_WARN_MS = 5000;

// build()のonProgressが伝える段階 (イシュー#153: 「生成中…」に段階名を出し、本人が1回試すだけで
// どこで時間が掛かっているか分かるようにする)。
// イシュー#156: #153時点は stage (reading/rendering/assembling) のみだった解像度を上げ、
// build-entered(_artRunPreviewBuild到達)・dom(DOM反映完了)・各stageのphase(fetch-start/headers/
// body-done・block-start/block-done)まで文言に出す。フィールドが無い呼び出し(古いテスト等)でも
// 従来どおりの大枠文言にフォールバックする (後方互換)。
const ART_PREVIEW_STAGE_LABEL = (progress) => {
    if (!progress) return '';
    if (progress.stage === 'build-entered') return '生成準備中・';
    if (progress.stage === 'reading') {
        const base = progress.total > 0 ? `読書ノート ${progress.done}/${progress.total} 読込中` : '読書ノート読込中';
        if (progress.phase === 'fetch-start') return `${base}（${progress.adapterKind || ''}へ問合せ中）・`;
        if (progress.phase === 'headers') return `${base}（応答ヘッダ受信・本文待ち）・`;
        if (progress.phase === 'body-done') return `${base}（本文受信完了）・`;
        return `${base}・`;
    }
    if (progress.stage === 'rendering') {
        // イシュー#161: block-start/block-done が同一文言だったため、実機報告「ブロック3: shelf」が
        // どちらの段階か区別できなかった(停止位置の曖昧さの根本原因)。文言を分け、shelf内部の
        // sub-phase・yield待ち区間も出す(コンソール・タイマー非依存＝同期的な文言生成のみ)。
        const blk = `ブロック${(progress.blockIndex ?? 0) + 1}: ${progress.blockType || ''}`;
        if (progress.phase === 'helpers-start') return 'ヘルパー準備中・';
        if (progress.phase === 'helpers-ready') return 'ヘルパー準備完了・';
        if (progress.phase === 'block-start') return `Markdown変換開始（${blk}）・`;
        if (progress.phase === 'shelf-items-start') return `本棚内訳生成中（${blk}・0/${progress.itemsTotal ?? 0}冊）・`;
        if (progress.phase === 'shelf-item-done') return `本棚内訳生成中（${blk}・${(progress.itemIndex ?? 0) + 1}/${progress.itemsTotal ?? 0}冊完了）・`;
        if (progress.phase === 'shelf-assemble-done') return `本棚ブロック結合完了（${blk}）・`;
        if (progress.phase === 'block-done') return `Markdown変換完了（${blk}・次段階へ移行待ち）・`;
        if (progress.phase === 'yield-start') return `次ブロックへ移行待ち（${blk}）・`;
        if (progress.phase === 'yield-done') return `次ブロックへ移行完了（${blk}・復帰経路:${progress.resumedBy || '不明'}）・`;
        return 'Markdown変換中・';
    }
    if (progress.stage === 'assembling') return 'ページ組立中・';
    if (progress.stage === 'dom') return '画面反映中・';
    return '';
};
// unit テストから直接検証できるよう公開 (イシュー#156・純粋関数として window に出す制約は
// extractAppVersionFromHtml と同様、tests/unit/*.test.js が import する ESM 評価では
// トップレベル const がグローバルスコープへ出ないため)。
if (typeof window !== 'undefined') window.ART_PREVIEW_STAGE_LABEL = ART_PREVIEW_STAGE_LABEL;

// アプリ本体の新バージョン検知 (イシュー#143・仮説a-1対策)。
// SW の updatefound は「load 時に reg.update() を1回呼ぶ」だけで、開きっぱなしのタブに新しい
// ?v= が届く経路が無かった (SW 自身のバイトが変わらない限り updatefound は発火しない)。
// index.html を no-store で取り直し、埋め込まれた js/bookshelf.js の ?v= を現在ロード中の値と
// 比較することで、SW の更新有無に依存せず検知する。E2E 環境で SW が動かなくても検証できる。
const APP_VERSION_CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5分: 更新頻度に対して十分短く、負荷にならない値

// html 文字列からアプリのバージョン識別子 (js/bookshelf.js の ?v= 値) を取り出す。無ければ null。
function extractAppVersionFromHtml(html) {
    const m = /js\/bookshelf\.js\?v=([\w.-]+)/.exec(html || '');
    return m ? m[1] : null;
}
// unit テストから直接検証できるよう公開 (VirtualBookshelf 自体は DOM 依存が強く import 経由では
// インスタンス化しないため、検知ロジックはこの純粋関数側に切り出してテスト対象にする)。
if (typeof window !== 'undefined') window.extractAppVersionFromHtml = extractAppVersionFromHtml;

// --- Obsidian Folder Sync: IndexedDB helpers ---
function openSyncDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open('bookshelf-sync', 1);
        req.onupgradeneeded = e => e.target.result.createObjectStore('config');
        req.onsuccess = e => resolve(e.target.result);
        req.onerror = e => reject(e.target.error);
    });
}

async function getStoredDirHandle() {
    const db = await openSyncDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('config', 'readonly');
        const req = tx.objectStore('config').get('obsidianDirHandle');
        req.onsuccess = e => resolve(e.target.result || null);
        req.onerror = e => reject(e.target.error);
    });
}

async function storeDirHandle(handle) {
    const db = await openSyncDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('config', 'readwrite');
        tx.objectStore('config').put(handle, 'obsidianDirHandle');
        tx.oncomplete = resolve;
        tx.onerror = e => reject(e.target.error);
    });
}

// 保存先を別のフォルダに変える時、決まるまでの間だけ、前のフォルダの口を1件控える (イシュー#1208)。端末の中だけの控えで、保存先へは送らない。
// 中身は { handle }。前の口が無かった時は handle: null (戻す時に、選んだ口を消す)。決まった時・断った時・読めなかった時に消す
const PREV_DIR_KEY = 'obsidianDirHandlePrev';
async function dirHandleTx(run) {
    const db = await openSyncDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('config', 'readwrite');
        const store = tx.objectStore('config');
        let result;
        const reqs = { cur: store.get('obsidianDirHandle'), prev: store.get(PREV_DIR_KEY) };
        reqs.prev.onsuccess = () => { result = run(store, reqs.cur.result || null, reqs.prev.result || null); };
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(tx.error);
    });
}
/** 口を handle に替え、前の口を控える。keepPrev: 前の切り替えがまだ決まっていない＝控えは初めの物のまま */
const swapDirHandle = (handle, keepPrev) => dirHandleTx((store, cur, prev) => {
    if (!(keepPrev && prev)) store.put({ handle: cur }, PREV_DIR_KEY);
    store.put(handle, 'obsidianDirHandle');
});
/** 前の口へ戻し、控えを消す。控えが無ければ何もしない */
const revertDirHandle = () => dirHandleTx((store, cur, prev) => {
    if (!prev) return;
    if (prev.handle) store.put(prev.handle, 'obsidianDirHandle'); else store.delete('obsidianDirHandle');
    store.delete(PREV_DIR_KEY);
});
const dropPrevDirHandle = () => dirHandleTx((store, cur, prev) => { if (prev) store.delete(PREV_DIR_KEY); });
const hasPrevDirHandle = () => dirHandleTx((store, cur, prev) => !!prev);
// --- end IndexedDB helpers ---

function debugLog(...args) {
    if (DEBUG) {
        console.log('[BookShelf Debug]', ...args);
    }
}

function debugError(...args) {
    if (DEBUG) {
        console.error('[BookShelf Error]', ...args);
    }
}

class VirtualBookshelf {
    constructor() {
        this.books = [];
        this.userData = null;
        this.filteredBooks = [];
        this.currentView = 'covers';
        this.currentPage = 1;
        this.booksPerPage = 50;
        this.sortOrder = 'custom';
        this.sortDirection = 'desc';
        // 評価でしぼり込み (案A 連結セグメント)。Set に入れた評価値(0=未評価,1..5)だけ表示。
        // 空 = 絞り込みなし(全部表示)。セッション中のみ保持 (永続化しない)。
        this.ratingFilter = new Set();
        // Kindle区分でしぼり込み (イシュー#41)。'purchase'/'kuprime'/'revoked' を Set に入れた区分だけ表示。
        // 空 = 絞り込みなし(全部表示)。ratingFilter と同じくセッション中のみ保持 (永続化しない)。
        this.kindleFilter = new Set();
        // イシュー#982: 新しい項目の選び (id → Set・セッション限り・本棚の切り替えで外す)。表は js/filter-items.js
        // プラグインが足す項目 (registerFilterItem) の Set は _filterSelections が要る時に作る
        this.itemFilters = { read: new Set(), memo: new Set(), source: new Set(), shelf: new Set(), acquired: new Set() };
        // 同期方式に応じた storage 構築 (LocalFS / GitHub / ...)
        this.syncConfig = SyncConfigManager.load();
        this._watchPageDestination();
        let initialAdapter = SyncConfigManager.buildAdapter(this.syncConfig);
        // GitHub/ハブ設定が不完全 (未ログイン等) なフォールバック。元は何に繋ごうとしていたかを記録し、
        // 「保存先が未設定です」を出す場面で状況に合った文言 (例:「ハブにログインしていません」) に出し分ける。
        this._syncFallbackFrom = null;
        if (!initialAdapter) {
            this._syncFallbackFrom = this.syncConfig.method;
            this.syncConfig = { ...this.syncConfig, method: 'local' };
            initialAdapter = new LocalFSAdapter();
        }
        this.syncMethod = this.syncConfig.method;
        this.storage = new BookshelfStorage(initialAdapter);
        // 409 リトライの発火をステータス表示へ伝える (GitHubAdapter のみ持つ, イシュー#142)
        if (this.storage.adapter) {
            this.storage.adapter.onWriteStatus = (path, status) => this._handleAdapterWriteStatus(path, status);
        }
        this.bookshelfManager = new BookshelfManager(this);
        // 公開システム (公開v2「記事」モデル, ADR-058 §11): 本棚を素材にした記事の定義 + 生成
        if (window.PublishArticleStore) this.publishArticleStore = new PublishArticleStore(this.storage);
        if (window.PublishArticleGenerator) this.publishArticleGenerator = new PublishArticleGenerator(this);
        this.exporter = new BookshelfExporter(this);
        // プラグインAPI とローダを早期に生成（plugins から window.bookshelfAPI を参照可能に）
        if (window.BookshelfPluginAPI) {
            window.bookshelfAPI = new BookshelfPluginAPI(this);
            this.pluginAPI = window.bookshelfAPI;
        }
        // イシュー#934: Kindle のハイライト (private/highlights.json)。要る時に読む・変わったら highlights:updated
        if (window.HighlightsStore) {
            this.highlights = new HighlightsStore({
                getStorage: () => this.storage,
                isReady: () => this._isSyncReady(),
                onUpdated: (data) => {
                    if (this.pluginAPI) this.pluginAPI._emit('highlights:updated', data);
                }
            });
        }
        if (window.BookshelfPluginLoader) {
            this.pluginLoader = new BookshelfPluginLoader(this);
        }
        if (window.BookshelfRouter) {
            this.router = new BookshelfRouter();
            this._suppressRouterUpdate = false;
        }
        // イシュー#359: 「今どこか」の台帳 NavState (js/nav-state.js) が履歴 (pushState/replaceState/go) の唯一の
        // 書き手・popstate の唯一の聞き手になる。各書き手 (_modalHistPush/Pop・showBookDetail・closeModal・router._setHash 等)
        // は先頭で this.nav に委譲する (イシュー#407で旧方式・kill-switchを物理撤去。NavState が読めない時は旧経路へ
        // フォールバックせずエラーを出す)。
        if (window.NavState && typeof window.NavState.createNav === 'function') {
            this.nav = window.NavState.createNav(this, {
                reopeners: (id, extra, snap) => this._navReopen(id, extra, snap),
                onLeave: () => this._closeFloatingFaces(), // イシュー#1129: 戻る・進むで画面が替わる前
                onLanded: (snap, m) => this._navOnLanded(snap, m),
                // イシュー#1165: 設定を見ている時に URL を #/plugins に替えたら、設定の上にプラグインのページを積む (設定の行を押した時と同じ段)
                landOver: (route, faces) => {
                    const top = faces[faces.length - 1];
                    return route.view === 'plugins' && top && ['settings-modal', 'settings-cat'].includes(top.id) ? 'plugins-page' : null;
                },
                onSettled: () => this._syncSelectFace(),
                // イシュー#513 S6: boot()がreload時に開き直してよい面をSurfaceのdefine(reloadReopen)
                // をたどって判定する(個別のif文をboot()に増やさない・1つの規則)
                // 記事から GitHub の接続だけをしに来た設定は、読み直しても同じ所に残す (記事は1つ前の段に残る・イシュー#1216)
                canReloadReopen: (id, extra) => { const def = this._surface().get(id); return !!(def && def.reloadReopen) || (id === 'settings-modal' && !!extra && extra.cat === 'sync-config-github'); },
                // イシュー#1110: 読み直しても履歴を動かさず、写しの面をそのまま開き直してよいか。段の数だけ戻るとアプリの外へ出る時
                // (first＝着地の面がアプリの最初のエントリ) と、設定に残る読み直し (ログアウト・支払いの戻り) だけ
                // イシュー#1113・#1114: 設定・本棚管理・本を取り込むページから始まる段は、どこから開いた時も同じ画面に残す
                keepOnReload: (snap, { first }) => (first || !!this._settingsReturn || (!!snap.faces[0] && ['settings-modal', 'shelves-page', 'import-modal'].includes(snap.faces[0].id))) && snap.faces.every((f) => {
                    const def = this._surface().get(f.id);
                    return !!(def && def.reloadKeep) && (f.id !== 'settings-cat' || !!(f.extra && f.extra.cat));
                }),
                // イシュー#1114: 本棚管理の上の小さい面 (アイコン選び) だけは残せない時、その分だけを戻してページを残す。戻す段の数を返す
                trimOnReload: (snap) => {
                    const i = snap.faces.findIndex((f) => { const def = this._surface().get(f.id); return !(def && def.reloadKeep); });
                    return i > 0 && ['shelves-page', 'import-modal'].includes(snap.faces[i - 1].id) ? snap.faces.length - i : 0;
                },
            });
            // 本詳細の段の閉じ方 (戻る由来はアニメ無し=ADR-125)
            this.nav.closers['book-detail'] = (o) => { if (o && o.fromHistory) this._histNoAnimOnce(document.getElementById('app-detail')); this._closeBookModalDom(); return true; };
            if (this.router) {
                this.router._nav = this.nav;
                this.router._shelfIdResolver = (slug) => { const bs = this.bookshelfManager?.getBySlug?.(slug); return bs ? (bs.internalId || bs.id) : undefined; };
            }
        } else {
            console.error('[bookshelf] NavState (js/nav-state.js) が読み込めません。画面遷移・履歴が機能しません。');
        }
        // イシュー#359 段階②: NavState を影モードで並走。既存の書き手をラップして入力を流し、遷移ごとに実状態と突き合わせて
        // ずれを window.__navShadow.diffs に積むだけ (画面・履歴は変えない)。段階③では nav 自身の自己検査になる。
        // E2E (navigator.webdriver) か localStorage.navShadow==='1' の時だけ有効。
        // 影の popstate リスナーを nav より先に登録する (着地の URL を先に影へ入れないと、nav が段を閉じた瞬間の突合で route が古く見える)
        if (window.NavState) window.NavState.install(this);
        // イシュー#966: #/publish?pid=<publicId> (ハブの［編集］) の pid は、NavState が hash を正規の形に置き換える前に読んで控える
        try {
            const r0 = this.router ? this.router.parse(window.location.hash) : null;
            if (r0 && r0.pid) sessionStorage.setItem(ART_LAND_PID_KEY, r0.pid);
        } catch (_) {}
        // イシュー#1110: ログアウトの読み直し・支払いの戻りは、設定の節へ着地する (URL を先に #/settings にそろえる・台帳の boot より前)
        this._settingsReturn = this._readSettingsReturn();
        if (this._settingsReturn && this.router && this.router.parse(window.location.hash).view !== 'settings') {
            try { history.replaceState(null, '', location.pathname + location.search + '#/settings'); } catch (_) { this._settingsReturn = null; }
        }
        if (this.nav) {
            this.nav.start(window); // 唯一の聞き手 (popstate)
            // イシュー#359 段階⑤ (H8): bfcache から復帰した時 (pageshow persisted) は JS の台帳がそのまま、履歴エントリの写しは
            // ブラウザが復元する。両者を突き合わせ、着地と同じ手順 (閉じる→開き直す→route/book) で写しを採用する。同じなら何もしない
            window.addEventListener('pageshow', (ev) => { if (ev && ev.persisted) this.nav.onPopstate({ state: history.state }); });
        }
        // 公開は静的 SSG (公開ページ生成) へ移行済み (ADR-030)。
        // 旧 ?u= 公開閲覧モードは廃止。アプリは編集モード単一になった。

        // 端末で変わる字 ([data-env]) のうち、この端末に当たらない形を外す
        this._applyEnvVariants();

        this.init();
    }

    /**
     * 端末で変わる字の印 (イシュー#1154)。スマホ / パソコンは幅ではなく、取り込みの画面が「PC専用」を出すのと同じ判定で分ける
     * (ボタンを押した先で止まらせないため)。index.html の head の inline script と同じ式。
     * @returns {{sp: boolean, pc: boolean, folder: boolean, 'no-folder': boolean, a2hs: boolean}}
     */
    _envFlags() {
        const device = this._detectImportDevice();
        const sp = device !== 'pc';
        const folder = 'showDirectoryPicker' in window;
        // ホーム画面のアプリとして開いている時は「ホーム画面に追加」を出さない
        const standalone = navigator.standalone === true ||
            !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
        return { sp, pc: !sp, folder, 'no-folder': !folder, a2hs: device === 'ios' && !standalone };
    }

    /** root の中の [data-env] のうち、この端末に当たらない形を DOM から外す (残る形は1つ) */
    _applyEnvVariants(root = document) {
        const flags = this._envFlags();
        root.querySelectorAll('[data-env]').forEach((el) => {
            if (!flags[el.dataset.env]) el.remove();
        });
    }

    async init() {
        try {
            await this.loadData();
            this.setupEventListeners();
            this._initHeaderTemplates();
            this._applyHeaderLayout();
            if (typeof window.applyIcons === 'function') window.applyIcons();
            this.updateBookshelfSelector();
            this.updateSortDirectionButton();
            // ホームをダッシュボードに置換 (renderBookshelfOverview は本棚ハイライトウィジェット内で呼ばれる)
            if (typeof window.BookshelfDashboard === 'function') {
                this.dashboard = new window.BookshelfDashboard(this);
                this.dashboard.render();
            }
            this.updateDisplay();
            this.updateStats();
            // ===== PC v2 レイアウト初期化 =====
            this._initPaneControls();
            this._renderSidebarTree();


            // 同期 (LocalFS / GitHub / Asayake ハブ) は下の finishStartup へ (起動2段化, C-277)
            // ページ離脱前に同期未完了分を localStorage に確定（async は保証されないので可能な範囲）
            // 重要な同期は flushSync() を明示的に呼ぶ運用とする
            const flushOnLeave = () => {
                // 読書ノート: 書きかけを端末に残し、待たずに保存先へ送る (イシュー#1173)
                if (typeof this._bookMemoLeaveFlush === 'function') this._bookMemoLeaveFlush();
                if (SyncConfigManager.pageMoved({ quiet: true })) return; // 別のタブで保存先が替わったページは送らない (イシュー#1166)
                if (this._syncDebounceTimer) {
                    clearTimeout(this._syncDebounceTimer);
                    this._syncDebounceTimer = null;
                    // 同期的に発火（await は出来ないので最小限）
                    this._runPendingSync();
                }
            };
            window.addEventListener('beforeunload', flushOnLeave);
            // イシュー#359 段階⑤ (H8): bfcache に入る時は beforeunload が来ない経路があるため pagehide でも同じ flush をする。
            // beforeunload 自体は Chrome/Safari では bfcache を妨げない (妨げるのは unload。Firefox のみ beforeunload も対象)
            window.addEventListener('pagehide', flushOnLeave);
            // ページ非表示時にも flush（モバイル等）
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden' && typeof this._bookMemoLeaveFlush === 'function') this._bookMemoLeaveFlush(); // イシュー#1173
                if (document.visibilityState === 'hidden' && this._pendingSync) {
                    if (this._syncDebounceTimer) {
                        clearTimeout(this._syncDebounceTimer);
                        this._syncDebounceTimer = null;
                    }
                    this._runPendingSync();
                }
                // 記事エディタ: 保留中のリモートフラッシュがあればタブ非表示時に即実行 (イシュー#142)
                if (document.visibilityState === 'hidden' && this._artRemoteFlushTimer) {
                    this._artFlushRemoteNow();
                }
            });

            // 公開エクスポート先 handle の復元は廃止 (出力先は同期先 public/ に統合)

            // 後段: 同期 (ネットワーク) → プラグイン。届いた差分は initSync 内の再描画で反映される
            const finishStartup = async () => {
                try {
                    await this.initSync();
                    // 読み直しの前に端末へ残した読書ノートの書きかけを、保存先を読んでから送る (イシュー#1173)
                    if (!this._initLoadFailed && this._isSyncReady() && typeof this._bookMemoRecoverDrafts === 'function') this._bookMemoRecoverDrafts();
                    // 起動の読込が通信で失敗した時 (_initLoadFailed・イシュー#617) は、ここで「最新のデータを確認中」を下ろす。
                    // この後の公開記事の移行とプラグインの読み込みは、同じ通信の失敗をそれぞれ2秒待って読み直すので、下の finally まで
                    // 待つと、失敗を知らせた後も約6秒「確認中」が残る (GitHub・イシュー#672)。成功の起動は今までどおり finally で下ろす
                    if (this._initLoadFailed && this._syncChecking) { this._syncChecking = false; this._updateStatusBar(); }
                } catch (e) {
                    // initSync 内で拾えなかった想定外エラー。裏実行時も全画面エラーにはせず帯で知らせる
                    console.error('initSync:', e);
                    this._syncError = true;
                    if (!this._syncErrorMsg) this._syncErrorMsg = '保存先を準備できませんでした。「確認」から保存先を確かめてください。';
                    this._updateStatusBar();
                }
                // 断って読み直しを始めたページでは、後半も知らせも流さない。知らせをここで出すと、読み直しで一瞬で消え、次のページで出なくなる (イシュー#1166)
                if (this._emptyInitDeclined) return;
                // 保存先につながるのを待っていた本の詳細の読書ノートを読む。つながらなければ「読み込めませんでした」(イシュー#1204)
                this._startupSynced = true;
                this._detailMemoSync();
                // 起動の読込が通信で失敗した時 (_initLoadFailed) は、後半 (公開記事の移行・プラグインの読み込み) を流さない。
                // 流しても同じ通信の失敗を GitHub の読み込みの再試行 (2秒) で3回待つだけで全部失敗し、端末にデータが無い起動では
                // その間 #loading が残っていた (約6秒・止まったままなら約51秒)。後で読込が通った時 (電波が戻った時・状態バーと
                // 同期欄の「再試行」) に、読込の成功の終わりの _runStartupTailIfPending が1回だけ流す (イシュー#677)
                // 保存先を決める窓が出ている間も流さない: 拡張が、前の人の控えを読んでこの保存先の物と混ぜる。選んだ後に流す (イシュー#1166)
                if (this._initLoadFailed || this._startupTailWaits()) { this._startupTailPending = true; this.dashboard?.dropReserve({ failed: !!this._initLoadFailed }); window.BootLook?.settle(); this._showDestinationNotice(); return; }
                try { await this._runStartupTail(); } finally { this._showDestinationNotice(); }
            };
            const startRouter = () => {
                if (this.router) {

                    this.router.onChange((route) => this._applyRoute(route));
                    this.router.start();
                }
            };
            // イシュー#966: ハブの［編集］の着地。pid は NavState が hash を置き換える前に sessionStorage へ控えてある。
            // 起動の読込 (initSync) が済んでから引く (この端末の控えに無い記事を「見つかりません」にしない)。読込が失敗した回は
            // 控えたまま (次の起動で開く)。未接続で着いた時は、保存先に接続して読み直した後の起動でここから開く
            const landHeldPid = () => {
                if (this._initLoadFailed) return;
                let held = null;
                try { held = sessionStorage.getItem(ART_LAND_PID_KEY); } catch (_) {}
                if (held) this._artLandByPid(held);
            };
            // イシュー#983: 再読み込みの前に Kindle の受信を待っていたなら、同じ id で待ちを続ける (読込が失敗した回も待つ＝中継はハブで読む)
            const resumeKindleWait = () => {
                try { this._resumeKindleRelayWait(); } catch (e) { console.warn('[kindle-relay] 待ちを続けられません', e); }
            };

            // ===== 起動の2段化 (C-277) =====
            // この端末にデータがあるなら、ローカル描画が済んだ時点で即操作可能にする。
            // 同期とプラグインは裏で続け、確認中は細い帯だけ出す (全画面スピナーで待たせない)。
            // データが無い端末 (初回起動・新端末での再ログイン) だけは、空の本棚や welcome を
            // 一瞬見せないよう従来どおり同期完了までローディングを出す。
            if (this._hasLocalUserData) {
                startRouter();
                this.hideLoading();
                const checking = (this.syncMethod === 'hub' || this.syncMethod === 'github') && this._isSyncReady();
                if (checking) { this._syncChecking = true; this._updateStatusBar(); }
                finishStartup().finally(() => {
                    if (checking) { this._syncChecking = false; this._updateStatusBar(); }
                    landHeldPid();
                    resumeKindleWait();
                });
            } else {
                await finishStartup();
                startRouter();
                this.hideLoading();
                landHeldPid();
                resumeKindleWait();
            }
        } catch (error) {
            console.error('初期化エラー:', error);
            window.BootLook?.settle(); // プラグインを読まないので、先に当てた見た目を外す (イシュー#1213)
            this.showError('データの読み込みに失敗しました。');
            this.hideLoading();
        }
    }

    async loadData() {
        // Initialize BookManager
        this.bookManager = new BookManager();
        await this.bookManager.initialize();

        // Get books from BookManager instead of direct kindle.json
        this.books = this.bookManager.getAllBooks();
        
        // Load config data
        let config = {};
        try {
            const configResponse = await fetch('data/config.json');
            config = await configResponse.json();
        } catch (error) {
            console.error('Failed to load config.json:', error);
            throw new Error('設定ファイルの読み込みに失敗しました');
        }
        
        // Check localStorage first for user data
        const savedUserData = localStorage.getItem('virtualBookshelf_userData');
        // 起動2段化 (C-277) の分岐材料: この端末に描画できるデータがあるか
        this._hasLocalUserData = !!savedUserData;

        if (savedUserData) {
            // Use localStorage data as primary source
            this.userData = JSON.parse(savedUserData);
        } else {
            // ローカル保存が無ければ既定値 (サーバー側サンプルの自動読込はしない: ADR-053)
            this.userData = this.createDefaultUserData();
        }
        // 初めての利用者 (手元に「すべての本」が無い) でも、最初から「すべての本」をメモリに置く (イシュー#636)
        this._ensureAllShelf();
        // 端末の控えに残した除外した本の書誌から、書誌の写しを組み直す (保存先につないでいなくても、再読込の後に除外を取り消せる・イシュー#675)
        this._restoreLibraryCopy();

        // config は「未設定項目の既定値」。ユーザーが保存した設定を上書きしてはいけない
        // (旧: config が後勝ちで、表示形式などが再読み込みのたび既定に戻っていた)
        this._firstSettings = { ...config, ...this.getDefaultSettings() }; // 初めて使う人の設定 (イシュー#1166・_applyLoadedState)
        this.userData.settings = { ...config, ...this.userData.settings };
        // 端末ごとの見た目の好みを重ねる。初回 (端末側にまだ無い) は共通設定にあった値を写して好みを消さない (イシュー#387)
        const deviceSettings = this._loadDeviceSettings(this.userData.settings);
        this.userData.settings = { ...this.userData.settings, ...deviceSettings };
        // 並び順ごとの向きは、この端末の控えだけを読む (控えに無い時に、控えの外に残った値＝別の端末の値かもしれない物を拾わない・イシュー#1132)
        if (deviceSettings.sortDirections === undefined) delete this.userData.settings.sortDirections;
        this._snapshotSyncedState();
        
        this._applyViewSettings();

        // Phase H2-5: ページネーション廃止につき booksPerPage 設定は読み込まない (全件表示)
        // 常に表示 (変更 UI のない遺産設定。古い保存値 false が残っていても無視する — 2026-07-28)
        this.showImagesInOverview = true;

        this.applyFilters();
    }

    // 表示形式・並び順・表紙の大きさを、今の設定の値で画面に当てる (起動の時と、設定をアカウントの物に入れ替えた時)
    _applyViewSettings() {
        this.currentView = this.userData.settings.defaultView || 'covers';

        // 並び順の復元 (D-2)。保存値が不正なら既定 (custom/desc) に落とす
        const savedSort = this.userData.settings.sortOrder;
        if (['custom', 'acquiredTime', 'title', 'authors'].includes(savedSort)) {
            this.sortOrder = savedSort;
            const sortSel = document.getElementById('sort-order');
            if (sortSel) sortSel.value = savedSort;
        }
        if (['asc', 'desc'].includes(this.userData.settings.sortDirection)) {
            this.sortDirection = this.userData.settings.sortDirection;
        }
        this._syncKeptSortDirections();

        // Load cover size setting
        const coverSize = this.userData.settings.coverSize || 'medium';
        document.getElementById('cover-size').value = coverSize;

        // 取り得る値は covers / images / list (旧 hybrid 等は covers へ)
        if (!['covers', 'images', 'list'].includes(this.currentView)) {
            this.currentView = 'covers';
        }
        // 初回描画時点の「大きさ」選択肢の列数表示 (イシュー#389)
        this._updateCoverSizeOptionLabels();
    }

    // 前の人の設定を、アカウントの設定に入れ替えた後 (イシュー#1166): 起動の時に1回だけ画面へ写す物を、写し直す
    _applyReplacedSettings() {
        this._applyViewSettings();
        this.updateSortDirectionButton();
        document.body.classList.toggle('left-collapsed', this._paneState().left);
        this._syncRightPane();
        const s = this.userData.settings;
        const put = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
        put('setting-default-view', this.currentView);
        this._reflectBookMemoEditor();
        put('setting-kindle-open-with', s.kindleOpenWith === 'app' ? 'app' : 'web');
        put('setting-plugin-button-label', this._pluginButtonIconOnly() ? 'icon' : 'icon-name');
        const overlay = document.getElementById('setting-star-overlay');
        if (overlay) overlay.checked = this._getStarOverlay();
        if (document.getElementById('setting-filter-items')) this._renderFilterItemsSetting();
        this._syncCardDisplaySettings();
        this._applyHeaderLayout();
        this._reflectAffiliateField();
        this.applyFilters();
    }

    setupEventListeners() {
        this._setupCoverFallback();
        // 表示形式セグメント (表紙/画像/リスト)。popover は閉じない (連続で試せる)
        const viewSeg = document.getElementById('view-seg');
        if (viewSeg) {
            viewSeg.addEventListener('click', (e) => {
                const cell = e.target.closest('.rseg');
                if (!cell || !cell.dataset.view) return;
                this.setView(cell.dataset.view);
                this._showSavedNote('view');
            });
        }

        // 左の列の見出し「本棚」の「管理」と「＋」・「記事」の下の Asayake Reads (イシュー#1111・ADR-268)
        const sidebarAddBtn = document.getElementById('sidebar-add-bookshelf');
        if (sidebarAddBtn) sidebarAddBtn.addEventListener('click', () => this._toggleSidebarAddMenu(sidebarAddBtn));
        const sidebarManageBtn = document.getElementById('sidebar-manage-bookshelves');
        if (sidebarManageBtn) sidebarManageBtn.addEventListener('click', () => this.showBookshelfManager());
        const readsLink = document.getElementById('sidebar-reads');
        if (readsLink) readsLink.href = `${HubAuth.readsOrigin()}/top`;

        // Search (popover 内の input)
        document.getElementById('search-input').addEventListener('input', (e) => {
            this.search(e.target.value);
        });
        // 欄の中の ×: 押してもフォーカスを欄に残す (スマホのキーボードを閉じない)。出し入れは CSS (字が在る間だけ)
        const searchClear = document.getElementById('search-input-clear');
        searchClear.addEventListener('pointerdown', (e) => e.preventDefault());
        searchClear.addEventListener('mousedown', (e) => e.preventDefault());
        searchClear.addEventListener('click', () => {
            this._clearSearchState();
            this.applyFilters();
            document.getElementById('search-input').focus({ preventScroll: true });
        });

        // 評価でしぼり込み (連結セグメント): タップした評価だけ表示 / 無選択=全部。
        const ratingSeg = document.getElementById('rating-seg');
        if (ratingSeg) {
            ratingSeg.addEventListener('click', (e) => {
                const cell = e.target.closest('.rseg');
                if (!cell) return;
                const r = Number(cell.dataset.rating);
                if (this.ratingFilter.has(r)) this.ratingFilter.delete(r);
                else this.ratingFilter.add(r);
                this._updateRatingFilterUI();
                this.applyFilters();
            });
        }
        const ratingReset = document.getElementById('rating-filter-reset');
        if (ratingReset) {
            ratingReset.addEventListener('click', (e) => {
                e.preventDefault(); // summary の中＝行の開閉はしない
                this.ratingFilter.clear();
                this._updateRatingFilterUI();
                this.applyFilters();
            });
        }
        this._updateRatingFilterUI();

        // Kindle区分でしぼり込み (連結セグメント): 評価と同じ複数選択パターン (イシュー#41)
        const kindleSeg = document.getElementById('kindle-seg');
        if (kindleSeg) {
            kindleSeg.addEventListener('click', (e) => {
                const cell = e.target.closest('.rseg');
                if (!cell) return;
                const k = cell.dataset.kindle;
                if (this.kindleFilter.has(k)) this.kindleFilter.delete(k);
                else this.kindleFilter.add(k);
                this._updateKindleFilterUI();
                this.applyFilters();
            });
        }
        const kindleReset = document.getElementById('kindle-filter-reset');
        if (kindleReset) {
            kindleReset.addEventListener('click', (e) => {
                e.preventDefault(); // summary の中＝行の開閉はしない
                this.kindleFilter.clear();
                this._updateKindleFilterUI();
                this.applyFilters();
            });
        }
        this._updateKindleFilterUI();
        // ポップオーバーの下端の入口「表示項目を選択」: 設定＞表示の「しぼり込みに出す項目」の行へ着地 (イシュー#982)
        const filterItemsLink = document.getElementById('filter-items-open');
        if (filterItemsLink) {
            filterItemsLink.addEventListener('click', () => {
                // 移る前に閉じる (popover の共通の閉じ方と同じ・重なり管理役にも閉じたと伝える)
                const pop = document.getElementById('filter-popover');
                if (pop && !pop.hidden) { pop.hidden = true; this._overlays().close(pop.id, { reason: 'button' }); }
                this._openSettingsModal('setting-filter-items');
            });
        }
        // 面の下端の「すべて解除」: 検索まで外す (条件の帯の「すべて解除」と同じ範囲・ADR-270)
        const filterResetAll = document.getElementById('filter-reset-all');
        if (filterResetAll) filterResetAll.addEventListener('click', () => this._clearAllConditions());
        this._setupShelfCondBand();
        this._setupFilterPanel();
        // 新しい項目 (読了・メモ・追加の仕方・本棚・購入日の期間) の節と設定のチェックを表から描く (イシュー#982)
        this._renderFilterItemSections();
        this._syncFilterItems();

        // Sort
        document.getElementById('sort-order').addEventListener('change', (e) => {
            this.sortOrder = e.target.value;
            this.sortDirection = this._sortDirectionFor(this.sortOrder);
            this.updateSortDirectionButton();
            this.applySorting();
            this._updateBulkBar(); // 「先頭へ移動」ボタンの表示可否を更新
            this._saveSortPrefs();
        });

        document.getElementById('sort-direction').addEventListener('click', () => {
            this.toggleSortDirection();
        });

        // Phase H2-5: 「表示数」は廃止 (全件表示)

        // Cover size
        document.getElementById('cover-size').addEventListener('change', (e) => {
            this.setCoverSize(e.target.value);
            this._showSavedNote('cover');
        });

        // Export button
        document.getElementById('export-unified').addEventListener('click', () => {
            this.exportUnifiedData();
        });

        // Obsidian folder sync button: 「変更」は常にフォルダピッカーを開く（同期先を切替/再選択）
        const obsidianSyncBtn = document.getElementById('obsidian-sync-btn');
        if (obsidianSyncBtn) {
            obsidianSyncBtn.addEventListener('click', () => this.selectObsidianFolder());
            document.getElementById('local-use-btn')?.addEventListener('click', () => this._applyPickedFolder());
        }

        // 同期方式選択 UI (LocalFS / GitHub / ...)
        this._setupSyncMethodUI();

        // #header-controls は有効プラグインの UI ボタンの受け皿 (_applyHeaderLayout が描画)。
        // 本棚管理は撤去 (⌘K から到達)、設定は下部フッターへ移設したため、組込ボタンの
        // delegation は不要 (ADR-047 P1)。プラグインボタンのクリックは _buildPlacementElement で
        // 各ボタンに直接配線される。

        // 全 popover の共通制御 (toggle ボタン押下 / 外側クリック / Esc)
        this._setupPopovers();

        // ⌘K コマンドパレット (Phase D)
        this._setupCommandPalette();

        // 本を選択している状態と、選択した本の操作 (Phase E)
        this._setupSelectMode();

        const settingsModal = document.getElementById('settings-modal');
        if (settingsModal) {
            settingsModal.addEventListener('click', (e) => {
                if (window.Surface.isBackdrop(e, settingsModal)) this._closeSettingsModal();
            });
        }
        // フッターの「閉じる」(#settings-modal-done) は ADR-047 P2 で廃止 (× と同機能の二重を解消)。

        this._modalHistNormalizeOnBoot();
        this._dropRemovedPluginPrefs(); // 無くした設定の保存データ (イシュー#1165)
        // 全モーダル共通: Esc で最前面の開いているモーダルを閉じる (各モーダルの × と同じ処理を呼ぶ)
        if (!this._globalModalEscBound) {
            this._globalModalEscBound = true;
            window.Surface.onEsc(document, (e) => {
                if (e.defaultPrevented) return;
                // 重なり管理役 (イシュー#367): 管理役に載っている面があれば DOM 順ではなくスタックの最前面 (top) を閉じる
                // (設定が公開モーダルの上に積まれている時に、DOM が後ろの公開側を閉じない)。確認ダイアログは自前の capture ESC
                // esc:false の面 (Surface 経由で載せた記事の面・イシュー#509) は自前の Esc を持つ = ここでは無いものとして下の面を見る
                const ovStack = (this._overlays().stack || []).filter((f) => f.esc !== false);
                const topFace = ovStack.length ? ovStack[ovStack.length - 1] : null;
                if (topFace && topFace.kind !== 'dialog') {
                    const btn = topFace.el.querySelector('.modal-close');
                    const def = this._surface() && this._surface().get(topFace.id);
                    if (btn) btn.click();
                    else if (topFace.id === 'settings-modal' && this._inSettingsDetail()) this._settingsBack(); // 項目のページ＝「←」と同じ (イシュー#1147)
                    else if (topFace.id === 'plugins-page' && this._inPluginPage()) this._closePluginPage(); // プラグイン1件のページ＝「←」と同じ (イシュー#1165)
                    else if (def && typeof def.close === 'function') {
                        // イシュー#565: Surface に閉じ方 (close) を登録した面 (⌘K パレット・引き出し) はその1つを呼ぶ
                        // (管理役だけ閉じると hidden/body クラスが戻らず閉じない・段の外しも close が1回だけ行う)
                        def.close({ reason: 'esc' });
                    } else {
                        // .modal-close を持たない面 (プレビュー等): 管理役で閉じ、履歴を自前で積む面 (hist:false) は段も外す
                        // (旧 fallback「remove('show') + _modalHistPop」と同じ・履歴を残留させない)
                        this._overlays().requestClose(topFace.id, 'esc');
                        if (!topFace.hist && topFace.id) this._surface().pop(topFace.id, {});
                    }
                    e.preventDefault();
                    return;
                }
                const open = Array.from(document.querySelectorAll('.modal.show'));
                if (!open.length) return;
                const top = open[open.length - 1];
                const closeBtn = top.querySelector('.modal-close');
                if (closeBtn) closeBtn.click();
                else {
                    top.classList.remove('show');
                    // .modal-close を持たない面 (プレビュー等) でも履歴を残留させない (汎用モーダル履歴)
                    if (top.id) this._surface().pop(top.id, {});
                }
                e.preventDefault();
            });
        }


        // manage-bookshelves は上記 delegation で処理 (複製配置可能なため)


        // Library management buttons - use correct IDs
        document.getElementById('import-kindle').addEventListener('click', () => {
            this.showImportModal({ keep: true });
        });

        document.getElementById('add-book-manually').addEventListener('click', () => {
            this.showAddBookModal();
        });


        // 統合エクスポートボタンは上で定義済み（export-library削除）

        // Import from file button
        document.getElementById('import-from-file').addEventListener('click', () => {
            this.importFromFile();
        });

        // ファイル選択名の自前表示 (ブラウザ既定の Choose File/No file chosen を隠すため。イシュー#89)。
        // 未選択のまま押せる primary ボタンは「押しても何も起きない」ため、選択済みの時だけ有効化する
        // (エラーで弾くより先に、押せない状態で見せる方が上位。②レビュー指摘)。
        const kindleFileInput = document.getElementById('kindle-file-input');
        if (kindleFileInput) {
            kindleFileInput.addEventListener('change', () => {
                const nameEl = document.getElementById('kindle-file-name');
                const hasFile = !!(kindleFileInput.files && kindleFileInput.files.length > 0);
                if (nameEl) nameEl.textContent = hasFile ? kindleFileInput.files[0].name : '未選択';
                const importBtn = document.getElementById('import-from-file');
                if (importBtn) importBtn.disabled = !hasFile;
            });
        }

        // 貼り付け / クリップボード取込 (スマホ向け。ブックマークレットがコピーした JSON を取込む)
        const importFromPasteBtn = document.getElementById('import-from-paste');
        if (importFromPasteBtn) importFromPasteBtn.addEventListener('click', () => this.importFromPasteInput());
        const readClipboardBtn = document.getElementById('read-clipboard-import');
        if (readClipboardBtn) readClipboardBtn.addEventListener('click', () => this.readClipboardForImport());

        // Plugin install (in settings modal)
        const installPluginBtn = document.getElementById('install-plugin-btn');
        if (installPluginBtn) {
            installPluginBtn.addEventListener('click', () => this.installPluginFromInput());
        }

        // Kindle 取込 (PC 専用・C-248)。主経路は取込ブックマーク (ADR-054)。
        // モバイル導線 (ショートカット/リレー) の UI は撤去、リレー機構のコアは温存 (UI から到達しないだけ)
        const openAmazonBtn = document.getElementById('open-amazon-for-import');
        if (openAmazonBtn) {
            openAmazonBtn.addEventListener('click', () => this.openAmazonForBookmarklet());
        }

        // Kindle 取込モーダル: レーン内アクションの delegation
        const importModalEl = document.getElementById('import-modal');
        if (importModalEl && !this._importModalDelegationBound) {
            this._importModalDelegationBound = true;
            importModalEl.addEventListener('click', (e) => {
                const action = e.target.closest('[data-import-action]');
                if (action) {
                    const kind = action.dataset.importAction;
                    if (kind === 'copy-bookmarklet') this.copyKindleBookmarklet();
                    // Kindle のハイライトの取込 (イシュー#934)
                    if (kind === 'open-notebook') this.openNotebookForHighlights();
                    if (kind === 'hl-apply') this.applyHighlightsImport();
                    if (kind === 'hl-cancel') this.cancelHighlightsImport();
                    return;
                }
                // 取込ブックマークはドラッグ登録用 (クリックで実行するとこのページ上で動いてしまう)
                const bml = e.target.closest('#kindle-bookmarklet-link, #kindle-hl-bookmarklet-link');
                if (bml) {
                    e.preventDefault();
                    toast('このボタンは押すのではなく、ブックマークバーへドラッグして登録してください。', { type: 'warn' });
                    return;
                }
                if (e.target.closest('#cancel-relay-wait')) this._cancelKindleImportWait();
            });
            document.getElementById('import-hl-lane').addEventListener('toggle', () => this._syncImportPrimary());
            // タイマー凍結対策: 画面復帰時にリレーポーリングを即 1 回実行
            document.addEventListener('visibilitychange', () => {
                // 待ちが終わった後なら、Amazon 側で押された分を1回だけ拾う (イシュー#983)
                if (document.visibilityState !== 'visible') return;
                if (this._kindleRelayTick) this._kindleRelayTick();
                else this._pickUpKindleRelay();
            });
        }

        // 画像表示切替は overview-display ヘッダー項目に統合済み (delegation で処理)

        // Modal close - individual handlers for each modal
        const bookModalClose = document.getElementById('modal-close');
        if (bookModalClose) {
            bookModalClose.addEventListener('click', () => this.closeModal());
        }

        const addBookModalClose = document.getElementById('add-book-modal-close');
        if (addBookModalClose) {
            addBookModalClose.addEventListener('click', () => this._requestCloseAddBook());
        }

        // 手動追加ボタン
        const addManuallyBtn = document.getElementById('add-manually');
        if (addManuallyBtn) {
            addManuallyBtn.addEventListener('click', () => this.addBookManually());
            this._bindManualReadKind();
            this._bindAddBookReasons();
            // 番号のほかの欄の Enter は［追加する］と同じ (イシュー#1181)。押しっぱなしの続きは受けない
            for (const id of ['manual-title', 'manual-authors', 'manual-image-url']) {
                document.getElementById(id)?.addEventListener('keydown', (e) => {
                    if (e.key !== 'Enter' || window.Surface.isComposing(e)) return;
                    e.preventDefault();
                    if (!e.repeat) this.addBookManually();
                });
            }
        }

        // ASIN自動取得ボタン
        const fetchBookInfoBtn = document.getElementById('fetch-book-info');
        if (fetchBookInfoBtn) {
            fetchBookInfoBtn.addEventListener('click', () => this.fetchBookInfoFromASIN());
        }

        // ASIN入力フィールドでEnterキー押下時の自動取得
        const asinInput = document.getElementById('manual-asin');
        if (asinInput) {
            asinInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !window.Surface.isComposing(e)) {
                    e.preventDefault();
                    // ほかの欄の Enter で足すと、押している間にここへ移る。その続きの Enter では取りに行かない
                    if (!e.repeat) this.fetchBookInfoFromASIN();
                }
            });
            // 番号を打ち替えたら、前の番号の返事は使わない
            asinInput.addEventListener('input', () => this._cancelBookInfoFetch());
        }

        // Exclusions modal
        const showExclusionsBtn = document.getElementById('show-exclusions');
        if (showExclusionsBtn) {
            showExclusionsBtn.addEventListener('click', () => this.showExclusionsModal());
        }
        const exclusionsModalClose = document.getElementById('exclusions-modal-close');
        if (exclusionsModalClose) {
            exclusionsModalClose.addEventListener('click', () => this.closeExclusionsModal());
        }

        // 記事の通報ダイアログ (ADR-099)
        const reportClose = document.getElementById('report-modal-close');
        if (reportClose) reportClose.addEventListener('click', () => this._requestCloseReport());
        const reportCancel = document.getElementById('report-cancel');
        if (reportCancel) reportCancel.addEventListener('click', () => this._requestCloseReport());
        const reportSubmit = document.getElementById('report-submit');
        if (reportSubmit) reportSubmit.addEventListener('click', () => this._submitReport());
        const reportReviewRefresh = document.getElementById('report-review-refresh');
        if (reportReviewRefresh) reportReviewRefresh.addEventListener('click', () => this._loadReportReview());
        const reportReviewList = document.getElementById('report-review-list');
        if (reportReviewList) reportReviewList.addEventListener('click', (e) => {
            const btn = e.target.closest('button[data-act]');
            if (btn) this._reportReviewAct(btn);
        });

        // 公開ページ管理を開く (静的SSG, ADR-030)。左ペインの「公開」ボタンから (設定からは分離)
        document.getElementById('shelf-more')?.addEventListener('click', (e) => this._toggleShelfMoreMenu(e.currentTarget));

        const publishBtn = document.getElementById('sidebar-publish');
        if (publishBtn) {
            publishBtn.addEventListener('click', () => this._openPublishFromNav());
        }


        // 左ペイン「検索」ボタン → ⌘K パレット
        const searchSideBtn = document.getElementById('sidebar-search');
        if (searchSideBtn) searchSideBtn.addEventListener('click', () => this._openPaletteFromUi());

        // 左ペイン「設定」ボタン → 設定モーダル
        const settingsSideBtn = document.getElementById('sidebar-settings');
        if (settingsSideBtn) settingsSideBtn.addEventListener('click', () => {
            // 項目のページを見ている時は一覧へ (下のメニューの「設定」と同じ・イシュー#1147)
            if (this._topPageFace() === 'plugins-page') this._closePluginsPage();
            else if (this._topPageFace() === 'settings-modal' && this._inSettingsDetail()) this._settingsToList();
            else this._openSettingsModal();
        });

        // 長文メモ モーダル: ヘッダーDOMは _mountFsHeader が生成(二重実装を避ける)。
        // 生成はここで1回だけ行い(以降 _openBookMemoInAppEditor はタイトル/2行目の更新だけ)、
        // クリック配線もここで1回だけ張る(再生成しないので再バインドの心配もない)。
        const memoBody = document.querySelector('#book-memo-modal .book-memo-modal-body');
        // 自動で保存するので［キャンセル］［完了］は無く、「←」・書名・保存の状態・「…」の1行 (イシュー#1173)
        const memoHd = this._mountFsHeader(memoBody, { idPrefix: 'book-memo-fs', subId: 'book-memo-status', kind: 'page' });
        if (memoHd) {
            memoHd.backBtn.addEventListener('click', () => this._bookMemoFsDone());
            memoHd.actBtn.addEventListener('click', () => this._bookMemoRetry());
            const moreBtn = document.createElement('span');
            moreBtn.className = 'art-more-host';
            const ic = (n, size) => (window.renderIcon ? window.renderIcon(n, { size }) : '');
            moreBtn.innerHTML = `<button type="button" id="book-memo-more-btn" class="fs-page-more" aria-haspopup="menu" aria-expanded="false" aria-controls="book-memo-more-menu" title="その他の操作" aria-label="その他の操作"><span class="h-icon">${ic('more-horizontal', 16)}</span></button>
                <div id="book-memo-more-menu" class="art-more-menu" role="menu" hidden>
                    <button type="button" id="book-memo-tpl-item" class="art-more-item" role="menuitem" hidden><span class="h-icon">${ic('clipboard', 14)}</span>テンプレートを挿入</button>
                    <button type="button" id="book-memo-revert" class="art-more-item" role="menuitem"><span class="h-icon">${ic('undo-2', 14)}</span>開いた時の中身に戻す</button>
                </div>`;
            memoHd.hd.appendChild(moreBtn);
            document.getElementById('book-memo-more-btn').addEventListener('click', () => this._toggleBookMemoMore());
            document.getElementById('book-memo-tpl-item').addEventListener('click', () => { this._toggleBookMemoMore(false); this._openBookMemoTplSheet(); });
            document.getElementById('book-memo-revert').addEventListener('click', () => { this._toggleBookMemoMore(false); this._bookMemoRevert(); });
            // 外を押す・Esc はメニューだけを閉じる。下の読書ノートの Esc より先に登録する (1段ずつ)
            window.Surface.onOutside((e) => {
                const menu = document.getElementById('book-memo-more-menu');
                if (menu && !menu.hidden && window.Surface.isOutside(e, menu, document.getElementById('book-memo-more-btn'))) this._toggleBookMemoMore(false);
            });
            window.Surface.onEsc(document, (e) => {
                const menu = document.getElementById('book-memo-more-menu');
                if (!menu || menu.hidden) return;
                this._toggleBookMemoMore(false);
                e.stopImmediatePropagation();
                e.preventDefault();
            }, true);
        }
        // 見出しボタンの3択メニュー (イシュー#282)。クリックのたびに作って閉じたら消す永続しない
        // DOMのため、個別バインドではなくグローバルに1回だけ Esc/外側クリックの配線をし、都度
        // document から開いているメニューを探して閉じる (art-more-menu・8236行と同型)。下の
        // 長文メモEscハンドラより**先に**登録する(同じdocumentのcaptureフェーズは登録順に実行
        // される=メニューが開いていればエディタ全体を閉じる前にメニューだけを閉じて消費したい)。
        window.Surface.onOutside((e) => {
            const menu = document.querySelector('.mde-heading-menu');
            if (!menu) return;
            const btn = menu._mdeAnchorBtn;
            if (menu.contains(e.target) || (btn && btn.contains(e.target))) return;
            this._mdeCloseHeadingMenu();
        });
        window.Surface.onEsc(document, (e) => {
            if (!document.querySelector('.mde-heading-menu')) return;
            this._mdeCloseHeadingMenu();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);
        // イシュー#770 (#759-6): 表の欄も同じ (枠外のクリック・Esc で欄だけ閉じる)
        window.Surface.onOutside((e) => {
            const menu = document.querySelector('.mde-table-menu');
            if (!menu) return;
            if (window.Surface.isOutside(e, menu, menu._mdeAnchorBtn)) this._mdeCloseTableMenu();
        });
        window.Surface.onEsc(document, (e) => {
            if (!document.querySelector('.mde-table-menu')) return;
            this._mdeCloseTableMenu();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);

        // Esc・戻る(履歴)は「←」と同じ(保存して閉じる・イシュー#1173)。全モーダル共通の
        // Escハンドラ(622行, bubblingフェーズ)はモーダルに .modal-close が無いとただ閉じる(保存しない)
        // ため、それより先に処理して消費する(ui-standards NV-02)。
        window.Surface.onEsc(document, (e) => {
            const modal = document.getElementById('book-memo-modal');
            if (!modal || !modal.classList.contains('show')) return;
            // 確認ダイアログ(開いた時の中身に戻す・食い違いの箱)や見出しメニューが上に開いていれば、
            // そちらのEscを優先して奪わない(_artCloseBlockFs のEscハンドラ・8212行と同型のガード。
            // 見出しメニューは上のハンドラが先に登録されているため通常はここへ来る前に消費されるが、
            // 二重の安全網として明示チェックも残す)。
            if (document.querySelector('.cfm-overlay') || document.querySelector('.mde-heading-menu, .mde-table-menu')) return;
            // イシュー#819: テンプレートの管理の面が上に開いていれば、その面の Esc (← 戻る) に任せる
            if (document.querySelector('#book-memo-tpl-page.show')) return;
            // イシュー#819: テンプレートの一覧が上に開いていれば、一覧だけを閉じる (最前面だけ閉じる・ui-standards NV-02)
            if (document.querySelector('#book-memo-tpl-modal.show')) {
                this._closeBookMemoTplSheet();
                e.stopImmediatePropagation();
                e.preventDefault();
                return;
            }
            this._bookMemoFsDone();
            e.stopImmediatePropagation();
            e.preventDefault();
        }, true);

        // 長文メモ: 開き方セレクタ (settings.bookMemoOpenWith)
        const openWithSel = document.getElementById('book-memo-open-with');
        if (openWithSel) {
            this._reflectBookMemoEditor();
            openWithSel.addEventListener('change', () => {
                if (!this.userData.settings) this.userData.settings = {};
                this.userData.settings.bookMemoOpenWith = openWithSel.value;
                this.saveUserData();
            });
        }

        // 一覧カードの表示設定: 星 visibility + 星 overlay + メモ visibility (全て全体設定)
        const reRenderForDisplay = () => {
            this.updateDisplay();
            // 詳細を開いたまま右の列を畳んでいる時は、設定を変えただけで列を開かない (イシュー#1129)
            if (this._lastDetailBook && document.body.classList.contains('book-detail-pinned') && !document.body.classList.contains('right-collapsed')) {
                this.showBookDetail(this._lastDetailBook, !!this._lastDetailEditMode);
            }
        };
        // 本棚の表示形式 (settings.defaultView)。変更時は現在のビューも追従させる
        const defaultViewSel = document.getElementById('setting-default-view');
        if (defaultViewSel) {
            const dv = this.userData?.settings?.defaultView;
            defaultViewSel.value = ['covers', 'images', 'list'].includes(dv) ? dv : 'covers';
            defaultViewSel.addEventListener('change', () => {
                if (!this.userData.settings) this.userData.settings = {};
                this.userData.settings.defaultView = defaultViewSel.value;
                this.saveUserData({ deviceOnly: true });
                this.setView(defaultViewSel.value);
                this._refreshSettingsNow();
            });
        }
        const starVisSel = document.getElementById('setting-star-visibility');
        if (starVisSel) {
            starVisSel.addEventListener('change', () => { this._setDisplaySetting('starVisibility', starVisSel.value); this._syncCardDisplaySettings(); reRenderForDisplay(); });
        }
        const starOverlayCb = document.getElementById('setting-star-overlay');
        if (starOverlayCb) {
            starOverlayCb.checked = this._getStarOverlay();
            starOverlayCb.addEventListener('change', () => { this._setDisplaySetting('starOverlay', starOverlayCb.checked); reRenderForDisplay(); });
        }
        // しぼり込みに出す項目 (イシュー#982): チェック＝今ポップオーバーに出ているか
        const filterItemsBox = document.getElementById('setting-filter-items');
        if (filterItemsBox) {
            this._renderFilterItemsSetting();
            filterItemsBox.addEventListener('change', (e) => {
                const cb = e.target.closest('input[data-filter-item]');
                if (cb) this._setFilterItemShown(cb.dataset.filterItem, cb.checked);
            });
        }
        const memoVisSel = document.getElementById('setting-memo-visibility');
        if (memoVisSel) {
            memoVisSel.addEventListener('change', () => { this._setDisplaySetting('memoVisibility', memoVisSel.value); reRenderForDisplay(); });
        }
        this._syncCardDisplaySettings();
        // マウスをつないだ・外した時は、選べる物と本の表示を今の端末に合わせ直す (イシュー#1147)
        this._touchOnlyQuery().addEventListener('change', () => { this._syncCardDisplaySettings(); reRenderForDisplay(); });
        // 左の列の下のプラグインのボタン: 絵と名前 / 絵だけ (イシュー#1147)
        const pluginBtnSel = document.getElementById('setting-plugin-button-label');
        if (pluginBtnSel) {
            pluginBtnSel.value = this._pluginButtonIconOnly() ? 'icon' : 'icon-name';
            pluginBtnSel.addEventListener('change', () => { this._setDisplaySetting('pluginButtonLabel', pluginBtnSel.value); this._applyHeaderLayout(); });
        }
        // 「Kindleで読む」の開き方 (settings.kindleOpenWith: 'web' 既定 / 'app')
        const kindleOpenSel = document.getElementById('setting-kindle-open-with');
        if (kindleOpenSel) {
            kindleOpenSel.value = (this.userData?.settings?.kindleOpenWith === 'app') ? 'app' : 'web';
            kindleOpenSel.addEventListener('change', () => {
                if (!this.userData.settings) this.userData.settings = {};
                this.userData.settings.kindleOpenWith = kindleOpenSel.value;
                this.saveUserData();
                this._applyKindleOpenWith();
            });
        }

        // Amazon アソシエイト タグ (settings.affiliateId) — Plus 限定 (ADR-033)。
        // Free は運営タグ固定なので入力欄を隠す。Plus は自分のタグ設定/解除が可能。
        // 表示可否と値はプラン/同期に追従させる (起動時1回きりにしない) → _reflectAffiliateField()
        const affInput = document.getElementById('setting-affiliate-id');
        if (affInput) this._affiliateBind(affInput);
        this._reflectAffiliateField();

        // 共有画像に出す名前 (settings.ogpSiteName・送り先が自前の GitHub の時だけ使う・イシュー#1065)。
        // 欄は「送り先の設定」。空欄は「〇〇 の本棚」(PublishArticleGenerator.shareImageName)
        const ogpNameInput = document.getElementById('setting-ogp-site-name');
        if (ogpNameInput) {
            ogpNameInput.addEventListener('change', () => {
                if (!this.userData.settings) this.userData.settings = {};
                const v = PublicProfile.normalizeName(ogpNameInput.value);
                const cleaned = v === null ? Array.from(ogpNameInput.value.replace(/\s+/g, ' ').trim()).slice(0, PublicProfile.LIMITS.name).join('') : v;
                if (ogpNameInput.value !== cleaned) ogpNameInput.value = cleaned;
                this.userData.settings.ogpSiteName = cleaned;
                this.saveUserData();
                this._artOnPublishConfigChanged(); // 面の共有画像と一覧の絵を描き直す
            });
        }

        // アカウント (ログイン) は同期方式と独立した第一級の面。
        // 起動時はチップ反映のみ (GIS の外部読込はしない)。ログインボタンの描画は設定を開いた時だけ。
        this._setupAccountUI();
        this._reflectAccountChip();
        this._initUsageAlert();

        // Event delegation for modal content
        document.addEventListener('click', (e) => {
            // 編集モード切り替え (SVG 子要素クリック対応)
            const editBtn = e.target.closest('.edit-mode-btn');
            if (editBtn) {
                const asin = editBtn.dataset.asin;
                const book = this.books.find(b => b.asin === asin);
                if (book) this.showBookDetail(book, true);
                return;
            }
            const cancelBtn = e.target.closest('.cancel-edit-btn');
            if (cancelBtn) {
                const asin = cancelBtn.dataset.asin;
                const book = this.books.find(b => b.asin === asin);
                // ［編集を終える］。タイトル・著者・購入日を保存し、読む形へ戻る (イシュー#1212)
                if (book) this.saveBookChanges(asin);
                return;
            }
        });
    }

    setView(view) {
        if (!['covers', 'images', 'list'].includes(view)) view = 'covers';
        this.currentView = view;
        // 端末ごとの見た目の好みとして覚える (次回の起動もこの表示形式・イシュー#387)
        if (this.userData) {
            if (!this.userData.settings) this.userData.settings = {};
            this.userData.settings.defaultView = view;
        }
        this.updateDisplay();
        this.saveUserData({ deviceOnly: true });
        // ビューで列数(画像のみ/表紙)が変わるため、「大きさ」選択肢の列数表示も追従させる (イシュー#389)
        this._updateCoverSizeOptionLabels();
    }

    // 表示 popover の表示形式セグメントを現在ビューに同期
    _updateViewSegUI() {
        const seg = document.getElementById('view-seg');
        if (!seg) return;
        seg.querySelectorAll('.rseg').forEach(cell => {
            cell.classList.toggle('on', cell.dataset.view === this.currentView);
        });
    }

    /**
     * ヘッダー全 popover の共通制御 (toggle / 外側クリック / Esc)
     * data-popover-toggle 属性を持つボタンと、それに対応する popover をペアで処理。
     */
    _setupPopovers() {
        const pairs = [
            { btnId: 'toggle-filter',           popId: 'filter-popover',     onOpen: () => { this._placeFilterPanel(); this._onFilterPopoverOpen(); } },
            { btnId: 'toggle-display',          popId: 'display-popover',    onOpen: () => { this._updateViewSegUI(); this.updateSortDirectionButton(); } },
            { btnId: 'toggle-search',           popId: 'search-popover',     onOpen: () => {
                const input = document.getElementById('search-input');
                if (input) setTimeout(() => input.focus(), 0);
            }}
        ];

        // 重なり管理役 (イシュー#367 step5): popover は「移る前に閉じる」側 (kind:'popover'・onOpen:'closeOthers'・履歴に積まない)。
        // 表示は hidden 属性のまま (showClass:null)。管理役から閉じられた時 (別の面を開いた等) も onClose で hidden に戻す
        // 開いている間は、ボタンを押した形にする (枠と地。点は「効いている印」だけに使う・目34)
        const pressed = (pop, on) => document.getElementById(pairs.find(p => p.popId === pop.id).btnId)?.setAttribute('aria-expanded', String(on));
        const hide = (pop, reason) => { if (!pop) return; pop.hidden = true; pressed(pop, false); this._overlays().close(pop.id, { reason: reason || 'button' }); };
        const closeAll = (except) => {
            pairs.forEach(p => {
                const pop = document.getElementById(p.popId);
                if (pop && pop !== except) hide(pop, 'closeOthers');
            });
        };

        for (const { btnId, popId, onOpen } of pairs) {
            const btn = document.getElementById(btnId);
            const pop = document.getElementById(popId);
            if (!btn || !pop) continue;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const wasHidden = pop.hidden;
                if (wasHidden && btn.getAttribute('aria-disabled') === 'true') return; // 0冊の本棚 (_syncEmptyShelfTools)
                closeAll(wasHidden ? pop : null);
                if (wasHidden) {
                    pop.hidden = false;
                    pressed(pop, true);
                    this._overlays().open(pop, { kind: 'popover', hist: false, showClass: null, onOpen: 'closeOthers', size: 'none', onClose: () => { pop.hidden = true; pressed(pop, false); } });
                    if (popId !== 'filter-popover') this._keepPopoverInView(pop); // 絞り込みの面は自分で置く (_placeFilterPanel)
                    if (typeof onOpen === 'function') onOpen();
                } else {
                    hide(pop, 'button');
                }
            });
        }

        // 外側クリックで閉じる
        window.Surface.onOutside((e) => {
            for (const { btnId, popId } of pairs) {
                const pop = document.getElementById(popId);
                const btn = document.getElementById(btnId);
                if (!pop || pop.hidden) continue;
                if (pop.contains(e.target)) continue;
                if (btn && btn.contains(e.target)) continue;
                if (popId === 'filter-popover' && e.target.closest?.('.sc-more')) continue; // 条件の帯の「ほかN件」も、この面を開くボタン
                hide(pop, 'backdrop');
            }
        });

        // Esc で全 popover 閉じる
        window.Surface.onEsc(document, (e) => {
            pairs.forEach(({ popId }) => {
                const pop = document.getElementById(popId);
                if (pop && !pop.hidden) { hide(pop, 'esc'); e.preventDefault(); } // 1回の Esc で閉じるのは1つ (選択の状態まで終えない・イシュー#1125)
            });
        });
    }

    // ボタンの真下に置いた面が、一覧の箱か画面の端からはみ出す分だけ横へずらす (イシュー#1129)。箱の外へ出た分は切れて見えないため
    _keepPopoverInView(pop) {
        const edge = 8;
        pop.style.translate = '';
        const r = pop.getBoundingClientRect(), v = document.getElementById('view-bookshelf').getBoundingClientRect();
        const min = Math.max(v.left, 0) + edge, max = Math.min(v.right, window.innerWidth) - edge;
        const dx = r.left < min ? min - r.left : Math.min(0, max - r.right);
        if (dx) pop.style.translate = `${dx}px`;
    }

    // ===== ⌘K コマンドパレット (Phase D) =====

    /**
     * パレットの初期化: トリガーボタン + ⌘K + 入力/キーボード操作を bind。
     */
    _setupCommandPalette() {
        if (this._paletteBound) return;
        this._paletteBound = true;

        const trigger = document.getElementById('palette-trigger');
        if (trigger) trigger.addEventListener('click', () => this._openPaletteFromUi());

        // 画面に添えるキーの字 (Mac は ⌘・ほかは Ctrl・幅900以下では出さない)。幅が境を越えたら書き直す
        window.Shortcuts.paintHints();
        window.viewport.onChange(() => window.Shortcuts.paintHints());

        // ⌘K / Ctrl+K でトグル (キーは js/ui/shortcuts.js の表)
        window.Shortcuts.on('palette.toggle', () => {
            const pal = document.getElementById('command-palette');
            if (pal && !pal.hidden) this._closePalette();
            else this._openPaletteFromUi();
        });

        // ? / ⌘/ を押している間だけ、キーの一覧を半透明で出す (キーは js/ui/shortcuts.js の表)。
        // - 押し続けのくり返し (repeat) では何もしない＝点滅しない。フォーカス・入力欄の字は変えない (面のスタックに載せない)
        // - 短い押し (PEEK_HOLD_MS 未満で離した) は出しっぱなしにする＝一瞬で消えない。もう一度押す・Esc・どこかを押すで消す
        // - ⌘K のコマンドから開いた一覧 (#shortcut-help-modal) が開いている時は、キーで閉じる
        const PEEK_HOLD_MS = 400;
        let peek = null; // { code, mod, at, sticky }
        const hidePeek = () => { peek = null; this._hideShortcutPeek(); };
        const peekDown = (e) => {
            if (e.repeat) return;
            if (this._overlays().has('shortcut-help-modal')) { this.closeShortcutHelp(); return; }
            if (peek) { if (peek.sticky) hidePeek(); return; }
            peek = { code: e.code, mod: e.metaKey ? 'Meta' : (e.ctrlKey ? 'Control' : ''), at: Date.now(), sticky: false };
            this._showShortcutPeek();
        };
        window.Shortcuts.on('help.open', peekDown);
        window.Shortcuts.on('help.openMod', peekDown);
        window.Shortcuts.onKeyUp((e) => {
            if (!peek || peek.sticky) return;
            if (e.type === 'blur') { hidePeek(); return; }
            // Mac は ⌘ を押している間ほかのキーの keyup が来ない＝⌘ を離した時も離したとみなす
            const released = (e.code && e.code === peek.code) || (peek.mod && e.key === peek.mod);
            if (!released) return;
            if (Date.now() - peek.at < PEEK_HOLD_MS) { peek.sticky = true; return; }
            hidePeek();
        });
        document.addEventListener('keydown', (e) => {
            if (!peek || !peek.sticky) return;
            if (window.Surface.isEsc(e)) {
                e.preventDefault();
                e.stopImmediatePropagation(); // 出しっぱなしの一覧だけを消す (下の面は閉じない)
                hidePeek();
                return;
            }
            // 出したままの時は ↑↓・PageUp/PageDown で一覧の中を動かす (下の画面には渡さない)
            if (!window.Shortcuts.match('help.scroll', e)) return;
            const body = document.getElementById('shortcut-peek-body');
            if (!body) return;
            const page = Math.max(40, body.clientHeight * 0.9);
            const dy = e.key === 'ArrowUp' ? -40 : e.key === 'ArrowDown' ? 40 : e.key === 'PageUp' ? -page : e.key === 'PageDown' ? page : 0;
            e.preventDefault();
            e.stopImmediatePropagation();
            body.scrollTop += dy;
        }, true);
        // 一覧の外を押すと消す (一覧の中を押しても消えない＝指で中を動かせる)
        document.addEventListener('pointerdown', (e) => {
            if (!peek || !peek.sticky) return;
            const el = document.getElementById('shortcut-peek');
            if (el && e.target && el.contains(e.target)) return;
            hidePeek();
        }, true);
        // ホイール・トラックパッドは一覧の中だけを動かす (下の画面へ伝えない)
        const peekEl = document.getElementById('shortcut-peek');
        const peekBody = document.getElementById('shortcut-peek-body');
        if (peekEl && peekBody) {
            peekEl.addEventListener('wheel', (e) => { e.preventDefault(); peekBody.scrollTop += e.deltaY; }, { passive: false });
            peekBody.addEventListener('scroll', () => this._markShortcutPeekMore());
        }
        const helpClose = document.getElementById('shortcut-help-close');
        if (helpClose) helpClose.addEventListener('click', () => this.closeShortcutHelp());
        const helpModal = document.getElementById('shortcut-help-modal');
        if (helpModal) helpModal.addEventListener('click', (e) => { if (window.Surface.isBackdrop(e, helpModal)) this.closeShortcutHelp(); });

        const backdrop = document.getElementById('cmdk-backdrop');
        if (backdrop) backdrop.addEventListener('click', () => this._closePalette());

        const input = document.getElementById('cmdk-input');
        if (input) {
            input.addEventListener('input', () => this._renderPaletteResults(input.value));
            input.addEventListener('keydown', (e) => this._onPaletteKeydown(e));
        }
        document.getElementById('cmdk-close')?.addEventListener('click', () => this._closePalette());

        // 欄の × と、0件の［検索の語を消去］。押してもフォーカスを欄に残す (スマホのキーボードを閉じない)
        const clearSel = '#cmdk-input-clear, .cmdk-clear';
        const keepFocus = (e) => { if (e.target.closest(clearSel)) e.preventDefault(); };
        const pal = document.getElementById('command-palette');
        pal?.addEventListener('pointerdown', keepFocus);
        pal?.addEventListener('mousedown', keepFocus);
        pal?.addEventListener('click', (e) => {
            if (!e.target.closest(clearSel)) return;
            input.value = '';
            this._renderPaletteResults('');
            input.focus({ preventScroll: true });
        });

        const results = document.getElementById('cmdk-results');
        if (results) {
            results.addEventListener('click', (e) => {
                const item = e.target.closest('.cmdk-item');
                if (item) this._runPaletteIndex(parseInt(item.dataset.idx));
            });
            results.addEventListener('mousemove', (e) => {
                const item = e.target.closest('.cmdk-item');
                if (item) this._setPaletteActive(parseInt(item.dataset.idx), false);
            });
        }
    }

    // イシュー#765: 人の操作で検索 (⌘K パレット) を開く入口 (引き出しの「検索」・ヘッダーの検索・⌘K・下のナビの「検索」) は
    // ここを通す。引き出し (スマホの左ナビ) が開いていれば閉じ、その段をパレットへ引き継ぐ (17表 R22「ドロワーは先に
    // 閉じている」・K2・#764 の公開と同じ型)。閉じるのと開くのは同じ同期の塊で行う (間に await を挟むと引き出しの go(-1) が
    // 先に飛び、push→replace の引き継ぎが効かない＝#259 型)。閉じずに重ねると、パレットで本棚を選ぶ・設定を開く時に
    // 引き出しの閉じが次の replace と合流し、D06 の自己修復が1段余分に戻って、戻るでアプリの外へ出ていた。
    // 進むの開き直し (reopen の表) は _openPalette を直に呼ぶ＝ここを通さない (開き直しの最中に go(-1) を出さない)。
    // _closeDrawer は開いていなければ何もしない＝PC 幅 (引き出しが無い) は変わらない
    _openPaletteFromUi() {
        this._closeDrawer();
        this._openPalette();
    }

    _openPalette() {
        const pal = document.getElementById('command-palette');
        const input = document.getElementById('cmdk-input');
        if (!pal || !input) return;
        this._closeFloatingFaces(); // キーで開くと外を押さない＝開いていた「…」や絞り込みの面が後ろに残る (イシュー#1129)
        pal.hidden = false;
        // 重なり管理役 (イシュー#367 step5): 中 (md・ハヘロ 05:40「検索は中」)。表示は hidden 制御のまま (showClass:null)・旧 CSS の z-index 1100 は撤去
        this._overlays().open(pal, { kind: 'modal', size: 'md', hist: false, showClass: null, sizeTarget: '.cmdk-panel' });
        document.body.classList.add('cmdk-open');
        input.value = '';
        this._renderPaletteResults('');
        this._surface().open('command-palette', { close: (o) => this._closePalette(o) });
        this._paletteKbOff?.();
        this._paletteKbOff = this._watchPaletteKeyboard(pal);
        // その場で入れる (開いた直後に打った字を落とさない)。後から別の口が取った時のために次の番でも入れ直す。
        // 欄は空にしてあるので select() はしない (次の番で select すると、その間に打った字が次の字で消える)
        input.focus();
        setTimeout(() => { if (document.activeElement !== input && !pal.hidden) input.focus(); }, 0);
    }

    // スマホのキーボードが出ている間、窓の下端をキーボードの上端より上に収める (設計書24 K-5 の目25)。
    // 残りが少ない時 (横向きなど) は、上の余白も詰める。閉じる時に返り値で外す
    _watchPaletteKeyboard(pal) {
        const panel = pal.querySelector('.cmdk-panel');
        const reset = () => { panel.style.marginTop = ''; panel.style.maxHeight = ''; };
        const off = window.viewport.watchKeyboard((kb) => {
            const ih = window.innerHeight;
            if (kb.visTop <= 0 && kb.visBottom >= ih) { reset(); return; }
            const base = pal.getBoundingClientRect().top; // 保存の失敗の帯が出ている間は 0 より下
            const from = Math.max(base, kb.visTop);
            const room = (gap) => kb.visBottom - from - gap - 8;
            const gap = room(ih * 0.12) < 200 ? 8 : ih * 0.12;
            panel.style.marginTop = `${Math.round(from - base + gap)}px`;
            panel.style.maxHeight = `${Math.floor(Math.max(0, Math.min(ih * 0.7, room(gap))))}px`;
        }, { box: pal });
        return () => { off(); reset(); };
    }

    _closePalette({ fromHistory = false, silent = false } = {}) {
        const pal = document.getElementById('command-palette');
        if (!pal) return;
        this._paletteKbOff?.(); this._paletteKbOff = null;
        // 隠す前に入力欄のフォーカスを外す (持ったまま隠すと WebKit で次の Tab が動かない)。
        // 戻し先は重なり管理役の close が開く前の所へ戻す。本・本棚の行き先は _runPaletteIndex が決める
        const ae = document.activeElement;
        if (ae && pal.contains(ae) && typeof ae.blur === 'function') ae.blur();
        pal.hidden = true;
        this._overlays().close('command-palette', { reason: fromHistory ? 'history' : 'button' });
        document.body.classList.remove('cmdk-open');
        this._paletteItems = null;
        if (silent) {
            // イシュー#259: 呼び出し元 (switchBookshelf) がこの直後に history.replaceState で
            // 履歴エントリを書き換えるため、ここでは history.back() を予約しない。
            const st = this._modalHistStack;
            if (st) { const i = st.findIndex((e) => e.id === 'command-palette'); if (i !== -1) st.splice(i, 1); }
            return;
        }
        this._surface().close('command-palette', { fromHistory });
    }

    // 公開の記事一覧を開く (左ナビの「公開」と ⌘K の共通の入口)。
    // イシュー#760: 左ナビで移るのは同じ挙動＝設定を閉じてから開く (上に重ねると、公開を閉じた時に裏の設定がまた出る)
    _openPublishFromNav() {
        this._closePageFacesForNav();
        return this.openPublishPagesModal();
    }

    // 人が本を開いた・本棚を移った・⌘K で選んだ時に「最近使ったもの」へ控える (この端末だけ・js/ui/palette-recent.js)。
    // 起動の復元・直リンク・戻る/進む・描き直しからは呼ばない
    // 書く時に、今は無い本・本棚の行を落とす (コマンド・プラグインは幅や読み込みの途中で一時的に引けないことがあるので残す)
    _noteRecent(k, id) {
        if (!window.PaletteRecent) return;
        const exists = (rk, rid) => {
            if (rk === 'book') return (this.books || []).some((b) => b.asin === rid);
            if (rk === 'shelf') return (this.userData.bookshelves || []).some((bs) => bs.id === rid);
            return true;
        };
        window.PaletteRecent.record(k, id, { exists });
    }

    // 「最近使ったもの」の行を今の本・本棚・コマンドへ引き直す (引けない物は出さない)
    _paletteRecentItems(cmds) {
        if (!window.PaletteRecent) return [];
        const excludedSet = new Set((this.userData._storage && this.userData._storage.exclusions) || []);
        const plugCmds = (this.pluginAPI && typeof this.pluginAPI.getPluginCommands === 'function') ? this.pluginAPI.getPluginCommands() : [];
        const group = '最近使ったもの';
        return window.PaletteRecent.resolve((k, id) => {
            if (k === 'book') {
                if (excludedSet.has(id)) return null;
                const b = (this.books || []).find((x) => x.asin === id);
                return b ? { ...this._paletteBookItem(b), group } : null;
            }
            if (k === 'shelf') {
                const bs = (this.userData.bookshelves || []).find((x) => x.id === id);
                if (bs) return { ...this._paletteShelfItem(bs), group };
                // イシュー#942: 自動の本棚は登録が今ある時だけ (プラグインを切ったら出さない)
                const smart = this._smartShelfOf(id);
                return smart ? { ...this._paletteSmartItem(smart), group } : null;
            }
            if (k === 'cmd') {
                const c = cmds.find((x) => x.id === id);
                return c ? { ...this._paletteCmdItem(c), group } : null;
            }
            if (k === 'plugin') {
                const c = plugCmds.find((x) => x.id === id);
                return c ? { ...this._palettePluginItem(c), group } : null;
            }
            return null;
        });
    }

    // ⌘K を閉じた時の履歴の戻り (popstate) が着いてから fn を呼ぶ。
    // 長文メモ・公開の一覧は読み込みを待ってから段を積むので、先に積むと後から着いた戻りがその段ごと閉じてしまう
    _afterPaletteHistory(fn) {
        let done = false;
        const go = () => {
            if (done) return;
            done = true;
            window.removeEventListener('popstate', go);
            clearTimeout(timer);
            fn();
        };
        window.addEventListener('popstate', go);
        const timer = setTimeout(go, 400);
    }

    _paletteCmdItem(cmd) {
        return { kind: 'cmd', recentId: cmd.id, group: 'コマンド', icon: cmd.icon, title: cmd.title, sub: '', run: cmd.run };
    }

    _palettePluginItem(cmd) {
        return {
            kind: 'plugin', recentId: cmd.id, group: 'プラグイン', icon: cmd.icon || 'puzzle', iconValue: cmd.icon,
            title: cmd.title, sub: '',
            run: () => { this._closePalette(); try { cmd.run(); } catch (e) { console.error(`[plugin command "${cmd.id}"]`, e); } }
        };
    }

    _paletteShelfItem(bs) {
        return {
            kind: 'shelf', recentId: bs.id, group: '本棚', icon: bs.iconName || 'library', iconValue: bs.iconName,
            title: bs.name || bs.id, sub: bs.isSpecial ? '特殊本棚' : '本棚',
            // イシュー#746: 当たり方は name と id のまま。出す文字だけ親からのパス (T1)
            titleHtml: (!bs.isSpecial && window.BookshelfUI && window.BookshelfUI.shelfPathHtml) ? window.BookshelfUI.shelfPathHtml(this.bookshelfManager, bs) : null,
            run: () => this.switchBookshelf(bs.id)
        };
    }

    // イシュー#942 (表・⌘K): 自動の本棚の行。名前は label 1つ (親が無い＝パスにしない)。行き先は本棚の画面
    _paletteSmartItem(entry) {
        return {
            kind: 'shelf', recentId: entry.key, group: '本棚', icon: entry.icon || 'sparkles', iconValue: entry.icon,
            title: entry.label, sub: '自動の本棚', titleHtml: null,
            run: () => this.switchBookshelf(entry.key)
        };
    }

    _paletteBookItem(b) {
        return { ...BookList.cmdkEntry(b), kind: 'book', recentId: b.asin, run: () => { this._closePalette(); this.showBookDetail(b); } };
    }

    /**
     * パレットで実行できるコマンド一覧 (ヘッダーから移設した操作を含む)。
     */
    _paletteCommands() {
        const navMain = () => { if (this.router) this._navigateFromUi('main'); else this._setBodyView('main'); };
        const isMobile = window.viewport.isNarrow(); // 境目はjs/ui/viewport.js(900px)に一本化(イシュー#505)
        const cmds = [
            { id: 'home', icon: 'home',              title: 'ホームへ',                       keywords: 'home ホーム main 戻る top 本棚一覧', run: navMain }, // #824: 「本棚一覧」という画面は無い＝表示名はホームだけ(別名で当たるのは残す)
            { id: 'view-covers', icon: 'image',             title: '表示形式: 表紙',                 keywords: 'view 表示 表紙 cover ひょうじ', run: () => this.setView('covers') },
            { id: 'view-images', icon: 'images',            title: '表示形式: 画像のみ',             keywords: 'view 表示 画像 表紙ウォール images がぞう', run: () => this.setView('images') },
            { id: 'view-list', icon: 'list',              title: '表示形式: リスト',               keywords: 'view 表示 リスト list', run: () => this.setView('list') },
            { id: 'shelf-manage', icon: 'pen-line',          title: '本棚を管理',                     keywords: '本棚 管理 manage bookshelf へんしゅう', run: () => this.showBookshelfManager() },
            { id: 'shelf-new', icon: 'plus',              title: '本棚を追加',                     keywords: '本棚 新規 作成 add new create', run: () => this.showBookshelfForm() },
            ...(this._envFlags().sp ? [] : [{ id: 'import-kindle', icon: 'download',          title: '本を取り込む',                   keywords: 'import Kindleの本を取り込む 取込 取り込み インポート', run: () => this.showImportModal({ keep: true }) }]), // スマホの入口は設定の「蔵書」だけ (ADR-280)
            { id: 'book-add', icon: 'plus',              title: '本を手動で追加',                 keywords: '手動 追加 add book マニュアル', run: () => this.showAddBookModal() },
            { id: 'exclusions', icon: 'ban',               title: '除外した本を開く',               keywords: '除外 除外一覧 exclusion じょがい', run: () => this.showExclusionsModal() },
            { id: 'settings', icon: 'settings',          title: '設定を開く',                     keywords: 'settings 設定 config せってい', run: () => this._openSettingsModal() },
            { id: 'plugins', icon: 'puzzle',            title: 'プラグインを開く',               keywords: 'plugin プラグイン 公式 拡張 ぷらぐいん', run: () => this._openSettingsModal('plugins-section') }, // #943: 専用ページ
            { id: 'publish-list', icon: 'globe', title: '記事エディタを開く',           keywords: 'publish 公開 記事 一覧 article エディタ editor こうかい きじ', run: () => this._afterPaletteHistory(() => this._openPublishFromNav()) },
        ];
        // 本の詳細が開いている時だけ: その本の長文メモ (詳細の「長文メモ」ボタンと同じ関数)
        const memoBtn = document.querySelector('#app-detail .memo-file-btn');
        if (memoBtn && memoBtn.dataset.asin && memoBtn.getClientRects().length > 0) {
            const asin = memoBtn.dataset.asin;
            cmds.push({ id: 'book-memo', icon: 'file-text', title: 'この本の読書ノートを開く', keywords: 'memo メモ 長文 note ちょうぶん', run: () => this._afterPaletteHistory(() => this.openOrCreateBookMemo(asin)) });
        }
        // 長文メモが開いていてテンプレートの登録がある時だけ (#935): 本文の Tab は字下げなので、キーで「…」の［テンプレートを挿入］と同じ一覧へ行く道
        if (document.querySelector('#book-memo-modal.show') && this._bookMemoEditor && (this.pluginAPI?.getBookMemoTemplateList?.() || []).length) {
            cmds.push({ id: 'book-memo-tpl', icon: 'clipboard', title: '読書ノートにテンプレートを入れる', keywords: 'template テンプレート ひな形 雛形 memo メモ 長文', run: () => this._afterPaletteHistory(() => this._openBookMemoTplSheet()) });
        }
        // キーの一覧: キーボードの無いタッチだけの端末 (hover: none かつ pointer: coarse) では出さない。
        // スマホにキーボードをつないだ時は「?」・⌘/ を押している間に出る (幅や端末では止めない)
        if (!this._isTouchOnly()) cmds.splice(cmds.findIndex((c) => c.id === 'exclusions'), 0, { id: 'shortcut-help', icon: 'keyboard', title: 'キーボードショートカット', keywords: 'ショートカット キー ヘルプ ? shortcut key help keyboard', run: () => this._afterPaletteHistory(() => this.showShortcutHelp()) });
        // ペイン開閉は PC のみ (モバイルはドロワー/フルシートで概念が異なり矛盾するため出さない)
        if (!isMobile) {
            cmds.push(
                { id: 'pane-left', icon: 'panel-left',  title: '左の列を開閉',           keywords: 'sidebar pane left ペイン 折りたたみ', run: () => this._togglePane('left') },
                { id: 'pane-right', icon: 'panel-right', title: '右の列を開閉', keywords: 'detail pane right ペイン 折りたたみ', run: () => this._togglePane('right') }
            );
        }
        return cmds;
    }

    _renderPaletteResults(query) {
        const results = document.getElementById('cmdk-results');
        if (!results) return;
        const sq = window.SearchText.query(query); // 本棚の検索と同じ比べ方 (空白・全角と半角・大小を区別しない)
        const q = window.SearchText.norm(query);
        const items = [];

        const matches = (text) => sq.empty || sq.hit(text);

        // 0) 最近使ったもの (何も打っていない時だけ・一番上)。下の群からは消さない
        const cmds = this._paletteCommands();
        if (!q) items.push(...this._paletteRecentItems(cmds));

        // 1) コマンド (組み込み)
        for (const cmd of cmds) {
            if (matches(cmd.title) || matches(cmd.keywords)) items.push(this._paletteCmdItem(cmd));
        }

        // 1b) プラグイン登録コマンド
        if (this.pluginAPI && typeof this.pluginAPI.getPluginCommands === 'function') {
            for (const cmd of this.pluginAPI.getPluginCommands()) {
                if (matches(cmd.title) || matches(cmd.keywords)) items.push(this._palettePluginItem(cmd));
            }
        }

        // 2) 本棚。イシュー#824 U-3(a): 種類の名前 (「本棚」等) を打った時は名前に関係なく本棚を全部出す
        //    (名前の部分一致だけだと、名前に「本棚」を含む本棚しか出なかった)。本は「本」1字が題にも入るので種類の名前にしない。
        //    コマンドは空の時に全部出ているので足さない
        const shelfCategory = ['本棚', 'ほんだな', 'shelf', 'shelves', 'bookshelf', 'bookshelves'].includes(q);
        for (const bs of (this.userData.bookshelves || [])) {
            if (shelfCategory || matches(bs.name) || matches(bs.id)) items.push(this._paletteShelfItem(bs));
        }
        // イシュー#942: 自動の本棚 (登録簿) も本棚として出す。当たり方は label と id
        for (const entry of (this._smartShelves()?.list?.() || [])) {
            if (shelfCategory || matches(entry.label) || matches(entry.id)) items.push(this._paletteSmartItem(entry));
        }

        // 3) 本 (query があるときのみ、上位 30 件)。除外済みの本は出さない。31冊目が在ったら見出しにそう書く
        const BOOK_MAX = 30;
        let moreBooks = false;
        if (q) {
            let count = 0;
            const excludedSet = new Set((this.userData._storage && this.userData._storage.exclusions) || []);
            for (const book of (this.books || [])) {
                if (excludedSet.has(book.asin)) continue;
                if (sq.hitBook(book) || matches(book.asin)) {
                    if (count >= BOOK_MAX) { moreBooks = true; break; }
                    items.push(this._paletteBookItem(book));
                    count++;
                }
            }
        }

        this._paletteItems = items;
        this._paletteActive = 0;

        if (items.length === 0) {
            results.innerHTML = `<div class="cmdk-empty"><div>該当なし</div><button type="button" class="btn btn-secondary cmdk-clear">検索の語を消去</button></div>`;
            return;
        }

        const counts = {};
        items.forEach((it) => { counts[it.group] = (counts[it.group] || 0) + 1; });
        const bookGroup = moreBooks ? items[items.length - 1].group : null; // 本はいつも最後の群
        let html = '';
        let lastGroup = null;
        items.forEach((it, idx) => {
            if (it.group !== lastGroup) {
                html += `<div class="cmdk-group" data-group="${it.group}">${it.group} <span>${counts[it.group]}件${it.group === bookGroup ? 'まで表示' : ''}</span></div>`;
                lastGroup = it.group;
            }
            const iconHtml = it.iconValue
                ? `<span class="cmdk-item-icon" data-icon-value="${(it.iconValue || '').replace(/"/g, '&quot;')}">${window.renderIcon(it.icon, { size: 16 })}</span>`
                : `<span class="cmdk-item-icon">${window.renderIcon(it.icon, { size: 16 })}</span>`;
            html += `
                <div class="cmdk-item${idx === 0 ? ' is-active' : ''}${it.kind === 'book' ? ' cmdk-book' : ''}" data-idx="${idx}">
                    ${iconHtml}
                    <span class="cmdk-item-title">${it.titleHtml || BookshelfEscape.escapeHtml(it.title)}</span>
                    ${it.sub ? `<span class="cmdk-item-sub">${BookshelfEscape.escapeHtml(it.sub)}</span>` : ''}
                </div>`;
        });
        results.innerHTML = html;
        requestAnimationFrame(() => { if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(results); window.VolTail.fit(results); }); // イシュー#746 (T1)
    }

    _setPaletteActive(idx, scroll = true) {
        const results = document.getElementById('cmdk-results');
        if (!results || !this._paletteItems) return;
        const items = results.querySelectorAll('.cmdk-item');
        if (!items.length) return;
        idx = Math.max(0, Math.min(idx, items.length - 1));
        this._paletteActive = idx;
        items.forEach((el, i) => el.classList.toggle('is-active', i === idx));
        if (scroll) items[idx].scrollIntoView({ block: 'nearest' });
    }

    _onPaletteKeydown(e) {
        // パレットを閉じても入力欄にフォーカスが残ることがある。閉じている間は欄のキー処理をしない
        // (しないと、パレットから開いた面への最初の Esc をここが取ってしまう)
        const pal = document.getElementById('command-palette');
        if (!pal || pal.hidden) return;
        // 変換中のキー (候補を選ぶ ↑↓・確定の Enter・取り消しの Esc) は欄の操作にしない
        if (window.Surface.isComposing(e)) return;
        if (window.Surface.isEsc(e)) { e.preventDefault(); this._closePalette(); return; }
        if (!this._paletteItems || !this._paletteItems.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); this._setPaletteActive((this._paletteActive ?? 0) + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); this._setPaletteActive((this._paletteActive ?? 0) - 1); }
        else if (e.key === 'Enter') { e.preventDefault(); this._runPaletteIndex(this._paletteActive ?? 0); }
    }

    _runPaletteIndex(idx) {
        const it = this._paletteItems && this._paletteItems[idx];
        if (!it) return;
        // 本/本棚は run 内 (showBookDetail/switchBookshelf) が画面遷移とクローズを担う。
        // 本棚はイシュー#259: ここで先に _closePalette() を呼ぶと history.back() が予約され、
        // switchBookshelf() が積む新しい履歴と非同期に競合するため、switchBookshelf 側に
        // 「パレットがまだ開いている」ことを検知させ、silent クローズ+replaceState で処理させる。
        // 閉じ方は行の種類で決める (群の名前では見ない＝「最近使ったもの」の群にも本・本棚が入るため)
        const closesInRun = it.kind === 'book' || it.kind === 'shelf';
        if (it.recentId) this._noteRecent(it.kind, it.recentId);
        if (!closesInRun) this._closePalette();
        try { it.run(); } catch (err) { console.warn('palette command failed', err); }
        this._focusAfterPalette(it.kind);
    }

    // ⌘K を閉じた後の行き先 (1か所で決める)。
    //   本 → 本の詳細の題 (次の Tab が詳細の中の最初のボタン)
    //   本棚 → 本の一覧 (一覧の中へ入れる口が無い間は一覧の入れ物)
    //   コマンド・プラグイン → 決めない: 面が開けば重なり管理役がその中へ入れ、何も開かなければ _closePalette が開く前の所へ戻す
    _focusAfterPalette(kind) {
        if (kind !== 'book' && kind !== 'shelf') return;
        const pick = () => {
            if (kind === 'book') return document.querySelector('#app-detail .bd-title');
            const list = document.getElementById('bookshelf');
            const r = list && list._kbRove;
            return (r && r.current()) || document.querySelector('#bookshelf .book-item') || list;
        };
        const go = (tries) => {
            const t = pick();
            const ok = t && (t.offsetParent !== null || t.getClientRects().length > 0);
            if (!ok) { if (tries > 0) setTimeout(() => go(tries - 1), 50); return; }
            if (t.tabIndex < 0 && !t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
            try { t.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        };
        setTimeout(() => go(20), 0);
    }

    // ===== 本を選択している状態と、選択した本の操作 (Phase E) =====

    _setupSelectMode() {
        if (this._selectModeBound) return;
        this._selectModeBound = true;
        this.selectMode = false;
        this.selectedAsins = new Set();

        const toggleBtn = document.getElementById('toggle-select-mode');
        if (toggleBtn) toggleBtn.addEventListener('click', () => this._toggleSelectMode());

        const bar = document.getElementById('bulk-bar');
        if (bar && window.ResizeObserver) new ResizeObserver(() => this._syncBulkBarRows()).observe(bar);
        document.getElementById('bulk-all')?.addEventListener('click', () => this._bulkSelectAll());
        document.getElementById('bulk-end')?.addEventListener('click', () => this._exitSelectMode());
        document.getElementById('bulk-more')?.addEventListener('click', (e) => this._toggleBulkMoreMenu(e.currentTarget));

        // 選択の状態の Esc。上に開いた面 (帯の小窓・「…」も)・絞り込みの面・本の詳細が在る間は、そちらの Esc に任せる (イシュー#1125)
        window.Surface.onEsc(document, (e) => {
            if (e.defaultPrevented || !this.selectMode || !document.body.classList.contains('app-view-bookshelf')) return;
            if (((this._overlays() && this._overlays().stack) || []).length || !this._selectFaceOnTop()) return;
            this._exitSelectMode();
            e.preventDefault();
        });

        const exclBtn = document.getElementById('bulk-exclude');
        if (exclBtn) exclBtn.addEventListener('click', () => this._bulkExclude());

        const moveFrontBtn = document.getElementById('bulk-move-front');
        if (moveFrontBtn) moveFrontBtn.addEventListener('click', () => this._bulkMoveToFront());

        const removeShelfBtn = document.getElementById('bulk-remove-shelf');
        if (removeShelfBtn) removeShelfBtn.addEventListener('click', () => this._bulkRemoveFromShelf());

        document.getElementById('bulk-add-shelf')?.addEventListener('click', () => this._openShelfPicker({
            anchor: () => document.getElementById('bulk-add-shelf'),
            onPick: (internalId) => this._bulkAddToShelf(internalId),
        }));
        document.getElementById('bulk-shelf-new')?.addEventListener('click', () => this._pickerAddNewShelf());
    }

    _toggleSelectMode() { if (this.selectMode) this._exitSelectMode(); else this._enterSelectMode(); }

    _enterSelectMode() {
        if (this.selectMode || this._isShelfEmpty()) return;
        this.selectMode = true;
        this._markSelectMode();
        this._updateBulkBar();
        this._syncSelectFace();
    }

    // 選択の状態だけを終える (「終了」・入口をもう一度・Esc・戻る)。画面は移らない
    _exitSelectMode({ fromHistory = false } = {}) {
        if (!this.selectMode) return;
        const inBar = !!document.getElementById('bulk-bar')?.contains(document.activeElement);
        this.selectMode = false;
        this._markSelectMode();
        this._clearSelection();
        this._surface().pop('bulk-bar', { fromHistory });
        if (inBar) document.getElementById('toggle-select-mode')?.focus({ preventScroll: true }); // 帯ごと消えるので、入口へ戻す
    }

    _markSelectMode() {
        document.body.classList.toggle('select-mode', this.selectMode);
        const btn = document.getElementById('toggle-select-mode');
        if (btn) { btn.classList.toggle('is-active', this.selectMode); btn.setAttribute('aria-pressed', String(this.selectMode)); }
        this._syncEmptyShelfTools();
    }

    // 本棚に本が1冊も無い (検索・絞り込みで0件になっただけの時は当たらない)
    _isShelfEmpty() { return !(this.filteredBooks || []).length && !this._currentShelfAsins().length; }

    // 0冊の本棚では、検索・絞り込み・選択を押せない形にし、理由をボタンの下に出す (イシュー#1129・設計書24 K-4)。
    // 条件で決まる自動の本棚は、本を足しても入らないので、理由は一覧の所の文 (入れ方) に任せる。
    // 選択の状態が続いている間は、入口が「終える」口なので押せるままにする
    _syncEmptyShelfTools() {
        const empty = this._isShelfEmpty();
        const smartOnly = empty && (this.books || []).length > 0 && !!this._smartShelfOf(this.currentBookshelf);
        const note = document.getElementById('shelf-empty-note');
        if (note) note.hidden = !empty || smartOnly;
        for (const id of ['toggle-search', 'toggle-filter', 'toggle-select-mode']) {
            const btn = document.getElementById(id);
            if (!btn) continue;
            if (empty && !(id === 'toggle-select-mode' && this.selectMode)) {
                btn.setAttribute('aria-disabled', 'true');
                btn.setAttribute('aria-describedby', smartOnly ? 'bookshelf-empty-sub' : 'shelf-empty-note');
            } else { btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-describedby'); }
        }
    }

    // 選択の状態の段 (イシュー#1125): 本棚が見えている間だけ、履歴の一番上に1段積む。ほかの画面・別の本棚へ移る時は台帳が畳む
    // (js/nav-state.js の SHELF_FACES) ので、移った後と戻った後にここで積み直す。選んだ印と状態は段と別に持つ (ADR-267)
    _syncSelectFace() {
        if (!this.selectMode || !this.nav || this.nav.hasFace('bulk-bar')) return;
        const body = document.body.classList;
        if (!body.contains('app-view-bookshelf')) return;
        // 上に面が在る間は積まない。狭い幅の本の詳細は本棚を隠すので、閉じて戻った時に積む
        if (this.nav.state.faces.some((f) => f.id !== 'book-detail')) return;
        if (window.viewport.isNarrow() && body.contains('book-detail-pinned')) return;
        this._surface().open('bulk-bar');
    }

    _selectFaceOnTop() {
        const faces = this.nav ? this.nav.state.faces : [];
        return !faces.length || faces[faces.length - 1].id === 'bulk-bar';
    }

    _clearSelection() {
        this._flushListTail(); // 段階描画でまだ置いていないカードの印も外す (イシュー#1103)
        if (this.selectedAsins) this.selectedAsins.clear();
        document.querySelectorAll('.book-item.selected').forEach(el => el.classList.remove('selected'));
        this._closeShelfPicker();
        this._updateBulkBar();
    }

    // 帯の操作の後: 0冊に戻し、選択の状態は続ける。操作のボタンは押せなくなるので、フォーカスを帯の押せる物へ移す (標準 KB)
    _afterBulkOp() {
        this._clearSelection();
        const at = document.activeElement;
        if (at && at !== document.body && !at.closest('#bulk-bar')) return;
        const all = document.getElementById('bulk-all');
        (all.disabled ? document.getElementById('bulk-end') : all).focus({ preventScroll: true });
    }

    _isBookSelected(asin) { return !!(this.selectMode && this.selectedAsins && this.selectedAsins.has(asin)); }

    // 選びは「選んだ本棚に在る本」だけにする (イシュー#1103)。別の本棚を開いた時と、蔵書や本棚から無くなった本は外す。
    // 検索・絞り込みで見えないだけの本は残す＝数に入り、絞りを戻すと印が出る (記事の一覧の選びと同じ)。一覧を描く前に必ず通す
    _pruneSelection() {
        if (!this.selectedAsins || !this.selectedAsins.size) return;
        const sameShelf = this._selectionShelf === (this.currentBookshelf || 'all');
        const inShelf = new Set(sameShelf ? this._currentShelfAsins() : []);
        const keep = [...this.selectedAsins].filter((a) => inShelf.has(a));
        if (keep.length === this.selectedAsins.size) return;
        this.selectedAsins = new Set(keep);
        this._updateBulkBar();
    }

    /** いま開いている本棚に在る本の ASIN の全部 (検索・絞り込みは見ない。所属の決め方は applyFilters と同じ) */
    _currentShelfAsins() {
        const smart = this._smartShelfOf(this.currentBookshelf);
        if (smart) return this._smartShelves().asinsOf(smart.key);
        const shelf = (this.userData.bookshelves || []).find((b) => b.id === this.currentBookshelf);
        if (shelf && !shelf.isSpecial && shelf.books) return this.shelfVisibleAsins(shelf);
        return (this.books || []).map((b) => b.asin);
    }

    /** 消す・外す確かめに足す1行。選びの中に、検索や絞り込みでいま見えていない本が在る時だけ返す (イシュー#1103) */
    _hiddenSelectionNote(asins) {
        const shown = new Set((this.filteredBooks || []).map((b) => b.asin));
        const n = asins.filter((a) => !shown.has(a)).length;
        return n ? `\nいま見えていない本を${n}冊含みます。` : '';
    }

    _toggleBookSelected(asin, el) {
        if (!this.selectedAsins) this.selectedAsins = new Set();
        this._selectionShelf = this.currentBookshelf || 'all';
        if (this.selectedAsins.has(asin)) { this.selectedAsins.delete(asin); el && el.classList.remove('selected'); }
        else { this.selectedAsins.add(asin); el && el.classList.add('selected'); }
        this._updateBulkBar();
    }

    /** いま表示している本 (検索・絞り込み・シリーズまとめの後) の ASIN の全部。まだ描いていない下の方の本も入る */
    _shownAsins() { return [...new Set((this.filteredBooks || []).map((b) => b.asin))]; }

    _allShownSelected(shown = this._shownAsins()) {
        const sel = this.selectedAsins;
        return !!sel && shown.length > 0 && sel.size >= shown.length && shown.every((a) => sel.has(a));
    }

    /** 帯の［すべて選択］⇔［選択をすべて解除］。足す・外すのは表示している本だけで、見えていない本の選択は残す (ADR-267 決定2) */
    _bulkSelectAll() {
        const shown = this._shownAsins();
        if (!shown.length) return;
        const off = this._allShownSelected(shown);
        this._selectionShelf = this.currentBookshelf || 'all';
        shown.forEach((a) => { if (off) this.selectedAsins.delete(a); else this.selectedAsins.add(a); });
        this._flushListTail(); // 段階描画でまだ置いていないカードの印も合わせる (イシュー#1103)
        document.querySelectorAll('#bookshelf .book-item').forEach((el) => el.classList.toggle('selected', this.selectedAsins.has(el.dataset.asin)));
        this._updateBulkBar();
    }

    // 帯 (設計書24 K-2): 件数・操作の出し分け・［すべて選択］の字。並びの番号 (data-pos) から、「…」へ入れる物を css が決める
    _updateBulkBar() {
        const bar = document.getElementById('bulk-bar');
        if (!bar) return;
        const opened = bar.hidden && this.selectMode;
        bar.hidden = !this.selectMode;
        if (opened) this._syncBulkBarRows();
        const n = this.selectedAsins ? this.selectedAsins.size : 0;
        const el = (id) => document.getElementById(id);
        el('bulk-count').textContent = n ? `${n}冊を選択中` : '0冊';
        el('bulk-note').hidden = n > 0;

        const curShelf = (this.userData.bookshelves || []).find(b => b.id === this.currentBookshelf);
        const isUserShelf = !!curShelf && !curShelf.isSpecial;     // ALL/ホーム以外
        // イシュー#942: 自動の本棚は手で並べ替えない＝「先頭へ移動」も出さない
        const isCustom = this.sortOrder === 'custom' && !this._smartShelfOf(this.currentBookshelf);
        const ops = [
            ['bulk-add-shelf', true],
            ['bulk-move-front', isCustom],       // カスタム順のときだけ
            ['bulk-remove-shelf', isUserShelf],  // ユーザー本棚を表示中のときだけ (ALL は「除外」を使う)
            ['bulk-exclude', true],
        ];
        let pos = 0;
        ops.forEach(([id, on]) => {
            el(id).hidden = !on;
            if (on) el(id).dataset.pos = String(++pos); else delete el(id).dataset.pos;
        });
        bar.dataset.ops = String(pos);
        bar.querySelectorAll('.sb-op').forEach((b) => { b.disabled = !n; });

        const shown = this._shownAsins();
        el('bulk-all').textContent = this._allShownSelected(shown) ? '選択をすべて解除' : 'すべて選択';
        el('bulk-all').disabled = !shown.length;
    }

    // 帯の段: 狭い幅は2段。広い幅は1段で、帯の幅が1段に要る幅に足りない間 (左右の列を開いた幅1240ほどまで) だけ2段。
    // 1段に要る幅は操作が4つで0冊の時が一番長い。選ぶたびに段が変わらないよう、その幅で決める
    _syncBulkBarRows() {
        const bar = document.getElementById('bulk-bar');
        if (!bar || bar.hidden || !bar.offsetWidth) return;
        const ONE_ROW_MIN = 706;
        // body の印は --sb-h (知らせの位置) が、帯の印は帯の中の並びが読む
        const two = window.viewport.isNarrow() || bar.offsetWidth < ONE_ROW_MIN;
        document.body.classList.toggle('shelf-bar-two', two);
        bar.classList.toggle('is-two', two);
    }

    // 帯の「…」のメニュー: 帯に出し切れない操作を、帯と同じ順で並べる。作りは左の列の「＋」と同じ (押すたびに作り、閉じたら消す)
    _toggleBulkMoreMenu(btn) {
        if (this._bulkMoreMenuClose) { this._bulkMoreMenuClose(); return; }
        const ACTS = {
            'bulk-remove-shelf': ['folder-minus', () => this._bulkRemoveFromShelf()],
            'bulk-exclude': ['ban', () => this._bulkExclude()],
        };
        const items = Object.keys(ACTS).map((id) => document.getElementById(id)).filter((b) => b && !b.hidden && !b.getClientRects().length);
        if (!items.length) return;
        const menu = document.createElement('div');
        menu.id = 'bulk-more-menu';
        menu.className = 'tree-node-menu shelf-bulk-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', '選択した本のその他の操作');
        menu.innerHTML = items.map((b) => `<button type="button" role="menuitem" data-act="${b.id}">${window.renderIcon(ACTS[b.id][0], { size: 16 })}<span>${b.textContent.trim()}</span></button>`).join('');
        document.body.appendChild(menu);
        let offOutside = () => {};
        const cleanup = () => {
            if (this._bulkMoreMenuClose !== cleanup) return; // 管理役の onClose 経由と二重に呼ばれても1回だけ
            this._bulkMoreMenuClose = null;
            this._markBulkFace(false);
            btn.setAttribute('aria-expanded', 'false');
            offOutside();
            document.removeEventListener('keydown', onKey, true);
            menu.remove();
            this._overlays().close('bulk-more-menu', { reason: 'button' });
        };
        // 「…」の押しは上の切り替えが閉じるので、ここでは見ない
        const onOutside = (e) => { if (window.Surface.isOutside(e, menu) && !btn.contains(e.target)) cleanup(); };
        const onKey = (e) => { if (window.Surface.isEsc(e)) { e.preventDefault(); cleanup(); } };
        this._bulkMoreMenuClose = cleanup;
        this._markBulkFace(true);
        btn.setAttribute('aria-expanded', 'true');
        this._overlays().open(menu, { kind: 'menu', menuKeys: true, hist: false, showClass: null, size: 'none', onClose: () => cleanup() });
        this._placeAnchoredMenu(btn, menu, { align: 'end', gap: 4 });
        menu.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (!act) return;
            cleanup();
            btn.focus({ preventScroll: true }); // 確認の箱を閉じた後に「…」へ戻るよう、先にフォーカスを戻す
            ACTS[act][1]();
        });
        offOutside = window.Surface.onOutside(onOutside, true);
        document.addEventListener('keydown', onKey, true);
        menu.querySelector('button').focus({ preventScroll: true });
    }

    // 帯の「…」・小窓が開いている印。知らせと同じ場所に開くので、css が開いている間だけ知らせを隠す
    _markBulkFace(on) { document.body.classList.toggle('bulk-face-open', on); }

    /**
     * ［本棚に追加］の小窓 (#bulk-shelf-popover)。選択の帯と本の詳細の両方から、同じ1つを使う (イシュー#1215)。
     * anchor = 押したボタンを返す関数 (開いている間に描き直されても、今のボタンに付く)・onPick = 選んだ本棚の internalId を受ける・align = 横のそろえ (_placeAnchoredMenu)。
     * 開け閉めは帯の「…」と同じ: 重なりの管理役に載せ、Esc と外側で小窓だけを閉じて、押したボタンへ戻る。もう一度押すと閉じる
     */
    _openShelfPicker({ anchor, onPick, align = 'center' }) {
        if (this._shelfPicker) { this._closeShelfPicker(); return; }
        const pop = document.getElementById('bulk-shelf-popover');
        if (!pop || !anchor()) return;
        const offs = [];
        const onKey = (e) => { if (window.Surface.isEsc(e)) { e.preventDefault(); e.stopPropagation(); this._closeShelfPicker(); } };
        // 位置は fixed (イシュー#749)。画面の幅が変わった時と、外側がスクロールした時に置き直す。小窓の中のスクロールは除く
        let raf = null;
        const replace = (e) => {
            if (raf || (e.type === 'scroll' && e.target instanceof Node && pop.contains(e.target))) return;
            raf = requestAnimationFrame(() => { raf = null; this._placeShelfPicker(); });
        };
        this._shelfPicker = { anchor, onPick, align, off: () => offs.forEach((f) => f()) };
        pop.hidden = false;
        this._markBulkFace(true);
        anchor().setAttribute('aria-expanded', 'true');
        this._renderBulkShelfList();
        this._overlays().open(pop, { kind: 'menu', hist: false, showClass: null, size: 'none', focus: () => pop.querySelector('button'), opener: anchor, onClose: () => this._closeShelfPicker() });
        this._placeShelfPicker();
        offs.push(window.Surface.onOutside((e) => { if (window.Surface.isOutside(e, pop) && !anchor()?.contains(e.target)) this._closeShelfPicker(); }, true));
        document.addEventListener('keydown', onKey, true);
        offs.push(() => document.removeEventListener('keydown', onKey, true));
        window.addEventListener('resize', replace);
        offs.push(() => window.removeEventListener('resize', replace));
        document.addEventListener('scroll', replace, { capture: true, passive: true });
        offs.push(() => document.removeEventListener('scroll', replace, { capture: true }));
        pop.querySelector('button').focus({ preventScroll: true });
    }

    _closeShelfPicker() {
        const open = this._shelfPicker;
        if (!open) return; // 管理役の onClose からも呼ばれる
        this._shelfPicker = null;
        open.off();
        this._markBulkFace(false);
        open.anchor()?.setAttribute('aria-expanded', 'false');
        const pop = document.getElementById('bulk-shelf-popover');
        const inside = pop.contains(document.activeElement);
        this._overlays().close('bulk-shelf-popover', { reason: 'button' });
        pop.hidden = true;
        if (inside) open.anchor()?.focus({ preventScroll: true });
    }

    _renderBulkShelfList() {
        const host = document.getElementById('bulk-shelf-list');
        if (!host) return;
        const shelves = (this.userData.bookshelves || []).filter(b => !b.isSpecial);
        if (!shelves.length) { host.innerHTML = `<div class="cmdk-empty">本棚がありません。</div>`; return; }
        host.innerHTML = shelves.map(bs => `
            <button type="button" class="bookshelf-popover-item" data-bs-internal="${bs.internalId || bs.id}">
                <span class="bs-popover-icon" data-icon-value="${(bs.iconName || '').replace(/"/g, '&quot;')}">${window.renderIcon(bs.iconName || 'library', { size: 16 })}</span>
                <span class="bs-popover-name">${(window.BookshelfUI && window.BookshelfUI.shelfPathHtml ? window.BookshelfUI.shelfPathHtml(this.bookshelfManager, bs) : BookshelfEscape.escapeHtml(bs.name))}</span>
            </button>`).join('');
        host.querySelectorAll('[data-bs-internal]').forEach(btn => {
            btn.addEventListener('click', () => {
                const pick = this._shelfPicker?.onPick;
                this._closeShelfPicker();
                if (pick) pick(btn.dataset.bsInternal);
            });
        });
        requestAnimationFrame(() => {
            if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(host); // イシュー#746 (T1)
            this._placeShelfPicker(); // T1 で幅が縮むと真ん中がずれるので置き直す (イシュー#749)
        });
    }

    // 小窓を、押したボタンの下・画面の内側へ置く (イシュー#749)。開いていなければ何もしない。
    // 位置決めは共通の _placeAnchoredMenu に任せる (座標をここで書かない)。
    _placeShelfPicker() {
        const btn = this._shelfPicker?.anchor();
        if (btn) this._placeAnchoredMenu(btn, document.getElementById('bulk-shelf-popover'), { align: this._shelfPicker.align });
    }

    // 小窓の［本棚を追加］(設計書24 K-5 候95): 左の列の「＋」と同じ道。戻った時に選択は残る
    _pickerAddNewShelf() {
        this._closeShelfPicker(); // 開いた時のボタンへ戻る＝追加の画面を閉じた後に戻る所
        this.showBookshelfForm();
    }

    async _bulkAddToShelf(internalId) {
        const asins = [...(this.selectedAsins || [])];
        if (!asins.length) { toast('本が選ばれていません。'); return; }
        const shelf = this.bookshelfManager.getById(internalId);
        if (!shelf) return;
        const dest = this._addToShelfWithParents(asins, internalId);
        await this.saveUserData();
        this._applyDetailShelvesEverywhere(asins); // 開いている詳細の本棚のチップ (イシュー#620)
        this._afterBulkOp();
        if (typeof this.renderBookshelfList === 'function') this.renderBookshelfList();
        if (typeof this._renderSidebarTree === 'function') this._renderSidebarTree();
        toast(`${asins.length}冊を${dest}に追加しました。`);
    }

    // 本を本棚に入れる口 (選択の帯と本の詳細の［本棚に追加］、本棚の画面からの手動の追加で共通・イシュー#1129)。親の本棚にも入れる (子は親の一部)。
    // 返り値は知らせに出す行き先の字。親のうち「すべての本」等の特殊な本棚は出さない (どの本も入っている＝言う意味が無い・イシュー#964)
    _addToShelfWithParents(asins, internalId) {
        const bm = this.bookshelfManager;
        const ancestors = bm.getAncestors(internalId) || [];
        for (const asin of asins) {
            for (const id of [...ancestors.map(a => a.internalId || a.id), internalId]) {
                const bs = bm.getById(id);
                if (bs && !(bs.books || []).includes(asin)) bm.addBookToBookshelf(id, asin);
            }
        }
        const shown = ancestors.filter(a => !a.isSpecial);
        return `「${bm.getShelfTextLabel(bm.getById(internalId))}」${shown.length ? `と親の本棚（${shown.map(a => bm.getShelfTextLabel(a)).join('、')}）` : ''}`;
    }

    async _bulkExclude() {
        const asins = [...(this.selectedAsins || [])];
        if (!asins.length) { toast('本が選ばれていません。'); return; }
        if (SyncConfigManager.pageMoved()) return; // わけは pageMoved が出す (イシュー#1166)
        // 公開中の記事に入っている本なら件数を足す (記事からは消さず、次の更新で公開から消える・イシュー#669)
        const pubNote = this._artPublishedNoteFor ? await this._artPublishedNoteFor(asins) : '';
        const okBulkExclude = await confirmDialog({
            title: 'すべての本から除外',
            message: `選択した${asins.length}冊を『すべての本』から除外しますか？${this._hiddenSelectionNote(asins)}\n\n取り込み直しても戻りません。\n「除外した本」の画面で元に戻せます。${pubNote}`,
            okLabel: '除外する',
            danger: true
        });
        if (!okBulkExclude) return;
        const undo = window.BookUndo.capture(this, asins);
        asins.forEach(a => this._excludeAsinCore(a));
        const done = undo.done();
        if (!SyncConfigManager.pageMoved()) localStorage.setItem('virtualBookshelf_library', JSON.stringify(this.bookManager.library)); // イシュー#1166
        this.books = this.bookManager.getAllBooks();
        await this.saveUserData();
        // 1冊ずつの除外 (excludeBook) と同じく、1冊ごとに知らせる (イシュー#670・一括だけ出していなかった)
        if (this.pluginAPI) asins.forEach(asin => this.pluginAPI._emit('book:removed', { asin, reason: 'excluded' }));
        this._clearSelection();
        this.applyFilters();
        this.updateDisplay();
        this._afterBulkOp();
        this.updateStats();
        this._onLibraryChanged();
        this._offerBookUndo(`${asins.length}冊を除外しました。`, done);
    }

    /**
     * 本棚の「見える本」の ASIN を、所属 (shelf.books) の並びのまま返す (イシュー#670)。
     * 見える本 = 所属 ∩ 蔵書 (this.books = library − exclusions)。本棚を開いた一覧 (applyFilters) と同じ式。
     * 除外しても所属は消さない (解除すると元の本棚に戻る)。冊数 (ツリー・管理一覧・ホームのカード・読書統計) と
     * プラグインへ渡す本棚の写しは、ここを通して数える・渡す。「すべての本」は books をそのまま返す (ADR-166)。
     */
    shelfVisibleAsins(shelf) {
        if (!shelf) return [];
        const members = Array.isArray(shelf.books) ? shelf.books : [];
        if (shelf.isSpecial) return members.slice();
        const books = this.books || [];
        // 本棚の数だけ呼ばれるので、蔵書の ASIN の集合は蔵書の配列が替わった時だけ作り直す
        if (this._visibleAsinSetOf !== books || this._visibleAsinSetLen !== books.length) {
            this._visibleAsinSet = new Set(books.map(b => b.asin));
            this._visibleAsinSetOf = books;
            this._visibleAsinSetLen = books.length;
        }
        return members.filter(a => this._visibleAsinSet.has(a));
    }

    // 本棚の見える本の全部を、本棚の画面で今見えている並び (並び順と向き) で返す (イシュー#1189)。
    // 検索や絞り込みで隠れている本も、同じ並びの中に入る
    shelfVisibleAsinsInViewOrder(shelf) {
        const asins = this.shelfVisibleAsins(shelf);
        if (!shelf || asins.length < 2) return asins;
        const rankBy = (list) => {
            const rank = new Map();
            list.forEach((a, i) => { if (!rank.has(a)) rank.set(a, i); });
            const at = (a) => (rank.has(a) ? rank.get(a) : rank.size);
            return [...asins].sort((a, b) => at(a) - at(b));
        };
        if (this.sortOrder === 'custom') return rankBy(this._shelfOrderedAsins(shelf.id));
        // 同じ値の本の前後は、今の画面の並びに合わせる (並べ替えは同じ値の前後を変えない)
        const sorted = rankBy(this.currentBookshelf === shelf.id ? this.filteredBooks.map((b) => b.asin) : []);
        const byAsin = new Map((this.books || []).map((b) => [b.asin, b]));
        const cmp = this._bookCompareFn(this.sortOrder, this.sortDirection);
        const keys = new Map(sorted.map((a) => [a, this._bookSortKey(byAsin.get(a) || {}, this.sortOrder)]));
        return sorted.sort((a, b) => cmp(keys.get(a), keys.get(b)));
    }

    /** 現在の本棚の全メンバー ASIN を「表示順 (custom order を尊重)」で返す */
    _shelfOrderedAsins(key) {
        const bs = (this.userData.bookshelves || []).find(b => b.id === key);
        let members;
        if (bs && !bs.isSpecial) members = [...(bs.books || [])];
        else members = (this.books || []).map(b => b.asin); // all / 不明時は全蔵書
        const memberSet = new Set(members);
        const order = (this.userData.bookOrder && this.userData.bookOrder[key]) || [];
        const inOrder = order.filter(a => memberSet.has(a));
        const inOrderSet = new Set(inOrder);
        const rest = members.filter(a => !inOrderSet.has(a));
        return [...inOrder, ...rest];
    }

    /** 選択した本を現在の本棚の先頭へ移動 (カスタム順のときのみ) */
    async _bulkMoveToFront() {
        if (this.sortOrder !== 'custom') {
            toast('先頭への移動は「並び替え」が「カスタム順」の時だけです。');
            return;
        }
        const asins = [...(this.selectedAsins || [])];
        if (!asins.length) { toast('本が選ばれていません。'); return; }
        const key = this.currentBookshelf || 'all';
        const ordered = this._shelfOrderedAsins(key);
        const selSet = new Set(asins.filter(a => ordered.includes(a)));
        if (!selSet.size) return;
        const newOrder = [...ordered.filter(a => selSet.has(a)), ...ordered.filter(a => !selSet.has(a))];
        const undo = this._snapshotBookOrder(key);
        this._writeBookOrder(key, newOrder);
        await this.saveUserData();
        this.applyFilters();
        this._afterBulkOp();
        this._showBookOrderUndo(`${selSet.size}冊を先頭へ移動しました。`, undo);
    }

    // 並びの書き口 (つまみ・先頭へ移動)。自分の本棚の並びの正本は shelf.books で、読み込みは bookOrder をそこから作り直す＝
    // bookOrder だけを書くと、保存して読み直した時に元の並びへ戻る。両方へ同じ並びを書く (理由の全文は reorderBooks・イシュー#1125)
    _writeBookOrder(key, order) {
        const shelf = (this.userData.bookshelves || []).find((b) => b.id === key);
        if (shelf && !shelf.isSpecial) shelf.books = [...order];
        if (!this.userData.bookOrder) this.userData.bookOrder = {};
        this.userData.bookOrder[key] = [...order];
    }

    // 並びを動かす前の写し (イシュー#1125): 並び・本棚の本の順・並び順の3つ。戻すのは順だけで、
    // 知らせが出ている間に足した本・外した本はそのまま (順の写しを今の中身に合わせる)。戻せたら true
    _snapshotBookOrder(key) {
        const find = () => (this.userData.bookshelves || []).find((b) => b.id === key);
        const shelf = find(), order = (this.userData.bookOrder || {})[key], sortOrder = this.sortOrder, sortDirection = this.sortDirection;
        const before = { order: Array.isArray(order) ? [...order] : null, books: shelf && Array.isArray(shelf.books) ? [...shelf.books] : null };
        const fit = (was, now) => {
            const has = new Set(now), had = new Set(was);
            return [...was.filter((a) => has.has(a)), ...now.filter((a) => !had.has(a))];
        };
        return () => {
            const cur = find(), orders = this.userData.bookOrder || (this.userData.bookOrder = {});
            if (shelf && !cur) return false; // もう削除した本棚
            if (!before.order) delete orders[key];
            else orders[key] = fit(before.order, orders[key] || before.order);
            if (cur && before.books) cur.books = fit(before.books, cur.books || []);
            // つまみの移動はカスタム順へ切り替える。その後に並び順を選び直していたら、そちらを残す
            if (sortOrder !== 'custom' && this.sortOrder === 'custom') {
                this.sortOrder = sortOrder;
                this.sortDirection = sortDirection; // 知らせが出ている間に別の並び順を選ぶと、向きも替わっている
                const sel = document.getElementById('sort-order');
                if (sel) sel.value = sortOrder;
                if (this.userData.settings) Object.assign(this.userData.settings, { sortOrder, sortDirection });
            }
            return true;
        };
    }

    _showBookOrderUndo(message, restore) {
        this._bookOrderUndoToast?.remove(); // 戻せるのは最後の1回だけ (前の知らせを残すと、後の移動ごと戻る)
        this._bookOrderUndoToast = window.UndoToast.show(message, { onUndo: () => {
            if (!restore()) return;
            this.saveUserData();
            this.applyFilters();
            if (this.selectMode) this._updateBulkBar();
        } });
    }

    /** 選択した本を現在の (ユーザー) 本棚から外す。本自体は削除しない。子孫からもカスケード。 */
    async _bulkRemoveFromShelf() {
        const curShelf = (this.userData.bookshelves || []).find(b => b.id === this.currentBookshelf);
        if (!curShelf || curShelf.isSpecial) {
            toast('「すべての本」から外す時は「すべての本から除外」を使います。');
            return;
        }
        const asins = [...(this.selectedAsins || [])].filter(a => (curShelf.books || []).includes(a));
        if (!asins.length) { toast('この本棚の本が選ばれていません。'); return; }
        if (SyncConfigManager.pageMoved()) return; // わけは pageMoved が出す (イシュー#1166)
        const shelfLabel = this.bookshelfManager.getShelfTextLabel(curShelf);
        if (!(await window.confirmDialog({ title: '本棚から外す', message: `選択した${asins.length}冊を「${shelfLabel}」から外しますか？${this._hiddenSelectionNote(asins)}\n\n本自体は削除されません（子の本棚に入っている場合はそこからも外れます）。`, danger: true, okLabel: '外す' }))) return;
        const undo = window.BookUndo.capture(this, asins);
        for (const asin of asins) {
            this.bookshelfManager.removeBookFromBookshelf(curShelf.internalId, asin);
        }
        const done = undo.done();
        await this.saveUserData();
        this._applyDetailShelvesEverywhere(asins); // 開いている詳細の本棚のチップ (イシュー#620)
        this._clearSelection();
        this.applyFilters();
        this.updateDisplay();
        this._afterBulkOp();
        if (typeof this._renderSidebarTree === 'function') this._renderSidebarTree();
        this._offerBookUndo(`${asins.length}冊を「${shelfLabel}」から外しました。`, done);
    }

    search(query) {
        this.searchQuery = query; // 打った字のまま持つ (帯の札に出す)。そろえて比べるのは SearchText
        this.applyFilters();
    }

    /**
     * 表紙画像の共通フォールバック。data-cover-fallback 属性を持つ <img> が
     * 読み込み失敗 (404) または「200 だが 1x1 の透明 GIF」(/images/P/ 旧エンドポイントが
     * 画像なしの ASIN に返す) だったとき、属性値のタイトルを載せた生成表紙に差し替える。
     * img の error/load は bubble しないため document の capture で全面を一括して受ける。
     */
    _setupCoverFallback() {
        const swap = (img) => {
            const title = img.dataset ? img.dataset.coverFallback : undefined;
            if (title === undefined) return;
            const div = document.createElement('div');
            div.className = 'book-cover-placeholder cover-fallback';
            div.textContent = title; // 空文字なら無地グラデ (小さいセル用)
            img.replaceWith(div);
        };
        document.addEventListener('error', (e) => {
            if (e.target instanceof HTMLImageElement) swap(e.target);
        }, true);
        document.addEventListener('load', (e) => {
            if (e.target instanceof HTMLImageElement && e.target.naturalWidth <= 1) swap(e.target);
        }, true);
    }

    /**
     * 本棚を移る時に、検索・評価・項目・プラグイン由来の絞り込みをまとめて解除する。
     * 状態クリアと入力欄/インジケータの同期のみで、再描画は呼び出し側の applyFilters() に任せる。
     * 利用者が押す「すべて解除」は _clearAllConditions (js/screens/shelf-filter-band.js)。
     */
    _resetFilters() {
        this._clearConditionState();
        // プラグイン由来のフィルタ (registerActiveFilter) も解除。各 reset は状態クリアのみの契約。
        if (this.pluginAPI && typeof this.pluginAPI.resetActiveFilters === 'function') this.pluginAPI.resetActiveFilters();
    }

    // book が該当する Kindle 区分の集合を返す ('purchase'/'kuprime'/'revoked')。
    // origin(購入/KU・Prime) と status(有効/利用終了) は独立した軸のため、KU で借りて返却した本は
    // 'kuprime' と 'revoked' の両方に該当しうる (排他分類ではない、複数タグ)。
    // フィールドが無い本 (既存データ・未取得の本) は既定で 'purchase' のみ扱い (イシュー#41)。
    _kindleCategoriesOf(book) {
        const cats = new Set();
        if (book.originType === 'Ku' || book.originType === 'Prime') cats.add('kuprime');
        else cats.add('purchase');
        if (book.statusFromPlatformSearch === 'Revoked') cats.add('revoked');
        return cats;
    }

    // ===== 絞り込みの項目 (イシュー#982・表は js/filter-items.js) =====
    // 項目の判定に渡す材料。蔵書 (除外の前) に「手動で追加」でない本が在るかで Kindle系の既定が決まる
    _filterCtx() {
        const all = (this.bookManager && this.bookManager.library && Array.isArray(this.bookManager.library.books))
            ? this.bookManager.library.books : (this.books || []);
        const FI = window.FilterItems;
        const shelves = (this.userData && this.userData.bookshelves) || [];
        const isSmart = (sh) => !!(typeof this._smartShelfOf === 'function' && this._smartShelfOf(sh.id));
        const cur = shelves.find(b => b.id === this.currentBookshelf);
        let shelved = null;
        let months = null;
        return {
            books: this.books || [],
            hasNonManual: FI ? FI.hasNonManual(all) : true,
            kindleCategoriesOf: (b) => this._kindleCategoriesOf(b),
            notes: (this.userData && this.userData.notes) || {},
            readState: (book, note) => (window.NoteFields ? window.NoteFields.readState(book, note) : { read: false }),
            // 手で作った本棚 (自動の本棚・すべての本を除く) を開いている間は「本棚」の項目を出さない
            onManualShelf: !!(cur && !cur.isSpecial && !isSmart(cur)),
            // 重い集まりは要る時だけ作る (1回の判定の間は使い回す)
            get shelvedAsins() { if (!shelved) shelved = FI ? FI.shelvedAsins(shelves, isSmart) : new Set(); return shelved; },
            now: new Date(),
            get months() { if (!months) months = FI ? FI.monthsOf(all, this.now) : []; return months; },
        };
    }

    // 表から新しい項目の節 (ポップオーバー) と設定の行のチェックを描く。static の項目 (Kindle区分) は index.html に直書き
    _renderFilterItemSections() {
        const FI = window.FilterItems;
        const pop = document.getElementById('filter-popover');
        if (!FI || !pop) return;
        const first = pop.dataset.itemsRendered !== '1';
        pop.dataset.itemsRendered = '1';
        const esc = (v) => BookshelfEscape.escapeHtml(String(v));
        const icon = (name, size) => (typeof window.renderIcon === 'function' ? window.renderIcon(name, { size }) : '');
        const body = pop.querySelector('.fp-body') || pop;
        const box = document.getElementById('setting-filter-items');
        // 表に無くなった項目 (プラグインを切った) の節と設定の行を外す
        const ids = new Set(FI.ITEMS.map(it => it.id));
        body.querySelectorAll('.fp-section[data-filter-item]').forEach(el => { if (!ids.has(el.dataset.filterItem)) el.remove(); });
        if (box) box.querySelectorAll('input[data-filter-item]').forEach(cb => {
            if (!ids.has(cb.dataset.filterItem)) (cb.closest('label') || cb).remove();
        });
        const foot = body.querySelector('.fp-items-foot');
        for (const it of FI.ITEMS) {
            if (it.static) continue;
            if (body.querySelector(`.fp-section[data-filter-item="${it.id}"]`)) continue;
            const title = it.label; // 見出しは短く (「〜でしぼり込み」をくり返さない・イシュー#982)
            const sec = document.createElement('details');
            sec.className = 'fp-section';
            sec.dataset.filterItem = it.id;
            // 期間 (購入日): すぐ選べる候補 (data-preset) と、今の期間の字と範囲カレンダー (data-filter-cal)
            const inner = it.kind === 'range'
                // 候補はラジオ (1つだけ選べる見た目・丸の印。押し直すと外れる・ハヘロ 07:05)
                ? `<div class="rating-seg fp-radio" id="filter-preset-${esc(it.id)}" role="radiogroup" aria-label="${esc(it.label)}の候補">${(it.presets || []).map(o => `<button type="button" class="rseg" role="radio" aria-checked="false" data-preset="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`
                  // 範囲カレンダー (js/vendor/cally.js の <calendar-range>・素の date/select は出さない・イシュー#982 再差し戻し)
                  + `<div class="fp-range-label" data-filter-range-label="${esc(it.id)}" aria-live="polite"></div>`
                  + `<calendar-range class="fp-cal" id="filter-cal-${esc(it.id)}" data-filter-cal="${esc(it.id)}" locale="ja-JP" max="${esc((d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date()))}" aria-label="${esc(it.label)}の期間">`
                  + `<span slot="previous" class="h-icon" aria-label="前の月">${icon('chevron-left', 16)}</span>`
                  + `<span slot="next" class="h-icon" aria-label="次の月">${icon('chevron-right', 16)}</span>`
                  // 見出しで年と月を直に選ぶ (cally の <calendar-select-year>/<calendar-select-month>・年をまたぐ期間を少ない操作で・ハヘロ 07:05)
                  + `<div slot="heading" class="fp-cal-ym"><calendar-select-year max-years="30"><span slot="label">${esc(it.label)}の年</span></calendar-select-year>`
                  + `<calendar-select-month format-month="short"><span slot="label">${esc(it.label)}の月</span></calendar-select-month></div>`
                  + `<calendar-month></calendar-month></calendar-range>`
                : `<div class="rating-seg" id="filter-seg-${esc(it.id)}" role="group" aria-label="${esc(title)}">${it.options({}).map(o => `<button type="button" class="rseg" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`;
            // 見出しの行: 題・選んだ数の札・選べない時の理由 (短く)・節の解除
            // 1行 (summary): 題・選んだ数の札・選べない時の理由 (短く)・今の選びの要約・節の解除・開閉の印
            sec.innerHTML = `<summary class="fp-section-titlerow"><div class="fp-section-title">${esc(title)}</div>`
                + `<span class="fp-count" data-filter-count="${esc(it.id)}" hidden></span>`
                + (it.disabledReason ? `<span class="fp-hint" data-filter-reason="${esc(it.id)}" hidden></span>` : '')
                + `<span class="fp-sum" data-filter-sum="${esc(it.id)}"></span>`
                + `<button type="button" class="fp-reset" data-filter-reset="${esc(it.id)}" title="${esc(title)}を解除" aria-label="${esc(title)}を解除" hidden><span class="h-icon">${icon('rotate-ccw', 13)}</span></button>`
                + `<span class="fp-chev h-icon" aria-hidden="true">${icon('chevron-down', 14)}</span></summary>${inner}`;
            if (foot && foot.parentNode === body) body.insertBefore(sec, foot); else body.appendChild(sec);
            const cal = sec.querySelector('calendar-range[data-filter-cal]');
            if (cal) {
                // 1回目の押し (rangestart) で「その日から」、2回目 (change) で始めと終わり。逆は cally が入れ替える
                cal.addEventListener('rangestart', (e) => this._setFilterRange(it.id, this._calDayKey(e.detail), ''));
                cal.addEventListener('change', () => {
                    const [f, t] = String(cal.value || '').split('/');
                    this._setFilterRange(it.id, f || '', t || '');
                });
            }
            if (box) {
                // 1行＝字が左・トグル (.toggle-switch) が右。行のどこを押しても切り替わる (素の checkbox を見せない・イシュー#982 再差し戻し)
                const lab = document.createElement('label');
                lab.className = 'ui-row';
                lab.innerHTML = `<span class="ui-row-main"><span class="ui-row-name">${esc(it.label)}</span></span>`
                    + `<span class="ui-row-end"><span class="toggle-switch"><input type="checkbox" role="switch" data-filter-item="${esc(it.id)}"><span class="toggle-switch-track"><span class="toggle-switch-thumb"></span></span></span></span>`;
                box.appendChild(lab);
            }
        }
        if (!first) return;
        // プラグインが項目を足した・外した (registerFilterItem / unloadPlugin): 節と設定の行を描き直し、
        // 外れた項目の選びを捨てて当て直す (切った機能の絞り込みは効かない)
        FI.onChange(() => {
            const live = new Set(FI.ITEMS.map(it => it.id));
            let dropped = false;
            for (const id of Object.keys(this.itemFilters)) {
                if (live.has(id)) continue;
                if (this.itemFilters[id].size > 0) dropped = true;
                delete this.itemFilters[id];
            }
            this._renderFilterItemSections();
            const cleared = this._syncFilterItems();
            if ((dropped || cleared) && Array.isArray(this.books)) this.applyFilters();
        });
        pop.addEventListener('click', (e) => {
            const reset = e.target.closest('[data-filter-reset]');
            if (reset) {
                e.preventDefault(); // summary の中のボタン＝行の開閉はしない
                const set = this.itemFilters[reset.dataset.filterReset];
                if (set) { set.clear(); this._updateItemFilterUI(); this.applyFilters(); }
                return;
            }
            const preset = e.target.closest('[data-filter-item] .rseg[data-preset]');
            if (preset) {
                const id = preset.closest('[data-filter-item]').dataset.filterItem;
                const set = this.itemFilters[id];
                const FI2 = window.FilterItems;
                if (!set || !FI2) return;
                // 今の期間がこの候補と同じなら外す (押し直しで解除)。違えば始めと終わりに候補の値を入れる
                const now = new Date();
                const on = FI2.presetOf(set, now, this._rangePreset[id]) === preset.dataset.preset;
                set.clear();
                this._rangePreset[id] = on ? '' : preset.dataset.preset; // 期間が同じ候補が2つ在る日も、押した方に印を付ける (目1)
                if (!on) {
                    const r = FI2.presetRange(preset.dataset.preset, now);
                    if (r) { set.add('from:' + r.from); set.add('to:' + r.to); }
                }
                this._updateItemFilterUI();
                this.applyFilters();
                return;
            }
            const cell = e.target.closest('[data-filter-item] .rseg[data-value]');
            if (!cell || cell.getAttribute('aria-disabled') === 'true') return;
            const id = cell.closest('[data-filter-item]').dataset.filterItem;
            const set = this.itemFilters[id];
            if (!set) return;
            const v = cell.dataset.value;
            if (set.has(v)) set.delete(v); else set.add(v);
            this._updateItemFilterUI();
            this.applyFilters();
        });
    }

    // cally の rangestart の detail (Date・暦の日を UTC の 0:00 で持つ) → 'YYYY-MM-DD'
    _calDayKey(d) {
        if (typeof d === 'string') return d.slice(0, 10);
        if (!(d instanceof Date) || !Number.isFinite(d.getTime())) return '';
        return d.toISOString().slice(0, 10);
    }

    // 購入日の期間を入れる (from/to は 'YYYY-MM-DD' か '')。逆の期間は入れ替えた形で持つ
    _setFilterRange(id, from, to) {
        const set = this.itemFilters && this.itemFilters[id];
        const FI = window.FilterItems;
        if (!set || !FI) return;
        set.clear();
        this._rangePreset[id] = '';
        if (from) set.add('from:' + from);
        if (to) set.add('to:' + to);
        const r = FI.rangeOf(set);
        set.clear();
        if (r.from) set.add('from:' + r.from);
        if (r.to) set.add('to:' + r.to);
        this._updateItemFilterUI();
        this.applyFilters();
    }

    // 新しい項目の節の表示を選びに合わせる (on・解除ボタン・期間の字とカレンダーの値)
    _updateItemFilterUI(ctx) {
        const FI = window.FilterItems;
        if (!FI) return;
        for (const it of FI.ITEMS) {
            if (it.static) continue;
            const set = this.itemFilters[it.id];
            const sec = document.querySelector(`#filter-popover [data-filter-item="${it.id}"]`);
            if (!set || !sec) continue;
            if (it.kind === 'range') {
                const c = ctx || this._filterCtx();
                const r = FI.rangeOf(set);
                const label = sec.querySelector('[data-filter-range-label]');
                if (label) label.textContent = FI.rangeLabel(set) || 'カレンダーで始めと終わりの日を押す';
                const cal = sec.querySelector('calendar-range[data-filter-cal]');
                if (cal) {
                    const v = r.from && r.to ? `${r.from}/${r.to}` : '';
                    // 1回目を押した直後 (始めだけ) は cally の仮の選びを残す (value を書くと消える)
                    if (v && cal.value !== v) { cal.value = v; cal.focusedDate = r.from; }
                    else if (!r.from && !r.to && cal.value) cal.value = '';
                }
                const preset = FI.presetOf(set, c.now, this._rangePreset[it.id]);
                sec.querySelectorAll('.rseg[data-preset]').forEach(b => {
                    b.classList.toggle('on', b.dataset.preset === preset);
                    b.setAttribute('aria-checked', b.dataset.preset === preset ? 'true' : 'false');
                });
            } else {
                // 選べない時 (ハイライトのデータが無い等) は節を出したまま押せない形にし、理由を1行出す (K5)
                const reason = it.disabledReason ? it.disabledReason(ctx || this._filterCtx()) : '';
                sec.querySelectorAll('.rseg[data-value]').forEach(cell => {
                    cell.classList.toggle('on', set.has(cell.dataset.value));
                    if (reason) cell.setAttribute('aria-disabled', 'true'); else cell.removeAttribute('aria-disabled');
                });
                const note = sec.querySelector('[data-filter-reason]');
                if (note) { note.textContent = reason; note.hidden = !reason; }
            }
            const reset = sec.querySelector('[data-filter-reset]');
            if (reset) reset.hidden = set.size === 0;
        }
        this._updateFilterButtonIndicator();
    }

    // 項目の id → 今の選び (Set)。今の名前 (kindleFilter) は spec が読むので変えない
    _filterSelections() {
        const FI = window.FilterItems;
        if (!this.itemFilters) this.itemFilters = {};
        if (!this._rangePreset) this._rangePreset = {}; // 項目の id → 押した候補 (今年・去年・過去1年)
        if (FI) for (const it of FI.ITEMS) if (!it.static && !this.itemFilters[it.id]) this.itemFilters[it.id] = new Set();
        return { kindle: this.kindleFilter, ...this.itemFilters };
    }

    // 値が変わった時の当て直し (イシュー#982 K8): その項目で今絞っている時だけ applyFilters する (★の先例と同じ形)。
    // ids の項目のどれかが「今効く ∧ 選びが在る」なら当て直して true
    _refilterIfUsing(ids) {
        const using = this._filterUsing(ids);
        if (using) this.applyFilters();
        return using;
    }
    _filterUsing(ids) {
        const FI = window.FilterItems;
        return !!FI && FI.usingAny(ids, this._filterSelections(), this._activeFilterItems());
    }

    // ポップオーバーを開いた: 今出ているプラグインの項目に知らせる (データを要る時に読む口・イシュー#982)
    _onFilterPopoverOpen() {
        const FI = window.FilterItems;
        if (!FI) return;
        const active = new Set(this._activeFilterItems());
        for (const it of FI.ITEMS) if (it.onOpen && active.has(it.id)) it.onOpen();
        this._updateItemFilterUI();
    }

    // プラグインの項目のデータが変わった (registerFilterItem の refilter)。
    // 選べなくなった (理由が在る) のに選びが残っていたら外して当て直す。そうでなければ、その項目で絞っている時だけ当て直す
    _onFilterItemChanged(id) {
        const FI = window.FilterItems;
        const it = FI && FI.byId(id);
        if (!it) return;
        const set = this._filterSelections()[id];
        const reason = it.disabledReason ? it.disabledReason() : '';
        this._updateItemFilterUI();
        if (reason && set && set.size > 0) { set.clear(); this._updateItemFilterUI(); this.applyFilters(); return; }
        this._refilterIfUsing([id]);
    }

    // 今効く項目 (設定で出す ∧ その本棚で出せる)。絞り込み・印・空の時・解除はこれだけを読む
    _activeFilterItems(ctx) {
        const FI = window.FilterItems;
        if (!FI) return [];
        return FI.activeIds(this.userData && this.userData.settings, ctx || this._filterCtx());
    }

    // 評価を除く項目に、今効く選びが在るか
    _itemFiltersActive() {
        const FI = window.FilterItems;
        return !!FI && FI.anySelected(this._filterSelections(), this._activeFilterItems());
    }

    // ポップオーバーの項目の節を出し入れし、効かなくなった項目の選びを消す。消した時は true
    _syncFilterItems() {
        const FI = window.FilterItems;
        if (!FI) return false;
        const active = new Set(this._activeFilterItems());
        const sel = this._filterSelections();
        let cleared = false;
        for (const it of FI.ITEMS) {
            const on = active.has(it.id);
            document.querySelectorAll(`#filter-popover [data-filter-item="${it.id}"]`).forEach(el => { el.hidden = !on; });
            if (!on && sel[it.id] && sel[it.id].size > 0) { sel[it.id].clear(); cleared = true; }
        }
        if (typeof this._updateKindleFilterUI === 'function') this._updateKindleFilterUI();
        this._updateItemFilterUI();
        this._renderFilterItemsSetting();
        return cleared;
    }

    // 設定＞表示「しぼり込みに出す項目」のチェックを今の出方に合わせる (チェック＝今出ているか)
    _renderFilterItemsSetting() {
        const box = document.getElementById('setting-filter-items');
        const FI = window.FilterItems;
        if (!box || !FI) return;
        const ctx = this._filterCtx();
        box.querySelectorAll('input[data-filter-item]').forEach(cb => {
            cb.checked = FI.isShown(cb.dataset.filterItem, this.userData && this.userData.settings, ctx);
        });
    }

    // 設定で項目を出し入れした: 利用者が変えた項目だけ settings.filterItems に入れる (端末ごと・ADR-137)
    _setFilterItemShown(id, shown) {
        const cur = (this.userData && this.userData.settings && this.userData.settings.filterItems) || {};
        this._setDisplaySetting('filterItems', { ...cur, [id]: !!shown });
        this._syncFilterItems();
        this.applyFilters();
        this.updateDisplay();
    }

    applyFilters() {
        if (!Array.isArray(this.books)) {
            this.filteredBooks = [];
            return;
        }
        // イシュー#942 (ADR-227 K3): 自動の本棚なら、登録簿の中身 (asinsOf) の集合で絞る。手の本棚の絞りはこの下のまま
        const smartEntry = this._smartShelfOf(this.currentBookshelf);
        const smartSet = smartEntry ? new Set(this._smartShelves().asinsOf(smartEntry.key)) : null;
        // イシュー#982: 項目の絞り込みは「今効く項目」だけを見る (設定で隠した項目の選びは効かせない)
        // 出せなくなった項目の節を隠して選びを消す (蔵書・設定が変わった後の当て直しもここを通る)
        this._syncFilterItems();
        const fCtx = this._filterCtx();
        const fActive = this._activeFilterItems(fCtx);
        const fSel = this._filterSelections();
        const fAny = window.FilterItems ? window.FilterItems.anySelected(fSel, fActive) : false;
        const search = window.SearchText.query(this.searchQuery);
        const hold = this._beginShelfHold(fCtx); // 条件の帯の出し入れで、見ていた本を動かさない (イシュー#1127)
        this.filteredBooks = this.books.filter(book => {
            if (smartSet && !smartSet.has(book.asin)) return false;
            // Bookshelf filter: 特殊本棚 (all) は全件、それ以外は books 配列で絞り込み
            if (this.currentBookshelf && !smartSet) {
                const bookshelf = this.userData.bookshelves?.find(b => b.id === this.currentBookshelf);
                if (bookshelf && !bookshelf.isSpecial && bookshelf.books && !bookshelf.books.includes(book.asin)) {
                    return false;
                }
            }
            
            
            // 評価でしぼり込み: ratingFilter に選ばれた評価だけ通す。空なら絞り込みなし。
            if (this.ratingFilter && this.ratingFilter.size > 0) {
                const bookRating = this.userData.notes[book.asin]?.rating || 0;
                if (!this.ratingFilter.has(bookRating)) {
                    return false;
                }
            }

            // 項目の絞り込み (Kindle区分ほか・js/filter-items.js の表): 項目の中は OR・項目どうしは AND。
            // 選びが空の項目・今効かない項目 (設定で隠した等) は見ない (イシュー#41・#982)
            if (fAny && !window.FilterItems.matches(book, fSel, fActive, fCtx)) {
                return false;
            }

            // Search filter
            if (!search.empty && !search.hitBook(book)) return false;

            return true;
        });
        
        // プラグイン由来のフィルタを適用。適用前の件数を控える: 空状態の判定で
        // 「コアフィルタ後は本があったが、プラグインが畳んで0件にした」のか
        // 「本棚が元から空 (0件)」なのかを区別するため (誤った空状態文言＋誤解除を防ぐ)。
        this._countBeforePluginFilters = this.filteredBooks.length;
        if (this.pluginAPI && typeof this.pluginAPI._runBookFilters === 'function') {
            this.filteredBooks = this.pluginAPI._runBookFilters(this.filteredBooks);
        }
        // しぼり込みの下端の帯に、今出る冊数を出す (イシュー#982)
        const resultCount = document.getElementById('filter-result-count');
        if (resultCount) resultCount.textContent = `${this.filteredBooks.length}冊`;

        this.applySorting();
        this._endShelfHold(hold);
    }

    // イシュー#398: 本棚一覧 (applySorting) とホームの本棚ハイライト (_getLibrarySortedAsins) が
    // 1か所で共有する比較ロジック。'custom' はどちらの呼び出し元も別経路 (bookOrder) で処理するため
    // ここでは扱わない。
    _bookSortKey(book, sortOrder) {
        if (sortOrder === 'acquiredTime') return parseInt(book.acquiredTime) || 0;
        return String(book[sortOrder] ?? '');
    }

    _bookCompareFn(sortOrder, sortDirection) {
        if (sortOrder === 'acquiredTime') {
            return (aKey, bKey) => {
                let c = 0;
                if (aKey > bKey) c = 1;
                if (aKey < bKey) c = -1;
                return sortDirection === 'asc' ? c : -c;
            };
        }
        // イシュー#397 A6: Intl.Collator を1つだけ作って使い回す (インスタンス生成は並び替えごとに
        // 作ると実データで無視できない負荷になるため)。
        this._sortCollator = this._sortCollator || new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
        const collator = this._sortCollator;
        return (aKey, bKey) => {
            const c = collator.compare(aKey, bKey);
            return sortDirection === 'asc' ? c : -c;
        };
    }

    applySorting() {
        if (this.sortOrder !== 'custom') {
            // 比較キーは本ごとに先に計算してから並べる (シュワルツ変換＝比較のたびに
            // 文字列を作り直さない・イシュー#397 A6)。
            const order = this.sortOrder;
            const cmp = this._bookCompareFn(order, this.sortDirection);
            const decorated = this.filteredBooks.map((book) => ({ book, key: this._bookSortKey(book, order) }));
            decorated.sort((a, b) => cmp(a.key, b.key));
            // 配列の参照は変えず内容だけ書き換える (従来の .sort() と同じin-place挙動を保つ＝
            // toggleSortDirection の反転キャッシュが参照の同一性で有効判定できる)
            for (let i = 0; i < decorated.length; i++) this.filteredBooks[i] = decorated[i].book;
        }
        // 'custom' は本来 _orderedBooksToRender 側で順序を決めるため、ここでは並べ替えない (従来どおり)。

        // イシュー#397 A4: 昇順/降順の切り替え (toggleSortDirection) が同じ配列を反転するだけで
        // 済むようにするためのキャッシュ。配列の参照が変わらない限り (=本棚切替・蔵書変更・絞り込み
        // 変更で applyFilters() が filteredBooks を新しい配列に差し替えない限り) 有効。
        this._sortedCacheKey = this.sortOrder;
        this._sortedCacheRef = this.filteredBooks;

        this.currentPage = 1;
        this.updateDisplay();
        this.updateStats();
    }

    // イシュー#398: ホームの本棚ハイライト用。全蔵書をこの端末の並び順設定で1回だけ並べてキャッシュする
    // (本棚ごとに913冊を並べ直さない＝本棚一覧表示とは別に、本棚ハイライトが呼ばれるたびに全件ソートしない)。
    // 'custom' はここでは使わない (呼び出し元が本棚ごとの bookOrder で別処理する)。
    // キャッシュ無効化は {sortOrder, sortDirection, 蔵書の版数} をキーにする。蔵書の参照一致では
    // 変更を検知できない (BookManager.getAllBooks() は参照をそのまま返し、updateBook はフィールドの
    // in-place書換のため) ので、BookManager._rev (getRev()) を使う。
    _getLibrarySortedAsins() {
        const sortOrder = this.sortOrder;
        const sortDirection = this.sortDirection;
        const rev = (this.bookManager && typeof this.bookManager.getRev === 'function') ? this.bookManager.getRev() : 0;
        const key = `${sortOrder}|${sortDirection}|${rev}`;
        if (this._librarySortCache && this._librarySortCache.key === key) return this._librarySortCache;

        const books = this.books || [];
        const cmp = this._bookCompareFn(sortOrder, sortDirection);
        const decorated = books.map((book) => ({ asin: book.asin, key: this._bookSortKey(book, sortOrder) }));
        decorated.sort((a, b) => cmp(a.key, b.key));

        const asins = decorated.map((d) => d.asin);
        const rank = new Map();
        asins.forEach((asin, i) => rank.set(asin, i));
        this._librarySortCache = { key, asins, rank };
        return this._librarySortCache;
    }

    // 並び順ごとに覚えた向き (端末ごとの設定 sortDirections・イシュー#1132)。今の並び順と向きの正は sortOrder・sortDirection で、
    // これは「その並び順を次に選んだ時の向き」だけに使う。知らない値 (古い版や手で直した値) は無い物として扱う
    _keptSortDirections() {
        const raw = this.userData?.settings?.sortDirections;
        const kept = {};
        for (const order of Object.keys(SORT_START_DIRECTION)) if (['asc', 'desc'].includes(raw?.[order])) kept[order] = raw[order];
        return kept;
    }

    _keepSortDirection() {
        if (!this.userData || !SORT_START_DIRECTION[this.sortOrder]) return;
        if (!this.userData.settings) this.userData.settings = {};
        this.userData.settings.sortDirections = { ...this._keptSortDirections(), [this.sortOrder]: this.sortDirection };
    }

    // 並び順を選んだ時の向き。カスタム順は向きに触らない
    _sortDirectionFor(order) {
        return SORT_START_DIRECTION[order] ? this._keptSortDirections()[order] || SORT_START_DIRECTION[order] : this.sortDirection;
    }

    // 起動の時に、覚えを今の向きへ合わせる (今の並びは動かさない)。覚えと食い違う時 (覚えを知らない古い版で変えた後) は、今の向きが勝つ。
    // 覚えが無い時は、昇順だけを覚えた事にする。降順は、どの並び順も降順から始まっていた頃の初めの値と見分けられない
    _syncKeptSortDirections() {
        const kept = this._keptSortDirections()[this.sortOrder];
        if (kept ? kept !== this.sortDirection : this.sortDirection === 'asc') this._keepSortDirection();
    }

    toggleSortDirection() {
        this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
        this._keepSortDirection();
        this.updateSortDirectionButton();
        // イシュー#397 A4: 直前にこの並び順で実際にソートした配列がまだ有効 (参照が同じ) なら、
        // 比較をやり直さずその場で反転するだけにする (applySorting の比較コストを丸ごと避ける)。
        if (this.sortOrder !== 'custom' && this._sortedCacheKey === this.sortOrder && this._sortedCacheRef === this.filteredBooks) {
            this.filteredBooks.reverse(); // 参照はそのまま＝キャッシュは次の反転にも有効
            this.currentPage = 1;
            this.updateDisplay();
            this.updateStats();
        } else {
            this.applySorting();
        }
        this._saveSortPrefs();
    }

    // 並び順・昇降を設定として永続化 (D-2)。設定の保存経路は saveUserData が唯一の正
    // (storage.saveSettings というメソッドは存在しない。旧 paneState がこの空振りパターンだった)
    _saveSortPrefs() {
        if (!this.userData) return;
        if (!this.userData.settings) this.userData.settings = {};
        this.userData.settings.sortOrder = this.sortOrder;
        this.userData.settings.sortDirection = this.sortDirection;
        this.saveUserData({ deviceOnly: true });
        this._showSavedNote('sort');
        // イシュー#398: ホームを表示中に並び順を変えた場合も本棚ハイライトへすぐ反映する
        // (updateBookshelfSelector が本棚切替/蔵書変更の時に使っているのと同じガード)。
        if (this.dashboard && document.body.classList.contains('app-view-main')) {
            this.dashboard.render();
        }
    }

    // 見た目の好みを変えた項目の、見出しの右に「この端末に記録しました」を短く出す (いつ記録されたか分からない、への答え・イシュー#387)。
    // 場所は見出しの行に取ってあるので、出ても消えても下は動かない (イシュー#1132)
    _showSavedNote(key) {
        const note = document.getElementById(`${key}-saved-note`);
        if (!note) return;
        note.innerHTML = `${window.renderIcon('check', { size: 12 })}この端末に記録しました`;
        note.hidden = false;
        this._savedNoteTimers = this._savedNoteTimers || {};
        clearTimeout(this._savedNoteTimers[key]);
        this._savedNoteTimers[key] = setTimeout(() => { note.hidden = true; }, 2000);
    }

    setBooksPerPage(value) {
        if (value === 'all') {
            this.booksPerPage = this.filteredBooks.length || 999999;
        } else {
            const parsedValue = parseInt(value);
            // 異常な値をチェック
            if (isNaN(parsedValue) || parsedValue <= 0) {
                this.booksPerPage = 50;
                value = 50;
            } else {
                this.booksPerPage = parsedValue;
            }
        }
        
        this.currentPage = 1;
        
        // Save the setting
        if (!this.userData.settings) {
            this.userData.settings = {};
        }
        this.userData.settings.booksPerPage = value;
        
        this.updateDisplay();
        this.saveUserData({ deviceOnly: true });
    }

    setCoverSize(size) {
        // Save the setting
        if (!this.userData.settings) {
            this.userData.settings = {};
        }
        this.userData.settings.coverSize = size;

        // Apply CSS class to bookshelf container
        const bookshelf = document.getElementById('bookshelf');
        bookshelf.classList.remove('size-small', 'size-medium', 'size-large');
        bookshelf.classList.add(`size-${size}`);

        this.saveUserData({ deviceOnly: true });
    }

    // イシュー#389: スマホでは #385 で枠が列幅追従になり小/中/大の見た目差がほぼ消えたため、
    // 「大きさ」選択肢に列数を添える(専門用語なし・案A)。リスト表示とPC幅では列数の概念が無いので
    // 添えない。
    // 列数の数字・「添えるべき幅かどうか」は css/bookshelf.css の @media 内 .bookshelf.size-* の
    // --mobile-cols-covers/--mobile-cols-images(1か所の表・現在の境界は max-width:768px・css:7581
    // 本棚一覧グリッドの実際の切替幅)をそのまま読む(getComputedStyle)。幅の判定にmatchMediaの
    // 固定値をJS側に複製しない: この変数はCSSの@media内でしか定義されないため、境界の外側(数字も
    // 含め)ではgetPropertyValueが空文字→NaN→nullになり、「列数を添えない」が自動的に正しくなる。
    // CSS側の境界を変えてもJS側は何も直さなくてよい(②指摘2026-10-28: JS側に768pxをハードコードして
    // いた旧実装は、アプリの他所で「モバイル」判定に使われる900pxと混同されやすく、境界がズレて
    // いるという誤認の指摘が実際に発生した。数字を複製しない設計に変更して再発を防ぐ)。
    _readMobileColsTable() {
        if (!this._colsProbeEl) {
            const el = document.createElement('div');
            // レイアウトに影響しない非表示プローブ。display:none にはしない
            // (getComputedStyle の値自体は display:none でも取れるが、念のため実在要素として扱う)。
            el.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;';
            document.body.appendChild(el);
            this._colsProbeEl = el;
        }
        const el = this._colsProbeEl;
        const table = {};
        for (const size of ['small', 'medium', 'large']) {
            el.className = `bookshelf size-${size}`;
            const cs = getComputedStyle(el);
            const covers = parseInt(cs.getPropertyValue('--mobile-cols-covers'), 10);
            const images = parseInt(cs.getPropertyValue('--mobile-cols-images'), 10);
            table[size] = {
                covers: Number.isFinite(covers) ? covers : null,
                images: Number.isFinite(images) ? images : null,
            };
        }
        return table;
    }

    // 「表紙の大きさ」select の選択肢テキストを更新する (イシュー#389)。
    // view-seg (表示形式) の変更・リサイズ(768px境界を越えた時)に呼ぶ。
    // 幅の判定にmatchMediaの固定値を使わない(②指摘2026-10-28: 768pxとCSSの実際の境界900pxが
    // 食い違っていた再発防止)。_readMobileColsTable() がCSSの --mobile-cols-* を直接読むので、
    // 900px超など列数CSSが効いていない幅では値が自然にnullになり「列数を添えない」が自動的に
    // 正しくなる=JS側に境界の数字を複製しない。
    _updateCoverSizeOptionLabels() {
        const select = document.getElementById('cover-size');
        if (!select) return;
        const baseLabels = { small: '小', medium: '中', large: '大' };
        const view = this.currentView;
        const showCols = (view === 'covers' || view === 'images');
        const table = showCols ? this._readMobileColsTable() : null;
        for (const opt of select.options) {
            const base = baseLabels[opt.value] || opt.value;
            const n = table && table[opt.value] ? table[opt.value][view] : null;
            opt.textContent = n ? `${base}（${n}列）` : base;
        }
    }

    // 評価でしぼり込みセグメントの表示更新: 選択中セルを on、reset 表示、
    // ツールバーのフィルターボタンに適用中インジケータ(has-active-filter)を付ける。
    _updateRatingFilterUI() {
        const seg = document.getElementById('rating-seg');
        if (seg) {
            seg.querySelectorAll('.rseg').forEach(cell => {
                cell.classList.toggle('on', this.ratingFilter.has(Number(cell.dataset.rating)));
            });
        }
        const reset = document.getElementById('rating-filter-reset');
        if (reset) reset.hidden = this.ratingFilter.size === 0;
        this._updateFilterButtonIndicator();
    }

    // Kindle区分でしぼり込みセグメントの表示更新 (イシュー#41)。_updateRatingFilterUI と対の実装。
    _updateKindleFilterUI() {
        const seg = document.getElementById('kindle-seg');
        if (seg) {
            seg.querySelectorAll('.rseg').forEach(cell => {
                cell.classList.toggle('on', this.kindleFilter.has(cell.dataset.kindle));
            });
        }
        const reset = document.getElementById('kindle-filter-reset');
        if (reset) reset.hidden = this.kindleFilter.size === 0;
        this._updateFilterButtonIndicator();
    }

    // ツールバーのフィルターボタンに「いずれかの絞り込みが適用中」インジケータを付ける。
    // 評価か、今効く項目 (Kindle区分ほか) のどれかが非空なら on にする (イシュー#982)。
    _updateFilterButtonIndicator() {
        const fbtn = document.getElementById('toggle-filter');
        if (!fbtn) return;
        const active = (this.ratingFilter && this.ratingFilter.size > 0) || this._itemFiltersActive();
        fbtn.classList.toggle('has-active-filter', active);
        this._updateFilterCounts();
    }

    // 見出しの「選んだ数」の札と、下端の帯の「すべて解除」を選びに合わせる (イシュー#982)。
    // 購入日は始めと終わりで1つと数える。選びが0の札は出さない
    _updateFilterCounts() {
        const pop = document.getElementById('filter-popover');
        if (!pop) return;
        const FI = window.FilterItems;
        const sels = { rating: this.ratingFilter, ...this._filterSelections() };
        pop.querySelectorAll('[data-filter-count]').forEach(el => {
            const set = sels[el.dataset.filterCount];
            const it = FI && FI.byId ? FI.byId(el.dataset.filterCount) : null;
            let n = set ? set.size : 0;
            if (n && it && it.kind === 'range' && FI.rangeOf) { const r = FI.rangeOf(set); n = (r.from || r.to) ? 1 : 0; }
            el.textContent = n ? String(n) : '';
            el.hidden = !n;
        });
        const all = document.getElementById('filter-reset-all');
        if (all) all.hidden = this._activeConditions().length === 0;
        // 行の右の「今の選び」の要約 (選んだ字を「・」でつなぐ・購入日は期間の字)。選びが無ければ空
        pop.querySelectorAll('[data-filter-sum]').forEach(el => {
            const id = el.dataset.filterSum;
            const sec = el.closest('.fp-section');
            const it = FI && FI.byId ? FI.byId(id) : null;
            let txt = '';
            if (it && it.kind === 'range' && FI.rangeLabel) txt = FI.rangeLabel(sels[id] || new Set());
            else if (sec) txt = [...sec.querySelectorAll('.rating-seg .rseg.on')].map(b => (id === 'rating' && b.dataset.rating !== '0' ? '★' : '') + b.textContent.trim()).join('・');
            el.textContent = txt;
            el.title = txt;
        });
    }

    // 並び順の説明と向きのボタンを、今の並び順と今の本棚に合わせる (字は設計書24 K-5 の外76)
    // 向きのボタンの字と矢印。本棚の並び順と、記事の一覧の並び順 (js/screens/article-editor.js) で同じ物を使う
    _sortDirectionFace(isDate, asc) {
        const label = isDate ? (asc ? '古い順' : '新しい順') : (asc ? '昇順（A→Z）' : '降順（Z→A）');
        return { label, html: `<span class="h-icon">${window.renderIcon(asc ? 'arrow-up' : 'arrow-down', { size: 14 })}</span>${label}` };
    }

    updateSortDirectionButton() {
        const button = document.getElementById('sort-direction');
        if (!button) return;
        const isCustom = this.sortOrder === 'custom';
        // カスタム順は向きが無いので、ボタンごと出さない
        button.hidden = isCustom;
        if (!isCustom) {
            const asc = this.sortDirection === 'asc';
            button.innerHTML = this._sortDirectionFace(this.sortOrder === 'acquiredTime', asc).html;
        }
        // 自動の本棚は、つまみも手動で並べた順も無い＝共通の1文だけにする
        const how = document.getElementById('fp-sort-how');
        how.hidden = !!this._smartShelfOf(this.currentBookshelf);
        how.textContent = isCustom ? 'つまみの移動で並び替えができます。' : '『カスタム順』を選択すると、手動で並べた順に戻ります。';
    }

    updateDisplay() {
        this._pruneSelection(); // この本棚に無い本の選びを外してから描く (イシュー#1103)
        if (this.selectMode) this._updateBulkBar(); // 絞り込み・検索で表示する本が変わると［すべて選択］の字も変わる
        const bookshelf = document.getElementById('bookshelf');
        // Apply view and cover size classes
        const coverSize = this.userData.settings?.coverSize || 'medium';
        // is-custom-order: カスタム順のときだけ本をドラッグ並べ替えできる (grab カーソルで示す)
        // イシュー#942: 自動の本棚はカスタム順でもドラッグのつまみを出さない (並びは登録簿の sort)
        const customCls = (this.sortOrder === 'custom' && !this._smartShelfOf(this.currentBookshelf)) ? ' is-custom-order' : '';
        const baseCls = `bookshelf view-${this.currentView} size-${coverSize}`;
        const cls = baseCls + customCls;
        // イシュー#359 段階④ (R1): 一覧の全件作り直しをやめ、asin ごとの要素を差分 (追加・削除・並び替え・内容変更) で更新する。
        // ビュー/表紙サイズ (container の class) が変わった時と、まだカードが無い時は従来どおり全件描画。
        // イシュー#402: is-custom-order はカードの中身に影響しない (つまみの表示・カーソルは CSS、ドラッグ開始は sortOrder で判定)。
        // これだけが変わった時 (カスタム順への切替/カスタム順からの切替) は class を付け替えて差分描画に回す
        // (全件作り直しに落ちて x6・913冊で 1.1〜1.2秒固まっていた)。
        // 出てくる動きを付けるのは、本棚を開いた描画と、起動して初めて本を描く時だけ。どちらでもない描画で作る札は、
        // 初めから動きの無い札 (bk-settled) にする。段階描画の残りも、同じ描画で先に作ってあるので同じ扱いになる (設計書24 K-5 目28・イシュー#1132)
        this._entering = !!this._shelfOpening || !this._cardsDrawn;
        if (this.filteredBooks.length) this._cardsDrawn = true;
        const canDiff = bookshelf.className.replace(/\s*\bis-custom-order\b/, '') === baseCls
            && !!bookshelf.querySelector(':scope > .book-item[data-asin]');
        if (canDiff) {
            if (bookshelf.className !== cls) bookshelf.className = cls;
            this._renderListDiff(bookshelf);
        } else {
            this._cancelListTail(); // 段階描画の残りは捨てる (全件描画がやり直す・通知も全件描画側の1回だけ) (#401)
            bookshelf.textContent = '';
            bookshelf.className = cls;
            this.renderStandardView(bookshelf);
        }

        this.setupPagination();
        this._updateViewSegUI();
        this._syncEmptyShelfTools();
    }

    // 一覧に新しく置く札。動きを付けるかは updateDisplay が描画ごとに決めた _entering に従う
    _newListCard(book) {
        const el = this.createBookElement(book, this.currentView);
        if (!this._entering) el.classList.add('bk-settled');
        return el;
    }

    // 本棚を開いた時の描き直し。表示・並び順・絞り込みを替えた時は applyFilters を直に呼ぶ
    _applyFiltersOnOpen() {
        this._shelfOpening = true;
        try { this.applyFilters(); } finally { this._shelfOpening = false; }
    }

    // 一覧に描く順 (カスタム順は bookOrder に従い、未登録は末尾)。renderStandardView と _renderListDiff で共通
    _orderedBooksToRender() {
        const currentBookshelfId = this.currentBookshelf || 'all';
        const booksToRender = [...this.filteredBooks];
        // イシュー#942: 自動の本棚の「カスタム順」は登録簿の並び (sort の順)。bookOrder には鍵を持たない
        const smartEntry = this.sortOrder === 'custom' ? this._smartShelfOf(currentBookshelfId) : null;
        if (smartEntry) {
            const rank = new Map();
            this._smartShelves().asinsOf(smartEntry.key).forEach((asin, i) => { if (!rank.has(asin)) rank.set(asin, i); });
            booksToRender.sort((a, b) => (rank.has(a.asin) ? rank.get(a.asin) : Infinity) - (rank.has(b.asin) ? rank.get(b.asin) : Infinity));
        } else if (this.sortOrder === 'custom' && this.userData.bookOrder && this.userData.bookOrder[currentBookshelfId]) {
            const customOrder = this.userData.bookOrder[currentBookshelfId];
            // イシュー#402: 比較のたびの indexOf (冊数の2乗×log) をやめ、位置を1回だけ Map に引く。
            // 重複 asin は indexOf と同じく最初の位置を採る
            const rank = new Map();
            customOrder.forEach((asin, i) => { if (!rank.has(asin)) rank.set(asin, i); });
            // Sort books according to custom order, with unordered books at the end
            booksToRender.sort((a, b) => {
                const aIndex = rank.has(a.asin) ? rank.get(a.asin) : -1;
                const bIndex = rank.has(b.asin) ? rank.get(b.asin) : -1;
                if (aIndex === -1 && bIndex === -1) return 0; // Both not in custom order
                if (aIndex === -1) return 1; // a not in custom order, put at end
                if (bIndex === -1) return -1; // b not in custom order, put at end
                return aIndex - bIndex; // Both in custom order, use custom order
            });
        }
        return booksToRender;
    }

    // イシュー#480: 同じ asin の本が複数冊あっても _renderListDiff の Map キーが衝突しないようにする
    // 描画専用のキー。保存はしない(②差し戻し・データ構造は変えない)。_orderedBooksToRender() が返す
    // 順で、同じ asin が何度目の出現かを数えるだけ。重複が無い本は asin そのまま(出現番号0)。
    // 戻り値は books と同じ長さの配列(books[idx] に対応するキーが dedupKeys[idx])。
    _dedupKeysFor(books) {
        const occ = new Map(); // asin -> 次に振る出現番号
        return books.map((b) => {
            const n = occ.get(b.asin) || 0;
            occ.set(b.asin, n + 1);
            return n === 0 ? b.asin : `${b.asin}#${n}`;
        });
    }

    // イシュー#359 段階④ (R1): カードの内容を決める入力の指紋。同じなら要素をそのまま使い回す (createBookElement を呼ばない)
    _bookCardKey(book, displayType) {
        const n = (this.userData.notes && this.userData.notes[book.asin]) || {};
        // 書誌は book 全体 (バッジ=利用終了/KU/Prime 等のフラグも含む・再取込で変わる) を JSON で持つ。
        // イシュー#397 A1: JSON.stringify(book) は実データ(913冊)で1件あたり数μs〜10μs程度かかり、
        // 並び替えのたびに全件作り直すと無視できない負荷になる(実測: 913冊で約6ms)。
        // 再取込時のステータス更新 (book-manager.js) は book オブジェクトの参照を変えずフィールドだけ
        // 書き換えるため、参照の同一性だけでは変化を検知できない(実測で判明・kindle-reimport-merge.spec.js
        // で検出)。book-manager.js 側が書き換えのたびに進める book.__bibV と組み合わせて判定する。
        this._bibCache = this._bibCache || new Map();
        let bib;
        const cached = this._bibCache.get(book.asin);
        if (cached && cached.ref === book && cached.v === (book.__bibV || 0)) {
            bib = cached.bib;
        } else {
            try { bib = JSON.stringify(book); } catch (_) { bib = `${book.title}\u0002${Date.now()}`; }
            this._bibCache.set(book.asin, { ref: book, bib, v: book.__bibV || 0 });
        }
        // イシュー#484: 重複ASIN検出バッジの有無もrkeyに含める。含めないと、ASIN付け替えで重複が
        // 解消された「もう一方の本」(book自体のtitle/authors等は変わらない)のカードが rkey 一致で
        // 再利用され、古いバッジが残ったままになる(実機で検出: duplicate-asin-notice.spec.js)。
        const dup = this._dupAsinInfo().get(book.asin);
        const dupFlag = dup ? (dup.sameTitle ? 's' : 'd') : '0';
        return [displayType, this._getStarVisibility(), this._getStarOverlay() ? 1 : 0, this._getMemoVisibility(),
            bib, n.rating || 0, this.bookshelfManager.resolveMemo(book.asin) || '', n.hideMemo ? 1 : 0, dupFlag].join('\u0001');
    }

    // イシュー#406: LIS(最長増加部分列)で「動かさなくてよい本の集合」を求める。seq[i] は
    // books配列のi番目の本の旧DOM位置(無ければ-1=新規、常にLIS対象外)。patience sorting で O(n log n)。
    // 戻り値は books配列の添字(idx)の Set。
    _computeLisKeepSet(seq) {
        const tailsIdx = []; // tailsIdx[k] = 長さk+1のLISの末尾となるseq中の添字
        const prevArr = new Array(seq.length).fill(-1);
        for (let i = 0; i < seq.length; i++) {
            const v = seq[i];
            if (v < 0) continue; // 新規(旧DOMに無い)はLIS対象外=常に挿入
            let lo = 0, hi = tailsIdx.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tailsIdx[mid]] < v) lo = mid + 1; else hi = mid; }
            if (lo > 0) prevArr[i] = tailsIdx[lo - 1];
            if (lo === tailsIdx.length) tailsIdx.push(i); else tailsIdx[lo] = i;
        }
        const keep = new Set();
        let k = tailsIdx.length ? tailsIdx[tailsIdx.length - 1] : -1;
        while (k !== undefined && k !== -1) { keep.add(k); k = prevArr[k]; }
        return keep;
    }

    // イシュー#359 段階④ (R1): 既存のカードを asin で引き、追加・削除・並び替え・内容変更だけ DOM を触る。
    // 旧 updateDisplay が全件作り直しで落としていた状態 (ホバーポップ・D&D の罫線) は使い回す要素でも落とす。選んだ印は selectedAsins に合わせる。
    _renderListDiff(container) {
        this._flushListTail(); // 段階描画の途中なら、先に残りを置き切ってから差分を取る (#401)
        const books = this._orderedBooksToRender();
        if (books.length === 0) {
            container.textContent = '';
            container.appendChild(this._buildBookshelfEmptyState());
            if (this.pluginAPI) this.pluginAPI._emit('ui:books-rendered', { view: this.currentView, changed: 0 });
            return;
        }
        // イシュー#480: asin が重複する本(別内容の本に同じ asin が付いた既存データを含む)でも
        // old/oldIndex の Map キーが衝突しないよう、asin ではなく dedupKey (= asin。重複時は
        // `${asin}#${出現番号}`) を使う。#406(c5a466d)が入れた「DOM走査で2枚目以降を即removeする」
        // 対症療法(dupAsins)は、この方式では不要になる(dedupKeyが別なら同じMapキーを奪い合わない
        // ため孤立要素そのものが発生しない)ので撤去する。
        const dedupKeys = this._dedupKeysFor(books); // books[idx] に対応するキーが dedupKeys[idx]
        const old = new Map();
        const oldIndex = new Map();
        { let i = 0; for (const el of Array.from(container.children)) {
            if (el.classList.contains('book-item') && el.dataset.asin && !el.classList.contains('drag-ghost')) {
                // dedupKey は前回の描画で付与したもの。無い要素(他経路で生成された直後等)は asin に
                // フォールバックする。
                const dk = el.dataset.dedupKey || el.dataset.asin;
                if (old.has(dk)) { el.remove(); continue; } // 理論上は発生しないはずの保険
                old.set(dk, el); oldIndex.set(dk, i++);
            }
            else el.remove(); // 空状態・ゴースト等
        } }
        // イシュー#397 A5: 昇順/降順の反転など「ほぼ全件の順序が変わる」場合、1件ずつ insertBefore
        // すると(913冊で900回前後)ブラウザ内部のレイアウト/ペイントが都度走り重い。移動する件数が
        // 全体の半分を超える見込みなら、既存カードを再利用したまま1回の replaceChildren で
        // まとめて差し替える(要素は作り直さない=画像の再取得もしない)。半分以下(通常のドラッグ並べ替え
        // 等)なら従来どおり変わった分だけ insertBefore する。
        // イシュー#406: 旧実装は「新旧で位置が違う本の絶対数」を見込みにしていたが、insertBefore経路の
        // 実際のコストは cursor 比較の連鎖(1件のズレで以降全件が el!==cursor になる)で決まり、両者は
        // 一致しない(再取込で見込み2なのに実際は898件連鎖・406-results.md step1)。見込みと実際の移動数を
        // 同じ数え方(LIS=最長増加部分列で「動かさなくてよい本の集合」)にそろえる(movedEstimate=動かす
        // 本の数の見込み=books.length-keepSet.size)。
        // イシュー#406 (②差し戻し): 旧位置があっても内容が変わる(rkey不一致=作り直し)本は、
        // 位置が変わらなくても必ずinsertBefore対象になる(新しい要素を挿す必要があるため)。
        const lisSeq = books.map((b, idx) => {
            const dk = dedupKeys[idx];
            const p = oldIndex.get(dk);
            if (p === undefined) return -1;
            const el = old.get(dk);
            return (el && el.dataset.rkey === this._bookCardKey(b, this.currentView)) ? p : -1;
        });
        const keepSet = this._computeLisKeepSet(lisSeq); // Set<number>: books配列の添字。動かさなくてよい本
        const movedEstimate = books.length - keepSet.size;
        let created = 0, moved = 0, removed = 0;
        if (movedEstimate > books.length * 0.5) {
            const finalEls = new Array(books.length);
            for (let idx = 0; idx < books.length; idx++) {
                const book = books[idx];
                const dk = dedupKeys[idx];
                const key = this._bookCardKey(book, this.currentView);
                let el = old.get(dk);
                if (el && el.dataset.rkey === key) {
                    el.classList.add('bk-settled'); // 挿し直しで登場アニメを再生しない (イシュー#387)
                    el.classList.remove('show-pop');
                    el.classList.toggle('selected', this._isBookSelected(book.asin)); // 選んだ印は描き直しても残す (イシュー#1103)
                    el.style.borderLeft = '';
                } else {
                    if (el) removed++; // 既存要素はあったが内容が変わったので作り直す
                    el = this._newListCard(book);
                    el.dataset.rkey = key;
                    el.dataset.dedupKey = dk; // イシュー#480
                    created++;
                }
                old.delete(dk);
                finalEls[idx] = el;
            }
            removed += old.size; // 新しい一覧に無い本
            moved = movedEstimate;
            // イシュー#401 案C (ADR-139): 並べ替えの時だけ段階描画。いま見えている所までを先に置き、
            // 残りは小分けにして後から足す (1回で913件を置くとレイアウトで固まるため)。置き終えた時の DOM は
            // 従来と同じ全件・並び順どおりで、ui:books-rendered は置き終えてから1回だけ出す。
            const head = this._listHeadCount(container, finalEls.length);
            if (head < finalEls.length) {
                container.replaceChildren(...finalEls.slice(0, head));
                this._startListTail(container, finalEls, head, created + removed + moved);
                return;
            }
            container.replaceChildren(...finalEls);
        } else {
            // イシュー#406 (②差し戻し): keepSet(LIS)に入っている本は、相対順序がもともと正しいので
            // 一切動かさない。前からcursorを比較する旧方式は、1件のズレ以降「次に来るべき要素」の
            // 判定を1個ずつの一致比較に頼っていたため、孤立要素や多数の局所的ズレがあると、
            // keep本であっても cursor と一致しなくなり連鎖した(406-results.md step3「custom順切替で
            // moved=787」の真因)。代わりに新しい並びを後ろから辿り、「直後に来る本の要素」を anchor
            // として持つ: keep本は anchor を自分に更新するだけ(動かさない)。非keep本(作り直し含む)は
            // insertBefore(el, anchor) で anchor の直前へ差す(=正しい位置に確定)。keep本の cursor 比較
            // が要らないので、挿入回数は必ず books.length-keepSet.size(=movedEstimate)に一致する。
            let anchor = null; // 末尾の次(末尾要素は insertBefore(el, null) = appendChild相当)
            for (let idx = books.length - 1; idx >= 0; idx--) {
                const book = books[idx];
                const dk = dedupKeys[idx];
                const key = this._bookCardKey(book, this.currentView);
                let el = old.get(dk);
                if (el && el.dataset.rkey === key) {
                    el.classList.add('bk-settled'); // 挿し直しで登場アニメを再生しない (イシュー#387)
                    el.classList.remove('show-pop');
                    el.classList.toggle('selected', this._isBookSelected(book.asin)); // 選んだ印は描き直しても残す (イシュー#1103)
                    el.style.borderLeft = '';
                    old.delete(dk);
                    if (keepSet.has(idx)) { anchor = el; continue; } // 動かさない
                } else {
                    if (el) { old.delete(dk); el.remove(); removed++; }
                    el = this._newListCard(book);
                    el.dataset.rkey = key;
                    el.dataset.dedupKey = dk; // イシュー#480
                    created++;
                }
                container.insertBefore(el, anchor);
                moved++;
                anchor = el;
            }
            // 残り (新しい一覧に無い本) を外す
            for (const el of old.values()) { el.remove(); removed++; }
        }
        // view 系プラグイン用: 一覧更新を従来どおり通知 (changed は加算情報・ADR-041)
        if (this.pluginAPI) this.pluginAPI._emit('ui:books-rendered', { view: this.currentView, changed: created + removed + moved });
    }

    // イシュー#401 案C (ADR-139): 段階描画で先に置く件数。並べ替え前の一覧で、画面の下端より上にある
    // カードの数 + 余裕分 (並べ替え前のレイアウトは確定済みなので読んでも追加の計算は起きない)。
    _listHeadCount(container, total) {
        const EXTRA = 24, MIN = 48;
        const items = container.children;
        const scroller = document.getElementById('view-bookshelf');
        const bottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
        // 画面下端より上にある最後のカードを二分探索で探す
        let lo = 0, hi = items.length - 1, last = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (items[mid].getBoundingClientRect().top < bottom) { last = mid; lo = mid + 1; } else hi = mid - 1;
        }
        return Math.min(total, Math.max(MIN, last + 1 + EXTRA));
    }

    _startListTail(container, finalEls, from, changed) {
        const CHUNK = 120;
        const tail = { container, finalEls, next: from, changed, timer: null };
        this._listTail = tail;
        const step = () => {
            if (this._listTail !== tail) return;
            const end = Math.min(finalEls.length, tail.next + CHUNK);
            container.append(...finalEls.slice(tail.next, end));
            tail.next = end;
            if (end >= finalEls.length) this._finishListTail(tail);
            else tail.timer = setTimeout(step, 0);
        };
        tail.timer = setTimeout(step, 0);
    }

    // 段階描画の残りを今すぐ全部置く (再描画・ドラッグ開始・1冊移動の前に呼ぶ)。途中で無ければ何もしない。
    _flushListTail() {
        const tail = this._listTail;
        if (!tail) return;
        clearTimeout(tail.timer);
        if (tail.next < tail.finalEls.length) tail.container.append(...tail.finalEls.slice(tail.next));
        tail.next = tail.finalEls.length;
        this._finishListTail(tail);
    }

    _finishListTail(tail) {
        if (this._listTail !== tail) return;
        this._listTail = null;
        if (this.pluginAPI) this.pluginAPI._emit('ui:books-rendered', { view: this.currentView, changed: tail.changed });
    }

    _cancelListTail() {
        const tail = this._listTail;
        if (!tail) return;
        clearTimeout(tail.timer);
        this._listTail = null;
    }

    renderStandardView(container) {
        this._cancelListTail();
        const booksToRender = this._orderedBooksToRender();

        // Phase H2-5: ページネーション廃止。全件を 1 リストで描画 (D&D がページを跨げる)。
        // Phase H2-7 改 (仮想化撤去 + content-visibility): JS 仮想化はスクロール時の再描画で
        // カクつくため廃止。画面外カードを CSS の content-visibility:auto (css: .book-item) で
        // ブラウザがレイアウト/描画を自動スキップ → ALL 約2400冊でも初期レイアウトが激減し、
        // スクロールも JS を介さずネイティブで滑らか。一括描画のままで OK。
        // ※ ソフトウェアレンダリング環境 (CI のヘッドレス等) では cv+大量要素でレンダラが
        //   詰まることがあるが、GPU 有効の実ブラウザでは問題なし。
        // 0 件のときは空状態を出す (絞り込み由来 / 空本棚 で出し分け)。真っ白を防ぐ。
        if (booksToRender.length === 0) {
            container.appendChild(this._buildBookshelfEmptyState());
            if (this.pluginAPI) this.pluginAPI._emit('ui:books-rendered', { view: this.currentView });
            return;
        }
        const frag = document.createDocumentFragment();
        const dedupKeys = this._dedupKeysFor(booksToRender); // イシュー#480: _renderListDiff が次回読む
        for (let idx = 0; idx < booksToRender.length; idx++) {
            const book = booksToRender[idx];
            const el = this._newListCard(book);
            el.dataset.rkey = this._bookCardKey(book, this.currentView); // 段階④: 次回の差分更新で使い回す判定に使う
            el.dataset.dedupKey = dedupKeys[idx]; // イシュー#480
            frag.appendChild(el);
        }
        container.appendChild(frag);
        // view 系プラグイン用: 一覧描画完了を通知
        if (this.pluginAPI) this.pluginAPI._emit('ui:books-rendered', { view: this.currentView });
    }

    // 一覧 0 件のときの空状態。絞り込み中 / 蔵書が0冊 / 自動の本棚が空 / 自分の本棚が空 で文言と導線を変える (設計書24 K-4)。
    _buildBookshelfEmptyState() {
        const wrap = document.createElement('div');
        wrap.className = 'bookshelf-empty';
        const icon = (name) => (typeof window.renderIcon === 'function' ? window.renderIcon(name, { size: 32 }) : '');
        // プラグインフィルタが「原因で」0件になった時だけ絞り込み版を出す:
        // (a) コアフィルタ後は本があった (_countBeforePluginFilters > 0) かつ
        // (b) いずれかのプラグインが「フィルタ中」を申告している (解除導線が効く相手がいる)。
        // 本棚が元から空のケース ((a) が false) は通常の空状態に落とす。
        const pluginFilterActive = (this._countBeforePluginFilters || 0) > 0
            && !!(this.pluginAPI && typeof this.pluginAPI.isAnyFilterActive === 'function' && this.pluginAPI.isAnyFilterActive());
        const filterActive = this._activeConditions().length > 0 || pluginFilterActive;
        const shelf = this.userData.bookshelves?.find(b => b.id === this.currentBookshelf);
        const smartEntry = this._smartShelfOf(this.currentBookshelf);
        const isAll = !smartEntry && (!this.currentBookshelf || (shelf && shelf.isSpecial));

        const head = (iconName, title, sub) => {
            const i = document.createElement('div'); i.className = 'bse-icon'; i.innerHTML = icon(iconName);
            const t = document.createElement('p'); t.className = 'bse-title'; t.textContent = title;
            const s = document.createElement('p'); s.className = 'bse-sub'; s.id = 'bookshelf-empty-sub'; s.textContent = sub;
            wrap.append(i, t, s);
        };
        const action = (label, primary, fn) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = `btn ${primary ? 'btn-primary' : 'btn-secondary'}`; // 角と字はホームの手順の箱と同じ (css の .bookshelf-empty .btn)
            b.textContent = label; b.addEventListener('click', fn); wrap.appendChild(b);
        };

        // 本を手動で追加: 右上の「…」と同じ道。自分の本棚で足した本はその本棚に入る
        const addManual = (primary = false) => action('本を手動で追加', primary, () => this.showAddBookModal(
            smartEntry ? { smartKey: this.currentBookshelf } : isAll ? {} : { shelfKey: this.currentBookshelf }));

        if (filterActive && !this._isShelfEmpty()) {
            head('search', '条件に合う本がありません', '検索や絞り込みを外すと表示されます。');
            action('すべて解除', false, () => this._clearAllConditions({ emptyScreen: true }));
        } else if (smartEntry && (this.books || []).length > 0) {
            // イシュー#942 (表 #7): 自動の本棚の空は、プラグインが渡す入れ方の文 (emptyText)。「追加できます」は出さない
            head(smartEntry.icon || 'sparkles', `「${smartEntry.label}」にはまだ本がありません`, smartEntry.emptyText);
        } else if (isAll || !(this.books || []).length) {
            // イシュー#1154: 取り込みはパソコンだけ。スマホでは、できる事 (1冊ずつの登録) だけをボタンに出す (ホームの手順の箱と同じ)
            const sp = this._envFlags().sp;
            head('book-plus', 'まだ本がありません', sp
                ? '1冊ずつ登録します。Kindle の本をまとめて取り込む時は、パソコンで開きます。'
                : 'Kindle から取り込むか、本を手動で追加します。');
            if (!sp) action('本を取り込む', true, () => this.showImportModal({ keep: true }));
            addManual(sp);
        } else {
            head('book-plus', `「${shelf ? shelf.name : 'この本棚'}」にはまだ本がありません`, '「すべての本」で本を選び、この本棚に追加します。');
            action('すべての本を見る', false, () => this.switchBookshelf('all'));
            addManual();
        }
        return wrap;
    }

    // イシュー#484: 同じ asin を持つ本のグループ (bookManager.findDuplicateAsinGroups()) を
    // asin → group の Map にしてキャッシュする。蔵書が変わらない限り再計算しない (#398 と同じ
    // _rev 方式)。データ構造は変えない(検出のみ)ため notes/bookOrder/exclusions 側には影響しない。
    _dupAsinInfo() {
        const rev = this.bookManager.getRev();
        if (this._dupAsinCache && this._dupAsinCache.rev === rev) return this._dupAsinCache.map;
        const map = new Map();
        for (const g of this.bookManager.findDuplicateAsinGroups()) map.set(g.asin, g);
        this._dupAsinCache = { rev, map };
        return map;
    }

    // 本の一覧のキー (js/ui/key-nav.js の rove)。Tab では一覧に1回だけ止まり、中は ←→↑↓・Home/End で動く。
    // Enter = 詳細 (フォーカスは詳細の題へ)・Space = 選択モードでは選ぶ/外す、そうでない時は Enter と同じ。
    // 入れ物 #bookshelf は描き直しても同じ要素＝ここで1回だけ付ける
    _bindBookListKeys() {
        const container = document.getElementById('bookshelf');
        if (!container || container._kbRove || !window.KeyNav) return;
        const open = (item) => {
            const book = (this.books || []).find((b) => b.asin === item.dataset.asin);
            if (!book) return;
            if (this.selectMode) { this._toggleBookSelected(book.asin, item); return; }
            this._noteRecent('book', book.asin);
            this.showBookDetail(book);
            this._focusAfterPalette('book');
        };
        window.KeyNav.rove(container, {
            item: '.book-item',
            key: (el) => el.dataset.asin,
            find: (asin) => container.querySelector(`.book-item[data-asin="${CSS.escape(asin)}"]`),
            onActivate: (item) => { if (this.selectMode) return; open(item); }, // 選択モードの Enter は何もしない (Space で選ぶ)
            onSpace: (item) => open(item),
            beforeMove: () => this._flushListTail(), // 段階描画の残りを置いてから移る (End・↓で末尾へ届く)
            label: (el) => {
                const book = (this.books || []).find((b) => b.asin === el.dataset.asin);
                return book ? [book.title, book.authors].filter(Boolean).join(' ・ ') : '';
            },
        });
    }

    createBookElement(book, displayType) {
        const bookElement = document.createElement('div');
        bookElement.className = 'book-item';
        bookElement.dataset.asin = book.asin;

        bookElement.setAttribute('data-book-asin', book.asin);

        bookElement.classList.add('clickable');
        // 複数選択モード中は選択状態を維持
        if (this._isBookSelected(book.asin)) bookElement.classList.add('selected');

        // 描画は BookList (イシュー#523 U6) に寄せる。一覧カードの星・メモ表示は全体設定で制御。
        //  星: visibility (always/hover/hidden) + overlay (表紙に重ねる) boolean
        //  メモ: visibility (always/hover/hidden)
        //  hover は「表紙に重なるポップアップ」で表示し、行のスペースを取らず位置もずらさない。
        // リスト表示は表紙が小さいので overlay でも below 配置にフォールバック。
        bookElement.innerHTML = BookList.cardInnerHtml(book, {
            displayType,
            userNote: this.userData.notes[book.asin],
            // 一覧表示用メモ: ALL の短文メモ (2026-06-20: 本棚 override は廃止)
            listMemo: this.bookshelfManager.resolveMemo(book.asin),
            starVisibility: this._getStarVisibility(),
            starOverlay: this._getStarOverlay(),
            memoVisibility: this._getMemoVisibility(),
            starWidgetHtml: (asin, rating, size) => this._starWidgetHtml(asin, rating, size),
            formatMemo: (memo, maxLen) => this.formatMemoForDisplay(memo, maxLen),
            // イシュー#484: Kindleバッジに加え、重複ASIN検出バッジも同じ枠で出す
            dupGroup: this._dupAsinInfo().get(book.asin),
            hasCoverImage: (b) => this.bookManager.hasCoverImage(b),
            getProductImageUrl: (b) => this.bookManager.getProductImageUrl(b),
        });

        window.VolTail.watch(bookElement);

        // Pointer Events drag (カスタム順のみ有効。drag-handle 上の pointerdown で起動)
        const dragHandle = bookElement.querySelector('.drag-handle');
        if (dragHandle) {
            dragHandle.addEventListener('pointerdown', (e) => this._onBookPointerDown(e, bookElement));
        }

        // 次の pointerdown で、前のドラッグ・長押しの印を外す (正しいタップを捨てない・イシュー#654)。
        // capture で受けるので、長押しの口の touchstart の早期 return (pop を出したカードの中) にも左右されない
        bookElement.addEventListener('pointerdown', () => this._disarmCardClickSwallow(bookElement), true);

        bookElement.addEventListener('click', (e) => {
            // つまみのドラッグの後・長押しで pop を出した後の click は1回だけ捨てる (詳細を開かない)
            if (bookElement._suppressClick) {
                this._disarmCardClickSwallow(bookElement);
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (e.target.closest('.drag-handle') || bookElement.classList.contains('dragging')) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            // 複数選択モード: クリックで選択トグル (詳細は開かない)
            if (this.selectMode) {
                e.preventDefault();
                e.stopPropagation();
                this._toggleBookSelected(book.asin, bookElement);
                return;
            }
            // 星クリックは評価変更 (詳細は開かない)。同じ星を再クリックで解除。
            const starEl = e.target.closest('.star-rating .star');
            if (starEl) {
                e.preventDefault();
                e.stopPropagation();
                const clicked = parseInt(starEl.dataset.rating) || 0;
                const cur = this.userData.notes[book.asin]?.rating || 0;
                const next = (clicked === cur) ? 0 : clicked;
                this.rateFromUi(book.asin, next);
                return;
            }
            // 本のどこをクリックしても詳細モーダル
            e.preventDefault();
            e.stopPropagation();
            this._noteRecent('book', book.asin);
            this.showBookDetail(book);
        });
        
        return bookElement;
    }

    // ===== Pointer Events ドラッグ並べ替え (P4) =====
    // HTML5 Drag API を廃し、Pointer Events で実装。モバイル(touch)でも動作する。

    _onBookPointerDown(e, bookElement) {
        if (this.sortOrder !== 'custom') return;
        if (this._smartShelfOf(this.currentBookshelf)) return; // イシュー#942: 自動の本棚はドラッグで並べ替えない
        this._flushListTail(); // 段階描画の途中なら残りを置き切ってからドラッグを始める (#401)
        e.preventDefault();
        e.stopPropagation();

        const handle = e.currentTarget;
        handle.setPointerCapture(e.pointerId);

        this.draggedElement = bookElement;
        this.draggedASIN = bookElement.dataset.asin;
        bookElement.classList.add('dragging');

        // ゴースト: 元要素を fixed clone して pointer に追従させる
        const rect = bookElement.getBoundingClientRect();
        const ghost = bookElement.cloneNode(true);
        ghost.className = 'book-item drag-ghost';
        ghost.style.cssText = [
            'position:fixed',
            `width:${rect.width}px`,
            `height:${rect.height}px`,
            `left:${rect.left}px`,
            `top:${rect.top}px`,
            'pointer-events:none',
            'z-index:9999',
            'opacity:0.78',
            'box-shadow:0 6px 24px rgba(0,0,0,.35)',
            'transition:none',
        ].join(';');
        document.body.appendChild(ghost);
        this._dragGhost = ghost;
        this._dragOffsetX = e.clientX - rect.left;
        this._dragOffsetY = e.clientY - rect.top;
        this._dragPointerY = e.clientY;
        this._lastDragOverTarget = null;

        this._boundPMove = (ev) => this._onBookPointerMove(ev);
        this._boundPUp   = (ev) => this._onBookPointerUp(ev);
        handle.addEventListener('pointermove',   this._boundPMove);
        handle.addEventListener('pointerup',     this._boundPUp);
        handle.addEventListener('pointercancel', this._boundPUp);
        this._dragHandle = handle;

        this._startBookDragAutoScroll();
    }

    _onBookPointerMove(e) {
        e.preventDefault();
        if (!this.draggedElement) return;

        // ゴーストをポインタに追従
        this._dragGhost.style.left = (e.clientX - this._dragOffsetX) + 'px';
        this._dragGhost.style.top  = (e.clientY - this._dragOffsetY) + 'px';
        this._dragPointerY = e.clientY;

        // ゴーストを一時非表示にして elementFromPoint でゴースト下の要素を得る
        this._dragGhost.style.display = 'none';
        const el = document.elementFromPoint(e.clientX, e.clientY);
        this._dragGhost.style.display = '';

        const target = el && el.closest('.book-item');
        if (target && target !== this.draggedElement) {
            if (this._lastDragOverTarget && this._lastDragOverTarget !== target) {
                this._lastDragOverTarget.style.borderLeft = '';
            }
            target.style.borderLeft = '3px solid var(--accent)';
            this._lastDragOverTarget = target;
        } else if (!target && this._lastDragOverTarget) {
            this._lastDragOverTarget.style.borderLeft = '';
            this._lastDragOverTarget = null;
        }
    }

    _onBookPointerUp(e) {
        if (!this.draggedElement) return;
        if (this._lastDragOverTarget && this._lastDragOverTarget !== this.draggedElement) {
            const targetASIN = this._lastDragOverTarget.dataset.asin;
            this.reorderBooks(this.draggedASIN, targetASIN);
        }
        this._cancelBookPointerDrag();
    }

    _cancelBookPointerDrag() {
        // ドラッグが終わった (pointerup・pointercancel のどちらもここを通る) 時に、この後の click を1回捨てる印を付ける
        // (イシュー#654)。押した時点では付けない＝離した時に click が出ない (タッチで動かした・並べ替えた) 時に
        // 印が残り、次の正しいタップを捨てていた
        if (this.draggedElement) this._armCardClickSwallow(this.draggedElement);
        if (this.draggedElement) this.draggedElement.classList.remove('dragging');
        if (this._dragGhost) { this._dragGhost.remove(); this._dragGhost = null; }
        if (this._lastDragOverTarget) { this._lastDragOverTarget.style.borderLeft = ''; this._lastDragOverTarget = null; }
        document.querySelectorAll('.book-item').forEach(item => { item.style.borderLeft = ''; });
        if (this._dragHandle) {
            this._dragHandle.removeEventListener('pointermove',   this._boundPMove);
            this._dragHandle.removeEventListener('pointerup',     this._boundPUp);
            this._dragHandle.removeEventListener('pointercancel', this._boundPUp);
            this._dragHandle = null;
        }
        this.draggedElement = null;
        this.draggedASIN = null;
        this._stopBookDragAutoScroll();
    }

    // ===== Phase H2-5: 本D&Dの端オートスクロール =====
    // .view-bookshelf (スクロール容器) の上下端付近にポインタが来たら自動スクロール。
    _bookScrollContainer() {
        return document.querySelector('.view-bookshelf');
    }

    _startBookDragAutoScroll() {
        if (this._dragRAF) return; // 二重起動防止
        const EDGE = 90, MAX = 20;
        const step = () => {
            if (!this.draggedElement) { this._dragRAF = null; return; }
            const scroller = this._bookScrollContainer();
            if (!scroller) { this._dragRAF = null; return; }
            const r = scroller.getBoundingClientRect();
            const y = this._dragPointerY || 0;
            let dy = 0;
            if (y < r.top + EDGE)         dy = -Math.ceil(MAX * Math.min(1, (r.top + EDGE - y) / EDGE));
            else if (y > r.bottom - EDGE) dy =  Math.ceil(MAX * Math.min(1, (y - (r.bottom - EDGE)) / EDGE));
            if (dy) scroller.scrollTop += dy;
            this._dragRAF = requestAnimationFrame(step);
        };
        this._dragRAF = requestAnimationFrame(step);
    }

    _stopBookDragAutoScroll() {
        if (this._dragRAF) { cancelAnimationFrame(this._dragRAF); this._dragRAF = null; }
    }

    // ===== 本のカードの「ドラッグ・長押しの後の click を1回捨てる」印 (イシュー#654) =====
    // 決まりは js/ui/reorder.js の口 (イシュー#649) と同じ: 付けるのはドラッグが終わった時 (つまみ)・長押しで pop を
    // 出した時。捨てるのはそのカードの click を1回だけ。外すのは「1回捨てた時・次の pointerdown・離してから400ms」の
    // 一番早い時。400ms は Reorder の CLICK_SWALLOW_MS・記事エディタのキャンバスの dragEndAt と同じ長さ。
    // released=false (長押しを押している間) の時は、離した時に _startCardClickSwallowTimer で400ms を数え始める
    _armCardClickSwallow(el, released = true) {
        this._disarmCardClickSwallow(el);
        el._suppressClick = true;
        if (released) this._startCardClickSwallowTimer(el);
    }

    _startCardClickSwallowTimer(el) {
        if (!el._suppressClick || el._suppressClickTimer) return;
        el._suppressClickTimer = setTimeout(() => this._disarmCardClickSwallow(el), 400);
    }

    _disarmCardClickSwallow(el) {
        el._suppressClick = false;
        if (el._suppressClickTimer) { clearTimeout(el._suppressClickTimer); el._suppressClickTimer = null; }
    }

    // ===== Pointer Events 汎用ドラッグ並べ替え (P4残り, イシュー#337) =====
    // 本体は js/ui/reorder.js (Reorder.bindPointerReorder) へ移した (イシュー#517 U4・移すだけ)。
    // サイドバーツリー・ヘッダーutility行・プラグインカード・本棚管理モーダル・bd-section・
    // ホームのウィジェット(js/dashboard.js)の6か所は、このメソッドを呼ぶだけで変更不要。
    // opts の形は js/ui/reorder.js 冒頭のコメントを参照。
    _bindPointerReorder(container, opts) {
        window.Reorder.bindPointerReorder(container, opts);
    }

    // indexモード用: 縦1列のリストで clientY のみを見て挿入位置を返す汎用ヘルパー
    // (ヘッダーutility行は「同じ行で左寄り」判定が要るため個別の computeInsertIndex を使う)
    _computeInsertIndexByY(container, itemSelector, clientY) {
        const items = Array.from(container.querySelectorAll(itemSelector));
        for (let i = 0; i < items.length; i++) {
            const r = items[i].getBoundingClientRect();
            if (clientY < r.top + r.height / 2) return i;
        }
        return items.length;
    }

    reorderBooks(draggedASIN, targetASIN) {
        const currentBookshelfId = this.currentBookshelf || 'all';
        // イシュー#942: 自動の本棚は手で並べ替えない (bookOrder に '~' の鍵を書かない)
        if (this._smartShelfOf(currentBookshelfId)) return;
        if (!this.userData.bookOrder) this.userData.bookOrder = {};

        // 二重管理の解消 (Phase H2-8 再): 並び順の「正本」を 1 つに統一する。
        //   非ALL本棚 → shelf.books が正本 (同期 <slug>.json に書かれ、読込時 bookOrder[slug]=books に復元)
        //   ALL       → bookOrder.all が正本 (同期 all.json.books に書かれる)
        // 旧実装は描画用 bookOrder[slug] だけ更新し shelf.books を放置 → GitHub/ローカルFS の
        // 読込で bookOrder[slug] が shelf.books に上書きされ並び替えが消えていた。
        // ここでは「現在の表示順」を起点に移動を適用し、shelf.books と bookOrder[slug] の
        // 両方へ同じ配列を書き戻して齟齬をゼロにする (初回の表示ジャンプも防ぐ)。
        const shelf = this.userData.bookshelves?.find(b => b.id === currentBookshelfId);
        const useShelfBooks = !!(shelf && !shelf.isSpecial);

        // 起点 = 現在の表示順 (bookOrder[slug] があればそれ、無ければ filteredBooks)
        const prev = this.userData.bookOrder[currentBookshelfId];
        let order = (Array.isArray(prev) && prev.length)
            ? [...prev]
            : this.filteredBooks.map(b => b.asin);

        // 非ALLは shelf.books のメンバーに正規化 (表示順を保ちつつ非メンバー除去・漏れ補完)
        if (useShelfBooks && Array.isArray(shelf.books) && shelf.books.length) {
            const memberSet = new Set(shelf.books);
            order = order.filter(a => memberSet.has(a));
            for (const a of shelf.books) if (!order.includes(a)) order.push(a);
        }

        // draggedASIN を targetASIN の直前へ移動
        if (!order.includes(draggedASIN)) order.push(draggedASIN);
        order.splice(order.indexOf(draggedASIN), 1);
        const ti = order.indexOf(targetASIN);
        if (ti !== -1) order.splice(ti, 0, draggedASIN);
        else order.push(draggedASIN);

        // 正本へ書き戻し + 描画用を完全一致 (齟齬ゼロ)
        const undo = this._snapshotBookOrder(currentBookshelfId);
        this._writeBookOrder(currentBookshelfId, order);

        // Switch to custom order automatically when manually reordering
        this.sortOrder = 'custom';
        if (this.selectMode) this._updateBulkBar(); // カスタム順の時だけ出る操作が在る
        const sortSel = document.getElementById('sort-order');
        if (sortSel) sortSel.value = 'custom';
        // 直後の saveUserData() が settings ごと保存するので、ここでは値の更新だけ
        if (this.userData.settings) this.userData.settings.sortOrder = 'custom';

        // Save and refresh display
        this.saveUserData();
        // イシュー#359 段階①: 動かした1冊だけ DOM 上で移す (全件作り直しは約365ms)。移せない時だけ従来どおり作り直す。
        // 一覧の更新としてプラグインには従来どおり ui:books-rendered を通知する (changed は加算情報・ADR-041)。
        if (this._moveBookElement(draggedASIN, targetASIN)) {
            if (this.pluginAPI) this.pluginAPI._emit('ui:books-rendered', { view: this.currentView, changed: 1 });
        } else {
            this.updateDisplay();
        }
        this._showBookOrderUndo('本を移動しました。', undo);
    }










    // ALL スコープのフラグ (hideMemo / hideDetailMemo / hasDetailMemo)
    async _toggleAllNoteFlag(asin, flag, value) {
        if (!this.userData.notes) this.userData.notes = {};
        if (!this.userData.notes[asin]) this.userData.notes[asin] = {};
        if (value) {
            this.userData.notes[asin][flag] = true;
        } else {
            delete this.userData.notes[asin][flag];
            // memo / rating / hasDetailMemo を保持しているなら entry は消さない
            const n = this.userData.notes[asin];
            if (!n.memo && !n.rating && !n.hasDetailMemo && Object.keys(n).length === 0) {
                delete this.userData.notes[asin];
            }
        }
        await this.saveUserData();
    }

    // saveNote(asin, memo) — 短文メモは ALL 1段 (2026-06-20: 本棚 override 廃止)。余分な scope 引数は無視。
    async saveNote(asin, memo, opt = {}) {
        this.bookshelfManager.setMemo(asin, memo, opt);
        await this.saveUserData();
        if (this.pluginAPI) this.pluginAPI._emit('note:updated', { asin, note: this.userData.notes?.[asin] || { memo } });
    }



    updateStats() {
        // 冊数の表示 (左ツリー・ホームの蔵書数) の描き直しは _onLibraryChanged() が担う (旧 #total-books は index.html に無い・イシュー#605)。
    }



    setupPagination() {
        // Phase H2-5: ページネーション廃止 (全件 1 リスト)。互換のため呼出は受けるが常に空。
        const pagination = document.getElementById('pagination');
        if (pagination) pagination.innerHTML = '';
    }

    goToPage(page) {
        // Phase H2-5: ページ概念を廃止 (互換 no-op)。
        this.currentPage = 1;
        this.updateDisplay();
    }

    createDefaultUserData() {
        return {
            exportDate: new Date().toISOString(),
            bookshelves: [],
            notes: {},
            settings: this.getDefaultSettings(),
            bookOrder: {},
            stats: { totalBooks: 0, notesCount: 0 },
            version: '2.0'
        };
    }

    getDefaultSettings() {
        return {
            defaultView: 'covers',
            showHighlights: true,
            currentBookshelf: 'all',
            theme: 'light',
            booksPerPage: 50,
            showImagesInOverview: true
        };
    }

    /**
     * ユーザデータの保存。localStorage は即時、Obsidian 同期は debounce してバックグラウンドで実行。
     *
     * 設計意図:
     *   - 編集 → サイレント sync で UI が再描画されモーダルやフォームが閉じる問題を回避
     *   - 連続操作 (複数プラグイン有効化、メモ高速入力など) を 1 回の I/O にまとめる
     *   - await で呼ばれてもブロックしない（同期はバックグラウンドで進む）
     *   - ページ離脱時は _flushPendingSync() で残り分を強制実行（beforeunload）
     *
     * 呼び出し側で「sync 完了を待ちたい」（例: copyToPublic 直前）場合は
     * 明示的に await this.flushSync() を呼ぶ。
     */
    // --- 端末ごとの設定と、共通設定・並び順の更新時刻 (イシュー#387・ADR-137) ---

    /** 端末ごとの設定を localStorage から読む。無ければ fallback (共通設定) の該当キーを写して保存する (初回移行) */
    _loadDeviceSettings(fallback) {
        let dev = null;
        try { dev = JSON.parse(localStorage.getItem(DEVICE_SETTINGS_STORAGE_KEY) || 'null'); } catch (e) { dev = null; }
        if (!dev || typeof dev !== 'object') {
            dev = {};
            DEVICE_SETTING_KEYS.forEach(k => { if (fallback && fallback[k] !== undefined) dev[k] = fallback[k]; });
            try { localStorage.setItem(DEVICE_SETTINGS_STORAGE_KEY, JSON.stringify(dev)); } catch (e) {}
        }
        return dev;
    }

    /** settings から端末ごとのキーを除いたもの (同期先へ書く共通設定) */
    _commonSettings(settings) {
        const out = { ...(settings || {}) };
        DEVICE_SETTING_KEYS.forEach(k => { delete out[k]; });
        return out;
    }

    /** 更新時刻の比較元を控える (読込・同期読込の直後に呼ぶ) */
    _snapshotSyncedState() {
        const st = this.userData && this.userData.settings ? this._commonSettings(this.userData.settings) : {};
        delete st._updatedAt;
        const snap = {};
        Object.keys(st).forEach(k => { snap[k] = JSON.stringify(st[k]); });
        const bo = (this.userData && this.userData.bookOrder) || {};
        Object.keys(bo).forEach(id => { snap['bookOrder:' + id] = JSON.stringify(bo[id]); });
        this._syncedSnap = snap;
    }

    /** 前回の控えから変わった共通設定・本棚の並び順に更新時刻を付ける */
    _stampChangedKeys() {
        if (!this.userData) return;
        if (!this.userData.settings) this.userData.settings = {};
        const prev = this._syncedSnap || {};
        const ts = { ...(this.userData.settings._updatedAt || {}) };
        const now = Date.now();
        const st = this._commonSettings(this.userData.settings);
        delete st._updatedAt;
        Object.keys(st).forEach(k => { if (prev[k] !== JSON.stringify(st[k])) ts[k] = now; });
        const bo = this.userData.bookOrder || {};
        Object.keys(bo).forEach(id => { if (prev['bookOrder:' + id] !== JSON.stringify(bo[id])) ts['bookOrder:' + id] = now; });
        this.userData.settings._updatedAt = ts;
        this._snapshotSyncedState();
    }

    // opts.deviceOnly: 端末ごとの見た目の好みだけを変えた時。localStorage には残すが同期は走らせない
    // (同期先へ書く内容が変わらないのに全ファイルを送り直さない・開いたままの別端末の古い内容で上書きしない。イシュー#387)
    async saveUserData(opts = {}) {
        if (SyncConfigManager.pageMoved()) return; // 別のタブで保存先が替わった: 端末にも保存先にも書かない (イシュー#1166)
        this._stampChangedKeys();
        // 端末ごとの設定は localStorage の専用キーへ (同期しない)
        try {
            const dev = {};
            DEVICE_SETTING_KEYS.forEach(k => { if (this.userData.settings && this.userData.settings[k] !== undefined) dev[k] = this.userData.settings[k]; });
            localStorage.setItem(DEVICE_SETTINGS_STORAGE_KEY, JSON.stringify(dev));
        } catch (e) {}
        // 端末の控えへ書く前に「すべての本」の books を bookOrder.all に揃える (イシュー#662)
        this._ensureAllShelf();
        const persisted = { ...this.userData };
        // 全書誌の写しは持たず、除外した本の書誌だけ残す (イシュー#675)
        if (persisted._storage) persisted._storage = this._storageForDevice(persisted._storage);
        try {
            localStorage.setItem('virtualBookshelf_userData', JSON.stringify(persisted));
            this._deviceSaveFailed = false;
        } catch (e) {
            this._deviceSaveFailed = true; // 保存先が未設定の時に「保存済み」と出さない (js/screens/book-detail.js _detailNoteView)
            console.error('localStorage 保存失敗:', e);
        }
        if (opts.deviceOnly) return;
        if (this._isSyncReady()) {
            this._scheduleSync();
        } else {
            // 書けない間 (フォルダの権限待ち・ハブ/GitHub の未ログイン等) の編集も「未反映の編集あり」を残す。
            // 次に保存先を読んだ時に、手元を黙って捨てずに _decideLoadedState で決めるため (イシュー#602)
            this._markPendingLocal();
        }
    }

    // ===== 開いた後に保存先が替わったページ (イシュー#1166) =====
    // 判定は SyncConfigManager.pageMoved の1か所。書く所は、その直前に呼ぶ。替わっていたら書かずに、閉じるまで残る知らせを1つ出す。
    // 自動では読み直さない (打っている途中の字が画面から消えるため)。例外は「この端末のデータを消す」で端末の代が替わった時だけ:
    // 残す物が無く、前の人の本が画面に見え続けるので、送っている途中の1本を待ってから読み直す (イシュー#1228)
    _watchPageDestination() {
        SyncConfigManager.rememberPage();
        SyncConfigManager.onPageMoved(() => this._showPageMoved());
        SyncConfigManager.onKeyRejected(() => this._onLoginExpired());
        const turn = window.DeviceWipe.turn();
        const check = () => {
            if (window.DeviceWipe.turn() !== turn) {
                // フォルダは1件ずつ書くので、途中で切ると半端に残る＝長めに待つ
                window.DeviceWipe.leave({ writing: this.storage && this.storage._writeTail, waitMs: this.syncMethod === 'local' ? 60000 : 10000 });
                return;
            }
            if (!SyncConfigManager.pageMoved()) this._hidePageMoved();
        };
        // 打つ前に気づけるように、別のタブで設定が変わった時と、タブが前に出た時にも1回比べる
        window.addEventListener('storage', (e) => { if (e.key === 'bookshelf_sync' || e.key === window.DeviceWipe.KEY || e.key === null) check(); });
        window.addEventListener('pageshow', (e) => { if (e.persisted) check(); }); // 「戻る」で、控えのページがそのまま出た時
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    }

    _showPageMoved() {
        if (this._pageMovedToast && this._pageMovedToast.isConnected) return;
        this._pageMovedToast = toast(window.SyncFailure.PAGE_MOVED_MESSAGE, {
            type: 'warn', duration: Infinity, action: { label: '読み直す', onClick: () => location.reload() }
        });
    }

    // 元の保存先に戻った (別のタブで箱を断ったなど)
    _hidePageMoved() {
        if (this._pageMovedToast) this._pageMovedToast.remove();
        this._pageMovedToast = null;
    }

    _markPendingLocal() {
        try { localStorage.setItem('virtualBookshelf_pendingSync', '1'); } catch (e) {}
    }

    // ===== 読込の決め方 (イシュー#602) =====
    // 手元に保存先へ未反映の編集があるか (L = virtualBookshelf_pendingSync) と、保存先がこの端末と最後に
    // 揃えた後に変わったか (R = library.json の exportDate が控えと違う) で、読んだ内容をどう扱うかを決める。
    //   L 無し → 保存先を採る (従来どおり) / L あり・R 無し → 手元を丸ごと採って書き戻す /
    //   L あり・R あり → 利用者に選ばせる。控えが無い (初めて揃える保存先) 時は、保存先が空なら手元を書き、
    //   保存先にデータがあり L ありなら選ばせる。控えは保存先ごと (別の保存先の控えは使わない)

    // 端末に在る物の数 (イシュー#1166・設計書24 の N-3 の条件1)。「端末に在る」の判定と、保存するかを聞く箱の数はここだけから出す。
    //   books = 本の冊数 / shelves = 自分で作った本棚 (「すべての本」は数えない) / notes = ひとことか評価が入っている記録 /
    //   excluded = 除外した本の数 /
    //   noteKeys = notes の記録の数 (中身が空の記録も数える)
    _localCounts() {
        const u = this.userData || {};
        const notes = u.notes || {};
        return {
            books: (this.books || []).length,
            shelves: (u.bookshelves || []).filter(b => !b.isSpecial).length,
            notes: Object.values(notes).filter(n => n && ((typeof n.memo === 'string' && n.memo.trim() !== '') || Number(n.rating) > 0)).length,
            noteKeys: Object.keys(notes).length,
            excluded: ((u._storage && u._storage.exclusions) || []).length
        };
    }

    _localHasData() {
        const c = this._localCounts();
        return c.books > 0 || c.shelves > 0 || c.noteKeys > 0 || c.excluded > 0;
    }

    // 読んだ保存先に、本・自分で作った本棚・ひとことと評価のどれも無いか (初期化だけ済んだ保存先)。
    // Asayake アカウントでは、除外した本の番号だけが在る時も「在る」に数える (端末の物で黙って上書きしない・イシュー#1166)
    _loadedIsBlank(state) {
        if (this.syncMethod === 'hub' && ((state.exclusions && state.exclusions.excludedASINs) || []).length > 0) return false;
        return ((state.library && state.library.books) || []).length === 0
            && ((state.bookshelvesMeta && state.bookshelvesMeta.bookshelves) || []).every(b => b.slug === 'all')
            && Object.keys(state.notes || {}).length === 0;
    }

    // 初期化は済んでいるが中身の無い Asayake アカウントに、端末の物を入れるかを聞く時か (イシュー#1166)。
    // 端末に何か在り、端末の印がこのアカウントでない (無い・別) 時。空のアカウントと同じに扱い、箱で聞いてから入れる。
    // 印がこのアカウントの時 (ふだんの同期) と、GitHub・フォルダは聞かない
    _needsBlankAccountConfirm(state) {
        if (this.syncMethod !== 'hub' || !this.userData || !state || !state.allBookshelf) return false;
        if (SyncConfigManager.conflict()) return false;
        if (SyncConfigManager.destinationMark((this.syncConfig || {}).hub) === 'same') return false;
        return this._loadedIsBlank(state) && this._localHasData();
    }

    // 設定をアカウントの側だけで決める時 (イシュー#1166): 端末の物が別の人の物かもしれない時。端末の設定・並び順は1つも入れない。
    // accepted = 中身の無いアカウントに端末の物を入れると、箱で答えた
    _usesAccountSettingsOnly(accepted) {
        return this.syncMethod === 'hub' && SyncConfigManager.deviceIsAnotherPersons({ accepted });
    }

    // アカウントの設定だけで組んだ設定 (アカウントに無い項目は、初めて使う人の値)。端末ごとの好みの控えも同じ値に替える
    _accountSettings(state) {
        const settings = { ...this._firstSettings, ...this._commonSettings(state.privateSettings || {}) };
        const dev = {};
        DEVICE_SETTING_KEYS.forEach(k => { if (settings[k] !== undefined) dev[k] = settings[k]; });
        try { localStorage.setItem(DEVICE_SETTINGS_STORAGE_KEY, JSON.stringify(dev)); } catch (e) {}
        return settings;
    }

    // ===== 前の人の控え (記事の下書き・拡張が端末に置く本文・届いていない削除)。イシュー#1166 =====
    // 鍵の台帳と、よける・戻す仕組みは js/device-keys.js。ここは、いつ呼ぶかだけを決める。よけるのは Asayake アカウントに決まる時だけ
    _deviceClaim(accepted = false) {
        // 読込が通らないまま、このページで書いた記事の下書きは、今の人の物 (保存先を切り替える時は必ず読み直すので、前の人の分は混ざらない)
        const keep = [...this._artSessionDraftIds()].map((id) => this._artLocalDraftKey(id));
        return { to: this._syncBaseTarget(), mark: SyncConfigManager.deviceMark(), shelve: this.syncMethod === 'hub', accepted, keep };
    }

    /** 前の人の控えが、まだ端末の元の鍵に在るか (この間は、読んだり送ったりしない) */
    _deviceUnclaimed() { return DeviceKeys.unclaimed(this._deviceClaim()); }

    /** 保存先が決まった: その保存先の物を読み書きする前に、前の人の控えをよけ、この保存先の人の控えを戻す。
     *  偽を返したら、呼び手はその場で戻る (ページを読み直す)。よけられなかった時は、保存先を決めずに前の状態へ戻して知らせる */
    _claimDevice({ accepted = false } = {}) {
        if (SyncConfigManager.pageMoved()) return false;
        const claim = this._deviceClaim(accepted);
        if (this._pluginsLoadedOnce && DeviceKeys.unclaimed(claim)) {
            // 拡張が動いているページでは、拡張が前の人の本文を持っていて、よけた後に書き戻し得る。何もよけずに読み直し、拡張より先によける
            this._emptyInitDeclined = true;
            if (this.storage) this.storage.holdWrites('empty-unconfirmed');
            location.reload();
            return false;
        }
        if (DeviceKeys.claim(claim)) return true;
        if (this.storage) this.storage.holdWrites('empty-unconfirmed');
        this._declineSwitch('full');
        return false;
    }

    // 起動の後半を待たせる時: 選ぶ窓が出ていて、保存先がまだ決まっていない
    _startupTailWaits() {
        return !!this._loadConflictHold && (!!SyncConfigManager.pendingSwitch() || this._deviceUnclaimed());
    }

    _syncBaseTarget() {
        // 保存先を見分ける鍵は衝突中の印 (イシュー#616) と同じもの。ローカルは選んだフォルダの名前も足す
        const key = SyncConfigManager.destinationKey({ ...(this.syncConfig || {}), method: this.syncMethod });
        if (this.syncMethod === 'github' || this.syncMethod === 'hub') return key;
        return `${key}:${this.obsidianDirHandle ? this.obsidianDirHandle.name : ''}`;
    }

    _readSyncBase() {
        try {
            const b = JSON.parse(localStorage.getItem('virtualBookshelf_syncBase') || 'null');
            return b && b.target === this._syncBaseTarget() ? b : null;
        } catch (e) { return null; }
    }

    // 保存先の版は2つで見る (イシュー#612): library.json の exportDate と、版の印 (private/sync-stamp.json の stamp)。
    // exportDate は本の一覧が変わった時だけ進む。印は、書く物がある保存のたびに進む。どちらかが控えと違えば
    // 「保存先は変わった」と見る。exportDate も見続けるのは、印を書かない古い版のアプリの保存に気づくため
    _writeSyncBase(exportDate, stamp) {
        if (SyncConfigManager.pageMoved()) return; // 送っている間に替わった: 端末の印は新しい保存先の物 (イシュー#1166)
        try {
            // files: 手元が元にしている版の、ファイルごとの指紋 (イシュー#1223)。口を持つのはハブだけ (GitHub とフォルダは、保存の時に全部のファイルを照らす)
            const a = this.storage && this.storage.adapter;
            const files = a && typeof a.knownFileMap === 'function' ? a.knownFileMap() : null;
            localStorage.setItem('virtualBookshelf_syncBase', JSON.stringify({ target: this._syncBaseTarget(), exportDate: exportDate || null, stamp: stamp || null, ...(files ? { files } : {}) }));
        } catch (e) {}
    }

    // これから書く版を控える。保存の途中で閉じた・再読込した時、保存先に届いていた自分の書き込みを
    // 「他の端末の更新」と見誤らないため (門の E2E J4-1 で実測: メモを保存してすぐ再読込すると3択が出た)
    // merged = 相手の変更と合わせて書く時の、合わせの結果 { path: { local, merged } } (イシュー#1221)。相手が変えた所だけを一緒に控え、
    // 返事の前にページが閉じたら、次に開いた時に _resumeUnansweredMerge が手元へ入れる
    // entries = 送る物の並び。この保存が届いた後に保存先に在るはずの中身の指紋を、writing.files に残す (イシュー#1223)
    _noteSyncBaseWriting(exportDate, stamp, merged = null, entries = null) {
        if (SyncConfigManager.pageMoved()) return; // 端末の印は新しい保存先の物 (_writeSyncBase と同じ)
        const b = this._readSyncBase() || { target: this._syncBaseTarget(), exportDate: null, stamp: null };
        try {
            const writing = { exportDate: exportDate || null, stamp: stamp || null };
            const theirs = merged && this._theirPartOfMerge(merged);
            if (theirs) writing.merged = theirs;
            const a = entries && this.storage && this.storage.adapter;
            const files = a && typeof a.knownFileMap === 'function' ? a.knownFileMap(entries, merged) : null;
            if (files) writing.files = files;
            localStorage.setItem('virtualBookshelf_syncBase', JSON.stringify({ ...b, writing }));
        } catch (e) {
            if (!merged) return;
            // 合わせた事を控えられない (端末の容量が一杯など) 時は、保存は止めず、書きかけの印ごと外す。
            // 印だけを残すと、次に開いた時に「他の端末は変えていない」と見て、相手の変更を黙って消す。外せば、どちらを使うかを聞く
            console.warn('合わせた保存の控えを書けません:', e);
            delete b.writing;
            try { localStorage.setItem('virtualBookshelf_syncBase', JSON.stringify(b)); } catch (_) { localStorage.removeItem('virtualBookshelf_syncBase'); }
        }
    }

    // 合わせの結果を、送ろうとした中身と違う所 (＝相手の変更) だけに縮める。notes.json は本ごと、settings.json は項目ごと。
    // 形は同じなので、_applyMergedRemote へそのまま渡せる。違う所が無ければ null
    _theirPartOfMerge(merged) {
        const out = {};
        Object.entries(merged).forEach(([path, m]) => {
            const isNotes = path === 'private/notes.json';
            const [mine, all] = [m.local, m.merged].map((text) => { const d = JSON.parse(text); return isNotes ? (d.notes || {}) : d; });
            const keys = [...new Set([...Object.keys(mine), ...Object.keys(all)])].filter((k) => JSON.stringify(mine[k]) !== JSON.stringify(all[k]));
            if (keys.length === 0) return;
            const only = (d) => { const part = Object.fromEntries(keys.filter((k) => k in d).map((k) => [k, d[k]])); return JSON.stringify(isNotes ? { notes: part } : part); };
            out[path] = { local: only(mine), merged: only(all) };
        });
        return Object.keys(out).length > 0 ? out : null;
    }

    // 相手の変更と合わせた保存の返事を受け取る前に、前のページが閉じていた時の続き (イシュー#1221)。読み直して手元を採ると決まった時、
    // 手元を採る前に、返事を受け取れた時と同じ道 (_applyMergedRemote) で相手の変更を手元へ入れる。入れないと、次の保存が相手の変更を黙って消す。
    // 当てる値は控えから取る。読んだ保存先からは取らない (フォルダは1ファイルずつ書くので、途中で切れた時は自分の変更がまだ無いファイルがある)。
    // 当てるのは1回だけ＝読んだ版を控えて、書きかけの印を外す (残すと、次の読み直しでもう一度当たり、その後に打った字とぶつかる)
    _resumeUnansweredMerge(state) {
        const { writing } = this._readSyncBase() || {};
        if (!writing || !writing.merged || this._syncInProgress) return; // このページが送っている途中なら、その返事の側が当てる
        this._applyMergedRemote(writing.merged);
        this._writeSyncBase(state.library && state.library.exportDate, state.syncStamp);
    }

    // 手元を採る時、読んだ保存先の中身のうち、手元がまだ見ていない別の端末の変更に印を付ける (イシュー#1223・HubStorageAdapter.rebaseKnown)。
    // 付けないと、次の保存がそれを黙って消す。_resumeUnansweredMerge より前に呼ぶ (そちらが控えを書き直すため)。
    // 付けられなければ false＝呼び手は手元を採らず、どちらを使うかを聞く
    _markUnseenChanges(state) {
        const a = this.storage && this.storage.adapter;
        if (!a || typeof a.rebaseKnown !== 'function') return true;
        try {
            const b = this._readSyncBase() || {};
            const sent = (b.writing && b.writing.files) || null;
            a.rebaseKnown({ base: this._sameSyncVersion(b.writing, state) ? sent : b.files, also: sent });
            return true;
        } catch (e) {
            console.warn('手元が見ていない変更を調べられません:', e);
            return false;
        }
    }

    // 保存先の今の中身を見たことにする (保存先を採った時・手元で上書きすると選んだ時)。端末の控えを書く前に呼ぶ
    _acceptRemoteVersion() {
        const a = this.storage && this.storage.adapter;
        if (a && typeof a.acceptKnown === 'function') a.acceptKnown();
    }

    _hasUnseenChanges() {
        const a = this.storage && this.storage.adapter;
        return !!(a && typeof a.hasUnseen === 'function' && a.hasUnseen());
    }

    _memoComposing() { return [...document.querySelectorAll('.note-textarea, .art-fs-memo')].some((el) => el.memoComposing); }

    // 手元が見ていない変更を、保存が済んだ後に1回読み直して手元と画面に入れる (イシュー#1223)。失敗しても繰り返さない＝印は残るので、
    // 次の保存の後にもう一度読む。ひとことの欄で変換の途中は読まない (当て直すと変換が切れる)。終わればその字の保存が来る
    _showUnseenChanges() {
        if (this._hasUnseenChanges() && !this._memoComposing()) this._restartBootLoad();
    }

    // その読み直しを当てる直前: 打ったばかりの字 (保存の予約だけが在る) を先に手元へ書く。書けば未反映の変更になり、手元が残る。
    // 後から書くと、相手が同じ欄に書いた字を、次の保存が黙って消す
    _settleTypingBeforeReread() {
        document.querySelectorAll('.note-textarea[data-scope="all"][data-asin]').forEach((ta) => window.PendingSave.flush(`book-note:${ta.dataset.asin}::all`));
        if (typeof this._artSettlePendingMemos === 'function') this._artSettlePendingMemos();
        if (this._memoComposing()) this._markPendingLocal(); // 読み直しの間に変換が始まった: 今回は手元を採り、次の保存の後に読む
    }

    // 読んだ保存先の版が、控え (v = { exportDate, stamp }) と同じか
    _sameSyncVersion(v, state) {
        if (!v) return false;
        const remoteDate = (state.library && state.library.exportDate) || null;
        return (v.exportDate || null) === remoteDate && (v.stamp || null) === (state.syncStamp || null);
    }

    // 読み始めの控え (イシュー#940)。保存先を読む入口 (ハブ・GitHub・ローカル) は loadAll の直前にこれを取り、
    // _applyLoadedState(state, { ticket }) で当てる時に今と比べる (_decideLoadedState)。
    // okSeq: 保存の成功の通し番号 / target: 保存先 / readSeq: 読みの通し番号 (後から始めた読みが先に当たったか)
    _beginLoadRead() {
        this._loadReadSeq = (this._loadReadSeq || 0) + 1;
        const a = this.storage && this.storage.adapter;
        if (a && typeof a.keepBootTexts === 'function') a.keepBootTexts(); // 読むと端末の写しが今の版に替わる (イシュー#1223)
        return { okSeq: this._syncOkSeq || 0, target: this._syncBaseTarget(), readSeq: this._loadReadSeq };
    }

    /** @returns {'remote'|'local'|'ask'|'held'|'stale'} */
    _decideLoadedState(state, ticket) {
        const prior = this.userData;
        if (!prior) return 'remote';
        // 書き込みで衝突し、3択でまだ選んでいない (イシュー#616): 手元のまま、送らずに3択を出し直す
        if (SyncConfigManager.conflict()) return 'held';
        if (ticket) {
            // 読みの途中で保存先が替わった・後から始めた読みが先に当たった: 前の読みは当てない (イシュー#940 F3)
            if (ticket.target !== this._syncBaseTarget()) return 'stale';
            if (ticket.readSeq != null && ticket.readSeq < (this._loadAppliedSeq || 0)) return 'stale';
            // 読みの途中に保存が届いた: 読んだ中身は今の保存先より古い。未反映の印は保存の成功で消えているが、
            // 手元はその保存で保存先と揃っているので手元を採る (イシュー#940 F2)
            if ((this._syncOkSeq || 0) > (ticket.okSeq || 0)) return 'local';
        }
        let pending = false;
        try { pending = localStorage.getItem('virtualBookshelf_pendingSync') === '1'; } catch (e) {}
        const base = this._readSyncBase();
        const remoteDate = state.library && state.library.exportDate;
        // 保存先にあるのが自分の書きかけた版なら、手元を採る。相手の変更と合わせて書いた版の時は、その前に _resumeUnansweredMerge が相手の分を手元へ入れる (イシュー#1221)
        if (base && pending && remoteDate && this._sameSyncVersion(base.writing, state)) return 'local';
        // 1ファイルずつ書く保存先 (ローカル) で、library.json の後・版の印の前に切れた自分の書きかけ (イシュー#656)。
        // exportDate はこの端末が書く直前に作った時刻で他の端末とは重ならず、他の端末が書けば版の印も前の版から変わる
        if (base && pending && remoteDate && base.writing && (base.writing.exportDate || null) === remoteDate
            && (base.stamp || null) === (state.syncStamp || null)) return 'local';
        if (!base || !base.exportDate) {
            const localHasData = this._localHasData();
            const remoteEmpty = this._loadedIsBlank(state);
            if (remoteEmpty) return localHasData ? 'local' : 'remote';
            // 端末がどの保存先とも合わせた事が無い (印が無い) 時は、未反映の印を見ずに聞く。端末の物を、黙って保存先の中身に置き換えない。
            // Asayake アカウントはいつも (イシュー#1166・N-3 の (d1))。GitHub・フォルダは、保存先を変えた直後 (切り替えの控えが在る) だけ
            // (イシュー#1208)＝前から使っている人が開いただけでは聞かない。印が別の時は、下の式
            if ((this.syncMethod === 'hub' || SyncConfigManager.pendingSwitch()) && SyncConfigManager.destinationMark((this.syncConfig || {}).hub) === 'none') return localHasData ? 'ask' : 'remote';
            return (pending && localHasData) ? 'ask' : 'remote';
        }
        if (!pending) return 'remote';
        return remoteDate && this._sameSyncVersion(base, state) ? 'local' : 'ask';
    }

    // 手元を丸ごと採る。保存先からは、手元に持たない値 (除外した本の書誌・main.json・all の internalId) だけを受け取る
    // accountSettings: 設定・本の並び順・ホームの並びは、手元の物を採らずアカウントの物にする (_usesAccountSettingsOnly・イシュー#1166)
    _keepLocalOverLoaded(state, { accountSettings = false } = {}) {
        if (!this.userData._storage) this.userData._storage = {};
        const st = this.userData._storage;
        if (accountSettings) {
            this.userData.settings = this._accountSettings(state);
            this.userData.bookOrder = {};
            (this.userData.bookshelves || []).forEach(b => { if (b.isSpecial) b.books = (this.books || []).map(x => x.asin); this.userData.bookOrder[b.id] = b.books || []; });
            delete st.main;
        }
        // 手元を採るので、手元の除外した本の書誌は落とさない。保存先が空・保存先に書誌が無い時でも、続く書き出しの
        // library.json (除外を含む全書誌) に除外した本の書誌が入るようにする (イシュー#675)
        const loaded = (state.library && Array.isArray(state.library.books)) ? state.library.books : [];
        const excluded = new Set(Array.isArray(st.exclusions) ? st.exclusions : []);
        // 番号ごとに、先に在った一覧の物を採る。同じ一覧に同じ番号の別の本が在れば、どちらも残す (イシュー#1211)
        const have = new Set(loaded.map(b => b.asin));
        const kept = [st.excludedBooks, st.libraryBooks].flatMap(list => {
            const more = (Array.isArray(list) ? list : []).filter(b => b && excluded.has(b.asin) && !have.has(b.asin));
            more.forEach(b => have.add(b.asin));
            return more;
        });
        st.libraryBooks = [...loaded, ...kept];
        if (!st.allInternalId && state.allBookshelf) st.allInternalId = state.allBookshelf.internalId;
        // 手元に「すべての本」があればその id に揃え、無ければ作る (保存先の空の初期化の後でも引き出し等が本棚を見つける・イシュー#636)
        this._ensureAllShelf();
        if (!st.main && state.privateMain) st.main = state.privateMain;
        this._snapshotSyncedState();
        if (accountSettings) {
            // 端末の控えにも書く (書かないと、次に開いた時に前の人の設定が控えから戻る)
            try { localStorage.setItem('virtualBookshelf_userData', JSON.stringify({ ...this.userData, _storage: this._storageForDevice(st) })); } catch (e) { console.error('localStorage 保存失敗:', e); }
            this._applyReplacedSettings();
        }
        if (this._isSyncReady()) this._scheduleSync();
        else this._markPendingLocal();
        return true;
    }

    // 両方が変わった: 選ぶまでは手元を表示したまま、保存先へは書かない (syncToObsidianFolder の入口で止める)。
    // 印は端末に残さない＝次に開いた時は _decideLoadedState がもう一度 'ask' と判定して聞き直す
    _holdForLoadConflict(state) {
        this._loadConflictHold = state;
        // 保存先を切り替えた直後 (控えが在る) は、選ぶまでこの保存先へ何も送らない。起動の後半 (標準の拡張の補充など) も止める。
        // 下ろすのは、窓で「読み込む」「上書き」を選んだ時。選ばずに閉じたら、切り替える前へ戻して読み直す (イシュー#1166)
        if (this.storage && SyncConfigManager.pendingSwitch()) this.storage.holdWrites('load-conflict');
        if (this._syncDebounceTimer) { clearTimeout(this._syncDebounceTimer); this._syncDebounceTimer = null; }
        this._pendingSync = false;
        this._askLoadConflict();
    }

    async _askLoadConflict() {
        const state = this._loadConflictHold;
        if (!state || this._loadConflictAsking) return;
        this._loadConflictAsking = true;
        let choice;
        try { choice = await this._showLoadConflictDialog(this._syncLabel()); }
        finally { this._loadConflictAsking = false; }
        if (choice === 'export') {
            try { this.exportUnifiedData(); toast(CONFLICT_DIALOG.exported, { type: 'success' }); }
            catch (e) { toast(`書き出せませんでした（${e.message}）。`, { type: 'error' }); }
            return this._askLoadConflict();
        }
        if ((choice === 'remote' || choice === 'local') && !this._claimDevice()) return;
        if (choice === 'remote') {
            this._loadConflictHold = null;
            this._settleDestination({ release: true });
            // 止めていた表示を解く (保存先の内容を採ったので、保存先と揃っている・イシュー#639)
            this._clearSyncFailure();
            this.updateSyncStatus('synced', this._syncLabel());
            this._pendingSync = false;
            try { localStorage.removeItem('virtualBookshelf_pendingSync'); } catch (e) {}
            // 手元で消した本棚・長文メモの削除待ちは、次の保存の時に「いまある本棚・本のファイルは消さない」で外れる
            // (takeBookshelfFileDeletes の keepSlugs・takeBookMemoOps の keepPaths)
            this._applyLoadedState(state, { adoptRemote: true });
            this.applyFilters(); // 本棚を開いたまま選んだ時も、並ぶ本を保存先の物に替える (イシュー#1166)
            this.updateDisplay();
            this.updateStats();
            this.updateBookshelfSelector();
            this.renderBookshelfOverview();
            this._refreshOpenDetailMemo();
            this._runStartupTailIfPending();
            return;
        }
        if (choice === 'local') {
            // 起動の読込が途中で落ちて、先に読めた本棚の控えが残っている時がある (イシュー#1162)。捨てられなければ、何も書かずに選び直せるようにする
            this._loadConflictAsking = true;
            try { await this._forgetDeletedShelfFiles(); }
            catch (e) {
                console.warn('上書きの前の確かめに失敗:', e);
                toast(CONFLICT_DIALOG.overwriteFailed, { type: 'error' });
                this._loadConflictAsking = false;
                return this._askLoadConflict();
            }
            this._loadConflictAsking = false;
            this._loadConflictHold = null;
            this._settleDestination({ release: true });
            // 止めていた表示を解く。上書きが書けたかどうかは、この後の保存がふつうに知らせる (イシュー#639)
            this._clearSyncFailure();
            const accountSettings = this._usesAccountSettingsOnly(false); // 印を書き換える前に見る
            // 読んだ保存先を見たことにして、手元で上書きする
            this._acceptRemoteVersion();
            this._writeSyncBase(state.library && state.library.exportDate, state.syncStamp);
            this._keepLocalOverLoaded(state, { accountSettings });
            this._runStartupTailIfPending();
            return;
        }
        // 保存先を切り替えた直後 (控えが在る) に選ばずに閉じた: この保存先は使わない＝切り替える前に戻す (イシュー#1166)
        if (SyncConfigManager.pendingSwitch()) return this._declineSwitch();
        // 選ばずに閉じた: 手元の表示のまま保存先へは書かない。次に保存しようとした時 (1分は空ける)・次に開いた時に聞き直す。
        // 書いていないことは保存の失敗と同じ1か所で、状態バー・同期欄・記事エディタの注意帯に出し続ける (イシュー#639)
        this._loadConflictAskedAt = Date.now();
        this._onSyncFailed(window.SyncFailure.holdError('load-conflict'));
    }

    // 読込で両方が変わったと分かった時の選択 (イシュー#602)。選べるのは読み込む・上書き・書き出すの3つ
    _showLoadConflictDialog(source) {
        return this._showConflictChoiceDialog('load-conflict-dialog', source, ['remote', 'local', 'export']);
    }

    /** 両方が違う値にした所を、箱に出す字にする (イシュー#1197)。at = { path, conflicts } (止めたエラー。conflicts は StorageAdapter.mergeConflicts)。
     *  本が2冊以上なら、先頭の1冊だけ題と項目を言い、残りは冊数にする。分からなければ '' (行を出さない) */
    _conflictPlace(at) {
        const path = (at && at.path) || ''; // ハブがファイルを言わない時は null
        const conflicts = (at && at.conflicts) || [];
        const titleOf = (asin) => {
            const all = [...(this.books || []), ...((this.userData && this.userData._storage && this.userData._storage.libraryBooks) || [])];
            const book = all.find((b) => b.asin === asin);
            return book && book.title ? `「${book.title}」` : 'タイトルの分からない本';
        };
        const asins = [...new Set(conflicts.map((c) => c.asin).filter(Boolean))];
        if (asins.length) {
            const fields = conflicts.filter((c) => c.asin === asins[0]).map((c) => c.field);
            const names = [...new Set(Object.keys(CONFLICT_NOTE_FIELDS).filter((f) => fields.includes(f)).map((f) => CONFLICT_NOTE_FIELDS[f]))]; // 並びは表の順
            return `${titleOf(asins[0])}${names.length ? `の${names.join('・')}` : ''}${asins.length > 1 ? `、ほか${asins.length - 1}冊` : ''}`;
        }
        const memo = path.match(/^private\/books\/(.+?)__/);
        if (memo) return `${titleOf(memo[1])}の読書ノート`;
        const shelf = path.match(/^private\/bookshelves\/(.+)\.json$/);
        if (shelf) {
            const found = this.bookshelfManager && this.bookshelfManager.getBySlug(shelf[1]);
            return found && found.name ? `本棚「${found.name}」` : '本棚';
        }
        return CONFLICT_FILES[path] || '';
    }

    // 衝突の選択ダイアログを組む (イシュー#635)。題・本文・ボタン・並び・最初のフォーカスは CONFLICT_DIALOG の1つから出す。
    // id はどの場面で出たか (#load-conflict-dialog＝読込時 / #sync-conflict-dialog＝書き込み時 / #memo-conflict-dialog＝長文メモの保存)。choices は出す選択肢の value。
    // 選んだ value か、選ばずに閉じた時 (Esc・枠外クリック) は 'cancel' で解決する
    // place は両方が違う値にした所 (「「題」のひとこと」など)。無ければ、その行を出さない
    _showConflictChoiceDialog(id, source, choices, place = '') {
        const def = CONFLICT_DIALOG;
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'cfm-overlay';
            const box = document.createElement('div');
            box.className = 'cfm-box conflict-dialog';
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-modal', 'true');
            box.id = id;
            box.innerHTML = `
                <div class="cfm-title"></div>
                ${place ? '<div class="cfm-place"></div>' : ''}
                <div class="cfm-message"></div>
                <div class="cfm-actions"></div>`;
            box.querySelector('.cfm-title').textContent = def.title;
            if (place) box.querySelector('.cfm-place').textContent = def.place(place);
            // 読書ノートの箱は、その本の読書ノートだけが消える
            box.querySelector('.cfm-message').textContent = place && id !== 'memo-conflict-dialog' ? def.messageWide : def.message(source);
            let ov = null;
            const done = (r) => { document.removeEventListener('keydown', onKey, true); if (ov) ov.close(r === 'cancel' ? 'cancel' : 'button'); overlay.remove(); resolve(r); };
            const onKey = (e) => { if (window.Surface.isEsc(e)) { e.stopPropagation(); done('cancel'); } };
            const actions = box.querySelector('.cfm-actions');
            let first = null;
            for (const c of def.choices) {
                if (!choices.includes(c.value)) continue;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `btn ${c.variant} ${c.cls}`;
                btn.textContent = c.label;
                btn.addEventListener('click', () => done(c.value));
                actions.appendChild(btn);
                if (c.value === def.first) first = btn;
            }
            overlay.addEventListener('click', (e) => { if (window.Surface.isBackdrop(e, overlay)) done('cancel'); });
            document.addEventListener('keydown', onKey, true);
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            // 重なり管理役 (イシュー#367): ダイアログ帯・小 (sm)。履歴には積まない (D04)
            if (window.overlays) ov = window.overlays.open(overlay, { id, kind: 'dialog', size: 'sm', hist: false, showClass: null, sizeTarget: box });
            if (first) first.focus();
        });
    }

    /** 同期方式に応じて「書き込み可能か」を返す (LocalFS=handle 有り / GitHub・ハブ=adapter 接続済み) */
    _isSyncReady() {
        // 空の保存先の確認で「キャンセル」を選んだ後、読み直すまでの間は「つながっていない」と同じ扱い (イシュー#1150)
        if (this._emptyInitDeclined) return false;
        if (this.syncMethod === 'github' || this.syncMethod === 'hub') {
            return this.storage && this.storage.adapter && this.storage.adapter.isConnected && this.storage.adapter.isConnected();
        }
        return !!this.obsidianDirHandle;
    }

    // 保存先を使うかの問い (ハブ・GitHub の空の確認、切り替えた直後の選ぶ窓) を断った時の、ただ1つの口 (イシュー#1150・#1166)。
    // その保存先は使わない＝切り替える前の保存先 (控えが無ければ未設定) に戻して読み直す。書き込みの止め (holdWrites) は下ろさない。
    // 断った事は、読み直した後の知らせで伝える (_showDestinationNotice)。notice は、断った以外の理由で戻す時の知らせ
    async _declineSwitch(notice) {
        this._emptyInitDeclined = true;
        // フォルダへ変える途中だった: 先に前のフォルダの口へ戻す (イシュー#1208)。戻した後に閉じても、次に開いた時にここへ来る (initObsidianSync)
        if ((SyncConfigManager.pendingSwitch() || {}).folder) {
            try { await revertDirHandle(); } catch (e) { console.error('前のフォルダの口に戻せませんでした:', e); }
        }
        SyncConfigManager.revertPendingSwitch();
        try { sessionStorage.setItem('bookshelf_destNotice', JSON.stringify({ kind: notice || (SyncConfigManager.isConfigured() ? 'kept' : 'unset'), at: Date.now() })); } catch (e) {}
        location.reload();
    }

    // 断った後の知らせを、起動の終わりに1回だけ出す (60秒より前の物は出さない・読んだら消す・イシュー#1166)
    _showDestinationNotice() {
        if (this._sendDraftsAtStartupEnd && !this._initLoadFailed && !this._loadAuthError) {
            this._sendDraftsAtStartupEnd = false;
            this._artSendLeftDrafts().catch((e) => console.warn('記事の下書きを送れませんでした:', e));
        }
        let n = null;
        try {
            n = JSON.parse(sessionStorage.getItem('bookshelf_destNotice') || 'null');
            sessionStorage.removeItem('bookshelf_destNotice');
        } catch (e) { n = null; }
        if (!n || !(Date.now() - n.at < 60000)) return;
        if (n.kind === 'login') { // 開く前に切れていた人がログインし直して、読み直した後 (イシュー#1208)
            toast(this._loginNotice(), { type: 'success' });
            if (!this._initLoadFailed && !this._loadAuthError) this._resumeAfterLogin();
            return;
        }
        const text = SyncConfigManager.destinationNotice(n.kind);
        if (text) toast(text, { type: ['full', 'unreadable'].includes(n.kind) ? 'warn' : 'info' });
    }

    // 新しい保存先に決まった (読込が通った・窓で選んだ)。控えを消し、知らせを1つ出す (イシュー#1166・［変更を適用］から決まった時は #1208)
    _settleDestination({ release = false } = {}) {
        if (release && this.storage) this.storage.releaseWrites();
        if ((SyncConfigManager.pendingSwitch() || {}).folder) dropPrevDirHandle().catch((e) => console.warn('前のフォルダの口の控えを消せませんでした:', e));
        const via = SyncConfigManager.settlePendingSwitch() || this._settledVia || null;
        this._settledVia = null;
        // 前の人が戻った (間に別の人が入った・ログアウトした)。起動の終わりに、端末に残った記事の下書きを送る (イシュー#1208)
        if (via === 'login-restore') this._sendDraftsAtStartupEnd = true;
        const text = SyncConfigManager.destinationNoticeForVia(via);
        if (text) toast(text, { type: 'success' });
    }

    // 起動の読込 (保存先の判定→空なら確認して initEmpty→loadAll→適用→描画) の間に立てる印 (イシュー#643)。
    // 立っている間、保存 (syncToObsidianFolder) は入口で待つ。待たずに進むと、初期化の途中の保存先を「空」と見て
    // 2回目の initEmpty を呼ぶ (「すべての本」の id を作り直す)。返す関数で下ろす＝呼ぶ側は成功・中断・例外の
    // どれでも finally から呼ぶ (待ちが宙づりにならない)。起動の読込を足す時は、ここを通す
    _beginBootLoad() {
        let end;
        const p = new Promise((resolve) => { end = resolve; });
        if (!this._bootLoads) this._bootLoads = new Set();
        this._bootLoads.add(p);
        return () => { this._bootLoads.delete(p); end(); };
    }

    _isRemoteSync() {
        return this.syncMethod === 'hub' || this.syncMethod === 'github';
    }

    // 保存の口で書かずに止めた時に、起動の読込をやり直す (イシュー#1166)。やり直しは、1回の止めにつき1回だけ。起動の読込が走っている間
    // (箱が出ている間を含む) は始めない＝保存と読込が互いをやり直し合わない
    _restartBootLoad() {
        if (this._bootRecheck) return;
        this._bootRecheck = true;
        setTimeout(() => {
            if (this._bootLoads && this._bootLoads.size > 0) { this._bootRecheck = false; return; }
            this.initSync().catch((e) => console.error('initSync (保存を止めた後の読み直し):', e)).finally(() => { this._bootRecheck = false; });
        }, 0);
    }

    // 今の保存先からの読込が通った。ここを通るまで、ハブと GitHub へは保存しない (syncToObsidianFolder・イシュー#1166)
    _markLoaded() {
        this._loadedDestination = this._syncBaseTarget();
        this._loadAuthError = null;
        // 読めていない・空だったために止めていた知らせは役目を終えた (この後の保存は、読込の場合分けが予約している)
        if (this._syncFail && ['unread', 'empty-unconfirmed'].includes(this._syncFail.kind)) this._clearSyncFailure();
    }

    async _waitBootLoads() {
        while (this._bootLoads && this._bootLoads.size > 0) await Promise.all([...this._bootLoads]);
    }

    /**
     * Obsidian 同期をスケジュール（debounce）
     */
    _scheduleSync() {
        this._pendingSync = true;
        // 未同期のローカル編集があることを永続化（リロード/crash を跨いで残す）。
        // 同期が成功するまで消さない → 次回読込時にローカル優先で復元できる。
        try { localStorage.setItem('virtualBookshelf_pendingSync', '1'); } catch (e) {}
        if (this._syncDebounceTimer) clearTimeout(this._syncDebounceTimer);
        const delay = this._syncDebounceMs || 800;
        this._syncDebounceTimer = setTimeout(() => {
            this._syncDebounceTimer = null;
            this._runPendingSync();
        }, delay);
    }

    async _runPendingSync() {
        if (this._syncInProgress) {
            // 既に進行中。完了後にもう一度走らせるため pending を残す
            this._pendingSync = true;
            return;
        }
        if (!this._pendingSync) return;
        this._pendingSync = false;
        if (SyncConfigManager.pageMoved()) { this._lastSyncOk = false; return; } // 知らせは pageMoved が出す (イシュー#1166)
        this._syncInProgress = true;
        try {
            await this._ensureFreshGitHubToken();
            await this._syncWithAuthRetry();
            // 保存成功 → 失敗の表示と自動の再試行を解く (イシュー#603)
            this._clearSyncFailure();
        } catch (e) {
            // 書くのを止めている間 (SyncHoldError・イシュー#639) は決めた動きなので、エラーとして記録しない
            if (!(e && e.name === 'SyncHoldError')) console.error('Obsidian同期エラー:', e);
            // 保存の失敗はここ1か所で状態を立てる (イシュー#603)
            this._onSyncFailed(e);
        } finally {
            this._syncInProgress = false;
            // 進行中に再要求されていれば再度実行
            if (this._pendingSync) {
                this._scheduleSync();
            } else if (this._lastSyncOk && !SyncConfigManager.pageMoved()) {
                // 同期が成功し、保留も無くなったので未同期フラグを解除
                try { localStorage.removeItem('virtualBookshelf_pendingSync'); } catch (e) {}
                this._showUnseenChanges();
            }
            // 保存中に「電波が戻った・タブに戻った」が来ていたら、ここで1回だけ送り直す (イシュー#617)。
            // 今の保存が失敗で終わり、次の予約 (上の _scheduleSync) も無い時だけ = 二重には送らない
            if (this._recoveryKickQueued) {
                this._recoveryKickQueued = false;
                if (this._syncFail && this._syncFail.retryable && !this._pendingSync) this._retrySyncNow();
            }
            this._renderShelfSaveState(); // 本棚管理の頭の「保存中…」を「保存済み」へ (イシュー#1114)
            if (typeof this._renderDetailNoteState === 'function') this._renderDetailNoteState(); // 本の詳細のひとことの状態 (イシュー#1204)
        }
    }

    /**
     * 同期完了まで待つ。debounce タイマーをキャンセルして即実行。
     * 公開エクスポート前など「ファイルに反映済みを保証したい」場面で呼ぶ。
     */
    async flushSync() {
        if (this._syncDebounceTimer) {
            clearTimeout(this._syncDebounceTimer);
            this._syncDebounceTimer = null;
        }
        if (this._pendingSync || this._syncInProgress) {
            // pending を確実に処理してから完了待ち
            await this._runPendingSync();
            // 進行中だった場合、終わるまで待つ
            while (this._syncInProgress) {
                await new Promise(r => setTimeout(r, 50));
            }
            if (this._pendingSync) {
                await this._runPendingSync();
            }
        }
    }

    // --- Sync method dispatching (LocalFS / GitHub / ...) ---

    async initSync() {
        if (this.syncMethod === 'github') {
            await this.initGitHubSync();
        } else if (this.syncMethod === 'hub') {
            await this.initCloudSync('hub');
        } else {
            await this.initObsidianSync();
        }
    }

    // クラウド同期の初期化 (GitHub と同型: loadAll → 適用、空なら initEmpty)。現状は Asayake ハブ専用。
    // 読込の間は保存を待たせる (_beginBootLoad・イシュー#643)
    async initCloudSync(method) {
        const endBootLoad = this._beginBootLoad();
        try {
            return await this._initCloudSyncLoad(method);
        } finally {
            endBootLoad();
        }
    }

    async _initCloudSyncLoad(method) {
        let accepted = false; // 空か中身の無いアカウントに、端末の物を入れると箱で答えた
        let answered = false; // 端末の物をこのアカウントに入れるかを、この読込の中で既に聞いた (聞き直さない)
        // 読込を始めた時に端末に何も無かった。その後に在る物は、この人が読込の間 (空のアカウントの初期化の間を含む) に
        // 足した物なので、入れるかを聞かない。聞くと、自分で足したばかりの本で起動が止まる (イシュー#1166)
        const startedEmpty = !!this.userData && !this._localHasData();
        const adapter = this.storage.adapter;
        if (!(adapter instanceof HubStorageAdapter)) {
            console.warn(`initCloudSync(${method}): adapter type mismatch`);
            return;
        }
        const label = 'Asayake アカウント';
        this._clearInitLoadFailed(); // 読み込みをやり直すたびに印を下ろす (失敗したら立て直す・イシュー#617)
        this.updateSyncStatus('loading', label);
        try {
            let format = await this.storage.detectFormat();
            if (format === 'empty') {
                // 別端末からの再ログイン直後などにハブが空に見えても、無確認で初期化しない
                // (GitHub と対称。誤って既存アカウントを空データで上書きする事故を防ぐ)。
                // イシュー#519: confirmDialog は overlay-manager のダイアログ帯 (--ov-z-dialog) に
                // 載るため、起動中のローディング表示より常に前面に出る (z-index実測・docs/char/boot-flow.md §2)。
                // 確認を待つ間と初期化の間は、同期欄を「読み込み中」のままにする (失敗の表示を確認の前に出すと、
                // 読込が終わるまで「保存できませんでした」が残る・イシュー#648)
                // イシュー#1166 (設計書24 の N-3): 端末に何も無ければ、聞かずに始める (入る物が無い)。端末に在る時は、
                // 在る物の数を書いた箱で聞く。ログインの時の箱で「保存する」を選んだ直後 (控えの confirmed) は、聞き直さない
                const pending = SyncConfigManager.pendingSwitch();
                answered = this._localHasData();
                if (this._localHasData() && !(pending && pending.confirmed)) {
                    this.storage.holdWrites('empty-unconfirmed'); // 返事が出るまで何も送らない (イシュー#1150)
                    const hub = SyncConfigManager.load().hub || {};
                    const ok = await window.confirmDialog(SyncConfigManager.destinationPrompt({
                        counts: this._localCounts(), mark: SyncConfigManager.destinationMark(hub),
                        otherIsAccount: SyncConfigManager.markIsAccount(), email: hub.email
                    }));
                    if (!ok) return this._declineSwitch();
                    accepted = true;
                    // 箱が出ている間に、ほかの端末がこのアカウントへ入れていないかを読み直す。空でなければ作り直さず、読込の場合分けへ進む (イシュー#1166)
                    format = await this.storage.detectFormat();
                    this.storage.releaseWrites();
                }
            }
            if (format === 'empty') {
                if (!this._claimDevice({ accepted })) return; // よけられない時に、アカウントを作る前に戻れるようにする
                this._settledVia = SyncConfigManager.settlePendingSwitch();
                await this.storage.initEmpty();
            } else {
                answered = false; // 聞いたのは空のアカウントの時の事
                this.storage.releaseWrites(); // 空でないと分かった (前の確認が例外で抜けて、止めたままの時・イシュー#1150)
                if (format === 'pre-notes-split') await this.storage.migrateNotesSplit();
                else if (format === 'legacy') await this.storage.migrateFromLegacy();
            }
            let ticket = this._beginLoadRead();
            let state = await this.storage.loadAll();
            // 初期化だけ済んで中身の無いアカウントに、端末の物を黙って入れない。空のアカウントと同じ箱で聞く (イシュー#1166)。
            // 進んだ時は、アカウントに在るファイルを消さず、端末の物をふだんの保存の道で足す (初期化はやり直さない)
            if (!answered && !startedEmpty && this._needsBlankAccountConfirm(state)) {
                this.storage.holdWrites('empty-unconfirmed');
                const hub = SyncConfigManager.load().hub || {};
                const ok = await window.confirmDialog(SyncConfigManager.destinationPrompt({
                    counts: this._localCounts(), mark: SyncConfigManager.destinationMark(hub),
                    otherIsAccount: SyncConfigManager.markIsAccount(), email: hub.email
                }));
                if (!ok) return this._declineSwitch();
                accepted = true;
                // 箱が出ている間に、ほかの端末が入れた物を読み落とさない (イシュー#1166)
                ticket = this._beginLoadRead();
                state = await this.storage.loadAll();
                this.storage.releaseWrites();
            }
            const fpBefore = this._renderFingerprint();
            const loaded = this._applyLoadedState(state, { ticket, accepted });
            // 前の保存先の読み・追い越された読み (イシュー#940): 当てていない。表示と同期欄は今の読みに任せる
            if (loaded === 'stale') return;
            this._markLoaded();
            // イシュー#359 段階①: 同期先の内容が手元と同じなら一覧を作り直さない (800冊で約350ms・裏で走ると
            // スクロール位置や操作中の状態が飛ぶ)。変わった時は従来どおり全件 (差分描画は段階④)。
            if (loaded && fpBefore !== this._renderFingerprint()) {
                this.updateDisplay();
                this.updateStats();
                this.updateBookshelfSelector();
                this.renderBookshelfOverview();
                this._refreshOpenDetailMemo();
            }
            this.updateSyncStatus('synced', label);
            // 読込が通った＝この保存先に決まった (イシュー#1150)。選ぶ窓で止めている間は、まだ決まっていない (イシュー#1166)
            if (!this._loadConflictHold) this._settleDestination();
            // 起動で後半 (移行・プラグイン) を飛ばしていたら、読込が通ったここで1回流す (電波が戻った時・状態バーと同期欄の「再試行」・イシュー#677)
            this._runStartupTailIfPending();
            // ハブは保存のたびに usedBytes が変わる → 読込後に使用量バーを更新
            if (method === 'hub') this._refreshHubUsage().catch(() => {});
        } catch (e) {
            console.error(`initCloudSync(${method}):`, e);
            // 途中まで読めたファイルは、adapter の控えだけが今の版に替わっている。手元はまだ見ていない (イシュー#1223)
            if (this._loadedDestination === this._syncBaseTarget()) this._markUnseenChanges({});
            const isAuthErr = (e && e.name === 'HubAuthError');
            this._loadAuthError = isAuthErr ? e : null; // 読めていない間の保存の失敗は、ログイン切れの文で出す (イシュー#1166)
            // 同期欄にも状態バーと同じ文を出す (渡さないと保存の失敗の「保存できませんでした」になる)。
            // 「（要再接続）」は認証切れの時だけ。通信の失敗は電波が戻れば読み直す (_markInitLoadFailed・イシュー#653)
            if (isAuthErr) {
                // 保存の時に切れたのと同じ文とボタン (イシュー#1208)
                this._syncError = true;
                this._syncFail = { ...window.SyncFailure.classify(e, method), count: 1, phase: 'final' };
                this._syncErrorMsg = this._syncFail.message;
                this.updateSyncStatus('reconnect', label, this._syncErrorMsg);
                this._updateStatusBar();
                return;
            }
            // 通信の失敗: 文は SyncFailure の1か所で決め、状態バーの読込の失敗の行と同期欄に同じ文と「再試行」を出す (イシュー#666)。
            // 電波が戻った時・タブに戻った時にも読み直す (イシュー#617)
            this._markInitLoadFailed(window.SyncFailure.loadFailure(method));
            this.updateSyncStatus('failed', label, this._initLoadFailed.message);
            this._updateStatusBar();
        }
    }

    /**
     * GitHub の access_token が失効間近 (10 分前) なら refresh して差し替える。
     * - 同時実行ガード: 進行中の refresh があれば同じ Promise を待つ (二重 refresh 防止。
     *   refresh_token はローテーションするため、二重実行は片方を失効させる)
     * - 後方互換: 旧接続 (refreshToken なし) は refresh せず true を返し、
     *   401 時の再接続誘導に委ねる
     * @param {object} [options]
     * @param {boolean} [options.force] 期限に関わらず refresh する (401 フォールバック用)
     * @returns {Promise<boolean>} false = refresh を試みて失敗 (再接続が必要)
     */
    async _ensureFreshGitHubToken({ force = false, forPublish = false } = {}) {
        // 公開先=GitHub のとき (forPublish) は同期方式が github 以外でもトークンを更新する
        if (this.syncMethod !== 'github' && !forPublish) return true;
        if (this._tokenRefreshPromise) return this._tokenRefreshPromise;
        const gh = (SyncConfigManager.load().github) || {};
        if (!gh.refreshToken) return !force; // 旧接続: refresh 不可。force 時は失敗扱い
        const needsRefresh = force
            || (gh.tokenExpiresAt && Date.now() > gh.tokenExpiresAt - 10 * 60 * 1000);
        if (!needsRefresh) return true;
        this._tokenRefreshPromise = (async () => {
            try {
                const r = await GitHubDeviceAuth.refreshAccessToken(gh.refreshToken);
                const merged = SyncConfigManager.load();
                merged.github = {
                    ...(merged.github || {}),
                    token: r.token,
                    refreshToken: r.refreshToken,
                    tokenExpiresAt: r.tokenExpiresAt,
                    refreshTokenExpiresAt: r.refreshTokenExpiresAt
                };
                SyncConfigManager.save(merged);
                this.syncConfig = merged;
                const adapter = this.storage && this.storage.adapter;
                if (adapter instanceof GitHubAdapter) adapter.setToken(r.token);
                console.info('GitHub token refreshed');
                return true;
            } catch (e) {
                console.error('GitHub token refresh failed:', e.message);
                this._syncError = true;
                this._syncErrorMsg = 'GitHub の認証が切れました。設定から再接続してください。';
                this._updateStatusBar();
                return false;
            } finally {
                this._tokenRefreshPromise = null;
            }
        })();
        return this._tokenRefreshPromise;
    }

    /**
     * 同期を実行し、401 (トークン失効) なら refresh を 1 回だけ試してリトライする。
     */
    async _syncWithAuthRetry() {
        try {
            await this.syncToObsidianFolder();
        } catch (e) {
            if (this.syncMethod === 'github' && e instanceof GitHubAuthError) {
                const refreshed = await this._ensureFreshGitHubToken({ force: true });
                if (refreshed) {
                    await this.syncToObsidianFolder(); // リトライは 1 回だけ (無限リトライ禁止)
                    return;
                }
            }
            throw e;
        }
    }

    // 読込の間は保存を待たせる (_beginBootLoad・イシュー#643)
    async initGitHubSync() {
        const endBootLoad = this._beginBootLoad();
        try {
            return await this._initGitHubSyncLoad();
        } finally {
            endBootLoad();
        }
    }

    async _initGitHubSyncLoad() {
        const adapter = this.storage.adapter;
        if (!(adapter instanceof GitHubAdapter)) {
            console.warn('initGitHubSync: storage adapter is not GitHubAdapter');
            return;
        }
        await this._ensureFreshGitHubToken();
        const label = `${adapter.owner}/${adapter.repo}@${adapter.branch}`;
        this._clearInitLoadFailed(); // 読み込みをやり直すたびに印を下ろす (失敗したら立て直す・イシュー#617)
        this.updateSyncStatus('loading', label);
        try {
            let format = await this.storage.detectFormat();
            if (format === 'empty') {
                // イシュー#519: confirmDialog は overlay-manager のダイアログ帯 (--ov-z-dialog) に
                // 載るため、起動中のローディング表示より常に前面に出る (z-index実測・docs/char/boot-flow.md §2)。
                // 確認を待つ間の同期欄・書き込みの止め・キャンセルの後は、ハブと同じ (イシュー#648・#1150)。
                // 箱の字もハブと同じ形。端末に何も無ければ、入る物が無いので聞かない (イシュー#1208)
                if (this._localHasData()) {
                    this.storage.holdWrites('empty-unconfirmed');
                    const ok = await window.confirmDialog(SyncConfigManager.destinationPrompt({ counts: this._localCounts(),
                        place: { name: 'GitHub ', full: `GitHub（${adapter.owner}/${adapter.repo}）`, unset: SyncConfigManager.revertsToUnset() } }));
                    if (!ok) return this._declineSwitch();
                    format = await this.storage.detectFormat(); // 確認の間に入った物を作り直さない (ハブと同じ・イシュー#1166)
                }
                this.storage.releaseWrites();
            }
            if (format === 'empty') {
                this._settledVia = SyncConfigManager.settlePendingSwitch();
                await this.storage.initEmpty();
            } else {
                this.storage.releaseWrites(); // 空でないと分かった (ハブと同じ・イシュー#1150)
                if (format === 'pre-notes-split') await this.storage.migrateNotesSplit();
                else if (format === 'legacy') await this.storage.migrateFromLegacy();
            }
            const ticket = this._beginLoadRead();
            const state = await this.storage.loadAll();
            const fpBefore = this._renderFingerprint();
            const loaded = this._applyLoadedState(state, { ticket });
            // 前の保存先の読み・追い越された読み (イシュー#940): 当てていない。表示と同期欄は今の読みに任せる
            if (loaded === 'stale') return;
            this._markLoaded();
            // イシュー#359 段階①: 同期先の内容が手元と同じなら一覧を作り直さない (800冊で約350ms・裏で走ると
            // スクロール位置や操作中の状態が飛ぶ)。変わった時は従来どおり全件 (差分描画は段階④)。
            if (loaded && fpBefore !== this._renderFingerprint()) {
                this.updateDisplay();
                this.updateStats();
                this.updateBookshelfSelector();
                this.renderBookshelfOverview();
                this._refreshOpenDetailMemo();
            }
            this.updateSyncStatus('synced', label);
            // 読込が通った＝この保存先に決まった (イシュー#1150)。選ぶ窓で止めている間は、まだ決まっていない (イシュー#1166)
            if (!this._loadConflictHold) this._settleDestination();
            // 起動で後半 (移行・プラグイン) を飛ばしていたら、読込が通ったここで1回流す (電波が戻った時・状態バーと同期欄の「再試行」・イシュー#677)
            this._runStartupTailIfPending();
        } catch (e) {
            console.error('initGitHubSync:', e);
            // 同期欄にも toast と同じ読込の失敗の文を出す (渡さないと保存の失敗の「保存できませんでした」になる)。
            // 「（要再接続）」は認証切れの時だけ。通信の失敗は電波が戻れば読み直す (下の _markInitLoadFailed・イシュー#653)
            const authErr = e instanceof GitHubAuthError;
            this._loadAuthError = authErr ? e : null; // ハブと同じ (イシュー#1166)
            if (authErr) {
                const authMsg = 'GitHub に接続できませんでした。\n「切断」してから、もう一度「GitHub に接続」を押してください。';
                this.updateSyncStatus('reconnect', label, authMsg.replace('\n', ''));
                toast(authMsg);
                return;
            }
            // 通信の失敗: ハブと同じく、SyncFailure の文と「再試行」を状態バーの行と同期欄に出す (toast はやめた・イシュー#666)。
            // 失敗しても画面は直前の手元データのまま (起動2段化・C-277) なので、文に「この端末の内容を表示しています」を含める (#391 E案)。
            // 電波が戻った時・タブに戻った時にも読み直す (イシュー#617)
            this._markInitLoadFailed(window.SyncFailure.loadFailure('github'));
            this.updateSyncStatus('failed', label, this._initLoadFailed.message);
            this._updateStatusBar();
        }
    }

    // 管理者: 対象アカウント (メール指定) のプランを Stripe を経由せず切替える (ADR-038)。
    // 自分が管理者のときだけ UI が出る。サーバ側でも ADMIN_EMAILS で再検証される。
    async _adminSetPlan(plan, reset = false) {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!(hub.key && hub.apiBase)) { toast('先にログインしてください。', { type: 'warn' }); return; }
        const input = document.getElementById('account-admin-email');
        const email = (input && input.value || '').trim();
        if (!email) { toast('対象のメールアドレスを入力してください。', { type: 'warn' }); return; }
        const result = document.getElementById('account-admin-result');
        const btns = ['account-admin-plus', 'account-admin-free', 'account-admin-reset'].map(id => document.getElementById(id));
        btns.forEach(b => { if (b) b.disabled = true; });
        try {
            const res = await fetch(`${hub.apiBase}/admin/plan`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${hub.key}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, plan, resetBilling: reset })
            });
            if (!res.ok) { let d = ''; try { d = (await res.text()).slice(0, 200); } catch (_) {} throw new Error(`${res.status}${d ? ': ' + d : ''}`); }
            const data = await res.json();
            const done = data.reset ? `${data.email} の Stripe の連携を解除し、無料に変更しました。` : `${data.email} を ${data.plan === 'plus' ? 'Plus' : '無料'} に変更しました。`;
            if (result) { result.textContent = done; result.hidden = false; }
            toast(done, { type: 'success' });
            // 自分自身を切替えた場合は表示も更新
            if (email.toLowerCase() === String(hub.email || '').toLowerCase()) this._refreshHubUsage({ notify: false });
        } catch (e) {
            if (result) { result.textContent = `プランを変更できませんでした（${e.message}）。`; result.hidden = false; }
            toast(`プランを変更できませんでした（${e.message}）。`, { type: 'error' });
        } finally {
            btns.forEach(b => { if (b) b.disabled = false; });
        }
    }

    // --- Obsidian Folder Sync methods ---

    // ローカルのフォルダが決まった (フォルダを選んだ・起動時に保存済みのフォルダが見つかった) ことを、
    // 保存先の設定 (bookshelf_sync) に記録する。ハブ・GitHub はつないだ時に method を保存しているが、
    // ローカルはここを通るまで記録されず、案内と設定の表示が「未設定」のままになっていた (イシュー#592)。
    // 保存先をまだ決めていない時 (isConfigured() が false) だけ書く = 保存済みの method が hub/github の人
    // (ログインが切れてローカルへ一時的に寄せている人を含む) は決めた扱いなので決して上書きしない。
    // ハブへのログイン・公開先の選択などで method:'local' のキーだけが作られた人 (決めた印なし) にも、
    // フォルダがあればここで印を立てる (印の無い既存データの移行もこの1か所だけ・イシュー#596)。
    // 案内の手順1は直後の再描画で計算し直される。
    _recordLocalSyncChoice() {
        if (this.syncMethod !== 'local' || SyncConfigManager.isConfigured()) return;
        SyncConfigManager.setMethod('local');
        this.syncConfig = SyncConfigManager.load();
        // 設定の保存先セレクトは起動時に一度だけ決まるので、記録した後に表示を合わせ直す
        this._applySyncMethodView();
    }

    // 端末に残った、前に使ったフォルダの口を、選び直さずに使ってよいか (イシュー#1208)。フォルダを保存先に決めている人は使う。
    // 決めていない人 (ログアウトした・別の人で入り直した) は、端末の物がそのフォルダの物か、どこにも合わせた印が無い時だけ
    // 使う。アカウントや GitHub の物を持つ人で使うと、黙ってフォルダが保存先になり、その中身がフォルダに書かれる。口は消さない
    _mayUseStoredFolder(handle) {
        if (SyncConfigManager.isConfigured() && SyncConfigManager.load().method === 'local') return true;
        const mark = SyncConfigManager.deviceMark();
        return mark === null || mark === `local:${handle.name}`;
    }

    async initObsidianSync() {
        this.obsidianDirHandle = null;
        if (!('showDirectoryPicker' in window)) return;
        try {
            // フォルダへ変える途中 (［変更を適用］の後・まだ決まっていない・イシュー#1208)。前の口の控えが無ければ、口を替える前か
            // 戻した後に閉じた＝前の保存先へ戻す。途中でないのに控えが残っていれば、決まった後に消し切れなかった物なので消す
            const switching = !!(SyncConfigManager.pendingSwitch() || {}).folder;
            const kept = await hasPrevDirHandle();
            if (switching && !kept) return await this._declineSwitch();
            if (!switching && kept) await dropPrevDirHandle();
            const handle = await getStoredDirHandle();
            if (!handle || !this._mayUseStoredFolder(handle)) return;
            // 修正前にフォルダをつないだ人 (フォルダはあるが保存先の設定が無い) もここで記録する (イシュー#592)
            this._recordLocalSyncChoice();
            const perm = await handle.queryPermission({ mode: 'readwrite' });
            if (perm === 'granted') {
                this.obsidianDirHandle = handle;
                this.storage.setDirHandle(handle);
                this.updateSyncStatus('loading', handle.name);
                if (switching) { await this._finishFolderSwitch(handle); return; }
                const loaded = await this.loadFromObsidianFile();
                // 前のフォルダの読み・追い越された読み (イシュー#940): 当てていない。表示と同期欄は今の読みに任せる
                if (loaded === 'stale') return;
                this.updateSyncStatus('synced', handle.name);
                if (loaded) {
                    this.updateDisplay();
                    this.updateStats();
                    this.updateBookshelfSelector();
                    this.renderBookshelfOverview();
                    this._refreshOpenDetailMemo(); // 開いたままの詳細に古い短文メモを残さない (ハブ・GitHub と同じ・イシュー#1162)
                }
            } else {
                this.updateSyncStatus('reconnect');
            }
        } catch (e) {
            console.warn('initObsidianSync:', e);
        }
    }

    // 「フォルダを選択」(イシュー#1208・設計書24 の M-4)。選んだだけでは、保存先・フォルダの中・端末に残した口のどれも変えない。
    // ［変更を適用］(_applyPickedFolder) で決まる。今と同じフォルダを選び直した時は、つなぎ直しなので、その場でつなぐ
    async selectObsidianFolder() {
        if (!('showDirectoryPicker' in window)) {
            toast('フォルダを選ぶには Chrome か Edge が要ります。');
            return;
        }
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            const current = SyncConfigManager.isConfigured() && SyncConfigManager.load().method === 'local' ? await getStoredDirHandle() : null;
            if (current && await handle.isSameEntry(current)) {
                this._pickedFolder = null;
                this._reflectFolderUseRow();
                await this._reconnectFolder(handle);
                return;
            }
            this._pickedFolder = handle;
            this._reflectFolderUseRow();
        } catch (e) {
            this._folderError(e);
        }
    }

    _folderError(e) {
        if (e.name === 'AbortError') return;
        console.error('フォルダ選択エラー:', e);
        if (e.name === 'SecurityError' || e.name === 'NotAllowedError') {
            toast('フォルダへのアクセスを拒否されました。');
        } else {
            toast(`フォルダを選べませんでした（${e.message}）。`, { type: 'error' });
        }
    }

    // フォルダの［変更を適用］: 先に読み、読めなければ理由を出して何も変えない。空のフォルダで端末に物が在れば、箱で聞いてから進む。
    // 進む時は、保存先を書く → 口を替えて前の口を控える → 読み直す。中身を読んで決めるのは、読み直した後の initObsidianSync (イシュー#1208)
    async _applyPickedFolder() {
        const handle = this._pickedFolder;
        if (!handle || this._folderApplying) return;
        this._folderApplying = true;
        this._reflectFolderUseRow();
        try {
            if (handle.queryPermission && await handle.queryPermission({ mode: 'readwrite' }) !== 'granted'
                && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
                toast('フォルダへのアクセスを拒否されました。');
                return;
            }
            let format = await this._readFolderFormat(handle);
            let confirmed = false;
            if (format === 'empty' && this._localHasData()) {
                const unset = !SyncConfigManager.isConfigured();
                const name = `フォルダ「${handle.name}」`;
                confirmed = await window.confirmDialog(SyncConfigManager.destinationPrompt({ counts: this._localCounts(), place: { name, full: name, unset } }));
                if (!confirmed) {
                    toast(SyncConfigManager.destinationNotice(unset ? 'unset' : 'kept'), { type: 'info' });
                    return;
                }
                format = await this._readFolderFormat(handle); // 箱が出ている間に入った物を、空とみなさない
                if (format !== 'empty') confirmed = false;
            }
            if (!format) { toast(`「${handle.name}」に library.json が無いか、読めませんでした。`, { type: 'error' }); return; }
            if (SyncConfigManager.pageMoved()) return;
            const undecided = !!(SyncConfigManager.pendingSwitch() || {}).folder;
            SyncConfigManager.setMethod('local', undefined, { via: 'apply', confirmed, folder: handle.name });
            try {
                await swapDirHandle(handle, undecided);
            } catch (e) { // 端末に口を控えられない: 保存先も戻す
                SyncConfigManager.revertPendingSwitch();
                throw e;
            }
            location.reload();
        } catch (e) {
            this._folderError(e);
        } finally {
            this._folderApplying = false;
            this._reflectFolderUseRow();
        }
    }

    // 選んだフォルダの中身の形 (BookshelfStorage.detectFormat)。読めない時は null。今の保存先の読み書きには触らない (読むだけの別の口)
    async _readFolderFormat(handle) {
        try {
            const adapter = new LocalFSAdapter();
            adapter.setDirHandle(handle);
            const storage = new BookshelfStorage(adapter);
            const format = await storage.detectFormat();
            if (format === 'new') return (await storage.loadAll()).allBookshelf ? format : null;
            if (format === 'empty') await adapter.readJSON('private/library.json'); // 壊れたデータが在るフォルダを、空とみなさない
            return format;
        } catch (e) {
            console.error('フォルダの先読み:', e);
            return null;
        }
    }

    // ［変更を適用］の後に読み直したページで、フォルダを読んで決める。読めなければ前の保存先へ戻す (イシュー#1208)
    async _finishFolderSwitch(handle) {
        const endBootLoad = this._beginBootLoad();
        try {
            const pending = SyncConfigManager.pendingSwitch();
            if (await this.storage.detectFormat() === 'empty') {
                // 空のフォルダに、聞いていない端末の物を入れない (読み直す間に空になった時)
                if (this._localHasData() && !(pending && pending.confirmed)) return await this._declineSwitch();
                await this.storage.initEmpty();
            }
            const loaded = await this.loadFromObsidianFile();
            if (loaded === 'stale') return;
            if (!loaded) return await this._declineSwitch();
            this._showLoadedFolder(handle);
        } catch (e) {
            console.error('フォルダへの変更:', e);
            await this._declineSwitch();
        } finally {
            endBootLoad();
        }
    }

    _showLoadedFolder(handle) {
        this.updateDisplay();
        this.updateStats();
        this.updateBookshelfSelector();
        this.renderBookshelfOverview();
        this._refreshOpenDetailMemo();
        this.updateSyncStatus('synced', handle.name);
        if (!this._loadConflictHold) this._settleDestination(); // 選ぶ窓で止めている間は、まだ決まっていない
    }

    // 今と同じフォルダにつなぎ直す (許しが切れた・フォルダが見つからなくなった後)
    async _reconnectFolder(handle) {
        let endBootLoad = null;
        try {
            await storeDirHandle(handle);
            this.obsidianDirHandle = handle;
            this.storage.setDirHandle(handle);
            this.updateSyncStatus('loading', handle.name);
            if ((SyncConfigManager.pendingSwitch() || {}).folder) { await this._finishFolderSwitch(handle); return; }

            // 読込が終わるまで保存を待たせる (イシュー#643・下の finally で下ろす)
            endBootLoad = this._beginBootLoad();
            // フォルダの内容を先に判定: 空のときだけ初期化、それ以外はあるデータを尊重して読み込む
            const format = await this.storage.detectFormat();
            if (format === 'empty') {
                await this.storage.initEmpty();
            }

            const loaded = await this.loadFromObsidianFile();
            // 追い越された読み (イシュー#940): 当てていない。表示と同期欄は今の読みに任せる (finally で印は下ろす)
            if (loaded === 'stale') return;
            if (loaded) {
                this._showLoadedFolder(handle);
                if (this._lastLoadDecision === 'remote') {
                    toast(`「${handle.name}」から ${this.books.length} 冊を読み込みました。`);
                } else if (this._lastLoadDecision === 'local') {
                    // この端末の未保存の編集を残してつないだ (フォルダの内容は読み込んでいない・イシュー#602)
                    toast(`「${handle.name}」につなぎました。`);
                }
            } else {
                // load 失敗時は同期フォルダの既存データを上書きしないため、ここでは何もしない
                this.updateSyncStatus('reconnect', handle.name);
                toast(`「${handle.name}」に library.json が無いか、読めませんでした。`, { type: 'error' });
            }
        } finally {
            if (endBootLoad) endBootLoad();
        }
    }

    async loadFromObsidianFile() {
        if (!this.obsidianDirHandle) return false;
        this.storage.setDirHandle(this.obsidianDirHandle);
        try {
            const format = await this.storage.detectFormat();

            if (format === 'legacy') {
                console.log('旧形式 library.json を検出。新ファイル構造へマイグレーションします。');
                await this.storage.migrateFromLegacy();
            } else if (format === 'pre-notes-split') {
                console.log('旧構造（notes が all.json 内）を検出。notes.json に分離します。');
                await this.storage.migrateNotesSplit();
            } else if (format === 'empty') {
                return false;
            }

            const ticket = this._beginLoadRead();
            const state = await this.storage.loadAll();
            return this._applyLoadedState(state, { ticket });
        } catch (e) {
            console.error('ファイル読み込みエラー:', e);
            return false;
        }
    }

    // opts.adoptRemote: 利用者が「保存先の内容を読み込む」を選んだ時 (決め方を通さずに保存先を採る)
    // opts.accepted: 中身の無いアカウントに端末の物を入れると、箱で答えた (_usesAccountSettingsOnly)
    // opts.ticket: 読み始めの控え (_beginLoadRead)。前の保存先の読み・追い越された読みは当てずに 'stale' を返す
    //   (真の値＝呼び手は「読めなかった」の知らせを出さない。呼び手は 'stale' なら表示も同期欄も触らずに戻る・イシュー#940)
    _applyLoadedState(state, opts = {}) {
        if (SyncConfigManager.pageMoved()) return 'stale'; // 別のタブで保存先が替わった: 前の保存先の中身を端末に書かない (イシュー#1166)
        if (!state.allBookshelf) return false;
        const accountSettings = this._usesAccountSettingsOnly(opts.accepted === true && this._loadedIsBlank(state)); // 端末の印を書き換える前に見る
        // 手元に未反映の編集がある時は、ここで保存先の内容を採らない (イシュー#602)。
        // 以前は未反映の印がある時だけ本棚の並び/所属とメモを手元優先にしていたが、本の追加・本棚の作成/削除・
        // 除外は保存先に戻っていた。手元を丸ごと採るか、利用者に選ばせる
        if (!opts.adoptRemote) {
            if (this._hasUnseenChanges()) this._settleTypingBeforeReread();
            let decision = this._decideLoadedState(state, opts.ticket);
            if (decision === 'stale') return 'stale';
            if (decision === 'local' && !this._markUnseenChanges(state)) decision = 'ask';
            if (opts.ticket) this._loadAppliedSeq = Math.max(this._loadAppliedSeq || 0, opts.ticket.readSeq || 0);
            this._lastLoadDecision = decision;
            if (decision === 'ask') { this._holdForLoadConflict(state); return true; }
            // この保存先に決まった。ここから先で端末の印が替わるので、その前に前の人の控えをよける (イシュー#1166)
            if (decision !== 'held' && !this._claimDevice({ accepted: opts.accepted === true && this._loadedIsBlank(state) })) return 'stale';
            if (decision === 'local') this._resumeUnansweredMerge(state);
            if (decision === 'local' || decision === 'held') return this._keepLocalOverLoaded(state, { accountSettings });
        }
        this._lastLoadDecision = 'remote';
        const _priorLocal = this.userData;
        // library.json が無くても allBookshelf があれば空 library として続行
        const libraryBooks = (state.library && Array.isArray(state.library.books)) ? state.library.books : [];
        const excluded = new Set(state.exclusions.excludedASINs || []);

        const visibleBooks = libraryBooks.filter(b => !excluded.has(b.asin));
        this.bookManager.library = {
            books: visibleBooks,
            metadata: {
                totalBooks: visibleBooks.length,
                manuallyAdded: visibleBooks.filter(b => b.source === 'manual_add').length,
                importedFromKindle: visibleBooks.filter(b => b.source === 'kindle_import').length,
                lastImportDate: state.library.exportDate || null
            }
        };
        // 読んだ library.json の日時と本の一覧を覚える (保存の時、一覧が同じなら日時を据え置く・イシュー#612)
        this._libraryExport = { booksJson: JSON.stringify(state.library.books || []), exportDate: state.library.exportDate || null };
        localStorage.setItem('virtualBookshelf_library', JSON.stringify(this.bookManager.library));
        this.books = this.bookManager.getAllBooks();

        // global notes（notes.json 由来、全本の rating/memo/hasDetailMemo の正本）
        // 欄はすべて通す (知らない欄を落とさない)。相手に日付が無く★・メモが手元と同じなら手元の日付を残す (イシュー#853)
        const notes = {};
        const localNotes = (this.userData && this.userData.notes) || {};
        Object.entries(state.notes || {}).forEach(([asin, n]) => {
            notes[asin] = NoteFields.keepLocalDates(localNotes[asin], NoteFields.fromStored(n));
        });

        // 本棚配列: bookshelves.json のエントリ全部
        // all 本棚は state.bookshelfFiles に無いので、state.allBookshelf から構築
        // all.books は常に library - exclusions と一致するよう正規化（保存値の順序は維持）
        const libraryAsins = [...new Set(libraryBooks.map(b => b.asin))]; // 並びは番号で持つ (同じ番号の本が2冊在っても1つ・イシュー#1211)
        const libraryAsinSet = new Set(libraryAsins);
        const visibleLibraryAsins = libraryAsins.filter(a => !excluded.has(a));

        const bookshelves = (state.bookshelvesMeta.bookshelves || []).map(meta => {
            const isAll = meta.slug === 'all';
            const fileData = isAll ? state.allBookshelf : state.bookshelfFiles[meta.internalId];
            const savedBooks = (fileData && Array.isArray(fileData.books)) ? fileData.books : [];

            let books = savedBooks;
            if (isAll) {
                // all.books = library - exclusions（保存順序を維持しつつ漏れを補完、無効ASIN除外）
                const orderedSet = new Set(savedBooks);
                books = [
                    ...savedBooks.filter(a => libraryAsinSet.has(a) && !excluded.has(a)),
                    ...visibleLibraryAsins.filter(a => !orderedSet.has(a))
                ];
            }

            return {
                id: meta.slug,
                internalId: meta.internalId,
                name: meta.name,
                iconName: meta.iconName || (fileData && fileData.iconName) || 'library',
                parent: meta.parent || null,
                appliedPlugins: meta.appliedPlugins || [],
                isSpecial: meta.isSpecial || isAll,
                description: meta.description || (fileData && fileData.description) || '',
                books,
                notes: (fileData && fileData.notes) || {}
            };
        });

        const bookOrder = {};
        bookshelves.forEach(b => { bookOrder[b.id] = b.books; });
        // 既存コードとの互換のため 'all' キーも維持（本棚 slug='all' と一致）
        if (!bookOrder.all) bookOrder.all = state.allBookshelf.books || [];

        // 設定のマージ (イシュー#387・ADR-137):
        //   端末ごとの見た目の好み → 常に手元 (同期先の値は使わない)
        //   共通設定 → キーごとの更新時刻 (_updatedAt) で新しい方。時刻が同じ/無い時は同期先 (従来どおり)
        let _localWon = false;
        const currentSettings = accountSettings ? this._accountSettings(state) : (this.userData?.settings || {});
        const remoteSettings = this._commonSettings(state.privateSettings || {});
        // 利用者が「保存先の内容を読み込む」を選んだ時は、手元の方が新しい項目も採らない (イシュー#602)
        const localTs = (opts.adoptRemote || accountSettings) ? {} : (currentSettings._updatedAt || {});
        const remoteTs = remoteSettings._updatedAt || {};
        const mergedSettings = { ...currentSettings, ...remoteSettings };
        Object.keys(localTs).forEach(k => {
            if (k.startsWith('bookOrder:')) return;
            if ((localTs[k] || 0) > (remoteTs[k] || 0) && k in currentSettings) mergedSettings[k] = currentSettings[k];
        });
        const mergedTs = { ...remoteTs };
        Object.keys(localTs).forEach(k => { if ((localTs[k] || 0) > (mergedTs[k] || 0)) mergedTs[k] = localTs[k]; });
        mergedSettings._updatedAt = mergedTs;
        DEVICE_SETTING_KEYS.forEach(k => { if (k in currentSettings) mergedSettings[k] = currentSettings[k]; else delete mergedSettings[k]; });
        // 本棚の並び順: 手元の方が新しく並べ替えた本棚は手元の順を採る (未同期フラグの有無によらない)
        if (_priorLocal && _priorLocal.bookOrder) {
            bookshelves.forEach(shelf => {
                const k = 'bookOrder:' + shelf.id;
                const lo = _priorLocal.bookOrder[shelf.id];
                if (!Array.isArray(lo) || !((localTs[k] || 0) > (remoteTs[k] || 0))) return;
                // 所属は同期先、順序だけ手元 (所属の変更は並べ替えの更新時刻の対象外)
                const memberSet = new Set(shelf.books);
                const loSet = new Set(lo);
                shelf.books = [...lo.filter(a => memberSet.has(a)), ...shelf.books.filter(a => !loSet.has(a))];
                bookOrder[shelf.id] = shelf.books;
                _localWon = true;
            });
        }
        Object.keys(localTs).forEach(k => { if (!k.startsWith('bookOrder:') && (localTs[k] || 0) > (remoteTs[k] || 0)) _localWon = true; });
        this.userData = {
            bookshelves,
            notes,
            bookOrder,
            settings: mergedSettings,
            _storage: {
                allInternalId: state.allBookshelf.internalId,
                exclusions: state.exclusions.excludedASINs || [],
                main: state.privateMain,
                libraryBooks: libraryBooks
            }
        };
        // 全書誌の写し libraryBooks は容量大のため localStorage には保存しない (除外した本の書誌だけ残す・イシュー#675)
        {
            const persisted = { ...this.userData };
            persisted._storage = this._storageForDevice(persisted._storage);
            try {
                localStorage.setItem('virtualBookshelf_userData', JSON.stringify(persisted));
            } catch (e) {
                console.error('localStorage 保存失敗:', e);
            }
        }

        this._snapshotSyncedState();
        this._acceptRemoteVersion();
        // 保存先と揃えた印を控える (イシュー#602)
        this._writeSyncBase(state.library && state.library.exportDate, state.syncStamp);
        // 手元の方が新しい設定・並び順を採用した場合は、読込後に同期先へ再 push して確定させる
        if (_localWon && this._isSyncReady()) {
            this._scheduleSync();
        } else if (!_localWon && !this._pendingSync && !this._syncInProgress) {
            // 保存先を丸ごと採り、手元に送る物が残っていない＝未反映の印を残さない
            // (残すと、次に他の端末が更新した時に「両方が変わった」と見誤る・イシュー#602)
            try { localStorage.removeItem('virtualBookshelf_pendingSync'); } catch (e) {}
        }

        if (this.pluginAPI) this.pluginAPI._emit('books:changed', {});
        if (this.bookshelfManager) this.bookshelfManager.rebuildReverseIndex();
        // ハイライトの控えを捨てる＝次に読む時に保存先から取り直す (イシュー#934・別の端末で取り込んだ分が入る)
        if (this.highlights) this.highlights.invalidate();
        // 保存先で消えていた本棚 (他の端末で削除) を開いていたら「すべての本」へ (イシュー#663)。消えたかの判定は削除と同じ
        // _leaveRemovedShelf (イシュー#634) に任せ、ここでは読み込む前の手元にあって読み込んだ後に無い本棚を _keyOf で突き合わせて渡すだけ。
        // この関数は同期のまま (戻り値を呼び出し元が使う) なので待たない。ドロワーが閉じていれば切り替えはこの中で済み、
        // 呼び出し元が後で呼ぶ updateDisplay は切り替えの後の一覧 (applyFilters 済み) を描く
        if (this.bookshelfManager && Array.isArray(_priorLocal?.bookshelves)) {
            const loadedKeys = new Set(bookshelves.map((b) => this.bookshelfManager._keyOf(b)));
            const removed = _priorLocal.bookshelves.filter((b) => !loadedKeys.has(this.bookshelfManager._keyOf(b)));
            if (removed.length) this._leaveRemovedShelf(removed).catch((e) => console.error('_leaveRemovedShelf (読み直し):', e));
        }
        if (accountSettings) this._applyReplacedSettings();
        return true;
    }

    async reloadFromObsidianFile() {
        if (!this.obsidianDirHandle) return;
        this.updateSyncStatus('loading', this.obsidianDirHandle.name);
        const loaded = await this.loadFromObsidianFile();
        if (loaded) {
            this.updateDisplay();
            this.updateStats();
            this.updateBookshelfSelector();
            this.renderBookshelfOverview();
            this.updateSyncStatus('synced', this.obsidianDirHandle.name);
        } else {
            this.updateSyncStatus('synced', this.obsidianDirHandle.name);
            toast('library.json が見つかりません。');
        }
    }

    // 旧形式の単一 library.json ダウンロード用（exportUnifiedData が利用）
    buildExportData() {
        const exportData = {
            exportDate: new Date().toISOString(),
            books: {},
            bookshelves: this.userData.bookshelves || [],
            settings: (() => {
                const { affiliateId, ...rest } = this.userData.settings;
                return rest;
            })(),
            bookOrder: this.userData.bookOrder || {},
            stats: { totalBooks: 0, notesCount: Object.keys(this.userData.notes || {}).length },
            version: '2.0'
        };
        const books = {};
        (this.books || []).forEach(book => {
            if (!book.asin) return;
            books[book.asin] = {
                title: book.title || '',
                authors: book.authors || '',
                acquiredTime: book.acquiredTime || Date.now(),
                readStatus: book.readStatus || 'UNREAD',
                productImage: book.productImage || '',
                source: book.source || 'unknown',
                addedDate: book.addedDate || Date.now(),
                memo: this.userData.notes?.[book.asin]?.memo || '',
                rating: this.userData.notes?.[book.asin]?.rating || 0,
                // ★・短文メモの日付も往復に載せる (イシュー#853)
                ...(this.userData.notes?.[book.asin]?.ratedAt && { ratedAt: this.userData.notes[book.asin].ratedAt }),
                ...(this.userData.notes?.[book.asin]?.memoAt && { memoAt: this.userData.notes[book.asin].memoAt }),
                // 手で入れた読了の日も往復に載せる (公開の出力には出さない・イシュー#866)
                ...(this.userData.notes?.[book.asin]?.readDate && { readDate: this.userData.notes[book.asin].readDate }),
                // 手で選んだ読了の印 (なし・不明) も往復に載せる (公開の出力には出さない・イシュー#903)
                ...(this.userData.notes?.[book.asin]?.readMark && { readMark: this.userData.notes[book.asin].readMark }),
                ...(book.updatedAsin?.trim() && { updatedAsin: book.updatedAsin })
            };
        });
        exportData.books = books;
        exportData.stats.totalBooks = Object.keys(books).length;
        return exportData;
    }

    // 同期先への書き出し (LocalFS / GitHub Adapter 等、storage の adapter に委譲)
    async syncToObsidianFolder() {
        if (!this._isSyncReady()) return;
        if (SyncConfigManager.pageMoved()) { this._lastSyncOk = false; throw window.SyncFailure.holdError('page-moved'); } // イシュー#1166
        // 起動の読込の途中なら、終わるまで待つ (イシュー#643)。読込で決まる保留・衝突・allInternalId を見てから
        // 下の判定をするため、入口で待つ (initEmpty だけを待つと、allInternalId が無いまま別の id を作る)
        await this._waitBootLoads();
        if (!this._isSyncReady()) return;
        // 読込で「両方が変わった」と分かり、利用者がまだ選んでいない間は書かない (イシュー#602)。
        // _lastSyncOk を偽にして、未反映の印を残す。黙って戻ると呼び手 (_runPendingSync) が保存できたとみなして
        // 表示を消すので、止めている印のエラーで知らせる (イシュー#639)
        if (this._loadConflictHold) {
            this._lastSyncOk = false;
            if (Date.now() - (this._loadConflictAskedAt || 0) > 60000) this._askLoadConflict();
            throw window.SyncFailure.holdError('load-conflict');
        }
        await this._ensureFreshGitHubToken();
        this._lastSyncOk = false;
        // 衝突中 (3択でまだ「再読込」を選んでいない) は送らない。読み直した後の新しい版で送ると相手の変更を上書きする (イシュー#616)
        if (SyncConfigManager.conflict()) {
            this._handleSyncConflict(this._syncLabel());
            // 黙って戻ると呼び手 (_runPendingSync) が保存できたとみなして表示を消すので、止めている印のエラーで知らせる。
            // 同期欄は _onSyncFailed が「要再接続」ではなく理由の文にする (イシュー#639)
            throw window.SyncFailure.holdError('sync-conflict');
        }
        // 今の保存先からの読込が1回も通っていないページは、見ていない中身を上書きするので書かない (イシュー#1166)。
        // 端末の控えと未反映の印は残し、起動の読込をやり直す。読めれば、そこの場合分け (箱・選ぶ窓・手元を送る) が決める
        if (this._isRemoteSync() && this._loadedDestination !== this._syncBaseTarget()) {
            this._restartBootLoad();
            throw this._loadAuthError || window.SyncFailure.holdError('unread');
        }
        try {
            // LocalFS 時のみ FS permission を確認 (GitHub Adapter は token ベースなので不要)
            if (this.syncMethod !== 'github' && this.obsidianDirHandle) {
                let perm = await this.obsidianDirHandle.queryPermission({ mode: 'readwrite' });
                if (perm !== 'granted') {
                    perm = await this.obsidianDirHandle.requestPermission({ mode: 'readwrite' });
                }
                if (perm !== 'granted') {
                    this.obsidianDirHandle = null;
                    this.updateSyncStatus('disconnected');
                    // 黙って戻らず、保存の失敗として扱う (状態バーに出す・イシュー#603)
                    throw new DOMException('フォルダへの書き込みの許可がありません', 'NotAllowedError');
                }
                this.storage.setDirHandle(this.obsidianDirHandle);
            }

            const format = await this.storage.detectFormat();
            // この端末のフォルダで、使っている間に「すべての本」のファイルが消えた時は、空の中身で初期化しない (イシュー#1162)。
            // 初期化は1件ずつ書くので、途中で止まると本の一覧だけが空になる。下のまとめ保存が、消えたファイルを全部作り直し、
            // 相手が変えたファイルが在れば1つも書かずに箱を出す
            const adapter = this.storage.adapter;
            const vanished = !!(adapter && typeof adapter.hasKnownLibrary === 'function' && adapter.hasKnownLibrary()
                && this.userData._storage && this.userData._storage.allInternalId);
            if (format === 'empty' && !vanished) {
                // ハブと GitHub では、保存の口で空の保存先を初期化しない (読込が通信で失敗した後などに、確認なしで初期化する道を塞ぐ)。
                // 書かずに止め、起動の読込をやり直す＝空の保存先を使うかは、そこの1か所で決める (イシュー#1166)
                if (this._isRemoteSync()) {
                    this._restartBootLoad();
                    throw window.SyncFailure.holdError('empty-unconfirmed');
                }
                const { allInternalId } = await this.storage.initEmpty();
                if (!this.userData._storage) this.userData._storage = {};
                this.userData._storage.allInternalId = allInternalId;
            }

            // メモリの「すべての本」の id を _storage.allInternalId に揃えてから書き出す (イシュー#636)。
            // 揃えないと、all.json (下の allInternalId) と bookshelves.json (メモリの本棚の id) で id が食い違う
            if (!this.userData._storage) this.userData._storage = {};
            this._ensureAllShelf();
            const allInternalId = (this.userData._storage && this.userData._storage.allInternalId)
                || generateInternalId();
            this.userData._storage.allInternalId = allInternalId;

            // entries 配列に集めて、最後に syncBatch で一括書き込み (GitHub は 1 commit)
            // 新構造 (2026-05-31〜): 全部 private/ 配下に集約
            const entries = [];

            // library.json: 全書誌（除外含む全本）を毎回再構築
            const exclusionsSet = new Set((this.userData._storage && this.userData._storage.exclusions) || []);
            // 番号で1冊にまとめない。同じ番号の別の本 (上巻・下巻など) が在り、まとめると保存のたびに片方が消える (イシュー#1211)
            const currentBooks = this.books || [];
            const currentAsins = new Set(currentBooks.map(b => b.asin));
            const excludedCache = ((this.userData._storage && this.userData._storage.libraryBooks) || [])
                .filter(b => exclusionsSet.has(b.asin) && !currentAsins.has(b.asin));
            // 取得日・追加日の無い本は、補った時刻を手元の本にも入れる (イシュー#612)。入れないと保存のたびに今の時刻が入り、
            // 中身が同じでも library.json が毎回変わって毎回送られる
            const fillDates = (b) => {
                if (!b.acquiredTime) b.acquiredTime = Date.now();
                if (!b.addedDate) b.addedDate = Date.now();
                return b;
            };
            currentBooks.forEach(fillDates);
            excludedCache.forEach(fillDates);
            const normalize = (b) => ({
                asin: b.asin,
                title: b.title || '',
                authors: b.authors || '',
                acquiredTime: b.acquiredTime || Date.now(),
                readStatus: b.readStatus || 'UNKNOWN',
                productImage: b.productImage || '',
                source: b.source || 'unknown',
                addedDate: b.addedDate || Date.now(),
                ...(b.updatedAsin ? { updatedAsin: b.updatedAsin } : {}),
                // Amazon 生値をそのまま保持 (イシュー#41)。無い場合はキー自体を持たせない
                // (= 未設定 = 「購入・有効」扱い。既存の本の表示・分類を変えないため既定値は入れない)
                ...(b.originType ? { originType: b.originType } : {}),
                ...(b.statusFromPlatformSearch ? { statusFromPlatformSearch: b.statusFromPlatformSearch } : {}),
                ...(b.lendingType ? { lendingType: b.lendingType } : {}),
                ...(b.lendingStatus ? { lendingStatus: b.lendingStatus } : {})
            });
            const libraryBooks = [
                ...currentBooks.map(normalize),
                ...excludedCache.map(normalize)
            ];
            this.userData._storage.libraryBooks = libraryBooks;
            // 本の一覧が、読んだ時・前回の保存と同じなら、日時を据え置く (イシュー#612)。毎回今の時刻を入れると、中身が同じでも
            // library.json が毎回変わる＝保存のたびに送られ、2台を交互に使うと衝突する。
            // 保存先と揃えた印 (イシュー#602・_writeSyncBase) は、この日時と、保存のたびに変わる版の印 (syncStamp) の両方で見る
            const booksJson = JSON.stringify(libraryBooks);
            const keptExport = this._libraryExport;
            const libraryExportDate = (keptExport && keptExport.exportDate && keptExport.booksJson === booksJson)
                ? keptExport.exportDate : new Date().toISOString();
            this._libraryExport = { booksJson, exportDate: libraryExportDate };
            entries.push({ op: 'put', path: 'private/library.json', data: {
                exportDate: libraryExportDate,
                books: libraryBooks
            }});

            // exclusions.json
            entries.push({ op: 'put', path: 'private/exclusions.json', data: {
                excludedASINs: (this.userData._storage && this.userData._storage.exclusions) || []
            }});

            // notes.json: 全本の rating/memo/hasDetailMemo（all.json には持たせない）
            const notesPayload = {};
            Object.entries(this.userData.notes || {}).forEach(([asin, n]) => {
                const e = NoteFields.toStored(n); // 空の値を書かず、他の欄はそのまま通す (イシュー#853)
                if (e) notesPayload[asin] = e;
            });
            entries.push({ op: 'put', path: 'private/notes.json', data: { notes: notesPayload } });

            // bookshelves/all.json: 本棚メタ + books のみ
            // books と bookOrder.all は library − exclusions (06_データ仕様書・イシュー#664)。library.json (上) は除外した本も
            // 含む全書誌なので、そのまま使うと除外した本が all.json と bookOrder.all に入り、「すべての本」の冊数と記事の引き出しに出る
            const orderedAll = (this.userData.bookOrder && Array.isArray(this.userData.bookOrder.all))
                ? this.userData.bookOrder.all
                : [];
            // 並びは番号で持つので、同じ番号の本が2冊在っても、足す番号は1つ (イシュー#1211)
            const visibleAsins = [...new Set(libraryBooks.map(b => b.asin))].filter(a => !exclusionsSet.has(a));
            const visibleSet = new Set(visibleAsins);
            const orderedSet = new Set(orderedAll);
            const allBooksList = [
                ...orderedAll.filter(a => visibleSet.has(a)),
                ...visibleAsins.filter(a => !orderedSet.has(a))
            ];
            this.userData.bookOrder = this.userData.bookOrder || {};
            this.userData.bookOrder.all = allBooksList;

            const allMeta = this.bookshelfManager.getBySlug('all');
            entries.push({ op: 'put', path: 'private/bookshelves/all.json', data: {
                internalId: allInternalId,
                slug: 'all',
                name: (allMeta && allMeta.name) || 'すべての本',
                isSpecial: true,
                parent: null,
                defaultBookOrder: this.userData.settings?.defaultBookOrder || 'addedDate-desc',
                appliedPlugins: (allMeta && allMeta.appliedPlugins) || [],
                books: allBooksList
            }});

            // bookshelves.json + 各 slug ファイル
            for (const b of (this.userData.bookshelves || [])) {
                if (!b.internalId) b.internalId = generateInternalId();
            }
            // 「すべての本」は書き出しの前に _ensureAllShelf で置いてある (無ければここで作る・books は上の bookOrder.all)
            this._ensureAllShelf();
            const bookshelvesMetaEntries = (this.userData.bookshelves || []).map(b => ({
                internalId: b.internalId,
                slug: b.id,
                name: b.name,
                iconName: b.iconName || 'library',
                parent: b.isSpecial ? null : (b.parent || allInternalId),
                appliedPlugins: b.appliedPlugins || [],
                ...(b.isSpecial ? { isSpecial: true } : {}),
                ...(b.description ? { description: b.description } : {})
            }));
            entries.push({ op: 'put', path: 'private/bookshelves.json', data: { bookshelves: bookshelvesMetaEntries } });
            for (let i = 0; i < (this.userData.bookshelves || []).length; i++) {
                const b = this.userData.bookshelves[i];
                if (b.isSpecial) continue;
                const meta = bookshelvesMetaEntries[i];
                entries.push({ op: 'put', path: `private/bookshelves/${meta.slug}.json`, data: {
                    internalId: meta.internalId,
                    slug: meta.slug,
                    name: meta.name,
                    iconName: meta.iconName,
                    parent: meta.parent,
                    books: b.books || [],
                    notes: b.notes || {}
                }});
            }

            // private/settings.json
            // 端末ごとの見た目の好みは書かない (イシュー#387)。_updatedAt (キーごとの更新時刻) は共通側に載せる
            entries.push({ op: 'put', path: 'private/settings.json', data: {
                version: '2.0',
                ...this._commonSettings(this.userData.settings)
            }});

            // private/main.json
            const existingMain = (this.userData._storage && this.userData._storage.main) || {};
            entries.push({ op: 'put', path: 'private/main.json', data: {
                enabledPlugins: existingMain.enabledPlugins || [],
                appliedPlugins: existingMain.appliedPlugins || [],
                bookshelves: bookshelvesMetaEntries.map(b => b.internalId),
                defaultSort: existingMain.defaultSort || 'addedDate-desc',
                ...(existingMain.home ? { home: existingMain.home } : {})
            }});

            // 削除・slug 変更で要らなくなった本棚ファイル (イシュー#587)。いまの一覧にある slug は消さない
            const shelfDeletes = this.storage.takeBookshelfFileDeletes(bookshelvesMetaEntries.map(b => b.slug));
            entries.push(...shelfDeletes.entries);

            // 本の削除・題名や ASIN の変更で要らなくなった・名前が変わった長文メモ (イシュー#594)。
            // 一覧にある本 (除外中の本を含む) の今のメモは消さない。エディタで開いているメモの移動は次の保存へ回す
            const memoCtx = this._bookMemoEditorContext;
            const memoOps = this._bookMemoHoldMoves(await this.storage.takeBookMemoOps(
                libraryBooks.map(b => this.storage.bookMemoPath(b.asin, b.title)),
                {
                    openPath: memoCtx ? this.storage.bookMemoPath(memoCtx.asin, memoCtx.title) : null,
                    caseInsensitiveDeletes: this.syncMethod !== 'github' && this.syncMethod !== 'hub'
                }
            )); // 閉じた後に送っている途中の読書ノート (イシュー#1173) の移動も、次の保存へ回す
            entries.push(...memoOps.entries);

            // 版の印 (イシュー#612)。書く物がある保存のたびに、同じ書き込みで private/sync-stamp.json に書かれる
            const syncStamp = this.storage.newSyncStamp();
            this._noteSyncBaseWriting(libraryExportDate, syncStamp, null, entries);
            // バッチ書き込み (GitHub なら Trees API で 1 commit にまとめる)。合わせた分はこの呼び出しの戻り値で受け取る (イシュー#667)
            let mergedRemote = null;
            try {
                ({ merged: mergedRemote } = await this.storage.syncBatch(entries, {
                    message: `chore(bookshelf): sync ${entries.length} file(s)`,
                    stamp: syncStamp,
                    withMerged: true,
                    onMerged: (m) => this._noteSyncBaseWriting(libraryExportDate, syncStamp, m, entries) // 返事の前に閉じた時のため (イシュー#1221)
                }));
            } catch (err) {
                // GitHub と Asayake ハブの衝突 (楽観ロック・中身が他で変わっていた) を同じ3択に合流させる (WP-B2・イシュー#616)。
                // 外側の catch には落とさない (再試行しても同じ衝突になる)。衝突中の印を残し、選ぶまで送らない
                if (StorageAdapter.isRemoteConflict(err)) {
                    console.warn('同期の衝突:', err);
                    SyncConfigManager.markConflict();
                    this._syncConflictAt = { path: err.path, conflicts: err.conflicts }; // 箱に何の事かを出す (イシュー#1197)
                    this.updateSyncStatus('reconnect', this._syncLabel());
                    this._handleSyncConflict(this._syncLabel());
                    return;
                }
                throw err;
            }
            this.storage.clearBookshelfFileDeletes(shelfDeletes.slugs);
            this.storage.clearBookMemoOps(memoOps.records);

            // 相手の変更と項目ごとに合わせて書いた時は、相手の分を手元の状態にも入れる (イシュー#612・ADR-163)
            this._applyMergedRemote(mergedRemote);
            this._lastSyncOk = true;
            // 保存の成功の通し番号: 読みの途中に保存が届いたかを当てる時に見る (_decideLoadedState・イシュー#940)
            this._syncOkSeq = (this._syncOkSeq || 0) + 1;
            // 印は「保存先に今ある印」を控える (送る物が無かった保存では印を書かないので、前の印のまま)
            this._writeSyncBase(libraryExportDate, this.storage.syncStamp);
            this.updateSyncStatus('synced', this._syncLabel());
            if (this.pluginAPI) this.pluginAPI._emit('sync:completed', {});
        } catch (e) {
            console.error('同期エラー:', e);
            const failure = window.SyncFailure.classify(e, this.syncMethod);
            this.updateSyncStatus(failure.reconnect ? 'reconnect' : 'failed', this._syncLabel(), failure.message);
            // dirHandle が dangling (フォルダ削除/リネーム) なら持ち続けない。知らせるのは状態バー (イシュー#603)
            if (failure.kind === 'folder-missing' && this.storage && this.storage.adapter
                && typeof this.storage.adapter.setDirHandle === 'function') {
                this.storage.adapter.setDirHandle(null);
            }
            // 握りつぶさない: 状態バー・自動の再試行・公開前の確認・GitHub 401 の再試行は呼び手が受ける (イシュー#603)
            throw e;
        }
    }

    // 利用者が「この端末の内容で保存先を上書き」を選んだ後、送り直す前だけ呼ぶ (イシュー#1162)。相手が消した本棚のファイルの控えを捨て、
    // まとめ保存が作り直せるようにする。口を持つのは GitHub だけ (ハブとフォルダのまとめ保存は、消えたファイルを作り直す)
    async _forgetDeletedShelfFiles() {
        const a = this.storage.adapter;
        if (typeof a.forgetMissingFiles === 'function') await a.forgetMissingFiles('private/bookshelves/');
    }

    async _handleSyncConflict(source = this._syncLabel()) {
        if (this._conflictNotified) return;
        this._conflictNotified = true;
        const choice = await this._showConflictDialog(source);
        if (choice === 'export') {
            // リロード前のローカル状態を JSON で退避 (データ破壊防止・WP-B2)。退避後は改めて選び直せる
            try { this.exportUnifiedData(); toast(CONFLICT_DIALOG.exported, { type: 'success' }); }
            catch (e) { toast(`書き出せませんでした（${e.message}）。`, { type: 'error' }); }
            this._conflictNotified = false;
            return this._handleSyncConflict(source);
        }
        if (choice === 'remote') {
            // 保存先の最新版を採る (端末内の編集は書き出しで先に退避できる)。印と未同期の記録を消してから読み直す
            // = 起動時に端末内を優先して送り直し、相手の変更を上書きしない (イシュー#616)
            // 離脱時の送り出し (flushOnLeave・visibilitychange) で古い版を送らないよう、予約も止める
            if (this._syncDebounceTimer) { clearTimeout(this._syncDebounceTimer); this._syncDebounceTimer = null; }
            this._pendingSync = false;
            SyncConfigManager.clearConflict();
            try { localStorage.removeItem('virtualBookshelf_pendingSync'); } catch (e) {}
            this._dropLocalUpdatedAt();
            location.reload();
            return;
        }
        if (choice === 'local') {
            // この端末の内容で保存先を上書きする (イシュー#645)。読込時の上書き (_askLoadConflict の 'local') と同じ道:
            // 保存先を読み直し、読んだ版 (日時と版の印) を見たことにして、手元を丸ごと採って送り直す。
            // 読み直しに失敗した時は、衝突中の印と未同期の記録を残して何も書かず、知らせてから選び直せるようにする
            let state;
            try {
                state = await this.storage.loadAll();
                await this._forgetDeletedShelfFiles();
            } catch (e) {
                console.warn('上書きの前の読み直しに失敗:', e);
                toast(CONFLICT_DIALOG.overwriteFailed, { type: 'error' });
                this._conflictNotified = false;
                return this._handleSyncConflict(source);
            }
            SyncConfigManager.clearConflict();
            this._conflictNotified = false;
            this._acceptRemoteVersion();
            this._writeSyncBase(state.library && state.library.exportDate, state.syncStamp);
            this._keepLocalOverLoaded(state);
            return;
        }
        // 選ばずに閉じた (Esc・枠外クリック): 印と未同期の記録は残す (開き直しても送らずに聞き直す)。一定時間後にもう一度知らせる余地を残す。
        // 書いていないことは保存の失敗と同じ1か所で出し続け、状態バーの「選ぶ」から開き直せる (イシュー#639)
        setTimeout(() => { this._conflictNotified = false; }, 60000);
        this._onSyncFailed(window.SyncFailure.holdError('sync-conflict'));
    }

    /** 手元の設定と本棚の並び順の更新時刻 (settings._updatedAt・ADR-137) を、端末の控えからも外す (イシュー#1218)。
     *  読み直しは項目ごとに新しい方を採るので、残すと、利用者が保存先の内容を選んでも手元の値が残り、次の保存で保存先へ書かれる */
    _dropLocalUpdatedAt() {
        if (SyncConfigManager.pageMoved({ quiet: true })) return; // 端末の控えは、別のタブで替わった後の保存先の物
        if (this.userData && this.userData.settings) delete this.userData.settings._updatedAt;
        try {
            const d = JSON.parse(localStorage.getItem('virtualBookshelf_userData') || 'null');
            if (!d || !d.settings || !d.settings._updatedAt) return;
            delete d.settings._updatedAt;
            localStorage.setItem('virtualBookshelf_userData', JSON.stringify(d));
        } catch (e) { /* 控えが読めない時は、読み直しの側が保存先を採る */ }
    }

    /** まとめ保存で、相手が同じファイルの別の項目を変えていて、項目ごとに合わせて書いた時 (イシュー#612・ADR-163)。
     *  合わせた結果のうち、自分が送ろうとした中身と違う項目 (＝相手の変更) だけを手元の状態へ入れる。
     *  入れないと、次の保存で手元の古い状態を書き、相手の変更を消してしまう。保存の間にした手元の編集は、本の記録は欄ごと
     *  (NoteFields.applyMerged・イシュー#1215)、設定は項目ごとに残す。同じ所を相手も違う値に変えていた時は、手元の値を残したまま
     *  食い違いとして止め、次の保存で選ぶ箱を出す (_holdLateConflict・イシュー#1218)。
     *  @param {Object<string,{local:string,merged:string}>|null} merged storage.lastMerged */
    _applyMergedRemote(merged) {
        if (!merged || !this.userData) return;
        const parse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
        const changedKeys = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]
            .filter((k) => JSON.stringify((a || {})[k]) !== JSON.stringify((b || {})[k]));
        const lateNotes = [];
        const lateSettings = [];
        const notes = merged['private/notes.json'];
        const nm = notes && parse(notes.merged);
        const nl = notes && parse(notes.local);
        if (nm && nl) {
            if (!this.userData.notes) this.userData.notes = {};
            changedKeys(nm.notes, nl.notes).forEach((asin) => {
                // 本の詳細で打った直後の字 (保存の予約) も、手元へ書いてから比べる。後で書くと、次の保存が相手の字を黙って消す
                window.PendingSave.flush(`book-note:${asin}::all`);
                const { note, clashes } = NoteFields.applyMerged(this.userData.notes[asin], (nl.notes || {})[asin], (nm.notes || {})[asin]);
                if (note) this.userData.notes[asin] = note; else delete this.userData.notes[asin];
                clashes.forEach((field) => lateNotes.push({ asin, field }));
            });
            this._refreshOpenDetailMemo();
        }
        const settings = merged['private/settings.json'];
        const sm = settings && parse(settings.merged);
        const sl = settings && parse(settings.local);
        if (sm && sl) {
            if (!this.userData.settings) this.userData.settings = {};
            // 端末ごとの設定は、保存先に紛れていても手元の値のまま (読み直しと同じ・ADR-137)
            const keys = changedKeys(sm, sl).filter((k) => k !== 'version' && !DEVICE_SETTING_KEYS.includes(k));
            const mine = this.userData.settings;
            keys.filter((k) => k !== '_updatedAt').forEach((k) => {
                const m = StorageAdapter._merge3(sl[k], mine[k], sm[k]);
                if (!m.ok) { lateSettings.push({ key: k }); return; }
                if (m.value === undefined) delete mine[k]; else mine[k] = m.value;
                // 相手の値は「自分の変更」ではないので、更新時刻の控え (ADR-137) にも入れる (次の保存で自分の時刻を付けない)
                if (this._syncedSnap) this._syncedSnap[k] = JSON.stringify(mine[k]);
            });
            // 更新時刻は項目ごとに新しい方 (丸ごと入れ替えると、送った後に手元で変えた項目の時刻が消える)
            const at = { ...(mine._updatedAt || {}) };
            Object.entries(sm._updatedAt || {}).forEach(([k, t]) => { if (!(at[k] > t)) at[k] = t; });
            if (Object.keys(at).length) mine._updatedAt = at;
        }
        // 端末内の控えにも入れる (saveUserData と同じ形。全書誌の写し libraryBooks は端末内に持たず、除外した本の書誌だけ
        // 残す・イシュー#675。「すべての本」はイシュー#662)
        this._ensureAllShelf();
        const persisted = { ...this.userData };
        if (persisted._storage) persisted._storage = this._storageForDevice(persisted._storage);
        try { localStorage.setItem('virtualBookshelf_userData', JSON.stringify(persisted)); } catch (e) {}
        if (lateNotes.length) this._holdLateConflict({ path: 'private/notes.json', conflicts: lateNotes });
        else if (lateSettings.length) this._holdLateConflict({ path: 'private/settings.json', conflicts: lateSettings });
    }

    /** 送っている途中に手元で変えた所を、相手も違う値に変えていた (イシュー#1218)。保存先の中身と端末の控えは合わせた後で同じになっていて、
     *  次の保存は食い違いに気づけず相手の値を黙って消すので、ここで食い違いの印を付ける。印は端末に残り (読み直しても消えない)、
     *  次の保存が送らずに選ぶ箱を出す。at = 箱に何の事かを出す所 ({ path, conflicts }) */
    _holdLateConflict(at) {
        if (SyncConfigManager.pageMoved({ quiet: true })) return; // 印は今の保存先に付く。別のタブで替わった後の保存先には付けない
        SyncConfigManager.markConflict();
        this._syncConflictAt = at;
        this._scheduleSync();
        // ひとことの欄で変換の途中なら、箱を出さずに待つ (変換が切れる)。終わりの input を受け、その字を手元へ書いてから出す
        const inp = [...document.querySelectorAll('.art-fs-memo, .note-textarea')].find((el) => el.memoComposing);
        if (!inp || this._conflictNotified) return;
        this._conflictNotified = true;
        inp.addEventListener('compositionend', () => setTimeout(() => {
            window.PendingSave.flush(`book-note:${inp.dataset.asin}::all`);
            if (typeof this._artSettlePendingMemos === 'function') this._artSettlePendingMemos(inp.dataset.asin);
            this._conflictNotified = false;
            this._handleSyncConflict();
        }, 0), { once: true });
    }

    /** 読み直した短文メモを、開いたままの本の詳細の欄へ反映する (打っている途中の欄は触らない・イシュー#616)。
     *  カーソルが在るだけの欄は当て直す。古い字のまま続けて打つと、相手の字を黙って消す (記事の欄の #1163 と同じ・イシュー#1218)。
     *  起動の1段目で端末内の版のまま開いた詳細は、showBookDetail が同じ本だと何もしない (#330) ため古いまま残り、
     *  そこで書くと保存先の新しい短文メモ (別の端末の変更) を上書きしてしまう。
     *  #611 の案A と同じ型 (_applyDetailMemoEverywhere): ガードは外さず、描画と同じ値 (notes[asin].memo) で部品だけを書き換える */
    _refreshOpenDetailMemo() {
        if (!this.bookshelfManager) return;
        document.querySelectorAll('.note-textarea[data-scope="all"][data-asin]').forEach((ta) => {
            if (ta.memoComposing || window.PendingSave.has(`book-note:${ta.dataset.asin}::all`)) return;
            const memo = this.bookshelfManager.resolveMemo(ta.dataset.asin);
            if (ta.value === memo) return;
            const at = ta.selectionStart === ta.value.length ? memo.length : Math.min(ta.selectionStart, memo.length);
            ta.value = memo;
            if (ta === document.activeElement) ta.setSelectionRange(at, at);
        });
        if (typeof this._refreshBookInfo === 'function') this._refreshBookInfo(); // タイトル・著者・購入日 (イシュー#1212)
        if (typeof this._renderDetailNoteState === 'function') this._renderDetailNoteState(); // ひとことの状態 (イシュー#1204)
        if (typeof this._detailMemoSync === 'function') this._detailMemoSync({ reread: true }); // 読書ノートの中身 (イシュー#1204)
        // 記事の本棚ブロック・本ブロックのひとことの欄 (イシュー#1163)。カーソルが在るだけの欄も当て直す。
        // 打っている途中 (保存の予約が在る・変換中・まだ送っていない編集が在る) の字は置き換えず、相手の字と食い違う時は、
        // 保存先へ送るのを止めて、書き込みの衝突と同じ箱で選んでもらう
        document.querySelectorAll('.art-fs-memo[data-asin]').forEach((inp) => {
            const asin = inp.dataset.asin;
            const memo = this.bookshelfManager.resolveMemo(asin);
            if (memo === inp.memoBase || memo === inp.value) { inp.memoBase = memo; return; }
            const edit = this._artMemoEdits && this._artMemoEdits.get(asin);
            const unsent = !!edit && edit.seq === (this._syncOkSeq || 0) && inp.memoBase !== edit.from;
            if (!inp.memoComposing && !unsent && !(this._artMemoTimers && this._artMemoTimers.has(asin))) {
                const focused = inp === document.activeElement;
                const at = inp.selectionStart === inp.value.length ? memo.length : Math.min(inp.selectionStart, memo.length);
                inp.value = memo;
                inp.memoBase = memo;
                if (focused) inp.setSelectionRange(at, at);
                return;
            }
            SyncConfigManager.markConflict();
            this._syncConflictAt = { path: 'private/notes.json', conflicts: [{ asin, field: 'memo' }] };
            const ask = () => {
                this._conflictNotified = false;
                this._artScheduleMemoSave(asin, inp.value);
                this._artSettlePendingMemos(asin);
                this._handleSyncConflict();
            };
            if (!inp.memoComposing) { ask(); return; }
            // 変換の途中は箱を出さない (変換が切れる)。終わりの input を受けてから出す
            this._conflictNotified = true;
            inp.addEventListener('compositionend', () => setTimeout(ask, 0), { once: true });
        });
    }

    // 書き込みで衝突した時の選択 (イシュー#616)。読込時と同じく、読み込む・上書き・書き出すの3つ (保存先の種類によらない)。
    // 上書きは同じページのまま保存先を読み直してから書く。GitHub は読み直しのたびに tree の控えを取り直す (イシュー#645)
    _showConflictDialog(source) {
        return this._showConflictChoiceDialog('sync-conflict-dialog', source, ['remote', 'local', 'export'], this._conflictPlace(this._syncConflictAt));
    }

    _syncLabel() {
        if (this.syncMethod === 'github') {
            const a = this.storage && this.storage.adapter;
            if (a && a.owner && a.repo) return `${a.owner}/${a.repo}@${a.branch}`;
            return 'GitHub';
        }
        if (this.syncMethod === 'hub') {
            return 'Asayake アカウント';
        }
        return this.obsidianDirHandle ? this.obsidianDirHandle.name : '';
    }

    // 設定の同期欄の、フォルダの名前と保存状態を書く。保存状態の行は3つの保存先に共通で、保存の失敗・書くのを止めている間は
    // _renderSyncState が _syncFail を先に見る (イシュー#657)。ここで控えた状態は、失敗が解けた時に戻る先
    updateSyncStatus(state, folderName = '', detail = '') {
        this._applySyncStatus(state, folderName, detail);
        this._renderSyncState();
    }

    _applySyncStatus(state, folderName = '', detail = '') {
        // 保存先へ書くのを止めている間 (読込時の3択をまだ選んでいない・イシュー#639) は「保存済み」と言わず理由を出す。
        // 読み込んだ後の 'synced' (フォルダを選んだ時・起動時の読み込み) が、止めている表示を上書きしないようにここで受ける
        const holdReason = this._loadConflictHold ? 'load-conflict' : (SyncConfigManager.conflict() ? 'sync-conflict' : null);
        if (state === 'synced' && holdReason) {
            state = 'held';
            detail = window.SyncFailure.classify(window.SyncFailure.holdError(holdReason), this.syncMethod).detail;
        }
        this._syncStatusBase = { kind: state, detail };
        if (state === 'synced') this._syncSavedAt = Date.now();
        const pathEl = document.getElementById('obsidian-sync-path');
        if (!pathEl) return;
        const reconnect = state === 'reconnect';
        pathEl.textContent = state === 'disconnected' ? '未選択' : reconnect ? `${folderName || ''}（要再接続）` : folderName;
        pathEl.title = state === 'disconnected' ? '' : (folderName || '');
        pathEl.classList.toggle('is-error', reconnect);
        this._reflectFolderUseRow(); // 保存先をこの端末のフォルダに変える途中なら、選んだフォルダの名前か「未選択」に直す
    }

    // 旧 _updateExportDirDisplay は R-2 で廃止 (公開出力先は同期先の public/ に統合)

    // --- end Obsidian Folder Sync methods ---

    // exportUserData function removed - replaced with exportUnifiedData

    autoSaveUserDataFile() {
        // BookManagerから書籍データを取得
        const bookManager = window.bookManager;
        const books = {};
        
        // 書籍データを統合形式に変換
        if (bookManager && bookManager.library && bookManager.library.books) {
            bookManager.library.books.forEach(book => {
                const asin = book.asin;
                books[asin] = {
                    title: book.title,
                    authors: book.authors,
                    acquiredTime: book.acquiredTime,
                    readStatus: book.readStatus,
                    productImage: book.productImage,
                    source: book.source,
                    addedDate: book.addedDate,
                    memo: this.userData.notes[asin]?.memo || '',
                    rating: this.userData.notes[asin]?.rating || 0
                };
            });
        }

        const backupData = {
            exportDate: new Date().toISOString(),
            books: books,
            bookshelves: this.userData.bookshelves,
            settings: this.userData.settings,
            bookOrder: this.userData.bookOrder,
            stats: {
                totalBooks: Object.keys(books).length,
                notesCount: Object.keys(this.userData.notes).length
            },
            version: '2.0'
        };
        
        const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'library.json';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        console.log('library.jsonファイルを自動生成しました');
    }

    updateBookshelfSelector() {
        // 本棚切替は左サイドバーツリーに一本化 (bookshelf-selector popover は 2026-06-07 撤去)。
        // PC v2: 左サイドバーツリーを更新
        this._renderSidebarTree();
        // ダッシュボードも再描画 (本棚ハイライトウィジェットや、カウンターが本棚数に依存するため)
        if (this.dashboard && document.body.classList.contains('app-view-main')) {
            this.dashboard.render();
        }
    }

    // 蔵書の中身 (冊数) が変わった後に呼ぶ共通の描き直し (イシュー#605)。取込・手で追加・除外・除外の取り消し・
    // 一括除外・削除の最後から呼ぶ。並べ替え・絞り込みの経路 (updateStats) には入れない。
    // 評価の変更と、本の詳細からの本棚への追加・本棚から外す操作の最後からも呼ぶ (イシュー#615)。ホームの評価分布・
    // 未評価・本棚別 Top5 と左ツリーの本棚の冊数は、ここを通さないと再読込まで古いまま残る。
    // (1) all 本棚の books を bookOrder.all と同じ配列に揃え直す。除外・削除は bookOrder.all を filter で別の配列に
    //     置き換えるため、揃えないと左ツリーの「すべての本」が除外・削除した本まで数えたまま残る
    //     (読込時も bookOrder[shelf.id] = shelf.books で同じ配列にしている)。all 本棚を置くのも揃えるのも _ensureAllShelf (イシュー#636・#662)。
    // (2) 左ツリーと、ホーム表示中ならダッシュボード (蔵書 N 冊・蔵書数・蔵書0の案内) を描き直す。
    _onLibraryChanged() {
        this._ensureAllShelf();
        this._refreshSettingsNow(); // 設定の節の一覧の「登録 N冊・除外 N冊」(イシュー#1113)
        // イシュー#942 (K3): 蔵書・★が変わったら自動の本棚の控えを捨て、開いていれば一覧を描き直す (★を5から外すと即座に外れる・§5)
        const reg = this._smartShelves();
        if (reg && typeof reg.invalidate === 'function') reg.invalidate();
        this.updateBookshelfSelector();
        if (this.pendingImportBooks && !this._importBusy) this._refreshImportPick(); // 選んでいる途中の一覧 (js/screens/import.js)
        if (this._smartShelfOf(this.currentBookshelf) && document.body.classList.contains('app-view-bookshelf')) this.applyFilters();
    }

    // 「すべての本」(isSpecial の本棚) を、メモリの userData に必ず1つ置く (イシュー#636)。
    // 以前は最初の保存の書き出し (syncToObsidianFolder) で初めて作っていたため、初めての利用者がその前に記事の画面を
    // 開くと、引き出しの本棚が見つからず 0件で畳まれ、保存の後も戻らなかった (ツリーも「本棚がありません」のまま)。
    // 手元の userData が決まる所 (起動時・保存先の読込で手元を採った時・保存の書き出しの前) と _onLibraryChanged から呼ぶ。
    // 作る時の books は bookOrder.all と同じ配列にする。id は、本棚がある時はその id を _storage.allInternalId に揃える
    // (書き出しは all.json に _storage.allInternalId、bookshelves.json にメモリの本棚の id を書くため、揃えないと食い違う)。
    // _storage が無い時 (保存先へまだ書いていない) は作らない。
    // 既にある本棚の books も、呼ばれるたびに bookOrder.all と同じ配列に揃える (正本は all.json に書く bookOrder.all・イシュー#662)。
    // 起動時の JSON.parse と書き出しの bookOrder.all の置き換えで別の配列になり、本を足す・除外する経路は bookOrder.all だけを
    // 変えるため、揃えないとツリーの冊数・記事の引き出しと、saveUserData が端末へ書く控えが古いまま残っていた。
    _ensureAllShelf() {
        const ud = this.userData;
        if (!ud) return null;
        if (!Array.isArray(ud.bookshelves)) ud.bookshelves = [];
        if (!ud.bookOrder) ud.bookOrder = {};
        let shelf = ud.bookshelves.find(b => b.isSpecial);
        // bookOrder.all が無い時だけ、本棚の books から作る (本棚の books を空で上書きしない)
        if (!Array.isArray(ud.bookOrder.all)) ud.bookOrder.all = (shelf && Array.isArray(shelf.books)) ? shelf.books : [];
        // bookOrder.all は順序の正で、冊数を減らす正ではない。蔵書にあって bookOrder.all に無い本 (古い版の控え・旧形式の
        // 保存先など) は落とさず、蔵書の並びのまま末尾に足す。除外した本は蔵書から外れているので足さない (イシュー#662)
        const libBooks = this.bookManager && this.bookManager.library && this.bookManager.library.books;
        if (Array.isArray(libBooks) && libBooks.length) {
            const inOrder = new Set(ud.bookOrder.all);
            for (const b of libBooks) {
                if (b && b.asin && !inOrder.has(b.asin)) { ud.bookOrder.all.push(b.asin); inOrder.add(b.asin); }
            }
        }
        if (shelf) shelf.books = ud.bookOrder.all;
        if (!shelf) {
            shelf = {
                id: 'all',
                internalId: (ud._storage && ud._storage.allInternalId) || generateInternalId(),
                name: 'すべての本',
                iconName: 'library',
                isSpecial: true,
                parent: null,
                appliedPlugins: [],
                books: ud.bookOrder.all,
                notes: {}
            };
            ud.bookshelves.unshift(shelf);
        } else if (!shelf.internalId) {
            shelf.internalId = (ud._storage && ud._storage.allInternalId) || generateInternalId();
        }
        if (ud._storage) ud._storage.allInternalId = shelf.internalId;
        return shelf;
    }

    // replace: URL を新しく積まず今の段を置き換える (消えた本棚から移る時・イシュー#634)
    switchBookshelf(bookshelfId, { replace = false } = {}) {
        // イシュー#942 (K5): 頭が '~' の鍵は自動の本棚の予約。登録簿に無ければ開かない (題が空のまま全蔵書が出るのを防ぐ)
        if (this._isSmartKey(bookshelfId) && !this._smartShelfOf(bookshelfId) && !this.bookshelfManager?.getById?.(bookshelfId)) return;
        const keptPos = this._leaveShelfPos(bookshelfId); // 絞り込みを外す前に、今見えている所を控える (イシュー#1167)
        // 別の本棚へ移るときは前の本棚の絞り込みを持ち越さない
        // (見えない検索/評価フィルタが効き続けて「この本棚は空?」に見える事故の防止)
        if (bookshelfId !== this.currentBookshelf) this._resetFilters();
        // イシュー#259 (②差し戻し 2026-09-29): スマホ幅でドロワー(サイドバー)や⌘Kパレットを
        // 開いたまま本棚を選ぶと、それらを閉じる _closeDrawer/_closePalette が予約する
        // history.back() (_modalHistPop、「戻る」操作をモーダルクローズに割り当てる仕組み) が
        // 非同期に処理される一方、この後 router.navigateBookshelf() が同期的に location.hash へ
        // 新しい履歴エントリを積む。両者の実行順序はブラウザ/端末の速度依存で確定しないため、
        // setTimeout 等の時間待ちでは実機で再発しうる (②指摘)。back() 自体を呼ばせず、開いていた
        // ドロワー/パレットの履歴エントリをそのまま本棚のハッシュへ replaceState で書き換える
        // (履歴の深さを変えない = 戻るを1回押せば元のホームへ戻れる、実測: tmp/verify259/)。
        // イシュー#359 段階①: 上の判断 (開いていた面の段を本棚のハッシュへ replace で書き換える) は _navigateFromUi に
        // 一般化した (下部ナビ「ホーム」等の同型経路にも同じ扱いが要るため)。
        // 同じ本棚を既に表示中 (本詳細から「戻る」で来た hashchange 等) なら一覧を作り直さない
        // (800冊で約400ms = step2 の最重項目)。絞り込み・並び替えの変更は別経路 (applyFilters 直呼び) なので影響しない。
        const inShelf = bookshelfId === this.currentBookshelf && document.body.classList.contains('app-view-bookshelf');
        if (!inShelf) this._closeFloatingFaces(); // 前の本棚で開いた「…」や絞り込みの面を残さない (イシュー#1129)
        // イシュー#1103: プラグインが api.openBookshelf で開いて絞った一覧は、その時だけの物。利用者が本棚を開き直したら
        // (ホームから戻る・左の「すべての本」を押す) そのプラグインの絞り込みを外す。本の詳細から戻った時 (URL 由来で同じ一覧) は残す
        const opener = this._shelfOpenedBy;
        const reopened = !!opener && !(inShelf && this._suppressRouterUpdate);
        if (reopened) { this._shelfOpenedBy = null; this.pluginAPI?.resetActiveFilters?.(opener); }
        const sameShelf = inShelf && !reopened;
        this.currentBookshelf = bookshelfId;
        // 開いている本棚を開き直して絞りを外しただけなら、開いた時の動きは付けない
        if (!inShelf) this._drawShelfFor(keptPos);
        else if (!sameShelf) this.applyFilters();
        // 本棚ビューに切替
        this._setBodyView('bookshelf');
        if (!sameShelf) this._updateBookshelfViewTitle();
        this._shelfShown = bookshelfId;
        if (!inShelf) this._landShelfPos(keptPos);
        // PC v2: 左サイドバーツリーのハイライト更新
        this._updateSidebarActive();
        // Router 連携（_applyRoute 由来でない場合のみ URL を更新）
        if (this.router && !this._suppressRouterUpdate) {
            const bs = this.bookshelfManager?.getById?.(bookshelfId);
            const slug = bs?.slug || bookshelfId;
            this._navigateFromUi('bookshelf', slug, { replace });
            // イシュー#1111: 狭い幅では本の詳細が本棚の上に全面で重なる＝残すと URL だけ変わって本棚が見えない。閉じて本棚を見せる
            // (戻ると #book/ の着地でまた開く)。広い幅では詳細は右の列に残す (今までどおり)
            if (window.viewport?.isNarrow?.() && document.body.classList.contains('book-detail-pinned')) this._closeBookModalDom();
        }
        // 本を選択している間は、帯のボタンの表示 (本棚から外す等) を本棚に合わせて更新
        if (this.selectMode) { this._updateBulkBar(); if (!this._suppressRouterUpdate) this._syncSelectFace(); }
    }

    /**
     * ビュー切替: body クラスを app-view-{main|bookshelf} に
     */
    _setBodyView(view) {
        document.body.classList.remove('app-view-main', 'app-view-bookshelf');
        document.body.classList.add(`app-view-${view}`);
        if (view !== 'main') this.dashboard?.stopPicking?.(); // ホームの「移動先を押してください。」を残さない
        if (this.nav) this.nav.setView(view); // 段階③: 台帳の view (履歴は書かない)
        // モバイル: ビュー切替時はドロワーを閉じる
        this._closeDrawer();   // ビュー切替でドロワーを畳む (開いていなければ no-op)
        // ホームに戻ったら右ペインのピン留めも解除
        if (view === 'main') {
            document.body.classList.remove('book-detail-pinned');
            this._syncRightPane();
        }
        // イシュー#371/#373(案D): CSS側は display:none をやめ、ホーム表示中は transform で画面外へ
        // 移動するだけにした (切替コスト対策)。display:none 相当のアクセシビリティ挙動
        // (フォーカス/クリック/スクリーンリーダー対象外) は inert と aria-hidden の両方で明示的に保つ
        // (inert だけでも AT からは除外されるが、2026-10-26 ②指示によりホーム表示中に Tab で一覧へ
        // フォーカスが入らないことを二重に保証する)。
        const shelfView = document.getElementById('view-bookshelf');
        if (shelfView) {
            const hidden = (view !== 'bookshelf');
            shelfView.inert = hidden;
            if (hidden) shelfView.setAttribute('aria-hidden', 'true');
            else shelfView.removeAttribute('aria-hidden');
        }
        this._placeCheckingRow?.(); // 重ねている「確認中」の行を、替えた先の画面の頭へ合わせる
        // 左サイドバーの選択ハイライトを更新
        this._updateSidebarActive();
    }

    // ===== PC v2: ペイン制御 (UI-4) =====
    _initPaneControls() {
        // 永続化された折りたたみ状態を復元
        if (this._paneState().left) document.body.classList.add('left-collapsed');
        this._syncRightPane();

        // 折りたたみボタン
        const sidebarToggle = document.getElementById('sidebar-toggle-btn');
        const sidebarRestore = document.getElementById('sidebar-restore-btn');
        const detailToggle = document.getElementById('detail-toggle-btn');
        const detailRestore = document.getElementById('detail-restore-btn');

        if (sidebarToggle && !sidebarToggle._bound) {
            sidebarToggle._bound = true;
            sidebarToggle.addEventListener('click', () => this._togglePane('left'));
        }
        if (sidebarRestore && !sidebarRestore._bound) {
            sidebarRestore._bound = true;
            sidebarRestore.addEventListener('click', () => this._togglePane('left'));
        }
        if (detailToggle && !detailToggle._bound) {
            detailToggle._bound = true;
            detailToggle.addEventListener('click', () => this._togglePane('right'));
        }
        if (detailRestore && !detailRestore._bound) {
            detailRestore._bound = true;
            detailRestore.addEventListener('click', () => this._togglePane('right'));
        }

        // キーバインド: ⌘[ / ⌘] / ⌘\ (mac は metaKey, win/linux は ctrlKey・キーは js/ui/shortcuts.js の表)
        if (!this._paneKeysBound) {
            this._paneKeysBound = true;
            window.Shortcuts.on('pane.left', () => this._togglePane('left'));
            window.Shortcuts.on('pane.right', () => this._togglePane('right'));
            window.Shortcuts.on('pane.both', () => this._togglePane('both'));
        }

        // ホームナビボタン
        const homeBtn = document.querySelector('.sidebar-nav-item[data-nav="home"]');
        if (homeBtn && !homeBtn._bound) {
            homeBtn._bound = true;
            homeBtn.addEventListener('click', () => {
                if (this.router) this._navigateFromUi('main');
                else { this._setBodyView('main'); }
            });
        }

        // ブランドロゴ = ホーム (Web 慣習)。span 要素なのでキーボード操作も付与
        const brand = document.querySelector('.sidebar-brand');
        if (brand && !brand._bound) {
            brand._bound = true;
            brand.style.cursor = 'pointer';
            brand.setAttribute('title', 'ホーム');
            const goHome = () => { if (this.router) this._navigateFromUi('main'); else this._setBodyView('main'); };
            brand.addEventListener('click', goHome);
            window.KeyNav.pressable(brand, { label: 'ホーム' }); // Enter/Space は click と同じ (js/ui/key-nav.js)
        }
        this._bindBookListKeys();

        // モバイル UI (ドロワー / 下部ナビ / 詳細シート) の初期化
        this._initMobileNav();
    }

    // ===== モバイル UI (<=768px): ドロワー + 下部ナビ + 詳細フルシート =====

    // ドロワー開閉 (C-281 で関数に集約。旧: classList 直接操作が7箇所に散在し履歴統合が不可能だった)
    // イシュー#330: 「戻る/進む」で開き直す/閉じ直す時だけ、対象要素のCSS transitionを1回分だけ
    // 無効化して即座に表示・非表示する(開くアニメーションの二重見え対策)。ユーザー操作(タップ/ボタン)
    // 由来の通常の開閉では呼ばない=今までどおりアニメーションが残る。
    _histNoAnimOnce(el) {
        if (!el) return;
        el.classList.add('hist-no-anim');
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('hist-no-anim')));
    }

    _openDrawer() {
        // イシュー#330: 冪等化(安全策)。既に開いていれば何もしない。
        if (document.body.classList.contains('drawer-open')) return;
        document.body.classList.add('drawer-open');
        // 重なり管理役 (イシュー#367 step5): ドロワーは一時的な面 (kind:'sheet'・closeOthers・表示は body.drawer-open のまま)。
        // 管理役から閉じられた時 (別の面を開いた等) は onClose → _closeDrawer
        const side = document.getElementById('app-sidebar');
        if (side) this._overlays().open(side, { kind: 'sheet', hist: false, showClass: null, size: 'none', onOpen: 'closeOthers', onClose: () => this._closeDrawer() });
        this._surface().open('drawer', { close: (o) => this._closeDrawer(o) });
    }

    _closeDrawer({ fromHistory = false, silent = false } = {}) {
        // ビュー切替 (_setBodyView) から無条件に呼ばれるため、開いていない時は何もしない
        if (!document.body.classList.contains('drawer-open')) return;
        this._closeFloatingFaces(); // 引き出しの中のボタンから開いたメニューを残さない (イシュー#1129)
        // イシュー#330: 「戻る」で閉じ直す時(fromHistory)だけ、閉じるtransitionを無効化する
        // (iOSは戻るでもスナップショットを見せるため、スライドアウトも二重に見える・②決裁2026-10-23)。
        if (fromHistory) {
            this._histNoAnimOnce(document.getElementById('app-sidebar'));
            this._histNoAnimOnce(document.querySelector('.mobile-scrim'));
        }
        document.body.classList.remove('drawer-open');
        this._overlays().close('app-sidebar', { reason: fromHistory ? 'history' : 'button' }); // 重なり管理役 (イシュー#367 step5)
        if (silent) {
            // イシュー#259: 呼び出し元 (switchBookshelf) がこの直後に history.replaceState で
            // 履歴エントリを書き換えるため、ここでは history.back() を予約しない
            // (_modalHistStack からのみ静かに外す。DOM は既に上で閉じている)。
            const st = this._modalHistStack;
            if (st) { const i = st.findIndex((e) => e.id === 'drawer'); if (i !== -1) st.splice(i, 1); }
            return;
        }
        this._surface().close('drawer', { fromHistory });
    }

    _initMobileNav() {
        if (this._mobileNavBound) return;
        this._mobileNavBound = true;
        const body = document.body;

        // スクリム: タップでドロワーを閉じる
        const scrim = document.getElementById('mobile-scrim');
        if (scrim) scrim.addEventListener('click', () => this._closeDrawer());

        // 下部ナビ
        const nav = document.getElementById('mobile-bottom-nav');
        if (nav) nav.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-mobile-nav]');
            if (!btn) return;
            const action = btn.dataset.mobileNav;
            if (action === 'home') {
                this._closeDrawer();
                if (this.router) this._navigateFromUi('main'); else this._setBodyView('main');
            } else if (action === 'shelves') {
                if (body.classList.contains('drawer-open')) this._closeDrawer(); else this._openDrawer();
            } else if (action === 'search') {
                this._openPaletteFromUi(); // 引き出しを閉じてから開く (イシュー#765 で入口を1か所に集めた)
            } else if (action === 'settings') {
                // 閉じたドロワーの段は設定へ引き継がれる (_modalHistPush・イシュー#284 K2)
                this._closeDrawer();
                // 節を開いている時は一覧へ戻す (新しい段は積まない・イシュー#1113)
                if (this._topPageFace() === 'plugins-page') this._closePluginsPage();
                else if (this._overlays().has('settings-modal')) { if (!this._closePageOverSettings()) this._settingsToList(); }
                else this._openSettingsModal();
            }
        });

        // 詳細シートの戻る (スマホ)。PC の × (#book-detail-pc-close・イシュー#511 X1 P11) も同じ処理
        const back = document.getElementById('mobile-detail-back');
        if (back) back.addEventListener('click', () => this._exitBookDetail());
        const pcClose = document.getElementById('book-detail-pc-close');
        if (pcClose) pcClose.addEventListener('click', () => this._exitBookDetail());
        // PC (901px以上) だけ: Esc で本の詳細 (手元の資料) を閉じる。他の面が Esc で閉じた時 (defaultPrevented)
        // は二重に動かない。本詳細は .modal ではない (右ペインに inject) ため既存の全モーダル共通 Esc (685行)
        // には引っかからない=ここで個別に見る必要がある (イシュー#511 X1 P11: PCの本の詳細に×とEscを付ける)
        if (!this._bdPcEscBound) {
            this._bdPcEscBound = true;
            window.Surface.onEsc(document, (e) => {
                if (e.defaultPrevented) return;
                if (this._isHistMobile()) return; // スマホは既存の履歴統合(戻る/端スワイプ)が担う
                // 本の詳細は面の下の層。上に面が1枚でも在れば、その面が先に閉じるよう取らない
                // (この聞き手は起動時に付くため、後から付く面の Esc より先に走る)
                if (((this._overlays() && this._overlays().stack) || []).length) return;
                if (!document.body.classList.contains('book-detail-pinned')) return;
                this._exitBookDetail();
                e.preventDefault();
            });
        }

        // Esc でドロワーを閉じる
        if (!this._mobileEscBound) {
            this._mobileEscBound = true;
            document.addEventListener('keydown', (e) => {
                // イシュー#565: 共通 Esc が既に最前面を閉じた (defaultPrevented) 時は二重に戻らない
                if (window.Surface.isEsc(e) && !e.defaultPrevented && body.classList.contains('drawer-open')) {
                    this._closeDrawer();
                }
            });
        }

        // 一覧カードの hover ポップを長押しで表示 (タッチ端末)
        this._initBookPopLongPress();

        // はみ出しテキストのマーキーをリサイズで再評価 (debounce)
        if (!this._marqueeResizeBound) {
            this._marqueeResizeBound = true;
            let rt = null;
            window.addEventListener('resize', () => {
                clearTimeout(rt);
                rt = setTimeout(() => this._refreshMarquees(), 200);
            });
        }

        // リサイズで境界を越えたら「大きさ」選択肢の列数表示を更新する (イシュー#389)。
        // 特定の境界値へのmatchMediaではなく汎用resize(debounce)にする: 境界の数字はCSS側にしか
        // 持たず(_readMobileColsTable参照)、JS側はいつ再チェックしてもよいだけなので、
        // 上のマーキー再評価と同じ型を使う(②指摘2026-10-28: 固定値の重複を無くす)。
        if (!this._coverSizeResizeBound) {
            this._coverSizeResizeBound = true;
            let rt2 = null;
            window.addEventListener('resize', () => {
                clearTimeout(rt2);
                rt2 = setTimeout(() => this._updateCoverSizeOptionLabels(), 200);
            });
        }

        // 上部ステータスバー (#4 同期切断 / #5 更新あり) + pull-to-refresh
        this._initStatusBar();
        this._initPullToRefresh();
    }

    /**
     * タッチ端末で一覧カードの hover ポップ (.card-hover-pop = 星 + メモ) を
     * 「長押し」で表示する。マウスの :hover はタッチで誤動作/選択状態になるため、
     * タッチは長押し→ .show-pop 付与に一本化 (CSS 側で :hover はマウス端末限定)。
     * タッチだけの端末ではポップを作らない (_getStarVisibility) ので、走るのはタッチも出来るパソコンだけ (イシュー#1147)。
     */
    _initBookPopLongPress() {
        if (this._popLongPressBound) return;
        this._popLongPressBound = true;
        const container = document.querySelector('.app-main-pane') || document.body;
        let timer = null, sx = 0, sy = 0, pressed = null;
        const clearAll = () => document.querySelectorAll('.book-item.show-pop')
            .forEach(el => el.classList.remove('show-pop'));
        const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
        // 離した時: 長押しの印の400ms をここから数える (押している間に切れて、離した後の click で詳細が開かないように・イシュー#654)
        const release = () => {
            cancel();
            if (pressed) { this._startCardClickSwallowTimer(pressed); pressed = null; }
        };

        container.addEventListener('touchstart', (e) => {
            // 既に開いている pop 内の操作 (星タップ等) は素通し
            if (e.target.closest('.book-item.show-pop')) return;
            clearAll();
            const item = e.target.closest('.book-item');
            if (!item || !item.querySelector('.card-hover-pop')) return;
            if (document.body.classList.contains('select-mode')) return;
            this._disarmCardClickSwallow(item);
            const t = e.touches[0];
            sx = t.clientX; sy = t.clientY;
            timer = setTimeout(() => {
                timer = null;
                item.classList.add('show-pop');
                this._armCardClickSwallow(item, false);   // 直後の click(詳細) を抑制 (400ms は離した時から)
                pressed = item;
            }, 450);
        }, { passive: true });

        container.addEventListener('touchmove', (e) => {
            if (!timer) return;
            const t = e.touches[0];
            if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) cancel(); // スクロール
        }, { passive: true });

        container.addEventListener('touchend', release, { passive: true });
        container.addEventListener('touchcancel', release, { passive: true });
    }

    _togglePane(which) {
        const body = document.body;
        if (which === 'left') {
            body.classList.toggle('left-collapsed');
        } else if (which === 'right') {
            body.classList.toggle('right-collapsed');
        } else if (which === 'both') {
            const anyCollapsed = body.classList.contains('left-collapsed') || body.classList.contains('right-collapsed');
            if (anyCollapsed) {
                body.classList.remove('left-collapsed', 'right-collapsed');
            } else {
                body.classList.add('left-collapsed', 'right-collapsed');
            }
        }
        this._savePaneState(which === 'both' ? ['left', 'right'] : [which]);
    }

    // 利用者が選んだ左右の列の開閉 (true = 畳む)。body の class は「今の見た目」で、右の列は本を開いている間だけ選びと違う事がある (イシュー#1129)
    _paneState() {
        const s = this.userData?.settings?.paneState || {};
        return { left: !!s.left, right: !!s.right };
    }

    // 利用者が開閉した側だけを覚える。呼ぶのは _togglePane (つまみ・キー・⌘K) だけ
    _savePaneState(sides) {
        if (!this.userData) return;
        if (!this.userData.settings) this.userData.settings = {};
        const next = this._paneState();
        for (const side of sides) next[side] = document.body.classList.contains(`${side}-collapsed`);
        this.userData.settings.paneState = next;
        this.saveUserData({ deviceOnly: true });
    }

    // 右の列の見た目を合わせる: 本を開いている間は開く・開いていなければ利用者の選びに戻す (設計書24 K-4)
    _syncRightPane() {
        const reading = document.body.classList.contains('book-detail-pinned');
        document.body.classList.toggle('right-collapsed', !reading && this._paneState().right);
    }

    // ===== PC v2: 本棚ツリー (UI-1 + UI-2) =====

    // 親キーの正規化: 「ルート(ALL 直下)」を表す値 (null/''/undefined/'all'/ALL の internalId・slug)
    // を全て null に畳む。同期時にルート本棚の parent が allInternalId で書かれるため、編集フォームの
    // 親比較で null と allInternalId が食い違い、毎回 reparent 確認が出るのを防ぐ。
    _normalizeParentKey(p) {
        if (!p || p === 'all') return null;
        const bm = this.bookshelfManager;
        const allInternalId = (bm && bm.getAllInternalId && bm.getAllInternalId())
            || this.userData?._storage?.allInternalId;
        if (allInternalId && p === allInternalId) return null;
        const all = bm && bm.getBySlug && bm.getBySlug('all');
        if (all && (p === all.internalId || p === all.id)) return null;
        return p;
    }

    // 親変更を確認ダイアログ付きで適用 (ツリー D&D / 編集フォーム 共用)。成功で true。
    async _applyReparentWithConfirm(internalId, newParentId) {
        const bm = this.bookshelfManager;
        const prev = bm.previewReparent(internalId, newParentId);
        if (!prev.valid) { toast('' + (prev.reason || '移動できません。')); return false; }
        const bs = bm.getById(internalId);
        const parent = bm.getById(newParentId);
        const parentName = parent ? bm.getShelfTextLabel(parent) : ((bm.getBySlug('all') || {}).name || 'すべての本');
        const bsLabel = bm.getShelfTextLabel(bs); // イシュー#746: 確認の文は親からのパス
        let msg = `「${bsLabel}」を「${parentName}」の下へ移動します。\n`;
        if (prev.targetShelves && prev.targetShelves.length > 0) {
            const lines = prev.targetShelves.map(t => `　・${t.key ? bm.getShelfTextLabel(t.key) : t.name}: +${t.addCount} 冊`).join('\n');
            msg += `\n「子は親の本の中から持つ」制約を保つため、` +
                   `「${bsLabel}」と子の本棚の本が、移動先の親の本棚にも入ります。\n${lines}`;
        }
        const ok = await confirmDialog({ title: '本棚を移動', message: msg, okLabel: '移動する' });
        if (!ok) return false;
        try {
            bm.reparent(internalId, newParentId);
        } catch (e) {
            toast('' + e.message);
            return false;
        }
        return true;
    }

    // ===== Header Icon Override (localStorage、全ヘッダーアイテム共通) =====
    //
    // ヘッダーボタンのアイコンをユーザが自由に変更できる。プラグインも静的アイテムも全て同じ
    // 体系で扱う。
    //
    // key 体系:
    //   - 静的: 'back-to-main', 'bookshelf-selector', 'manage-bookshelves', ...
    //   - 状態切替: 'overview-display:images', 'overview-display:text'
    //     (view-toggle:* は T03 のツールバー4動詞化でボタンごと廃止)
    //   - プラグイン: 'plugin:<id>'
    static HEADER_ICON_OVERRIDES_KEY = 'bookshelf_headerIconOverrides_v1';

    // ===== Icon Picker (Lucide 共通) =====
    /**
     * IconPicker を開く。選択結果は Promise<string|null> で返す (キャンセル/クリア時は null)。
     * @param {object} opts - { title, current, candidates }
     */
    openIconPicker(opts = {}) {
        return new Promise((resolve) => {
            const modal = document.getElementById('icon-picker-modal');
            const titleEl = document.getElementById('icon-picker-title');
            // 共通
            const cancelBtn = document.getElementById('icon-picker-cancel');
            const closeBtn = document.getElementById('icon-picker-modal-close');
            const clearBtn = document.getElementById('icon-picker-clear');
            const tabs = Array.from(document.querySelectorAll('.icon-picker-tab'));
            const tabContents = Array.from(document.querySelectorAll('.icon-picker-tab-content'));
            // Lucide tab
            const lucideGrid = document.getElementById('icon-picker-grid');
            const lucideInput = document.getElementById('icon-picker-lucide-input');
            const lucidePreview = document.getElementById('icon-picker-lucide-preview');
            const lucideUseBtn = document.getElementById('icon-picker-lucide-use');
            const lucidePane = lucideInput.closest('.icon-picker-tab-content');
            // Text tab
            const textGrid = document.getElementById('icon-picker-text-grid');
            const textInput = document.getElementById('icon-picker-text-input');
            const textPreview = document.getElementById('icon-picker-text-preview');
            const textUseBtn = document.getElementById('icon-picker-text-use');
            if (!modal || !lucideGrid) { resolve(null); return; }

            const title = opts.title || 'アイコンを選択';
            const current = opts.current || null;
            const candidates = opts.candidates || (window.BOOKSHELF_PICKER_DEFAULTS || Object.keys(window.LUCIDE_ICONS || {}));
            titleEl.textContent = title;

            // 初期化
            lucideInput.value = '';
            lucidePreview.innerHTML = '';
            lucideUseBtn.disabled = true;
            lucideUseBtn.dataset.pendingValue = '';
            textInput.value = '';
            textPreview.innerHTML = '';
            textUseBtn.disabled = true;
            textUseBtn.dataset.pendingValue = '';

            // タブ切替
            const activateTab = (name) => {
                tabs.forEach(t => t.classList.toggle('is-active', t.dataset.tab === name));
                tabContents.forEach(c => {
                    if (c.dataset.tabContent === name) c.removeAttribute('hidden');
                    else c.setAttribute('hidden', '');
                });
                setTimeout(() => {
                    if (name === 'lucide') lucideInput.focus();
                    else textInput.focus();
                }, 30);
            };
            // 初期タブは「文字アイコン」が current か判定して切替
            const isCurrentLucide = current && /^[a-z][a-z0-9-]*$/.test(current);
            activateTab(isCurrentLucide || !current ? 'lucide' : 'text');

            // セル生成
            const cellHtml = (value, isSel) => `
                <button type="button" class="icon-picker-cell${isSel ? ' is-selected' : ''}" data-icon-value="${BookshelfEscape.escapeHtml(value)}" title="${BookshelfEscape.escapeHtml(value)}">
                    ${window.renderIcon(value, { size: 22 })}
                    <span class="icon-picker-cell-name">${BookshelfEscape.escapeHtml(value)}</span>
                </button>
            `;

            // ===== Lucide tab: 履歴 (Lucide 名のみ) + おすすめ =====
            // exact = 打った名前がそのまま絵の名前に当たるかの確かめの結果: 当たった名前 / null = 当たらない / undefined = 確かめの途中
            let lucideHtml = null;
            const renderLucideGrid = (filter, exact) => {
                const q = (filter || '').trim().toLowerCase();
                const recents = (window.getIconRecents ? window.getIconRecents() : [])
                    .filter(v => /^[a-z][a-z0-9-]*$/.test(v)); // Lucide 名のみ
                const filterFn = (v) => !q || v.toLowerCase().includes(q);
                const recentList = recents.filter(filterFn);
                const candList = candidates.filter(filterFn).filter(v => !recents.includes(v));
                let html = '';
                // 見本に絵が出ている名前は、履歴とおすすめに無くても下の並びから選べるようにする
                if (exact && !recentList.includes(exact) && !candList.includes(exact)) {
                    html += `<div class="icon-picker-section">${cellHtml(exact, exact === current)}</div>`;
                }
                if (recentList.length > 0) {
                    html += `<div class="icon-picker-section-label">履歴</div>`;
                    html += `<div class="icon-picker-section">${recentList.map(v => cellHtml(v, v === current)).join('')}</div>`;
                }
                if (candList.length > 0) {
                    html += `<div class="icon-picker-section-label">★ おすすめ</div>`;
                    html += `<div class="icon-picker-section">${candList.map(v => cellHtml(v, v === current)).join('')}</div>`;
                }
                // 確かめの途中で当たりが無い間は、前の並びを残す (空にすると並びが縮み、下のボタンが上下に動く)
                if (!html && exact === undefined) return;
                if (!html && exact === null) html = '<div class="cmdk-empty"><div>該当なし</div><button type="button" class="btn btn-secondary icon-picker-search-clear">検索の語を消去</button></div>';
                if (html === lucideHtml) return; // 確かめが終わっても中身が同じなら描き直さない (押している途中のボタンを作り直さない)
                lucideHtml = html;
                lucideGrid.innerHTML = html;
            };
            renderLucideGrid('');

            // Lucide 直接入力プレビュー (見本は絵と名前だけ。当たらない事は下の並びの「該当なし」が言う)
            let lucideTimer = null;
            let lucideSeq = 0;
            const updateLucidePreview = () => {
                clearTimeout(lucideTimer);
                const mySeq = ++lucideSeq; // 前の字の確かめが後から届いても描かない
                const raw = lucideInput.value.trim().toLowerCase();
                lucidePreview.innerHTML = '';
                lucideUseBtn.disabled = true;
                lucideUseBtn.dataset.pendingValue = '';
                if (!raw) { renderLucideGrid(''); return; }
                // Lucide 名の形でない字 (日本語など) は、確かめるまでもなく当たらない
                if (!/^[a-z][a-z0-9-]*$/.test(raw)) { renderLucideGrid(raw, null); return; }
                // 検索フィルタはリアルタイム
                renderLucideGrid(raw);
                lucideTimer = setTimeout(async () => {
                    const inner = await window.resolveIcon(raw);
                    if (mySeq !== lucideSeq) return;
                    renderLucideGrid(raw, inner ? raw : null);
                    if (!inner) return;
                    lucidePreview.innerHTML = window.icon(raw, { size: 24 }) + `<span class="icon-picker-preview-name">${raw}</span>`;
                    lucideUseBtn.disabled = false;
                    lucideUseBtn.dataset.pendingValue = raw;
                }, 250);
            };
            // 欄の × と、0件の［検索の語を消去］。押してもフォーカスを欄に残す (スマホのキーボードを閉じない)
            const clearSel = '.clear-x, .icon-picker-search-clear';
            const keepLucideFocus = (e) => { if (e.target.closest(clearSel)) e.preventDefault(); };
            const onLucideSearchClear = (e) => {
                if (!e.target.closest(clearSel)) return;
                lucideInput.value = '';
                updateLucidePreview();
                lucideInput.focus({ preventScroll: true });
            };

            // ===== Text tab: 履歴 (任意文字のみ) =====
            const renderTextGrid = () => {
                const recents = (window.getIconRecents ? window.getIconRecents() : [])
                    .filter(v => !/^[a-z][a-z0-9-]*$/.test(v)); // Lucide 以外
                if (recents.length === 0) {
                    textGrid.innerHTML = '<p style="color:var(--muted);padding:0.5rem;font-size:0.85rem;">履歴はまだありません。</p>';
                    return;
                }
                let html = '<div class="icon-picker-section-label">履歴</div>';
                html += `<div class="icon-picker-section">${recents.map(v => cellHtml(v, v === current)).join('')}</div>`;
                textGrid.innerHTML = html;
            };
            renderTextGrid();

            // Text 直接入力プレビュー (即時、CDN 不要)
            const updateTextPreview = () => {
                const raw = textInput.value;
                if (!raw || !raw.trim()) {
                    textPreview.innerHTML = '';
                    textUseBtn.disabled = true;
                    textUseBtn.dataset.pendingValue = '';
                    return;
                }
                const v = raw.trim();
                textPreview.innerHTML = window.renderTextIcon(v, { size: 28 }) + `<span class="icon-picker-preview-name">${BookshelfEscape.escapeHtml(v)}</span>`;
                textUseBtn.disabled = false;
                textUseBtn.dataset.pendingValue = v;
            };

            // ===== イベントハンドラ =====
            const cleanup = ({ fromHistory = false } = {}) => {
                this._overlays().close('icon-picker-modal', { reason: fromHistory ? 'history' : 'button' });
                this._surface().close('icon-picker-modal', { fromHistory });
                lucideGrid.removeEventListener('click', onLucideGridClick);
                textGrid.removeEventListener('click', onTextGridClick);
                ['pointerdown', 'mousedown'].forEach((t) => lucidePane.removeEventListener(t, keepLucideFocus));
                lucidePane.removeEventListener('click', onLucideSearchClear);
                lucideInput.removeEventListener('input', updateLucidePreview);
                lucideInput.removeEventListener('keydown', onLucideKey);
                lucideUseBtn.removeEventListener('click', onLucideUse);
                textInput.removeEventListener('input', updateTextPreview);
                textInput.removeEventListener('keydown', onTextKey);
                textUseBtn.removeEventListener('click', onTextUse);
                tabs.forEach(t => t.removeEventListener('click', onTabClick));
                cancelBtn.removeEventListener('click', onCancel);
                closeBtn.removeEventListener('click', onCancel);
                clearBtn.removeEventListener('click', onClear);
                clearTimeout(lucideTimer);
                lucideSeq++; // 閉じた後に届いた確かめの結果で、次に開いた画面を書き換えない
            };
            const finish = (value) => {
                cleanup();
                if (value && window.pushIconRecent) window.pushIconRecent(value);
                resolve(value);
            };
            const onLucideGridClick = (e) => {
                const cell = e.target.closest('.icon-picker-cell');
                if (cell) finish(cell.dataset.iconValue);
            };
            const onTextGridClick = (e) => {
                const cell = e.target.closest('.icon-picker-cell');
                if (cell) finish(cell.dataset.iconValue);
            };
            const onLucideUse = () => {
                const v = lucideUseBtn.dataset.pendingValue;
                if (v) finish(v);
            };
            const onTextUse = () => {
                const v = textUseBtn.dataset.pendingValue;
                if (v) finish(v);
            };
            const onLucideKey = (e) => { if (e.key === 'Enter' && !window.Surface.isComposing(e) && !lucideUseBtn.disabled) { e.preventDefault(); onLucideUse(); } };
            const onTextKey   = (e) => { if (e.key === 'Enter' && !window.Surface.isComposing(e) && !textUseBtn.disabled)   { e.preventDefault(); onTextUse();   } };
            const onTabClick = (e) => {
                const t = e.currentTarget;
                activateTab(t.dataset.tab);
            };
            const onCancel = () => { cleanup(); resolve(null); };
            const onClear = () => { cleanup(); resolve(''); };

            lucideGrid.addEventListener('click', onLucideGridClick);
            textGrid.addEventListener('click', onTextGridClick);
            ['pointerdown', 'mousedown'].forEach((t) => lucidePane.addEventListener(t, keepLucideFocus));
            lucidePane.addEventListener('click', onLucideSearchClear);
            lucideInput.addEventListener('input', updateLucidePreview);
            lucideInput.addEventListener('keydown', onLucideKey);
            lucideUseBtn.addEventListener('click', onLucideUse);
            textInput.addEventListener('input', updateTextPreview);
            textInput.addEventListener('keydown', onTextKey);
            textUseBtn.addEventListener('click', onTextUse);
            tabs.forEach(t => t.addEventListener('click', onTabClick));
            cancelBtn.addEventListener('click', onCancel);
            closeBtn.addEventListener('click', onCancel);
            clearBtn.addEventListener('click', onClear);

            // 重なり管理役 (イシュー#367): 中 (md・②決裁 2026-10-26: sm だと列が減って縦に伸び選びにくい)。
            // 親候補 (本棚フォーム等) の上に data-layer で積まれる (旧 CSS の z-index: 99999 !important は撤去)。
            // 履歴は従来どおり _modalHistPush/Pop (hist:false)
            this._overlays().open(modal, { kind: 'modal', size: 'md', hist: false });
            // スマホ戻る: キャンセル扱いで閉じる (Promise を必ず resolve する)
            this._surface().open('icon-picker-modal', { close: (o) => { cleanup(o); resolve(null); }, extra: { pickerTitle: title, pickerCurrent: current } });
        });
    }

    // 設定 master-detail のカテゴリ定義 (順序 = 一覧/レールの並び)。ADR-047 P2。
    // イシュー#442: 公開の項目は公開パネル (push) に在る。この一覧には置かない(二重入口防止)
    static SETTINGS_CATEGORIES = [
        { id: 'account-section',  icon: 'user-circle',      label: 'アカウント',        group: 1 },
        { id: 'sync-section',     icon: 'folder-cog',       label: '同期',              group: 1 },
        { id: 'library-section',  icon: 'library',          label: '蔵書',              group: 1 },
        { id: 'display-section',  icon: 'layout-dashboard', label: '表示',              group: 2 },
        { id: 'longmemo-section', icon: 'notebook-pen',     label: 'Kindle・読書ノート', group: 2 },
        { id: 'plugins-section',  icon: 'puzzle',           label: 'プラグイン',        group: 2, page: true }, // 節でなく専用のページ (#/plugins)
        { id: 'guide-section',    icon: 'book-open',        label: 'ヘルプ・開発資料',  group: 3 },
        { id: 'about-section',    icon: 'info',             label: 'アプリ情報',        group: 3 },
        { id: 'admin-section',    icon: 'shield',           label: '管理者',            group: 3 },
    ];

    // ===== ハブ容量アラート (WP-B3/B4) =====
    // 使用率のしきい値判定 (純関数・E2E とロジックを共有するため static)
    //   null=非表示 / 'warn'=80%↑ / 'strong'=95%↑ / 'over'=Free で上限超過 (降格後の保存不能状態)
    static usageAlertLevel(used, quota, plan) {
        if (!(quota > 0)) return null;
        if (used > quota && plan !== 'plus') return 'over';
        const ratio = used / quota;
        if (ratio >= 0.95) return 'strong';
        if (ratio >= 0.8) return 'warn';
        return null;
    }
    // ===== Header customization (V6: square icon buttons, linear flow, vertical drag&drop editor) =====
    //
    // レイアウト構造:
    //   { items: [{ id, key }] }
    // - id は placement 単位の一意値
    // - 全アイテム duplicatable: false (1つのボタンに状態が紐づくため)
    // - プラグインボタン (plugin:<id>) は duplicatable: false 扱い (1配置のみ)
    // - needsBookshelf: メインビューでは disabled 表示 (現状 plugin: のみ運用)
    // 組込ヘッダーアイテムは廃止 (ADR-047 P1)。本棚管理は撤去 (⌘K)、設定はフッターへ移設。
    // #header-controls は有効プラグインの UI ボタン (plugin:<id>) 専用の受け皿になった。
    // 旧 back-to-main / bookshelf-selector / overview-display も既に撤去済み (2026-06-07)。
    static HEADER_ITEMS_META = {};
    static HEADER_LAYOUT_STORAGE_KEY = 'headerLayoutV8';

    // 画面が替わる時に、浮く物 (メニューと、絞り込み・表示・検索の面) を全部閉じる口 (イシュー#1129)。戻る・進むの着地、ホームや別の本棚へ
    // 移る時、引き出しを閉じる時、設定・記事の画面を開く時に呼ぶ。閉じるのは履歴に段の無い popover・menu だけ
    // (段の在る面は台帳が閉じる。確認の箱や打ちかけの小窓は触らない)
    _closeFloatingFaces() {
        const ov = this._overlays(), staged = new Set((this.nav ? this.nav.state.faces : []).map((f) => f.id));
        ov.stack.filter((f) => ['popover', 'menu'].includes(f.kind) && !staged.has(f.id)).reverse()
            .forEach((f) => ov.close(f.id, { reason: 'closeOthers' }));
    }

    // 設定等の面を開く前に「移る前に閉じる」側の面を畳む (設計案 19 §6-4・イシュー#367)。閉じるのは一時的な面
    // (管理役の popover/menu・未移行の公開パネル=記事エディタの上の 1 段) だけで、公開記事モーダル (多段) は閉じずに
    // 設定を上に積む: 管理役の面は data-layer で未移行の .modal より上に出るので、どの入口から来ても設定が最前面になる。
    // (多段をまとめて閉じてから開くと、NavState の go(-k) 合流が 1 段しか引き継げず着地時に設定が巻き戻される = SP390 で実測)。
    // 同じパターン (設定へ移る入口) は全て _openSettingsModal を通るので、閉じ方はここだけ
    _closeOverlaysForTransition() {
        this._closeFloatingFaces();
        // イシュー#760: ドロワー (本棚) から設定へ移る時もドロワーを閉じる (下のナビの「設定」と同じ・段は設定へ引き継がれる
        // #284 K2)。閉じずに設定を重ねると、← ホームで閉じた時にドロワーが開いたまま残っていた
        this._closeDrawer();
        if (typeof this._artCloseTargetSheet === 'function') this._artCloseTargetSheet(); // イシュー#1065: 「送り先の設定」から設定へ移る時
        if (typeof this._artCloseAdSheet === 'function') this._artCloseAdSheet(); // イシュー#1065: 広告の1枚の［Plus を見る］から設定へ移る時
        if (typeof this._artClosePublishPanel === 'function') this._artClosePublishPanel();
    }

    /**
     * 本棚の説明文を解決 (ホームカード / 本棚ヘッダー 共通)。
     * ALL(特殊)は既定文を返し、表示をどこでも一致させる (Phase H2-4)。
     */
    _bookshelfDescription(bs) {
        if (!bs) return '';
        return bs.description || (bs.isSpecial ? '除外した本を除く' : '');
    }

    /**
     * 本棚ビューのタイトル・説明を更新
     */
    _updateBookshelfViewTitle() {
        const titleEl = document.getElementById('current-bookshelf-title');
        const descEl = document.getElementById('current-bookshelf-desc');
        const iconEl = document.getElementById('current-bookshelf-icon');
        if (!titleEl) return;
        const id = this.currentBookshelf;
        // currentBookshelf は slug が入る場合と internalId が入る場合の両方がある (router 経由など)
        const bs = id
            ? (this.bookshelfManager?.getBySlug?.(id) || this.bookshelfManager?.getById?.(id))
            : null;
        let title = '';
        let desc = '';
        const smartEntry = bs ? null : this._smartShelfOf(id);
        if (smartEntry) {
            // イシュー#942 (表 #5): 題＝label・アイコン＝icon・説明は本体の決まった字 (パスは出さない・記事を書く入口は bs が無いので出ない)
            title = smartEntry.label;
            // 説明はプラグインが渡した description (なぜこの本が入ったか)。無い時だけ決まった字
            desc = smartEntry.description || '条件に合う本が自動で入る本棚';
        } else if (bs) {
            title = bs.name || '';
            desc = this._bookshelfDescription(bs);
        } else if (id === 'all') {
            title = 'すべての本';
            desc = '除外した本を除く';
        }
        // アイコンは名前(上)＋説明(下)の左に立ててヘッダー高さに渡す (icon 左 / text 右の縦積み)
        const effectiveTitleIcon = (bs && bs.iconName) || (smartEntry && smartEntry.icon) || 'library';
        if (iconEl) {
            iconEl.dataset.iconValue = effectiveTitleIcon;
            iconEl.innerHTML = window.renderIcon(effectiveTitleIcon, { size: 26 });
        }
        // イシュー#359 段階①: _refreshMarquees は scrollWidth/clientWidth を読んで一覧800枚のレイアウトを同期で
        // 強制する (step2 の self time 2位)。タイトル/説明が変わった時だけ呼ぶ。
        // イシュー#746 (M3): 切り替えが on の時、題は本棚自身の名前だけ (流れる文字にしない・2行まで折り返す)、
        // 題の下の行に親までのパス (T1 で根の側を省く・いちばん近い親は残す)。1階層・ALL・off は下の行を出さない。
        const pathEl = document.getElementById('current-bookshelf-path');
        const pathOn = !!(this.bookshelfManager && typeof this.bookshelfManager.shelfPathOn === 'function' && this.bookshelfManager.shelfPathOn());
        let pathHtml = '';
        if (pathEl && pathOn && bs && !bs.isSpecial && window.BookshelfUI && window.BookshelfUI.shelfPathHtml) {
            pathHtml = window.BookshelfUI.shelfPathHtml(this.bookshelfManager, bs, { parentsOnly: true });
        }
        // 題の分割は親がある時だけ (1階層・ALL・off は前と同じ題＝名前＋流れる文字)
        this._titlePathSplit = !!pathHtml;
        titleEl.classList.toggle('bvh-title-wrap', !!pathHtml);
        if (pathHtml) titleEl.classList.remove('auto-marquee', 'is-marquee');
        if (pathEl) {
            if (pathEl.innerHTML !== pathHtml) pathEl.innerHTML = pathHtml;
            pathEl.hidden = !pathHtml;
            if (pathHtml) requestAnimationFrame(() => { if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(pathEl); });
        }
        const changed = titleEl.textContent !== title || (descEl && descEl.textContent !== desc);
        titleEl.textContent = title;
        titleEl.title = title; // 2行に入らない名前は「…」で止まる＝全文はここ (読み上げは中の字がそのまま全文・イシュー#1129)
        if (descEl) {
            descEl.textContent = desc;
            descEl.style.display = desc ? '' : 'none';
        }
        if (changed || !this._marqueeInitDone) { this._marqueeInitDone = true; this._refreshMarquees(); }
    }

    /**
     * はみ出しテキストの自動マーキー。overflow している要素だけ往復スクロールさせる。
     * el の中身を .amq-inner で一度だけ包み、overflow 幅から --amq-shift/--amq-dur を算出。
     */
    _setupMarqueeEl(el) {
        if (!el) return;
        let inner = el.querySelector(':scope > .amq-inner');
        if (!inner || el.childNodes.length !== 1) {
            // 中身が差し替えられた等で未ラップ → 包み直す
            inner = document.createElement('span');
            inner.className = 'amq-inner';
            while (el.firstChild) inner.appendChild(el.firstChild);
            el.appendChild(inner);
            el.classList.add('auto-marquee');
        }
        const overflow = inner.scrollWidth - el.clientWidth;
        if (overflow > 4 && el.clientWidth > 0) {
            el.style.setProperty('--amq-shift', `-${overflow + 12}px`);
            el.style.setProperty('--amq-dur', `${Math.max(6, Math.round(overflow / 22))}s`);
            el.classList.add('is-marquee');
        } else {
            el.classList.remove('is-marquee');
            el.style.removeProperty('--amq-shift');
        }
    }

    /** マーキー対象 (1行で省略されがちな箇所) をまとめて再評価。
     *  イシュー#359 段階⑤: scrollWidth/clientWidth の読みは一覧 800 枚のレイアウトを同期で強制するため、描画の後 (rAF) に回す
     *  (同一フレーム内の複数回呼び出しは 1 回にまとめる)。 */
    _refreshMarquees() {
        if (this._marqueeRaf) return;
        this._marqueeRaf = requestAnimationFrame(() => { this._marqueeRaf = null; this._refreshMarqueesNow(); });
    }

    _refreshMarqueesNow() {
        // イシュー#746: 題を名前とパスに分けた時 (親がある棚) は、題を流れる文字にしない (2行まで折り返す)
        const titleMarquee = !this._titlePathSplit;
        const els = [
            titleMarquee ? document.getElementById('current-bookshelf-title') : null,
            document.getElementById('current-bookshelf-desc'),
            ...document.querySelectorAll('.path-display')
        ];
        els.forEach(el => { if (el && el.offsetParent !== null) this._setupMarqueeEl(el); });
    }

    // ===== 上部ステータスバー (#4 同期切断 / #5 更新あり) =====
    _initStatusBar() {
        const onClick = (e) => {
            const btn = e.target.closest('[data-status-action]');
            if (btn) this._runStatusAction(btn.dataset.statusAction);
        };
        const bar = document.getElementById('app-status-bar');
        if (bar && !bar._bound) {
            bar._bound = true;
            bar.addEventListener('click', onClick);
        }
        // 設定の同期欄の状態の行のボタンも、状態バーのボタンと同じ動きにする (イシュー#657)
        const row = document.getElementById('sync-state-row');
        if (row && !row._bound) {
            row._bound = true;
            row.addEventListener('click', onClick);
        }
        this._updateStatusBar();
        if (!this._statusBarWatch) {
            this._statusBarWatch = true;
            // 同期切れに気づけるよう、復帰時と一定間隔で再評価。読込完了後の状態も拾う。
            window.addEventListener('focus', () => this._updateStatusBar());
            setInterval(() => this._updateStatusBar(), 30000);
            setTimeout(() => this._updateStatusBar(), 1500);
        }
        if (!this._appVersionWatch) {
            this._appVersionWatch = true;
            // 開きっぱなしのタブでも新バージョンに気づけるよう、復帰時と一定間隔でチェック (イシュー#143)。
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') this._checkAppVersion();
            });
            setInterval(() => this._checkAppVersion(), APP_VERSION_CHECK_INTERVAL_MS);
        }
    }

    /**
     * index.html を取り直し、埋め込まれたアプリのバージョンが現在ロード中のものと異なれば
     * 既存の PWA 更新バー (_onPwaUpdateReady → _updateStatusBar → _applyPwaUpdate) に接続する。
     * SW の updatefound とは独立した経路 (イシュー#143・仮説a-1対策)。表示は自作せず、
     * SW 検知時と同じ更新バー・同じ「更新」ボタンに乗せる。
     */
    async _checkAppVersion() {
        if (this._pwaUpdateReady) return; // 既に (SW経由も含め) 検知済みなら再チェック不要
        try {
            const res = await fetch('index.html', { cache: 'no-store' });
            if (!res.ok) return;
            const html = await res.text();
            const latest = extractAppVersionFromHtml(html);
            const current = extractAppVersionFromHtml(document.documentElement.outerHTML);
            if (latest && current && latest !== current) {
                // reg=null → _applyPwaUpdate() は reg.waiting が無い分岐 (location.reload()) を使う。
                this._onPwaUpdateReady(null);
            }
        } catch (_) { /* オフライン等は無視。次回チェックに任せる */ }
    }

    // ===== 保存の失敗 (イシュー#603) =====
    // 失敗の状態はここだけで立てる。retryable な失敗は SyncFailure.retryDelays() の間隔で自動で再試行し、
    // 1回目の再試行を待つ間は出さない (phase 'quiet')・再試行の途中は控えめな行 ('retrying')・
    // 再試行が尽きた/直らない種類は警告の行 ('final')。
    _runStatusAction(action) {
        if (action === 'update') this._applyPwaUpdate();
        else if (action === 'open-sync') this._openSettingsFromBar('sync-method-select');
        else if (action === 'relogin') this._openRelogin();
        else if (action === 'retry-sync') this._retrySyncNow();
        else if (action === 'retry-load') this._retryInitLoad();
        else if (action === 'resolve-hold') this._resolveSyncHold();
    }

    // 状態バーから設定の節を開く。プラグインのページが上に載っていると、下の設定が動いても見えないので、先に閉じる (イシュー#1208)
    async _openSettingsFromBar(targetId) {
        if (this._topPageFace() === 'plugins-page') this._closePluginsPage();
        await this._openSettingsModal(targetId);
    }

    // ログインが切れた時の［ログインし直す］: Google のボタンが在る「アカウント」に着く (イシュー#1208)
    _openRelogin() { return this._openSettingsFromBar('account-section'); }

    // ハブが鍵を断った (イシュー#1208)。本の保存のほか、記事・読書ノートの保存や使用量の読みで分かった時も、同じ帯を出す
    _onLoginExpired() {
        if (SyncConfigManager.loginExpired() && !this._syncError) {
            this._syncError = true;
            this._syncFail = { ...window.SyncFailure.classify(new HubAuthError(''), 'hub'), count: 1, phase: 'final' };
            this._syncErrorMsg = this._syncFail.message;
            this._updateStatusBar();
            this._renderSyncState();
        }
        this._renderAccountSection();
        this._renderHubAuthState();
    }

    _loginNotice() {
        const { email } = SyncConfigManager.load().hub || {};
        return `Asayake アカウントにログインしました${email ? ` (${email})` : ''}。`;
    }

    // 同じ人がログインし直した後: 切れている間に直した本と評価・読書ノート・記事の下書きを送り直す (イシュー#1208)。
    // それぞれの送る口が、保存先の今の中身と比べてから送る。届かなければ、それぞれの失敗の表示が残る
    _resumeAfterLogin() {
        this._loadAuthError = null;
        this.syncConfig = SyncConfigManager.load();
        let unsent = false;
        try { unsent = localStorage.getItem('virtualBookshelf_pendingSync') !== null; } catch (_) { /* 読めない時は、下の2つで決める */ }
        // 前の鍵で送っている途中なら、その失敗の後にもう一度流れる (_runPendingSync の finally)
        if (unsent || this._syncError || this._syncInProgress) {
            this._cancelSyncRetry();
            this._pendingSync = true;
            this._runPendingSync();
        }
        this._artRemoteRetryable = true;
        this._artRecoverRemoteSave();
        this._artSendLeftDrafts().catch((e) => console.warn('記事の下書きを送れませんでした:', e));
        this._bookMemoRecover();
    }

    _onSyncFailed(e) {
        const f = window.SyncFailure.classify(e, this.syncMethod);
        const prev = this._syncFail;
        const count = (prev && prev.count) || 0;
        const delays = window.SyncFailure.retryDelays();
        let phase = 'final';
        if (f.retryable && count < delays.length) {
            phase = count === 0 ? 'quiet' : 'retrying';
            this._scheduleSyncRetry(delays[count]);
        } else {
            this._cancelSyncRetry();
        }
        this._syncFail = { ...f, count: count + 1, phase };
        this._syncError = true;
        this._syncErrorMsg = phase === 'quiet' ? '' : (phase === 'retrying' ? window.SyncFailure.RETRYING_MESSAGE : f.message);
        // 書くのを止めている間は、設定の同期欄にも同じ文を出す (保存の失敗の同期欄は syncToObsidianFolder の catch が出す・イシュー#639)
        if (f.hold) this.updateSyncStatus('held', this._syncLabel(), f.detail);
        this._watchSyncRecovery();
        this._updateStatusBar();
        this._renderSyncState();
    }

    _clearSyncFailure() {
        this._cancelSyncRetry();
        const had = this._syncError || this._syncFail;
        this._syncFail = null;
        if (had) { this._syncError = false; this._syncErrorMsg = ''; this._updateStatusBar(); }
        this._renderSyncState();
    }

    // 設定の「保存状態」の行 (3つの保存先に共通・イシュー#657)。何を出すかは _syncStateView (js/screens/settings.js) の1か所で決め、
    // ここは描くだけ。ボタンは状態バーと同じ操作 (data-status-action)。設定の同期を開くボタンは、もう同期の画面にいるので出さない
    _renderSyncState() {
        this._renderShelfSaveState(); // 本棚管理の頭の保存状態 (イシュー#1114)
        if (typeof this._renderDetailNoteState === 'function') this._renderDetailNoteState(); // 本の詳細のひとことの状態 (イシュー#1204)
        const row = document.getElementById('sync-state-row');
        const status = document.getElementById('obsidian-sync-status');
        const desc = document.getElementById('sync-state-desc');
        const actions = document.getElementById('sync-state-actions');
        if (!row || !status || !desc || !actions) return;
        const v = this._syncStateView();
        row.hidden = !v;
        const esc = BookshelfEscape.escapeHtml;
        status.innerHTML = v && v.value ? `${v.ok ? `<span class="h-icon">${window.renderIcon('check', { size: 16 })}</span>` : ''}${esc(v.value)}` : '';
        desc.innerHTML = v ? [v.title && `<span class="ui-row-error">${esc(v.title)}</span>`, v.reason && `<span>${esc(v.reason)}</span>`].filter(Boolean).join('') : '';
        // 同じボタンは作り直さない (イシュー#1186): 押している間に描き直しが来ても、押したボタンが残って click が届く
        const button = v && v.action ? `<button class="btn btn-secondary" data-status-action="${v.action.id}" type="button">${esc(v.action.label)}</button>` : '';
        if (actions._html !== button) { actions._html = button; actions.innerHTML = button; }
        this._refreshSettingsNow();
    }

    // 状態バーの「選ぶ」: 保存先へ書くのを止めている理由の3択を開き直す (イシュー#639)
    _resolveSyncHold() {
        if (this._loadConflictHold) { this._askLoadConflict(); return; }
        if (SyncConfigManager.conflict()) {
            // 閉じた後の「1分は聞き直さない」を待たずに開く (利用者が押した時)
            this._conflictNotified = false;
            this._handleSyncConflict(this._syncLabel());
        }
    }

    _scheduleSyncRetry(ms) {
        this._cancelSyncRetry();
        this._syncRetryTimer = setTimeout(() => { this._syncRetryTimer = null; this._retrySyncNow(); }, ms);
    }

    _cancelSyncRetry() {
        if (this._syncRetryTimer) { clearTimeout(this._syncRetryTimer); this._syncRetryTimer = null; }
    }

    // 今の状態で全部を書き直す (失敗した削除は #587 の削除待ちに残っている＝何度でも同じ結果)
    _retrySyncNow() {
        if (!this._syncFail) return;
        this._cancelSyncRetry();
        this._pendingSync = true;
        this._runPendingSync();
    }

    // ネットにつながった時・タブに戻った時に1回試す (失敗が残っている時だけ)
    _watchSyncRecovery() {
        if (this._syncRecoveryWatch) return;
        this._syncRecoveryWatch = true;
        const kick = () => {
            // 起動時の読み込みが失敗したままなら、先に読み直す (イシュー#617)。保存待ちはその後に _applyLoadedState が送る
            if (this._initLoadFailed) {
                // 電波なしと分かっている間 (タブに戻っただけ) は試さない = 失敗の知らせを出し直すだけになるため
                if (window.OnlineWatcher && !window.OnlineWatcher.isOnline()) return;
                this._retryInitLoad();
                return;
            }
            // 記事の送信が通信で止まっていれば送り直す (本体の保存中でも落とさない＝下の return より前)
            if (typeof this._artRecoverRemoteSave === 'function') this._artRecoverRemoteSave();
            // 読書ノートの送信が止まっていれば送り直し、端末に残った書きかけを保存先を読んでから送る (イシュー#1173)
            if (typeof this._bookMemoRecover === 'function') this._bookMemoRecover();
            // 保存中に来た分は捨てず、その保存が終わった時に拾う (_runPendingSync の finally・イシュー#617)
            if (this._syncInProgress) { this._recoveryKickQueued = true; return; }
            if (this._syncFail && this._syncFail.retryable) this._retrySyncNow();
        };
        if (window.OnlineWatcher) window.OnlineWatcher.onChange((online) => { if (online) kick(); });
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });
    }

    // 起動時の同期先 (ハブ/GitHub) からの読み込みが、ログイン切れ以外で失敗した印 (イシュー#617)。
    // 電波なしのまま開いた端末は、ここで見張りを登録しておき、電波が戻った時・タブに戻った時に読み直す。
    // failure は SyncFailure.loadFailure の結果 (文と種類)。状態バーの読込の失敗の行と同期欄の「再試行」は、この印から描く
    // (保存の失敗の _syncError・_syncErrorMsg とは別の行。settings.js の取得の失敗と1つの行を取り合わない・イシュー#666)
    _markInitLoadFailed(failure) {
        this._initLoadFailed = { ...failure };
        this._watchSyncRecovery();
    }

    // 起動の後半 (公開記事の移行・標準機能のシード・プラグインの読み込み)。起動の読込が通った後に1回だけ流す (イシュー#677)。
    // 起動では finishStartup から流す。起動の読込が通信で失敗した時は飛ばし、後で読込が通った時に _runStartupTailIfPending から流す
    async _runStartupTail() {
        // 公開v2「記事」モデルへの初回移行 (非破壊・冪等・ADR-058 §11)。同期フォルダ接続済みのタイミングで
        // 旧 pages.json → articles.json を機械変換する (articles.json に既に記事があれば何もしない)。
        if (this.publishArticleStore && this._isSyncReady()) {
            try {
                await this.publishArticleStore.migrateFromLegacyIfNeeded((shelfKey) => {
                    const shelf = this.bookshelfManager.getById(shelfKey);
                    return (shelf && shelf.books) || [];
                });
            } catch (e) {
                console.warn('公開記事モデルへの移行に失敗:', e);
            }
        }
        // プラグイン読み込み（同期フォルダ接続済み + 設定読み込み済みのタイミング）
        if (this.pluginLoader) {
            try {
                this._setLoadingSub('プラグインを読み込み中…');
                // 標準機能 (STANDARD_PLUGIN_IDS) の初回シード・欠損復元 (ADR-059)。読み込み前に済ませ、同じ起動サイクルで反映する
                if (this._isSyncReady()) {
                    await this.pluginLoader.ensureStandardPlugins();
                }
                // 進捗をローディング表示に反映 (並列読み込み後、activate ごとに n/total)
                this.pluginLoader.onProgress = (done, total) => {
                    if (total > 0) this._setLoadingSub(`プラグインを読み込み中… (${done}/${total})`);
                };
                await this.pluginLoader.loadEnabledPlugins();
                // 標準機能の更新の判定を1回だけ流す。待たない (画面を待たせない)・読込で読んだ index.js を使い回す (イシュー#815・ハヘロ決裁 2026-12-01「2イ」)
                if (this._isSyncReady() && typeof this.pluginLoader.getStandardUpdateStatus === 'function') {
                    this.pluginLoader._standardUpdatePromise = this.pluginLoader.getStandardUpdateStatus({ useReadCache: true })
                        .catch(e => console.warn('標準機能の更新の判定に失敗:', e));
                }
            } catch (e) {
                console.warn('プラグイン読み込み中にエラー:', e);
            } finally {
                this.pluginLoader.onProgress = null;
            }
            // プラグインの一覧が読めなかった時は、次に読込が通った時にもう1回だけ流す (読込が通るたびに1回まで・自分では繰り返さない)
            if (this.pluginLoader.lastListFailed) this._startupTailPending = true;
        }
        // イシュー#942 (§4): プラグインの読込が済んだ印。控えた自動の本棚の URL をもう1回決める
        this._pluginsLoadedOnce = true;
        // 場所取りの枠を消し、ウィジェットが1つも無いホームはここで空の形を出す (イシュー#1188・#1205)。読めた時は、次に開いた時のために高さを控える
        this.dashboard?.onPluginsLoaded({ read: !!this.pluginLoader && this._isSyncReady() && !this.pluginLoader.lastListFailed });
        // 先に当てた見た目のうち、渡す相手が居なかった物を外す (イシュー#1213)
        window.BootLook?.settle(this.pluginLoader, this.userData?.settings?.disabledPlugins);
        this._onPluginsLoaded(); // 先に開いていたプラグインのページを描き直す (イシュー#1165)
        this._retryPendingSmartRoute();
    }

    // ===== 自動の本棚 (イシュー#942・ADR-227) =====
    // 登録簿は window.bookshelfAPI.smartShelves (js/smart-shelves.js)。userData には何も書かない (K1)。
    _smartShelves() {
        return (window.bookshelfAPI && window.bookshelfAPI.smartShelves) || this.pluginAPI?.smartShelves || null;
    }

    _isSmartKey(key) {
        return typeof key === 'string' && key.startsWith('~');
    }

    // 鍵が自動の本棚で、いま登録されていれば entry を返す。手の本棚・引けない鍵は null
    _smartShelfOf(key) {
        if (!this._isSmartKey(key)) return null;
        const reg = this._smartShelves();
        return (reg && typeof reg.get === 'function' && reg.get(key)) || null;
    }

    _retryPendingSmartRoute() {
        const slug = this._pendingSmartRoute;
        if (!slug) return;
        this._pendingSmartRoute = null;
        const cur = this.router && typeof this.router.parse === 'function' ? this.router.parse(window.location.hash) : null;
        if (!cur || cur.view !== 'bookshelf' || cur.slug !== slug) return; // 待つ間に人が別の所へ移った
        this._applyRoute(cur);
    }

    // plugin-api.js が登録・解除の後に呼ぶ。左ナビを描き直し、開いている自動の本棚が消えたら「すべての本」へ (K6)
    _onSmartShelvesChanged() {
        if (typeof this._renderSidebarTree === 'function') this._renderSidebarTree();
        if (this._pendingSmartRoute && this._smartShelfOf(this._pendingSmartRoute)) this._retryPendingSmartRoute();
        const cur = this.currentBookshelf;
        if (this._isSmartKey(cur) && !this._smartShelfOf(cur) && !this.bookshelfManager?.getById?.(cur)) {
            if (typeof this._leaveRemovedShelf === 'function') {
                this._leaveRemovedShelf([{ id: cur, internalId: cur }]).catch((e) => console.error('_leaveRemovedShelf (自動の本棚):', e));
            }
        } else if (this._smartShelfOf(cur) && document.body.classList.contains('app-view-bookshelf')) {
            this.applyFilters();
            this._updateBookshelfViewTitle();
        }
    }

    // 起動で後半を飛ばした印 (_startupTailPending) が立っている時だけ、読込の成功の終わりから1回流して印を下ろす。
    // 普通に成功した起動では印が立たないので、後半は finishStartup の中の1回だけになる。待たない (読込の呼び出し元を
    // プラグインの読み込みで待たせない・イシュー#677)
    _runStartupTailIfPending() {
        if (!this._startupTailPending || this._startupTailWaits()) return;
        this._startupTailPending = false;
        this._runStartupTail().catch((e) => console.warn('起動の後半 (読込が通った後):', e));
    }

    // 印を下ろし、出していた読込の失敗の行と「再試行」を消す (読み直しを始める時)
    _clearInitLoadFailed() {
        if (!this._initLoadFailed) return;
        this._initLoadFailed = null;
        this._updateStatusBar();
        this._renderSyncState();
    }

    // 起動時の読み込みをやり直す (電波が戻った時・タブに戻った時・状態バーと同期欄の「再試行」)。読めたら、前の回の保存待ち
    // (virtualBookshelf_pendingSync) は _applyLoadedState が手元を優先して取り込み、送り直す。また失敗したら initSync が印と知らせを立て直す。
    // 印を先に下ろす (行とボタンが消える) ので、読み直しの最中に押し直しても2回目は走らない
    async _retryInitLoad() {
        if (!this._initLoadFailed || this._initLoadRetrying) return;
        this._initLoadRetrying = true;
        this._clearInitLoadFailed();
        try { await this.initSync(); } catch (e) { console.error('initSync (読み直し):', e); } finally { this._initLoadRetrying = false; }
        if (!this._initLoadFailed) this._detailMemoRecover(); // 読めなかった読書ノート (イシュー#1204)
    }

    _syncFailureRow(f) {
        const ico = (n) => `<span class="status-ico">${window.renderIcon(n, { size: 15 })}</span>`;
        const msg = BookshelfEscape.escapeHtml(this._syncErrorMsg || f.message);
        const retry = f.retryable || f.phase === 'retrying'
            ? '<button class="status-btn" data-status-action="retry-sync" type="button">再試行</button>' : '';
        // 書くのを止めている間 (f.hold) のボタンは、設定ではなく3択を開き直す (イシュー#639)
        const action = f.hold ? 'resolve-hold' : (f.kind === 'auth' && this.syncMethod === 'hub' ? 'relogin' : 'open-sync');
        const open = f.phase === 'retrying' ? ''
            : `<button class="status-btn" data-status-action="${action}" type="button">${BookshelfEscape.escapeHtml(f.actionLabel || '確認')}</button>`;
        const cls = f.phase === 'retrying' ? 'status-checking' : 'status-warn';
        return `<div class="status-row ${cls}" data-sync-failure="${f.kind}">${ico(f.phase === 'retrying' ? 'refresh-cw' : 'alert-triangle')}<span class="status-msg">${msg}</span>${retry}${open}</div>`;
    }

    _updateStatusBar() {
        const bar = document.getElementById('app-status-bar');
        if (!bar) return;
        const ico = (n) => `<span class="status-ico">${window.renderIcon(n, { size: 15 })}</span>`;
        const rows = [];
        if (this._pwaUpdateReady) {
            rows.push(`<div class="status-row status-update">${ico('refresh-cw')}<span class="status-msg">新しいバージョンがあります</span><button class="status-btn" data-status-action="update" type="button">更新</button></div>`);
        }
        if (this._syncChecking) {
            rows.push(`<div class="status-row status-checking">${ico('refresh-cw')}<span class="status-msg">最新のデータを確認中</span></div>`);
        }
        // 起動の読込が通信で失敗したまま (イシュー#666)。文は SyncFailure.loadFailure の1か所から。保存の失敗の行とは別の行
        const loadFail = this._initLoadFailed;
        if (loadFail && loadFail.message) {
            rows.push(`<div class="status-row status-warn" data-load-failure="${loadFail.kind}">${ico('alert-triangle')}<span class="status-msg">${BookshelfEscape.escapeHtml(loadFail.message)}</span><button class="status-btn" data-status-action="retry-load" type="button">${BookshelfEscape.escapeHtml(loadFail.actionLabel || '再試行')}</button></div>`);
        }
        const fail = this._syncError ? this._syncFail : null;
        if (fail && fail.kind === 'permission') {
            // フォルダの許可が切れた: 「保存先が未設定」ではなく、許可を取り直す案内を出す (イシュー#603)
            rows.push(this._syncFailureRow(fail));
        } else if (!this._isSyncReady()) {
            const msg = this._syncFallbackFrom === 'hub'
                ? 'Asayake アカウントにログインしていません。設定からログインしてください。'
                : '保存先が未設定のため、この端末の中だけに保存しています。';
            // イシュー#824 U-7: 端末の中だけに保存している行には印 data-sync-unset を付ける。ホームのようこそ案内の 1「保存先を選ぶ」と
            // 同じことを言うので、案内が見えている間は css が隠す (案内を閉じる・本棚へ移ると出る＝描き直しを待たない)
            const unsetAttr = this._syncFallbackFrom === 'hub' ? '' : ' data-sync-unset';
            rows.push(`<div class="status-row status-warn"${unsetAttr}>${ico('alert-triangle')}<span class="status-msg">${msg}</span><button class="status-btn" data-status-action="open-sync" type="button">保存先を選ぶ</button></div>`);
        } else if (this._syncError && fail) {
            // 保存の失敗 (イシュー#603): 1回目の自動の再試行を待つ間は出さない
            if (fail.phase !== 'quiet') rows.push(this._syncFailureRow(fail));
        } else if (this._syncError) {
            const msg = this._syncErrorMsg || '保存中にエラーが起きました。「確認」から保存先を確かめてください。';
            rows.push(`<div class="status-row status-warn">${ico('alert-triangle')}<span class="status-msg">${BookshelfEscape.escapeHtml(msg)}</span><button class="status-btn" data-status-action="open-sync" type="button">確認</button></div>`);
        }
        const html = rows.join('') + (this._loadFailureInSettings() ? '<!-- settings -->' : ''); // 行が同じでも、置く所が替わったら描き直す
        if (bar._statusHtml !== html) {
            // 中身が変わった時だけ描き直す (30秒ごと・focus の再評価で、開いている面の背後の inert や帯を作り直さない)
            bar._statusHtml = html;
            this._patchStatusRows(bar, rows);
        }
        bar.hidden = rows.length === 0;
        this._syncStatusUrgent(bar);
        this._syncCheckingRow(bar);
    }

    // 「最新のデータを確認中」の行 (押す物が無い行) は、今見えている画面の頭のすぐ下へ、中身の上に重ねる (css)。
    // 出ても消えても下の物を動かさない (設計書24 K-5 N11・イシュー#1132)。頭の高さは条件の帯や折り返しで変わり、
    // ホームの頭は送ると上へ抜けるので、行が在る間だけ測り直す
    _syncCheckingRow(bar) {
        const row = bar.querySelector(':scope > .status-checking');
        if (this._checkingRow === row) return;
        this._checkingRowOff?.();
        this._checkingRow = row;
        this._checkingRowOff = this._placeCheckingRow = null;
        if (!row) return;
        const home = document.getElementById('view-main');
        const shelf = document.getElementById('view-bookshelf');
        const place = () => {
            const view = document.body.classList.contains('app-view-bookshelf') ? shelf : home;
            const head = view.querySelector('.bookshelf-view-header, .dashboard-toolbar');
            const top = view.getBoundingClientRect().top;
            const y = head ? Math.max(top, head.getBoundingClientRect().bottom) : top;
            row.style.top = `${y - bar.parentElement.getBoundingClientRect().top}px`;
        };
        const ro = new ResizeObserver(place);
        [home, shelf, shelf.querySelector('.bookshelf-view-header'), home.querySelector('.dashboard-toolbar')].forEach((e) => { if (e) ro.observe(e); });
        home.addEventListener('scroll', place, { passive: true });
        this._placeCheckingRow = place;
        this._checkingRowOff = () => { ro.disconnect(); home.removeEventListener('scroll', place); };
        place();
    }

    // 起動の読込の失敗の行を、設定の前に出すか。「同期」の項目には同じ文と［再試行］の行が在るので、そこでは出さない (イシュー#1166)
    _loadFailureInSettings() {
        const modal = document.getElementById('settings-modal');
        return !!(this._initLoadFailed && modal && modal.classList.contains('show') && !document.querySelector('#sync-section.pane-active'));
    }

    // 状態バーの行を、変わった行だけ入れ替える。変わらない行と帯 (.status-urgent) は外しも動かしもしない (イシュー#1128):
    // 押している間に別の行 (「最新のデータを確認中」等) が出入りしても、押したボタンが残って click が届く
    _patchStatusRows(bar, rows) {
        // 行は _updateStatusBar が決めた順に並び、同じ行は2つ出ない＝要らない行を消し、足りない行を差し込めば揃う
        const patch = (parent, list) => {
            const want = new Set(list.map((r) => r.html));
            const rowsNow = () => [...parent.children].filter((c) => c.classList.contains('status-row'));
            rowsNow().forEach((c) => { if (!want.has(c._rowHtml)) c.remove(); });
            let at = rowsNow()[0] || null;
            for (const r of list) {
                if (at && at._rowHtml === r.html) { at = at.nextElementSibling; continue; }
                r.el._rowHtml = r.html;
                parent.insertBefore(r.el, at);
            }
        };
        const made = rows.map((html) => {
            const t = document.createElement('template');
            t.innerHTML = html;
            return { html, el: t.content.firstElementChild };
        });
        // 保存の失敗・未保存の行 (data-sync-failure・イシュー#660) は、面より前の帯にまとめる。起動の読込の失敗の行は、設定を開いている間だけ
        // 同じ帯に移す (行は1つのまま。本棚とホームでは今までの所に出る・イシュー#1166)
        const inSettings = this._loadFailureInSettings();
        const isUrgent = (r) => r.el.hasAttribute('data-sync-failure') || (inSettings && r.el.hasAttribute('data-load-failure'));
        const urgent = made.filter(isUrgent);
        let wrap = bar.querySelector(':scope > .status-urgent');
        if (urgent.length && !wrap) {
            wrap = document.createElement('div');
            wrap.className = 'status-urgent';
            wrap.setAttribute('data-ov-above', '');
            bar.prepend(wrap);
        }
        if (urgent.length) patch(wrap, urgent);
        else if (wrap) wrap.remove();
        patch(bar, made.filter((r) => !isUrgent(r)));
    }

    // 保存の失敗・未保存の帯 (イシュー#660): 帯の高さを --status-urgent-h へ書き (外枠と全画面の面を下げる・css)、
    // 背後の inert を付け直す (帯は data-ov-above で inert から外れる・overlay-manager)。帯の幅が変わって高さが変わる時も測り直す
    _syncStatusUrgent(bar) {
        const el = bar && !bar.hidden ? bar.querySelector('.status-urgent') : null;
        const setHeight = () => {
            const h = el && el.isConnected ? Math.ceil(el.getBoundingClientRect().height) : 0;
            document.documentElement.style.setProperty('--status-urgent-h', `${h}px`);
        };
        setHeight();
        if (this._statusUrgentEl !== el) {
            if (this._statusUrgentRO) this._statusUrgentRO.disconnect();
            this._statusUrgentRO = null;
            if (el && typeof ResizeObserver === 'function') {
                this._statusUrgentRO = new ResizeObserver(setHeight);
                this._statusUrgentRO.observe(el);
            }
            this._statusUrgentEl = el;
        }
        document.body.classList.toggle('has-status-urgent', !!el);
        const ov = window.overlays;
        if (ov && typeof ov.refreshInert === 'function') ov.refreshInert();
    }

    // ===== PWA 更新 (#5) =====
    _onPwaUpdateReady(reg) {
        this._pwaUpdateReg = reg;
        this._pwaUpdateReady = true;
        this._updateStatusBar();
    }

    _applyPwaUpdate() {
        const reg = this._pwaUpdateReg;
        if (reg && reg.waiting) {
            reg.waiting.postMessage({ type: 'skipWaiting' }); // controllerchange でリロード
        } else {
            location.reload();
        }
    }

    // ===== pull-to-refresh (#5、タッチ。スタンドアロンで下に引いて更新) =====
    _initPullToRefresh() {
        const pane = document.querySelector('.app-main-pane');
        const indicator = document.getElementById('ptr-indicator');
        if (!pane || !indicator || pane._ptrBound) return;
        if (!window.matchMedia('(pointer: coarse)').matches) return; // タッチ端末のみ
        pane._ptrBound = true;
        const THRESHOLD = 72, MAX = 120;
        const txt = indicator.querySelector('.ptr-text');
        let startY = 0, startX = 0, active = false, dist = 0, byReorder = false;
        const scroller = () => document.body.classList.contains('app-view-main')
            ? document.getElementById('view-main') : document.getElementById('view-bookshelf');
        // イシュー#659: 並べ替えのドラッグ中は引っ張り更新にしない (つまみを下へ運ぶと再読込されていた)。
        // 本のつまみ (_onBookPointerDown) は this.draggedElement、Reorder (ホームのウィジェット等・js/ui/reorder.js) は
        // ドラッグ中に body 直下へ置く .drag-ghost で見る。Reorder のタッチは長押しの後に始まる (touchstart の時点では
        // まだドラッグ中でない) ので、touchstart・touchmove・touchend のどこでも見る
        const reordering = () => !!this.draggedElement || !!document.querySelector('.drag-ghost');
        const hide = () => { indicator.style.transform = 'translateY(-100%)'; indicator.classList.remove('is-armed'); };
        const retract = () => { active = false; hide(); };

        pane.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1 || document.body.classList.contains('drawer-open')
                || document.body.classList.contains('book-detail-pinned') || reordering()) { active = false; return; }
            const sc = scroller();
            if (sc && sc.scrollTop <= 0) { startY = e.touches[0].clientY; startX = e.touches[0].clientX; active = true; dist = 0; byReorder = false; }
            else active = false;
        }, { passive: true });

        pane.addEventListener('touchmove', (e) => {
            if (!active) return;
            dist = e.touches[0].clientY - startY;
            // イシュー#359 段階⑤ (H11): 横の移動が縦より大きい (端スワイプの戻る/進む・横スクロール) は引っ張り更新にしない
            if (Math.abs(e.touches[0].clientX - startX) > Math.abs(dist)) { retract(); return; }
            if (dist <= 0) { retract(); return; }
            if (e.cancelable) e.preventDefault(); // 自前のPTRに切替 (ネイティブのバウンス抑制)
            // 並べ替えのドラッグ中 (#659) は印を出さず、離しても更新しない。上の preventDefault は今までどおり続ける
            // (長押しで始まる Reorder のドラッグは、ここで止めないとブラウザのスクロールに取られて終わる・#659 step2 で実測)
            if (byReorder || reordering()) { byReorder = true; hide(); return; }
            const pull = Math.min(dist * 0.5, MAX);
            indicator.style.transform = `translateY(${pull - 52}px)`;
            const armed = dist >= THRESHOLD;
            indicator.classList.toggle('is-armed', armed);
            if (txt) txt.textContent = armed ? '離して更新' : '下に引いて更新';
        }, { passive: false });

        const end = () => {
            if (!active) return;
            if (byReorder || reordering()) { retract(); dist = 0; byReorder = false; return; }
            const trigger = dist >= THRESHOLD;
            active = false;
            if (trigger) {
                indicator.classList.add('is-refreshing', 'is-armed');
                if (txt) txt.textContent = '更新中…';
                setTimeout(() => location.reload(), 350);
            } else {
                indicator.style.transform = 'translateY(-100%)';
                indicator.classList.remove('is-armed');
            }
            dist = 0;
        };
        pane.addEventListener('touchend', end, { passive: true });
        pane.addEventListener('touchcancel', end, { passive: true });
    }

    /**
     * Router からのルート変更を受信
     */
    _applyRoute(route) {
        if (!route) return;
        this._suppressRouterUpdate = true;
        try {
            if (route.view === 'main') {
                this._setBodyView('main');
                this._closeBookModalDom();
                if (typeof this.renderBookshelfOverview === 'function') this.renderBookshelfOverview();
                // イシュー#398: renderBookshelfOverview() は旧 #bookshelves-grid 向けの互換no-op
                // (ホーム=ダッシュボードに置換済み・該当DOMが無く何もしない)。他の画面からホームへ
                // 戻った時に本棚ハイライトが並び順の変更を反映していない状態で止まっていたのは
                // ここでダッシュボードを再描画していなかったため。
                if (this.dashboard) this.dashboard.render();
            } else if (route.view === 'bookshelf') {
                this._closeBookModalDom();
                let targetId = null;
                if (route.slug === 'all') {
                    targetId = 'all';
                } else {
                    const bs = this.bookshelfManager?.getBySlug?.(route.slug);
                    targetId = bs ? (bs.id || bs.internalId) : null;
                    // イシュー#942 (K5): 手の本棚を先に引く。無ければ登録簿の自動の本棚
                    if (!targetId && this._smartShelfOf(route.slug)) targetId = route.slug;
                }
                this._pendingSmartRoute = null;
                if (targetId) {
                    this.switchBookshelf(targetId);
                } else if (this._isSmartKey(route.slug) && !this._pluginsLoadedOnce) {
                    // イシュー#942 (§4): 再読込ではプラグインの読込より先に router が走る＝登録がまだ無い。
                    // URL を書き換えずに控え、_runStartupTail の末尾でもう1回決める
                    this._pendingSmartRoute = route.slug;
                } else if (this._shelvesRemovedOnPage && this._shelvesRemovedOnPage.has(route.slug)) {
                    this.switchBookshelf('all', { replace: true }); // 本棚管理で消した本棚 (イシュー#1114)
                } else {
                    // slug 解決できなければメインに戻す
                    this.router.navigateMain({ replace: true });
                }
            } else if (route.view === 'book') {
                // from が指定されていれば、まず本棚を切替えてから本を開く
                if (route.from) {
                    const bs = this.bookshelfManager?.getByInternalId?.(route.from)
                            || this.bookshelfManager?.getById?.(route.from);
                    if (bs) {
                        const id = bs.id || bs.internalId;
                        const inShelf = id === this.currentBookshelf && document.body.classList.contains('app-view-bookshelf');
                        const keptPos = this._leaveShelfPos(id);
                        this.currentBookshelf = id;
                        if (inShelf) this.applyFilters();
                        else this._drawShelfFor(keptPos);
                        this._setBodyView('bookshelf');
                        this._updateBookshelfViewTitle();
                        this._shelfShown = id;
                        if (!inShelf) this._landShelfPos(keptPos);
                    }
                }
                const book = this._bookByNumber(route.asin);
                // 番号を替えた本の、前の番号の履歴へ戻った: 今の番号の段に直す (イシュー#1212)
                if (book && book.asin !== route.asin && this.nav) this.nav.openBook(book.asin, false, route.from, { replace: true });
                if (!book) {
                    this.router.navigateMain({ replace: true });
                    return;
                }
                // イシュー#350: showBookDetail(book, true) は内部で router.navigateBook() を呼び、
                // 今のhashと異なる場合はブラウザが非同期にhashchangeを発火する。その結果ここが
                // 固定値 false で呼び直してしまい、開いた直後に編集モードが静かに戻っていた。
                // 「同じ本をまだ編集中」の時だけ編集モードを引き継ぐ (reRenderForDisplay:916-919 と
                // 同型)。別の本への遷移・deep link・再読込では常に閲覧モード (従来どおり)。
                const keepEditMode = !!(this._lastDetailBook && this._lastDetailBook.asin === book.asin && this._lastDetailEditMode);
                this.showBookDetail(book, keepEditMode);
            } else if (route.view === 'publish' && route.pid) {
                // イシュー#966: ハブの管理画面の［編集］から来た (#/publish?pid=<publicId>)
                this._artLandByPid(route.pid);
            } else if (route.view === 'publish') {
                // イシュー#468: #/publish・#/publish/<id> への直リンク・起動時の着地。一覧を開き、
                // idがあればその記事を開く(進むボタンでの再構築は _reopenArtContext が別途担当)
                const modal = document.getElementById('publish-pages-modal');
                const already = modal && modal.classList.contains('show');
                const openArticleIfNeeded = () => {
                    // 前に開いた記事の id は一覧へ出ても残る＝編集の画面が出ている時だけ「もう開いている」と見る (イシュー#1210)
                    if (!route.id || (this._artEditingId === route.id && !document.getElementById('art-edit-view').hidden)) return;
                    const exists = this.publishArticleStore.get(route.id);
                    if (exists) this._artOpenEditor(route.id);
                    // ②指示(a): ストアに無いidは白画面/例外にせず #/publish へ replace して一覧を出す
                    else if (this.router) this.router.navigatePublish(null, { replace: true });
                };
                if (already) openArticleIfNeeded();
                else this.openPublishPagesModal().then(openArticleIfNeeded).catch(() => {});
            } else if (route.view === 'settings') {
                // イシュー#494: #/settings への直リンク・起動時の着地・リロード (#468では見送り、ここで対応)
                const modal = document.getElementById('settings-modal');
                const already = modal && modal.classList.contains('show');
                if (!already) { const cat = this._takeSettingsLandCat(); this._openSettingsModal(cat || undefined, { reopen: !!(this.nav && this.nav.hasFace('settings-cat')) }); }
            } else if (route.view === 'shelves') {
                // イシュー#1114: #/shelves への直リンク・起動時の着地・リロード (開いていた編集の欄も開く)
                const f = this.nav && this.nav.state.faces.find((x) => x.id === 'shelves-page');
                if (!this._overlays().has('shelves-page')) this.showBookshelfManager({ edit: (f && f.extra && f.extra.edit) || null });
            } else if (route.view === 'import') {
                // イシュー#1180: #/import への直リンク・起動時の着地・リロード (手順の所から)
                if (!this._overlays().has('import-modal')) this.showImportModal();
            } else if (route.view === 'plugins') {
                // イシュー#943: #/plugins への直リンク・起動時の着地・リロード (親の設定の一覧を先に開く)
                // 写しにプラグイン1件のページの段が残っていれば、そのページまで開く (イシュー#1165)
                const f = this.nav && this.nav.state.faces.find((x) => x.id === 'plugin-page');
                const x = (f && f.extra) || {};
                (x.pluginId ? this._openPluginPage(x.pluginId) : x.add ? this._openPluginAddPage() : this._openPluginsPage()).catch(() => {});
            }
        } finally {
            this._suppressRouterUpdate = false;
        }
    }

    // イシュー#359: UI 由来の hash 遷移 (ホーム/本棚/本) の唯一の入口。_applyRoute 由来 (_suppressRouterUpdate) では呼ばない。
    _navigateFromUi(kind, ...args) {
        if (!this.router) return false;
        this._closeOverlayFacesSilently();
        // 打ちかけのテンプレートが在れば、面を閉じ始める前に確かめる (下の設定から閉じると、［編集を続ける］の後に設定だけが無くなる・イシュー#1216)
        if (this._bookMemoTplDirty && this._bookMemoTplDirty()) {
            const toList = this._bookMemoTplPageBack;
            this._formBackGuard('book-memo-tpl-page-body', {}, () => { toList(); this._navigateFromUi(kind, ...args); });
            return true;
        }
        const go = () => {
            // replace/push の判断は台帳 (historyOp: overlay を閉じた遷移は replace・他は push)。router._setHash が nav へ委譲する
            if (kind === 'main') this.router.navigateMain();
            else if (kind === 'bookshelf') {
                this.router.navigateBookshelf(args[0], args[1]);
                // イシュー#1180: 読み直したページを閉じた着地は、下の段の画面 (ホーム) を出し直す。選んだ本棚の画面に揃える
                if (pageOpen && !document.body.classList.contains('app-view-bookshelf')) this._setBodyView('bookshelf');
            } else if (kind === 'book') this.router.navigateBook(args[0], args[1]);
        };
        // イシュー#760: 直前に別の面 (パレット等) を閉じた戻るの予約 (go) が着地する前に面を閉じて移ると、2つの go が
        // 重なって設定が残った (X19・パレットの「ホーム」)。面が開いている時だけ、予約の着地を待ってから移る
        const afterLanding = (fn) => {
            if (!(this.nav && this.nav._pendingGo)) { fn(); return; }
            let done = false;
            const once = () => { if (done) return; done = true; window.removeEventListener('popstate', onPop); setTimeout(fn, 0); };
            const onPop = () => once();
            window.addEventListener('popstate', onPop);
            setTimeout(once, 400); // 着地の知らせが来ない時の上限
        };
        const pageOpen = ['settings-modal', 'plugins-page', 'shelves-page', 'import-modal'].some((id) => this._overlays().has(id));
        // イシュー#760: 設定 (exit:'page' の面) が開いていれば閉じてから移る。イシュー#1113: 節のページから閉じると段を2つ戻る予約が
        // 出るので、その着地も待つ (待たずに移ると、移った先が戻りで消えて元の画面に残った・下のメニューの「ホーム」)
        // ページの下に記事の画面が残っている時は、記事も閉じてから移る (閉じないと、移った先の上に記事が出る・イシュー#1210)
        if (pageOpen) afterLanding(() => {
            this._closePageFacesForNav();
            afterLanding(() => { if (!this._overlays().has('publish-pages-modal')) { go(); return; } this._leaveArticlesForNav().then((ok) => { if (ok) go(); }); });
        });
        else go();
        return true;
    }

    // 記事の画面を、左上の「←」と同じ道 (保存を確かめ、失敗なら聞く) で閉じる。とどまった時は false
    async _leaveArticlesForNav() {
        // 閉じた分の「戻る」が着地し、下の面 (「仕上げと送信」) が開き直し終わるのを待ってから、次を閉じる
        const landed = async () => {
            for (let i = 0; i < 20 && this.nav && this.nav.goPending(); i++) await new Promise((r) => setTimeout(r, 20));
            if (this.nav) await this.nav.landing;
        };
        await landed();
        if (!document.getElementById('art-edit-view').hidden && !(await this._artExitEditToList())) return false;
        await landed();
        if (this._overlays().has('publish-pages-modal')) this.closePublishPagesModal();
        await landed();
        return true;
    }

    // イシュー#760: exit:'page' の面 (設定・プラグイン) は「行き先の1つ」(#511 X1 §4-2・PC は←も×も無く左ナビで出る)。
    // 左ナビ・パレットで別の行き先へ移る時はこの1か所で閉じる。#435 (11/02) で左ナビが押せるようになった後も、
    // hash だけ変わり面が最前面に残っていた (ハヘロ報告「設定が常に最前面・公開以外に移れない」)。
    // 閉じた面があれば true
    _closePageFacesForNav() {
        const ov = this._overlays();
        let closed = false;
        // イシュー#943: プラグインのページは親の設定ごと閉じる (見た目だけ先に外し、段は設定の閉じ方で畳む)
        if (ov.has('plugins-page')) { ov.close('plugins-page', { reason: 'program' }); this._surface().close('plugins-page', { hist: false }); closed = true; }
        if (ov.has('settings-modal')) { this._closeSettingsModal(); closed = true; }
        // 本棚管理と本を取り込むページは重なる事がある＝上から順に閉じる
        for (const id of ov.stack.map((x) => x.id).filter((x) => ['shelves-page', 'import-modal'].includes(x)).reverse()) {
            if (id === 'import-modal') this.closeImportModal(); else this._closeShelvesPage();
            closed = true;
        }
        return closed;
    }

    // ビューの上に重なる面 (ドロワー/パレット) を、履歴を動かさず静かに閉じる (silent オプションは #259 で既設)。
    // 他のモーダルは hash 遷移の対象外 (従来どおり開いたまま) = 挙動を変えない。
    _closeOverlayFacesSilently() {
        this._closeFloatingFaces();
        if (document.body.classList.contains('drawer-open')) this._closeDrawer({ silent: true });
        const pal = document.getElementById('command-palette');
        if (pal && !pal.hidden) this._closePalette({ silent: true });
    }

    // イシュー#359 段階①: 同期完了時に「表示に影響する内容が変わったか」を比べるための指紋。
    // 変わっていなければ一覧 (800冊で約350ms) を作り直さない。比較できない時は「変わった」扱い (描画する側に倒す)。
    _renderFingerprint() {
        try {
            const ud = this.userData || {};
            const { _storage, ...rest } = ud;
            const st = _storage ? Object.assign({}, _storage, { libraryBooks: undefined }) : null;
            return JSON.stringify([(this.books || []).map((b) => [b.asin, b.title, b.productImage, b.readStatus]), rest, st]);
        } catch (_) { return `changed-${Date.now()}-${Math.random()}`; }
    }

    // イシュー#359 段階①: 並べ替えで動かした1冊だけを DOM 上で目標位置へ移す (_saveDetailSectionOrder と同型)。
    // 一覧800枚の作り直し (約365ms) を避ける。要素が見つからない時は false を返し、呼び出し元が従来どおり作り直す。
    _moveBookElement(draggedASIN, targetASIN) {
        const container = document.getElementById('bookshelf');
        if (!container) return false;
        this._flushListTail(); // 段階描画の途中でも、残りを置き切ってから1冊を動かす (#401)
        const sel = (asin) => container.querySelector(`.book-item[data-asin="${CSS.escape(asin)}"]`);
        const dragged = sel(draggedASIN);
        const target = sel(targetASIN);
        if (!dragged || !target || dragged === target) return false;
        target.before(dragged);
        // 描画用配列も同じ順に揃える (次の全件描画・前後の本の参照で齟齬を出さない)
        const fb = this.filteredBooks || [];
        const di = fb.findIndex((b) => b.asin === draggedASIN);
        if (di !== -1) {
            const [item] = fb.splice(di, 1);
            const ti = fb.findIndex((b) => b.asin === targetASIN);
            if (ti !== -1) fb.splice(ti, 0, item); else fb.push(item);
        }
        return true;
    }

    // 本棚そのものの変更 (名前・アイコンの変更・作成・親の付け替え・削除) を、開いている本の詳細の本棚セクションへ反映する
    // (イシュー#623)。渡す本は、変わった本棚に入っている本と、開いている詳細の本。所属ではなく本棚そのものが変わるので、
    // 開いている本がその本棚に入っていなくても書き換える (編集モードの「本棚を追加」の選択肢には、入っていない本棚が並ぶ)。
    _applyShelfChangeToDetail(shelves) {
        const asins = [];
        for (const bs of shelves) {
            for (const asin of (bs.books || [])) asins.push(asin);
        }
        if (this._lastDetailBook) asins.push(this._lastDetailBook.asin);
        this._applyDetailShelvesEverywhere(asins);
    }

    // このページで消した本棚の slug は使い回さない。使うと、［元に戻す］で戻す本棚とぶつかる (イシュー#1220)
    _generateDefaultSlug() {
        const existing = new Set([...this.bookshelfManager.getBookshelves().map(b => b.id), ...(this._removedShelfSlugs || [])]);
        let i = 1;
        while (existing.has(`bookshelf${i}`)) i++;
        return `bookshelf${i}`;
    }

    async deleteBookshelf(bookshelfId) {
        const bookshelf = this.bookshelfManager.getBySlug(bookshelfId);
        if (!bookshelf) return;

        if (SyncConfigManager.pageMoved()) return; // 消しても保存されない。わけは pageMoved が出す (イシュー#1166)

        const label = this.bookshelfManager.getShelfTextLabel(bookshelf);
        let _removedTargets = [];
        let undo = null;
        const result = await this.bookshelfManager.remove(bookshelf.internalId, {
            confirmCallback: async (targets) => {
                _removedTargets = targets.slice();
                const children = targets.filter(t => t !== bookshelf);
                const cascade = children.length
                    ? `\n\n子の本棚も削除されます：\n${children.map(t => `・${this.bookshelfManager.getShelfTextLabel(t)}`).join('\n')}`
                    : '';
                const ok = await confirmDialog({
                    title: '本棚を削除',
                    message: `本棚「${label}」を削除しますか？\n\n中の本は削除されません。「すべての本」に残ります。${cascade}`,
                    okLabel: '削除する',
                    danger: true
                });
                if (ok) undo = window.BookUndo.capture(this, [], { shelves: targets });
                return ok;
            }
        });

        if (!result) return;
        const done = undo.done();

        await this.saveUserData();
        this._shelfSavedAt = Date.now();
        // 削除された本棚 (カスケード分も含む)。消す前に受け取った本棚なので、入っていた本 (books) はそのまま残っている
        const removed = _removedTargets.length ? _removedTargets : [bookshelf];
        // プラグイン通知
        if (this.pluginAPI) {
            for (const t of removed) {
                this.pluginAPI._emit('bookshelf:removed', { internalId: t.internalId, meta: { ...t } });
            }
        }
        this.updateBookshelfSelector();
        this.renderBookshelfList();

        // 開いている本棚が消えた本棚 (子孫を含む) なら「すべての本」へ (イシュー#634)
        const left = await this._leaveRemovedShelf(removed);
        // 開いている詳細の本棚のチップと選択肢 (イシュー#623)。開いている本棚を切り替えた後に呼ぶ (チップの強調を今の本棚に合わせる)
        this._applyShelfChangeToDetail(removed);
        const slugs = removed.map(t => t.id);
        this._offerBookUndo(`本棚「${label}」を削除しました。`, done, { after: () => {
            slugs.forEach(slug => this._shelvesRemovedOnPage?.delete(slug)); // 戻した本棚へ「←」で着いた時に「すべての本」へ替えない
            this._backToShelf(left);
        } });
    }

    // 開いている本棚 (currentBookshelf) が、消えた本棚の一覧 removed (子孫を含む) に入っていたら「すべての本」へ移す (イシュー#634)。
    // currentBookshelf は slug の時と internalId の時があるので両方で比べる。本棚ビューを表示中なら、本棚の切り替えと同じ道
    // (switchBookshelf) を通して見出し・一覧・ツリーの選択・URL を揃える。URL は置き換える (消えた本棚の段を戻る用の履歴に残さない)。
    // ホーム等で本棚ビューを表示していない時は画面を動かさず、次に本棚を開く時の行き先だけ「すべての本」にする。
    // 返り値 = 移した時だけ { shelf: 開いていた本棚, at: どこから移したか }。消すのを戻した時に _backToShelf へ渡す (イシュー#1220)
    async _leaveRemovedShelf(removed) {
        const cur = this.currentBookshelf;
        const shelf = cur && removed.find(t => t.id === cur || t.internalId === cur);
        if (!shelf) return null;
        if (!document.body.classList.contains('app-view-bookshelf')) {
            this.currentBookshelf = 'all';
            this.applyFilters();
            return { shelf, at: 'behind' };
        }
        // 本棚管理のページから消した時と、プラグインの画面で「自動の本棚」を切った時 (イシュー#1165) は、ページを残したまま、下の行き先だけ「すべての本」にする (イシュー#1114)。
        // 下の段の URL は消えた本棚を指しているので、戻って着いた時に _applyRoute が「すべての本」へ替える
        if (this._overlays().has('shelves-page') || this._overlays().has('plugins-page')) {
            removed.forEach((t) => (this._shelvesRemovedOnPage || (this._shelvesRemovedOnPage = new Set())).add(t.id));
            this.currentBookshelf = 'all';
            this.applyFilters();
            return { shelf, at: 'page' };
        }
        // スマホ幅でドロワーのツリーから消した時は、ドロワーの段を先に戻して (着地を待って) から、消えた本棚の段を置き換える。
        // 待たずに置き換えると、閉じる戻る (history.back) が置き換えの後に着地し、消えた本棚の段からホームへ飛ばされる。
        // 静かに閉じる (silent) とドロワーの段が「すべての本」に置き換わり、下に消えた本棚の段が残る (どちらも #634 step2 の実測)
        if (document.body.classList.contains('drawer-open')) {
            await new Promise((resolve) => {
                const done = () => { clearTimeout(timer); window.removeEventListener('popstate', done); resolve(); };
                // #259 の方針 (時間で待たない) の例外: 主は popstate の着地で、1秒は戻るが起きない時に止まらないための保険。当たっても同じ切り替えを1回するだけ
                const timer = setTimeout(done, 1000);
                window.addEventListener('popstate', done);
                this._closeDrawer();
            });
        }
        this.switchBookshelf('all', { replace: true });
        return { shelf, at: 'view' };
    }

    // 消した本棚を戻した後、_leaveRemovedShelf が「すべての本」へ移した分を元へ戻す (イシュー#1220)。left = _leaveRemovedShelf の返り値。
    // 間にほかの画面や本棚へ移っていたら、画面は動かさない
    _backToShelf(left) {
        if (!left || this.currentBookshelf !== 'all' || !this.bookshelfManager.getBookshelves().includes(left.shelf)) return;
        const pageOpen = this._overlays().has('shelves-page') || this._overlays().has('plugins-page');
        if (!document.body.classList.contains('app-view-bookshelf') || (left.at === 'page' && pageOpen)) {
            this.currentBookshelf = left.shelf.id; // 次に本棚を開く時の行き先だけ
            this.applyFilters();
            return;
        }
        const route = this.router.parse(window.location.hash);
        if (left.at !== 'behind' && !pageOpen && route.view === 'bookshelf' && route.slug === 'all') this.switchBookshelf(left.shelf.id, { replace: true });
    }

    /** 本の詳細の［本棚に追加］で、本棚を1つ押した時 (イシュー#1215)。親の本棚にも入れる。子の本棚へは入れない (窓も開かない) */
    async addBookToBookshelf(asin, internalId) {
        const shelf = this.bookshelfManager.getById(internalId);
        if (!shelf) {
            toast('本棚が見つかりません。');
            return;
        }
        if ((shelf.books || []).includes(asin)) {
            toast(`この本は「${this.bookshelfManager.getShelfTextLabel(shelf)}」に入っています。`);
            return;
        }
        if (SyncConfigManager.pageMoved()) return; // 保存されないので入れない。わけは pageMoved が出す (イシュー#1166)
        // 入れた行が見えるよう、その本棚と親を開いておく (イシュー#757)
        if (this._detailShelfTreeOn()) {
            this._detailShelfTreeOpenTo(this._detailShelfTreeState(asin, this._currentBookshelfInternalId()).open, shelf);
        }
        const dest = this._addToShelfWithParents([asin], internalId);
        await this.saveUserData();
        this._repaintBooks([asin]);
        toast(`${dest}に追加しました。`);
    }

    _chooseDescendantsToAddTo(descendants) {
        return new Promise((resolve) => {
            if (!descendants || descendants.length === 0) {
                resolve([]);
                return;
            }
            const modal = document.getElementById('descendants-pick-modal');
            const list = document.getElementById('descendants-pick-list');
            const confirmBtn = document.getElementById('descendants-pick-confirm');
            const skipBtn = document.getElementById('descendants-pick-skip');
            const closeBtn = document.getElementById('descendants-pick-modal-close');

            list.innerHTML = `
                <label style="display: block; padding: 0.25rem 0; font-weight: bold;">
                    <input type="checkbox" id="descendants-pick-all">
                    すべて選択
                </label>
                <hr style="margin: 0.5rem 0;">
            ` + descendants.map(d => `
                <label style="display: block; padding: 0.25rem 0;">
                    <input type="checkbox" class="descendants-pick-item" value="${d.internalId}">
                    <span data-icon-value="${(d.iconName || 'library').replace(/"/g,'&quot;')}" style="display:inline-flex;vertical-align:-3px;color:var(--accent);margin-right:0.25rem;">${window.renderIcon(d.iconName || 'library', { size: 14 })}</span><span class="descendants-pick-name">${(window.BookshelfUI && window.BookshelfUI.shelfPathHtml ? window.BookshelfUI.shelfPathHtml(this.bookshelfManager, d) : BookshelfEscape.escapeHtml(d.name))}</span>
                </label>
            `).join('');

            const allCheck = document.getElementById('descendants-pick-all');
            allCheck.addEventListener('change', () => {
                list.querySelectorAll('.descendants-pick-item').forEach(c => {
                    c.checked = allCheck.checked;
                });
            });

            // 重なり管理役 (イシュー#367): 小 (sm)。履歴は従来どおり _modalHistPush/Pop (hist:false = 管理役は履歴に触らない)
            this._overlays().open(modal, { kind: 'modal', size: 'sm', hist: false });
            requestAnimationFrame(() => { if (window.BookshelfUI && window.BookshelfUI.fitShelfPaths) window.BookshelfUI.fitShelfPaths(list); }); // イシュー#746 (T1)

            const cleanup = ({ fromHistory = false } = {}) => {
                this._overlays().close('descendants-pick-modal', { reason: fromHistory ? 'history' : 'button' });
                this._surface().close('descendants-pick-modal', { fromHistory });
                confirmBtn.removeEventListener('click', onConfirm);
                skipBtn.removeEventListener('click', onSkip);
                closeBtn.removeEventListener('click', onSkip);
            };
            const onConfirm = () => {
                const selected = Array.from(list.querySelectorAll('.descendants-pick-item:checked'))
                    .map(c => c.value);
                cleanup();
                resolve(selected);
            };
            const onSkip = () => {
                cleanup();
                resolve([]);
            };
            confirmBtn.addEventListener('click', onConfirm);
            skipBtn.addEventListener('click', onSkip);
            closeBtn.addEventListener('click', onSkip);
            // スマホ戻る: スキップ扱いで閉じる (Promise を必ず resolve する)
            this._surface().open('descendants-pick-modal', { close: (o) => { cleanup(o); resolve([]); }, extra: { descIds: descendants.map((d) => d.internalId) } });
        });
    }

    async removeFromBookshelf(asin, bookshelfId) {
        const bookshelf = this.bookshelfManager.getBySlug(bookshelfId);
        if (!bookshelf || !bookshelf.books) {
            toast('本棚が見つかりません。');
            return;
        }
        // 特殊本棚（all）からの削除は permanent でないため excludeBook を案内
        if (bookshelf.isSpecial) {
            toast('「すべての本」から外す時は「すべての本から除外」を使います。');
            return;
        }

        if (!bookshelf.books.includes(asin)) {
            toast(`この本は「${this.bookshelfManager.getShelfTextLabel(bookshelf)}」にありません。`);
            return;
        }
        if (SyncConfigManager.pageMoved()) return; // 保存されないので、箱も出さない。わけは pageMoved が出す (イシュー#1166)

        const title = this.books.find(b => b.asin === asin)?.title || 'この本';
        const shelfLabel = this.bookshelfManager.getShelfTextLabel(bookshelf);
        const descendantsWithBook = this.bookshelfManager.getDescendants(bookshelf.internalId).filter(d => (d.books || []).includes(asin));
        let message = `「${title}」を「${shelfLabel}」から外しますか？\n\n本自体は削除されません。`;
        if (descendantsWithBook.length > 0) {
            const names = descendantsWithBook.map(d => `・${this.bookshelfManager.getShelfTextLabel(d)}`).join('\n');
            message += `\n\n子の本棚からもまとめて外れます:\n${names}`;
        }
        if (!(await window.confirmDialog({ title: '本棚から外す', message, danger: true, okLabel: '外す' }))) return;
        asin = this._bookByNumber(asin)?.asin || asin; // 箱が出ている間に、番号の変更が終わる事が在る

        const undo = window.BookUndo.capture(this, [asin]);
        // BookshelfManager 経由でカスケード削除
        this.bookshelfManager.removeBookFromBookshelf(bookshelf.internalId, asin);
        const done = undo.done();
        await this.saveUserData();

        // 詳細は閉じない。所属本棚の行だけを替える (編集中に打った字と、［変更］を押していない ASIN を残す・イシュー#1215)
        this._repaintBooks([asin]);
        const pane = document.getElementById('book-detail-pane');
        const at = document.activeElement;
        // 押した［外す］は消えたので、次に押す所へ。保存を待つ間にほかの所へ移っていたら動かさない
        if (this._lastDetailBook?.asin === asin && (!at || at === document.body || at.closest('.bd-section[data-section="bookshelves"]'))) {
            pane?.querySelector('.bd-shelf-add')?.focus({ preventScroll: true });
        }
        this._offerBookUndo(`「${title}」を「${shelfLabel}」から外しました。`, done);
    }

    /** 本棚の所属・除外が変わった後の描き直し: 一覧・冊数・本棚管理・開いている詳細の所属本棚の行 */
    _repaintBooks(asins) {
        this.applyFilters();
        this.renderBookshelfList();
        this._applyDetailShelvesEverywhere(asins);
        this._onLibraryChanged(); // 左ツリーの本棚の冊数と、ホームの本棚別 Top5 (イシュー#615)
    }

    /**
     * 本の操作の後の、［元に戻す］付きの知らせ (イシュー#1215)。done = 操作の直後の BookUndo の控え。戻せるのは最後の1回だけ
     * (前の知らせを残すと、後の操作ごと戻る)。done が null (何も変わっていない) なら字だけ。保存先が替わったページでは出さない。
     * after = 戻した後に呼ぶ物 (消した本棚の画面へ戻す・イシュー#1220)
     */
    _offerBookUndo(message, done, { after = null } = {}) {
        this._bookUndoToast?.remove();
        this._bookUndoToast = null;
        if (SyncConfigManager.pageMoved({ quiet: true })) return;
        if (!done) { toast(message); return; }
        this._bookUndoToast = window.UndoToast.show(message, { onUndo: () => {
            if (SyncConfigManager.pageMoved()) return; // わけは pageMoved が出す
            const back = done.restore();
            if (!back.restored) { toast('別の変更が入っているため、元に戻せませんでした。', { type: 'warn' }); return; }
            if (back.unexcluded.length) localStorage.setItem('virtualBookshelf_library', JSON.stringify(this.bookManager.library));
            const saved = this.saveUserData();
            back.noted.forEach((a) => this._applyRatingEverywhere(a, Number(this.userData.notes?.[a]?.rating) || 0)); // 読了日の行もここで替わる
            this._repaintBooks(back.asins);
            if (back.unexcluded.length) this.renderExclusionsList();
            if (after) after();
            if (back.shelves.length) this._repaintShelves(back.shelves); // 開いている本棚を決めた後 (題と、詳細のチップの強調を今の本棚に合わせる)
            if (this.selectMode) this._updateBulkBar();
            saved.then(() => {
                if (!this.pluginAPI) return;
                back.shelves.forEach((s) => this.pluginAPI._emit('bookshelf:created', { meta: s }));
                back.unexcluded.forEach((a) => this.pluginAPI._emit('book:added', { book: { ...this.books.find(b => b.asin === a) }, reason: 'unexcluded' }));
                back.noted.forEach((a) => this.pluginAPI._emit('note:updated', { asin: a, note: this.userData.notes?.[a] || { memo: '', rating: 0 } }));
            });
        } });
    }

    /**
     * all本棚から除外（library.json には残るが表示・操作対象から外れる）
     */
    // 書誌の写し (_storage.libraryBooks) に入れる1冊の形
    _libraryRecordOf(b) {
        return {
            asin: b.asin,
            title: b.title || '',
            authors: b.authors || '',
            acquiredTime: b.acquiredTime || Date.now(),
            readStatus: b.readStatus || 'UNKNOWN',
            productImage: b.productImage || '',
            source: b.source || 'unknown',
            addedDate: b.addedDate || Date.now(),
            ...(b.updatedAsin ? { updatedAsin: b.updatedAsin } : {}),
            ...(b.originType ? { originType: b.originType } : {}),
            ...(b.statusFromPlatformSearch ? { statusFromPlatformSearch: b.statusFromPlatformSearch } : {}),
            ...(b.lendingType ? { lendingType: b.lendingType } : {}),
            ...(b.lendingStatus ? { lendingStatus: b.lendingStatus } : {})
        };
    }

    // 端末の控え (virtualBookshelf_userData) へ書く _storage (イシュー#675・ADR-175)。全書誌の写し libraryBooks は容量のため
    // 持たず、除外した本の書誌だけを excludedBooks に残す (exclusions の ASIN に当たる分)。控えに書く3か所 (saveUserData・
    // _applyLoadedState・_applyMergedRemote) はここを通す。見える本 (virtualBookshelf_library) と合わせると library.json
    // (除外を含む全書誌) に当たる。保存先へは _storage を丸ごとは送らないので、同期で書くファイルは変わらない
    _storageForDevice(st) {
        if (!st) return st;
        const { libraryBooks, excludedBooks, ...rest } = st;
        const excluded = new Set(Array.isArray(st.exclusions) ? st.exclusions : []);
        // 番号ごとに、後の一覧 (写し) の物を採る。同じ一覧に同じ番号の別の本が在れば、どちらも残す (イシュー#1211)
        const byAsin = new Map(); // 番号 → { list: どの一覧の物か, books }
        [excludedBooks, libraryBooks].forEach(list => (Array.isArray(list) ? list : []).forEach(b => {
            if (!b || !excluded.has(b.asin)) return;
            const kept = byAsin.get(b.asin);
            if (kept && kept.list === list) kept.books.push(b);
            else byAsin.set(b.asin, { list, books: [b] });
        }));
        if (byAsin.size > 0) rest.excludedBooks = [...byAsin.values()].flatMap(k => k.books);
        return rest;
    }

    // 書誌の写しを「見える本 ∪ 控えに残した除外した本の書誌」で組み直す (イシュー#675)。起動の1段目 (端末の控えを読んだ直後)
    // と、写しが無いまま除外する時に呼ぶ。保存先につないでいる時は、2段目の _applyLoadedState が library.json で置き換える。
    // always=false (起動) は、控えに除外した本の書誌がある時だけ作る (除外が無い利用者の写しは今どおり作らない)
    _restoreLibraryCopy(always = false) {
        const st = this.userData && this.userData._storage;
        if (!st || Array.isArray(st.libraryBooks)) return;
        const kept = Array.isArray(st.excludedBooks) ? st.excludedBooks : [];
        if (!always && kept.length === 0) return;
        const visible = this.books || [];
        const seen = new Set(visible.map(b => b.asin));
        st.libraryBooks = [...visible.map(b => this._libraryRecordOf(b)), ...kept.filter(b => b && !seen.has(b.asin))];
    }

    // 取り込むファイルにある除外中の本の書誌を、書誌の写しへ補う (除外は外さない・取り込む本にも入れない・イシュー#675)。
    // 書誌を失った端末 (この決まりより前に保存先なしで除外して再読込した控え) でも、取込の後は除外を取り消せるようにする。
    // 補った時だけ保存する (次の保存で端末の控えの excludedBooks に残り、保存先につないでいれば library.json にも入る)
    async _fillExcludedBooksFrom(books) {
        const st = this.userData && this.userData._storage;
        const excluded = new Set((st && st.exclusions) || []);
        if (excluded.size === 0 || !Array.isArray(books)) return 0;
        if (!Array.isArray(st.libraryBooks)) this._restoreLibraryCopy(true);
        const lib = st.libraryBooks;
        const missing = books.filter(b => b && excluded.has(b.asin) && !lib.some(x => x.asin === b.asin)); // 先に選び終える (同じ番号の2冊目も補う・イシュー#1211)
        missing.forEach(b => lib.push(this._libraryRecordOf(b)));
        const filled = missing.length;
        if (filled > 0) {
            await this.saveUserData();
            this.renderExclusionsList();
        }
        return filled;
    }

    /**
     * 除外のコア処理 (確認・保存・再描画なし)。単体/一括の両方から呼ぶ。
     * library.books からの除去と exclusions/_storage の更新まで行う。
     */
    _excludeAsinCore(asin) {
        if (!this.userData._storage) this.userData._storage = {};
        if (!Array.isArray(this.userData._storage.exclusions)) this.userData._storage.exclusions = [];
        if (!Array.isArray(this.userData._storage.libraryBooks)) this._restoreLibraryCopy(true);
        // 除外する本の書誌は、除外する直前の蔵書から必ず写しに入れる。写しを作った後に取り込んだ本や、再読込の後に
        // 組み直した写しにも、除外した本の書誌が欠けないようにする (イシュー#675)。写しに在る時も、写しを作った後に直した題・著者などを
        // 残すため今の蔵書の物に替える (写しが古いままだと、除外の後の保存で前の題に戻る・イシュー#1215)
        // 同じ番号の本が2冊在れば2冊とも除外になるので、その番号の書誌は蔵書に在る分を全部入れる (イシュー#1211)
        const lib = this.userData._storage.libraryBooks;
        const current = (this.books || []).filter(b => b.asin === asin);
        if (current.length) {
            const at = lib.findIndex(b => b.asin === asin);
            const rest = lib.filter(b => b.asin !== asin);
            rest.splice(at < 0 ? rest.length : at, 0, ...current.map(b => this._libraryRecordOf(b)));
            this.userData._storage.libraryBooks = rest;
        }
        if (!this.userData._storage.exclusions.includes(asin)) {
            this.userData._storage.exclusions.push(asin);
        }
        this.bookManager.library.books = this.bookManager.library.books.filter(b => b.asin !== asin);
        this.bookManager.library.metadata.totalBooks = this.bookManager.library.books.length;
        if (this.userData.bookOrder && Array.isArray(this.userData.bookOrder.all)) {
            this.userData.bookOrder.all = this.userData.bookOrder.all.filter(a => a !== asin);
        }
    }

    async excludeBook(asin) {
        if (SyncConfigManager.pageMoved()) return; // 保存されないので、箱も出さない。わけは pageMoved が出す (イシュー#1166)
        // ［変更］を押していない ASIN は、除外の前に確かめる (除外した後では、本が蔵書に無くて直せない・イシュー#1215)
        if (!(await this._settleNumberEdit(asin))) return;
        const book = this._bookByNumber(asin);
        if (!book) {
            toast('本が見つかりません。');
            return;
        }
        asin = book.asin;
        // 公開中の記事に入っている本なら件数を足す (記事からは消さず、次の更新で公開から消える・イシュー#669)
        const pubNote = this._artPublishedNoteFor ? await this._artPublishedNoteFor([asin]) : '';
        const okExclude = await confirmDialog({
            title: 'すべての本から除外',
            message: `「${book.title}」を『すべての本』から除外しますか？\n\n取り込み直しても戻りません。\n「除外した本」の画面で元に戻せます。${pubNote}`,
            okLabel: '除外する',
            danger: true
        });
        if (!okExclude) {
            return;
        }
        if (!this.books.some(b => b.asin === asin)) return; // 番号の変更を待つ間に2回押した・箱の間にほかの端末が除外した
        const undo = window.BookUndo.capture(this, [asin]);
        this._excludeAsinCore(asin);
        const done = undo.done();
        if (!SyncConfigManager.pageMoved()) localStorage.setItem('virtualBookshelf_library', JSON.stringify(this.bookManager.library)); // イシュー#1166
        this.books = this.bookManager.getAllBooks();

        await this.saveUserData();
        if (this.pluginAPI) this.pluginAPI._emit('book:removed', { asin, reason: 'excluded' });
        this.applyFilters();
        this.updateDisplay();
        this.updateStats();
        this._onLibraryChanged();
        this.closeModal();
        this._offerBookUndo(`「${book.title}」を除外しました。`, done);
    }

    /**
     * その番号の本が「除外した本」に在れば書誌を返す (書誌が端末に無ければ { asin })。無ければ null (イシュー#1175)。
     * this.books は除外を引いた後の蔵書なので、番号を蔵書へ入れる前はこちらも見る。入れると読み直しの時に本棚から消える
     */
    _excludedBookByNumber(asin) {
        const st = this.userData?._storage;
        if (!Array.isArray(st?.exclusions) || !st.exclusions.includes(asin)) return null;
        const find = (books) => (books || []).find(b => b && b.asin === asin);
        return find(st.libraryBooks) || find(st.excludedBooks) || { asin };
    }

    /**
     * 除外を解除（library.json から書誌を取り出して復活）
     */
    async unexcludeBook(asin) {
        if (!this.userData._storage || !Array.isArray(this.userData._storage.exclusions)) return;
        if (!this.userData._storage.exclusions.includes(asin)) return;
        if (SyncConfigManager.pageMoved()) return; // 保存されないので「元に戻しました」と出さない (イシュー#1166)

        // 同じ番号の本が2冊在れば、2冊とも戻す (除外は番号で持つので、片方だけを除外のまま残せない・イシュー#1211)
        const recordsIn = (list) => (list || []).filter(b => b && b.asin === asin);
        const inCopy = recordsIn(this.userData._storage.libraryBooks);
        const books = inCopy.length ? inCopy : recordsIn(this.userData._storage.excludedBooks);
        const book = books[0];
        if (!book) {
            // 書誌が端末に無い時 (この決まりより前に、保存先なしで除外して再読込した控え) は、除外を外さずに知らせる。
            // 外すと除外一覧にも蔵書にも出ない本になる (イシュー#675)。取込で書誌を補うと戻せる (_fillExcludedBooksFrom)
            toast('書誌が端末に無いため、Kindle から取り込み直すまで戻せません。', { type: 'warn' });
            return;
        }

        this.userData._storage.exclusions = this.userData._storage.exclusions.filter(a => a !== asin);

        if (!this.bookManager.library.books.some(b => b.asin === asin)) {
            this.bookManager.library.books.push(...books);
        }
        this.bookManager.library.metadata.totalBooks = this.bookManager.library.books.length;
        if (!SyncConfigManager.pageMoved()) localStorage.setItem('virtualBookshelf_library', JSON.stringify(this.bookManager.library)); // イシュー#1166
        this.books = this.bookManager.getAllBooks();

        if (!this.userData.bookOrder) this.userData.bookOrder = {};
        if (!Array.isArray(this.userData.bookOrder.all)) this.userData.bookOrder.all = [];
        if (!this.userData.bookOrder.all.includes(asin)) {
            this.userData.bookOrder.all.unshift(asin);
        }

        await this.saveUserData();
        if (this.pluginAPI) this.pluginAPI._emit('book:added', { book: { ...book }, reason: 'unexcluded' });
        this.applyFilters();
        this.updateDisplay();
        this.updateStats();
        this._onLibraryChanged();
        this.renderExclusionsList();
        toast(`「${book.title || asin}」を元に戻しました。`, { type: 'success' });
    }

    // イシュー#966: ハブの管理画面の［編集］の着地 (#/publish?pid=<publicId>)。publicId 欄で記事を引いて記事エディタを開く。
    // 保存先に未接続＝pid を sessionStorage に持ち、知らせと［保存先に接続］(接続して読み直した起動で開く・開いたら消す)。
    // 記事が無い＝知らせて公開の一覧へ。字は #966 step6 で確定
    _artLandByPid(pid) {
        const key = ART_LAND_PID_KEY;
        if (!SyncConfigManager.isConfigured()) {
            try { sessionStorage.setItem(key, pid); } catch (_) {}
            const m = document.getElementById('publish-pages-modal');
            if (m && m.classList.contains('show') && typeof this.closePublishPagesModal === 'function') { try { this.closePublishPagesModal(); } catch (_) {} }
            if (this.router) this.router.navigateMain({ replace: true });
            toast('保存先に接続すると、この記事を開きます。', {
                type: 'info', duration: 15000,
                action: { label: '保存先に接続', onClick: () => this._openSettingsModal('sync-method-select') }
            });
            return;
        }
        try { sessionStorage.removeItem(key); } catch (_) {}
        const modal = document.getElementById('publish-pages-modal');
        const ready = (modal && modal.classList.contains('show')) ? Promise.resolve() : this.openPublishPagesModal();
        Promise.resolve(ready).then(() => {
            const a = (this.publishArticleStore.articles() || []).find(x => x && x.publicId === pid);
            if (a) { this.router.navigatePublish(a.id, { replace: true }); return; }
            this.router.navigatePublish(null, { replace: true });
            toast('記事が見つかりません。', { type: 'error' });
        }).catch(() => {});
    }

    /**
     * push の共通処理 (ADR-030・#896): 接続/公開先 repo チェック → flushSync → exporter。戻り値 { ok, result?, reason? }。
     * opts.publishIds: その記事だけを送る (exporter.publishArticles)。
     * opts.unpublishIds: その記事だけを公開先から消す (exporter.unpublishArticles・push 済みの記事の削除が使う)。
     */
    async _runPublishExport({ publishIds = null, unpublishIds = null } = {}) {
        const toPublish = Array.isArray(publishIds) ? publishIds : [];
        const toRemove = Array.isArray(unpublishIds) ? unpublishIds : [];
        if (!toPublish.length && !toRemove.length) return { ok: false, reason: 'empty' };
        const opName = toPublish.length ? '送信' : '削除'; // 止めた時の知らせの字 (イシュー#1022)
        // 多重実行ガード: 公開処理は await を多数挟むため、連打/並行起動を防ぐ
        if (this._publishInFlight) {
            toast('記事を送信している途中です。', { type: 'warn' });
            return { ok: false, reason: 'inflight' };
        }
        if (!this._isSyncReady()) {
            await this._confirmOpenSettings('保存先が未設定です。設定の「同期」で選びます。', 'sync-method-select');
            return { ok: false, reason: 'sync' };
        }
        if (this.syncMethod !== 'github' && this.obsidianDirHandle) {
            this.storage.setDirHandle(this.obsidianDirHandle);
        }
        const pub = this.exporter._resolvePublishConfig();
        if (pub.target === 'hub') {
            // 共有ハブ公開: GitHub repo は不要。ハブへのログインだけ確認
            const hub = (SyncConfigManager.load().hub) || {};
            if (!(hub.key && hub.apiBase)) {
                await this._confirmOpenSettings('Asayake Reads への送信には、ログインが要ります。', 'account-section');
                return { ok: false, reason: 'hub' };
            }
        } else {
            // 自分の GitHub repo 公開: GitHub 接続と公開先 repo が必要
            const gh = (SyncConfigManager.load().github) || {};
            if (!gh.token) {
                await this._confirmOpenSettings('GitHub への公開には、設定の「同期」での接続が要ります。', 'sync-method-select');
                return { ok: false, reason: 'github' };
            }
            if (!pub.repo) {
                // リポジトリの欄は公開パネルの「送り先」の節に在る (イシュー#1022)。開くのは push の後始末が済んだ後
                // (呼んだ側の _artPickTargetIfAsked)＝ここで開くと、戻す途中の記事の状態を読む
                const ok = await confirmDialog({ title: '設定が必要です', message: '公開先のリポジトリが未設定です。送り先の欄で選びます。', okLabel: '送り先を選ぶ', cancelLabel: '閉じる' });
                this._pubTargetAsked = !!ok;
                return { ok: false, reason: 'repo' };
            }
        }
        // 保存先へ書くのを止めている間 (読込時の3択をまだ選んでいない) は、保存先に手元の編集が無い＝古い内容を公開しない。
        // 保存の失敗の印 (_syncError) ではなく、止めている状態そのものを見る (印が外れても止める・再読込の後も止める・イシュー#639)
        // 書き込み時の3択をまだ選んでいない (衝突中の印) 間も同じく止める
        if (this._loadConflictHold || SyncConfigManager.conflict()) {
            toast(window.SyncFailure.holdPublishMessage(opName), { type: 'warn' });
            return { ok: false, reason: 'hold' };
        }
        // 名前は問わない＝ハブは管理画面 (D1) が正本で門はハブが見る・自前 GitHub は名前を入れない (イシュー#966 step6)
        // 未保存編集が保存先に書けているかを公開後に判定するため、flush 前に pending 有無を記録
        let hadPending = this._pendingSync || this._syncInProgress;
        try { hadPending = hadPending || localStorage.getItem('virtualBookshelf_pendingSync') === '1'; } catch (_) {}

        this._publishInFlight = true;
        try {
            // 編集中の変更を確実に書き出してから export
            await this.flushSync();
            // flush で同期が失敗した場合、保存先には古い内容しか無い → 古い内容での公開を防ぐ
            // ハブの起動の読込が通信で失敗したままの間も止める。前はその失敗を _syncError で知らせていたので止まっていた
            // (#666 で知らせを _initLoadFailed に分けた後も同じに止める。GitHub は前から読込の失敗では止めていないので変えない)
            const hubLoadFailed = !!this._initLoadFailed && this.syncMethod === 'hub';
            if (hadPending && (this._syncError || hubLoadFailed)) {
                toast(`保存できていない変更があるため、${opName}を止めました。`, { type: 'warn' });
                return { ok: false, reason: 'flush' };
            }
            const result = toPublish.length
                ? await this.exporter.publishArticles(toPublish)
                : await this.exporter.unpublishArticles(toRemove);
            console.info('公開 URL:', result.siteUrl);
            // 自前 GitHub で、前に置いた一覧とアイコンを消した最初の回だけ知らせる (イシュー#966・字は #966 step6 で確定)
            if (result && result.topPageRemoved) {
                try { toast('前に置いた記事の一覧とアイコンを、公開先から消しました。', { type: 'info' }); } catch (_) {}
            }
            // ハブの門で公開待ちに留まった記事がある時に1回知らせる (イシュー#973・決め1)。字は pushPendingMessage の1か所
            if (result && Array.isArray(result.pendingIds) && result.pendingIds.length) {
                // まとめて push の間 (_pushPendingGate が配列) は溜めて、終わりに1回だけ出す (article-editor の _artBulkPublish)
                if (Array.isArray(this._pushPendingGate)) this._pushPendingGate.push(...(result.gate || []));
                else {
                    const msg = BookshelfExporter.pushPendingMessage(result.gate);
                    if (msg) { try { toast(msg, { type: 'warn' }); } catch (_) {} }
                }
            }
            // 送った記事の公開の状態を、一覧の札と push の後の箱にすぐ映す (イシュー#1137)
            if (toPublish.length && result && result.states) this._artNotePushStates(result);
            // 非公開のままの記事がある時も1回知らせる (イシュー#1086)。字は pushPrivateMessage の1か所。まとめて push の間は公開待ちと同じく溜める。
            // _pushedPrivateIds は、最後の push の時に非公開のままだった記事の id (この起動の間だけ)。push の後の箱 (_artRenderPublishPanel) が読む
            if (toPublish.length && result) {
                const privateIds = Array.isArray(result.privateIds) ? result.privateIds : [];
                const known = this._pushedPrivateIds || (this._pushedPrivateIds = new Set());
                for (const id of toPublish) known.delete(String(id));
                for (const id of privateIds) known.add(String(id));
                if (Array.isArray(this._pushPrivateIds)) this._pushPrivateIds.push(...privateIds);
                else {
                    const msg = BookshelfExporter.pushPrivateMessage(privateIds.length);
                    if (msg) { try { toast(msg, { type: 'warn' }); } catch (_) {} }
                }
            }
            // 公開先を記録 (target 切替時に旧公開先の残存を警告するため)
            try {
                const c = SyncConfigManager.load();
                c.publish = { ...(c.publish || {}), lastPublishedTarget: pub.target };
                SyncConfigManager.save(c);
            } catch (_) {}
            return { ok: true, result };
        } catch (e) {
            console.error('公開エクスポートエラー:', e);
            toast(e.message, { type: 'error' });
            return { ok: false, reason: 'export', error: e };
        } finally {
            this._publishInFlight = false;
        }
    }

    // 記事単位の公開系操作のガード _artRunExclusive は js/screens/article-editor.js に在る (説明もそちら・#906)。

    // アンカー要素の直下にメニューを position:fixed (ビューポート基準の絶対座標) で配置する。
    // menuEl は祖先の position/DOM構造を問わず fixed なので、祖先が overflow:auto の
    // スクロールコンテナ化していてもクリップされない (position:absolute だとクリップされる。
    // docs/ui-standards/implementation.md・イシュー#82 で #59 の .art-col スクロールコンテナ化により再発)。
    // 下に入らず上には入る→上開きへフリップ (is-up)。上下どちらにも入らなければ margin だけ
    // 空けて画面内へ収める (fixed のため scrollIntoView は効かない＝クランプのみで保証する)。
    // 呼ぶたびに向きをリセットするので、開くたびに呼び直せば前回の is-up は残らない。
    // align: 'center' (既定)・'start' (左端をそろえて右へ広がる)・'end' (右端をそろえて左へ広がる)。
    // inset はそろえる端を外へずらす幅、gap はアンカーとの間 (イシュー#1111。どちらも既定は 0＝今までどおり)
    _placeAnchoredMenu(anchorEl, menuEl, { align = 'center', inset = 0, gap = 0 } = {}) {
        menuEl.classList.remove('is-up');
        const margin = 8;
        const anchorRect = anchorEl.getBoundingClientRect();
        // 横の保証 (イシュー#749): 画面の幅 − 左右の margin より広いメニューは、その幅に詰めてから測る
        // (中身が1行のまま広がる箱でも画面の外へ出さない)。画面より狭いメニューは何も変わらない。
        // 前回ここで詰めた値だけを戻す (data-anchored-fit の印。CSS や他の処理が書いた inline は触らない)。
        if (menuEl.dataset.anchoredFit) { menuEl.style.maxWidth = ''; menuEl.style.maxHeight = ''; delete menuEl.dataset.anchoredFit; }
        let menuRect = menuEl.getBoundingClientRect();
        const maxW = window.innerWidth - margin * 2;
        if (menuRect.width > maxW) {
            menuEl.style.maxWidth = `${maxW}px`;
            menuEl.dataset.anchoredFit = '1';
            menuRect = menuEl.getBoundingClientRect();
        }
        // 下限 (イシュー#752): 画面の下端と、下の常設バー (印 data-anchored-floor・今は #mobile-bottom-nav) の上端の
        // 小さい方。バーは inert の中 (記事エディタ等の trap 面の後ろ)・箱が無い (PC の display:none)・見えていない時は数えない。
        let floor = window.innerHeight;
        document.querySelectorAll('[data-anchored-floor]').forEach((bar) => {
            if (bar.closest('[inert]') || !bar.getClientRects().length || getComputedStyle(bar).visibility !== 'visible') return;
            const br = bar.getBoundingClientRect();
            if (br.height > 0 && br.top < floor) floor = br.top;
        });
        const spaceBelow = floor - anchorRect.bottom - gap;
        const spaceAbove = anchorRect.top - gap;
        // 縦 (イシュー#749・#752): 上下どちらにも入らない、中をスクロールできるメニューは、下の空きが 120px 以上なら
        // 下に詰めてアンカーの下に出す (下端で挟むとアンカーを覆うため)。下が狭く上が 120px 以上なら、上に詰めて上に出す。
        // スクロールしないメニューは今までどおり挟むだけ。
        const oy = getComputedStyle(menuEl).overflowY;
        if (spaceBelow < menuRect.height + margin && spaceAbove < menuRect.height + margin && (oy === 'auto' || oy === 'scroll')) {
            const fit = spaceBelow - margin >= 120 ? spaceBelow - margin : (spaceAbove - margin >= 120 ? spaceAbove - margin : 0);
            if (fit) {
                menuEl.style.maxHeight = `${Math.floor(fit)}px`;
                menuEl.dataset.anchoredFit = '1';
                menuRect = menuEl.getBoundingClientRect();
            }
        }
        let top;
        if (spaceBelow < menuRect.height + margin && spaceAbove >= menuRect.height + margin) {
            menuEl.classList.add('is-up');
            top = anchorRect.top - gap - menuRect.height;
        } else {
            top = anchorRect.bottom + gap;
        }
        top = Math.max(margin, Math.min(top, floor - menuRect.height - margin));
        let left = align === 'start' ? anchorRect.left - inset
            : align === 'end' ? anchorRect.right + inset - menuRect.width
                : anchorRect.left + anchorRect.width / 2 - menuRect.width / 2;
        left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));
        menuEl.style.top = `${top}px`;
        menuEl.style.left = `${left}px`;
    }


    /**
     * 長文メモ books/<ASIN>__<title>.md を作成 / Obsidian で開く
     * 同期フォルダが vault 外の場合があるため、初回に vault 名・サブパスを設定で持つ
     */
    async openOrCreateBookMemo(asin) {
        if (!this._isSyncReady()) {
            // 行き先は、上の黄色の帯の［保存先を選ぶ］(data-status-action="open-sync") と同じ
            if (await confirmDialog({ title: '読書ノートを書くには、保存先の設定が必要です。', okLabel: '保存先を選ぶ' })) this._openSettingsModal('sync-method-select');
            return;
        }
        const book = this.books.find(b => b.asin === asin);
        if (!book) return;

        if (this.syncMethod !== 'github' && this.obsidianDirHandle) {
            this.storage.setDirHandle(this.obsidianDirHandle);
        }

        const settings = this.userData.settings || (this.userData.settings = {});
        const requestedOpenWith = settings.bookMemoOpenWith || 'app-editor';
        // クラウド同期 (GitHub / ハブ) では外部リンクは動かない (ローカルファイル不在のため強制 app-editor)
        const isCloud = (this.syncMethod === 'github' || this.syncMethod === 'hub');
        const openWith = isCloud ? 'app-editor' : requestedOpenWith;

        // アプリ内エディタ: モーダルを開き、雛形は EasyMDE 側で扱う (空時は buildBookMemoTemplate)
        if (openWith === 'app-editor') {
            await this._openBookMemoInAppEditor(asin, book);
            return;
        }

        // 外部エディタ向け: 雛形をまず書き込む (ファイルが存在しないと obsidian:// が無効になるため)
        let created = false;
        try {
            const exists = await this.storage.bookMemoExists(asin, book.title);
            if (!exists) {
                const content = this.storage.buildBookMemoTemplate(book, this.pluginAPI?.getBookMemoTemplateBody?.(book));
                await this.storage.writeBookMemo(asin, book.title, content);
                created = true;
            }
            if (!this.userData.notes[asin]) this.userData.notes[asin] = { memo: '', rating: 0 };
            const prevNote = { ...this.userData.notes[asin] };
            this.userData.notes[asin].hasDetailMemo = true;
            NoteFields.stamp(asin, prevNote, this.userData.notes[asin]); // 長文メモの日付は写さない (イシュー#853・ADR)
            this.saveUserData();
            this._applyDetailMemoEverywhere(asin); // イシュー#611: 詳細のボタンを「長文メモを開く」へ
        } catch (e) {
            console.error('長文メモ作成エラー:', e);
            toast(`読書ノートを作れませんでした（${e.message}）。`, { type: 'error' });
            return;
        }

        const fullPath = await this.storage.findBookMemoPath(asin, book.title) || this.storage.bookMemoFullPath(asin, book.title); // private/books/...
        const folderName = (this.obsidianDirHandle && this.obsidianDirHandle.name) || '(この端末のフォルダ)';
        try { await navigator.clipboard.writeText(fullPath); } catch (_) {}

        if (openWith === 'obsidian') {
            // vault 名未設定なら初回プロンプト
            if (typeof settings.obsidianVaultName === 'undefined') {
                const vaultInput = prompt(
                    'Obsidian で開くための vault 名を入れます。\n\nこの端末のフォルダが vault のサブフォルダなら、次にサブパスを聞きます。',
                    folderName
                );
                if (vaultInput && vaultInput.trim()) {
                    settings.obsidianVaultName = vaultInput.trim();
                    const subInput = prompt('vault の中のサブパス（例: 40_reading）。空欄なら vault の直下です。', '');
                    settings.obsidianSubPath = (subInput || '').trim();
                } else {
                    settings.obsidianVaultName = '';
                    settings.obsidianSubPath = '';
                }
                this.saveUserData();
            }
            const vaultName = settings.obsidianVaultName;
            if (vaultName) {
                const subPath = (settings.obsidianSubPath || '').replace(/^\/+|\/+$/g, '');
                const filePath = subPath ? `${subPath}/${fullPath}` : fullPath;
                const obsidianUrl = `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(filePath)}`;
                if (await window.confirmDialog({ message: `${created ? '読書ノートを作りました。' : '読書ノート'}\n\n${fullPath}\nパスをコピーしました。\n\nObsidian の vault「${vaultName}」で開きますか？`, okLabel: 'Obsidian で開く' })) {
                    window.location.href = obsidianUrl;
                }
            } else {
                toast('vault 名が未設定です。もう一度開いて vault 名を入れてください。');
            }
        } else if (openWith === 'system') {
            toast(`パスをコピーしました（${fullPath}）。`);
        }

        // PC v2: 右ペインで表示中なら編集モードで開き直す (modal の互換用に旧 #book-modal もチェック)。
        // 実際の動き (イシュー#611 step1 の実測): 閲覧中なら編集モードへ切り替わる。すでに編集モードなら
        // 同じ本・同じモードなので showBookDetail の冪等化ガード (#330) で何もしない (ボタンの文言は
        // 上の _applyDetailMemoEverywhere で揃える)。
        const isOpen = document.body.classList.contains('book-detail-pinned')
            || (document.getElementById('book-modal')?.classList.contains('show'));
        if (isOpen) {
            this.showBookDetail(book, true);
        }
    }

    // 共通 Markdown エディタ (EasyMDE) 生成 (イシュー#279)。長文メモ (_openBookMemoInAppEditor) と
    // 文章ブロック全画面 (_artOpenTextFsEditor) は、別々に EasyMDE を new していた (コンストラクタ
    // オプション・ツールバー設定・ラベル適用・フォーカス制御が二重実装)。ここへ統合し、両者はこの
    // 関数を呼ぶだけにする。DOM (ヘッダー/保存ボタンの配置) は呼び出し元がそれぞれ持つ (長文メモ=
    // #book-memo-modal・文章ブロック=#art-fs-hd+.art-fs-text-editor、本棚/本の全画面と共有する
    // 枠のため今回は手を入れない)。状態・保存方式の違いは呼び出し元が onChange の有無で切り替える
    // (showStatus/compact/autoFocusIfWide も同様に引数化)。
    _openMdEditor({ textareaEl, compact = false, showStatus = false, autoFocusIfWide = false, onChange } = {}) {
        if (!textareaEl) return null;
        const editor = new EasyMDE({
            element: textareaEl,
            autoDownloadFontAwesome: false,
            spellChecker: false,
            autosave: { enabled: false },
            status: showStatus ? ['lines', 'words'] : false,
            previewClass: ['editor-preview', 'md-body'], // 読む表示の規則 (css .md-body・イシュー#978) をプレビューに当てる
            toolbar: this._mdeToolbarConfig({ compact }),
            shortcuts: window.Shortcuts.easymdeShortcuts(), // キーは js/ui/shortcuts.js の表 (Mod+K はリンクでなく検索)
        });
        this._mdeApplyToolbarLabels(editor);
        if (autoFocusIfWide && window.viewport.isWide()) editor.codemirror.focus(); // 境目はjs/ui/viewport.js(900px)に一本化(イシュー#505)
        if (onChange) editor.codemirror.on('change', () => onChange(editor.value()));
        // イシュー#1055: 打ってすぐ再読込・タブを閉じる・裏へ回る時も、残った字を保存の予約より先に値へ写す (壊す時に外す)
        if (window.PendingSave?.beforeLeave) editor._mdeOffLeave = window.PendingSave.beforeLeave(() => this._mdeFlushPending(editor));
        // イシュー#1157: キー (改行・削除など) と書式のボタンは、まだ値へ写っていない字を先に写してから動かす。
        // 写す前に動かすと、動かした後の描き直しで画面の字が消える。変換の途中は写さない (_mdeFlushPending)
        const flushBeforeOp = () => this._mdeFlushPending(editor);
        editor.codemirror.getWrapperElement().addEventListener('keydown', flushBeforeOp, true);
        const bar = editor.gui && editor.gui.toolbar;
        if (bar) { bar.addEventListener('pointerdown', flushBeforeOp, true); bar.addEventListener('click', flushBeforeOp, true); }
        return editor;
    }

    // EasyMDEツールバーの構成 (②決裁2026-10-13・イシュー#282差し戻し。ハヘロとの精査でPCと
    // スマホの機能差を無くす方針に確定)。どの画面でも同じ8個(見出し・太字・箇条書き・番号付き・
    // 引用・リンク・表・プレビュー)。斜体・画像・区切り線・ガイドと「⋯その他」(step3実装)は廃止
    // =記号は手書きすれば従来どおり効く(コア境界は変えない)。PC全幅(600px超)だけ区切りの後ろに
    // 並べて表示・全画面を足す(画面の広さに依存する表示切替のため・ハヘロ了承済み)。
    // 見出しはカスタムボタン(押すと3択メニュー・_mdeToggleHeadingMenu)にする。
    _mdeToolbarConfig({ compact = false } = {}) {
        const headingBtn = { name: 'heading', action: (editor) => this._mdeToggleHeadingMenu(editor), className: 'mde-heading-btn', title: '見出し' };
        // イシュー#770 (#759-6): 切り替え① artSix が on なら「表」は行と列の数を選んで入れる自前ボタン (名前は同じ table＝字と絵はそのまま付く)
        const tableBtn = (typeof this._artSixOn === 'function' && this._artSixOn())
            ? { name: 'table', action: (editor) => this._mdeToggleTableMenu(editor), className: 'mde-table-btn', title: '表' }
            : 'table';
        const base = [headingBtn, 'bold', 'unordered-list', 'ordered-list', 'quote', 'link', tableBtn, 'preview'];
        if (compact || window.innerWidth <= 600) return base; // スマホ・PC右ペイン: 8個のみ
        return [...base, '|', 'side-by-side', 'fullscreen'];
    }

    // EasyMDEツールバーのボタン (②決裁2026-10-12・イシュー#281「案1」・2026-10-13イシュー#282で
    // 対象ボタンを8個+PC2個に絞り込み)。autoDownloadFontAwesome:false のためデフォルトの
    // FontAwesomeアイコンは空ボタンになる (FontAwesomeは読み込まない方針を維持)。
    // editor.toolbarElements (EasyMDE公式API・ボタンname→DOM要素のマップ) を使って
    // 「アイコン(SVG)+下にラベル」の縦並びに差し替える。長文メモ・文章ブロック全画面の両方で使う。
    _mdeApplyToolbarLabels(easymde) {
        const els = easymde && easymde.toolbarElements;
        if (!els) return;
        const ICONS = {
            bold: 'bold', heading: 'heading', 'unordered-list': 'list', 'ordered-list': 'list-ordered',
            quote: 'quote', link: 'link', table: 'table', preview: 'eye',
            'side-by-side': 'columns-2', fullscreen: 'maximize',
        };
        const LABELS = {
            bold: '太字', heading: '見出し', 'unordered-list': '箇条書き', 'ordered-list': '番号付き',
            quote: '引用', link: 'リンク', table: '表', preview: 'プレビュー',
            'side-by-side': '並べて表示', fullscreen: '全画面',
        };
        let toolbarEl = null;
        for (const [name, label] of Object.entries(LABELS)) {
            const btn = els[name];
            if (!btn) continue;
            const iconSvg = typeof window.renderIcon === 'function' ? window.renderIcon(ICONS[name], { size: 20 }) : '';
            btn.innerHTML = `<span class="mde-tb-ico">${iconSvg}</span><span class="mde-tb-lbl">${label}</span>`;
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
            if (!toolbarEl) toolbarEl = btn.closest('.editor-toolbar');
        }
        if (els.heading) {
            els.heading.setAttribute('aria-haspopup', 'menu');
            els.heading.setAttribute('aria-expanded', 'false');
        }
        // EasyMDEのCSS (vendor) がこの関数より後に読み込まれ、文字色等が上書きされる罠が
        // あった (イシュー#276) ため、見た目はクラス付与でCSS側に委ね、ここではDOM/属性のみ触る。
        if (toolbarEl) toolbarEl.classList.add('mde-iconized');
    }

    // 見出しボタン: 押すと「大見出し(##)/小見出し(###)/見出しを外す」の3択メニュー(イシュー#282・
    // ハヘロ了承済み方針)。現在行のレベルに✓。EasyMDE.toggleHeading2/3(すでにそのレベルなら外す
    // 挙動も標準装備)をそのまま使う。メニューはクリックのたびに作って閉じたら消す(永続DOMを
    // 持たない=#282 step3で踏んだ「その他」パネルの孤児DOM化バグを再発させない設計)。
    _mdeToggleHeadingMenu(easymde) {
        const existing = document.querySelector('.mde-heading-menu');
        if (existing) { this._mdeCloseHeadingMenu(); return; }
        this._mdeCloseTableMenu(); // 欄は1つだけ (表の欄を開いたまま見出しを押した時)
        const btn = easymde.toolbarElements && easymde.toolbarElements.heading;
        if (!btn) return;
        const level = this._mdeCurrentHeadingLevel(easymde);
        const items = [
            { label: '大見出し（##）', level: 2 },
            { label: '小見出し（###）', level: 3 },
            { label: '見出しを外す', level: 0 },
        ];
        const esc = (typeof BookshelfEscape !== 'undefined' && BookshelfEscape.escapeHtml) || ((s) => s);
        const menu = document.createElement('div');
        menu.className = 'mde-heading-menu';
        menu.setAttribute('role', 'menu');
        menu.innerHTML = items.map((it) => {
            const isCurrent = it.level === level;
            const checkSvg = typeof window.renderIcon === 'function' ? window.renderIcon('check', { size: 16 }) : '✓';
            return `<button type="button" class="mde-heading-item${isCurrent ? ' is-current' : ''}" role="menuitemradio" aria-checked="${isCurrent}" data-level="${it.level}">
                <span>${esc(it.label)}</span><span class="mde-heading-check">${checkSvg}</span></button>`;
        }).join('');
        document.body.appendChild(menu);
        this._surface().open('mde-heading-menu', { opener: btn, close: (o) => this._mdeCloseHeadingMenu(o), extra: { articleId: this._artEditingId } }); // D01
        menu.querySelectorAll('.mde-heading-item').forEach((item) => {
            item.addEventListener('click', () => {
                this._mdeApplyHeadingLevel(easymde, Number(item.dataset.level));
                this._mdeCloseHeadingMenu();
            });
        });
        this._placeAnchoredMenu(btn, menu);
        btn.setAttribute('aria-expanded', 'true');
        menu._mdeAnchorBtn = btn;
    }

    _mdeCloseHeadingMenu({ fromHistory = false } = {}) {
        const menu = document.querySelector('.mde-heading-menu');
        if (!menu) return;
        if (menu._mdeAnchorBtn) menu._mdeAnchorBtn.setAttribute('aria-expanded', 'false');
        this._surface().close('mde-heading-menu', { fromHistory }); // D01。消す前に外す (フォーカスを開いたボタンへ戻すため)
        menu.remove();
    }

    // イシュー#770 (#759-6): 「表」の欄。行 (見出しの行を含む) 2〜20・既定3、列 1〜8・既定2 を選んで入れる。
    // 作りは見出しのメニューと同じ (押すたびに作り閉じたら消す・置き場所は _placeAnchoredMenu・Esc/戻るは Surface の段 'mde-table-menu')。
    _mdeToggleTableMenu(easymde) {
        if (document.querySelector('.mde-table-menu')) { this._mdeCloseTableMenu(); return; }
        const btn = easymde.toolbarElements && easymde.toolbarElements.table;
        if (!btn) return;
        this._mdeCloseHeadingMenu(); // 欄は1つだけ
        const LIM = { r: [2, 20], c: [1, 8] };
        const st = { r: 3, c: 2 };
        const stepBtn = (k, d, label) => `<button type="button" class="mde-tm-step" data-k="${k}" data-d="${d}" aria-label="${label}">${d < 0 ? '−' : '＋'}</button>`;
        const menu = document.createElement('div');
        menu.className = 'mde-table-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', '表の行と列の数');
        menu.innerHTML = `<div class="mde-tm-dims">`
            + `<span class="mde-tm-lbl">行</span>${stepBtn('r', -1, '行を減らす')}<span class="mde-tm-val" data-v="r">3</span>${stepBtn('r', 1, '行を増やす')}`
            + `<span class="mde-tm-x">×</span>`
            + `<span class="mde-tm-lbl">列</span>${stepBtn('c', -1, '列を減らす')}<span class="mde-tm-val" data-v="c">2</span>${stepBtn('c', 1, '列を増やす')}`
            + `</div><p class="mde-tm-note">行は見出しの行を含めた数</p>`
            + `<button type="button" class="btn btn-primary btn-small mde-tm-insert">表を入れる</button>`;
        const sync = () => {
            ['r', 'c'].forEach((k) => {
                menu.querySelector(`[data-v="${k}"]`).textContent = String(st[k]);
                menu.querySelector(`[data-k="${k}"][data-d="-1"]`).disabled = st[k] <= LIM[k][0];
                menu.querySelector(`[data-k="${k}"][data-d="1"]`).disabled = st[k] >= LIM[k][1];
            });
        };
        menu.querySelectorAll('.mde-tm-step').forEach((s) => {
            s.addEventListener('click', () => {
                const k = s.dataset.k;
                st[k] = Math.min(LIM[k][1], Math.max(LIM[k][0], st[k] + Number(s.dataset.d)));
                sync();
            });
        });
        menu.querySelector('.mde-tm-insert').addEventListener('click', () => {
            this._mdeFlushPending(easymde); // 欄を開いた後に入った字を消さない (イシュー#1157)
            const cm = easymde.codemirror;
            const cur = cm.getCursor();
            const lineText = cm.getLine(cur.line) || '';
            let head = '|', sep = '|', body = '';
            for (let k = 1; k <= st.c; k++) { head += ` 見出し${k} |`; sep += ' --- |'; }
            for (let r = 1; r < st.r; r++) { body += '|'; for (let k = 1; k <= st.c; k++) body += '   |'; body += '\n'; }
            let pre = '';
            if (lineText.trim()) { cm.setCursor({ line: cur.line, ch: lineText.length }); pre = '\n\n'; }
            const startLine = cm.getCursor().line + (pre ? 2 : 0);
            cm.replaceSelection(pre + head + '\n' + sep + '\n' + body);
            this._mdeCloseTableMenu();
            cm.focus();
            cm.setSelection({ line: startLine, ch: 2 }, { line: startLine, ch: 2 + '見出し1'.length });
        });
        sync();
        document.body.appendChild(menu);
        this._surface().open('mde-table-menu', { close: (o) => this._mdeCloseTableMenu(o), extra: { articleId: this._artEditingId } });
        this._placeAnchoredMenu(btn, menu);
        btn.setAttribute('aria-expanded', 'true');
        menu._mdeAnchorBtn = btn;
    }

    _mdeCloseTableMenu({ fromHistory = false } = {}) {
        const menu = document.querySelector('.mde-table-menu');
        if (!menu) return;
        if (menu._mdeAnchorBtn) menu._mdeAnchorBtn.setAttribute('aria-expanded', 'false');
        menu.remove();
        this._surface().close('mde-table-menu', { fromHistory });
    }

    _mdeCurrentHeadingLevel(easymde) {
        try {
            const cm = easymde.codemirror;
            const line = cm.getLine(cm.getCursor().line) || '';
            const m = line.match(/^(#{1,6})\s/);
            return m ? m[1].length : 0;
        } catch (e) { return 0; }
    }

    // level: 2=大見出し／3=小見出し／0=見出しを外す。EasyMDE.toggleHeading2/3は「すでにそのレベル
    // なら外す」挙動を標準で持つため、2/3の選択はそのまま呼ぶだけでよい。0(外す)は現在のレベルに
    // 応じて対応するtoggleを呼んで外す(2/3以外の見出しが手入力で付いていた場合だけ手動で剥がす)。
    _mdeApplyHeadingLevel(easymde, targetLevel) {
        this._mdeFlushPending(easymde); // 欄を開いた後に入った字を消さない (イシュー#1157)
        try {
            if (targetLevel === 2) EasyMDE.toggleHeading2(easymde);
            else if (targetLevel === 3) EasyMDE.toggleHeading3(easymde);
            else {
                const current = this._mdeCurrentHeadingLevel(easymde);
                if (current === 2) EasyMDE.toggleHeading2(easymde);
                else if (current === 3) EasyMDE.toggleHeading3(easymde);
                else if (current > 0) {
                    const cm = easymde.codemirror;
                    const ln = cm.getCursor().line;
                    const line = cm.getLine(ln);
                    cm.replaceRange(line.replace(/^#{1,6}\s/, ''), { line: ln, ch: 0 }, { line: ln, ch: line.length });
                }
            }
        } catch (e) { console.error('見出し変更に失敗:', e); }
        try { easymde.codemirror.focus(); } catch (_) {}
    }

    // 画面の字をエディタの値へ写す (イシュー#1055)。スマホの入力 (contenteditable) は、打った字を約80ms 後にまとめて値へ写す。
    // その前に値を読むと最後の字が欠ける＝閉じる・保存する前にここを通す。PC の入力 (textarea) は打った時に値へ入るので何もしない。
    // 変換の途中なら未確定の字も写し、変換はそこで切れる＝閉じる・保存する道だけで使う (途中で読むだけなら _mdePeekValue)。
    // エディタの既成の口 (ensurePolled) は変換中しか動かず、焦点も外すので使わない。
    _mdeFlushInput(editor) {
        const inp = editor?.codemirror?.display?.input;
        if (!inp || typeof inp.updateFromDOM !== 'function') return;
        if (inp.readDOMTimeout == null && !inp.composing) return;
        if (inp.readDOMTimeout != null) { clearTimeout(inp.readDOMTimeout); inp.readDOMTimeout = null; }
        inp.composing = null;
        try { inp.updateFromDOM(); } catch (e) { console.error('エディタの字の写しに失敗:', e); } // 写せなくても閉じる道を止めない
    }

    // 閉じる・保存する道で値を読む口: 写してから読む (イシュー#1055)
    _mdeValue(editor) { this._mdeFlushInput(editor); return editor.value(); }

    // 閉じずに読む道 (プラグインの handle.getValue・ページを離れる時) と、キー・書式のボタンの前 (イシュー#1157) の写し: 変換の途中なら写さない。
    // 写すと変換がそこで切れ、続けて打った字が二重になるため (イシュー#1055)。確定した後の予約 (composing.done) は写す。
    _mdeFlushPending(editor) {
        const composing = editor?.codemirror?.display?.input?.composing;
        if (composing && !composing.done) return;
        this._mdeFlushInput(editor);
    }
    _mdePeekValue(editor) { this._mdeFlushPending(editor); return editor.value(); }

    // EasyMDEインスタンスを破棄する共通処理 (イシュー#282)。開いていた見出しメニューが残らないよう
    // 併せて閉じる。長文メモ・文章ブロックの両方の破棄箇所がこれを通す。
    // イシュー#1055: 残った予約は止めるだけで、値へは写さない (破棄を選んだ道で字が戻るため)。
    // 字を残す道では、壊す前に呼び出し元が _mdeFlushInput か _mdeValue を通す。
    _mdeDestroyEditor(editor) {
        if (!editor) return;
        this._mdeCloseHeadingMenu();
        if (editor._mdeOffLeave) { editor._mdeOffLeave(); editor._mdeOffLeave = null; }
        const inp = editor.codemirror?.display?.input;
        if (inp && inp.readDOMTimeout != null) { clearTimeout(inp.readDOMTimeout); inp.readDOMTimeout = null; }
        // イシュー#1103: 部品は document にキーの受け口を付け、toTextArea では外さない＝閉じた後の Esc を拾ってエラーになる。
        // 受け口を外し、全画面のままなら抜けてから壊す (抜けないと body の overflow:hidden が残る)。どちらも部品の公開の口
        // 部品が例外を出しても、呼び出し元の片付け (参照・キーボードの購読・閉じた知らせ) は続け、エラーは隠さず予期しないエラーとして出す
        try {
            editor.cleanup();
            if (editor.isFullscreenActive?.()) EasyMDE.toggleFullScreen(editor);
        } catch (e) { window.reportError(e); }
        try { editor.toTextArea(); } catch (_) {}
    }

    // EasyMDE (106KB・css+js) は起動時に読み込まず、長文メモのアプリ内エディタを開く時だけ
    // 動的読み込みする (イシュー#247 決裁5・mobile Perf)。1回だけ挿入し、以降は同じPromiseを返す。
    _ensureEasyMDELoaded() {
        if (typeof EasyMDE !== 'undefined') return Promise.resolve();
        if (this._easyMDELoadPromise) return this._easyMDELoadPromise;
        const VER = '2026081801';
        if (!document.querySelector('link[data-easymde-css]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = `js/vendor/easymde.min.css?v=${VER}`;
            link.setAttribute('data-easymde-css', '1');
            document.head.appendChild(link);
        }
        this._easyMDELoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `js/vendor/easymde.min.js?v=${VER}`;
            script.onload = () => resolve();
            script.onerror = () => { this._easyMDELoadPromise = null; reject(new Error('エディタ（EasyMDE）を読み込めませんでした')); };
            document.head.appendChild(script);
        });
        return this._easyMDELoadPromise;
    }

    // 共通: B型ヘッダー(キャンセル/タイトル(+2行目)/完了)のDOM生成(イシュー#282)。
    // 文章ブロック・本棚・本の全画面は #art-fs-hd (index.html) が静的に持ち、_artBindBlocksEvents
    // 側で個別配線済みのため対象外(型は元々Bで変更不要)。長文メモは唯一の非B型だったため、ここで
    // 同じDOM構造・CSSクラス(.art-fs-hd/.art-fs-title/.btn.btn-secondary.btn-small/
    // .btn.btn-primary.btn-small/.art-save-status)を動的生成して流用する(二重実装を避ける・
    // ②決裁B)。host: ヘッダーを差し込む親要素の先頭。idPrefix: 生成するid群の接頭辞。
    // subId省略時は `${idPrefix}-sub`。呼び出しは起動時1回だけを想定(既に生成済みならテキスト更新
    // のみ行い、DOM・クリック配線は再生成しない=呼び出し元で二重バインドを気にしなくてよい)。
    // kind: 'block' (既定・キャンセル/題/完了) か 'page' (「←」/題/保存の状態/状態の横のボタン。自動で保存する画面＝読書ノート・イシュー#1173)
    _mountFsHeader(host, { idPrefix, title = '', subText = '', subId, kind = 'block' } = {}) {
        if (!host) return null;
        const resolvedSubId = subId || `${idPrefix}-sub`;
        let hd = host.querySelector(`#${idPrefix}-hd`);
        if (!hd) {
            hd = document.createElement('div');
            hd.className = kind === 'page' ? 'fs-page-hd' : 'art-fs-hd';
            hd.id = `${idPrefix}-hd`;
            hd.innerHTML = kind === 'page' ? `
                <button type="button" id="${idPrefix}-back" class="fs-page-back" title="前の画面へ戻る" aria-label="前の画面へ戻る"><span class="h-icon">${window.renderIcon ? window.renderIcon('arrow-left', { size: 20 }) : ''}</span></button>
                <span class="fs-page-titles"><span id="${idPrefix}-title" class="fs-page-title"></span><span id="${resolvedSubId}" class="art-save-status"></span></span>
                <button type="button" id="${idPrefix}-act" class="btn btn-secondary btn-small" hidden></button>` : `
                <button type="button" id="${idPrefix}-cancel" class="btn btn-secondary btn-small">キャンセル</button>
                <span class="book-memo-fs-title-col">
                    <span id="${idPrefix}-title" class="art-fs-title"></span>
                    <span id="${resolvedSubId}" class="art-save-status"></span>
                </span>
                <button type="button" id="${idPrefix}-done" class="btn btn-primary btn-small">完了</button>`;
            host.insertBefore(hd, host.firstChild);
        }
        const titleEl = hd.querySelector(`#${idPrefix}-title`);
        const subEl = hd.querySelector(`#${resolvedSubId}`);
        if (titleEl) titleEl.textContent = title;
        if (subEl) subEl.textContent = subText;
        return { hd, cancelBtn: hd.querySelector(`#${idPrefix}-cancel`), doneBtn: hd.querySelector(`#${idPrefix}-done`), backBtn: hd.querySelector(`#${idPrefix}-back`), actBtn: hd.querySelector(`#${idPrefix}-act`), titleEl, subEl };
    }






    // モーダルを履歴に積む (戻る/スワイプバック = アプリ離脱でなくモーダルを閉じる)。どの幅でも積む (イシュー#513・#1112)。
    // 新しい面を作ったら show で _modalHistPush、close で _modalHistPop を呼ぶ (docs/ui-standards/implementation.md)。
    // 設定 (一覧/詳細の2段)・取込・メニュー・確認ダイアログもすべてこの仕組みに載る (イシュー#284・D12)。
    // 方式 (イシュー#284 K5): 積んだ段に深さ d (= 積んだ後のスタック長) を持たせ、popstate では
    // 着地した段の d とスタック長を数え合わせて、d より上の面を閉じる。能動的に閉じた時は
    // 同じ操作内の pop をまとめて history.go(-n) を1回だけ呼ぶ。旧方式 (pop ごとに history.back()
    // + 抑制カウンタ) は WebKit で連続 back がまとめられた時にカウンタが余り、次のユーザーの戻るを
    // 食っていた (イシュー#284 H1)。数え合わせ方式は余分な popstate が来ても来なくても自己修復する。
    // _isHistMobile は画面の幅の判定 (900px 以下・js/ui/viewport.js)。段を積むかどうかには使わない。
    // PC だけの Esc (本の詳細) を、スマホの戻ると二重に処理しないために見る。
    _isHistMobile() {
        return window.viewport.isNarrow();
    }

    // D13 (イシュー#284): 入力途中のフォームを閉じる時、開いた時から変更があれば破棄を確認する。
    // ×・Esc・「戻る」のどれで閉じても同じ (イシュー#1181。前は「戻る」の時だけだった)。
    // 開いた時に入力欄の値を控え (_formSnapTake)、閉じる時に比べる。変更があれば確認を出す (確認は履歴に積まない)。
    // 「編集を続ける」なら false を返してフォームに留まる (「戻る」の時は popstate ハンドラが段を積み直す)。
    _formSnapOf(id) {
        const el = document.getElementById(id);
        if (!el) return '';
        return JSON.stringify(Array.from(el.querySelectorAll('input, textarea, select'))
            .filter((x) => x.type !== 'hidden' && x.type !== 'file')
            .map((x) => (x.type === 'checkbox' || x.type === 'radio') ? x.checked : x.value));
    }

    _formSnapTake(id) {
        this._formSnaps = this._formSnaps || {};
        this._formSnaps[id] = this._formSnapOf(id);
    }

    async _formBackGuard(id, o, doClose) {
        const snaps = this._formSnaps || {};
        if (id in snaps && snaps[id] !== this._formSnapOf(id)) {
            const ok = await window.confirmDialog({ title: '入力した内容を破棄しますか？', message: '閉じると、入力した内容は保存されません。', okLabel: '破棄する', cancelLabel: '編集を続ける', danger: true });
            if (!ok) return false; // 留まる: popstate ハンドラが段を積み直す
        }
        delete snaps[id];
        doClose(o);
        return true;
    }

    // イシュー#359: 台帳の読み取りビュー ([{id, close}])
    get _modalHistStack() { return this.nav ? this.nav.facesCompat : undefined; }

    // 戻る/進むで着地した写しの面を開き直す。thunk|null を返す
    _navReopen(id, extra) {
        const st = extra || {};
        if (st.blockId) return () => this._reopenArtFs(st); // art-fs の引き継ぎ (旧名のまま残る) は blockId で判定
        const t = {
            'settings-modal': () => this._openSettingsModal(st.cat || undefined), // cat: 段を積まずに開いていた節 (イシュー#1113)
            'settings-cat': () => this._openSettingsModal(st.cat, { reopen: true }), // イシュー#762: 進むは今の積み方のまま
            'plugins-page': () => this._openPluginsPage(), // イシュー#943
            'plugin-page': () => (st.add ? this._openPluginAddPage() : this._openPluginPage(st.pluginId)), // イシュー#1165
            'drawer': () => { this._histNoAnimOnce(document.getElementById('app-sidebar')); this._histNoAnimOnce(document.querySelector('.mobile-scrim')); this._openDrawer(); },
            'publish-pages-modal': () => this.openPublishPagesModal(),
            'book-memo-modal': () => this._reopenBookMemo(st.asin),
            'art-fs': () => this._reopenArtFs(st),
            'command-palette': () => this._openPalette(),
            'bulk-bar': this.selectMode ? () => {} : null, // 進むでは選択を始め直さない (イシュー#1125)
            'shelves-page': () => this.showBookshelfManager({ edit: st.edit || null }),
            'exclusions-modal': () => this.showExclusionsModal(),
            'shortcut-help-modal': () => this.showShortcutHelp(),
            'import-modal': () => this.showImportModal(),
            'add-book-modal': () => this.showAddBookModal(st), // 足す先の本棚も覚えている (イシュー#1129)
            'report-modal': () => this.openReportModal(st.url),
            // 編集の欄の本棚のアイコンとして開き直す = 選んだ物が本棚に入る (イシュー#1186)。選ぶまで終わらない Promise は返さない
            // (返すと着地が選ぶまで終わらず、次の「戻る」の後に、閉じた段が写しに残る)
            'icon-picker-modal': () => { if (this._shelfEditKey) this._pickShelfIcon(this._shelfEditKey); else this.openIconPicker({ title: st.pickerTitle, current: st.pickerCurrent }); },
            'descendants-pick-modal': () => this._reopenDescendantsPick(st),
            'art-viewing': () => this._reopenArtViewing(st),
            'art-edit-mode': () => this._reopenArtEdit(st),
            'art-add-sheet': () => this._reopenArtAddSheet(st),
            'art-look-sheet': () => this._reopenArtLookSheet(st),
            'art-tag-sheet': () => this._reopenArtTagSheet(st),
            'art-sheet': () => this._reopenArtSheet(st),
            'art-publish-modal': () => this._reopenArtPublishPanel(st),
            'pp-preview-modal': () => this._reopenArtPreview(st),
            'art-blk-menu': () => this._reopenArtContextOnly(st),
            'art-more-menu': () => this._reopenArtContextOnly(st),
            'mde-heading-menu': () => this._reopenArtContextOnly(st),
            'mde-table-menu': () => this._reopenArtContextOnly(st),
        };
        return t[id] || null;
    }

    // 着地した写しの route/book に画面を合わせる (戻る/進む由来はアニメ無し=ADR-125 をここ1箇所で)
    _navOnLanded(snap, m) {
        if (m && m.bookChanged) this._histNoAnimOnce(document.getElementById('app-detail'));
        const route = snap.route || { view: 'main' };
        this._applyRoute(route);
        if (route.view === 'book' && snap.book && snap.book.edit) { // 編集モードは写しから (R08i)
            const book = (this.books || []).find((b) => b.asin === route.asin);
            if (book) { this._suppressRouterUpdate = true; try { this.showBookDetail(book, true); } finally { this._suppressRouterUpdate = false; } }
        }
    }

    // 重なり管理役 (js/overlay-manager.js・イシュー#367)。読み込み前・単体テスト等で無い時は何もしない代替を返す。
    // 履歴との接点 (設計 tmp/367/design.md §2-3): hist:true の面が開いた/閉じた時だけ hooks が呼ばれ、
    // _modalHistPush/Pop (= NavState の nav.open/close) に委譲する。管理役は history.* を触らない
    _overlays() {
        const ov = window.overlays;
        if (!ov) return { open: () => null, close: () => false, requestClose: async () => false, closeAll: () => 0, top: () => null, isTop: () => false, has: () => false, stackInfo: () => [] };
        if (!ov._histBound) {
            ov._histBound = true;
            ov.hooks.onOpen = (id, { closeFn, route }) => this._modalHistPush(id, closeFn, { route }); // route: イシュー#468
            ov.hooks.onClose = (id, { fromHistory, route }) => this._modalHistPop(id, { fromHistory: !!fromHistory, route });
            ov.hooks.onStack = (stack) => this._syncFacesUnderPage(stack);
            // イシュー#568: 背後の inert の例外。「行き先」の面 (Surface exit:'page' = 設定・プラグイン) はメニューから出る設計なので、
            // メニューは操作できるまま残す。広い幅は左の列と、その開け閉めのつまみ。狭い幅は、下のメニューの上で終わる面 (define の bottomNav:true) だけ下のメニュー (イシュー#1113)
            ov.hooks.inertKeep = (id) => {
                const d = this._surface().get(id);
                if (!d || d.exit !== 'page' || !window.viewport) return [];
                if (window.viewport.isWide()) return [document.getElementById('app-sidebar'), document.getElementById('sidebar-toggle-btn')];
                // 引き出しの後ろの幕も残す＝外を押したら引き出しだけが閉じ、下の設定は押されない
                return d.bottomNav ? [document.getElementById('mobile-bottom-nav'), document.getElementById('mobile-scrim')] : [];
            };
            // 面を開いたまま幅が境目をまたいだら、残す物 (左の列・下のメニュー) を決め直す (イシュー#1147)
            if (window.viewport && typeof window.viewport.onChange === 'function') window.viewport.onChange(() => ov.refreshInert());
        }
        return ov;
    }

    // 設定などのページ (Surface exit:'page') の下に在る記事の画面を隠す (イシュー#1210)。ページは左の列と下のメニューを避けて置くので、
    // 隠さないと、そこに記事の頭や地が出て、左の列も押せない。visibility だけなので、DOM・送った位置・打ちかけの欄は残る
    _syncFacesUnderPage(stack) {
        const page = stack.map((f) => (this._surface().get(f.id) || {}).exit === 'page').lastIndexOf(true);
        const at = stack.findIndex((f) => f.id === 'publish-pages-modal');
        const el = document.getElementById('publish-pages-modal');
        if (el) el.classList.toggle('is-under-page', at !== -1 && at < page);
    }

    // route: イシュー#468。渡された時だけ face の push/pop と NavState route の変化を1 apply で行う
    // (省略時は従来どおり route 不変 = 既存呼び出しの挙動は変えない)
    // イシュー#509 U3: 中身は Surface.push へ移した (委譲・U9 で外す)
    _modalHistPush(id, close, { isMobile, extra, route } = {}) {
        this._surface().push(id, close, { isMobile, extra, route });
    }

    // 面の登録 (イシュー#509 U3)。振る舞いは載せ替え前と同じ指定にする (docs/arch/surface.md §2)
    _defineSurfaces(S) {
        // プラグインの一覧: どの幅でも段を積まない (旧 overlays.open hist:false のみ)
        S.define('plugins-modal', { kind: 'modal', size: 'md', hist: 'never' });
        // 記事の6面 (#499 inventory O14〜O19): 今は overlays を通っていなかった。載せるが重なり順・Esc・枠外は今のまま
        // = layer:false (自前の z-index のまま)・esc:false (各面の capture の Esc が先に処理)・backdrop:'ignore'・showClass:null
        // (開閉は今どおり hidden / is-open)・kind:'sheet'+onOpen:'stack' (popover/menu の closeOthers に巻き込まない)
        const artFace = { kind: 'sheet', size: 'none', layer: false, esc: false, backdrop: 'ignore', showClass: null, onOpen: 'stack' };
        S.define('art-add-sheet', Object.assign({}, artFace));
        S.define('art-blk-menu', Object.assign({ menuKeys: true }, artFace)); // イシュー#952: メニューのキー (↑↓・Home/End・Tab で閉じて⋯へ)
        S.define('art-look-sheet', Object.assign({}, artFace));
        S.define('art-tag-sheet', Object.assign({}, artFace)); // イシュー#784: タグを選ぶ画面 (見た目のシートと同じ型)
        S.define('art-list-sheet', Object.assign({}, artFace)); // イシュー#785 step5: 一覧の並び順と絞り込み (見た目のシートと同じ型)
        S.define('art-ad-sheet', Object.assign({}, artFace)); // イシュー#1065: 「仕上げとpush」の広告の1枚
        S.define('art-target-sheet', Object.assign({}, artFace)); // イシュー#1065: 送り先の設定 (一覧と「仕上げとpush」の両方から開く)
        S.define('art-bulk-bar', Object.assign({}, artFace)); // イシュー#785 step6: 一覧の選ぶ状態 (戻る・Esc は選ぶ状態だけやめる)
        S.define('art-sheet', Object.assign({ el: '#art-drawer' }, artFace));
        S.define('art-more-menu', Object.assign({ menuKeys: true }, artFace));
        S.define('book-memo-more-menu', Object.assign({ menuKeys: true }, artFace)); // 読書ノートの「…」(イシュー#1173)
        S.define('mde-heading-menu', Object.assign({ el: '.mde-heading-menu', menuKeys: true }, artFace)); // 文章の道具の列の「見出し」の3択
        // 全面編集 (art-fs) は1枚の root を持たない (編集ビューの中の状態) = 段だけ Surface 経由。overlays には載せない
        S.define('art-fs', Object.assign({}, artFace, { overlay: false }));
        // 段だけ Surface 経由にする面 (overlays へは各画面が今どおり hist:false で載せる・または overlays を使わない面)。
        // 載せ替え前の _modalHistPush/_modalHistPop と同じ判定・同じ呼び順 (イシュー#509 U3 step3)
        ['add-book-modal', 'art-edit-mode', 'art-publish-modal', 'art-viewing', 'book-memo-modal', 'md-face', 'book-memo-tpl-modal', 'book-memo-tpl-page', 'descendants-pick-modal', 'exclusions-modal', 'icon-picker-modal', 'mde-table-menu', 'pp-preview-modal', 'shortcut-help-modal'].forEach((id) => S.define(id, { overlay: false }));
        S.define('settings-cat', { overlay: false, reloadKeep: true }); // イシュー#1110: reloadKeep = 読み直しても写しのまま開き直せる (設定・節・プラグイン)
        // イシュー#513 S6: report-modal だけ reloadReopen:true(リロードでも開き直してよい・
        // nav-state.js boot() の o.canReloadReopen が見る)。sessionStorage の pendingReport から
        // 明示的に開き直す既存の仕組み(_handleReportParam)が元からあり、全幅化で段を積むようになった
        // ことでboot()のH.go(-depth)と競合していたため。他の面(長文メモ等)はD06「再読込は段を畳む」
        // が元の決まりのままなので reloadReopen は立てない(back-nav-matrix L16/A39/X12で実測確認済み)。
        S.define('report-modal', { overlay: false, reloadReopen: true });
        // イシュー#565: ⌘K パレットと引き出しは閉じ方 (close) も登録する = 共通 Esc が最前面のこの面1枚だけを
        // この close で閉じる (段の外しも close の中の1回だけ・二重に戻らない)
        // 記事の一覧の閉じ方は「←」(.modal-close が無い) なので、Esc の行き先をここに登録する。exit:'page' は付けない
        // (付けると背後の左の列が触れる状態で残り、Tab が面の外へ出る)
        S.define('publish-pages-modal', { overlay: false, close: (o) => this.closePublishPagesModal(o || {}) });
        S.define('command-palette', { overlay: false, close: (o) => this._closePalette(o || {}) });
        S.define('bulk-bar', { overlay: false, close: (o) => this._exitSelectMode(o || {}) }); // イシュー#1125: 本を選択している状態
        S.define('drawer', { overlay: false, close: (o) => this._closeDrawer(o || {}) });
        // 出口の決まり (イシュー#511 X1): ページとして開く面は exit:'page' + parent (←の行き先)。
        // ×の代わりに←を出す/PCでは←も置かない、の見た目は各画面側 (index.html・CSS)。親は1か所 (ここ) で決める
        S.define('settings-modal', { overlay: false, exit: 'page', bottomNav: true, reloadKeep: true, parent: () => this._settingsParentRoute() }); // 行き先の1つ (一覧に「←」は無い・§4-2)
        // イシュー#943: プラグインの専用ページ。親は設定の一覧 (直に開いた時も同じ)。再読み込みは URL の着地で開き直す。
        // close は ESC (.modal-close を持たない面) と戻るの閉じ方
        // イシュー#1114: 本棚管理のページ。親は「すべての本」(直に開いた時の←の行き先)
        S.define('shelves-page', { overlay: false, exit: 'page', reloadKeep: true, bottomNav: true, unwind: true, parent: { view: 'bookshelf', slug: 'all' }, close: (o) => this._closeShelvesPage(o || {}) });
        // イシュー#1180: 本を取り込むページ (#/import)。本棚管理と同じ決まり。面の名前は小窓だった時のまま
        S.define('import-modal', { overlay: false, exit: 'page', reloadKeep: true, bottomNav: true, unwind: true, parent: { view: 'bookshelf', slug: 'all' }, close: (o) => this.closeImportModal(o || {}) });
        // イシュー#1165: プラグイン1件のページ (plugin-page) は plugins-page の中の出し分けで、段だけを積む (設定の項目のページと同じ)。どの1件かは extra の pluginId・「プラグインを追加」は add
        S.define('plugin-page', { overlay: false, reloadKeep: true });
        S.define('plugins-page', { overlay: false, exit: 'page', bottomNav: true, reloadKeep: true, unwind: true, children: ['plugin-page'], parent: { view: 'settings' }, close: (o) => this._closePluginsPage(o || {}) });
        // ホームの編集モード (イシュー#511 X1 W8): overlay(DOM)を持たない状態トグル。exit:'edit'=Esc/戻るは
        // 完了と同じ(_exitEditMode)。hist は既定のまま=どの幅でも段を積み、戻るで抜けられる
        S.define('dashboard-edit', { overlay: false, exit: 'edit' });
    }

    // Surface (js/ui/surface.js・イシュー#509)。読み込み前・単体テスト等で無い時はこの場で作る
    _surface() {
        if (!this._surfaceInst) {
            const S = (typeof window !== 'undefined' && window.surface) || (typeof window !== 'undefined' && window.Surface ? new window.Surface() : null);
            this._surfaceInst = S ? S.bind(this) : null;
            if (this._surfaceInst) this._defineSurfaces(this._surfaceInst);
        }
        return this._surfaceInst;
    }

    _modalHistPop(id, { fromHistory = false, route } = {}) {
        this._surface().pop(id, { fromHistory, route }); // イシュー#509 U3: 委譲 (U9 で外す)
    }


    // イシュー#291: 子孫選択(descendants-pick-modal)を開き直す。Promise の解決先は捨てる(②指示)。
    _reopenDescendantsPick(state) {
        const ids = (state && state.descIds) || [];
        if (!ids.length) return;
        const all = this.bookshelfManager.getBookshelves();
        const descendants = ids.map((id) => all.find((b) => b.internalId === id)).filter(Boolean);
        if (descendants.length) this._chooseDescendantsToAddTo(descendants);
    }

    // 起動時: 再読込前に積んだ段が残っていれば、開いている面は無いので段を畳んで元の位置へ戻す (イシュー#284 K4・D06)
    _modalHistNormalizeOnBoot() {
        this.nav.boot(); // 起動時の写し・再読込の段の畳み方 (D06) は台帳が行う
    }

    // キーの一覧の中身 (js/ui/shortcuts.js の表から作る)。押している間の一覧 (#shortcut-peek) と ⌘K のコマンドの一覧 (#shortcut-help-modal) で同じ物
    _shortcutHelpHtml(screens) {
        const S = window.Shortcuts;
        const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const row = (d) => '<li class="shortcut-row" data-shortcut-id="' + esc(d.id) + '">'
            + '<span class="shortcut-keys">' + S.keyText(d.keys).map((k) => '<kbd>' + esc(k) + '</kbd>').join(' ') + '</span>'
            + '<span class="shortcut-label">' + esc(d.label) + (d.context ? '<span class="shortcut-context">（' + esc(d.context) + '）</span>' : '') + '</span></li>';
        const group = (key, title, defs, empty) => '<section class="shortcut-group" data-shortcut-group="' + key + '"><h3>' + esc(title) + '</h3>'
            + (defs.length ? '<ul class="shortcut-list">' + defs.map(row).join('') + '</ul>' : '<p class="muted-hint">' + esc(empty) + '</p>') + '</section>';
        const local = S.list(screens.filter((s) => s !== 'other'));
        const name = screens.map((s) => S.SCREEN_NAMES[s] || S.SCREEN_NAMES.other).join('・');
        return group('screen', 'この画面：' + name, local, 'この画面だけのキーはありません。')
            + group('global', 'どの画面でも', S.list(['global']), '');
    }

    // 押している間だけ出す一覧。面のスタックに載せない＝フォーカス・下の面・戻るの段は変えない
    _showShortcutPeek() {
        const el = document.getElementById('shortcut-peek');
        const body = document.getElementById('shortcut-peek-body');
        if (!el || !body || !window.Shortcuts) return;
        const screens = window.Shortcuts.currentScreens();
        body.innerHTML = this._shortcutHelpHtml(screens);
        el.dataset.screens = screens.join(' ');
        el.hidden = false;
        body.scrollTop = 0;
        this._markShortcutPeekMore();
    }

    // 下に続きがある時は印 (下の影) を出す
    _markShortcutPeekMore() {
        const el = document.getElementById('shortcut-peek');
        const body = document.getElementById('shortcut-peek-body');
        if (!el || !body) return;
        el.toggleAttribute('data-more', body.scrollTop + body.clientHeight < body.scrollHeight - 1);
    }

    _hideShortcutPeek() {
        const el = document.getElementById('shortcut-peek');
        if (el) el.hidden = true;
    }

    // ⌘K のコマンドから開く一覧 (✕・枠外・Esc・戻るで閉じる。タッチだけの端末ではコマンドを出さない)。「この画面」は開く前の画面 (開いた後は一覧の面が一番上になるため先に取る)
    showShortcutHelp() {
        const modal = document.getElementById('shortcut-help-modal');
        const body = document.getElementById('shortcut-help-body');
        if (!modal || !body || !window.Shortcuts) return;
        const screens = window.Shortcuts.currentScreens();
        body.innerHTML = this._shortcutHelpHtml(screens);
        modal.dataset.screens = screens.join(' ');
        this._overlays().open(modal, { kind: 'modal', size: 'md', hist: false, narrow: 'fit' }); // 枠外は上の click (Surface.isBackdrop) で閉じる
        this._surface().open('shortcut-help-modal', { close: (o) => this.closeShortcutHelp(o) });
    }

    closeShortcutHelp({ fromHistory = false } = {}) {
        this._overlays().close('shortcut-help-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('shortcut-help-modal', { fromHistory });
    }

    showExclusionsModal() {
        const modal = document.getElementById('exclusions-modal');
        if (!modal) return;
        this._overlays().open(modal, { kind: 'modal', size: 'md', hist: false }); // 重なり管理役 (イシュー#367 step5): md
        this.renderExclusionsList();
        this._surface().open('exclusions-modal', { close: (o) => this.closeExclusionsModal(o) });
    }

    closeExclusionsModal({ fromHistory = false } = {}) {
        const modal = document.getElementById('exclusions-modal');
        this._overlays().close('exclusions-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('exclusions-modal', { fromHistory });
    }

    renderExclusionsList() {
        const listDiv = document.getElementById('exclusions-list');
        if (!listDiv) return;

        // 除外は localStorage (userData._storage.exclusions) で完結する。
        // 旧「同期先を接続すると管理できます」ガードは同期必須時代の名残で撤去 (C-277)。
        const exclusions = (this.userData._storage && this.userData._storage.exclusions) || [];
        if (exclusions.length === 0) {
            listDiv.innerHTML = '<p class="muted-hint">除外した本はありません。本の詳細の鉛筆を押し、「除外」を選ぶと、ここに入ります。</p>';
            return;
        }

        const libraryBooks = (this.userData._storage && this.userData._storage.libraryBooks) || [];
        const items = exclusions.map(asin => {
            const book = libraryBooks.find(b => b.asin === asin) || {};
            return BookList.exclusionItemHtml(book, asin);
        }).join('');

        listDiv.innerHTML = items;
        listDiv.querySelectorAll('.unexclude-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                this.unexcludeBook(e.currentTarget.dataset.asin);
            });
        });
    }

    /**
     * 書籍を完全削除（BookManager連携）
     */
    async deleteBook(asin) {
        const book = this.books.find(b => b.asin === asin);
        if (!book) {
            toast('本が見つかりません。');
            return;
        }

        const confirmMessage = `書籍「${book.title}」を完全削除しますか？

この操作は取り消せません。
お気に入り、メモ、本棚からも削除されます。`;

        if (!(await window.confirmDialog({ message: confirmMessage, danger: true, okLabel: '削除する' }))) {
            return;
        }

        try {
            // BookManager で完全削除
            // 長文メモのファイルは次の保存で消す (保存先を問わない・イシュー#594)
            this.storage.queueBookMemoDelete(this.storage.bookMemoPath(book.asin, book.title));
            await this.bookManager.deleteBook(asin, true);

            // ユーザーデータからも削除
            if (this.userData.notes[asin]) {
                delete this.userData.notes[asin];
            }

            // 全ての本棚から削除
            if (this.userData.bookshelves) {
                this.userData.bookshelves.forEach(bookshelf => {
                    if (bookshelf.books) {
                        bookshelf.books = bookshelf.books.filter(id => id !== asin);
                    }
                });
            }

            // _storage の参照からも削除
            if (this.userData._storage) {
                if (Array.isArray(this.userData._storage.libraryBooks)) {
                    this.userData._storage.libraryBooks = this.userData._storage.libraryBooks.filter(b => b.asin !== asin);
                }
                if (Array.isArray(this.userData._storage.exclusions)) {
                    this.userData._storage.exclusions = this.userData._storage.exclusions.filter(a => a !== asin);
                }
            }
            if (this.userData.bookOrder && Array.isArray(this.userData.bookOrder.all)) {
                this.userData.bookOrder.all = this.userData.bookOrder.all.filter(a => a !== asin);
            }

            await this.saveUserData();
            if (this.pluginAPI) this.pluginAPI._emit('book:removed', { asin, reason: 'deleted' });

            // 表示を更新
            this.books = this.bookManager.getAllBooks();
            this.applyFilters();
            this.updateStats();
            this._onLibraryChanged();
            this.renderBookshelfOverview();

            // モーダルを閉じる
            this.closeModal();

            toast(`「${book.title}」を削除しました。`);
        } catch (error) {
            console.error('削除エラー:', error);
            toast(`本を削除できませんでした（${error.message}）。`);
        }
    }

    // ［編集を終える］: 直した欄を保存して、読む形へ戻る。タイトル・著者・購入日の保存は _commitBookInfo (js/screens/book-detail.js)。
    // ［変更］を押していない ASIN が在れば、ほかの離れ方と同じに、読む形へ戻った後に確かめる
    saveBookChanges(asin) {
        this._commitBookInfo();
        const book = this.books.find((b) => b.asin === asin);
        if (book) this.showBookDetail(book, false);
    }

    /** 番号の本。このページで番号を替えた本は、前の番号でも引ける。無ければ undefined (イシュー#1212) */
    _bookByNumber(asin) {
        for (let n = 0; n < 20; n += 1) {
            const book = (this.books || []).find((b) => b.asin === asin);
            if (book || !this._bookNumberMoved?.has(asin)) return book;
            asin = this._bookNumberMoved.get(asin);
        }
        return undefined;
    }

    /** 打った番号 typed = { asin?, updatedAsin? } を確かめる。patch = 変わる番号・error = 欄ごとの直せない理由 (イシュー#1212) */
    _readBookNumbers(asin, typed) {
        const book = this.books.find((b) => b.asin === asin) || {};
        const patch = {}; const error = {};
        Object.keys(typed).forEach((key) => {
            const r = this.bookManager.normalizeBookNumber(typed[key]);
            if (key === 'updatedAsin' && r.reason === 'empty') { if (book.updatedAsin) patch.updatedAsin = undefined; return; } // 空にすると差し替えをやめる
            if (!r.ok) { error[key] = r.reason === 'empty' || r.reason === 'length' ? 'ASIN は10桁の英数字です。' : r.error; return; }
            if (r.asin === book[key]) return;
            if (key === 'asin' && this.books.some((b) => b.asin === r.asin)) { error.asin = 'この ASIN はほかの本が使っています。'; return; }
            const excluded = key === 'asin' && this._excludedBookByNumber(r.asin);
            if (excluded) { error.asin = `この ASIN は「除外した本」にある${excluded.title ? `「${excluded.title}」` : '本'}が使っています。`; return; }
            patch[key] = r.asin;
        });
        return { patch, error };
    }

    /**
     * 本の番号を替える。替えたら null、替えられない時は欄ごとの理由を返す (何も変えない)。
     * 読書ノートの書きかけは番号で端末に残すので、届いていない間は番号を替えない (替えると、古い番号の書きかけが取り残される)
     */
    async _changeBookNumbers(asin, typed) {
        this._commitBookInfo();
        window.PendingSave.flush(`book-note:${asin}::all`);
        let r = this._readBookNumbers(asin, typed);
        if (r.patch.asin && !Object.keys(r.error).length) {
            let timer;
            await Promise.race([this._bookMemoSettled(), new Promise((done) => { timer = setTimeout(done, 15_000); })]);
            clearTimeout(timer);
            r = this._readBookNumbers(asin, typed); // 待っている間に、ほかの端末の本が入っている事が在る
            const sending = !!this._bookMemoSends && [...this._bookMemoSends.values()].includes(asin);
            if (!r.error.asin && (sending || this._bookMemoUnsent(asin, this._bookMemoDest()))) r.error.asin = '読書ノートをまだ保存できていないため、変更できません。';
        }
        if (Object.keys(r.error).length) return r.error;
        await this._applyBookNumbers(asin, r.patch);
        return null;
    }

    /** 確かめた番号に替える。手元・端末・未反映の印までは、待たずにこの場で書く。詳細が開いていれば、新しい番号の本として開き直す */
    async _applyBookNumbers(asin, patch) {
        const book = this.books.find((b) => b.asin === asin);
        if (!book) throw new Error('指定された書籍が見つかりません');
        const next = patch.asin || asin;
        const open = document.body.classList.contains('book-detail-pinned') && !!this._lastDetailBook && this._lastDetailBook.asin === asin;
        const data = { ...patch };
        // productImage は差し替えの番号が変わる時だけ更新する (Kindle 取込の恒久 CDN URL を、組み立て URL で潰さない)。
        // 差し替えをやめる時は、元の番号の組み立て URL に戻す (URL 形式は getProductImageUrl が唯一の正)
        if ('updatedAsin' in patch) data.productImage = this.bookManager.getProductImageUrl({ asin: patch.updatedAsin || next });
        // 番号でファイル名が変わる読書ノートは、次の保存で新しい名前へ移す (イシュー#594)
        if (next !== asin) this.storage.queueBookMemoMove(this.storage.bookMemoPath(asin, book.title), this.storage.bookMemoPath(next, book.title));
        const edits = Object.keys(patch).map((key) => [`${next}:${key}`,
            { value: patch[key], seq: this._syncOkSeq || 0, n: this._bookInfoSeq = (this._bookInfoSeq || 0) + 1, done: false, failed: false }]);
        const saved = this.bookManager.updateBook(asin, data);
        // 未反映の印と、保存先へ送る予約 (イシュー#614)。番号を替えた時は migrateUserData が最後に saveUserData を通る
        if (next !== asin) this.migrateUserData(asin, next); else this.saveUserData();
        this.books = this.bookManager.getAllBooks();
        if (next !== asin && !this.books.some((b) => b.asin === asin)) {
            if (!this._bookNumberMoved) this._bookNumberMoved = new Map(); // 前の番号の履歴へ戻った時の読み替え (_applyRoute)
            this._bookNumberMoved.set(asin, next);
        }
        this.applyFilters();
        this.updateStats();
        if (open) this._reopenBookAs(this.books.find((b) => b.asin === next), asin, patch);
        if (next !== asin) this._moveBookEditsTo(asin, next);
        if (!this._bookInfoEdits) this._bookInfoEdits = new Map();
        edits.forEach(([key, edit]) => this._bookInfoEdits.set(key, edit));
        this._renderDetailNoteState();
        try {
            await saved;
        } catch (e) { // 端末に書けなかった。手元の本は替わっているので、欄の横に出して、保存先へ送る
            console.error('本の更新エラー:', e);
            edits.forEach(([, edit]) => { edit.failed = true; });
            this._renderDetailNoteState();
        }
    }

    /** 番号を替えた本の詳細を、同じ形 (編集・見る) のまま開き直す。履歴は今の段を置き換える */
    _reopenBookAs(book, before, patch) {
        const edit = !!this._lastDetailEditMode;
        const inputs = this._numberInputs();
        const rest = Object.fromEntries(inputs.filter(({ key, input }) => !(key in patch) && input.value !== input.defaultValue).map(({ key, input }) => [key, input.value]));
        const at = document.activeElement;
        const focus = inputs.find(({ input }) => input.parentElement.contains(at));
        const sel = focus && (at === focus.input ? 'input' : 'button');
        inputs.forEach(({ input }) => { input.value = input.defaultValue; }); // 描き替えを「［変更］を押さずに離れた」と数えない
        const route = this.nav && this.nav.state.route;
        if (route && route.view === 'book' && route.asin === before) this.nav.openBook(book.asin, edit, this._currentBookshelfInternalId(), { replace: true });
        this._lastDetailBook = null; // 同じ本・同じ形の守り (#330) で止めない
        this.showBookDetail(book, edit);
        this._putNumberEdit(rest);
        if (focus) document.querySelector(`#book-detail-pane [data-info-field="${focus.key}"] ${sel}`)?.focus({ preventScroll: true });
    }

    /**
     * オリジナルASIN変更時のユーザーデータ移行
     */
    migrateUserData(oldAsin, newAsin) {
        // イシュー#484(②差し戻し・2026-11-02): oldAsinを使う本がlibrary.booksにまだ残っている場合
        // (=別の本に同じASINが付いていたケース、本関数はupdateBook完了後に呼ばれるため、この時点で
        // oldAsinの本が残っているなら「もう一方の本」が実在する)、notes/hiddenBooks/exclusions/
        // bookshelves[].books は移す(move)のではなくコピーする。旧ASIN側はそのまま残す(既存データは
        // 削除・統合しない方針。旧実装はmoveのため「もう一方の本」からメモ・除外・非表示・本棚所属が
        // 消えてしまっていた＝②指摘で訂正)。oldAsinの本が無ければ(通常の、重複していない本の付け直し)
        // 従来どおり移して元を消す。
        const oldAsinStillUsed = this.bookManager.library.books.some(b => b.asin === oldAsin);

        // 星評価とメモ。②指摘(2026-11-02): { ...obj } は浅いコピーのため、メモの中に入れ子の
        // オブジェクト/配列があると2冊で同じ参照を共有したままになる(片方の変更がもう片方にも
        // 反映されうる)。structuredCloneで値を完全に分離する。
        if (this.userData.notes[oldAsin]) {
            this.userData.notes[newAsin] = structuredClone(this.userData.notes[oldAsin]);
            if (!oldAsinStillUsed) delete this.userData.notes[oldAsin];
        }

        // 非表示設定
        if (this.userData.hiddenBooks && this.userData.hiddenBooks.includes(oldAsin)) {
            if (oldAsinStillUsed) {
                if (!this.userData.hiddenBooks.includes(newAsin)) this.userData.hiddenBooks.push(newAsin);
            } else {
                const index = this.userData.hiddenBooks.indexOf(oldAsin);
                this.userData.hiddenBooks[index] = newAsin;
            }
        }

        // 本棚情報
        // イシュー#674: 本棚の books と bookOrder[本棚] は同じ配列のことがある (「すべての本」は _ensureAllShelf で bookOrder.all と
        // 同じ配列・ADR-166。保存先から読んだ本棚は、読込で全部の本棚が同じ配列)。同じ配列に本棚のコピー (push) と bookOrder の
        // 置き換えを両方かけると、新ASINが2回入り、もう一方の本が本棚から外れる。「すべての本」は蔵書そのもの＝本棚ループでは
        // 書かず、下の bookOrder.all の置き換えだけにする (最後の saveUserData で _ensureAllShelf が books を揃える)。
        // ここで書いた本棚の配列は覚えておき、bookOrder ループで同じ配列を2回書かない (所属のコピーを優先する)。
        const shelfArraysWritten = new Set();
        if (this.userData.bookshelves) {
            Object.values(this.userData.bookshelves).forEach(bookshelf => {
                if (bookshelf.isSpecial) return;
                if (bookshelf.books && bookshelf.books.includes(oldAsin)) {
                    if (oldAsinStillUsed) {
                        if (!bookshelf.books.includes(newAsin)) bookshelf.books.push(newAsin);
                    } else {
                        const index = bookshelf.books.indexOf(oldAsin);
                        bookshelf.books[index] = newAsin;
                    }
                    shelfArraysWritten.add(bookshelf.books);
                }
            });
        }

        // イシュー#484: 除外設定(exclusions)を移行 (既存の移行漏れ修正)。exclusions は asin の配列
        // (userData._storage.exclusions)。
        if (Array.isArray(this.userData._storage?.exclusions) && this.userData._storage.exclusions.includes(oldAsin)) {
            if (oldAsinStillUsed) {
                if (!this.userData._storage.exclusions.includes(newAsin)) this.userData._storage.exclusions.push(newAsin);
            } else {
                const index = this.userData._storage.exclusions.indexOf(oldAsin);
                this.userData._storage.exclusions[index] = newAsin;
            }
        }

        // イシュー#484: 並び順(bookOrder)を移行 (既存の移行漏れ修正)。bookOrder は
        // 本棚id → asin配列。重複していた2件のうちindexOfで最初の1件だけを書き換える方式のままで
        // よい(②指示)。元から本1冊ごとに別のインデックスに分かれているため、コピーではなく
        // この方式のままで「もう一方の本」のエントリはそのまま残る。
        if (this.userData.bookOrder) {
            Object.values(this.userData.bookOrder).forEach(order => {
                // 上の本棚ループで書いた本棚の books と同じ配列は、ここで書き直さない (イシュー#674)
                if (shelfArraysWritten.has(order)) return;
                if (Array.isArray(order) && order.includes(oldAsin)) {
                    const index = order.indexOf(oldAsin);
                    order[index] = newAsin;
                }
            });
        }

        // ユーザーデータを保存
        this.saveUserData();
    }

    updateMemoPreview(textarea) {
        const preview = textarea.parentElement.querySelector('.note-preview');
        const previewContent = preview.querySelector('.note-preview-content');
        
        const text = textarea.value.trim();
        if (text) {
            // マークダウンリンクをHTMLリンクに変換
            const htmlContent = this.convertMarkdownLinksToHtml(text);
            previewContent.innerHTML = htmlContent;
            preview.style.display = 'block';
        } else {
            preview.style.display = 'none';
        }
    }

    convertMarkdownLinksToHtml(text) {
        // [リンクテキスト](URL) の形式をHTMLリンクに変換
        return text
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
            .replace(/\n/g, '<br>'); // 改行もHTMLに変換
    }

    formatMemoForDisplay(memo, maxLength) {
        if (!memo) return '';
        
        // 改行を保持しつつ、長さ制限を適用
        const lines = memo.split('\n');
        let formattedText = '';
        let currentLength = 0;
        
        for (const line of lines) {
            if (currentLength + line.length > maxLength) {
                const remainingLength = maxLength - currentLength;
                if (remainingLength > 10) {
                    formattedText += line.substring(0, remainingLength) + '...';
                } else {
                    formattedText += '...';
                }
                break;
            }
            
            formattedText += line + '\n';
            currentLength += line.length + 1; // +1 for newline
        }
        
        // マークダウンリンクをHTMLリンクに変換
        return this.convertMarkdownLinksToHtml(formattedText.trim());
    }

    // インストール済みで有効なプラグインのうち manifest.publishable=true の id 集合を返す
    async _collectPublishablePluginIds() {
        const ids = new Set();
        if (!this.pluginLoader || !this._isSyncReady()) return ids;
        try {
            const installed = await this.pluginLoader.listInstalledPlugins({ refresh: true });
            // 無効にしたプラグイン (settings.disabledPlugins) の貢献は公開に出さない (読込・起動の種と同じ除外・イシュー#809)
            const disabled = new Set(((this.userData && this.userData.settings) || {}).disabledPlugins || []);
            for (const { id, manifest } of installed) {
                if (disabled.has((manifest && manifest.id) || id)) continue;
                if (manifest && manifest.publishable) ids.add(id);
            }
        } catch (e) {
            console.warn('publishable plugin 収集失敗:', e);
        }
        return ids;
    }

    /**
     * 手動追加モーダルを表示。本棚の画面の「…」から開いた時は、足した本の行き先を渡す (イシュー#1129)。
     * shelfKey: 自分の本棚 (親の本棚にも入れる)／smartKey: 自動の本棚 (条件で決まるので入れず、行き先だけ知らせる)
     */
    showAddBookModal({ shelfKey = null, smartKey = null } = {}) {
        const modal = document.getElementById('add-book-modal');
        this._addBookDest = shelfKey || smartKey ? { shelfKey, smartKey } : null; // 閉じたら忘れる
        this._overlays().open(modal, { kind: 'modal', size: 'md', hist: false }); // 重なり管理役 (イシュー#367 step5): md
        this._surface().open('add-book-modal', { extra: this._addBookDest, close: (o) => this._requestCloseAddBook(o) });
        this._formSnapTake('add-book-modal');
    }

    /** ×・Esc・「戻る」で閉じる時の口。打った字が在れば確かめてから閉じる (イシュー#1181) */
    _requestCloseAddBook(o = {}) {
        return this._formBackGuard('add-book-modal', o, (oo) => this.closeAddBookModal(oo));
    }

    /** 小窓の欄を全部空にする (閉じた時・足した後・［元に戻す］の後)。待っている［自動取得］の返事も捨てる */
    _resetAddBookFields() {
        for (const id of ['manual-asin', 'manual-title', 'manual-authors', 'manual-image-url']) {
            const input = document.getElementById(id);
            if (input) input.value = '';
        }
        this._resetManualReadKind();
        this._clearAddBookReasons();
        this._cancelBookInfoFetch();
        const asinStatus = document.getElementById('asin-status');
        if (asinStatus) asinStatus.style.display = 'none';
    }

    /** 続けて次の1冊を打てるようにする。足し終えた後は、閉じる時の確かめを出さない */
    _readyForNextBook() {
        this._resetAddBookFields();
        this._formSnapTake('add-book-modal');
        if (document.getElementById('add-book-modal').classList.contains('show')) document.getElementById('manual-asin').focus();
    }

    /**
     * 手動追加モーダルを閉じる
     */
    closeAddBookModal({ fromHistory = false } = {}) {
        const modal = document.getElementById('add-book-modal');
        this._addBookDest = null;
        this._overlays().close('add-book-modal', { reason: fromHistory ? 'history' : 'button' });
        this._surface().close('add-book-modal', { fromHistory });

        const amazonUrlInput = document.getElementById('amazon-url-input');
        if (amazonUrlInput) amazonUrlInput.value = '';
        this._resetAddBookFields();

        // 結果表示をリセット
        const resultsDiv = document.getElementById('add-book-results');
        if (resultsDiv) {
            resultsDiv.style.display = 'none';
            resultsDiv.innerHTML = '';
        }
    }

    /**
     * Amazonリンクから書籍を追加
     */


    async fetchBookMetadata(asin) {
        try {
            // 簡易的にASINから書籍情報を推測（完全ではない）
            
            // まず既存の蔵書データから同じASINがないかチェック
            const existingBook = this.books.find(book => book.asin === asin);
            if (existingBook) {
                throw new Error('この本はすでに蔵書にあります');
            }
            
            // Amazon画像URLから表紙画像の存在確認
            const imageUrl = `https://images-amazon.com/images/P/${asin}.01.L.jpg`;
            
            return {
                asin: asin,
                title: '', // 自動取得できない
                authors: '', // 自動取得できない
                acquiredTime: Date.now(),
                readStatus: 'UNKNOWN',
                productImage: imageUrl,
                source: 'manual_add'
            };
            
        } catch (error) {
            console.error('メタデータ取得エラー:', error);
            throw error;
        }
    }
    
    fallbackToManualInput(asin) {
        // 自動取得に失敗した場合、手動入力フォームにASINを設定
        document.getElementById('manual-title').value = '';
        document.getElementById('manual-authors').value = '';
        document.getElementById('manual-asin').value = asin;
        document.getElementById('manual-asin').readOnly = true;
        
        toast('書籍情報を取得できませんでした。タイトルと著者を入力してください。');
    }

    /**
     * 手で足す本の番号の欄を読む。通る番号なら欄を10桁に直して返し、通らなければ理由を欄の下に出して null を返す (イシュー#1154)
     */
    _takeManualBookNumber() {
        const input = document.getElementById('manual-asin');
        const result = this.bookManager.normalizeBookNumber(input.value);
        const status = document.getElementById('asin-status');
        if (!result.ok) {
            this._setAddBookReason(input, result.error);
            this._focusAddBookReason();
            return null;
        }
        this._setAddBookReason(input, '');
        if (status.classList.contains('error')) status.style.display = 'none';
        input.value = result.asin;
        return result.asin;
    }

    /**
     * 足せない理由を、欄のすぐ下 (欄の data-reason-box が指す所) に出す。空の字を渡すと消す (イシュー#1181)。
     * 直すまで残す。番号の欄の置き場は［自動取得］の知らせと同じなので、理由が出ていない時は触らない
     */
    _setAddBookReason(input, text) {
        if (!text && !input.hasAttribute('aria-invalid')) return;
        const box = document.getElementById(input.dataset.reasonBox);
        if (box.id === 'asin-status') {
            clearTimeout(this._asinStatusTimer); // ［自動取得］の知らせを5秒で消す時計に、理由を消させない
            box.className = 'asin-status error';
        }
        box.textContent = text;
        box.style.display = text ? 'block' : 'none';
        if (text) {
            input.setAttribute('aria-invalid', 'true');
            input.setAttribute('aria-describedby', box.id);
        } else {
            input.removeAttribute('aria-invalid');
            input.removeAttribute('aria-describedby');
        }
    }

    /** 理由の出ている一番上の欄へ移る。［追加する］は画面の下に在るので、理由が見える所まで戻す。理由が無ければ false */
    _focusAddBookReason() {
        const input = document.querySelector('#add-book-modal [aria-invalid="true"]');
        if (!input) return false;
        input.focus();
        document.getElementById(input.dataset.reasonBox).scrollIntoView?.({ block: 'nearest' });
        return true;
    }

    _clearAddBookReasons() {
        document.querySelectorAll('#add-book-modal [data-reason-box]').forEach((input) => this._setAddBookReason(input, ''));
    }

    /** 欄を打ち直したら、その欄の理由を消す。読了日は、3択を選び直した時も消す */
    _bindAddBookReasons() {
        document.querySelectorAll('#add-book-modal [data-reason-box]').forEach((input) => {
            input.addEventListener('input', () => this._setAddBookReason(input, ''));
        });
        const date = document.getElementById('manual-acquired-date');
        document.querySelectorAll('#add-book-modal input[name="manual-read-kind"]').forEach((radio) => {
            radio.addEventListener('change', () => this._setAddBookReason(date, ''));
        });
    }

    /**
     * ASINから書籍情報を自動取得してフォームに入力
     */
    async fetchBookInfoFromASIN() {
        const titleInput = document.getElementById('manual-title');
        const authorsInput = document.getElementById('manual-authors');
        const fetchBtn = document.getElementById('fetch-book-info');

        const asin = this._takeManualBookNumber();
        if (!asin) return;

        // ローディング状態を表示
        const turn = this._bookInfoFetch = {};
        this.showASINStatus('loading', '書籍情報を取得中');
        fetchBtn.disabled = true;
        fetchBtn.textContent = '取得中';

        let bookData = null;
        try {
            bookData = await this.bookManager.fetchBookDataFromAmazon(asin);
        } catch (error) {
            console.error('書籍情報取得エラー:', error);
        }
        // 待つ間に番号を打ち替えた・足した・閉じた時は、前の本の返事を欄へ入れない (イシュー#1181)
        if (this._bookInfoFetch !== turn) return;
        this._endBookInfoFetch();

        // 取れた時だけ欄へ入れる。取れなかった時は、打ってあった字を残す (イシュー#1181)
        const found = !!bookData?.title && bookData.title !== 'タイトル未取得';
        if (found) {
            titleInput.value = bookData.title;
            this._setAddBookReason(titleInput, '');
            if (bookData.authors && bookData.authors !== '著者未取得') authorsInput.value = bookData.authors;
        }
        // 待つ間に［追加する］を押して番号の理由が出ていたら、上から書かない
        if (document.getElementById('manual-asin').hasAttribute('aria-invalid')) return;
        if (found) {
            this.showASINStatus('success', `自動取得成功: ${bookData.title}`);
        } else {
            this.showASINStatus('error', '書籍情報を取得できませんでした。手動で入力してください。');
            titleInput.focus();
        }
    }

    _endBookInfoFetch() {
        this._bookInfoFetch = null;
        const fetchBtn = document.getElementById('fetch-book-info');
        fetchBtn.disabled = false;
        fetchBtn.innerHTML = `<span class="h-icon">${window.renderIcon('download', { size: 14 })}</span>自動取得`;
    }

    /** 待っている［自動取得］をやめる。後から届いた返事は捨てる */
    _cancelBookInfoFetch() {
        if (!this._bookInfoFetch) return;
        this._endBookInfoFetch();
        const status = document.getElementById('asin-status');
        if (status.classList.contains('loading')) status.style.display = 'none';
    }

    /**
     * ASIN取得ステータスを表示
     */
    showASINStatus(type, message) {
        const statusDiv = document.getElementById('asin-status');
        statusDiv.className = `asin-status ${type}`;
        statusDiv.textContent = message;
        statusDiv.style.display = 'block';

        // 成功またはエラーメッセージは5秒後に自動で隠す (前の知らせの時計で、新しい知らせを早く消さない)
        clearTimeout(this._asinStatusTimer);
        if (type === 'success' || type === 'error') {
            this._asinStatusTimer = setTimeout(() => {
                statusDiv.style.display = 'none';
            }, 5000);
        }
    }

    /** 手で足す本の「読了日」の3択を初めの「なし」へ戻し、日付の欄を空にする (イシュー#929) */
    _resetManualReadKind() {
        const d = document.getElementById('manual-acquired-date');
        if (d) d.value = '';
        const none = document.querySelector('#add-book-modal input[name="manual-read-kind"][value="none"]');
        if (none) none.checked = true;
    }

    /** 日付の欄に触れたら「日付」を選ぶ (本の詳細の pickDate と同じ・イシュー#929) */
    _bindManualReadKind() {
        const d = document.getElementById('manual-acquired-date');
        if (!d || d.dataset.bound === '1') return;
        d.dataset.bound = '1';
        const pick = () => {
            const r = document.querySelector('#add-book-modal input[name="manual-read-kind"][value="date"]');
            if (r && !r.checked) r.checked = true;
        };
        d.addEventListener('focusin', pick);
        d.addEventListener('input', pick);
    }

    /**
     * 手動入力で書籍を追加
     */
    async addBookManually() {
        const addButton = document.getElementById('add-manually');
        if (addButton.disabled) return; // ［追加中］
        if (SyncConfigManager.pageMoved()) return; // 保存されないので「追加しました」と出さず、打った字を残す。知らせは pageMoved が出す (イシュー#1166)
        const titleInput = document.getElementById('manual-title');
        const title = titleInput.value.trim();
        const authors = document.getElementById('manual-authors').value.trim();
        const imageUrl = document.getElementById('manual-image-url')?.value.trim() || '';
        // 「読了日」の3択 (イシュー#929)。radio が正＝「不明」「なし」の時は日付の欄に値が残っていても使わない。
        // radio が無い時 (古い画面) は日付の欄の有無で決める
        const kindEl = document.querySelector('#add-book-modal input[name="manual-read-kind"]:checked');
        const dateField = document.getElementById('manual-acquired-date');
        const rawDate = dateField?.value || '';
        const readKind = kindEl ? kindEl.value : (rawDate ? 'date' : 'none');
        const dateInput = readKind === 'date' ? rawDate : '';

        this._clearAddBookExcluded();
        const asin = this._takeManualBookNumber();
        const excluded = asin && this._excludedBookByNumber(asin);
        if (excluded) {
            this._clearAddBookReasons();
            this._showAddBookExcluded(excluded);
            return;
        }

        // 足せない理由は、当たる物を全部、その欄の下に出す (イシュー#1181)
        if (asin && this.bookManager.library.books.some((b) => b.asin === asin)) {
            this._setAddBookReason(document.getElementById('manual-asin'), 'この本はすでに蔵書にあります。');
        }
        this._setAddBookReason(titleInput, title ? '' : 'タイトルが空です。');
        if (dateField) this._setAddBookReason(dateField, readKind === 'date' && !dateInput ? '読了日が空です。' : '');
        if (this._focusAddBookReason()) return;

        // 行き先は、足している間に小窓を閉じても変えない (閉じると _addBookDest を忘れる)
        const addBookDest = this._addBookDest;
        const addButtonHtml = addButton.innerHTML;
        addButton.disabled = true;
        addButton.textContent = '追加中';

        // 「読了日」は端末のタイムゾーンの日付として読む (変換は bookManager が唯一の正・イシュー#631)
        const acquiredTime = (dateInput ? this.bookManager.dateInputToAcquiredTime(dateInput) : null) ?? Date.now();

        try {
            const bookData = {
                asin: asin,
                title: title,
                authors: authors || '著者未設定',
                readStatus: dateInput ? 'READ' : 'UNKNOWN',
                acquiredTime,
                ...(imageUrl ? { productImage: imageUrl } : {})
            };

            const newBook = await this.bookManager.addBookManually(bookData);

            // _storage.libraryBooks にも追加（除外/同期で参照されるため）
            if (this.userData._storage) {
                if (!Array.isArray(this.userData._storage.libraryBooks)) {
                    this.userData._storage.libraryBooks = [];
                }
                if (!this.userData._storage.libraryBooks.some(b => b.asin === newBook.asin)) {
                    this.userData._storage.libraryBooks.push({ ...newBook });
                }
            }
            // all bookshelf 順序の先頭に追加
            if (!this.userData.bookOrder) this.userData.bookOrder = {};
            if (!Array.isArray(this.userData.bookOrder.all)) this.userData.bookOrder.all = [];
            if (!this.userData.bookOrder.all.includes(newBook.asin)) {
                this.userData.bookOrder.all.unshift(newBook.asin);
            }

            // 本棚の画面から開いた時の行き先 (開いている間に消された本棚には入れない)
            const { shelfKey, smartKey } = addBookDest || {};
            const smart = smartKey ? this._smartShelfOf(smartKey) : null;
            const dest = shelfKey && this.bookshelfManager.getById(shelfKey) ? this._addToShelfWithParents([newBook.asin], shelfKey) : '';
            const added = `「${newBook.title}」を${dest && `${dest}に`}追加しました。`;
            // 自動の本棚の知らせは2文なので、読み終えられるだけ長く出す
            if (smart) toast(`${added}「${smart.label}」には条件に合う本だけが入ります。`, { type: 'success', duration: 8000 });
            else toast(added, { type: 'success' });

            // 表示を更新
            this.books = this.bookManager.getAllBooks();
            // 「読了日」は読了の日にも入れる (READ・acquiredTime は今のまま・イシュー#866)。検査は saveReadDate と同じ。
            // 保存はこの後の saveUserData の1回にまとめる (通らない日は入れない＝読了の日は不明)
            // 「不明」は印 readMark 'unknown' を同じ口で書く。「なし」は何も書かない (印 'none' を書くと後で★を付けても
            // 読了にならない＝★を付けたら読了 (ADR-198) とずれる。新しい本は書かなくても読了でない・イシュー#929)
            const readValue = dateInput || (readKind === 'unknown' ? 'unknown' : '');
            if (readValue) {
                if (!this.userData.notes) this.userData.notes = {};
                NoteFields.applyReadDate(this.userData.notes, newBook.asin, newBook, readValue);
            }
            this._readyForNextBook();
            this.saveUserData();
            if (this.pluginAPI) this.pluginAPI._emit('book:added', { book: { ...newBook } });
            this.applyFilters();
            this.updateStats();
            // 手動追加直後にホームの統計が0冊のままだった (#225 P4・イシュー#232 step3)。左ツリーの冊数と
            // ダッシュボードの描き直しは、ほかの冊数が変わる経路と同じ共通メソッドで行う (イシュー#605)。
            this._onLibraryChanged();

        } catch (error) {
            console.error('追加エラー:', error);
            toast(`本を追加できませんでした（${error.message}）。`);
        } finally {
            // 足す処理はすぐ終わるので、2度押しの2回目を受けないだけの間を置いてから戻す
            await new Promise((done) => setTimeout(done, 400));
            addButton.innerHTML = addButtonHtml;
            addButton.disabled = false;
            // 押せなくした時に外れたフォーカスを戻す (ほかへ移っていたら触らない)
            if (document.activeElement === document.body && addButton.offsetParent) addButton.focus();
        }
    }

    /**
     * 手で足そうとした本が「除外した本」に在る時の断り。［元に戻す］で除外を外す (イシュー#1175)
     */
    _showAddBookExcluded(book) {
        const esc = BookshelfEscape.escapeHtml;
        const resultsDiv = document.getElementById('add-book-results');
        resultsDiv.style.display = 'block';
        resultsDiv.innerHTML = `
            <div class="add-excluded" role="alert">
                <p>この本は「除外した本」にあります。</p>
                ${book.title ? `<p class="add-excluded-book">${esc(book.title)}</p>` : ''}
                ${book.authors ? `<p class="add-excluded-book">${esc(book.authors)}</p>` : ''}
                <button type="button" id="add-excluded-restore" class="btn btn-small btn-secondary">元に戻す</button>
            </div>
        `;
        const box = resultsDiv.querySelector('.add-excluded');
        const button = box.querySelector('#add-excluded-restore');
        button.addEventListener('click', async () => {
            button.disabled = true;
            try {
                await this.unexcludeBook(book.asin);
            } finally {
                button.disabled = false;
            }
            // 書誌が端末に無くて戻せなかった時は、unexcludeBook が知らせを出している。
            // 待つ間に［追加する］が押されて箱が替わっていたら、後から出た方を残す
            if (this._excludedBookByNumber(book.asin) || !box.isConnected) return;
            this._clearAddBookExcluded(); // 戻した知らせは unexcludeBook が出している
            this._readyForNextBook();
        });
        box.scrollIntoView?.({ block: 'nearest' });
    }

    /** 前の断りの箱を消す (番号を打ち替えた後・元に戻した後に残さない) */
    _clearAddBookExcluded() {
        const resultsDiv = document.getElementById('add-book-results');
        if (!resultsDiv?.querySelector('.add-excluded')) return;
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }

    /**
     * 蔵書データをエクスポート
     */
    exportUnifiedData() {
        let exportData = this.buildExportData();
        // プラグインのエクスポート変換フック (export:before → transforms → export:after)
        if (this.pluginAPI) {
            this.pluginAPI._emit('export:before', { state: exportData });
            exportData = this.pluginAPI._runExportTransforms(exportData) || exportData;
        }
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'library.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (this.pluginAPI) this.pluginAPI._emit('export:after', { result: exportData });
        toast('データを library.json に書き出しました（バックアップ用）。');
    }

    renderBookshelfOverview() {
        // ホーム = ダッシュボードに置換されたため、旧 #bookshelves-grid は使わない。
        // 本棚カードはダッシュボードの「本棚ハイライト」ウィジェット (_renderBookshelfHighlights) が描画する。
        // 互換のため呼出は受け付けるが何もしない (DOM が無いので no-op)。
        const grid = document.getElementById('bookshelves-grid');
        if (!grid) return;
        const overviewSection = document.getElementById('bookshelves-overview');
        if (overviewSection) overviewSection.style.display = 'block';
        const textOnlyClass = this.showImagesInOverview ? '' : 'text-only';
        const bookshelves = (this.userData.bookshelves || []).slice();
        bookshelves.sort((a, b) => (b.isSpecial ? 1 : 0) - (a.isSpecial ? 1 : 0));
        grid.innerHTML = bookshelves.map(bs => this._renderBookshelfCard(bs, textOnlyClass)).join('');
        this._bindBookshelfOverviewEvents(grid);
    }

    // アソシエイトのタグをハブへ送る (イシュー#966・07「タグがハブへ届かない」)。公開 (POST /publish) は空のタグを
    // 送らない (hub-adapter publishSite の if) ので、空にした時にハブの記録が残っていた。設定の保存の口から
    // POST /publish/settings で空も送る。送り先がハブの時だけ。起動の読込が失敗している間 (_initLoadFailed) は、
    // 保存先の設定を読めていない＝欄の値で上書きしないよう送らない。失敗は読み込みの失敗と同じく showError で出す。
    async _sendAffiliateTagToHub(tag) {
        const adapter = this.storage && this.storage.adapter;
        if (this.syncMethod !== 'hub' || typeof HubStorageAdapter === 'undefined' || !(adapter instanceof HubStorageAdapter)) return;
        if (this._initLoadFailed) return;
        try {
            await adapter.savePublishSettings({ affiliateTag: String(tag || '') });
        } catch (e) {
            console.warn('[affiliate] タグをハブへ送れません:', e && e.message);
            this.showError('タグを Asayake アカウントに保存できませんでした。');
        }
    }

    showError(message) {
        const bookshelf = document.getElementById('bookshelf');
        bookshelf.innerHTML = `<div class="error-message">${message}</div>`;
    }
    
    generateStarRating(rating, size = 18) {
        let stars = '';
        for (let i = 1; i <= 5; i++) {
            const filled = i <= rating;
            const cls = `lucide-star${filled ? ' is-filled' : ' is-empty'}`;
            stars += `<span class="star ${filled ? 'active' : ''}" data-rating="${i}">${window.renderIcon('star', { size, class: cls })}</span>`;
        }
        return stars;
    }

    /**
     * 一覧カードの表示制御 (全体設定)。星評価・短文メモとも visibility は
     * 'always' (常に表示) / 'hover' (ホバー時のみ) / 'hidden' (非表示) の 3 値。
     * 星は加えて「表紙に重ねる」(overlay) の boolean を別に持つ。
     * 旧 starDisplay (overlay/below/hidden) / 旧 boolean starOverlay からも移行する。
     * タッチだけの端末にはカーソルが無いので、'hover' は読む時だけ 'always' にする (イシュー#1147)。
     * 保存した値は書き換えない (保存先の古い値が端末の値の元になる道が在り、パソコンに響くため)。
     */
    _getStarVisibility() {
        const s = (this.userData && this.userData.settings) || {};
        if (s.starVisibility === 'hover' && this._isTouchOnly()) return 'always';
        if (s.starVisibility === 'always' || s.starVisibility === 'hover' || s.starVisibility === 'hidden') return s.starVisibility;
        if (s.starDisplay === 'hidden') return 'hidden';
        return 'always';
    }
    _getStarOverlay() {
        const s = (this.userData && this.userData.settings) || {};
        if (typeof s.starOverlay === 'boolean') return s.starOverlay;
        if (s.starDisplay === 'below') return false;
        return true; // default: 表紙に重ねる
    }
    _getMemoVisibility() {
        const s = (this.userData && this.userData.settings) || {};
        if (s.memoVisibility === 'hover' && this._isTouchOnly()) return 'always';
        if (s.memoVisibility === 'always' || s.memoVisibility === 'hover' || s.memoVisibility === 'hidden') return s.memoVisibility;
        return 'always';
    }
    // タッチだけの端末 (カーソルもマウスも無い) か。画面の幅では見分けない: パソコンで窓を狭めても変わらない
    _touchOnlyQuery() { return window.matchMedia('(hover: none) and (pointer: coarse)'); }
    _isTouchOnly() { return this._touchOnlyQuery().matches; }
    // 設定 → 表示の、星評価とひとことの行を今の端末と値に合わせる。タッチだけの端末では「カーソル位置の本のみ」を選択肢から外し、
    // 星評価が非表示の間は「星評価を表紙に重ねて表示」の行を出さない
    _syncCardDisplaySettings() {
        const touchOnly = this._isTouchOnly();
        for (const [id, value] of [['setting-star-visibility', this._getStarVisibility()], ['setting-memo-visibility', this._getMemoVisibility()]]) {
            const sel = document.getElementById(id);
            if (!sel) continue;
            const hover = sel.querySelector('option[value="hover"]');
            if (touchOnly && hover) hover.remove();
            else if (!touchOnly && !hover) sel.querySelector('option[value="always"]').after(new Option('カーソル位置の本のみ', 'hover'));
            sel.value = value;
        }
        const overlayRow = document.getElementById('setting-star-overlay')?.closest('.ui-row');
        if (overlayRow) overlayRow.hidden = this._getStarVisibility() === 'hidden';
    }
    _pluginButtonIconOnly() { return this.userData?.settings?.pluginButtonLabel === 'icon'; }
    _setDisplaySetting(key, value) {
        if (!this.userData.settings) this.userData.settings = {};
        this.userData.settings[key] = value;
        delete this.userData.settings.starDisplay; // 旧キーは破棄
        this.saveUserData({ deviceOnly: true });
    }

    /**
     * 評価の星ウィジェット (クリックで編集) を返す。一覧カード・本詳細で共用。
     */
    _starWidgetHtml(asin, rating, size = 18) {
        return `<div class="star-rating" data-asin="${BookshelfEscape.escapeHtml(asin)}" data-current-rating="${rating || 0}" data-star-size="${size}" title="クリックで評価">${this.generateStarRating(rating || 0, size)}</div>`;
    }

    /**
     * 評価変更を画面内の全ウィジェット (一覧カード + 本詳細) に即時反映する。
     */
    _applyRatingEverywhere(asin, rating) {
        let sel;
        try { sel = `.star-rating[data-asin="${(window.CSS && CSS.escape) ? CSS.escape(asin) : asin}"]`; }
        catch (_) { sel = `.star-rating[data-asin="${asin}"]`; }
        document.querySelectorAll(sel).forEach(w => {
            w.dataset.currentRating = rating;
            const size = parseInt(w.dataset.starSize) || 18;
            w.innerHTML = this.generateStarRating(rating, size);
            w._kbPaint?.();
        });
        // ★が変わると読了日も変わる (★を付けた日・★を付けた日しか無い READ でない本は読了でなくなる・イシュー#866/#899)
        if (typeof this._applyReadDateEverywhere === 'function') this._applyReadDateEverywhere(asin, { noRefilter: true });
        this.updateStats();
        // 評価フィルタ適用中に評価を変えたら、絞り込み条件と表示の食い違いを防ぐため再フィルタする
        // (一覧カード・本詳細の両方の星がこの共通メソッドを通るため一箇所で両経路に効く)
        // ★は読了にも効く (イシュー#982 K8): 評価か読了で絞っている時だけ当て直す (読了日の当て直しと2度目にしない)
        if ((this.ratingFilter && this.ratingFilter.size > 0) || this._filterUsing(['read'])) this.applyFilters();
        // ホームの評価分布・未評価も描き直す (本の詳細を開いたままでもホームは隣に見えている・イシュー#615)
        this._onLibraryChanged();
    }
    
    /**
     * 人が★を押した時の口 (一覧のカード・本の詳細の★はここを通す・イシュー#866)。
     * 保存 (saveRating) と画面の書き換え (_applyRatingEverywhere) をして、★の操作で読了日が無くなった時だけ
     * 「元に戻す」付きで知らせる (NoteFields.ratingChangeNotice)。元に戻すは、操作の前の★と★を付けた日を入れる (_offerBookUndo)。
     * undo = 矢印で続けて下げた時の、下げ始める前の控え。プラグインの updateNote はここを通らない (知らせない)。
     */
    rateFromUi(asin, rating, undo = null) {
        const book = (this.books || []).find(b => b.asin === asin) || null;
        const prevNote = this.userData.notes?.[asin] ? { ...this.userData.notes[asin] } : null;
        const before = undo || (rating ? null : window.BookUndo.capture(this, [asin], { only: 'rating' })); // 知らせが出るのは★を外した時だけ
        const saved = this.saveRating(asin, rating);
        const done = before && before.done();
        this._applyRatingEverywhere(asin, rating);
        const n = (typeof NoteFields !== 'undefined' && NoteFields.ratingChangeNotice)
            ? NoteFields.ratingChangeNotice(book, prevNote, this.userData.notes?.[asin] || null) : null;
        if (n) {
            this._offerBookUndo(n.kind === 'removed'
                ? `★と読了日（${n.label}）を外しました。`
                : `★を外し、読了日（${n.label}）を不明に戻しました。`, done);
        }
        return saved;
    }

    saveRating(asin, rating, opt = {}) {
        if (!this.userData.notes[asin]) {
            this.userData.notes[asin] = { memo: '', rating: 0 };
        }
        const prev = { ...this.userData.notes[asin] };
        this.userData.notes[asin].rating = rating;
        // ★を付けた時刻 (イシュー#853)。手で入れた読了の日 (readDate) は★の操作で触らない (イシュー#899)
        NoteFields.stamp(asin, prev, this.userData.notes[asin], opt);
        const saved = this.saveUserData();
        // 評価の更新もプラグインへ note:updated で知らせる (短文メモの保存と同じく、保存できた時だけ)。
        // 失敗の側は付けない＝保存に失敗した時の扱いは今までどおり保存の側に任せる
        Promise.resolve(saved).then(() => {
            if (this.pluginAPI) this.pluginAPI._emit('note:updated', { asin, note: this.userData.notes?.[asin] || { memo: '', rating } });
        });
        return saved;
    }

    /**
     * 手で入れる読了の日を入れる・直す・消す口 (イシュー#866・書く所はここだけ)。
     * 値は 'YYYY-MM-DD' (端末の暦の日)。null・'' で欄ごと消す＝読了の日は★を付けた日 → 不明へ戻る
     * (★も READ も無い本は読了でなくなる)。★が無い本にも書ける (読了日を入れた本は読了・イシュー#899)。
     * 'none' (なし＝読んでいない)・'unknown' (不明＝読んだが日は分からない) は手で選ぶ読了の印 (notes の readMark・
     * イシュー#903)。日付を書くと印を消し、印を書くと日付を消す。null・'' は両方消す (★・READ から決める自動へ戻る)。
     * 検査 (蔵書に在る本だけ・形・暦・1900-01-01〜今日) に通らなければ書かずに { ok:false, reason } を返す。
     * 保存できた時だけ note:updated を出す (saveRating と同じ形)。
     * @returns {Promise<{ok: boolean, reason?: string, readDate?: string|null, readMark?: string|null}>}
     */
    saveReadDate(asin, value, opt = {}) {
        if (!this.userData.notes) this.userData.notes = {};
        const book = (this.books || []).find(b => b.asin === asin) || null;
        const r = NoteFields.applyReadDate(this.userData.notes, asin, book, value, opt);
        if (!r.ok) return Promise.resolve({ ok: false, reason: r.reason });
        if (!r.changed) return Promise.resolve({ ok: true, readDate: r.readDate, readMark: r.readMark });
        const saved = this.saveUserData();
        return Promise.resolve(saved).then(() => {
            if (this.pluginAPI) this.pluginAPI._emit('note:updated', { asin, note: this.userData.notes?.[asin] || { memo: '', rating: 0 } });
            return { ok: true, readDate: r.readDate, readMark: r.readMark };
        });
    }
    
    /**
     * ローディング表示
     */
    showLoading() {
        const loading = document.getElementById('loading');
        if (loading) {
            loading.style.display = 'flex';
        }
    }

    /** ローディング中の補助テキスト (例: プラグイン読み込み進捗) を更新 */
    _setLoadingSub(text) {
        const el = document.getElementById('loading-sub');
        if (el) el.textContent = text || '';
    }

    hideLoading() {
        const loading = document.getElementById('loading');
        if (loading) {
            loading.style.display = 'none';
        }
    }

}

// Lazy Loading for Images
// イシュー#389: 本棚スクロール中に「空の枠」が見える時間を減らすための先読み。
// 計測(scripts/verify/389-scroll-perf.mjs・389-results.md)で、旧rootMargin:'200px'は
// 1200px/sのスクロールに対して先読みの時間的余裕(≒167ms)が足りず、空き枠が見える秒数が
// 10秒中4〜7秒に達していた。rootMarginを進行方向(下)に厚く広げ、decoding/fetchpriorityの
// ヒントも付ける。呼び出し側(各テンプレートのimgタグ)は変えず、ここ1か所にまとめる。
class LazyLoader {
    constructor() {
        // 既に observe 済みの要素を覚えておき、再スキャン時の二重 observe を避ける。
        // content-visibility:auto の画面外カードは交差しないので .lazy のまま残り、
        // observe() が呼ばれるたびに querySelectorAll に再ヒットするため必須。
        // 重要(実測で判明・2点): 本棚一覧は #view-bookshelf (overflow:auto) が実際にスクロールする
        // コンテナで、ページ本体(html/body)は動かない。IntersectionObserverの既定root(=トップレベル
        // のビューポート)のままrootMarginを広げても、中間のスクロールコンテナ自身の矩形でクリップ
        // されてしまい効果が出なかった→rootにこのコンテナを明示して解決する。
        // もう1点: WebKitは、root指定後も観測対象が img 自体だとcontent-visibility:auto を持つ
        // 祖先(.book-item)のクリッピングでrootMarginの拡張域に届かず「交差」が検知されなかった
        // (chromiumは img 直接観測でも効いたがWebKitは効かなかった・実測で確認)。
        // content-visibility:auto を持つ .book-item 自身を観測対象にすると両ブラウザで効く。
        this._observed = new WeakSet();
        const scrollRoot = document.getElementById('view-bookshelf') || null;
        this.observer = new IntersectionObserver(
            (entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        const item = entry.target;
                        const img = item.querySelector('img.lazy');
                        if (img) {
                            // rootMarginの拡張域(先読み分)で交差したのか、実ビューポート内に既にあるのかを
                            // 区別し、本当に見えている分を優先してデコード/取得させる(fetchpriority)。
                            const r = entry.boundingClientRect;
                            const reallyVisible = r.bottom > 0 && r.top < window.innerHeight;
                            img.setAttribute('fetchpriority', reallyVisible ? 'high' : 'low');
                            img.setAttribute('decoding', 'async'); // メインスレッドのデコード待ちでスクロールを止めない
                            img.src = img.dataset.src;
                            img.classList.remove('lazy');
                        }
                        this.observer.unobserve(item);
                        this._observed.delete(item);
                    }
                });
            },
            // 画面1〜2画面ぶん先読みする。下方向(スクロールで進む側)を厚く・上方向(戻り)も少し持つ。
            { root: scrollRoot, rootMargin: '300px 0px 1200px 0px' }
        );
    }

    observe() {
        const imgs = document.querySelectorAll('img.lazy');
        for (const img of imgs) {
            const item = img.closest('.book-item') || img; // content-visibility:autoを持つ祖先を観測
            if (this._observed.has(item)) continue;   // 二重 observe を防ぐ
            this._observed.add(item);
            this.observer.observe(item);
        }
    }
}

// Global utility functions
function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            toast('URLをコピーしました。');
        }).catch(() => {
            fallbackCopyToClipboard(text);
        });
    } else {
        fallbackCopyToClipboard(text);
    }
}

function fallbackCopyToClipboard(text) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    textArea.style.top = '-999999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
        document.execCommand('copy');
        toast('URLをコピーしました。');
    } catch (err) {
        console.error('Failed to copy: ', err);
        toast('コピーできませんでした。URLを選んでコピーしてください。');
    }
    document.body.removeChild(textArea);
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    if (window.DeviceWipe.pending()) { window.DeviceWipe.resume(); return; } // 端末のデータを消し終わるまで、アプリも拡張も動かさない (イシュー#1228)
    window.bookshelf = new VirtualBookshelf();
    window.lazyLoader = new LazyLoader();

    // Bookshelf management event listeners are handled in setupEventListeners

    // Set up mutation observer to handle dynamically added images.
    // 分割追記 (チャンクレンダ) で大量の childList mutation が連発するので、
    // rAF で 1 フレーム 1 回に束ねる (毎 mutation で全 DOM 再スキャンすると重い)。
    let lazyScanScheduled = false;
    const mutationObserver = new MutationObserver(() => {
        if (lazyScanScheduled) return;
        lazyScanScheduled = true;
        requestAnimationFrame(() => {
            lazyScanScheduled = false;
            window.lazyLoader.observe();
        });
    });

    mutationObserver.observe(document.getElementById('bookshelf'), {
        childList: true,
        subtree: true
    });
});