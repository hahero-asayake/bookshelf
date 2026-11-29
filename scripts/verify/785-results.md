# #785 の検証の結果（記事の一覧の格子・OGP の絵・［タグ］の段・まとめて消す）

起点は issue/779（04c242dc）。その上に #785 の commit を積んだ。push 前の確認（step7）の時点の記録。

## 入れた物

| 物 | 場所 |
|---|---|
| 絵の控え PublishOgpCache（IndexedDB `bookshelf-art-ogp` v1・store `art`・鍵は `PublishOgpImage.hash`） | js/publish-ogp-cache.js |
| 絵の引数を1か所に（`publisherName`・`ogpArgs`）・公開の時に控えを使う口（build の `opts.ogCache`） | js/publish-article-generator.js・js/exporter.js |
| 格子のカード（スマホ1列・PC4列）・各記事に OGP と同じ絵（画面に入ったカードだけ1枚ずつ作る） | js/screens/article-editor.js `_artRenderCards` ほか・css `.pp-card*` |
| 見出しを畳む（［＋新規］と ⋯＝設定・無料プランの知らせ）・画面全体で送る・検索の行は上に付いてくる | 同上 |
| カードの ⋯ に公開・再公開・公開ページを開く | 同上 |
| 検索の下の4つのボタン（［タグ］［並び順］［絞り込み］［選ぶ］）・件数と並び順の行 | index.html `#art-list-tools`・`.pp-list-btns` |
| ［タグ］の段（`PublishArticleList.groupByTag`）・段の頭で「そのタグだけ」 | article-editor.js |
| 並び順と絞り込みの下から出る画面 `#art-list-sheet`（Surface `art-list-sheet`） | index.html・article-editor.js |
| 選んでまとめて操作（`#art-list-select`・帯 `#art-bulk-bar`・Surface `art-bulk-bar`）：［公開］［公開の取消］［削除］。公開と削除は未公開の記事に、公開の取消は公開中の記事に効く（混ざった選択ではできる物だけ・確認の文に「そのまま」の件数）。公開・取消は1件の道（`_artPublishArticle`・`_artUnpublish`）を1件ずつ通し、途中で失敗したらそこで止めて「N件中M件」と出す | 同上 |
| #789：説明の1行（`#art-bulk-note`）は未公開と公開中が混ざって選ばれた時だけ出す（ふだんの帯は2行） | index.html・article-editor.js `_artSyncBulkUi` |
| `store.removeMany(ids)`（書き込み1回・失敗で手元を戻す・合わせで残った物は kept） | js/publish-article-store.js |

## 切り替え（2つ）と戻し方

| 名前 | 既定 | 0 の時 | 全員を戻す |
|---|---|---|---|
| `bookshelf.flag.artListTools` | on | #779 より前の行の一覧（カード・絵・ボタンの段・帯なし） | article-editor.js の `ART_LIST_TOOLS_DEFAULT = false` にして push |
| `bookshelf.flag.artListBulk` | on | ［選ぶ］を出さない（4列目の幅は残す）＝まとめての公開・取消・削除も出ない | `ART_LIST_BULK_DEFAULT = false` にして push |

端末ごとの切り替えは localStorage の値（`'0'`/`'1'`）。iPhone の画面からは切り替えられない＝戻す時は既定を変えて push する。

## 変えた振る舞い

- カードから無くなった物：本 N 冊・タグの文字（絵の中には出る）・URL の行・［公開｜再公開｜変更を公開］・［編集］。
- 開くは絵を押す（1手のまま）。公開・再公開は ⋯ の中（1手→2手）。URL は ⋯ の「公開ページを開く」。
- 見出しの［公開の設定］は ⋯ の「設定」へ（1手→2手）。文言は「新規」「設定」。
- 絵の控え：一覧は `PublishArticleGenerator.ogpArgs(a, userData.settings)` → `PublishOgpCache.shared().ensure()`。hash が同じなら描かない。記事を消すと控えも消す（`_artForgetDeleted`）。一覧を開いて articles.json を読めた時だけ、無い id の控えを消す。
- 公開の時：exporter が `PublishOgpCache.shared()` を `ogCache` で渡す＝控えの PNG を og.png に使う（hash の記録と ogUnchanged は今まで通り）。
- ［タグ］の段・そのタグだけ・選ぶ状態は、検索の語と同じ寿命（閉じる・新規・複製で消える・端末に覚えない）。並び順だけ今の鍵 `bookshelf_art_list_sort` に覚える。

## 変えていない決裁

- #771（自分の書き込みの見分け）・#776（版の照合の控え）・#778（合わせの決まり＝直した方を残す）：removeMany も合わせの決まりを曲げない（他の端末が直した記事は kept で残す）。
- 17_戻る挙動テスト表の既存の行：一覧は戻る1回で閉じる。下から出る画面・選ぶ状態が開いている時だけ、戻る・Esc はそれだけを閉じる（表に足す行は step8）。
- 1件の削除（`remove`）の動きと articles.json の形。OGP の layout（`publish-ogp-image.js`）。

## 場面×結果

| spec | chromium | webkit（iPhone 13） |
|---|---|---|
| art-list-grid-785（①〜⑩・⑩に4つのボタンの字が切れない事を追加） | 緑 | 緑 |
| art-list-tools-779（①〜⑨・⑦a〜⑦h。⑦f 2件まとめて公開・⑦g 途中で失敗・⑦h まとめて取消） | 緑 | 緑 |
| 単体 ogp-cache-785（17本）・article-remove-many-785（12本） | 緑 | — |

webkit は `BACKNAV_WEBKIT=1 npx playwright test --project=webkit` で 27 passed（art-list の2ファイル）。chromium は art-list の2ファイル・standard-ops・publish-article-editor で 169 passed。

## 直した既存の spec（見ている事は変えていない）

| spec | 直し | 理由 |
|---|---|---|
| publish-article-editor 1268・1371 行 | URL を ⋯ の「公開ページを開く」の href で見る | URL の行が ⋯ へ移った |
| publish-article-editor 1299 行 | リンク1本を ⋯ で、行の中は絵1つ＋⋯ の公開1つ | ボタンが ⋯ と絵へ移った |
| publish-article-editor 1432 行 | 未発番の間は ⋯ にリンク0 → 再公開 → 発番後の href | 注記の行が格子に無い |
| publish-article-editor 1605 行 | ⋯ のリンク1本・行の中の a は0 | 行の URL が ⋯ へ移った |
| publish-article-editor 1647 行（2台） | 題→絵の枠、状態の行→`.pp-card-foot` の座標 | 題と状態の行が絵と下の行になった |
| publish-conflict-hub (b) 連打 | ⋯ の公開の項目を同期で3回押す | メニューは1回目で閉じる |
| gate j5-1・j5-6 | 「○ 未公開」の文字でなく `.pp-status-off` | カードに ○ が無い |
| load-conflict-unsaved 303・423 行・username-publish-gate 157 行 | 公開を `clickArtRowAct` で押す | 公開が ⋯ の中へ移った |
| art-list-tools-779 ②〜⑤・⑨ | 選ぶ欄の代わりに下から出る画面を操作・⋯ の重なりに見出しの ⋯ を足す | 選ぶ欄2つが無くなった・見出しを畳んだ |
| back-nav-matrix 2080 行・tests/audit/open-article.js | ［公開の設定］を見出しの ⋯ から開く | 見出しを畳んだ |

## 全件比較（scripts/verify/e2e-diff-main.mjs・origin/main 2453a7f7 対 HEAD）

結果は `_vault-work/785/e2e-diff-step7/` に置く。数は提出の本文を正とする（下に追記）。

| 表 | 数 |
|---|---|
| E2E base（origin/main） | 1382 通過・592 skipped・赤0 |
| E2E work（HEAD f793c74a） | 1407 通過・592 skipped・赤0（#779・#785 で足した場面の分だけ多い） |
| E2E 新しく落ちた／新しく通った／両方で落ちた | 0／0／0 |
| Unit 新しく落ちた／新しく通った／両方で落ちた | 0／0／0 |
| 画像比較（54件） | 「記事の一覧」6件（char-390〜1920）が差分＝見出しを［＋新規］と ⋯ に畳んだため。公式コンテナ（visual-docker.mjs）で基準画像を撮り直し、撮り直し後は 54 passed |

その他：`npm run lint` 12本中0本失敗・`npm test` 95ファイル 1445 passed・`check:version --range=origin/main..HEAD` OK。

### step7 の差し戻しの後（1a69683a・cd442979）

- 帯に［公開］［公開の取消］を足した。store の書き込みと公開の道（`_artPublishArticle`・`_runPublishExport`・`_artExportOrRollback`）は変えていない（`_artUnpublish` に既定で今と同じ動きの引数 `confirmed`・`quiet` を足しただけ）＝全件比較は流し直していない。
- 390px の［並び順］［絞り込み］の字の切れ（≤480px で字・アイコン・間を詰めた・高さは変えない）と、0件の文（格子の時は「新規」）を直した。
- 画像比較：「記事の一覧」の char-768・820 の2件を撮り直し、54 passed。`npm run lint` 12本中0本失敗・`npm test` 1445 passed・check:version OK。
- 「公開すると og.png が控えの PNG で、ogHash が控えの hash と同じ」の場面を publish-article-editor.spec.js に足した（hub /publish の模擬に届いた og.png と控えを base64 で比べる・chromium 緑）。
- E2E の `mockRunPublishExport`（helpers/app-misc.js）に任意の `failOn`（n回目の書き出しだけ失敗）を足した。既定の動きは変えていない。
- #789：webkit の art-list-grid-785「② 絵が出る」は、7本を同時に流す重い時だけ赤になる（絵が出るのを待つ15秒の poll が切れる・単独の --repeat-each=2 は緑）＝揺れ。今は直さない（CI にも test (webkit) のジョブがあり、gate-webkit で art-list の2本が流れる＝CI で赤を見たら単独で流し直して揺れか分ける）。
- #789：push 後の CI（run 46272095455）の test (webkit) で、art-list-grid-785 ⑩（390px の4つのボタンの字が切れない）が「絞り込み」の切れで赤になった（手元の webkit は緑）。CI の webkit のジョブに fonts-noto-cjk が入らず CJK の字幅が手元・実機と違った疑い＝ci.yml の webkit のジョブにも audit のジョブと同じ手順で fonts-noto-cjk を入れた。
- #789：前の run では test (e2e)（chromium）の ⑩ も同じ「絞り込み」で赤だった＝フォントをジョブごとに足すのはやめ、css で余裕を作った：幅400px以下は4つのボタンのアイコンを隠して字だけ（箱の高さは残し、幅と間を0にする＝display:none だと webkit で 2px 低くなった）。390px の実測（ボタンの内側 69.9px）：アイコンありで Noto Sans CJK JP を名指しすると「絞り込み」50px が切れた（CI と同じ形）→ 直した後は 既定・Noto・Takao Pゴシックの3つとも chromium・webkit で切れない（「絞り込み」44〜50px・高さは 既定/Takao 28.8px・Noto 32.8px でアイコンありと同じ）。
- #789：画像比較「記事の一覧」の char-1024・1440・1920 の3枚を、PC の全画面の一覧（39d6440a）に合わせて撮り直した。
