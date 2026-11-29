# イシュー#776 の検証結果（step5・2026-11-29）

対象：worktree `issue/776`（origin/main 1145bcf4 の上に #776 の commit 4本・push していない）

| commit | 中身 |
|---|---|
| caad5079 | A1 照合の控えは前にしか進まない（GitHub・ハブ共通の層） |
| f477b6c1 | A2 記事の送信は同時に1本・届いた中身と同じなら送らない |
| e0983043 | A4 読み直しが手元の記事を置き換えるのは送信が空の時だけ |
| 3e5a8573 | step5 上部バーの崩れと二重表示・E2E・?v= |

## 切り替え（localStorage `bookshelf.flag.<名>`・'0' でその端末だけ前の形）

| 名前 | 既定 | 全員を戻す1行 |
|---|---|---|
| saveQueue | on | `StorageAdapter.saveQueueOn` の `SAVE_QUEUE_DEFAULT` |
| artStatusFit | on | `article-editor.js` `_artStatusFitOn` の `ART_STATUS_FIT_DEFAULT` |

#771 の5つの切り替えとハヘロ決裁（入口へ帰る・題の初期値・✓ 保存済み H:MM・スワイプ＝←）は触っていない。

## step5 で直した表示

- 上部バーの状態：`.art-save-status.is-fit`（縮む・省略・max-width 100%）。「もう一度保存」は縮めない。
- 文言は `_artSaveFailText(kind)` の1か所。上部バーは短文（「保存できませんでした」「他の場所で更新されています」「保存できませんでした（再ログインが必要）」）、長い説明は上部バーの title と、閉じた後の toast だけ。
- toast はエディタが見えていない時の失敗だけ（`_artEditorVisible`）＝同じ知らせを2か所に出さない。silent（公開の中の送信）は従来どおり toast なし。

## E2E（PORT=8176）

`tests/e2e/art-false-conflict-776.spec.js`（step1 の赤い版は `_trash/art-false-conflict-776.step1.spec.js` へ退避して書き直した）

1. 同じ本から2本続けて書いても誤った衝突が出ず、両方の題が届く（409 の PUT 0本）
2. saveQueue='0' では2本目で「他の場所で更新されています」が出る（今回の誤表示の再現）＋その時の上部バーが 390px で ←・⋯ に重ならない
3. 390px：通信断（route.abort）で ← → 上部バーは短文だけ・toast 0件・←／状態／もう一度保存／⋯ の横の区間が重ならない → 通信を戻して「もう一度保存」で届く

| 実行 | 結果 |
|---|---|
| chromium：776 の3本＋art-own-write-conflict-771 の4本 | 7/7 緑 |
| webkit（iPhone 13）：同じ7本 | 7/7 緑 |

## 単体・lint・版

- vitest 全件：90 ファイル・1328 本 0 失敗（2 todo）
- npm run lint：初回 12 本中 1 本失敗（lint:internal-refs 83/82＝新しい spec の内部参照1件）→ spec を利用者の操作（←）に直して 82/82
- check:version --range=origin/main..HEAD：OK（storage-adapter・github-adapter・hub-adapter・publish-article-store・article-editor・bookshelf.css を 2026112901 へ）

## e2e-diff-main（origin/main と全件比較）

`node scripts/verify/e2e-diff-main.mjs --port=8176`（15:39〜15:49・結果一式は `_vault-work/776/e2e-diff/`）

| | base (origin/main 1145bcf4) | work (HEAD 3e5a8573) |
|---|---|---|
| E2E 通過 | 1365 | 1368（＋776 の3本） |
| E2E 失敗 | 0 | 0 |
| skip | 592 | 592 |

- 新しく落ちた 0件・両方で落ちた 0件・判定不能 0件（除外は CI と同じ sort-perf-budget のみ）
- vitest：新しく落ちた 0件
- visual（公式コンテナ・work側）：54件中 0件が差分＝基準画像の更新は不要

## 未着手（step5 の頭へ回された分のうち）

- 案C（記事ごとの3方向の合わせ）：入れていない。本物の衝突は今までどおり上部バーの短い状態＋「もう一度保存」で止まる
- A3（送信の履歴）：入れていない（step4 の推奨＝見送り・②判断待ち）
- 設計書（03 詳細設計書・08 ADR）：未更新（push と同じセッションで）
