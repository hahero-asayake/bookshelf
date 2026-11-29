# イシュー#813 ハブのまとめ保存（handleBatch）の容量の上限の検査 — 検証の記録

## 1. 書く経路と容量の検査

調べ方：`git grep -n "BUCKET.put(\|BUCKET.delete(\|addUsage(" -- cf-worker`（origin/main 5765b359・2026-11-30 step1）。
行は cf-worker/asayake-hub.js。`env.BACKUP.put`（cf-worker/backup.js＝別のバケットへの控え・利用者の使用量に数えない）は対象外。

| 経路 | 入口 | R2 に書く行 | 使用量を足す行 | 容量の検査 | 区分 |
|---|---|---|---|---|---|
| 単発 PUT /data（putObject L558） | `PUT /data/<path>` | L568 | L570 | **あり**（L564-565＝`projected > quotaBytes` で 413・書く前） | 増える |
| 公開（handlePublish L770） | `POST /publish` | L831（put）・L832（delete） | L834 | **あり**（L816-817＝書く前に 413・ADR-033） | 増える |
| まとめ保存・無条件（writeBatchUnconditional L661） | `POST /data/batch`（ifMatch/ifNoneMatch 無しの旧アプリ） | L669（put）・L665（delete） | L653（handleBatch で1回） | **なし** | 増える |
| まとめ保存・条件付き（writeBatchConditional L676） | `POST /data/batch`（ifMatch/ifNoneMatch 付き） | L715（put）・L706（delete） | L653（handleBatch で1回） | **なし** | 増える |
| マーケットからの直接インストール（handleCommunityInstall L1595） | `POST /community/install` | L1619 | L1623 | **なし**（書く中身は運営が登録したプラグインのファイルだけ） | 増える＝今回は塞がない（②決め・07 に行で残す） |
| 単発 DELETE /data（handleData L526） | `DELETE /data/<path>` | L546（delete） | L546（`-head.size`） | 不要 | 減るだけ |
| まとめ保存の補償の戻し（writeBatchConditional 内 L743-744） | 段階2の失敗時 | L743（退避内容へ put）・L744（delete） | `usageDelta -= sizeAfter - sizeBefore`（書いた分を戻す） | 不要 | 戻すだけ（書く前の状態へ） |
| 退会の削除（deletePrefix L1118・呼び出し L1067-1068） | 退会 | L1122（delete） | なし（uid の記録ごと消す） | 不要 | 減るだけ |

- `enforceWriteLimit`（L516）は WRITE_LIMITER の**回数**の制限だけ（429）。容量は見ない。
- handleBatch（L635）は enforceWriteLimit と requireAuth の後、writeBatchUnconditional / writeBatchConditional で書き、書き終わってから addUsage（L653）で足すだけ。

### 今の動きの固定（step1・単体テスト）

- `tests/unit/hub-batch.test.js` describe「容量の上限 (イシュー#813)」（本物の fetch ハンドラ＋模擬の KV/R2・上限 10B・使用量 8B・100B の put）
  - (a) 条件付き ifNoneMatch:'*' の新規作成：**200** で書かれ、使用量 108
  - (b) ifMatch の上書き（既存 2B）：**200** で書かれ、使用量 106
  - (c) 無条件（旧アプリ）：**200** で書かれ、使用量 108
  - (d) 対照：同じ条件の単発 PUT は **413**・書かれない・使用量 8 のまま
  - 上限内（2B）のまとめ保存は 200・使用量 10
- `tests/unit/hub-adapter.test.js`「batch: 412 (衝突) の回復」内：まとめ保存の 413 は HubQuotaError にならず `Hub API error (POST data/batch): 413 …` の一般の Error。`SyncFailure.classify(err, 'hub')` は kind 'network'・retryable true（＝自動の再試行に回り、容量の文が出ない）。
- 題に「今の動き（step2/step3 で変える）」と書いた。step2・step3 でこれらの期待を 413・HubQuotaError に書き換える。

## 2. 塞ぎ方（ハブ・step2）

式（`cf-worker/asayake-hub.js` の `assertBatchQuota(env, uid, keyed, prevSizes)`・ADR-189）：

- キーごとに `before`＝今の大きさ（無ければ 0）・`after`＝最後の put のバイト長（TextEncoder）または delete で 0。同じキーが2回ある時は最後の結果（途中の分は数えない）。
- `差分 = Σ(after − before)`。**差分が 0 以下なら何も読まずに通す**（削除・小さくする保存は、上限を超えた利用者でも通す＝②の決め1）。
- 差分が正の時だけ `uid:<uid>` のレコード・`getUsed`・`getPlan` を並列に読み、レコードが在って `used + 差分 > quotaBytes` なら `413 {error:'quota exceeded'}`。ちょうど上限は通す（putObject と同じ `>`）。

置いた所：

| 経路 | 今の大きさの取り方 | 呼ぶ位置 |
|---|---|---|
| 条件付き（writeBatchConditional） | 段階1の get の snaps の size | 412（版の食い違い）の return の直後・段階2の前＝版が先・容量が後（単発の putObject と同じ順） |
| 無条件（writeBatchUnconditional・旧アプリ） | 書く前に全件を head（Promise.all） | 書き込みの for の前 |

- handleBatch が `guard = (prevSizes) => assertBatchQuota(env, sess.uid, keyed, prevSizes)` を作って writeBatch* に渡す。書き込みの for・並列化・補償の戻し・ETag の返し・`work.catch` の鎖と `waitUntil` は変えていない。putObject・handlePublish・handleCommunityInstall も変えていない。
- 無条件の経路は R2 の往復（head・並列）が1回増える。今のアプリは条件付きで送る。

テスト：`tests/unit/hub-batch.test.js` describe「容量の上限 (イシュー#813)」（step1 の固定を書き換え・直す前に 7 failed を確かめた）

- a 超過の put は 413・書かない・使用量そのまま（ifNoneMatch:'*'・ifMatch の上書き・無条件／対照の単発 PUT も 413）
- b 1件目は収まり2件目で超える回は 413・1件目も書かない（条件付き・無条件）
- c ちょうど上限（8+2=10）・上限内（9）は 200（条件付きは ETag を返す）
- d 5B を消して 6B を足す差し引き（8-5+6=9）は 200（条件付き・無条件）
- e 既に上限を超えている利用者（使用量 20・上限 10）：delete だけ・小さくする put は 200、増やす put は 1B でも 413
- f 版が古く容量も超える回は 412（conflicts つき・書かない・使用量そのまま）
- g 同じキーに put が2回：小→大は 413、大→小は 200（無条件は使用量 10）

同じキーが2回ある条件付きの回の使用量（step4 に一時テストで実測・`_trash/813-probe/`）：上限 10B・使用量 8B で、100B→2B は 200・使用量 **110**（正しくは 10）、1B→1B は 200・使用量 **10**（正しくは 9）。`writeBatchConditional` が書いた件ごとに段階1の大きさとの差を足すため。#813 では直さず 07 に残した（容量の判定は最後の結果で数えるので 413 の当否には効かない）。

## 3. アプリ側（まとめ保存の 413 → HubQuotaError・step3）

直した所：`js/hub-adapter.js` の `_commitBatchOnce`（412 の分岐の後）と、412 の回復の後の再送（`_recoverBatchConflictAndRetry` の res2）に `if (status === 413) throw new HubQuotaError('ハブの保存容量上限に達しました')`（単発の `_putOnce` と同じ文）。413 の時は `_rememberBatchResult` を呼ばない（ETag・中身の控えは触らない）。`js/sync-failure.js`・`js/storage.js` は変えていない。`index.html` の `js/hub-adapter.js?v=` を 2026113010 → 2026113092。

確かめ：
- 単体 `tests/unit/hub-adapter.test.js`：まとめ保存の 413 は HubQuotaError・classify は kind 'quota'・retryable false（step1 の固定を書き換え）／412 の回復の後の再送が 413 でも HubQuotaError（POST 2回で止まる）。
- 単体（経路）`tests/unit/hub-batch-quota-813.test.js`：syncBatch → HubStorageAdapter → fetch → 本物の hub worker → R2 の模擬。超える syncBatch は HubQuotaError・POST は1回（再送しない）・1件も書かれない・使用量そのまま・classify は 'quota'／上限内は通る／超過中でも削除を含む減らす syncBatch は通り、増やす回は HubQuotaError。
- E2E `tests/e2e/save-failure-visible.spec.js`「ハブのまとめ保存が容量の上限 (413) で断られたら…（イシュー#813）」：直す前は赤（再試行の 60 秒待ちに入り状態バーの行が出ない）、直した後は chromium `--repeat-each=2` で 2/2 緑。状態バーの行 `data-sync-failure="quota"`・容量の文・「再試行」なし。`tests/e2e/helpers/gate-hub.js` の `failNextWrites(n, { status })`（既定 500）を足した。

### 呼び出し元ごとの表示（HubQuotaError を受けた時）

`git grep -n "syncBatch(\|commitBatch(" -- js`（5765b359＋本変更）。「自動の再試行」は bookshelf.js の `_setSyncFailure`（SyncFailure.retryDelays）と 'online' の即再試行（L3231・retryable の時だけ）。

| 呼び出し元 | 何の保存 | 利用者に出る文 | 自動の再試行に回るか |
|---|---|---|---|
| js/bookshelf.js L4091 `syncToObsidianFolder` | 蔵書・本棚・設定・長文メモ（状態バー） | 状態バー「Asayake ハブの保存容量がいっぱいのため、保存できませんでした。不要なデータを減らすか、Plus に切り替えてください。」（kind 'quota'・「再試行」なし） | **回らない**（retryable false・E2E で確かめた） |
| js/plugin-loader.js L193 標準機能のシード | 起動時の標準プラグインの補充 | 出ない（console.warn だけ） | 回らない（次の起動でまた試すだけ） |
| js/plugin-loader.js L317 `installFromGitHub`（settings.js L2185 マーケットから導入・L2703 URL でインストール） | プラグインの導入 | toast「導入に失敗: ハブの保存容量上限に達しました」／「インストール失敗: ハブの保存容量上限に達しました」 | 回らない（1回きり・利用者が押し直す） |
| js/plugin-loader.js L388 `uninstall`（settings.js L2742） | プラグインの削除（delete だけ） | 413 にならない（使用量を増やさない回はハブが通す） | — |
| js/plugin-api.js L784 `writePluginFile` | プラグインが自分のファイルを書く | プラグイン次第（HubQuotaError がそのまま投げ返る。文は「ハブの保存容量上限に達しました」） | アプリ側では回らない |
| js/exporter.js L201 `commitBatch` | 公開（GitHub の公開 repo だけ） | ハブの公開は publishSite（単発の 413 → HubQuotaError・前から）で、この経路は通らない | — |

- 通信の文（「通信が戻ったら「再試行」を押してください。」）が出る所は残っていない。
- 容量の文が状態バーの文と揃っていない所：プラグインの導入の toast（短い文「ハブの保存容量上限に達しました」に「導入に失敗: 」が付く・単発の書き込みと同じ文）。直さず step4 で 07 に行で残す候補。
- #812（syncBatch の全部か無しか・案B）への材料：まとめ保存の HubQuotaError は、状態バーの経路で retryable false＝自動の再試行に回らない。案B の「流し直す失敗」の分類では、HubQuotaError を「流し直さない」側に入れるのが単発と揃う（ハブは1件も書かずに断るので、流し直しても同じ 413 になる）。

## 4. 設計書に書いた所（step4・vault は自動バックアップに任せる）

- `03_詳細設計書.md` HubStorageAdapter：batch の行に「413 = `HubQuotaError`（1回目と 412 の回復の後の再送・kind 'quota'・ADR-189）」。ハブ側（handleBatch）の箇条に「容量（`assertBatchQuota`）」の行（式・条件付きは 412 の後・無条件は head・guard を writeBatch* に渡す）。使用量の行に「同じキーが2回ある条件付きの回は二重に数える（07）」。
- `08_意思決定記録.md` に **ADR-189**（書く直前に番号を取り直した＝最後は ADR-188（#812））。背景・決定・採らなかった案（依頼文の式＝減らせなくなる／書いた後に戻す＝補償の失敗の窓）・理由・確かめ方。
- `07_残検討事項.md` に「## イシュー#813 由来 (2026-11-30・ADR-189)」の節（4行）：handleCommunityInstall の検査なし／単発 PUT・公開の式の違い（超過中は小さくする書き込みも 413）／同じキーが2回の条件付きで使用量の二重計上（実測 110・10）／プラグインの導入の toast の文が状態バーと揃っていない。#812 由来の節の「handleBatch に容量の上限の検査が見当たらない」の行は済みとして消した（#813 の節の頭に「これで済み」と書いた）。

## 5. 確かめ（step5・push の前・2026-11-30）

### rebase

- 06:43 の fetch では origin/main＝5765b359（#808）。e2e-diff の後に取り直すと、#812 の6本が入って e263015c に進んでいた。
- rebase は衝突なしで通った。ただし #812 が `js/hub-adapter.js?v=` を同じ 2026113092 に上げていたため、こちらの index.html の差分が消えた（#665 の罠）。全 worktree と main の最大値は 2026113092 だったので、別の commit で **2026113093** に上げ直した。`check:version --range=origin/main..HEAD` は OK。
- #812 は cf-worker に触れていない（`git diff --numstat 5765b359 e263015c -- cf-worker` は0行）。

### lint・単体・E2E

| 何を | 土台 | 結果 |
|---|---|---|
| `npm run lint` | e263015c＋自分 | 12 本中 0 本失敗（rebase の前の 5765b359 の上でも同じ） |
| `npm test` | e263015c＋自分 | 105 files・1652 passed（2 todo）・0 failed |
| `scripts/verify/e2e-diff-main.mjs --port=8113` | **5765b359**（rebase の前・06:43〜06:55・約11分で完走） | E2E は base 1463 → work 1464 expected、unexpected 0・flaky 0。3表（新しく落ちた／新しく通った／両方で落ちた）は E2E も単体も各 0件。単体は base 1600 → work 1623 passed。画像の差分は 0/54。結果は `_vault-work/813/e2e-diff/report.md` |
| 関わる spec（chromium・PORT=8113） | e263015c＋自分 | save-failure-visible・sync-section-status・gate/j6-5-sync-failure・gate/j1-3-connect-hub・publish-conflict-hub・plugin-seed-one-failure-812 で **34 passed** |

- e2e-diff は rebase の前の土台で流した。rebase の後に全件を流し直す時間は、この run に残っていなかった（約11分かかる）。rebase の後は、代替判定（関わる spec＋単体の全件）で見た。#812 と重なるのは js/hub-adapter.js（#812 は HubBatchPartialError の印・こちらは 413 の分岐で、行は別）と index.html の ?v= だけ。

### 配備前の確かめ（読むだけ・配備はしていない）

1. `cf-worker/HUB-SETUP.md`「デプロイ運用」の一番新しい hub の実績は #612（HEAD=712a5af・版 22d0417c）。`git diff 712a5af e263015c -- cf-worker/asayake-hub.js 'cf-worker/*.js' cf-worker/wrangler.hub.toml` は **0行ではない**。
   - asayake-hub.js +153/−7（#808 e5f867b3）
   - community-sites-query.js +53/−3・top-page.js +69/−11（#808 65aee1f3）
   - bookshelf-cdn.js +21（#699 1ad71181＝cdn 専用で、cdn には #699 で配備済み）
2. `wrangler deployments list -c cf-worker/wrangler.hub.toml` で有効な版は **043fe1e6-5bfb-46f3-9bb3-3104bb4594db（100%）**。2026-11-30 06:25:09 JST に wrangler で上げられた版で、その前は 22d0417c（#612）。#808 の step8 の承認（06:23:59）の直後なので #808 の配備と読める。HUB-SETUP にはまだ #808 の実績の行が無い。
   - 本番の中身を直に比べた（`scripts/verify/813-cf-compare.mjs`＝699-cf-compare.mjs を hub 向けに写したもの・読むだけ）。本番の asayake-hub.js（133048 bytes・sha256 d46de45f…）は、**origin/main の cf-worker の dry-run と一致**した。HEAD（自分の変更）の dry-run とは一致しない（差は 28 行）。
3. #808 は DB で [running]・step8（push・D1 の移行・Worker のデプロイ・本番の確認）。06:23:59 に②が承認し、06:24 に push した。
- 判定：(1) の git diff は0行ではない。ただしその差は #808 の分で、本番は既に origin/main の dry-run と sha256 で一致している（#808 が配備済み）。このため、今 hub を配備して本番に出るのは自分の差分 `cf-worker/asayake-hub.js` +33/−3 だけ。とはいえ #808 の step8 はまだ終わっていないので、配備は #808 の完了（HUB-SETUP の実績の行・確認）を待ってからにする。
- 本番で 413 そのものは確かめない。上限 100MB を超える本文が要るうえ、KV の上限は書き換えないため。本番では、上限内のまとめ保存の往復と使用量が元に戻ることを確かめる（#600 の作法・kurokotest・専用の置き場）。

## 6. push と CI（step6・2026-11-30）

- origin/main は push の直前も e263015c のままだった（rebase なし）。`BOOKSHELF_ISSUE=813 git push origin e7e89017:main` で 6本を送った（pre-push の lint は 12本中0本失敗）。`git branch -r --contains e7e89017` で origin/main を確かめた。
- e2e-diff-main を rebase 後の HEAD で流し直した（systemd-run の unit `e2ediff813b`・06:58:52〜07:09:46）。base e263015c → work e7e89017。3表は E2E・単体とも各0件。E2E 1464 → 1465 expected（unexpected 0・flaky 0）、単体 1629 → 1652 passed、画像の差分 0/54。結果は `_vault-work/813/e2e-diff2/report.md`。
- CI run 46316243510（e7e89017）は、07:10 に4ジョブ（e2e・char・audit・webkit）とも走行中。前の main の run 46314066742（e263015c）は 4ジョブとも success。

## 7. 本番（step7・2026-11-30）

### 配備は #814 が先に済ませていた（#813 は wrangler deploy をしていない）

- step7 の頭（07:22）で fetch すると、origin/main は e7e89017 から #814 の8本（8d549915 まで）に進んでいた。#814 は e7e89017 の上に載っている（`git merge-base --is-ancestor e7e89017 973edd7c` が真）。
- `wrangler deployments list` の最新は **c9842735-1f72-4e2e-a389-9eb860e637a9（100%・2026-11-30 07:19:03 JST）**＝#814 の版。その前は 043fe1e6（#808）。
- `813-cf-compare.mjs origin/main`：本番の asayake-hub.js（138156 bytes・sha256 a1b1befa…）は origin/main（8d549915）の dry-run と一致。`assertBatchQuota` が3か所入っている。＝#813 の検査は #814 の配備で本番に出た。
- ここで #813 の HEAD（e7e89017）から deploy すると #814 の変更を本番から外すことになるので、deploy はしていない。戻し先（rollback の先）も 043fe1e6 では #814 まで戻る。

### curl 3点（07:23 JST）

| 確かめ | 結果 |
|---|---|
| 不正な idToken の POST /session | 401 |
| キー無しの GET /usage | 401 |
| bookshelf.asayake.org/hahero/ | 200 |

### まとめ保存の往復（kurokotest・`data/<uid>/_probe813/` だけ・`scripts/verify/813-probe-prod.mjs`・07:23:39〜43 JST）

| 回 | 中身 | 状態 | ETag | usedBytes |
|---|---|---|---|---|
| 0 | 作る前 | GET /usage 200 | - | 50765（U0）・置き場は空 |
| 1 | 新規の put 2件（ifNoneMatch:'*'） | 200 | 2件とも返った | 50765（直後の読みは前の値のまま） |
| 2 | a を ifMatch で大きく上書き | 200 | 返った | 50975 |
| 3 | a・b を ifMatch で delete | 200 | - | 50765（07:24:07 に読み直しても 50765）・置き場は空 |

- 使用量は作る前の値に戻った。途中の読みは1回ずつ遅れて見える（addUsage は waitUntil で書くため・KV の読み）。最後の値は 15 秒後の読み直しでも同じ。
- 413 そのものは本番で出していない（上限 104857600 を超える本文が要る・KV の上限は書き換えない）。根拠は step2・step3 の単体テスト（hub-batch.test.js・hub-batch-quota-813.test.js）。
