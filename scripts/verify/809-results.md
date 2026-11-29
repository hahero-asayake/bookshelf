# #809 プラグインの点検の結果（API 40・イベント 14・公開への差し込み・読込の道）

- 前例: `scripts/verify/402-plugin-contract.md`。点検の表の元（骨・step1〜2 の根拠）は `_vault-work/809/01_点検の表.md`。
- E2E: `tests/e2e/standard-plugins-809.spec.js`（標準5個＋reading-goal の本物・7本）／`tests/e2e/plugin-contract-809.spec.js`（試験用プラグイン probe-809 を保存先に置き、起動の読込から activate・10本）。単体: `tests/unit/plugin-api-read-file.test.js`。
- 判定の言葉: **合っている**（コード・05・手引きが一致し E2E/単体で確かめた）／**直した**（壊れていた・文書が違っていたのを #809 で直した）／**仕様を変えた**（契約を変えた・ADR-186）／**未判定**（通していない＝埋めたことにしない）。
- 設計書: 05 プラグイン仕様書（安定契約の一覧・getPluginContributions・openOverlay の reason・ストレージ節・サンプル数）／08 ADR-186／07（readPluginFile の行・plugins-sample の数・ウィジェットパッケージ）。

## A. forPlugin のメソッド（40）

| メソッド | 判定 | 根拠 |
|---|---|---|
| on・off | 合っている | 14イベントを on で受けた。off した handler は updateNote の note:updated で呼ばれない（step3「メソッドの残り」） |
| getBooks・getBook・getNotes・getNote | 合っている | step2「読み・登録の口」 |
| getBookshelves・getBookshelf・getBookshelfBySlug・getCurrentBookshelf | 合っている | step2。除外した本が books から消える (#670) は**未判定**（この点検では通していない） |
| getAmazonUrl・getProductImageUrl・effectiveAsin | 合っている | step2 |
| updateNote | 合っている | api から呼んで getNote と保存先の private/notes.json に届き note:updated が出る（step3） |
| openBook | 合っている | 本の詳細が開く（step2）。←の段 (#760〜#765) は**未判定** |
| openOverlay | 直した（文書） | ×・Esc・枠外で閉じ、onRequestClose が false なら閉じない（step2）。手引きに無かった→足した。Esc の reason は `'button'`（コアの全モーダルと同じく Esc は × を押す扱い・js/bookshelf.js の Esc 処理）。05・手引きに reason の値が書かれておらず食い違いではない→**コードは変えず、文書を今の動きに合わせた**（05 UI 拡張・docs/plugin-dev.md） |
| openBookshelf・refreshUI | 合っている | openBookshelf('manga') で今の本棚が manga に、refreshUI と合わせて ui:books-rendered が出る（step3） |
| addUIButton・removeUIButton・setUIButtonActive | 合っている | step2（1280幅・390幅） |
| registerCommand・removeCommand | 合っている | step2（⌘K） |
| registerWidget | 合っている | step1 reading-goal・step2 probe。**removeWidget は未判定** |
| registerDetailSection・removeDetailSection | 合っている | step1・step2 |
| registerSettings・getConfig・setConfig | 合っている | step1 reading-goal・step2 |
| registerBookFilter | 合っている | step1 series-grouping |
| registerActiveFilter | 合っている | 既存 active-filter.spec.js 2本（緑）。**removeActiveFilter は未判定** |
| registerExportTransform | 合っている | JSON の書き出し (exportUnifiedData) で呼ばれる（step3） |
| registerArticleLayout・registerArticleColor | 直した（文書） | 登録で例外にならない（step2）。手引きに無かった→「一覧に出るが選べない（公開側の描画が未対応）」で足した。記事エディタの「見た目」で実際に選べないかの画面の確認は**未判定**（js/screens/article-editor.js の読みだけ） |
| injectCSS・removeCSS | 合っている | step2 |
| writePluginFile | 合っている | step2 |
| readPluginFile | 仕様を変えた | 無い→null／読めない・未接続→例外（ADR-186）。単体5本・E2E（500 で例外） |

## B. イベント（14）

| イベント | 判定 | 根拠 |
|---|---|---|
| note:updated | 合っている | 短文メモの入力（step2）・updateNote（step3） |
| ui:books-rendered | 合っている | 本棚の切り替え（step2）・openBookshelf/refreshUI（step3） |
| ui:book-detail-rendered・ui:book-modal-opened | 合っている | step2 |
| book:updated | 直した（文書） | 一度も発火しない（予約）。js/plugin-api.js の一覧・05 安定契約の一覧・plugins-sample/README.md に「予約・今は発火しない」を足した（plugin-dev は元から予約と書いていた） |
| bookshelf:created・bookshelf:updated・bookshelf:removed | 合っている | 本棚の作成・名前の変更・削除（確認の箱を押す）で出る（step3） |
| book:removed | 合っている | 除外（確認の箱を押す）で `{ asin, reason:'excluded' }`（step3） |
| book:added | 合っている | 除外の取り消しで `reason:'unexcluded'`（step3）。手動追加の経路は未通し |
| export:before・export:after | 合っている | JSON の書き出しで before→after の順（step3） |
| sync:completed | **未判定** | 本棚の作成の後に出た run があったが、出ない run もあり固定できなかった（書き込みの合わせの時機による。E2E の assert は外した） |
| books:changed | **未判定** | 保存先の読み直し (_applyLoadedState) で出る。読み直しを起こす test を書いていない |

## C. 公開への差し込み・読込の道

| 行 | 判定 | 根拠 |
|---|---|---|
| publish.json の footerNote → 記事とトップの HTML | 合っている | step2（esc されて `p.pub-plugin-note` に出る） |
| 無効 (disabledPlugins) のプラグインの footerNote | 直した | `_collectPublishablePluginIds` が disabledPlugins を除外していなかった→除外した（案A・ADR-186 決定3）。E2E 緑 |
| 起動の種：manifest.json が読めない標準 (F16) | 直した | 壊れた JSON の時、利用者が直した index.js を配布の版で上書きしていた→ manifest の読めない id を `unreadableIds` に控え、書き戻しから外した（ADR-186 決定2）。E2E 2本で「その id に何も書かない」「ほかの標準は読み込まれる」を固定 |
| 起動の種：GET と HEAD が両方 500 の時にプラグインが0個 | 直した（同じ根） | 読めない標準を5個まとめた1回の syncBatch で書き戻そうとし、1件の失敗で全部落ちていた（推定・直した後にほかの標準が読み込まれることで裏付け）。F16 の直しで書き戻しの対象から外れ、dark-theme ほかが読み込まれる。1件の失敗で1回の書き戻し全体が落ちる syncBatch の性質そのものは残した（起動の種だけの問題ではない） |
| GitHub の URL から入れる道 | **未判定** | E2E が無い。github-standard-plugins.spec.js は保存先を GitHub にした時の種で、URL から入れる道ではない。URL の解釈は単体 plugin-loader-rawbase.test.js だけ |
| 05 の getPluginContributions | 直した（文書） | forPlugin に無いコアの中の口（設定の画面が使う）と書き直した |

## 確かめ（step3・2026-11-30）

- `doc809.cjs b29c348a`：「!!」0行・「forPlugin に無い名前」3文書とも「なし」（`_vault-work/809/03_doc809_b29c348a.txt`）。
- E2E（chromium）：standard-plugins-809・plugin-contract-809・plugin-seed・github-standard-plugins・active-filter・per-shelf-memo・publish-article-editor＝135 passed（step3 の2本を足す前）。足した後の 809 の2本の spec は 17 passed・`--repeat-each=2` で 34 passed。
- `npm test`：100 files・1524 passed・2 todo。
