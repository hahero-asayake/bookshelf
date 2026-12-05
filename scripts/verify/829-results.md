# #829 プラグインの削除で確認が2回出る不具合 — 結果

## 原因

設定 → プラグイン の一覧（`#plugin-list-section`）で削除（`[data-uninstall-plugin]`）を押すと、

1. 委譲のクリック（`_bindPluginListEvents` の中・origin/main 803fdfd3 の `js/screens/settings.js` L2613）が `confirmDialog` を出し、
2. OK の後に呼ぶ `uninstallPluginById`（同 L2822-2830）の中でもう一度 `confirmDialog` を出していた（L2823）。

＝同じ1回の削除で確認が2回出ていた。削除の実行（`pluginLoader.uninstall`）は1回で、3回目の確認は無かった。

- いつから：2つ目（関数の中の確認）は fb52ab0b（2026-05-24）、1つ目（委譲の側の確認）は 17278cf2（2026-05-27）。
- #518（U5）の棚卸し `docs/char/u5-inventory.md` の行9・行13 が「2回確認が出る（既存の挙動・本イシューでは直さない）」と書いて見送っていた（今回、その2行の末尾に「→ #829 で確認を1回にした」を足した）。
- 依頼文の「同じボタンに個別のリスナーも付けている」（L2750）は当たらなかった。個別のリスナーが付いていたのは、見えない別の入れ物 `#plugins-list`（index.html・`hidden`・css で `display:none !important`・`#plugin-list-section` の外）の中のボタンで、人が押せる一覧のボタンではない（別の DOM）。

## 直した形

- 確認は `uninstallPluginById` の中の1か所だけにした。呼ぶ側（委譲のクリック）は、隣の「更新する」（#815）と同じく「ボタンを disabled → 関数を await → disabled を戻す」の形にした（#518 の連打防止は確認中〜削除中ずっと保つ）。
  - 理由：このアプリの削除はどれも「消す関数が自分で確かめ、呼ぶ側は呼ぶだけ」（deleteBookshelf・deleteBook・_deleteAccount 等）。関数の側に置けば、呼ぶ所が増えても確認が抜けない。
- 確認の文・失敗のトーストの文は変えていない（残した確認の文＝今までの2つ目の文）。
- 削除の後は成功でも失敗でも、ヘッダー（`_applyHeaderLayout`）と見える一覧（`_renderPluginListSection`）を描き直す。

## 直す前後（実測・chromium・保存先は模擬のハブ）

| 操作 | 直す前 | 直した後 |
|---|---|---|
| 削除を押す → OK | 確認が2回（2回とも OK で消える） | 確認が1回で消える |
| 削除を押す → キャンセル | 確認1回で残る・ボタンが戻る | 同じ |
| キャンセルの後にもう一度押す → OK | 確認がまた2回 | 確認が1回で消える |
| 削除の送信が失敗 | （2回目の確認の後）「削除失敗: …」・一覧の描き直し | 確認1回の後、同じ |
| 確認中のボタン | disabled（#518） | 同じ（削除中も disabled） |

- E2E：`tests/e2e/plugin-uninstall-829.spec.js`（(a) OK・(b) キャンセル・(c) もう一度・(d) 失敗）。直す前のコードでは (a)(c)(d) が赤（2つ目の確認が開いたまま止まる）、(b) は緑。直した後は4本とも緑。
- (d) の失敗は spec の中で `page.route(`${PLUGIN_STORE_HUB}/data/batch`)` を後から足し、`plugins/csv-export/` を含む POST を1回だけ 500 で返して作った（`helpers/plugin-store.js` は触っていない）。
- 削除の送信の回数は、`page.on('request')` で `data/batch` の POST のうち `"op":"delete"` と `plugins/csv-export/` を含むものを数えた（OK で1回・キャンセルで0回）。

## 消した物（別の commit＝これだけ revert できる）

- `js/screens/settings.js`：`_renderPluginsList`（個別の削除リスナー付き）・`_refreshPluginCardStatus`・`togglePlugin` の末尾の呼び出し・`uninstallPluginById` からの `_renderPluginsList()` 呼び出し。
- `index.html`：`<div id="plugins-list" class="plugins-list-host" hidden>` とそのコメント。
- `css/bookshelf.css`：`.plugins-list-host` の2か所（`.plugin-buttons-host` の非表示は残す）。
- 消す前に js・tests・plugins-sample・cf-worker・scripts を `_renderPluginsList|_refreshPluginCardStatus|plugins-list|data-plugin-card` で grep＝参照は settings.js・index.html・css と docs/char の過去の記録だけだった。
- 消して変わる事：削除のたびの見えない一覧の描画（実測 6611 字・ボタン5個）と、保存先の一覧の余分な1回の取り直しが無くなる。見える所は変わらない。

## 横展開（二重確認の型）

台本 `~/kuroko/_vault-work/829/plan/confirm-callers.cjs`＝「確認を出す関数が、確認を出す別の関数を呼ぶ所」を機械で洗う。

- origin/main 803fdfd3：js 51本・確認を出す関数32個・候補7件。同じ道で2回出るのは今回の1件（`_bindPluginListEvents` → `uninstallPluginById`）だけ。
- 直した後（HEAD）：js 51本・確認を出す関数31個・候補5件（`_bindPluginListEvents` が確認を出さなくなり、その2件が消えた）。

| 候補 | 2回出るか | 理由 |
|---|---|---|
| `_bindPluginListEvents` → `uninstallPluginById` | **出ていた（今回直した）** | 同じクリックの道で両方が確認 |
| `_bindPluginListEvents` → `_acceptStandardUpdateFromUi` | 出ない | 削除とは別の分岐（更新する） |
| `_setupSyncMethodUI` → `_disconnectGitHub` | 出ない | 別のボタンのハンドラ |
| `_setupAccountUI` → `_logoutAccount` | 出ない | 別のボタンのハンドラ |
| `_setupAccountUI` → `_deleteAccount` | 出ない | 別のボタンのハンドラ |
| `_artBulkPublish` → `_artBulkPublishAll` | 出ない | 確認の前に return する |
| `_artBulkUnpublish` → `_artUnpublish` | 出ない | `{confirmed:true}` で中の確認を飛ばす |

台本の限界：間に確認の無い関数を挟む道（A が確認 → B（確認なし）→ C が確認）は拾わない。

## 気づいたが直していない事（文言＝UI の変更なので②へ上げる）

- 削除の確認の OK ボタンが「OK」のまま（「削除する」等になっていない）。
- 確認の文中の「同期フォルダ」は、保存先がハブや GitHub の人に合わない。
- 削除ボタンの title は「アンインストール」で、確認の文は「削除」＝言葉が揃っていない。
- （別件）vault 07 L416 の💤「アンインストール時の列挙の失敗で削除0件のまま完了の表示」は触っていない。

## 設計書

vault の設計書は書き換えない（04・05・21 にプラグインの削除の確認の記述なし・07 に該当の行なし＝計画runで grep 済み）。
