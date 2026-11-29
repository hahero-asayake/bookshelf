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

## 2. 呼び出し元の一覧

`git grep -n "syncBatch\|commitBatch\|beginBatch\|writePluginFile" -- js cf-worker plugins-sample` の結果から、まとめ保存を呼ぶ所だけを挙げる（step1 で洗った・行は origin/main 62211629）。「まとまり」＝一緒に成功・失敗すべき単位。

| # | 呼び出し元（ファイル・関数） | 1回に載せる物 | まとまりの数 | 起きうる入り口 | 失敗した時に利用者に見える事 | 失われ方 | 巻き添え |
|---|---|---|---|---|---|---|---|
| C1 | js/bookshelf.js `syncToObsidianFolder`（:3868・syncBatch :4091） | private/ の library・exclusions・notes・bookshelves/all・bookshelves・各本棚・settings・main＋本棚ファイルの削除（:4071・#587）＋長文メモの移動と削除（:4083・#594）＋版の印 | 本体1＋掃除（準独立）。本体は互いに参照する（本棚⇄蔵書・all.json⇄bookshelves.json の id）＝分けられない | H1・H2・H3・G2・G3・G4・L1 の全部 | 衝突（G2・H2・G4）は書き込み時の3択（:4099-4106）。他は `SyncFailure.classify`（js/sync-failure.js:29）の文が状態バーに出る（:4120） | 手元（端末の控え）に残る。`retryable` の種類は自動で再試行する（ADR-158・5秒/15秒/45秒の3回）＝**再試行で戻る**。消えない | 掃除の1件の失敗で本体も保存されない（逆も）。ただし再試行で両方戻る。L1（ローカル）だけは前半だけ書かれた状態が保存先に残りうる（次の保存で上書き） |
| C2 | js/plugin-loader.js `ensureStandardPlugins`（:143・syncBatch :193） | 保存先に無い標準プラグインごとに manifest.json・index.js・.seed の3件。標準は5個（`STANDARD_PLUGIN_IDS` :20）＝最大15件 | 最大5（プラグインどうしは独立） | H1・H2・H3・G2・G3・G4・L1 | **何も出ない**（catch して console.warn だけ・:195-197） | 利用者のデータは消えない（種は同梱物）。ただし**次の起動まで再試行しない**。失敗の原因が1個だけ続くと、他の4個も毎回入らない＝**欠けたまま気づかない**（#809 の「0個」） | **有り（唯一）** |
| C3 | js/plugin-loader.js `installFromGitHub`（:282・syncBatch :317） | 1プラグインの manifest.json＋files | 1 | 同上 | toast「インストール失敗: …」（js/screens/settings.js:2711） | 保存先は変わらない。利用者がやり直せる | 無し（全部か無しかが正しい＝途中までだと壊れたプラグインが残る） |
| C4 | js/plugin-loader.js `uninstall`（:362・syncBatch :388） | 1プラグインのファイル全部の delete | 1 | 同上（H1 の delete は 404 なら外す） | toast「削除失敗: …」（js/screens/settings.js:2746） | 保存先は変わらない。やり直せる | 無し |
| C5 | js/plugin-api.js `writePluginFile`（:779・syncBatch :784） | 1件 | 1 | 同上 | プラグインへ throw（見せ方はプラグイン次第） | プラグインが受ける | 無し |
| C6 | js/exporter.js `export`（:48）の `beginBatch` :184 → `commitBatch` :194（serialWrite を通る :195） | 公開の生成物全部（記事・一覧・絵）＋削除 | 1（相互にリンクする） | GitHub の公開先＝G2 相当は無し（公開は生成物）・G3・G4 | 衝突は案内の文に変えて throw（:198-206）。公開の画面に出る | 生成物なので公開し直せば戻る | 無し |

まとめ保存を通らない順次書き（L1 型）：`migrateFromLegacy`（js/storage.js:298）・`_initEmptyNow`（js/storage.js:320・呼ぶのは js/bookshelf.js:3310/3451/3590/3909）。どちらも「1つの保存先の初期の形」＝1まとまりで、独立した物の巻き添えは無い（途中で落ちると前半だけ残る）。

**結論：独立した物を1回にまとめて巻き添えが起きるのは C2（起動の種）だけ。** C1 の掃除は準独立だが、失敗しても再試行で戻るので、巻き添えの実害は「その回の保存が遅れる」だけ。

### 2-1. 事実として添える（#809 の「0個」と保存先の違い）

- #809 の「0個」は**ハブの H1**（送る前の HEAD の1件が 500 → POST 0本）。step1 の `H1 ハブ` のテストで、本物の HubStorageAdapter＋本物の cf-worker で仕組みを再現した（事実）。#809 の E2E そのもの（起動の読込から15件）は直す前の版で流し直していない。
- **GitHub の保存先（ハヘロの本番）には「送る前の HEAD」が無い**（`commitBatch` js/github-adapter.js:360 は ref→commit→（削除があれば tree の一覧）→古い版の照合→blob の順）。GitHub で1件の失敗が起きるのは G2（古い版の照合）と G3（blob 作成）。G3 は step1 の `G3 GitHub` のテストで再現した。G2 は未実行（コードの読み）。

## 3. 案の比較とおすすめ

### 3-1. 数（初回の種＝標準5個・15件。step1 の模擬で実測）

`tests/unit/sync-batch-one-failure-812.test.js` の模擬（ハブ＝本物の cf-worker＋R2 の模擬／GitHub＝fakeGitHub。GitHub は tree の控えの取得を差し替えて0本にしている）に、5個×3件の種を流して数えた（一時の数え用テストは _trash/tmp812count.test.js に退避・commit しない）。「1件失敗」＝author-grouping の manifest.json だけ毎回失敗する（ハブ＝HEAD 500／GitHub＝blob 500）。案B の流し直しは「全部で1回 → 落ちたら1個ずつ」を呼び出し側で真似た。

| 場面 | 保存先 | 今 | 案A（1個＝1回） | 案B（まず1回・落ちたら1個ずつ） |
|---|---|---|---|---|
| 通常 | ハブ | 要求16本（HEAD 15・POST 1）・15件入る | 要求20本（HEAD 15・POST 5）・15件 | 今と同じ（16本・POST 1） |
| 通常 | GitHub | 要求20本・**commit 1**・15件 | 要求40本・**commit 5**・15件 | 今と同じ（20本・commit 1） |
| 1件失敗 | ハブ | 要求6本（HEAD 6＝1回目の6本並列の束で止まる）・POST 0・**0件** | 要求19本（HEAD 15・POST 4）・12件（4個） | 要求25本（HEAD 21・POST 4）・12件（4個） |
| 1件失敗 | GitHub | 要求3本・commit 0・**0件** | 要求35本・commit 4・12件（4個） | 要求38本・commit 4・12件（4個） |

（実測は模擬の上の数。本物の GitHub は ref の取り直しや tree の控えの取得が加わる＝本数は増えるが、案どうしの差の向きは同じ見込み。）

### 3-2. 比較

| 軸 | 案A その場で分ける | 案B 共通の口（まとまりを渡す） | 案C adapter で部分成功 | 案D 直さない |
|---|---|---|---|---|
| データが消えないこと（巻き添えの解消） | 解消（C2） | 解消（C2） | 解消（全呼び出し元） | 解消しない（設計書に「まとめない」と書くだけ） |
| 保存先の履歴（GitHub の commit 数）・通信 | 通常時も**種の commit が1→5本**・ハブの POST 1→5回 | **通常時は今と同じ**（commit 1・POST 1）。失敗した時だけ1個ずつ | 通常時は今と同じ | 今と同じ |
| 版の衝突検出との相性 | 触らない（1回ずつは今と同じ syncBatch） | 触らない。衝突・認証切れ等は流し直さず、今と同じ1つの例外を throw | **崩れる**：蔵書で library と本棚が食い違いうる／版の印を進める条件／3択の前提（保存先はまだ変わっていない）。ハブはサーバ（handleBatch）も変える＝本番デプロイが要り、#808 と同じファイル。ADR-157 の却下理由（「1回の保存の全部か無しかが崩れる」）を覆す | 触らない |
| 手間 | 小（plugin-loader.js だけ） | 中（storage.js に口を1つ＋種の呼び方を変える＋単体・E2E） | 大（adapter 3種＋サーバ＋C1 の後処理） | 極小 |

### 3-3. 案B の細目（推奨で決める）

- 口：`BookshelfStorage.syncGroups(groups, opts)`（名前は仮）。`groups = [{ key, entries }]`。まず全部を1回の `syncBatch` で送る。成功なら全部 ok。落ちたら、その例外で「流し直すか」を決め、流し直す時はまとまりごとに `syncBatch` を1回ずつ呼ぶ。戻り値は `{ key, ok, error }[]`。行列（serialWrite）は1回ずつ通る（今の syncBatch と同じ・#667）。
- 流し直さない失敗（1回目の例外をそのまま throw）と `SyncFailure.classify` の対応：

| 例外（name・形） | classify の kind | 流し直す？ | 理由 |
|---|---|---|---|
| GitHubRemoteChangedError・GitHubConflictError・HubRemoteChangedError・HubConflictError（`StorageAdapter.isRemoteConflict`） | （3択の扱い・C1 では classify の前に分岐） | しない | 保存先が他で変わった＝小分けにしても同じく衝突する。3択の前提を崩さない |
| HubAuthError・GitHubAuthError | auth | しない | 全部が同じく落ちる |
| HubQuotaError | quota | しない | 全部が同じく落ちる（小さいまとまりだけ通ると容量の判断がぶれる） |
| ハブの 409 partial（`hub batch write failed on server (partial compensation)`・js/hub-adapter.js:336） | network（今は区別なし） | しない | サーバ側が戻せなかった状態＝盲目的に再送しない（今の決まり）。名前で見分けられるよう、例外に印（name か code）を付ける |
| 時間切れ・通信が無い（`navigator.onLine === false`・「通信がタイムアウトしました」） | network | しない | 全部が同じく落ちる＝流し直しは要求の無駄 |
| SyncHoldError | sync-conflict / load-conflict | しない | 止めている間は書かない |
| それ以外（サーバの 5xx・blob の失敗・HEAD の失敗・ローカルの書き込みの失敗＝H1・G3・L1） | network / write | **する** | 1件だけの失敗でありうる＝まとまりごとなら他は入る |

- 使うのは C2 だけ。C1・C3・C4・C5・C6 は今と同じ（1まとまりの syncBatch / commitBatch）。
- C2 の失敗の見せ方は今と同じ（console.warn だけ）。入らなかったまとまりは次の起動で補う（今と同じ）。#809 の「読めない manifest は書き戻さない」（`unreadableIds`）は戻さない。

### 3-4. おすすめ：案B

- 通常時の commit 数と通信を今と変えない（3-1 の「通常」が今と同じ）。案A は新しい保存先を作るたびに GitHub の履歴に種の commit が5本並び、ハブの POST も5回になる。
- 版の衝突検出（`_assertBatchNotStale`・ifMatch・3択・版の印・sha と ETag の控えの覚え直し）に触らない＝流し直すのも今と同じ syncBatch。
- 巻き添えの起きる唯一の所（C2）を消せる。1件失敗の時は案A と同じく4個が入る（3-1）。
- 案C は ADR-133・ADR-157 の「全部か無しか」を崩し、本番デプロイも要る。②の承認（蔵書・導入・削除・公開の全部か無しかは変えない）とも合わない。

### 3-5. 蔵書の掃除の同乗（C1）

変えない、が見立て。掃除を別の回に分けると保存のたびに GitHub の commit が増える（掃除がある回は1→2本）。掃除の1件が失敗しても、本体と一緒に再試行で戻る（ADR-158）＝利用者のデータは消えない。本棚ファイルの削除・長文メモの移動は、本体（bookshelves.json・notes）と同じ回に揃っている方が、保存先の形が食い違わない。

### 3-6. ②に決めてほしい事

1. どの案か（推奨＝案B）。
2. 蔵書のまとめ保存（C1）に掃除（本棚ファイルの削除・長文メモの移動と削除）を同乗させたままでよいか（推奨＝変えない）。

## 4. 直した物と確かめ（step3・step4・案B）

②の決定（2026-11-30 06:26）：案B・使うのは C2 だけ・C1 の掃除の同乗は変えない・流し直しの可否は 3-3 の表のとおり。

- `BookshelfStorage.syncGroups(groups, { message })`（js/storage.js）：`groups=[{ key, entries }]` → `{ ok:[key], failed:[{ key, error }] }`。まず全部を1回の syncBatch。落ちたら `BookshelfStorage.isGroupRetryable(err)` で決め、流し直す時はまとまりごとに syncBatch を順に呼ぶ（行列は1回ずつ通る・行列の外で呼ぶ）。stamp・withMerged は受けない。
- 流し直さない名前は `BookshelfStorage.NO_GROUP_RETRY_NAMES`：HubAuthError・GitHubAuthError・HubQuotaError・HubBatchPartialError・SyncHoldError に加え、ローカルの NotFoundError・InvalidStateError・NotAllowedError・SecurityError（classify で folder-missing/permission＝retryable:false の種類。3-3 の表の「それ以外」から外した＝フォルダが無い・許可が無いは全部が同じく落ちる）。衝突は `StorageAdapter.isRemoteConflict`、時間切れは文「タイムアウトしました」、通信が無いは `navigator.onLine === false`。
- ハブの 409 partial に印 `name='HubBatchPartialError'` を付けた（js/hub-adapter.js `_commitBatchOnce`）。文は変えていない＝classify は今と同じ network。
- `ensureStandardPlugins`（js/plugin-loader.js）：id ごとに1まとまり（manifest.json・index.js・.seed）で syncGroups へ。failed は id と理由を console.warn（文「標準機能シードの書き込みに失敗」を保つ）。ok が1つでもあれば `_installed = null`。#809 の unreadableIds は戻していない。
- 変えていない：syncBatch・syncToObsidianFolder（C1）・installFromGitHub（C3）・uninstall（C4）・writePluginFile（C5）・公開（C6）。

### 4-1. テスト（tests/unit/sync-batch-one-failure-812.test.js・29本緑）

| 印 | 見ている事 |
|---|---|
| H1・G3・L1 | syncBatch そのものは今と同じ（蔵書・導入・削除・公開の経路の固定として残す） |
| S1 ハブ | 失敗なし＝POST 1本で全部 ok／HEAD 500 → a・c が在り b だけ failed／流し直しは discard の後に始まり、まとまりごとの POST に他の件が混ざらない（begin→commit:9→discard→begin→commit:3…）／409 partial は HubBatchPartialError で POST 1本だけ／まとまり1つは throw |
| S2 GitHub | blob 500 → a・c の2 commit、b は無い |
| S3 ローカル | b が書けなくても c まで書く |
| S4 | 3-3 の流し直さない失敗12種＋通信が無いは commit 1回で throw／素の Error は 1＋3回送って throw しない |
| S5 起動の種 | 1個の HEAD 500 でも残り4個の3件ずつが在る・落ちた id が警告に出る・_installed を捨てる／失敗なしは POST 1本 |

赤の確認：直す前に流して 29本中22本が赤（`syncGroups is not a function`）。直した後 `npm test` 1629 passed・0 failed。

### 4-2. 起動の読込から通す E2E（step4）

- `tests/e2e/plugin-seed-one-failure-812.spec.js`（helper `tests/e2e/helpers/plugin-store.js` は変えずに使用）。保存先＝ハブの模擬に標準を置かずに起動し、`plugins/dark-theme/index.js` の HEAD だけ 500（GET は 404＝無い。#809 の unreadableIds の道に入らない形）。
  - 期待：同じ起動で残り4個が読み込まれる（`loadedPluginIds`）／残り4個の3件ずつは保存先に在り、dark-theme の3件は無い（書き込みの記録にも無い）／console.warn に dark-theme が出る／失敗を外して再読込すると5個とも読み込まれ、補った書き込みは dark-theme の3件だけ。
  - chromium `--repeat-each=2`：2 passed。
  - 直す前の `js/plugin-loader.js`（origin/main）に一時的に差し替えて流すと赤（読み込まれた id が期待5→実1 の差・`Expected -6 / Received +1`）。差し替えは戻した（HEAD と差なし）。
- あわせて流した：`plugin-seed`・`github-standard-plugins`・`standard-plugins-809`・`plugin-contract-809`（chromium）＝21 passed。
- 版の番号：`js/storage.js`・`js/hub-adapter.js`・`js/plugin-loader.js` の `?v=` を 2026113092 に上げた（origin/main の最大 2026113091 より新しい）。`check:version --range=origin/main..HEAD` は OK。
- 設計書（vault）：03（BookshelfStorage の表に `syncGroups`・`isGroupRetryable`、ハブの batch に `HubBatchPartialError`、プラグインの節に起動の種の書き方）・08（ADR-188）・07（「イシュー#812 由来」の節）。05 は起動の種の説明（518行目「初回シードで自動配布」）と食い違わないので触っていない。

### 4-3. 残す事（07 の「イシュー#812 由来」に書いた）

- C2 の失敗の見せ方は console.warn だけのまま＝入らなかった標準は利用者が気づかず、次の起動まで欠けたまま（原因の1個が続く間はその1個だけが毎回欠ける）。見せ方は今回変えない（②の決定）。

## 5. push の前の通しの検証（step5・2026-11-30 06:34〜06:45）

- rebase：origin/main を取り直したが 5765b359 のまま＝rebase は要らなかった。`?v=` は 2026113092（origin/main の最大 2026113091 より新しい）のまま。
- `npm run lint`：1回目は「12 本中 1 本失敗 (lint:e2e-external)」。新しい spec（plugin-seed-one-failure-812.spec.js）が `@playwright/test` から test を import していた（外への通信の遮断を通らない・#637）。`./helpers/test-base.js` からの import に直し、2回目は「12 本中 0 本失敗」。
- `npm test`（vitest）：104 ファイル・1629 passed・2 todo・0 failed。
- 全件の比較 `node scripts/verify/e2e-diff-main.mjs --port=8112`（base=origin/main 5765b359・work=作業ツリー・約11分）：
  - E2E：base 1463 expected・work 1464 expected（増えた1本＝新しい spec）・両側 unexpected 0・flaky 0・skipped 592。
  - 3表：新しく落ちた 0件・新しく通った 0件・両方で落ちた 0件。
  - Unit：base 1600 passed・work 1629 passed（増えた29本＝tests/unit/sync-batch-one-failure-812.test.js）・新しく落ちた 0件。
  - 画像の差分：0件 / 54件。
  - 判定：「手元だけ赤」0本＝完了の条件「既存の E2E で新しく落ちた物が 0」を満たす。
- 注：import の直しは比較の base 側の実行中（work 側の E2E の開始前）に入れた＝work 側の E2E は直した後の spec で流れている。
