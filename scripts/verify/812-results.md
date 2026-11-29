# #812 syncBatch の「1件の失敗で同じ回の書き込みが全部落ちる」点検

起点: origin/main 62211629（#809 step1〜4 の5本を含む・2026-11-30 06:19 に fetch して題で確認）。
行番号はこの版のもの。

## 1. 仕組み

### 1-1. 流れ

`BookshelfStorage.syncBatch`（js/storage.js:507）→ `serialWrite`（待ち行列・#667）→ `_syncBatchNow`（js/storage.js:514）。

- adapter がまとめ保存を持つ（`beginBatch`・`commitBatch` がある＝ハブ・GitHub）: 全件を `addBatchEntry`/`addBatchDelete` に積み、`commitBatch` を **1回** 呼ぶ。throw したら `discardBatch` して、そのまま呼び出し元へ throw（js/storage.js:543-546）。**件ごとの成否は返さない**。
- 持たない（ローカル）: 1件ずつ順に `writeJSON`/`writeText`/`deleteFile`（js/storage.js:549-557）。途中の1件が throw すると、そこで止まる＝**前は書かれ、後ろは書かれない**。版の印（sync-stamp）は最後なので書かれない。

### 1-2. 保存先3種 × 1件の失敗の入り口

| 記号 | 保存先 | 入り口（関数・行） | 1件の失敗で起きる事 | 同じ回の他の件 | テスト |
|---|---|---|---|---|---|
| H1 | ハブ | `_resolveBatchEntry`（js/hub-adapter.js:310）の送る前の HEAD。ETag の控えが無い件ごとに打ち、404 以外の失敗で `throw this._err(head, ...)`（:322）。`_prepareBatchEntries`（:300）の `Promise.all` が落ちる | POST /data/batch を **1本も送らない** | 全部入らない | ✅ `H1 ハブ: …HEAD plugins/b/manifest.json だけ 500 → …9件とも保存先に無い` |
| H2 | ハブ | `_recoverBatchConflictAndRetry`（js/hub-adapter.js:374）。412 の後、衝突した件のどれか1件でも合わせられなければ `HubRemoteChangedError`（:432）。合わせる前の GET が 404 以外の失敗でも throw（:388） | 送り直しを1本も送らない | 全部入らない（1本目の POST は段階1で 412＝何も書いていない） | 未実行（コードの読み） |
| H3 | ハブのサーバ | `writeBatchConditional`（cf-worker/asayake-hub.js:675）。段階1＝1件でも版が違えば何も書かず 412。段階2＝1件書けないと書けた分を戻して 412・戻せないと 409 `partial:true`（:751）。`handleBatch`（:634）はパスの検証も書き始める前に全件 | 全部か無し（戻せない時だけ一部残り） | 全部入らない | 既存 tests/unit/hub-batch.test.js 等（本イシューでは足していない） |
| G2 | GitHub | `_assertBatchNotStale`（js/github-adapter.js:476）。1件でも他で変わっていれば `GitHubRemoteChangedError`（:498） | blob・tree・commit を作らない | 全部入らない | 未実行（コードの読み） |
| G3 | GitHub | `commitBatch`（js/github-adapter.js:360）の blob 作成。1件が失敗すると `throw this._batchError(blobRes, 'create blob …')`（:414） | tree・commit・ref を作らない | 全部入らない | ✅ `G3 GitHub: …blob だけ 500 → …9件とも保存先に無い` |
| G4 | GitHub | ref の更新が 422（js/github-adapter.js:453）→ `GitHubConflictError`。get ref・get commit・create tree・create commit の失敗も同じく throw | commit は作ったが ref が進まない＝保存先は変わらない | 全部入らない | 既存 tests/unit/storage-serial-write.test.js の前提の1本（422）。1件単位の失敗ではない |
| L1 | ローカル | `_syncBatchNow` の順次書き（js/storage.js:549-557）→ `LocalFSAdapter.writeJSON`/`writeText` | そこで止まる | **前は残り・後ろは無い**（逆向きの欠け）。印も書かない | ✅ `L1 ローカル: …plugins/a の3件は残り、b の残り2件と c の3件は書かれない` |

同じ型（順次書き＝L1）は `migrateFromLegacy`（js/storage.js:298-308）と `_initEmptyNow`（js/storage.js:320-）にもある（adapter.writeJSON を順に呼ぶ・まとめ保存を通らない）。テストは tests/unit/storage-init-empty-batch.test.js（全件書けた時の中身を見る・途中失敗は見ていない）。

ハブのサーバの `writeBatchUnconditional`（cf-worker/asayake-hub.js:660）は期待 ETag の無いバッチ（旧アプリ互換）用で、順に無条件で書く＝途中で落ちると L1 と同じ逆向きの欠け。今のアプリは put に ifMatch か ifNoneMatch を付ける（`_resolveBatchEntry`）ので、通常はこちらを通らない。

### 1-3. #809 の「0個」との対応

- `tests/unit/sync-batch-one-failure-812.test.js` の H1 で、**「1件の HEAD が 500 → POST 0本 → 同じ回の他の組も保存先に無い」を本物の HubStorageAdapter＋本物の cf-worker で再現した（事実）**。投げる文は `Hub API error (HEAD plugins/b/manifest.json): 500`。
- #809 (b) F16 の形（保存先に author-grouping だけ在り、その manifest.json の GET と HEAD が 500・直す前は「読めない1個＋無い4個」の15件を1回）は、この H1 と同じ入り口に当たる。ただし **#809 の E2E そのもの（起動の読込から・15件）を直す前の版で流し直してはいない**＝「#809 の0個は H1」は、仕組みは単体で再現済み・E2E の実件での再現は未実行。
- 起動の種は catch して console.warn だけ（js/plugin-loader.js:195-197）＝利用者には何も出ず、次の起動でまた同じ15件を送って同じく落ちる（読めない1件が直るまで、無い4個も入らない）。

### 1-4. 今回の単体テスト（今の動きを固定・#812 の方針で変える見込み）

`tests/unit/sync-batch-one-failure-812.test.js`（6本・緑）。独立した3組（plugins/a・b・c の manifest.json・index.js・data/state.json＝計9件）を1回の syncBatch で送り、plugins/b/manifest.json の1件だけを失敗させる。各保存先に「失敗させなければ全部入る」前提の1本を添えた。

| 保存先 | 失敗のさせ方 | 固定した今の動き |
|---|---|---|
| ハブ（H1） | fetch の模擬で HEAD plugins/b/manifest.json だけ 500（他は本物の cf-worker の fetch ハンドラ＋R2 の模擬） | throw・POST 0本・9件とも R2 に無い |
| GitHub（G3） | fakeGitHub の `st.fail` で、中身に `"name": "P-b"` を含む blob の POST だけ 500 | throw・tree/commit/PATCH 0本・head は c0 のまま・9件とも tree に無い |
| ローカル（L1） | メモリ上のフォルダの模擬で plugins/b/manifest.json の createWritable だけ throw | throw・plugins/a の3件だけ残る・sync-stamp も無い |

## 2. 呼び出し元（素の一覧）

`git grep -n "syncBatch\|commitBatch\|beginBatch\|writePluginFile" -- js cf-worker plugins-sample` の結果から、まとめ保存を呼ぶ所だけ。

| # | 呼び出し元（関数・行） | 1回に入る物 | 中身どうしの関係 | 失敗した時の扱い |
|---|---|---|---|---|
| C1 | `VirtualBookshelf.syncToObsidianFolder`（js/bookshelf.js:3868・syncBatch は :4091） | private/ の library・exclusions・notes・bookshelves/all・bookshelves・各本棚・settings・main＋本棚ファイルの削除（:4071）＋長文メモの移動と削除（:4083）＋版の印 | 1つの保存＝互いに参照する（本棚⇄蔵書・all.json⇄bookshelves.json の id） | 衝突は3択（:4099-4106）、他は `SyncFailure.classify` で状態バー・throw（:4120-4129）。手元は残る＝再試行で戻る |
| C2 | `BookshelfPluginLoader.ensureStandardPlugins`（js/plugin-loader.js:143・syncBatch は :193） | 保存先に無い標準プラグインごとに manifest.json・index.js・.seed の3件×個数 | **プラグインどうしは独立** | catch して console.warn のみ（:195-197）。次の起動でまた全部を送る |
| C3 | `installFromGitHub`（js/plugin-loader.js:282・syncBatch は :317） | 1プラグインの manifest.json＋files | 1プラグイン（揃わないと動かない） | throw（呼び出し元が表示） |
| C4 | `uninstall`（js/plugin-loader.js:362・syncBatch は :388） | 1プラグインのファイル全部の delete | 1プラグイン | throw |
| C5 | `BookshelfPluginAPI.writePluginFile`（js/plugin-api.js:779・syncBatch は :784） | 1件 | 1件だけ＝巻き添えは起きない | throw（プラグインへ） |
| C6 | `BookshelfExporter.export`（js/exporter.js:48）の `beginBatch`（:184）→ `commitBatch`（:194・serialWrite を通る :195） | 公開の生成物全部＋削除 | 1つの公開（相互にリンク） | 衝突は案内の文に変えて throw（:198-206） |

まとめ保存を通らない順次書き（L1 型）: `migrateFromLegacy`（js/storage.js:298）・`_initEmptyNow`（js/storage.js:320・呼ぶのは js/bookshelf.js:3310/3451/3590/3909）。

※ 案の比較・巻き添えの困り度・おすすめは step2 で書く。
