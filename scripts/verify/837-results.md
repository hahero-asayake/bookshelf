# #837 画面の文の語の揺れをそろえる（結果）

出典は #835 の調べ（835-results §5 の (a)〜(d)）。字だけを直し、挙動は変えていない。

## 1. 決めた語と理由

| 項 | 決めた語 | 理由 |
|---|---|---|
| (a) この端末の保存先の呼び名 | この端末のフォルダ | 04_画面設計書が「同期方式 / LocalFS」→「保存先 / この端末のフォルダ」と既に決めている。同期のセレクトの選択肢・#835 の削除の確認・手引き（docs/plugin-dev.md）も同じ語。 |
| (b) 入れる操作 | インストール | 確認の題「インストールしますか？」・設定のプラグインの画面・手引きが「インストール」。「導入」は少数派だった。 |
| (c) 未接続の知らせ | 保存先が未接続です | #835 で保存先3種をまとめて「保存先」と呼ぶことにした。「同期先」は他の画面に出ない語。 |
| (d) 字の無い確認12件 | 動作の字（下の表） | #835 の削除の確認と同じ形（ボタンに動作の字）。危険の色・取り消しの字は変えていない。 |

### (d) 12件の字

| 場所 | 確認の中身 | ボタンの字 |
|---|---|---|
| js/bookshelf.js `_bulkRemoveFromShelf` | 選んだ本を本棚から外す | 外す |
| js/bookshelf.js `_initCloudSyncLoad` | 空の保存先（ハブ）を初期化 | 初期化する |
| js/bookshelf.js `_initGitHubSyncLoad` | 空の GitHub リポジトリを初期化 | 初期化する |
| js/bookshelf.js `removeFromBookshelf` | 本棚から除外 | 除外する |
| js/bookshelf.js `openOrCreateBookMemo` | Obsidian で長文メモを開く | Obsidian で開く |
| js/bookshelf.js `deleteBook` | 本の完全削除 | 削除する |
| js/plugin-loader.js `installFromGitHub` | プラグインのインストール | インストールする |
| js/screens/settings.js 保存先の切り替え | この端末のフォルダへ切り替え | 切り替える |
| js/screens/settings.js `_disconnectGitHub` | GitHub の切断 | 切断する |
| js/screens/settings.js 管理者の欄 | 課金リンクを外して無料に戻す | 無料に戻す |
| js/screens/settings.js `_logoutAccount` | ログアウト | ログアウトする |
| js/screens/settings.js `_deleteAccount` | アカウント削除 | 削除する |

文中に「OK を押すと」と書いてあった3件（保存先の切り替え・ログアウト・アカウント削除）は、「切り替えると、」「ログアウトすると、」「削除すると、」＋「ページを再読み込みします。」に直した。

## 2. 直した所（前→後）

| ファイル | 前 | 後 |
|---|---|---|
| js/bookshelf.js vault 名の入力の初期値・prompt 2行・知らせ | 同期先／同期フォルダ | この端末のフォルダ |
| index.html 同期欄のカードの題 | 保存フォルダ | この端末のフォルダ |
| index.html 長文メモの select | Obsidian で開く（この端末保存のみ）／保存フォルダで自分で開く… | Obsidian で開く／この端末のフォルダで自分で開く（注記は下のヒントへ移した） |
| index.html 長文メモのヒント | GitHub 保存時はアプリ内エディタのみ対応（外部連携不可）。 | Obsidian で開く・自分で開くは、保存先がこの端末のフォルダのときだけ使えます。 |
| js/publish-article-generator.js 生成中の段の名前 | ローカルフォルダ（fetchなし） | この端末のフォルダ（fetchなし） |
| index.html・js/plugin-loader.js | 導入してください | インストールしてください |
| js/screens/settings.js 温存コード（撤去済みマーケット）7か所 | 導入済み／導入中…等 | インストール済み／インストール中…等 |
| js/bookshelf.js 設定の一覧のプラグインの副題 | 開発者向け・導入と管理 | 開発者向け・インストールと管理 |
| js/exporter.js・js/plugin-api.js・js/plugin-loader.js 7か所 | 同期先が未接続です／同期先未接続 | 保存先が未接続です |
| docs/ui-standards.md | 同期フォルダ | この端末のフォルダ |

設計書（vault）：05_プラグイン仕様書のストレージ節の写し2行を「保存先が未接続」に合わせた。08 の ADR-186 に追補を1行足した（契約＝未接続は例外、は変えない）。

## 3. 足した規則と置き場

- **用語表（lint:terms の正本 docs/ui-terms.json と docs/ui-standards.md §3 の表）に3行**：この端末のフォルダ（使わない：同期フォルダ・保存フォルダ・この端末保存）／保存先（使わない：同期先）／インストール（使わない：導入）。上限（table 1）は変えていない。
- **確認のボタンの字の検査（scripts/check-confirm-label.mjs）を lint:copy に && で足した**：extract → check-ui-copy → check-confirm-label の順。js/ の confirmDialog({…}) に okLabel が無いと落ち、画面の文に「OK を押」が在ると落ちる。どちらも0件を保つ（上限式にしない）。単体は tests/unit/check-confirm-label.test.js。
  - 限り：行の頭から読むので、複数行にまたがるテンプレート文字列の中の confirmDialog は見ない（今は0件）。
- **語の規則を lint:copy（textlint）でなく用語表に置いた理由**：lint:copy は textlint の指摘の件数上限だけで、語の対を書く辞書（prh 等）は入っていない（.textlintrc.json は preset 2つ）。語の対の規則は、同じ抜き出し（scripts/extract-ui-strings.mjs）を読む lint:terms が持っている。textlint に辞書を足すと依存が1つ増え、用語表と正本が二重になる。835-results §5 (a) も「用語表へ」と書いている。

## 4. E2E・単体の直し

- 門の E2E：gate/j1-3（初期化の確認を「初期化する」で押す）・gate/j7（「削除する」で押す）。どちらもボタンを「OK」の字で押していた。
- 期待値：sync-chosen-mark・per-shelf-memo・plugin-standard-update-815（副題）、単体の plugin-api-read-file・plugin-publish-credit・publish-article-generator。
- 画像比較の基準：05-settings-list・06-settings-section の 390幅の2枚を公式コンテナで撮り直した（ほかの幅は閾値内で差分なし）。05 では、長文メモの副題の既存のずれ（「・テンプレート」が基準に無かった・閾値内で残っていた物）も一緒に新しくなった。

## 5. 前後の画像と 390幅の数

同じ操作（この端末のフォルダの保存先・見本の本5冊）で前（origin/main）と後を 1280 幅と 390 幅で撮った。

| 画面 | 390幅の前 | 390幅の後 |
|---|---|---|
| 設定の一覧 | 横スクロール無し | 横スクロール無し・副題は1行 |
| 同期欄（この端末のフォルダ） | 題「保存フォルダ」1行・はみ出し無し | 題「この端末のフォルダ」1行・はみ出し無し |
| 長文メモ | select 幅323・はみ出し無し・ヒント1行 | select 幅323・はみ出し無し・ヒント2行 |
| インストールの確認 | 箱 358×315・ボタン「OK」1行 | 箱 358×337（文の「導入」→「インストール」で1行増）・ボタン「インストールする」1行 |
| 本の完全削除の確認 | 箱 358×181・「OK」 | 箱 358×181・「削除する」1行 |
| GitHub の切断の確認 | 箱 358×159・「OK」 | 箱 358×159・「切断する」1行 |
| ログアウトの確認 | 箱 358×181・「OK」・文「OK を押すと…」 | 箱 358×181・「ログアウトする」1行・文「ログアウトすると、…」 |

- 長文メモの select の選択肢は、step1 で 390幅の使える幅（約302px）と比べて測った。前は「保存フォルダで自分で開く…」が359pxで既に切れていた。そのまま直すと 379px・491px になって両方切れる。縮めた後は 110px・222px で収まる。
- 撮れなかった物：本棚からの除外（見本に自作の本棚が無い）・アカウント削除（ハブにログインしていないと確認の前で止まる）・管理者の欄（管理者でログインしていないと欄が出ない）・空の保存先の初期化（門の E2E j1-3 が字で押して確かめている）・この端末のフォルダへ切り替え（GitHub の保存先から切り替える時だけ出る）・本棚から外す（一括の選択が要る）・Obsidian で開く（vault 名の入力がブラウザの prompt で画像に写らない）。これらは字の差分と検査（check-confirm-label）で確かめた。

## 6. 直さない物

| 物 | 理由 |
|---|---|
| legal/privacy.html の「同期フォルダ」 | 法務文。lint:terms でも合否の外（参考に出るだけ）。直すなら法務文の改訂として別に扱う。 |
| GitHub アプリの「インストール」 | GitHub の画面の語。こちらの語と同じなので揺れではない。 |
| 「新しいプラグインを追加」「追加できます」 | 入口の語。3語目だが、今回は「インストール／導入」の2語の割れだけを直す。 |
| 設定の一覧の同期の副題「保存先: この端末 / GitHub / ハブ」 | 副題の略記。幅の都合で略している。 |
| 既にボタンの字が在る確認の語形の揺れ（「削除」と「削除する」・「公開」等） | 今回の範囲はボタンの字の無い12件。語形を揃えるなら別に起票する。 |
| docs/plugin-dev.md・plugins-sample/README.md | #831 が書き直している。語は今回の決定と一致している。 |
| 本の除外の確認の文中の「自動カスケード削除」等の言い回し | 範囲外で気づいた物。専門語を画面に出している点は別に直す。 |

## 7. commit の一覧と戻し方

| commit | 題 | revert すると戻る物 |
|---|---|---|
| d299092b | fix(copy): 画面の語を揃える（この端末のフォルダ・インストール・保存先が未接続です） | (a)(b)(c) のうち画像比較に写らない所の字（vault 名の入力・長文メモの選択肢とヒント・「導入してください」・温存コードの「導入」・例外の文7か所・記事の生成中の文言）と、その期待値の E2E・単体。 |
| 875b525a | fix(copy): ボタンの字が無い確認12件に動作の字を付け、確認のボタンの字の検査を lint:copy に足す | 12件のボタンの字と「OK を押すと」の文3件、門の E2E 2本の押し方、check-confirm-label とその単体、lint:copy の3つ目。 |
| ba3fd183 | fix(copy): 同期欄のカードの題と設定のプラグインの副題を揃え、用語表に3語を足す | カードの題・副題・815 の期待値・390幅の基準画像2枚・用語表3行。 |
| 94973ab5 | docs(verify): #837 の結果を残す | この文書だけ（コードは変わらない）。 |

- 字だけを戻したい時は、上から順でなく該当の commit だけを revert してよい（互いの行は重ならない）。ただし 875b525a だけを戻すと lint:copy の検査も一緒に消える。ba3fd183 を戻す時は基準画像も一緒に戻るので画像比較は赤にならない。
- 挙動（保存・読込・確認の分岐）は変えていない＝どれを戻しても動きは同じで、画面の字だけが戻る。

## 8. push の前の確かめ（step5）

- origin/main は b46dac05 のまま（作業場所を作った時と同じ）＝rebase は要らなかった。#830・#834・#836 は未着（`git log origin/main --grep` で0件）。#831 は作業場所を作る前に着地済み（3d19b145・c09d36ad・b46dac05）。#815 はコードが着地済み。
- #831 の plugin-dev-examples.spec.js の3章（L160）は、インストールの確認を `.cfm-ok` の class で押している＝字の変更で壊れない。
- `?v=`：check:version --range=origin/main..HEAD は OK。
- `npm run lint`：12 本中 0 本失敗。
- `npm test`：1回目は全件の比べと同時に流して 1 failed（article-list-779 の ⑧「600件は60件の約10倍」＝負荷で揺れる計時のテスト・今回触っていないファイル）。その1本を単独で3回流して 26 passed×3。step2・step3 の単独の全件は 1803 passed。
- `npm run audit`：a11y・buttons・layout とも上限以内（clip 64/64・overflow 30/30・pageX 0/0・overlap 0/0・variants 9/9）。inputPlaceholderOnly は 11/12（上限は下げていない）。
- 全件の比べ（e2e-diff-main・base は origin/main b46dac05）：E2E は base・work とも 1522 passed／0 failed／0 flaky（592 skipped）。vitest は base 1798・work 1803 passed／0 failed（+5 は check-confirm-label の単体）。新しく落ちた 0・新しく通った 0・両方で落ちた 0・判定不能 0。画像比較は 54件中 0件が差分。
- 重なり：#836（ホームの並べ替え）が 05/06 の基準画像を更新していたら、push の直前の rebase の後に「設定の一覧」「設定の1節」を撮り直す（今の origin/main には未着）。#830・#834 は `?v=` の行が重なる見込み＝衝突したら origin/main より大きい値に上げ直す。

## 9. push と本番の確かめ（step6）

- push の直前に origin/main を取り直した＝b46dac05 のまま（rebase 無し）。`BOOKSHELF_ISSUE=837 git push origin 4f9000a5:main` で b46dac05..4f9000a5 を送った（pre-push の lint は 12 本中 0 本失敗）。
- 本番（asayake.org/bookshelf/）：push の約1分半後に配信が切り替わった。index.html の版は bookshelf.js 2026120639・screens/settings.js 2026120638・plugin-loader.js 2026120638・plugin-api.js/exporter.js/publish-article-generator.js 2026120637。
  - 在った字：「この端末のフォルダ」（index.html に5か所）・「保存先が未接続です」（js に7か所）・`okLabel: '初期化する'`（2か所）。
  - 無かった字：「保存フォルダ」（index.html）・「同期先が未接続です」・「OK を押すと」がどれも 0件。
- 前後の画像の「設定の一覧」は、初めの撮り方では設定の一覧が写らず（アカウントの節と初期化の知らせが写った）、push の後に撮り直した（知らせが消えてから一覧を開き、プラグインの行を画面の中に入れて撮る）。
