# #795 記事一覧のまとめ操作 — 場面×結果の表（step5）

- 切り替え: `bookshelf.flag.artBulkAll`（既定＝新しい形・'0' で前の形）
- spec: `tests/e2e/art-bulk-all-795.spec.js`（新・14本）／`tests/e2e/art-list-tools-779.spec.js`（⑦a・⑦e・⑦f・⑦i を直した）／`tests/e2e/publish-article-editor.spec.js`（一括更新2本に artBulkAll='0'）
- 公開の書き出し（`_runPublishExport`）だけを差し替え、1件の公開（`_artPublishArticle`）は本物の道を通す。差し替えは exporter と同じく公開中の全記事の lastBuiltAt を今にする
- 流した端末: chromium（Desktop Chrome の既定＋spec の iPhone 13 相当 390px）と webkit（iPhone 13・`BACKNAV_WEBKIT=1`）。PC 1280 は G2 だけ（UA を PC にした describe）
- 結果の記号: ✅＝chromium・webkit の両方で緑／✅c＝chromium だけで流した（その spec は webkit の対象に入っていない）

## A すべて選択

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| A-1 | 絞り込みなし・60件 | 60本を選択中・ラベル［すべて解除］・aria-pressed=true | 795 A1 | ✅ |
| A-2 | もう一度押して解除 | 0本・ラベル［すべて選択］・印0 | 795 A1 | ✅ |
| A-3 | 検索で絞る（1件） | 1本だけ選ぶ（a07） | 795 A2 | ✅ |
| A-4 | 検索を消す | 選択は残る・ラベルは［すべて選択］へ戻る | 795 A2 | ✅ |
| A-5 | 絞り込み 公開中（12件）で2回目 | 足し合わさって13本 | 795 A2 | ✅ |
| A-6 | 解除は表示中だけ | 公開中12本が外れ、見えていない a07 は残る（1本と件数に出る） | 795 A2 | ✅ |
| A-7 | 絞り込み 未公開（48件） | 48本（a07 を重ねて数えない）・全部表示に戻すと印は未公開の48本だけ | 795 A2 | ✅ |
| A-8 | タグの段（全部のタグ）・同じ記事が2段に出る | 1本と数える・両方の段に印 | 795 A4 | ✅ |
| A-9 | タグの段（1つのタグ） | その段の1本だけ選ぶ・全部のタグへ戻ると両方の段に印 | 795 A4 | ✅ |
| A-10 | 表示0件 | ［すべて選択］は disabled・検索を消すと押せる | 795 A3 | ✅ |

## B やめ方

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| B-1 | 帯の［×やめる］ | 出ない（hidden） | 795 B・G2／779 ⑦a | ✅ |
| B-2 | 上の［選ぶ］をもう一度 | 選ぶ状態をやめる・aria-pressed=false | 795 B／779 ⑦a | ✅ |
| B-3 | Esc | 選ぶ状態だけやめる（一覧は閉じない） | 795 B／779 ⑦a | ✅ |
| B-4 | 戻る | 選ぶ状態だけやめる（一覧は閉じない） | 795 B／779 ⑦a | ✅ |
| B-5 | 入り直す | 選択は空（0本） | 795 B／779 ⑦a | ✅ |

## C まとめて［公開］

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| C-1 | 3種混ざり（未公開1・変更あり1・公開中1） | 確認の箱「選んだ3本を公開します。」＋「未公開 1本を公開」「変更あり 1本の変更を公開」「公開中 1本を再公開」＋題 | 795 C1 | ✅ |
| C-2 | 押している間 | ［公開］が「公開中…」・disabled | 795 C1 | ✅ |
| C-3 | 書き出しの回数（未公開1本） | 1回（公開中の分の足しなし）・3本とも lastBuiltAt ≧ 押した時刻・変更ありの印が消える | 795 C1 | ✅ |
| C-4 | 終わった後 | toast「公開しました。」・選ぶ状態をやめる・未公開だった記事が公開中 | 795 C1 | ✅ |
| C-5 | 未公開だけ 2本 | 内訳は未公開の行だけ（0本の行は出ない）・書き出し2回 | 795 C2／779 ⑦f | ✅ |
| C-6 | 変更ありだけ | 内訳は変更ありの行だけ・書き出し1回・選ぶ状態をやめる | 795 C2 | ✅ |
| C-7 | 公開中（変更なし）だけ＝一括更新の代わり | 内訳は再公開の行だけ・書き出し1回 | 795 C2 | ✅ |
| C-8 | キャンセル | 書き出し0回・公開されない・選んだまま | 795 C3 | ✅ |
| C-9 | 公開中だけで書き出しが失敗 | 選んだまま・帯が残る・［公開］は押せる | 795 C3 | ✅ |
| C-10 | 未公開の途中で失敗 | 「2件中1件公開しました。「記事02」で止まりました。」・止める・できた a01 は外れ a02 は残る | 795 C4／779 ⑦g | ✅ |
| C-11 | 公開中が反映されない（書き出しが lastBuiltAt を書かない） | 「公開中の1本を反映できませんでした。」・その1本だけ残る | 779 ⑦f | ✅ |
| C-12 | 公開中だけ選んだ時の［公開］ | 押せる（前の形は押せない＝F-3） | 779 ⑦a | ✅ |

## D 今のまま（すべて選択の後でも）

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| D-1 | 12本すべて選択→削除 | 確認は未公開の10本だけ | 795 D | ✅ |
| D-2 | 12本すべて選択→公開の取消 | 確認は公開中の2本だけ | 795 D | ✅ |
| D-3 | まとめてタグで入りきらない記事 | 付けず、箱に件数と題（変えていない） | art-tag-bulk-784（step4 で緑・この step では流していない） | 既存で担保 |

## E 下の［一括更新］

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| E-1 | 新しい形・公開中あり | #art-list-foot が出ない | 795 E・G2 | ✅ |
| E-2 | artBulkAll='0' | 出る・押すと書き出し1回 | 795 E | ✅ |
| E-3 | artListBulk='0' | 出る・押すと書き出し1回 | 795 E | ✅ |
| E-4 | artListTools='0' | 出る・押すと書き出し1回 | 795 E | ✅ |
| E-5 | 前の形の一括更新の案内（1件は記事URL・複数はトップ＋件数・遅れた応答のtoast） | 今のまま | publish-article-editor「公開中記事の一括更新」2本（artBulkAll='0'） | ✅c |

## F 切り替え artBulkAll='0'

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| F-1 | ［×やめる］ | 出る・押すとやめる | 795 F | ✅ |
| F-2 | ［すべて選択］ | 出ない | 795 F | ✅ |
| F-3 | 公開中だけ選ぶ | ［公開］は disabled（未公開だけ） | 795 F | ✅ |
| F-4 | 説明の文 | 前の文「公開と削除は未公開の記事に、公開の取消は公開中の記事に効きます。」 | 795 F | ✅ |

## G 見た目

| # | 場面 | 期待 | spec | 結果 |
|---|---|---|---|---|
| G-1 | 390px・1行目と2行目 | 件数と［すべて選択］は操作の行より上・操作は1段・高さ1種類 | 795 G1 | ✅ |
| G-2 | 390px・揃い | 左端：件数＝操作の左端＝説明の左端（±1px）・右端：すべて選択＝操作の右端（±1px）・説明は操作の下 | 795 G1 | ✅ |
| G-3 | 390px・はみ出し | 文書の横幅 ≦390・帯の scrollWidth ≦ clientWidth・各ボタンの字が切れない | 795 G1／779 ⑦e・⑦i | ✅ |
| G-4 | アイコン＋ラベル | ［すべて選択］と操作の各ボタンに svg と字がある | 795 G1 | ✅ |
| G-5 | 新しい説明の文 | 「削除は未公開、取消は公開中の記事に効きます。」（ハヘロの OK の後に短い1行へ直した） | 795 G1 | ✅ |
| G-6 | PC 1280 全画面 | 帯は1行（件数・すべて選択・公開・削除が同じ段）・はみ出し0・×と一括更新なし | 795 G2 | ✅ |

## 実行の記録（2026-11-30）

| 実行 | 本数 | 結果 |
|---|---|---|
| chromium: art-bulk-all-795 + art-list-tools-779 | 32 | 32 passed |
| webkit (iPhone 13・BACKNAV_WEBKIT=1): art-bulk-all-795 + art-list-tools-779 | 32 | 32 passed |
| chromium: publish-article-editor -g 一括更新 | 2 | 2 passed |
| 内部参照の後で直した art-bulk-all-795（chromium・webkit） | 14+14 | 28 passed |

## 機械の検査（step6・2026-11-30・HEAD 9fb7e955・origin/main 5800d209 から進みなし）

| 検査 | コマンド | 結果 |
|---|---|---|
| lint 全部 | `npm run lint`（lint:terms・lint:copy・lint:esc・lint:js-color・lint:internal-refs 82/82 を含む） | 12 本中 0 本失敗 |
| 単体 | `npm test` | 99 files・1519 passed・2 todo・失敗0 |
| 版の値 | `npm run check:version -- --range=origin/main..HEAD` | OK（変更した js/css は ?v= を上げてある） |
| 画像比較 | `PORT=8196 node scripts/verify/visual-docker.mjs`（公式コンテナ v1.65.1-resolute・全件） | 54 passed＝差分0（07-article-list を含む・撮り直しなし） |
| 監査（絞った巡回） | `AUDIT_RUNS=standard/light PORT=8195 npm run audit -- -g "art-bulk-bar\|publish-list-filled" --timeout=25000` | 12 passed・a11y/buttons/layout とも exit 0・増えた行 0（消えた行は絞った分の他の画面）。buttons の variants 2/9 は既存の act:edit の2行。#art-bulk-all は6幅とも測られ、#art-bulk-exit は出ない |

基準値 tests/audit/baseline.json は動かしていない。

5 本中 0 本失敗

## 全件比較（step7・2026-11-30・e2e-diff-main）

- base：origin/main @ 5800d209（fetch 後も進みなし＝rebase なし）／work：HEAD 7516a1f6
- コマンド：`node scripts/verify/e2e-diff-main.mjs --port=8195 --out=/tmp/s7-795/out`（`systemd-run --user --unit=bs795-e2ediff` で流した・`--init-storage` なし・除外は既定の sort-perf-budget だけ）
- かかった時間：約10分（base E2E 4分52秒・work E2E 4分50秒）

| 表 | E2E (playwright) | Unit (vitest) |
|---|---|---|
| 新しく落ちた | 0件 | 0件 |
| 新しく通った | 0件 | 0件 |
| 両方で落ちた/既存の問題 | 0件 | 0件 |

| 件数 | base | work |
|---|---|---|
| E2E expected / skipped / unexpected / flaky | 1428 / 592 / 0 / 0 | 1442 / 592 / 0 / 0 |
| vitest 全体 / passed / failed / todo | 1514 / 1512 / 0 / 2 | 1521 / 1519 / 0 / 2 |

- work の E2E が 14本多いのは art-bulk-all-795（chromium 14本）を足した分。vitest が 7本多いのは article-bulk-publish-795 の分
- work 側で見た spec：art-bulk-all-795 14本・art-list-tools-779 18本・art-tag-bulk-784 4本（D-3）・publish-article-editor の一括更新2本（artBulkAll='0'）は全部 expected
- 画像の差分：0件 / 54件
- 揺れの流し直し：なし（新しく落ちたものが0件）

リグレ 0
