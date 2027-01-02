# 監査の機械検査の決まり（門(c)・イシュー#585）

公開前品質の門(c)「監査の門」のうち、機械が判定する5つの検査の決まりを書く。
検査は、文言の表記（`lint:copy`）、用語表（`lint:terms`）、ボタン名の揺れ（`audit:buttons`）、名前の無い部品（`audit:a11y-names`）、表示崩れ（`audit:layout`）の5つ。

- 決まりは、検出結果を見る前にここへ書く。結果を見てから決まりを変える時は、変えた理由と変える前後の件数を commit 本文に書く。
- 検査は「今の件数を上限にして、増えたら落とす」。0件にするのは後続の「監査の一覧」イシュー。
- 色・コントラスト・操作の挙動は、この検査の範囲に入れない（門(a)(b)の範囲）。

## 1. 全画面の一覧

### 1-1. 正本と網羅の確かめ方

- 一覧の正本は `tests/audit/screens.js`。1件は、画面ID・開き方・当てる幅・対応する面（下の2つ）を持つ。
- 網羅は機械で確かめる。次の2つの全件が、一覧の「対応する面」か、一覧の末尾の「対象外（理由つき）」のどちらかに載っていること。載っていないものが1つでもあれば検査が落ちる。
  1. `js/bookshelf.js` の `_defineSurfaces` にある `S.define` の全ID（今は39）
  2. `docs/ui-standards/ops-table.md` の表の全行（今は39。「面」の列の文字で突き合わせる）
- `index.html` にあるのに上の2つのどちらにも無い面は、一覧に手で載せる（今は `bulk-shelf-popover`・`art-drawer-shelf-popover`）。
- 片方にしか無い面（今は `dashboard-edit` が `S.define` にだけある）は、検査の結果に名前を出す。落とさない。
- 開き方の正本は `tests/audit/open.js` と `open-*.js`。次の順で最初に使えるもので書く。①利用者の操作（クリック・タップ・キー）②`tests/e2e/helpers/` の関数 ③公開の窓口（`window.bookshelf.` の、先頭に `_` の無いメソッド）。
- 起動した時の環境でしか出ない画面（蔵書0のホームの iPhone の形）は、その環境で起動する（スマホの UA）。
- spec と一覧に `bookshelf._`・`app._` を直接書かない（`lint:internal-refs` の対象に `tests/audit` を足し、上限82のまま保つ）。

### 1-2. 画面（初版）

| 画面ID | 画面 | S.define のID | 期待の表の行 | 幅 |
|---|---|---|---|---|
| home | ホーム | — | — | 全部 |
| home-empty | 蔵書0のホーム（初回の案内） | — | — | 全部 |
| home-empty-phone | 蔵書0のホーム（iPhone のブラウザ） | — | — | タッチの端末（スマホの UA で起動） |
| home-edit | ホームの編集 | dashboard-edit | — | 全部 |
| widget-picker | ウィジェットピッカー | — | ウィジェットピッカー | 全部 |
| shelf | 本棚の一覧 | — | — | 全部 |
| shelf-empty | 空の本棚 | — | — | 全部 |
| shelf-own-empty | 自分で作った0冊の本棚（本棚の画面の中だけを測る） | — | — | 全部 |
| shelf-more-menu | 本棚の画面の右上の「…」メニュー | — | 本棚の画面の右上の「…」メニュー | 全部 |
| shelf-tree-menu | 本棚ツリーの「…」メニュー | — | 本棚ツリーの「…」メニュー | 全部 |
| sidebar-add-menu | 見出し「本棚」の「＋」のメニュー | — | 見出し「本棚」の「＋」のメニュー | 全部 |
| popover-filter / popover-display / popover-search | ヘッダーのポップオーバー3種 | — | ヘッダーのポップオーバー 3 種 | 全部 |
| shelf-cond | 効いている条件の帯（その帯の中だけを測る） | — | — | 全部 |
| bulk-bar | 本を選択している時の帯（その帯の中だけを測る） | bulk-bar | 本を選択している時の帯 | 全部 |
| bulk-shelf-popover | ［本棚に追加］の小窓 | — | ［本棚に追加］の小窓 | 全部 |
| book-detail | 本の詳細（PCは右ペイン・スマホはシート） | — | 本詳細シート (SP) | 全部 |
| bd-section-menu | 本の詳細の節のつまみのメニュー（そのメニューの中だけを測る） | — | 本の詳細の節のつまみのメニュー | 全部 |
| book-memo | 長文メモエディタ | book-memo-modal | 長文メモエディタ | 全部 |
| mde-heading-menu | 見出しボタンの3択メニュー | mde-heading-menu | 書式ツールバーの見出しボタンの3択メニュー | 全部 |
| drawer | 左ナビのドロワー | drawer | ドロワー (SP 左ナビ) | 出る幅だけ |
| command-palette | コマンドパレット | command-palette | コマンドパレット (⌘K) | 全部 |
| settings | 設定の一覧 | settings-modal | 設定モーダル | 全部 |
| settings-cat | 設定の各節（画面に出ている節を全部） | settings-cat | 設定モーダル | 全部 |
| plugin-settings | プラグイン1件のページ | plugin-page | プラグイン1件のページ | 全部 |
| import | 本を取り込むページ（最初の表示と、折りたたみを全部開いた状態、本を選ぶ所） | import-modal | 本を取り込むページ | 全部 |
| add-book | 本を手動で追加 | add-book-modal | 手動追加モーダル | 全部 |
| exclusions | 除外した本 | exclusions-modal | 除外一覧モーダル | 全部 |
| shelves-manage | 本棚管理（一覧だけ） | shelves-page | 本棚管理のページ | 全部 |
| shelf-form | 本棚管理の編集の欄（本棚を1つ足して、その欄を開いた状態） | shelves-page | 本棚管理のページ | 全部 |
| icon-picker | アイコンピッカー | icon-picker-modal | アイコンピッカー | 全部 |
| descendants-pick | 子孫選択 | descendants-pick-modal | 子孫選択モーダル | 全部 |
| publish-list | 記事の一覧 | publish-pages-modal | 公開記事モーダル (一覧＋エディタ) | 全部 |
| publish-list-filled | 記事の一覧（記事あり・格子のカードと道具の段） | publish-pages-modal | 公開記事モーダル (一覧＋エディタ) | 全部 |
| art-list-sheet | 記事の一覧の並び順と絞り込み（その面の中だけを測る） | art-list-sheet | 公開記事モーダル (一覧＋エディタ) | 全部 |
| art-bulk-bar | 記事を選択している時の帯（その面の中だけを測る） | art-bulk-bar | 記事を選択している時の帯 | 全部 |
| art-edit | 記事エディタ（開いたらすぐ書ける・閲覧の状態は無い） | art-viewing・art-edit-mode | 記事エディタの多段 | 全部 |
| art-fs | ブロックの全画面・PCの文章ブロック右ペイン | art-fs | 記事エディタのブロック全画面 / PCの文章ブロック右ペイン | 全部 |
| art-add-sheet | ブロックを足すシート | art-add-sheet | 記事エディタの多段 | 全部 |
| art-blk-menu | ブロックのメニュー | art-blk-menu | 記事エディタの多段 | 全部 |
| art-look-sheet | 見た目のシート | art-look-sheet | 記事エディタの多段 | 全部 |
| art-drawer | 引き出し | art-sheet | 記事エディタの多段 | 全部 |
| art-drawer-shelf-popover | 引き出しの本棚えらび | — | — | 全部 |
| art-more-menu | 記事の ⋯ メニュー | art-more-menu | 記事エディタの ⋯ メニュー | 全部 |
| art-publish | 公開パネル | art-publish-modal | 公開パネル | 全部 |
| art-preview | 公開プレビュー（中の公開記事ページを含む） | pp-preview-modal | 公開プレビューモーダル | 全部 |
| report | 記事の通報 | report-modal | 記事の通報ダイアログ | 全部 |
| confirm | 確認ダイアログ（2択） | — | confirmDialog (2択) | 全部 |
| sync-conflict | 同期衝突ダイアログ（3択） | — | 同期衝突ダイアログ (3択) | 全部 |
| usage-alert | 容量アラートバナー | — | 容量アラートバナー | 全部 |

対象外（理由つき）

| 面 | 理由 |
|---|---|
| プラグインの面（`api.ui.openOverlay`・期待の表の行「プラグインの面」） | 中身はプラグインごとに違う。標準プラグインがこの面を使う場合は一覧へ移す |
| トースト | 数秒で消える表示。文言は抽出（§7）で見る |
| プラグインの一覧（`plugins-modal`） | `S.define` の登録だけが残っていて、開く対象が無い。`index.html` に要素が無く、開く処理も js に無い |

開き方（既存の spec が使っている入口。表に無い画面は①利用者の操作で書く）

| 画面ID | 開き方 |
|---|---|
| home | 起動する |
| home-empty・home-empty-phone・shelf-empty | 本が0冊のデータで起動する |
| home-edit | `#dashboard-edit-toggle` を押す |
| shelf | 左ナビの本棚を押す（左ナビが畳まれている幅は、先にドロワーを開く） |
| book-detail | 本棚の一覧で本を押す |
| bd-section-menu | 本の詳細で［本の情報を編集］→ 1つ目の節のつまみを押す |
| shelf-cond | 本棚の一覧で検索に「の」を打ち、絞り込みで評価の「未評価」と「4」を押して、両方の面を閉じる |
| bulk-bar | 本棚の一覧で `#toggle-select-mode`（選択）を押す |
| book-memo | `openBookMemoInAppEditor`（helpers/book-memo.js） |
| drawer | `openDrawer`（helpers/nav.js） |
| command-palette | `openCommandPalette`（helpers/nav.js） |
| settings・settings-cat-* | `openSettingsByClick`（helpers/settings.js。節は第2引数） |
| plugin-settings | `openPluginSettingsByClick`（helpers/settings.js） |
| import-* | `showImportModal()` |
| add-book | `showAddBookModal()` |
| exclusions | `showExclusionsModal()` |
| shelves-manage | `showBookshelfManager()` |
| shelf-form | `#add-bookshelf` を押す。または `showBookshelfForm()` |
| icon-picker | 本棚管理の編集の欄のアイコンのボタンを押す。または `openIconPicker()` |
| publish-list | `openPublishPagesModal()`（記事0件） |
| publish-list-filled | 記事の見本を保存先に入れて `openPublishPagesModal()`。見張りの範囲のカードの絵が出そろうまで待つ |
| art-list-sheet | 記事のある一覧で `#art-list-sort-btn`（並び順と絞り込み）を押す |
| art-bulk-bar | 記事のある一覧で `#art-list-select`（選択）を押す |
| art-edit | 記事の一覧で `#art-new` を押す |
| art-drawer | `addBlock(page, 'shelf', 'first')`・`openArtSheet`（helpers/art-editor.js） |
| art-blk-menu・art-fs | `editArtBlockViaMenu`（helpers/art-editor.js） |
| art-look-sheet | `#art-look-btn`（幅によっては `#art-bar-look`）を押す |
| art-more-menu | `#art-more-btn` を押す |
| art-publish | `#art-publish-header`（幅によっては `#art-bar-publish`）を押す |
| art-preview | `openArtPreview`（helpers/art-editor.js） |
| report | `openReportModal()` |
| confirm | `confirmOpenSettingsForTest`（helpers/settings.js） |
| sync-conflict | `showConflictDialogForTest`（helpers/sync.js） |
| usage-alert | `renderUsageAlertForTest`（helpers/settings.js） |

- 幅で出ない画面（例：ドロワー）は、その幅では飛ばす。どの幅で出るかは `screens.js` に書く。飛ばした組合せは結果に件数を出す。
- 続けて開く画面は、開き方の `after`（前の画面ID）でつなぐ。末端の画面ごとに先頭からの列を作り、1つの列を1回の起動で順に開いて検査する。1つの列の失敗は、別の列に残らない。
- art-edit：900px超は引き出しを出さない（#770・artSix）。引き出しの中の検出は art-drawer の行で数える。
- 900px以下は、閉じた引き出しのシートが画面の下の外に残り、art-edit・art-fs の行でも数えられる（#793 で確認。art-fs は同じ作りの見込み）。

## 2. データ3種

| 名前 | 中身 | 作り方 |
|---|---|---|
| 標準 | 本5冊・本棚1つ | `tests/fixtures/fixture-userdata.json`・`fixture-library.json`（visual と同じ） |
| 多数 | 本780冊・本棚12 | `tests/perf/fixtures/gen-scale.mjs` の `genScale({ shelves: 12, perShelf: 130 })` |
| 長い名前 | 本5冊・本棚3つ（2段の入れ子）。本の題は全角120字、著者は10人、本棚名は全角40字、短文メモは全角300字。題の1つは空白の無い英数40字を含む | `tests/audit/app.js` が標準のデータから作る（本と本棚の ID は標準と同じ） |

- 記事の見本（`tests/audit/app.js` の `sampleArticles`）：標準は8件（未公開・公開中・公開の後に変えた・中身が空・別の版の組・本ブロック・タグ2個）。多数は60件（5件に1件が公開中）。長い名前は標準と同じ並びで、題は全角80字、タグは全角20字×3個。記事のある一覧（`publish-list-filled`）とその上に開く画面で使う。記事0件の一覧（`publish-list`）は今までどおり見本を入れない。
- 本が0冊のデータも持つ。初回の案内と空の本棚の画面だけで使う。
- 開き方は、本と本棚の ID を直に書かず、データが渡す ID（`ctx.anchors`）を使う。どのデータでも同じ開き方で開けるようにするため。
- 記事の題（全角80字）とユーザー名（入力欄の上限いっぱい）は、その入力がある画面の開き方で入れる。
- 外部への通信は全部止める（`tests/e2e/helpers/test-base.js` の経路。表紙は固定の画像に差し替える）。
- 絵文字はデータに入れない（絵文字のフォントは環境で違う）。
- 多数のデータで1画面の検査が10秒を超える時は、本を300冊へ減らし、実測値と理由を結果に書く。

## 3. 巡回の組合せ

| 検査 | 画面 | 幅 | データ | テーマ |
|---|---|---|---|---|
| 表示崩れ | 全画面 | 6幅 | 3種 | ライト |
| 名前の無い部品 | 全画面 | 6幅 | 標準 | ライトとダーク |
| ボタン名の揺れ | 全画面 | 6幅 | 標準 | ライト |

- 6幅は `tests/char-devices.js` の `CHAR_DEVICES`（390・768・820・1024・1440・1920）を import して使う。390〜1024 はタッチ、1440・1920 はマウス。
- ダークは標準プラグイン `dark-theme` を有効にした状態（`body.plugin-dark`）。
- 同じ訪問で複数の検出器を流してよい（結果は同じ）。
- 上の表を満たす起動の組合せは4つ：標準/ライト・標準/ダーク・多数/ライト・長い名前/ライト。試す時は環境変数 `AUDIT_RUNS` で絞れる（例 `AUDIT_RUNS=standard/light`）。
- その面の中だけを測る画面がある（`screens.js` の `scope`）：ポップオーバー・メニュー・バナー・シート・本の詳細の欄など、背後に元の画面が残る面。背後の画面の崩れは、背後の画面の行で数える（同じ崩れを面の数だけ数えない）。この画面では横スクロールは測らない。
- 1回の訪問で、その組合せに当たる検査の検出器をまとめて流す（`tests/audit/all.spec.js`・`npm run audit`）。
- 中に段がある画面（設定の節・取込の折りたたみ）は、段を1つ開くたびに検査する。設定の節は、画面に出ている節を全部回す（運営者だけに出る節は、出ていなければ回さない）。
- 設定は `playwright.audit.config.js`（`playwright.config.js` は変えない）。実行には `PORT` と `PLAYWRIGHT_BASE_URL` を必ず付ける。

## 4. 環境をそろえる手当て

検出の件数が、実行する機械で変わらないようにする。

- フォント：起動関数が、ページと同一オリジンの iframe の全部に `font-family: "Noto Sans CJK JP" !important` を入れる。アイコン用のフォントを使う要素には入れない。CI は `fonts-noto-cjk` を入れる。
- 検査の最初に、本文の文字が実際に Noto Sans CJK JP で描かれたことを確かめる（Chromium の `CSS.getPlatformFontsForNode`）。違う時は、件数を比べずに「フォントが違う」で落とす。
- 時刻は固定する（`page.clock`）。アニメーションと遷移は止める。`document.fonts.ready` を待ってから測る。
- 基準値は1つ。環境ごとに分けない。

## 5. 判定の決まり

### 5-1. 件数の数え方（共通）

- 要素の識別子：一番近い「id を持つ祖先」から対象までを、タグ名と最初のクラス名でつないだもの。数字の並びと ASIN は `*` に置き換える。何番目の子かは入れない（一覧の780枚のカードは1つの識別子になる）。
- 1件の単位は下の表。同じ単位の中で、データやテーマだけが違うものは1件にまとめる。

| 検査 | 1件の単位 |
|---|---|
| 用語表 | 文言の場所（ファイル:行）× 使わない語 |
| ボタン名の揺れ | 操作キーごとの（名前の種類の数 − 1）の合計 |
| 名前の無い部品 | 種類 × 画面ID × 要素の識別子 |
| 表示崩れ | 種類 × 画面ID × 要素の識別子 × 幅 |

### 5-2. 用語表（`lint:terms`）

- 正本は `docs/ui-terms.json`。`docs/ui-standards/terms-table.md` は人が読むための写し（`npm run terms:table` で作る・手で直さない）で、「正」「使わない」の列が JSON と食い違ったら `lint:terms` が落ちる。
- JSON の形：

```json
{
  "terms": [
    { "id": "hub", "preferred": ["Asayake ハブ", "ハブ"],
      "avoid": [{ "pattern": "Hub", "notInside": ["GitHub"] }, { "pattern": "hub", "notInside": ["GitHub", "github"] }],
      "note": "初出はフル、以後「ハブ」可" }
  ],
  "jargon": [
    { "id": "json", "avoid": ["JSON"], "allowTexts": ["JSONで書き出す"], "note": "ファイル形式の明示が要る場面は可" }
  ]
}
```

- 照合は部分一致で、大文字と小文字を区別する。
- `notInside`：その語を含む別の語の中に出た時は当てない（「Hub」を「GitHub」に、「拡張」を「拡張子」に当てない）。
- URL・メールアドレス・〈値〉の中は当てない。
- `jargon`（ブックマークレット・リレー・JSON・CSRF・ETag）は、`allowTexts` に載せた文言だけ許す。載せる時は理由を `note` に書く。
- 種類は `table`（用語表の行）と `jargon`（専門用語）の2つ。
- 合否に入れるのは、抽出の kind が app・public・error・ogp の文言。legal は件数と一覧を出すだけで、合否に入れない。

- 旧語の語ごとの上限（ADR-238・イシュー#1006）：`ui-terms.json` の avoid に `"old"` の付いた語（Asayake ハブ・公開ハブ・ハブ）は、文言ごとに語を1件として **legal も合わせて** 数え、`tests/audit/baseline.json` の `terms.old.<語>` を超えたら落とす（`terms.old` が無い時は見ない）。群ごとに直したら上限を下げ、最後に0にする。残す字（運営宛ての件名「bookshelf ハブ」）は `allowExact` に置く＝除外の表の正本。

### 5-3. 文言の表記（`lint:copy`）

- 今と同じ textlint（`.textlintrc.json`）を、広げた抽出（§7）に流す。
- 合否に入れる kind と legal の扱いは、用語表と同じ。
- 文言の型（`scripts/check-ui-style.mjs`・イシュー#948）：規則の正本 `docs/ui-copy-rules.json` を抽出（§7）の `ui-strings.json` に当て、legal を除き同じ字を1件として規則ごとに数える。件数が `tests/audit/baseline.json` の `copy.style.<id>` を超えたら落とす（決まりは `docs/ui-standards/CP.md` の CP-03〜CP-07）。

### 5-4. ボタン名の揺れ（`audit:buttons`）

- 集めるもの：見えている `button`・`[role=button]`・`a.btn`・`input[type=button|submit]`。名前は、aria-label、中の文字、title の順で最初にあるもの。前後の空白を取り、続く空白は1つにする。名前の中の、ボタンの中の文字（題など）は `{中の文字}`、かぎ括弧の中（「小説」の操作 など、行ごとの名前）は `{行の名前}` に置き換えてから比べる。名前が空のものは、この検査では数えない（§5-5 で数える）。
- 操作キーは、次の順で最初に当たったものを付ける。

| 順 | 条件 | 操作キー |
|---|---|---|
| 1 | `data-act` がある | `act:<値>` |
| 2 | 確認ダイアログの取消ボタン | `confirm:cancel` |
| 3 | `.modal-close`、または id が `-close` で終わる | `std:close` |
| 4 | id かクラスが `-back` で終わる | `std:back` |
| 5 | id が `-cancel` で終わる | `std:cancel` |
| 6 | id が `-save` で終わる | `std:save` |
| 7 | id が `-done` で終わる | `std:done` |
| 8 | id が `-delete` で終わる | `std:delete` |
| — | どれにも当たらない | 未分類 |

- 確認ダイアログの実行ボタン（`okLabel`）は、操作ごとに名前が違うのが正しいので、揺れの判定に入れない。
- `confirmDialog` の呼び出しにある `cancelLabel` は、抽出（§7）から読み、`confirm:cancel` の名前に加える（巡回で開かなかったダイアログも見るため）。
- 揺れ：1つの操作キーに名前が2種類以上あること。件数は（種類の数 − 1）の合計。
- 本棚の画面の右上の「…」の「本棚を編集」「本棚を削除」は、左の列と本棚管理の「…」の「編集」「削除」と同じ関数を呼ぶが、操作の鍵を `shelf-edit`・`shelf-delete` に分けている。名前の違いは設計書24 の K-4 の決め (同じ中に記事と本の操作が並ぶので、「本棚を」を付ける) で、揺れではない。
- 未分類のボタンは、件数と一覧を出すだけで、合否に入れない。
- 「名前が違ってよい」組の除外は、最初は空。足すのは「監査の一覧」イシューで判断が出た後で、理由を書く。

### 5-5. 名前の無い部品（`audit:a11y-names`）

- 対象：見えている `button`・`[role=button]`・`a[href]`・`input`（hidden 以外）・`select`・`textarea`・`img`・`[role=img]`・`summary`・`iframe`。`aria-hidden` か `inert` の祖先を持つ要素は対象外（背後の面は、その面を開いた時に数える）。
- 自前の判定。次のどれかに空白以外の文字があれば「名前あり」。
  - `aria-labelledby` の参照先、`aria-label`
  - 入力：対応する `label`
  - 画像：`alt`
  - ボタン・リンク：中の文字（中の画像の `alt` を含む）
  - `title`、`input[type=button|submit]` の `value`
- 画像は、`alt` 属性そのものが無い時に検出する。`alt=""` は飾りとして扱い、検出しない。ただし、その画像だけが中身のボタン・リンクに名前が無ければ、ボタン・リンクを検出する。
- 入力が `placeholder` しか持たない時は、別の種類（`inputPlaceholderOnly`）で検出する。
- axe は、名前に関するルールだけを流す：`button-name`・`link-name`・`image-alt`・`input-image-alt`・`input-button-name`・`label`・`select-name`・`aria-command-name`・`aria-input-field-name`・`aria-toggle-field-name`・`role-img-alt`・`svg-img-alt`・`summary-name`・`frame-title`。
- 種類は、自前が `button`・`link`・`image`・`input`・`inputPlaceholderOnly`・`select`・`other`、axe が `axe`（ルールID × 要素の識別子）。
- axe は、新しいページを開かない形（`setLegacyMode`）で流す。既定の形は白紙のページを開いて iframe の結果をまとめるが、公開プレビューを開いた状態ではそのページが開けず時間切れになるため。同じオリジンの iframe は見る。

### 5-6. 表示崩れ（`audit:layout`）

共通の決まり

- 対象：見えている要素（`checkVisibility` が真、幅と高さが0より大きい、`inert` の祖先が無い）。スクロールしないと見えない位置の要素も対象。
- `content-visibility` で描画を省かれた要素は対象外。
- 同一オリジンの iframe の中（公開プレビュー・記事のキャンバス）も同じ決まりで見る。
- 箱を持たない要素は対象外：`svg` の中の要素（アイコンの線）、`option`・`optgroup`・`br`・`wbr`・`template`、display が inline・contents の要素。
- 「親の枠」は、親の外枠（border box。`getBoundingClientRect` の矩形）で比べる。
- 親が `body` の要素は、はみ出しの対象外（横方向は `pageX` で見る）。
- 許容は1px。差が1px以下なら検出しない。

| 種類 | 検出する条件 | 対象外 |
|---|---|---|
| `clip`（文字の切れ） | 直下に文字を持つ要素で、overflow が hidden か clip の向きに、`scrollWidth − clientWidth` か `scrollHeight − clientHeight` が1pxを超える | 入力欄（中でスクロールできる）。overflow が auto・scroll の箱 |
| `overflow`（はみ出し） | 子の矩形が、親の枠の外に1pxを超えて出ている。親の overflow が visible なら見えてはみ出している、hidden・clip なら切られている | 親が auto・scroll（スクロールできる）。子の position が absolute・fixed・sticky。display が inline の要素 |
| `pageX`（横スクロール） | 文書の `scrollWidth − clientWidth` が1pxを超える（1画面×1幅で1件） | — |
| `overlap`（重なり） | 同じ親の直下の兄弟2つの矩形が、幅も高さも1pxを超えて交差している | どちらかの position が absolute・fixed・sticky。display が inline の要素 |

- 分かっている限界：position を指定した要素が親に切られている場合と、マウスを載せた時だけ出る表示は、検出できない。

除外リスト `tests/audit/layout-allowlist.json`

```json
[{ "kind": "clip", "selector": ".book-title", "screens": ["shelf"], "reason": "題は1行で省略する設計" }]
```

- 載せてよいのは、設計として意図した省略・重ねだけ。`reason` は必須。検出を減らす目的で足さない。迷うものは載せずに一覧へ残す。
- 検出が実行ごとに揺れる要素は、原因を潰せない時に限り、揺れの中身を `reason` に書いて載せる。原因を潰せたら行を消す。
- 今載せているのは、全部の画面で同じ形の省略（本のカードの題・著者・短文メモ、本棚の階層パス、左の列の木の本棚の名前、ホームのウィジェットの題とウィジェットに並ぶ本の題、公開の記事一覧の格子のカードの題）と、記事の編集の中で本を並べる行の省略（本の引き出しの著者名、本棚ブロックの全画面の題と著者名）と、1行に入らない本棚の題と説明を往復して流す字（`overflow`）と、揺れの1件だけ。ほかの省略表示は一覧に残し、意図したものかどうかは「監査の一覧」で決める。
- `clip` の除外は、その要素に `text-overflow: ellipsis` か行数の制限（line-clamp）が実際に付いている時だけ効く。付いていない要素は、除外リストにあっても検出する。
- `axis` を書いた行は、はみ出しがその向きだけの時に効く（`"x"` なら、縦にもはみ出したら検出する）。`animation` を書いた行は、その名前の動きが実際に付いている時だけ効く（検査は動きを止める CSS を入れるので、読む間だけ外す）。流れる題と説明の行は両方を書いている。
- どの要素にも当たらなかった除外の行は、警告に出す（落とさない）。

## 6. 基準値

- 巡回の spec は、検出の一覧を `test-results-audit/<検査>/raw/` に書き出す。`scripts/check-audit.mjs <検査>` がそれを数え、基準値と比べる。巡回の結果が無い時は、0件の合格にせず止める。
- 同じ画面が複数の列に出る時（本棚の一覧など）は、最初の列でだけ検出器を流す。
- 置き場は `tests/audit/baseline.json`。検査 × 種類ごとの件数の上限を持つ。

```json
{
  "copy": { "textlint": 0 },
  "terms": { "table": 0, "jargon": 0 },
  "buttons": { "variants": 0 },
  "a11y": { "axe": 0, "button": 0, "link": 0, "image": 0, "input": 0, "inputPlaceholderOnly": 0, "select": 0, "other": 0 },
  "layout": { "clip": 0, "overflow": 0, "pageX": 0, "overlap": 0 }
}
```

- 上の数字は形の例。実際の上限は、実測した今の件数を入れる。
- 実測が上限を超えた種類が1つでもあれば exit 1。超えた種類・件数・増えた識別子を表示する。
- 実測が上限以下なら exit 0。下回った時は「上限を下げられる」と表示するだけで、落とさない（`scripts/check-test-internal-refs.mjs` の `MAX` と同じ動き）。
- 上限を上げる commit は、本文に理由と前後の件数を書く。
- 検出の一覧は `tests/audit/findings/<検査>.json` に commit して残す（識別子を並べ替えて保存。行番号は入れない＝関係の無い編集で行がずれても差に出さない）。書き直すのは基準値を動かす時で、検査に `--update` を付ける。実行のたびに、今回の一覧との差（増えた識別子・消えた識別子）を表示する。この差では落とさない。件数が同じまま中身が入れ替わったことを、報告で見えるようにするためのもの。
- 記録する前に同じ検査を3回流し、一覧が3回とも同じであることを確かめる。

## 7. 文言の抽出（`scripts/extract-ui-strings.mjs`）

| kind | ソース | 拾うもの |
|---|---|---|
| app | `index.html` の body | 表示される文字と、placeholder・title・aria-label・alt |
| app | `js/` の下の JS（`js/vendor` は除く） | 日本語を含む文字列リテラルの全部（toast・confirm・alert の文字列、title・message・okLabel・cancelLabel の値を含む）。HTML を組み立てる文字列は、上の4属性とタグの間の文字に分ける |
| app | `plugins-sample/` の下の JS（標準プラグイン・イシュー#948） | 上の行と同じ |
| error | 上と同じ JS | `…Error(…)` の文字列と、キー `error` の値 |
| public | `js/publish-article-generator.js` | 公開ページに出る固定の文言 |
| ogp | `index.html` の head、上の公開ページの生成元、`manifest.webmanifest` | title・description・`og:*`・`twitter:*`・name・short_name |
| legal | `legal/*.html` | 本文と title |

- 日本語を含む文字列だけを拾う。`${…}` は〈値〉に置き換える。例外は「push」（画面に出さない語）：HTML の字と4属性、JS の中で画面の字だと分かる所（toast・title・okLabel など・HTML の断片・`textContent` などへの代入）では、英字の「push」だけの字も拾い、`lint:terms` が落とす。JS の中の値の `'push'`（履歴の操作など）は拾わない。変数に入れてから画面へ出す字は見分けられないので、出る字を E2E で見る。
- 拾わないもの：コメント、`console.*` の引数（開発者向けのログ）、キー `keywords` の値（⌘K の検索用の語で、画面に出ない）、文字列の中の CSS・JS のコメント。
- 文字列の中身が JS のプログラムの時（取込ブックマークの本体・通報ページのスクリプト）は、その中の文字列だけを拾う。
- 足して読む置き場：`scripts/ui-strings-extra.json` が在れば、そこに挙げた置き場の JS も読む（公開ページの生成元は public、ほかは error）。このリポジトリには置いていない。
- 出力は2つ。
  - `_local/ui-strings.md`：textlint 用。今の形（`- 文言<!-- 場所 -->`）のまま。同じ文言は1行にまとめる。legal は `_local/ui-strings-legal.md` に分ける。
  - `_local/ui-strings.json`：場所つきの全件。重複もまとめない。1件は `{ "text", "src": "ファイル:行", "kind", "via" }`。`via` は拾い方（toast・okLabel・cancelLabel・error・literal・html・text・attr:aria-label・meta:og:title など）。
- 検査は `--root`（読むリポジトリ）と `--out`（出力先）を受け取る。見本のリポジトリ `tests/fixtures/audit/extract/` に対して流し、出力を単体テストで確かめる。
- 巡回で実際に画面へ出た文字のうち、抽出に無いものの数を「抽出もれ」として結果に出す（データ由来の文字は除く。合否に入れない）。

## 8. 直す範囲（明らかな誤字と表記）

直すのは、次の全部に当てはまるものだけ。

1. `lint:copy` か `lint:terms` が指摘した
2. 直し方が1通りに決まる（語の置き換えだけで済み、文を組み替えない）
3. 意味が変わらない
4. kind が app・error・ogp・public（legal は直さない）

直さずに一覧へ残すもの：ボタン名の揺れ、名前の無い部品、表示崩れ、legal の全部、言い回しとトーン、置き換え先が文脈で変わる語。

直した時は、E2E の期待値、`?v=`、visual の基準画像を同じ commit で直し、基準値を下げる。

## 9. 検査が検出できることの確かめ方（変異検査）

- 見本ページ（`tests/fixtures/audit/`）：誤りを入れた見本で、入れた数と同じ件数を検出すること。誤りの無い見本で0件であること。検出器ごとに `tests/audit/selftest/` に置き、毎回流す。
- 実画面：実行時に誤りを1つ入れる切替（環境変数 `AUDIT_PLANT`。ソースは書き換えない）で、対応する npm script が基準値の超過で exit 1 になること。入れる誤りは、aria-label を1つ外す・ボタン名を1つ変える・見出しを狭めて切る、の3つ。
- ボタン名を変える誤りは、同じ操作キー・同じ名前のボタンがほかの画面にもある所に入れる（`AUDIT_PLANT=button` は本を手動で追加の閉じるボタン）。1つしか無い名前を変えると、名前が入れ替わるだけで件数は増えない。その場合は、落ちずに「前回の一覧との差」にだけ出る。
- 文言：見本の文言に「インポート」を入れると `lint:terms` が exit 1 になること。

## 10. 実行の場所

| 検査 | npm script | CI |
|---|---|---|
| 文言の表記 | `lint:copy` | e2e レグの lint の並び |
| 用語表 | `lint:terms` | e2e レグの lint の並び |
| 名前の無い部品 | `audit:a11y-names` | audit レグ（check-run 名は「test (audit)」） |
| ボタン名の揺れ | `audit:buttons` | audit レグ |
| 表示崩れ | `audit:layout` | audit レグ |
| 上の3つをまとめて（1回の訪問で3つの検出器を流す） | `audit` | audit レグはこれを流す。1レグが8分を超えるなら、データの種類ごとにレグを分ける |

- audit レグは3つの検査を最後まで流し、件数を `::notice::` で出す。
- audit レグの所要は5分以内を目安にする。

門の集計（`gate-report`・イシュー#583）へ渡す形

- 検査の結果を `_local/gate/audit.json` に書く。形は `{ "checks": [{ "name", "detected", "detail" }] }`。
- `name` は次の6つ。`aria` と `alt` は別々に出す。

| name | 中身 |
|---|---|
| `lint:copy` | 文言の表記（textlint の指摘の件数） |
| `用語表` | 用語表の照合（table と jargon の合計） |
| `aria` | 名前の無い部品のうち、画像以外（`button`・`link`・`input`・`inputPlaceholderOnly`・`select`・`other` と、axe の画像以外のルール） |
| `alt` | 名前の無い部品のうち、画像（`image` と、axe の `image-alt`・`input-image-alt`・`role-img-alt`・`svg-img-alt`） |
| `表示崩れ` | `clip`・`overflow`・`pageX`・`overlap` の合計 |
| `ボタン名` | ボタン名の揺れの件数 |
