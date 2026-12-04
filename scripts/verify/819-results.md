# #819 長文メモのテンプレートを複数登録して、書く時に選んで呼び出す — 記録

設計: vault 08 ADR-195（ADR-193 の「続き」から指す）・05 差し込み口の3類型／フック登録（registerBookMemoTemplate）／標準の表・04 画面一覧（長文メモエディタの入口・テンプレートの一覧）と設定の長文メモ・07 標準同梱プラグインの確定（L493・L517 の後に ✅）。手引き `docs/plugin-dev.md`・`plugins-sample/README.md`・`docs/ui-standards.md` §1。

出どころ: #818 の完了報告へのハヘロの返信「テンプレートを登録する機能が欲しい。いくつか保存して呼び出せる形」（2026-12-02 09:14）。

## ハヘロの返事（step1 の tp）

- 聞いたのは2つだけ：問1 管理の場所／問2 選んで入れる操作。置き場・形・forNew は結果だけ伝えた。
- 返事「どっちもアでよい」（2026-12-05 01:34）＝問1ア（エディタの右上の入口から管理へ・設定からも）・問2ア（新しいメモには既定が自動で入る・途中でも入口から選んで入れる・書いた後はカーソルの所に足す）。
- 頁：`_vault-work/819/hahero/長文メモのテンプレート案20261202/`（調査と判定は `_vault-work/819/01_判定と調査.md`）。

## 判定 U1〜U7（step1 で固定・step6 で実画面で数え直した＝390×844・iPhone 相当の UA・chromium・`_vault-work/819/u-step6.json`）

| | 判定 | 結果 |
|---|---|---|
| U1 | 新しい長文メモに既定のテンプレートが0手で入る | ○ 0手（E2E 1・4） |
| U2 | 別のテンプレートを入れる：エディタから2手以内・未編集は入れ替え・書いた後はカーソルの所に足す | ○ 2手（入口→行・step6 で数えた）。入れ替え・足すとも E2E 5 |
| U3 | 管理の画面へ：エディタから2手以内・設定から3手以内 | ○ エディタから2手（入口→テンプレートを管理）・設定から3手（設定→長文メモ→テンプレートを管理）。行き先はコアの全画面の面（モック m3 の形）。step6 のやり直しで数えた |
| U4 | スマホで作った物が別の端末でも出る | ○ 2台目の context でシートに2行（E2E 2・3） |
| U5 | 390幅ではみ出し無し・押す所44px以上・道具の段8個のまま | ○（理由つきの例外1つ）scrollWidth は6つの画面とも 390・入口 44×44（x260・y43）・一覧の行と「テンプレートを管理」・管理の面（一覧・編集とも）の44px未満は0・段は8個。例外＝シートの × `#book-memo-tpl-close` が 32×32：アプリ共通の `.modal-close` の大きさで、他のモーダルと同じ見た目を優先した（②判断 2026-12-05）。44未満の他の物（キャンセル/完了 36 高・設定の select 34 高）は #819 より前からある共通の部品 |
| U6 | 直す・消しても書いた長文メモは変わらない／無効でコアの雛形 | ○ 消しても .md は1字も変わらない（E2E 6）・無効で `# 題名`（E2E 7） |
| U7 | 同じ操作は同じ見た目（シート・戻る・閉じる・消す確かめは共通部品） | △ シートは管理役（sm・narrow:'fit'）・Surface の段・既存の btn。消す確かめはプラグインの API に確かめの部品が無いので「本当に消す」の2度押し |

## 口の形（コア・step2 bd7625ad）

- `api.registerBookMemoTemplate({ id, label?, build, forNew? })`：`forNew`（省略時 true）を加算。新しいメモ（`getBookMemoTemplateBody`）は forNew の物だけを辞書順で見る。forNew を書かない登録の動きは #818 と同じ。
- `getBookMemoTemplateList()`（`{key, label, pluginId, forNew}`・辞書順）・`buildBookMemoTemplateBodyByKey(key, book)` を足した。守りは `_buildBookMemoTemplate` に括り出して共通。
- 版の印 `api.bookMemoTemplateApi = 2`。
- 管理の面（step6 のやり直し・②差し戻し「1ア のモック m3 と違う」）：一覧の「テンプレートを管理」と設定→長文メモの「テンプレートを管理」は、コアの全画面の面 `#book-memo-tpl-page`（頭「← 戻る／長文メモのテンプレート」・管理役 full・Surface の段）を開き、中に登録したプラグインの `registerSettings` を `render(host, api, { surface: 'page', setHeader })` で描く。プラグインの有効のトグル・アイコン・版の札は出さない（設定→プラグインの入口は今の形のまま）。編集は同じ面の中で、頭は「← 戻る／テンプレートを直す（新しいテンプレート）」、← 戻る・Esc で一覧へ。一覧の ← 戻る・Esc で面を閉じて元の所（エディタ・設定）へ。
- 足す位置（step6 のやり直し）：今の行を割らず、カーソルの行の末尾の後ろ（次の行の頭）に前後を空行1つで区切って足す（E2E 5 で行の途中にカーソルを置いて確かめる）。
- 面：入口 `#book-memo-tpl-btn`（登録が1つ以上の時だけ・完了の左・44×44）→ シート `#book-memo-tpl-modal`（index.html・管理役 sm・narrow:'fit'・Surface の段）。「テンプレートを管理」は登録したプラグインが `registerSettings` を持つ時だけ → `_openPluginSettings(pluginId)`。設定→長文メモに `#longmemo-tpl-row`。

## データの形と置き場（step3 b6a14866）

- `api.getConfig()/setConfig()` → `userData.settings.pluginConfig['memo-templates']` → `saveUserData` → 保存先の **`private/settings.json`**（`_commonSettings`。`DEVICE_SETTING_KEYS` に無い＝同期する側）。
- 形 `{ v: 1, templates: [{ id, name, body }], defaultId }`。templates が無い間は組み込み `reading-memo`「読書メモ（記事向け）」（要点・感想・引用）を★既定とみなし、起動・管理の画面を開いただけでは書かない。`defaultId: null`＝既定なし（コアの `# 題名`）。
- 上限：名前1〜40字（同じ名前不可）・本文1〜10000字・30個。id は `t`＋時刻の36進＋乱数4字（名前を変えても変わらない）。
- テンプレートごとに登録（forNew は id===defaultId）。変えたら全部 remove して付け直す。他の端末の変更は `books:changed`・`sync:completed` で付け直す。古いコアには既定の1つだけを forNew 無しで登録。

## 試験

- 単体 `tests/unit/plugin-book-memo-template-819.test.js`（18本・コアの口と一覧）・`tests/unit/memo-templates-plugin-819.test.js`（23本・本物の forPlugin に activate を通し管理の画面を押す）。2本で 41 passed（2026-12-05 02:00）。
- E2E `tests/e2e/memo-template-819.spec.js`（ハブの模擬・起動の読込から）：1 初めて／2・3・4 作ると保存先に届く・2台目に出る・既定を変える・既定なし／5 途中で入れる（入れ替え・足す・既存は足すだけ）／6 直す・消す（1度目でキャンセルなら残る・.md は不変）／標準操作（Esc・枠外で一覧だけ閉じる）／7 無効／9 外部エディタ（この端末のフォルダの模擬・chromium だけ）／8 0.3.0 → 更新する。chromium＋webkit で 15 passed・1 skipped（webkit の 9）。
- 書き換え：`memo-template-818`（describe 名から v0.3.0 を外す）・`standard-plugins-809`（入口が見える）・`plugin-contract-809`（bookMemoTemplateApi===2・forNew:false）・`playwright.config.js`（webkit の一覧に 819）。fixture `tests/fixtures/plugins/memo-templates-0.3.0/`。

## 届け方

- 新しい仕組みは足していない。配った先（ハヘロの本番を含む）は ADR-191（#815）の「設定 → プラグイン → 更新あり → 更新する」（sha256 で判定）で 0.4.0 が届く（E2E 8）。再読込なしで入口が出て、組み込みの1つが★。

## 戻し方

- 配布（`plugins-sample/memo-templates/`）を revert すると、配った先には「更新あり」で 0.3.0 に戻る（作ったテンプレートは pluginConfig に残るが使われない）。
- プラグインを無効にすれば、入口が出ずコアの雛形（`# 題名`）。

## 変えなかった物

- 道具の段の8個（2026-10-13 決裁）。入口は段ではなくヘッダー。
- `STANDARD_PLUGIN_IDS`（標準5個のまま）。
- ハヘロの保存先には書いていない。
- 外部エディタの道は既定の1つだけ（選ぶ面を挟めない）。

## 残したもの（07 に書いた）

- シートのスマホの「戻る」の打鍵は E2E に無い。standard-ops.spec.js の起動では memo-templates が読み込まれないので、打鍵は memo-template-819.spec.js に置いた。
- 設定のプラグインの札に「見た目」が付く（コアの getPluginContributions が injectCSS を 'theme' に数える）。`cf-worker/market-seed.json` の説明が #818 より前のまま。
