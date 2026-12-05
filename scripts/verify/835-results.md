# #835 プラグインの削除の確認の文言を保存先に合わせる — 結果

#829（確認が2回出る不具合）の中で見つかり、#829 では範囲から外した3点を直した。

## 1. 3点の前後

| 所 | 前（origin/main 56f4022d） | 後（6b769d90） |
|---|---|---|
| 確認の題 | （無し） | プラグイン「CSV エクスポート」を削除しますか？ |
| 確認の本文 | プラグイン "csv-export" を削除しますか？／同期フォルダの plugins/csv-export/ も削除されます。 | 保存先にあるこのプラグインのファイル（plugins/csv-export/）も削除されます。 |
| 確認のボタンの字 | OK | 削除する |
| ごみ箱のボタンの title | アンインストール | 削除 |

食い違いの3点：
1. ボタンの字が「OK」だった → 「削除する」（動詞）にした
2. 本文の「同期フォルダ」がハブ・GitHub の人に合わなかった → 保存先を問わない「保存先」にした
3. title は「アンインストール」・確認は「削除」で語がそろっていなかった → 「削除」にそろえた

## 2. 保存先3種の実測（chromium・一時の台本 probe835.spec.js・3本とも passed）

| 保存先 | 前：title / 題 / ok | 後：title / 題 / 本文 / ok | 390幅の箱（前→後） | OK を押した回数 | OK の後に保存先に残った plugins/csv-export/ |
|---|---|---|---|---|---|
| ハブ | アンインストール / 無し / OK | 削除 / プラグイン「CSV エクスポート」を削除しますか？ / 保存先にあるこのプラグインのファイル（plugins/csv-export/）も削除されます。 / 削除する | 幅358・高さ159 → 幅358・高さ196 | 1 | 0 |
| GitHub | 同上 | 同上 | 同上 | 1 | 0 |
| この端末のフォルダ | 同上 | 同上 | 同上 | 1 | 0 |

- どの保存先でも文は同じ（保存先での分岐はコードに無い）。どの保存先でも OK の後に保存先から plugins/<id>/ が消える＝本文の「保存先にある…も削除されます」は3つとも事実。
- 390幅：箱は左右16pxずつ空いてはみ出し無し。題は「…削除します／か？」と2行に折り返す（字は切れない）。本文のパスは「plugins/csv-／export/」で折り返す。
- 「手動でインストール」の説明：1280幅は2行（幅591・高さ41）、390幅は4行（幅253・高さ82）。字は切れない。

## 3. 決めた形と理由

- **「削除」にそろえる**：アプリの他の消す操作は全部「削除」（本棚・記事・アカウント）。アイコンはごみ箱。同じ印の他のボタンの title も「削除」（js/screens/article-editor.js L2724 のタグの×・L3125 のブロックの削除）。設計書 04 もこのボタンを「削除」と書く。用語表（docs/ui-terms.json）はカタカナ語を避ける向き。
- **保存先で文を分けず「保存先」と言う**：同じ画面の他の文が既に「保存先」と言っている（「先に「同期」で保存先を接続してください」等）。3つとも起きる事は同じ（保存先から plugins/<id>/ が消える・上の実測）。分けると、保存先の呼び名を返す口を新しく作る事になり、文と確かめる組が3つに増える。ハブの人にはパスが馴染まないので「このプラグインのファイル」と言い、パスはかっこに入れた。
- **題・本文・ボタンの形**：隣の「更新する」（#815・`_acceptStandardUpdateFromUi`）と同じ＝題が問い・本文が起きる事・ボタンが動詞。カードに出ている名前（manifest.name）で聞く（前は id で聞いていて、カードの字「CSV エクスポート」と違った）。名前は `listInstalledPlugins()` の控えから取る（一覧を描いた後なので通信は増えない）。

## 4. そろえた範囲（設定 → プラグインの画面の中の4か所）

| # | 所 | 前 | 後 |
|---|---|---|---|
| 1 | 削除の確認（uninstallPluginById） | 上の表 | 上の表 |
| 2 | ごみ箱のボタンの title | アンインストール | 削除 |
| 3 | 削除の後の描き直しの失敗の知らせ（try が包むのは `_applyHeaderLayout` と `_renderPluginListSection` だけ） | アンインストール失敗: … | 一覧の更新失敗: … |
| 4 | 「手動でインストール」の説明 | 同期フォルダの plugins/<プラグインid>/ に … | 保存先（この端末のフォルダ・GitHub）の plugins/<プラグインid>/ に … |

- 4 はハブに手でファイルを置く手段が無いため、置ける保存先を名前で言った。呼び名は同じ設定の「本のデータの保存先:」の選択肢（「この端末のフォルダに保存」「自分の GitHub リポジトリに保存」）に合わせた。
- 変えていない物：クラス名 `.plugin-card-uninstall`・`data-uninstall-plugin`・関数名・コードのコメントの「アンインストール」（E2E のセレクタと内部の名前）。削除そのものの失敗の知らせ「削除失敗: …」。
- 確認を出す所は uninstallPluginById の中の1か所のまま（#829 の決まりを保つ）。

## 5. 直さない物の表（今回は直さず②へ上げる）

| 印 | 場所 | 今の字 | どの保存先の人に出るか | 直すならどうするか |
|---|---|---|---|---|
| (a) | js/bookshelf.js L6597 | Obsidian で開くために vault 名を設定します／同期フォルダが vault 自体: … | この端末のフォルダ（Obsidian で開く時だけ） | 事実とは合う。呼び名を1つに決める（「この端末のフォルダ」等）なら一緒に直す |
| (a) | js/bookshelf.js L6622 | 同期フォルダの ${fullPath} を OS のエクスプローラ等で開いてください。 | この端末のフォルダ | 同上 |
| (a) | index.html L473・L686 | 保存フォルダ／保存フォルダで自分で開く（この端末保存のときだけ） | この端末のフォルダ | この端末のフォルダの呼び名が「同期フォルダ／保存フォルダ／この端末のフォルダ」の3つに揺れている。1つに決めて用語表へ |
| (b) | index.html L640・L655・L659・L664、settings.js L2121・L2706・L2713 | インストール済みプラグイン／リポジトリURLからインストール／インストール／手動でインストール／…をインストールしました／インストール失敗 | 全員（プラグインの画面） | 入れる方の語が「インストール」と「導入」に割れている。どちらかに決めてそろえる |
| (b) | settings.js L2234-2272、js/plugin-loader.js L396、index.html L654 等 | 導入済み／導入／導入中…／「…」を導入しました／導入に失敗／信頼できる配布元のものだけを導入してください | 全員 | 同上 |
| (c) | js/exporter.js L53、js/plugin-api.js L872・L885、js/plugin-loader.js L404 | 同期先が未接続です | 保存先が未接続の人（エラーの知らせ） | 「同期先」→「保存先」、文の形もそろえる（例「保存先が未接続です」） |
| (c) | js/plugin-loader.js L215・L274・L461 | 同期先未接続 | 同上 | 同上 |
| (d) | js/bookshelf.js L1703・L3314・L3460・L6206・L6615・L7195 | ボタンの字を付けていない確認（字は「OK」） | 全員／各保存先 | 1件ずつ文と合わせて動詞にする |
| (d) | js/screens/settings.js L119・L721・L953・L1234・L1246 | 同上。L119（この端末のフォルダへ切り替え）と L1234（ログアウト）は文の中に「OK を押すと…」と在る | 全員／ハブ | 字だけ替えると文と食い違う＝文と一緒に直す |
| (d) | js/plugin-loader.js L402 | 同上（URL からのインストールの確認） | 全員 | 同上 |
| (e) | docs/plugin-dev.md（6か所）・plugins-sample/README.md（2か所） | 同期フォルダ | 開発者向けの文書 | #831 が整理中なので触らない |
| (f) | vault 04_画面設計書 L304 | 同期フォルダ plugins/<id>/ | 設計書（画面の文の写しではない） | vault の設計書は今回書き換えない（04・05・21 に削除の確認の文の記述なし・07 に該当の行なし） |

- (d) の数え方：`js/` の `confirmDialog(` の呼び出し 33 件（複数行も含めて括弧の対応で数えた）のうち、okLabel の無い物が 14 件。うち2件は部品の側（js/ui-feedback.js L5 のコメントの例・js/ui/confirm-guard.js L57 の受け渡し）なので、画面に出る確認は 12 件（計画時の数と同じ。複数行で書かれた呼び出しは全部 okLabel 付きだった）。

## 6. E2E の直し

- tests/e2e/plugin-uninstall-829.spec.js の (a) を、ボタンの title が「削除」・`.cfm-title`・`.cfm-message`・`.cfm-ok`「削除する」・箱の字に「同期フォルダ」「アンインストール」が無い、を見る形にした。直す前のコードで赤（title の Received「アンインストール」）を見てから直した。
- tests 全体を `削除しますか|同期フォルダ|アンインストール|cfm-message|cfm-title` で grep：プラグインの削除の確認を期待値にしているのはこの spec だけ。
- 流した：plugin-uninstall-829・plugin-standard-update-815・plugin-seed（chromium）＝13 passed。
- 新しい spec は足していない（保存先で文を分けないので、ハブの1本で戻りを検出できる）。

## 7. 画像の場所（リポジトリの外・作業の置き場）

- 後：`_vault-work/835/shots/after/`（hub・github・local の 1280 と 390 の6枚＋「手動でインストール」の hint-1280・hint-390）
- 前：`_vault-work/835/shots/before390/`（origin/main 56f4022d の写しで同じ台本を流した6枚）・`_vault-work/835/plan/before/`（計画時 803fdfd3 の 1280 の3枚）

## 8. #830・#831 が読む行（こちらが触った行・6b769d90 の時点）

- js/screens/settings.js L2152：ごみ箱のボタン `…plugin-card-uninstall" data-uninstall-plugin="${id}" title="削除">`（title の1語だけ変えた）。「標準機能5個」のコメントは L2141（触っていない）。
- js/screens/settings.js L2740-2763：`uninstallPluginById(id)`。確認は L2741-2751（コメント2行＋名前を取る2行＋confirmDialog＋if (!ok) return）、描き直しの失敗の知らせは L2761 `'一覧の更新失敗: '`。
- index.html L666：「手動でインストール」の説明 `<small class="plugin-install-hint">保存先（この端末のフォルダ・GitHub）の <code>plugins/…`。`.plugin-dev-link` の行（#831）は L671 で、触っていない。
- index.html L1731：`js/screens/settings.js?v=2026120602`。

## 9. commit・検証の数・戻し方・重なり（step3・push の前）

commit（origin/main 56f4022d の上・push 前）：
- 6b769d90 fix(plugin): プラグインの削除の確認を、何が起きるか分かる文とボタンにする（#835）
- 13623db1 docs(verify): #835 の結果（3点の前後・保存先3種の実測・決めた形と理由・直さない物の表）を書く
- （この節を足す docs(verify) の commit・push の前に作る）

rebase：03:18 の fetch で origin/main は 56f4022d のまま（#829 の後に動きなし）＝rebase は不要だった。`settings.js?v=` は origin/main 2026120601 → 2026120602（check:version OK）。

検証の数：
- `npm run lint`：12 本中 0 本失敗
- `npm test`：112 files・1791 passed・2 todo・失敗 0
- plugin-uninstall-829・plugin-standard-update-815・plugin-seed（chromium）：13 passed
- `scripts/verify/e2e-diff-main.mjs`（全件の比べ・base origin/main 56f4022d・work 13623db1）：E2E は base・work とも 1520 通過・0 失敗・592 skip。新しく落ちた 0・新しく通った 0・両方で落ちた 0。Unit も3表とも 0。画像の差分 0/54。除外は sort-perf-budget の1件（既定）

戻し方：6b769d90 を revert すれば、確認の文・ボタンの字・title・2つの説明文が元に戻る（E2E の期待値も同じ commit で戻る）。revert した時は index.html の `settings.js?v=` を、その時点の origin/main より大きい値に上げ直す。

重なり（03:18 の時点で origin/main に入っていたか、題で確かめた）：
- #830（settings.js の「標準機能5個」のコメント L2141・index.html）：未着。こちらが触ったのは L2152 の title の1語、L2740-2763 の uninstallPluginById、index.html の L666 と L1731。#830 が後から rebase する時、L2141 のコメントは L2152 と別の行なのでぶつからない見込み（`?v=` の行だけ上げ直しが要る）
- #831（index.html の `.plugin-dev-link` L671）：未着。こちらの L666 とは別の行
- #834（index.html の記事まわりの `?v=`）：未着。`settings.js?v=` の行と隣り合うなら、後から入る側が自分の行だけ上げ直す
- #815：コードは main に入り済み（50222cba 等）。こちらはその後の版の上で作った

## 10. 本番の確かめ（2026-12-06 03:31〜）

- push：`56f4022d..1e6f3a68`（main）。本番 https://asayake.org/bookshelf/ の index.html は push から約1分で `settings.js?v=2026120602` になった。
- (1) 配信された `js/screens/settings.js?v=2026120602` を curl で取った：`okLabel: '削除する'`・「保存先にあるこのプラグインのファイル」・`title="削除">` がそれぞれ1件。「同期フォルダ」「アンインストール」はコメント以外に0件。配信された index.html の「手動でインストール」の説明は「保存先（この端末のフォルダ・GitHub）の <code>…」になっている。
- (2) 本番の頁へ向けて `tests/e2e/plugin-uninstall-829.spec.js`（新しい文の期待値を含む）と一時の撮影台本を流した（`PLAYWRIGHT_BASE_URL=https://asayake.org/bookshelf/`・保存先は helpers/plugin-store.js の模擬＝本物の保存先・プラグインには触れていない）＝5 passed。本番の確認の箱は、題「プラグイン「CSV エクスポート」を削除しますか？」・本文「保存先にあるこのプラグインのファイル（plugins/csv-export/）も削除されます。」・ボタン「削除する」。
- 画像：`_vault-work/835/shots/prod/prod-confirm-390.png`（本番の 390 幅の確認の箱）。
