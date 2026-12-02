# イシュー#820 結果：公開の設定（案C）の「保存しました。」を題の下の1つにまとめる

- 枝：issue/820（未 push）。土台：origin/main 907a5f70
- commit：d903123d（実装）・f672e355（?v=）・9d3f639d（E2E）・この results の commit
- 切り替え `bookshelf.flag.pubSettingsLook='0'`（#816 の形）の挙動は変えていない

## 完了の条件ごとの判定

| 条件 | 判定 | 根拠 |
|---|---|---|
| 案C で名前・自己紹介・アイコン（選ぶ・外す）・リンク（足す・外す）・色のどれを変えても、箱の中の「保存しました／外しました」が1つだけ | ✅ | E2E「#820 ①」（tests/e2e/publish-profile.spec.js・1280 と 390）。変えるたびに開き直す7回と、開き直さず続けて変える3回（自己紹介→アイコン→色）で、見えている知らせが `[{id:'pub-profile-saved', 題の下}]` の1つだけ。main（907a5f70）では同じ E2E が1280・390 とも7件ずつ食い違って赤（最大3つ並ぶ） |
| '0' の時は今のまま | ✅ | E2E「#820 ②」（アイコンの下・色の箱の中に出る）と、触っていない #814・#816 ⑤⑦ が緑 |
| 箱全体で同じ重なりを洗う | ✅ | 下の「洗い出し」。成功の知らせは3つ（題の下・アイコンの下・色の箱）。残りは箱の外か、失敗・状態の知らせ |
| 390・1280 の画像を置く | ✅ | 下の「画像」 |
| lint・npm test・publish-profile.spec（chromium・webkit）・audit（publish-settings）が緑 | ✅ | 下の「検証の数」 |
| push の前に tp | ⏳ | この results の commit の後で②へ tp（step3） |
| 本番の ?v=・route で受けて撮る | ⏳ | step4 |

## 作り

- 出し先の判定は `js/screens/public-profile.js` の `_pubSavedToTop()` の1か所（`_pubLookOn()` が真で、`#pub-profile-saved` が `#pub-look-top` の中にある時だけ真）。
- アイコン：`_pubAvatarMsg` の成功（`!bad`）は `_pubProfileShowSaved` へ回し、欄の横（`#pub-avatar-msg`）を空にする。失敗は欄の横のまま（どの入力が落ちたかを示すため）。
- 色：`js/screens/article-editor.js` の配色の保存の後、`typeof` で守って `_pubSavedToTop()` が真なら `#art-site-theme-hint` を隠して題の下へ出す。偽なら今までの行のまま。
- 文言・CSS は変えていない。

## 洗い出し（origin/main 907a5f70・詳細は _vault-work/820/inventory.md）

### 保存の成功の知らせ（まとめた物）

| id | 置き場 | 案C の前 | 案C の後 |
|---|---|---|---|
| #pub-profile-saved | 題の下の行 #pub-look-top | 名前・自己紹介・リンク | 全部（名前・自己紹介・アイコン・リンク・色）をここに1つ |
| #pub-avatar-msg | アイコンの説明の下 | アイコンを選ぶ・外す | 成功は出さない（失敗だけ） |
| #art-site-theme-hint | 色の箱の中 | 配色を保存した後（開き直しても消えなかった） | 出さない |

### まとめない物（失敗・状態・箱の外）

| id | 中身 |
|---|---|
| #pub-avatar-msg（is-bad） | 読めない・画像が読めない・保存できない・外せない |
| #pub-profile-link-msg | 使える物の案内・URL の誤り・上限 |
| #pub-reflect-state | 題の下の2行目＝未反映／反映しました の状態 |
| #pub-profile-pending | まだ公開に反映していません |
| #pub-profile-bio-count | 字数 |
| #publish-hub-status・#publish-repo-status・#affiliate-hint | 公開先・アフィリエイトの状態 |
| 配色の保存の失敗 | toast |
| 記事エディタの toast・保存状態・#art-merge-notice | 箱の外 |

## 画像

- 前（本番・#817 step8）：`_vault-work/817/shots/prod/C-full-390-top.png`（題の下とアイコンの下に2つ）・`C-full-390.png`（色の箱の中に1つ）
- 後（worktree issue-820・chromium）：`_vault-work/820/shots/impl/`
  - 案C：`C-390-top.png`・`C-390-avatar.png`・`C-390-theme.png`・`C-1280-top.png`・`C-1280-avatar.png`・`C-1280-theme.png`
  - '0'：`off-390-*.png`・`off-1280-*.png`
  - 数えた結果：`C-390.json`・`C-1280.json`＝`pub-profile-saved`（題の下）の1つ。`off-390.json`・`off-1280.json`＝アイコンの下・題の下の行の位置（'0' は箱の下の方）・色の箱の3つ（'0' の今の挙動）
  - 目で数えた数：C-*-top は「保存しました。」が題の下に1つ。C-*-theme（色を押した直後の位置）は画面の中に0
- 撮った台本：`_vault-work/820/scripts/check-impl-820.spec.js`（#817 の check-impl-817 を写し、WT を issue-820・出力を shots/impl に替えた）。名前・自己紹介・アイコン・リンク（案C は3件・'0' は1件）・色の順に変えた後を撮る

## 検証の数（PORT=8120・2026-12-02）

| 何 | 結果 | ログ（_vault-work/820/） |
|---|---|---|
| `npm run lint` | 12 本中 0 本失敗 | step3-lint.log |
| `npm test` | 110 files・1749 passed（2 todo） | step3-unit.log |
| publish-profile.spec＋publish-article-editor.spec（chromium・`--fully-parallel --workers=4`） | 138 passed | step3-chromium.log |
| publish-profile.spec（webkit・`BACKNAV_WEBKIT=1`・`--fully-parallel --workers=4`） | 26 passed | step3-webkit.log |
| `npm run audit -- --grep=publish-settings` | 巡回 24 passed・a11y/buttons/layout とも exit 0（layout：clip 0/64・overflow 0/30） | step3-audit.log |
| 他の spec（chromium）：back-nav-matrix・checklist-timing・focus-trap-deeplink・publish-target-demotion・sync-chosen-mark | 186 passed | step3-extra-chromium.log |
| 他の spec（webkit）：back-nav-matrix・checklist-timing・focus-trap-deeplink | 166 passed・6 skipped（spec 側の webkit 除外） | step3-extra-webkit.log |

## CI 46784275975（#817 の 7186abed・ついで）

- 結論：success（全ジョブ緑。run は 2026-12-02 01:27Z＝10:27 JST に completed）。赤が無いので原因の調べは無し。

## 戻し方

1. `git revert <この results の sha> 9d3f639d f672e355 d903123d`（新しい順）
2. revert で index.html の `screens/article-editor.js`・`screens/public-profile.js` の `?v=` が古い値へ戻る。その時の origin/main の index.html の値より新しい値へ上げ直し、`npm run check:version -- --range=origin/main..HEAD` で確かめる（古い値のままだと端末の控えが前の版を出し続ける）

## 気づいた事（直していない・②の判断に回す）

`.pub-look-top`（題の下の行）は sticky ではない（css/bookshelf.css L4800）。sticky なのは頭の `.pub-look-hd`（L4788）だけ。そのため、下の方の欄（色）を変えた時、知らせは画面の外にある。

- 測った値（色を押した直後・`#pub-profile-saved` の位置）：390 は top=-285px、1280 は top=-224px。**どちらも画面の外**（390 だけでなく 1280 も）。
- 画像：`_vault-work/820/shots/impl/C-390-theme.png`・`C-1280-theme.png`（画面の中に「保存しました」が無い）。頭まで戻すと題の下に出ている（`C-390-top.png`）。
- 前は色の箱の中に出ていたので見えていた。'0' でも色の知らせは箱の中（一覧の下）。今回の直しで、案C の色の知らせは見えなくなる。色の行の名前（「ローズ・黒地」）は変わる。

案（②が tp で決める）：

| 案 | 中身 | 良い点 | 悪い点 |
|---|---|---|---|
| A：題の下の行を頭と一緒に sticky | `.pub-look-top` を `position: sticky; top: 56px`（頭の高さ）にし、背景を付ける | 知らせはいつも見える。置き場は K5 の「題の下の1行」のまま。直しは CSS が主 | 未反映の行（2行目）も付いて来ると、390 で常に約60px が埋まる。保存の行だけを sticky にすると、1行目と2行目が離れる。下の欄に被る影の調整が要る |
| B：知らせだけ頭の中に出す | 保存の時は頭（sticky の `.pub-look-hd`）の題の横か下に「保存しました。」を数秒出し、題の下の行は状態（未反映）だけにする | 高さが増えない。どの位置でも見える | K5（題の下の1行目に保存の状態）を変える＝案C の形が変わる。1280 は頭の右にボタンがあり、置き場の幅が狭い |
| C：今のまま出す | 何もしない | 直しが要らない | 色を変えた時に知らせが見えない（色の行の名前が変わるのが手がかりになるだけ） |

③の推し：A（保存の行だけでなく、題の下の行ごと sticky）。置き場の約束を変えず、色でも見える。高さが気になるなら、未反映の行が出ている時だけ増える形にする。
