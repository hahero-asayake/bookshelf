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
