# #782 の検証の記録（art-editor-six:154 の待ち方）

> step1（事実・同じ型の待ち・再現）と step2（直し・検証）の記録。一時 spec は commit しない（worktree の _trash/ へ退避）。

## 事実

- 2026-11-29 18:29 に `git fetch origin`。origin/main の先頭＝HEAD＝`036f3a518324a186beaa7c9498d210227d0ef1cd`（計画時と同じ。#780 の3 commit の後）。
- node_modules は worktree の実ディレクトリ（symlink でない）。`npm run check:deps`＝「node_modules は package-lock.json と一致」。
- 8000 番は別のサーバーが LISTEN 中。この検証は PORT=8182 で流した（8182 は空きを確かめた）。
- 読んだ物：リポジトリ直下 CLAUDE.md、detail の #756（開いた状態は transform none・開閉は translateY(100%)⇄none・0.25s）・#748（公式コンテナで e2e を流す台本）・#714（check:deps）・#713（webkit の .so）。
- CSS：`css/bookshelf.css` 5329〜5345 行（900px 以下）＝`.art-side` は `transform: translateY(100%)`・`transition: transform 0.25s ease`、`.art-side.is-open { transform: none; }`。

### CI の3例目（036f3a51 の push・run 46246802443）

- URL：https://github.com/hahero-asayake/bookshelf/actions/runs/46246802443 （webkit のジョブ 141295680752）
- run の画面の HTML で 60 秒おきに読んだ（18:29:59・18:31:00・18:32:00 …）＝結論は下の「CI の読み取り」に書く。

## 同じ型の待ち（間を空けて2回測り、同じなら「止まった」と読む）

`tests/e2e` で getBoundingClientRect と setTimeout を組にした所を全部見た（8 ファイルが当たり、待ちの型は下の 3 つ。ほかは test.setTimeout・スクロール後の 50ms 等で別の型）。

| 場所 | 中身 | 呼ぶ所 | 形（幅） | 待ちの後 | 開閉の動き |
|---|---|---|---|---|---|
| `art-editor-six.spec.js` 47〜50 `waitSheetStill` | top・left を 150ms 空けて2回、0.5px 以内なら true（expect.poll） | 82（PC・cy が真ん中か測る） | PC 1280 | **位置を測る** | なし（PC は is-open で display:flex・transform none。8441 行〜） |
| 〃 | 〃 | 110（PC・項目を押す）・123（PC・幕を押す） | PC 1280 | 押すだけ | なし |
| 〃 | 〃 | **161（:154 のテスト・bottom を測る）** | スマホ 390 | **位置を測る**（\|bottom−H\|≤2 を expect.soft） | **あり（translateY 0.25s）** |
| 〃 | 〃 | 180（`shelfBlockWithBooks`・項目を押す。216＝PC/スマホの両方の describe、339＝スマホ artSix=0） | PC・スマホ | 押すだけ | スマホであり |
| `art-book-block-pick.spec.js` 49〜52 `waitSheetStill`（上の写し） | 同上 | 76・93・106（項目を押す） | describe 61 の `dev`（PC・スマホ） | 押すだけ | スマホであり |
| `art-drawer-shelf-popover-sheet.spec.js` 50〜54（`openEditorWithShelfBlock` の中の書き下し・**計画時の洗い出しに無かった3つ目の写し**） | top だけを 150ms 空けて2回、0.5px 以内なら true | 90・111・129（スマホ）・152（PC）。待ちの後に本棚ボタンを押し、吹き出しの rect・transform を測る | PC・スマホ | 押して**吹き出しの位置を測る**（シートの transform none も expect.soft） | スマホであり **→ step3 で waitForArtSheetSettled に寄せた** |
| `art-publish-sheet.spec.js` 82 `stableGeom` | 150ms ごとに geom を読み、パネル矩形が2回続けて同じなら返す | 221・227（PC・矩形を比べる） | PC | 位置を測る | なし（`.modal-content` に transition/animation 無し＝3120 行） |

- 穴があるのは「開閉に動きがある形（スマホのシート）」で使う上の 3 つの写し。stableGeom は動きの無い面なので同じ穴は出ない（今回は直さない）。
- 3つ目の写し（art-drawer-shelf-popover-sheet）は計画の「2つの写し」に入っていなかった。②の指示（step3 の承認）で同じヘルパーに寄せた（下の「step3」）。

## 再現

一時 spec `tests/e2e/_tmp782/art-editor-six.spec.js`（gate-webkit の testMatch `/art-editor-six\.spec\.js$/` に当たる名前にした。未追跡・終わって _trash/ へ）。:154 と同じ test.use（390×844・hasTouch・isMobile・IPHONE_UA）・同じ openEditor/insertBlock/waitSheetStill。`page.addStyleTag` で `#art-drawer{transition-delay:<0s|.6s> !important}` を入れ、MutationObserver で is-open が付いた瞬間から 100ms おきに bottom・computed transform・getAnimations().length を取った。

### a：今の waitSheetStill のまま測る（手元）

| 環境 | delay | 待ちが通った時刻（is-open から） | 測った bottom | \|bottom−H\| | 結果 |
|---|---|---|---|---|---|
| chromium | 0s | 411ms | 844 | 0 | 緑 |
| chromium | .6s | **159ms** | 1273.0 | **429** | **赤**（見立てどおり） |
| gate-webkit | 0s | 413ms | 844 | 0 | 緑 |
| gate-webkit | .6s | **159ms** | 1271 | **427** | **赤**（見立てどおり） |

= 今の待ちは、閉じた位置で動いていない 150ms を「止まった」と読んで通る（1回目の測りで通っている＝159ms）。

### b：is-open の直後からの時系列（手元・delay=.6s）

- chromium：t=0〜601 は bottom 1273・transform `matrix(1,0,0,1,0,429.016)`・getAnimations 1。t=701 で 1026、801 で 864、901 以降 844・`none`・0。
- gate-webkit：t=0〜601 は bottom 1271・`matrix(1,0,0,1,0,427.015625)`・1。t=701 で 980、801 で 854、901 以降 844・`none`・0。
- delay=0s は両方とも t=0 で閉じた位置・t=100 で動き出し・t=300 で none・0。

= 遅らせている間、transform は none でない（matrix＝閉じた位置）・getAnimations は 1。**計画の条件「transform が none」は使える**（step1 の 4) の替える場合には当たらない）。

### 公式コンテナ（mcr.microsoft.com/playwright:v1.65.1-resolute・GATE_WEBKIT=1）で :154

台本：`/home/kuroko/kuroko/_vault-work/782/e2e-docker.mjs`（#748 の写しに env `GATE_WEBKIT: '1'` を足した）。`PORT=8182 node <写し> --project=gate-webkit --workers=1 tests/e2e/art-editor-six.spec.js -g "下からのシート"`。

| 回数 | 結果 | 赤の注記 |
|---|---|---|
| --repeat-each=3 | 1 failed・2 passed | `{"bottom":1279,"H":844,"w":390,"W":390}`・Received 435 |
| --repeat-each=10 | 1 failed・9 passed | `{"bottom":1279,"H":844,"w":390,"W":390}` |

= **CI の赤（bottom 1277・Received 433）を手を加えずにコンテナで再現した**（13 回中 2 回・約 15%）。値の差 2px はシートの高さ＝書体の差。

コンテナで一時 spec（delay=0s・--repeat-each=5）：1 failed・4 passed。赤の回の時系列：

- t=0〜301 は bottom 1279・`matrix(1,0,0,1,0,435.015625)`・getAnimations 1 → **t=401 でいきなり 844・none・0**（途中の位置を経ない）。待ちは 168ms で通り、閉じた位置 1279 を測った（diff 435）。
- 緑の回は手元と同じ（t=100 で 980 前後・t=300 で none）。1回は待ちが 821ms まで掛かった。

= CI 相当の環境では、is-open が付いても 300〜400ms シートが閉じた位置のまま止まることがある（動きのフレームが進まない）。その間も transform は matrix・getAnimations は 1 なので、「is-open・transform none・2回同じ」の待ちなら閉じた位置では通らない。最後は none に着く＝「待てば開く」側（CI で開く動きが進まないまま、ではない）。

## CI の読み取り

（下に追記）
- run 46246802443（036f3a51・18:19 push）は 18:29:59〜18:34:02 に 60 秒おき 5 回読んで、5 回とも Status「In progress」（2/4 jobs completed＝char・audit は成功、e2e・webkit は走行中）＝**未了**。URL：https://github.com/hahero-asayake/bookshelf/actions/runs/46246802443 。step4 で CI を見る時にこの run の webkit の結論も合わせて読む。
- 赤の実例は前の2つ（run 46235394627・46242109862。後者の注記 `{"bottom":1277,"H":844,"w":390,"W":390}`・Received 433）＋公式コンテナでの再現（上）で足りると判定した。
- 読み取りの写し：`/home/kuroko/kuroko/_vault-work/782/ci/`（run.html・poll.log・poll.sh）。

## 直し（step2）

- `tests/e2e/helpers/art-editor.js` に `waitForArtSheetSettled(page)` を足した（export）。#art-drawer が **is-open・computed transform が 'none'・150ms 空けて2回測った top/left の差が 0.5 未満** の3つが揃うまで expect.poll で待つ（`.toBe('settled')`・timeout は既定）。揃わない時は `open=… transform=… top=a→b bottom=… H=… anims=…` の1行を返す＝時間切れの注記の Received に最後の実測が出る。anims は判定に使わない。
- `art-editor-six.spec.js`・`art-book-block-pick.spec.js` の `waitSheetStill` の写し2つを消し、呼ぶ所（six 5か所・pick 3か所）をこのヘルパーに替えた。
- :154 のテストだけ、待ちの直後に「is-open かつ |bottom − innerHeight| ≤ 2」を expect.poll で待つ行を足した。その後の測りと expect.soft（期待値）は1字も変えていない。
- アプリ本体（js・css・index.html）と playwright.config.js は触っていない（?v= は上げない）。
- stableGeom（動きの無い面＝同じ穴は出ない）はこのイシューでは直していない。3つ目の写しは step3 で寄せた（下）。

## 検証（step2・手元・PORT=8182）

### 一時 spec（transition-delay で開く動きを遅らせる）の直す前と後

| 環境 | delay | 直す前（waitSheetStill） | 直した後（waitForArtSheetSettled＋下端の待ち） |
|---|---|---|---|
| chromium | 0s | 緑（411ms で通る） | 緑（412ms） |
| chromium | .6s | **赤**（159ms で通り bottom 1273・差 429） | **緑**（1467ms まで待って bottom 844・transform none） |
| gate-webkit | 0s | 緑（413ms） | 緑（420ms） |
| gate-webkit | .6s | **赤**（159ms・bottom 1271・差 427） | **緑**（1471ms・bottom 844） |

### spec を流した結果

| 何を | 結果 |
|---|---|
| art-editor-six＋art-book-block-pick・chromium | 20 passed |
| 同・BACKNAV_WEBKIT=1 --project=webkit --workers=1 | 20 passed |
| :154（-g "下からのシート"）・gate-webkit --repeat-each=5 | 5 passed |
| GATE_WEBKIT=1 --project=gate-webkit --workers=1 全体（CI の test (webkit) と同じ並び） | **139 passed・13 skipped（6.0m）**＝#780 step3 の 126 に art-two-device-merge-778 の 13 本を足した数と同じ |
| npm run lint | 12 本中 0 本失敗 |
| npm test | 92 files・1390 passed（2 todo） |

### 公式コンテナ（v1.65.1-resolute・GATE_WEBKIT=1）

| 何を | 直す前（step1） | 直した後 |
|---|---|---|
| :154 --repeat-each=10 | 1 failed・9 passed（bottom 1279） | **10 passed** |
| :154 --repeat-each=3 | 1 failed・2 passed | （上の 10 回で代えた） |
| art-editor-six＋art-book-block-pick 全部（1回） | （流していない） | 19 passed・**1 failed** ＝ art-editor-six.spec.js:255「6: 表のボタンで…」PC 1280 の Test timeout 60000ms |

- 赤の :255 は文章ブロックの表のボタンの件で、引き出し（#art-drawer）も直したヘルパーも通らない。単独で --repeat-each=3 を流しても 6 本中 1 本が同じ時間切れ（コンテナでは直しと関係なく揺れる）。手元の gate-webkit 全体では緑。このイシューでは直さない（07 に書く文の案を提出に添える）。

### ヘルパーを強めたことで CI の webkit で新しく落ちうる所

CI で開く動きが既定の expect.poll の時間（5秒）内に none に着かない時だけ落ちる。落ちたら Received の1行で中身が分かる。

- art-editor-six.spec.js：PC の3か所（1 の本棚ブロック・本を選ぶ・幕を押す）と shelfBlockWithBooks（4 の PC/スマホ・artSix=0 のスマホ）。
- art-book-block-pick.spec.js：3か所（a〜d の2回と #758 の短文メモ・PC/スマホ）。
- 手元の chromium・webkit・gate-webkit・コンテナではどれも緑（PC の形は is-open で transform none＝落ちない）。

## 3つ目の写しを寄せた（step3・②の指示）

- `art-drawer-shelf-popover-sheet.spec.js` の `openEditorWithShelfBlock` の中の待ち（top を 150ms 空けて2回同じ）を消し、`waitForArtSheetSettled(page)` に替えた（import に足した）。PC・スマホの両方の経路が通る。
- これで引き出しの「止まるのを待つ」は helpers/art-editor.js の1本だけになった（tests/e2e に写しは残っていない）。

| 何を | 結果 |
|---|---|
| art-drawer-shelf-popover-sheet・chromium | 4 passed |
| 同・GATE_WEBKIT=1 --project=gate-webkit --workers=1 | 3 passed・1 skipped（PC 幅は webkit では skip＝148 行の設計どおり） |
| 同・BACKNAV_WEBKIT=1 --project=webkit --workers=1 | 3 passed・1 skipped（同） |
| 同・公式コンテナ gate-webkit --repeat-each=3 | 9 passed・3 skipped |
