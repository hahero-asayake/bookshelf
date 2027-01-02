import { defineConfig, devices } from '@playwright/test';
import { CHAR_DEVICES } from './tests/char-devices.js';

// webkit (iPhone相当) は CI では入れていないため、BACKNAV_WEBKIT=1 のときだけ戻る網羅マトリクス
// (イシュー#284)・チェックリスト自動化 (イシュー#295)・進む冪等化/transition無効化 (イシュー#330) に限って足す
const extraProjects = process.env.BACKNAV_WEBKIT === '1'
    ? [{ name: 'webkit', testMatch: /back-nav-matrix\.spec\.js|checklist-timing\.spec\.js|forward-reopen-idempotent\.spec\.js|touch-reorder\.spec\.js|overlay-front\.spec\.js|bookshelf-clip-373\.spec\.js|bookshelf-clip-385\.spec\.js|focus-trap-deeplink\.spec\.js|art-canvas-tap-edit\.spec\.js|sync-section-status\.spec\.js|art-publish-sheet\.spec\.js|shelf-path-label\.spec\.js|book-detail-shelf-tree\.spec\.js|art-drawer-shelf-popover-sheet\.spec\.js|art-editor-six\.spec\.js|art-book-block-pick\.spec\.js|art-look-list\.spec\.js|write-article-entry\.spec\.js|book-detail-read-1204\.spec\.js|art-own-write-conflict-771\.spec\.js|art-false-conflict-776\.spec\.js|art-entry-title-stamp-771\.spec\.js|art-entry-leave\.spec\.js|art-two-device-merge-778\.spec\.js|art-list-tools-779\.spec\.js|art-list-grid-785\.spec\.js|art-tags-784\.spec\.js|art-tag-row-784\.spec\.js|art-tag-bulk-784\.spec\.js|art-bulk-all-795\.spec\.js|publish-independent-896\.spec\.js|memo-template-818\.spec\.js|memo-template-819\.spec\.js|backlog-824\.spec\.js|art-save-gaps\.spec\.js|art-op-busy-906\.spec\.js|press-busy-908\.spec\.js|keyboard-only-paths\.spec\.js|book-list-keys\.spec\.js|shortcut-help\.spec\.js|keyboard-faces-935\.spec\.js|keyboard-art-menus-952\.spec\.js|widget-settings-kb-941\.spec\.js|shelf-select-bar-1125\.spec\.js|art-select-bar-1136\.spec\.js|art-fs-row-1163\.spec\.js|art-fs-grip-1163\.spec\.js|book-info-layout-1212\.spec\.js/, use: { ...devices['iPhone 13'] } }]
    : [];

// 門のE2E (@gate・tests/e2e/gate/) を webkit (iPhone相当・390タッチ) でも流す project (イシュー#589・G-6)。
// GATE_WEBKIT=1 の時だけ足す = project 指定なしの既定実行・e2e-diff-main・char・visual の件数を変えない。
// #580 のタップの回帰 (art-canvas-tap-edit) もここで流す。CI の webkit レグがこの project を流す。
// webkit (iPhone 13) では成り立たない門のE2E (イシュー#590 の分) は testIgnore で外す (@gate に test.skip は付けない決まり):
const GATE_WEBKIT_IGNORE = [
    /tests[\\/]e2e[\\/]gate[\\/]j1-2-storage-choice-pc\.spec\.js$/,      // PC (フォルダを選べる端末) の選択肢を見る。iPhone 相当は j1-2-storage-choice-phone が受け持つ
    /tests[\\/]e2e[\\/]gate[\\/]j1-3-connect-local\.spec\.js$/,          // 保存先「この端末のフォルダ」は PC 専用 (iPhone では選べない)
    /tests[\\/]e2e[\\/]gate[\\/]j1-3-connect-github\.spec\.js$/,         // 1280幅の PC の設定画面で操作する (iPhone の UA では別の画面になる)
    /tests[\\/]e2e[\\/]gate[\\/]j1-4-github-save-reload\.spec\.js$/,     // 同上 (1280幅の PC の設定画面で GitHub につなぐ。iPhone 相当のハブの分は j1-3-connect-hub)
    /tests[\\/]e2e[\\/]gate[\\/]j2-[1-5]-[a-z-]+\.spec\.js$/,             // 取込は PC 専用 (C-248・iPhone では「PCで取り込んでください」の案内だけ)
    /tests[\\/]e2e[\\/]gate[\\/]j3-[1-3]-[a-z-]+\.spec\.js$/,             // 1280幅の PC の左ペイン (本棚ツリー・表示) で操作する
    /tests[\\/]e2e[\\/]gate[\\/]j3-4-back-forward-esc-pc\.spec\.js$/,    // PC の Esc で詳細を閉じる (スマホに Esc キーは無い・390幅は j3-4-…-phone)
    /tests[\\/]e2e[\\/]gate[\\/]j3-5-many-books\.spec\.js$/,             // CPU を遅くするのに Chrome DevTools (CDP) を使う = chromium だけ
    /tests[\\/]e2e[\\/]gate[\\/]j4-memo\.spec\.js$/,                     // 前提が「この端末のフォルダ」(PC 専用・Safari に queryPermission が無く再読込でつなぎ直せない)
];
const gateWebkitProjects = process.env.GATE_WEBKIT === '1'
    // j8-offline は外す: Playwright の WebKit は電波なしの間 SW のキャッシュからも読めない (イシュー#589 step2 で実測。
    // 最小の SW でも再読込が失敗する = アプリではなく Playwright の制約)。iPhone の電波なしは人の実機 H1 で見る。
    // j6-1-local-restart も外す: ローカルのフォルダ保存は PC の Chrome/Edge 専用の機能 (ADR-046・iPhone では選べない)。
    // Playwright の WebKit には OPFS (navigator.storage.getDirectory) も無い (イシュー#607 で実測)。他の j6 系は外さない。
    ? [{ name: 'gate-webkit', testMatch: /tests[\\/]e2e[\\/]gate[\\/].*\.spec\.js$|art-canvas-tap-edit\.spec\.js$/, testIgnore: [/j8-offline\.spec\.js$/, /[\\/]j6-1-local-restart\.spec\.js$/, ...GATE_WEBKIT_IGNORE], use: { ...devices['iPhone 13'] } }]
    : [];
// 門ではない E2E のうち、webkit (iPhone 相当) でも流すもの (イシュー#604: 支払い管理からの戻り・
// イシュー#599: 保存先へ届く前に再読込した新規記事が一覧に戻る。イシュー#660: 面を開いたままでも保存の失敗・未保存の帯を押せる。
// イシュー#780: #778 の2台の合わせ(art-two-device-merge-778)も iPhone 相当で見る。イシュー#779: 記事一覧の検索・並べ替え(art-list-tools-779)。イシュー#784: 記事のタグの上限(art-tags/art-tag-row/art-tag-bulk-784)。
// イシュー#1053: キーボードと保存の失敗の帯の間に、ウィジェットの設定の面が収まる(widget-settings-kb-941)。題と×の中心まで隠れるのは iPhone 相当だけ。
// イシュー#1055: 打ってすぐ閉じても最後の字が残る(md-face-990・md-input-flush-1055)。字を遅れて値へ写す入力は iPhone 相当で出る)。
// イシュー#1157: まとめて入った字の直後に、改行などのキーや書式のボタンが来ても字が残る(md-input-before-op-1157)。同じ入力の別の道。
// 同じく、別の端末が同じ読書ノートを変えていた時の選ぶ箱(book-memo-two-device-1157)。箱と3つのボタンの座標・選んだ後の本文を iPhone 相当でも見る
// イシュー#1115: 浮くメニューの外の、押す物でない所をタップすると閉じる(menu-outside-tap-1115)。click が来ないのは iPhone 相当だけ。
// イシュー#1127: 条件の帯の出し入れで本を動かさない(shelf-filter-band-1127)・絞り込みの面(shelf-filter-panel-1127)・検索の窓とキーボード(palette-1127)。本の高さの見積もりのずれは iPhone 相当の方が大きい
// イシュー#1129: 本棚の画面の右上の「…」(shelf-more-menu-1129)。戻るで浮く物が残らない・頭のボタンの座標も iPhone 相当で見る
// イシュー#1132: 並び順の向きと「表示」の面(sort-direction-1132)。字の幅と、題の並び (端末の言語の並べ方) は iPhone 相当でも見る
// 同じく、リスト表示の行・つまみ・巻の字(shelf-list-row-1132)。行の幅の残り方と、行数で切る箱の伸び方が iPhone 相当で違う
// 同じく、本が出てくる動きと「確認中」の行(shelf-entrance-1132)。画面の外の本の扱いと、頭の高さの測り方を iPhone 相当でも見る
// イシュー#1154: 初めて開いた人のホーム(first-run-box-1154)。スマホの道 (登録の画面が直に開く・帯は1本) と箱の位置を iPhone 相当でも見る
// イシュー#1137: 公開待ちの札と一覧の上の1行(art-list-waiting-1137)・並び順の向き(art-list-sort-dir-1137)。札の折り返しと「…」の位置を iPhone 相当でも見る
// イシュー#1136: 記事の一覧の選択の帯(art-select-bar-1136)。帯と知らせの座標・フォーカスの戻り先・戻るで終わる動きを iPhone 相当でも見る
// イシュー#1180: 本を取り込むページ(import-page-1180)。開く・戻る・読み直すの行き来と、枠の座標、スマホの取り込みデータの道を iPhone 相当でも見る
// イシュー#1167: 本棚に入れた本の並び(shelf-order-1167)。選んだ順のまま終わりに付く事を、直後・読み直した後・保存したファイルの3つで iPhone 相当でも見る。本棚を開いた時の位置(shelf-open-top-1167)も、位置を合わせる途中の webkit の動きを見るために入れる
// イシュー#1204: 本の詳細で読書ノートを読む(book-detail-read-1204)。上の1行の座標・畳む高さ・表の横送りを iPhone 相当でも見る
// イシュー#1188: ホームの初めの並び(home-first-layout-1188)・全部外した時の空の形(home-empty-1188)・「最近追加した本」と「今月追加」(home-recent-added-1188)を iPhone 相当でも見る
// イシュー#1197: 2台が同じ本の別々の項目を直した時に両方が残る事 (two-device-merge-1197) を iPhone 相当でも見る。端末のフォルダの分は webkit では飛ばす
// イシュー#1186: アイコンを選ぶ画面(icon-picker-1186)。欄・見本・［選択］の幅と、欄の × を押した時のフォーカスは、webkit で変わりやすいので iPhone 相当でも見る
// イシュー#1186: 設定の左右の余白(settings-edge-1186)と、本棚管理で行を押した時の送り(shelf-editor-reveal-1186)。送りは指とフォーカスの順で変わるので webkit でも見る
// イシュー#1186: 保存の失敗の［再試行］が、押している間に描き直しが来ても効くか(sync-state-press-1186)。押した物が作り直された時の click の扱いを webkit でも見る
// イシュー#1163: 本棚ブロックの全画面の行とつまみ(art-fs-row-1163・art-fs-grip-1163)。イシュー#1189: 記事を書く画面の帯・打った字が残る・本の引き出し・題の折り返しと文章の全画面・本棚から書いて開き直すまで。欄の折り返しの幅・フォーカスの居場所・タッチの順番が iPhone 相当で違う
// イシュー#1205: ホームの知らせと［元に戻す］(home-undo-1205)・動かす時の案内と端で送る動きとキー(home-move-1205)・遅れて出るウィジェットの場所取り(home-reserve-1205)を iPhone 相当でも見る
// イシュー#1210: 「仕上げと送信」の上の1枚 (タグ・広告・送り先・見た目) で打った字が残る事・設定へ移って戻る道・キーボードとの重なりを iPhone 相当でも見る
// イシュー#1212: 本の情報の編集。欄の形とつまみのメニュー(book-info-layout-1212)・どの離れ方でも直した分が残る(book-info-autosave-1212)・ASIN の確かめの箱(book-info-asin-1212)。欄を離れた時とページを離れる時の順番が iPhone 相当で違い得る
// イシュー#1211: 本を選ぶ所 (import-select-1211) と、取り込みの前と後で蔵書を丸ごと比べる試験 (import-data-1211)。行って戻る時の印と、下に残るボタンの位置を iPhone 相当でも見る
// イシュー#1213: ホームの形と字(home-look-1213)と、開いた時の配色(boot-look-1213)を iPhone 相当でも見る。最初に描く前に当たるかは、エンジンごとに変わりやすい。端末のフォルダの分は webkit では飛ばす
// イシュー#1215: 外す・除外・★・読了日の［元に戻す］(book-undo-1215・book-undo-stores-1215)・［本棚に追加］の小窓(shelf-picker-1215)・★の押せる範囲(star-hit-1215)を iPhone 相当でも見る。端末のフォルダの分は webkit では飛ばす
// イシュー#1228: この端末のデータを消す(device-wipe-1228)を iPhone 相当でも見る。IndexedDB の開き方と、読み直しの順はエンジンで変わりやすい。端末のフォルダの分は webkit では飛ばす
// イシュー#1216: テンプレートのページの打ちかけの確かめ(template-page-1216)・使用量の帯(usage-band-1216)・設定の直し(settings-fixes-1216)を iPhone 相当でも見る。「戻る」と読み直しの確かめ、帯の幅と押せる範囲はエンジンで変わりやすい。端末のフォルダの分は webkit では飛ばす
gateWebkitProjects.forEach((p) => { p.testMatch = [p.testMatch, /billing-portal-return\.spec\.js$/, /article-orphan-draft\.spec\.js$/, /book-card-tap-after-touch-drag\.spec\.js$/, /status-bar-over-faces\.spec\.js$/, /art-drawer-shelf-popover-sheet\.spec\.js$/, /art-editor-six\.spec\.js$/, /art-book-block-pick\.spec\.js$/, /art-look-list\.spec\.js$/, /write-article-entry\.spec\.js$/, /book-detail-read-1204\.spec\.js$/, /art-own-write-conflict-771\.spec\.js$/, /art-entry-title-stamp-771\.spec\.js$/, /art-two-device-merge-778\.spec\.js$/, /art-list-tools-779\.spec\.js$/, /art-list-grid-785\.spec\.js$/, /art-tags-784\.spec\.js$/, /art-tag-row-784\.spec\.js$/, /art-tag-bulk-784\.spec\.js$/, /art-bulk-all-795\.spec\.js$/, /nav-late-popstate-892\.spec\.js$/, /widget-settings-kb-941\.spec\.js$/, /md-face-990\.spec\.js$/, /md-input-flush-1055\.spec\.js$/, /md-input-before-op-1157\.spec\.js$/, /book-memo-two-device-1157\.spec\.js$/, /two-device-merge-1197\.spec\.js$/, /menu-outside-tap-1115\.spec\.js$/, /(shelf-filter-band|shelf-filter-panel|palette)-1127\.spec\.js$/, /(shelf-more-menu|empty-shelf|right-pane|left-tree)-1129\.spec\.js$/, /(sort-direction|shelf-list-row|shelf-entrance)-1132\.spec\.js$/, /art-select-bar-1136\.spec\.js$/, /art-list-(waiting|sort-dir)-1137\.spec\.js$/, /first-run-box-1154\.spec\.js$/, /shelf-(order|open-top)-1167\.spec\.js$/, /home-(first-layout|empty|recent-added)-1188\.spec\.js$/, /icon-picker-1186\.spec\.js$/, /settings-edge-1186\.spec\.js$/, /shelf-editor-reveal-1186\.spec\.js$/, /sync-state-press-1186\.spec\.js$/, /art-fs-(row|grip)-1163\.spec\.js$/, /art-(head|typing-keep|drawer|canvas-ops|write-flow)-1189\.spec\.js$/, /import-page-1180\.spec\.js$/, /home-(undo|move|reserve)-1205\.spec\.js$/, /(art-(settings-return|tag-sheet|finish-sheets)|book-memo-dark)-1210\.spec\.js$/, /book-info-(layout|autosave|asin)-1212\.spec\.js$/, /import-(select|data)-1211\.spec\.js$/, /duplicate-asin-save-1211\.spec\.js$/, /(home|boot)-look-1213\.spec\.js$/, /(book-undo|book-undo-stores|shelf-picker|star-hit)-1215\.spec\.js$/, /template-page-1216\.spec\.js$/, /usage-band-1216\.spec\.js$/, /settings-fixes-1216\.spec\.js$/, /device-wipe-1228\.spec\.js$/, /shelf-undo(-stores)?-1220\.spec\.js$/]; });

// worktree分離(イシュー#413)でport衝突を避けるため環境変数化。PORT優先、未指定ならPLAYWRIGHT_BASE_URLの
// portを使い、どちらも無ければ既定の8000(従来どおり)。webServer.command/portとuse.baseURLの両方に使う
// ＝PLAYWRIGHT_BASE_URLだけ指定してもwebServerが別portで素通り/起動してしまう不整合を防ぐ。
const PORT = process.env.PORT
    || (process.env.PLAYWRIGHT_BASE_URL ? new URL(process.env.PLAYWRIGHT_BASE_URL).port : '')
    || '8000';

// キャラクタリゼーションテスト (イシュー#501) 専用の6端末。tests/e2e/char/ 配下の spec だけを対象にする
// (既存 project の testMatch/testIgnore で住み分け、既存 spec の実行対象・結果を変えない)。
// 端末の定義(390/768/820/1024はタッチ、1440/1920はマウス)はtests/char-devices.jsに1本化
// (イシュー#502のplaywright.visual.config.jsと二重管理していたDRY違反を②指摘で解消。2026-11-03)。
const CHAR_TEST_MATCH = /tests[\\/]e2e[\\/]char[\\/].*\.spec\.js$/;
const charProjects = CHAR_DEVICES.map(({ name, width, height, touch }) => ({
    name,
    testMatch: CHAR_TEST_MATCH,
    use: {
        browserName: 'chromium',
        viewport: { width, height },
        ...(touch ? { hasTouch: true, isMobile: true } : {})
    }
}));

export default defineConfig({
    testDir: 'tests/e2e',
    timeout: 60_000,
    // CI では github reporter で check-run の annotation に失敗テストを出す
    // (未認証の公開APIでも読める、イシュー#349)。list は人間向けの進捗表示用に残す。
    // json は自前の annotation 補完 (scripts/ci-annotate-failures.mjs) の入力。
    reporter: process.env.CI
        ? [['github'], ['list'], ['json', { outputFile: 'test-results/e2e.json' }]]
        : 'list',
    // 開発サーバー。ローカルで既に :8000 が立っていればそれを使う
    webServer: {
        command: `python3 -m http.server ${PORT}`,
        port: Number(PORT),
        reuseExistingServer: true
    },
    use: {
        // サブパス付きで流す場合はここを末尾'/'付きにすること(例: 'https://example.com/sub/')。
        // page.goto()側は先頭'/'なしの相対パス('index.html'等)に統一している(イシュー#396/#399)。
        // PLAYWRIGHT_BASE_URL で上書き可(未指定時はPORT/既定の8000から組み立て・イシュー#399/#413)。
        baseURL: process.env.PLAYWRIGHT_BASE_URL || `http://localhost:${PORT}`,
        // Service Worker をブロック。index.html は controllerchange で location.reload() するため、
        // SW 初回制御の発火タイミング次第でテストが「navigation で context 破棄」になる (フレーク源)。
        // E2E はアプリのロジック検証が目的で SW キャッシュは不要なので一律ブロックして決定化する。
        serviceWorkers: 'block'
    },
    projects: [
        { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: CHAR_TEST_MATCH },
        ...extraProjects,
        ...gateWebkitProjects,
        ...charProjects
    ]
});
