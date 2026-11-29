# イシュー#780 の結果（#778 の後で CI が赤：別の記事の届かなかった直しが戻らない＝R8）

- 対象の先頭：origin/main = c48c868c（2026-11-29 17:52 JST に fetch して確認。計画時と同じ）
- CI：赤の run 46242109862（c48c868c）・前の run 46235394627（0be997f2＝test (e2e) 緑・test (webkit) は art-editor-six.spec.js:154 の1件だけ赤。②が GitHub API で確認）
- 手元の流し方：node v24.18.0・worktree の node_modules（実体・symlink ではない）・PORT=8180（8000 は別のサーバーが LISTEN 中）。webkit は CI の test (webkit) と同じ `GATE_WEBKIT=1 npx playwright test --project=gate-webkit --workers=1`（ci.yml 188〜191行・playwright.config.js 30・34行で article-orphan-draft と art-editor-six を足している）

## 再現（直す前・c48c868c）

| 端末 | 結果 | 落ちた所 |
|---|---|---|
| chromium（`--project=chromium`） | 1 failed | article-orphan-draft.spec.js:334 `toHaveValue("599 R8 直した題名")` → 受け取ったのは "599 R8 元の題名" |
| webkit（`--project=gate-webkit`・iPhone 13） | 1 failed | 同じ 334 行・同じ値 |

CI run 46242109862 の注記（e2e・webkit とも :287 と :334）と同じ落ち方。

## 原因（実測）

R8 と同じ操作を一時 spec でなぞり、localStorage の `bookshelf_art_draft_<記事id>` と保存先（ハブの模擬）を読んだ（台本は commit しない。_trash/780-step1/ に退避）。

| 時点 | 下書きの題（draft.title） | 下書きの base.title | 保存先の題 |
|---|---|---|---|
| 題名を直して戻った後・再読込の直前 | 599 R8 直した題名 | **599 R8 直した題名** | 599 R8 元の題名（書き込みは宙づり） |
| 再読込の後 | 直した題名 | 直した題名 | 元の題名 |
| ほかの記事を保存した後 | 直した題名 | 直した題名 | — |
| 元の記事を開き直した後 | **鍵が消えた** | — | — |

開き直した題名欄は「599 R8 元の題名」。

- 端末の下書きの base は、保存先へ届いていない直し（直した題名）まで進んでいた。保存（_artFlushSave）の store.applyEdit の後、_artAfterApplyEdit が _artDraftBase を store の今の記事（未送信の直し入り）へ進め、直後の _artSaveDraftToLocalStorage がそれを base として書くため（計画runの読みどおり）。
- 復元（_artRestoreLocalDraftIfNewer → mergeArticle(base, 下書き, store の記事)）は base＝下書き＝直した題なので「この端末は何も変えていない・保存先が変えた」と読み、元の題を採って下書きの鍵を消す。

合わせの純関数（origin/main の js/publish-article-merge.js）に同じ値を入れた結果（_vault-work/780/merge-probe.cjs）：

| 場面 | base | 下書き | 保存先 | 結果の題 | ぶつかり |
|---|---|---|---|---|---|
| 今の R8 | 直した題名 | 直した題名 | 元の題名 | **元の題名**（直しが消える） | 0 |
| 直した形（base＝届いた中身） | 元の題名 | 直した題名 | 元の題名 | 直した題名 | 0 |
| #778 の下書きの base の場面・今 | A の文 | A の文＋題 | 別の版（A＋B） | 両方の文 | 0 |
| 同・base を届いた中身にした形 | 元の文 | A の文＋題 | 別の版（A＋B） | 両方の文（今と同じ） | 0 |
| 1回目は届き2回目が届く前に閉じた・今 | 直し2 | 直し2 | 直し1 | **直し1**（2回目が消える） | 0 |
| 同・base を届いた中身にした形 | 元の題名 | 直し2 | 直し1 | 直し2（ぶつかりとして別の版に残る） | 1 |

見立てと違う所は無かった＝ステップ2の直し（案1：下書きに書く base を store の「届いた中身」から取る）へ進める。R8 の期待は #778 の不変条件と食い違わない（書き換えない）。

## 前からある赤（webkit の art-editor-six.spec.js:154・直さない）

CI の注記：`{"bottom":1277,"H":844,"w":390,"W":390}`・`Received: 433`（expect.soft・166行）。

手元の webkit（gate-webkit）で見たこと：
- :154 を単独で3回（`--repeat-each=3`）→ 3 passed。ファイル全体（15本）→ 15 passed。**手元では再現しない**。
- #art-drawer に is-open が付いた直後から 100ms おきに矩形を取った（3回）：t=0 で bottom 1271・transform は translateY(427)（＝閉じた位置そのもの）・getAnimations()=1、t=100 で 951〜966、t=200 で 849〜852、t=300 以降 844（transform none）。シートの高さは手元 427。
- CI の 1277−844＝433 は「シートの高さ1つ分」の量（手元 427 との差 6px はフォントの違いと見る＝未確認）＝CI では**閉じた位置（translateY(100%)）のまま測っている**。
- waitSheetStill（spec 47〜50行）は「150ms 空けて2回測った top が 0.5px 以内で同じ」を待つだけで、開いた位置に着いたかは見ない。開く動きが始まる前（または時計が進まない間）に2回測ると、閉じた位置のままで止まったと読んで通る。

直しの重さの見立て：
- まず待ち方だけで済む見込み：待つ条件を「is-open かつ bottom が innerHeight の ±2px（または getAnimations() が 0）」に変える。spec だけの直しで1〜2行。
- ただし CI では 0be997f2・c48c868c の2回続けて同じ行で落ちていて（run 画面の写しで値が読めたのは c48c868c の 1277 の1件）、手元では一度も落ちない＝「始まりが遅い」だけでなく「CI の webkit では動きが進まない」可能性も残る（未確認）。その場合、待ち方を変えると待ち切れずに落ちる形へ変わる＝実装（開く動きの作り）か CI の環境の話になり、別イシュー＋07 に書く扱い。どちらかは CI で1回流さないと決まらない。
- 扱いはステップ3の tp で②に決めてもらう（このイシューでは直さない）。

## 直し（ステップ2）

js/screens/article-editor.js：
- 端末の下書きに書く base を `_artDraftRemoteBase`（store の「保存先に届いた中身」＝`deliveredArticle(id)` の編集項目）にした。揃える `_artSyncDraftRemoteBase()` を呼ぶのは、下書きが store の今の記事を取り込み済みと分かる3か所だけ（開いた時＝先に null へ戻す・`_artResyncFromStore`・`_artAfterApplyEdit` で store と下書きが同じだった時）。届いた中身に無い記事（まだ届いていない新規・別の版）は今の値を持ち越す。
- 下書きに base がある時だけ印 `baseKind: 'delivered'` を書く。復元の3方向はこの印のある base だけ。印の無い base（c48c868c が書いた下書き＝届いていない文を含みうる）は、base の無い下書きと同じく時刻で決める。
- `_artDraftBase`（store.applyEdit の base）・入力中は揃え直さない決まり・別の版へ移る動き・store・合わせの規則は変えていない。
- index.html：article-editor.js の ?v= 2026112904 → 2026112930。

## E2E（ステップ2・手元・PORT=8180）

| 流したもの | project | 結果 |
|---|---|---|
| article-orphan-draft.spec.js（R1〜R9n の10本） | chromium | 10 passed（R8 緑） |
| 同 | gate-webkit（GATE_WEBKIT=1・CI の test (webkit) と同じ） | 10 passed（R8 緑） |
| art-two-device-merge-778.spec.js（既存12本＋#780 の1本） | chromium | 13 passed |
| 同 | webkit（BACKNAV_WEBKIT=1。この spec は gate-webkit には入っていない＝CI の test (webkit) では流れない） | 13 passed |
| R8b（足した場面） | chromium | 1 passed |
| npm run lint | — | 12 本中 0 本失敗 |
| npm test | — | 92 files・1390 passed |

足した場面：
- art-two-device-merge-778「#780 github 届かなかった直しを再読込の後に戻しても、別の端末の直しが残る」：PUT を落として一段落目を直す（届かない）→ 別の端末が三段落目を直して保存 → PUT を戻して再読込 → art1 を開く → キャンバスに両方・保存先にも両方 → 題を1文字変えて保存 → 保存先の art1 は1件・本文は両方の直し。
  - 直す前の形（`base: this._artDraftBase` の1行だけ戻した状態）で1回：**赤**（キャンバスに「一段落目（届かずA）」が無い＝一段落目が元へ戻った）。確かめた後に戻した。
- article-orphan-draft「R8b 保存先へ届いた記事を開いたまま直し、届かないうちに再読込しても、直した題名が戻る」：R1〜R9n には「届いた記事を開いたまま直し、届かず再読込」の場面が無かったので足した（R1・R2・R7 は新規記事、R8・R9 は一覧へ戻ってから）。
  - 直す前の形で1回：**赤**（題名欄が「780 R8b 元の題名」）。直した形：緑（保存先にも直した題名が1件）。
- R8 は1字も書き換えていない。

## 全体の検証（ステップ3・push の前）

- origin/main は c48c868c のまま（18:00 に fetch）＝rebase なし。article-editor.js の ?v= は origin/main 2026112904 → work 2026112930。`check:version --range=origin/main..HEAD` は OK。
- `scripts/verify/e2e-diff-main.mjs --port=8180`（base=origin/main c48c868c・work=779ba59a・visual 既定オン・結果一式は _vault-work/780/e2e-diff/report.md）

| 区分 | 数 |
|---|---|
| E2E base（c48c868c） | 1379 passed・1 failed・592 skipped |
| E2E work（779ba59a） | 1382 passed・0 failed・592 skipped（+3＝R8 が緑になった分と、足した R8b・#780 の場面） |
| 新しく落ちた | 0 |
| 新しく通った | 1（article-orphan-draft R8・chromium＝main 赤 → work 緑） |
| 両方で落ちた | 0 |
| Unit（vitest） | 新しく落ちた 0・新しく通った 0 |
| 画像の差分（visual） | 0 / 54 |

- `npm run lint`：12 本中 0 本失敗。`npm test`：92 files・1390 passed・2 todo。
- e2e-diff は chromium の E2E だけを比べる。CI の test (webkit) と同じ `GATE_WEBKIT=1 --project=gate-webkit --workers=1` を work（779ba59a）で全体に流した：126 passed・13 skipped・0 failed（5.3分。手元では art-editor-six:154 も緑＝CI だけの赤）。

#778 の不変条件を見た場面：
- 両方の文が残る：#780 の場面（キャンバスと保存先に「一段落目（届かずA）」「三段落目（別B）」の両方）・#778 ①②③④⑥⑦・下書きの base の場面＝chromium・webkit とも緑。
- もう1文字打って保存しても相手の文が残る：#780 の場面（題を1文字変えて保存 → 保存先の art1 は1件で本文は両方の直し）と #778 の既存の場面＝緑。

## art-editor-six:154 の扱いの推奨

- 推奨：このイシューには入れず、別のイシューにする（R8 と原因も場所も別。手元で再現しないので、直しの当否は CI でしか確かめられない）。
- 見込み：spec の waitSheetStill を「is-open かつ |bottom − innerHeight| ≤ 2 を expect.poll で待つ」に変えるだけで済む見込み（1〜2行）。CI で待ち切れず落ちるなら、CI の webkit で開く動き（transform の transition）が進んでいない＝実装か環境の話になる。
- 07 に書く文の案：「webkit の art-editor-six.spec.js:154（スマホ390の本棚ブロックのシート）が CI だけで赤（bottom 1277＝閉じた位置のまま測る・0be997f2 から）。waitSheetStill が開いた位置に着いたかを見ていない。待ち方を直して CI で確かめる（#780 で原因だけ見た）」
