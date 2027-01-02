// 監査で巡回する全画面の一覧 (docs/audit/machine-checks.md §1)。データだけを持つ (開き方は open.js)。
//   surfaces  対応する S.define の ID (js/bookshelf.js _defineSurfaces)
//   std1      対応する docs/ui-standards/ops-table.md の表の行 (「面」の列の先頭の文字)
//   scope     その面の中だけを測る (ポップオーバー・メニュー・バナー・シート・本の詳細の欄など、背後に元の画面が残る面)。
//             背後の画面の崩れは、背後の画面の行で数える (同じ崩れを面の数だけ数えない)
// S.define の全 ID と期待の表の全行が、ここか EXCLUDED のどちらかに載っていることを
// tests/unit/audit-screens-coverage.test.js が確かめる。
export const SCREENS = [
    { id: 'home', title: 'ホーム', group: 'main' },
    { id: 'home-empty', title: '蔵書0のホーム（初回の案内）', group: 'empty' },
    { id: 'home-empty-phone', title: '蔵書0のホーム（iPhone のブラウザ）', group: 'empty' },
    { id: 'home-edit', title: 'ホームの編集', group: 'main', surfaces: ['dashboard-edit'] },
    { id: 'home-menu', scope: true, title: 'ホームの見出し横の「…」メニュー', group: 'main', std1: ['ホームの見出し横の「…」メニュー'] },
    { id: 'widget-op-menu', scope: true, title: 'ウィジェットのカードの「…」メニュー', group: 'main', std1: ['ウィジェットのカードの「…」メニュー'] },
    { id: 'widget-picker', scope: true, title: 'ウィジェットピッカー', group: 'main', std1: ['ウィジェットピッカー'] },
    { id: 'shelf', title: '本棚の一覧', group: 'main' },
    { id: 'shelf-empty', title: '空の本棚', group: 'empty' },
    { id: 'shelf-own-empty', scope: true, title: '自分で作った0冊の本棚', group: 'main' }, // #1129
    { id: 'shelf-more-menu', scope: true, title: '本棚の画面の右上の「…」メニュー', group: 'main', std1: ['本棚の画面の右上の「…」メニュー'] }, // #1129
    { id: 'shelf-tree-menu', scope: true, title: '本棚ツリーの「…」メニュー', group: 'main', std1: ['本棚ツリーの「…」メニュー'] },
    { id: 'sidebar-add-menu', scope: true, title: '見出し「本棚」の「＋」のメニュー', group: 'main', std1: ['見出し「本棚」の「＋」のメニュー'] },
    { id: 'popover-filter', scope: true, title: 'フィルターのポップオーバー', group: 'main', std1: ['ヘッダーのポップオーバー'] },
    { id: 'popover-display', scope: true, title: '表示のポップオーバー', group: 'main', std1: ['ヘッダーのポップオーバー'] },
    { id: 'popover-search', scope: true, title: '検索のポップオーバー', group: 'main', std1: ['ヘッダーのポップオーバー'] },
    { id: 'shelf-cond', scope: true, title: '効いている条件の帯', group: 'main' }, // #1127
    { id: 'bulk-bar', scope: true, title: '本を選択している時の帯', group: 'main', surfaces: ['bulk-bar'], std1: ['本を選択している時の帯'] },
    { id: 'bulk-shelf-popover', scope: true, title: '［本棚に追加］の小窓', group: 'main', std1: ['［本棚に追加］の小窓'] },
    { id: 'book-detail', scope: true, title: '本の詳細（PCは右ペイン・スマホはシート）', group: 'main', std1: ['本詳細シート'] },
    { id: 'bd-section-menu', scope: true, title: '本の詳細の節のつまみのメニュー', group: 'main', std1: ['本の詳細の節のつまみのメニュー'] }, // #1212
    { id: 'book-memo', title: '読書ノートエディタ', group: 'memo', surfaces: ['book-memo-modal'], std1: ['読書ノートエディタ'] },
    { id: 'book-memo-more-menu', scope: true, title: '読書ノートの「…」メニュー', group: 'memo', surfaces: ['book-memo-more-menu'], std1: ['読書ノートの「…」メニュー'] },
    { id: 'mde-heading-menu', scope: true, title: '見出しボタンの3択メニュー', group: 'memo', surfaces: ['mde-heading-menu'], std1: ['書式ツールバーの見出しボタンの3択メニュー'] },
    { id: 'mde-table-menu', scope: true, title: '表ボタンの行と列の欄', group: 'memo', surfaces: ['mde-table-menu'], std1: ['書式ツールバーの表ボタンの行と列の欄'] },
    { id: 'drawer', scope: true, title: '左ナビのドロワー', group: 'main', surfaces: ['drawer'], std1: ['ドロワー'] },
    { id: 'command-palette', title: 'コマンドパレット', group: 'main', surfaces: ['command-palette'], std1: ['コマンドパレット'] },
    { id: 'settings', title: '設定の一覧', group: 'settings', surfaces: ['settings-modal'], std1: ['設定モーダル'] },
    { id: 'settings-cat', title: '設定の各節', group: 'settings', surfaces: ['settings-cat'], std1: ['設定モーダル'] },
    { id: 'plugins-page', title: 'プラグインの専用ページ', group: 'settings', surfaces: ['plugins-page'], std1: ['プラグインの専用ページ'] },
    { id: 'plugin-settings', title: 'プラグイン1件のページ', group: 'settings', surfaces: ['plugin-page'], std1: ['プラグイン1件のページ'] },
    { id: 'import', title: '本を取り込むページ', group: 'manage', surfaces: ['import-modal'], std1: ['本を取り込むページ'] },
    { id: 'add-book', title: '本を手動で追加', group: 'manage', surfaces: ['add-book-modal'], std1: ['手動追加モーダル'] },
    { id: 'exclusions', title: '除外した本', group: 'manage', surfaces: ['exclusions-modal'], std1: ['除外一覧モーダル'] },
    { id: 'shortcut-help', title: 'キーボードショートカットの一覧', group: 'manage', surfaces: ['shortcut-help-modal'], std1: ['キーボードショートカットの一覧'] },
    { id: 'shelves-manage', title: '本棚管理', group: 'shelves', surfaces: ['shelves-page'], std1: ['本棚管理のページ'] },
    { id: 'shelf-form', title: '本棚管理の編集の欄', group: 'shelves', surfaces: ['shelves-page'], std1: ['本棚管理のページ'] },
    { id: 'icon-picker', title: 'アイコンピッカー', group: 'shelves', surfaces: ['icon-picker-modal'], std1: ['アイコンピッカー'] },
    { id: 'descendants-pick', title: '子孫選択', group: 'shelves', surfaces: ['descendants-pick-modal'], std1: ['子孫選択モーダル'] },
    { id: 'publish-list', title: '記事の一覧', group: 'publish', surfaces: ['publish-pages-modal'], std1: ['公開記事モーダル'] },
    { id: 'publish-list-filled', title: '記事の一覧（記事あり）', group: 'publish', surfaces: ['publish-pages-modal'], std1: ['公開記事モーダル'] },
    { id: 'art-list-sheet', scope: true, title: '記事の一覧の並び順と絞り込み', group: 'publish', surfaces: ['art-list-sheet'], std1: ['公開記事モーダル'] },
    { id: 'art-ad-sheet', scope: true, title: '広告の1枚（仕上げとpush）', group: 'publish', surfaces: ['art-ad-sheet'], std1: ['広告 (「仕上げとpush」'] },
    { id: 'art-target-sheet', scope: true, title: '送り先の設定', group: 'publish', surfaces: ['art-target-sheet'], std1: ['送り先の設定'] },
    { id: 'art-bulk-bar', scope: true, title: '記事を選択している時の帯', group: 'publish', surfaces: ['art-bulk-bar'], std1: ['記事を選択している時の帯'] },
    // #1065: 開いたらすぐ書ける (閲覧の状態は無い)＝2つの段は同じ1つの画面
    { id: 'art-edit', title: '記事エディタ', group: 'publish', surfaces: ['art-viewing', 'art-edit-mode'], std1: ['記事エディタの多段'] },
    { id: 'art-fs', title: 'ブロックの全画面・PCの文章ブロック右ペイン', group: 'publish', surfaces: ['art-fs'], std1: ['記事エディタのブロック全画面'] },
    { id: 'art-fs-shelf', title: '本棚ブロックの全画面（1冊の行・つまみ）', group: 'publish', surfaces: ['art-fs'], std1: ['記事エディタのブロック全画面', '本棚ブロックの1冊の行のつまみ'] }, // #1163
    { id: 'art-fs-undo', scope: true, title: '本棚ブロックの［元に戻す］の知らせ', group: 'publish', std1: ['本棚ブロックの［元に戻す］の知らせ'] }, // #1163
    { id: 'art-item-menu', scope: true, title: '本棚ブロックの1冊の行の「…」メニュー', group: 'publish', std1: ['本棚ブロックの1冊の行の「…」メニュー'] }, // #1163
    { id: 'art-add-sheet', scope: true, title: 'ブロックを足すシート', group: 'publish', surfaces: ['art-add-sheet'], std1: ['記事エディタの多段'] },
    { id: 'art-blk-menu', scope: true, title: 'ブロックのメニュー', group: 'publish', surfaces: ['art-blk-menu'], std1: ['記事エディタの多段'] },
    { id: 'art-look-sheet', scope: true, title: '見た目のシート', group: 'publish', surfaces: ['art-look-sheet'], std1: ['記事エディタの多段'] },
    { id: 'art-tag-sheet', scope: true, title: 'タグを選ぶ画面', group: 'publish', surfaces: ['art-tag-sheet'], std1: ['記事エディタの多段'] }, // #784 step3
    { id: 'art-drawer', scope: true, title: '引き出し', group: 'publish', surfaces: ['art-sheet'], std1: ['記事エディタの多段'] },
    { id: 'art-drawer-shelf-popover', scope: true, title: '引き出しの本棚えらび', group: 'publish' },
    { id: 'art-more-menu', scope: true, title: '記事の ⋯ メニュー', group: 'publish', surfaces: ['art-more-menu'], std1: ['記事エディタの ⋯ メニュー'] },
    { id: 'art-publish', title: '公開パネル', group: 'publish', surfaces: ['art-publish-modal'], std1: ['仕上げとpush'] },
    { id: 'art-preview', title: '公開プレビュー（中の公開記事ページを含む）', group: 'publish', surfaces: ['pp-preview-modal'], std1: ['公開プレビューモーダル'] },
    { id: 'report', title: '記事の通報', group: 'dialogs', surfaces: ['report-modal'], std1: ['記事の通報ダイアログ'] },
    { id: 'confirm', title: '確認ダイアログ（2択）', group: 'dialogs', std1: ['confirmDialog'] },
    { id: 'sync-conflict', title: '衝突の選択ダイアログ（書き込み時）', group: 'dialogs', std1: ['衝突の選択ダイアログ'] },
    { id: 'usage-alert', scope: true, title: '容量アラートバナー', group: 'dialogs', std1: ['容量アラートバナー'] },
];

// 巡回の対象外 (理由つき)
export const EXCLUDED = [
    { name: 'プラグインの面', std1: ['プラグインの面'], reason: '中身はプラグインごとに違う。標準プラグインがこの面を使う場合は SCREENS へ移す' },
    { name: 'プラグインの Markdown の面', surfaces: ['md-face'], reason: 'イシュー#990 で足した、プラグインが api.openMarkdownEditor で開く全画面の面 (読書ノートと同じ骨)。巡回への投入はピン留めメモがこの面を使う step3 で決める。完了・Esc・onDone が false の時・キーボードの座標は tests/e2e/md-face-990.spec.js' },
    { name: '読込時の衝突ダイアログ (3択)', reason: '書き込み時 (sync-conflict) と同じ定義 (js/bookshelf.js CONFLICT_DIALOG) から出る (イシュー#635・docs/ui-standards/ops-table.md は「衝突の選択ダイアログ」の1行)。保存先とこの端末の両方が変わった時だけ出る。再現に保存先の模擬と未接続が要るため、巡回には未投入。動きと既定のボタンは tests/e2e/sync-offline-reconnect.spec.js で見る (イシュー#602)' },
    { name: '読書ノートの保存の衝突ダイアログ (3択)', reason: '書き込み時 (sync-conflict) と同じ定義 (js/bookshelf.js CONFLICT_DIALOG) から出る (docs/ui-standards/ops-table.md は「衝突の選択ダイアログ」の1行)。開いている読書ノートを別の端末が変えた時だけ出る。再現に保存先の模擬が要るため、巡回には未投入。動きと座標は tests/e2e/book-memo-two-device-1157.spec.js で見る (イシュー#1157)' },
    {
        name: 'ウィジェットの設定の面',
        std1: ['ウィジェットの設定の面'],
        reason: 'イシュー#911 で足した面 (S.define を持たない popover・カードの「…」の「設定」から開く)。巡回への投入は未 (07 の残り)。Esc・枠外・キーで開く・置き場の座標は tests/e2e/widget-settings-911.spec.js',
    },
    {
        name: 'ホームの並びを変える時の知らせ (移動先の案内・［元に戻す］)',
        std1: ['ホームの「移動先を押してください。」の知らせ', 'ホームの［元に戻す］の知らせ'],
        reason: 'イシュー#1205 で足した知らせ (トーストの部品)。ホームの部品を動かす途中と直後だけ出る。Esc・やめる・消える時は tests/e2e/home-move-1205.spec.js と home-undo-1205.spec.js が見る'
    },
    {
        name: '本と本棚の［元に戻す］の知らせ',
        std1: ['本と本棚の［元に戻す］の知らせ'],
        reason: 'イシュー#1215・#1220 で足した知らせ (トーストの部品)。本棚から外す・除外 (1冊とまとめて)・読了日・★・本棚の削除の直後だけ出る。出る時・出ない時・戻る中身は tests/e2e/book-undo-1215.spec.js・shelf-undo-1220.spec.js が見る'
    },
    { name: 'トースト', reason: '数秒で消える表示。文言は抽出 (scripts/extract-ui-strings.mjs) で見る' },
    {
        name: 'プラグインの一覧 (plugins-modal)',
        surfaces: ['plugins-modal'],
        reason: 'S.define の登録だけが残っていて、開く対象が無い。index.html に要素が無く、開く処理も js に無い (js/screens/settings.js の「プラグイン管理 UI」のコメント: showPluginsModal・closePluginsModal は削除済み)',
    },
    {
        name: '読書ノートのテンプレートの一覧 (book-memo-tpl-modal)',
        surfaces: ['book-memo-tpl-modal'],
        std1: ['読書ノートのテンプレートの一覧'],
        reason: 'イシュー#819 で足した面。出すには保存先から読み込んだ memo-templates (0.4.0) が要り、巡回 (保存先なしの起動) では出ない。Esc・枠外で自分だけ閉じる打鍵は tests/e2e/memo-template-819.spec.js の「標準操作」',
    },
    {
        name: '読書ノートのテンプレートの管理 (book-memo-tpl-page)',
        surfaces: ['book-memo-tpl-page'],
        std1: ['読書ノートのテンプレートの管理'],
        reason: 'イシュー#819 step6 で足した全画面の面。中身は登録したプラグインの registerSettings で、memo-templates (0.4.0) を保存先から読み込まないと出ない (巡回は保存先なしの起動)。← 戻る・Esc の打鍵は tests/e2e/memo-template-819.spec.js の「管理の面」',
    },
];
