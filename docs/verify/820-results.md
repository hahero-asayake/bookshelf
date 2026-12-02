# イシュー#820 結果：公開の設定（案C）の「保存しました。」を題の下の1つにまとめる

- 枝：issue/820（未 push）。土台：origin/main 907a5f70
- commit：d903123d（実装）・f672e355（?v=）・9d3f639d（E2E）・ba6c2135（results）・92d6a57a（題の下の行を sticky・css の ?v=）・e489390b（E2E #820 ③）・b55d5b69（scroll-padding-top を 160px）・この results の直しの commit
- 切り替え `bookshelf.flag.pubSettingsLook='0'`（#816 の形）の挙動は変えていない

## 完了の条件ごとの判定

| 条件 | 判定 | 根拠 |
|---|---|---|
| 案C で名前・自己紹介・アイコン（選ぶ・外す）・リンク（足す・外す）・色のどれを変えても、箱の中の「保存しました／外しました」が1つだけ | ✅ | E2E「#820 ①」（tests/e2e/publish-profile.spec.js・1280 と 390）。変えるたびに開き直す7回と、開き直さず続けて変える3回（自己紹介→アイコン→色）で、見えている知らせが `[{id:'pub-profile-saved', 題の下}]` の1つだけ。main（907a5f70）では同じ E2E が1280・390 とも7件ずつ食い違って赤（最大3つ並ぶ） |
| 下の方の欄（色）・リンクを外した後も知らせが画面の中に見える（②の差し戻しで足した条件） | ✅ | E2E「#820 ③」（1280・390）。下の端までスクロールして色を変えた後・リンクを外した後に、`#pub-profile-saved` が top≥0 かつ bottom≤innerHeight で、文が「保存しました。」／「外しました。」（リンクを外した時の今の文）。下の端から名前の欄へ focus しても、入力の上端が題の下の行の下端より下。css を直す前（ba6c2135）では 1280・390 とも赤、直した後は緑 |
| '0' の時は今のまま | ✅ | E2E「#820 ②」（アイコンの下・色の箱の中に出る）と、触っていない #814・#816 ⑤⑦ が緑 |
| 箱全体で同じ重なりを洗う | ✅ | 下の「洗い出し」。成功の知らせは3つ（題の下・アイコンの下・色の箱）。残りは箱の外か、失敗・状態の知らせ |
| 390・1280 の画像を置く | ✅ | 下の「画像」 |
| lint・npm test・publish-profile.spec（chromium・webkit）・audit（publish-settings）が緑 | ✅ | 下の「検証の数」 |
| push の前に tp | ⏳ | 1回目の tp で②が案A（sticky）を決めて差し戻し→直して2回目の tp（step3） |
| 本番の ?v=・route で受けて撮る | ⏳ | step4 |

## 作り

- 出し先の判定は `js/screens/public-profile.js` の `_pubSavedToTop()` の1か所（`_pubLookOn()` が真で、`#pub-profile-saved` が `#pub-look-top` の中にある時だけ真）。
- アイコン：`_pubAvatarMsg` の成功（`!bad`）は `_pubProfileShowSaved` へ回し、欄の横（`#pub-avatar-msg`）を空にする。失敗は欄の横のまま（どの入力が落ちたかを示すため）。
- 色：`js/screens/article-editor.js` の配色の保存の後、`typeof` で守って `_pubSavedToTop()` が真なら `#art-site-theme-hint` を隠して題の下へ出す。偽なら今までの行のまま。
- 文言は変えていない。
- 題の下の行（css/bookshelf.css `.pub-look-top`）は頭（`.pub-look-hd`・56px）の下に `position: sticky; top: 56px` で付いて来る。背景は箱の色（`var(--panel)`）で、左右は箱の余白まで塗る（390 は ±16px・901px 以上は ±32px）。欄へ移る時のスクロールが行の裏に入らないよう、`.pub-look .modal-content` に `scroll-padding-top: 160px`（頭 56px＋行の2〜3行分＋余裕。136px では webkit の 390 で名前の欄が行の下に 4px 潜ったため上げた・b55d5b69）。'0' には `.pub-look-top` が無いので影響しない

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
  - 色を押した直後の `#pub-profile-saved` の位置（json の savedLineAfterTheme）：C-390・C-1280 とも top=64・bottom=84＝画面の中（頭 56px の直下）
  - 目で数えた数：C-*-top も C-*-theme（色を押した直後の位置）も「保存しました。」が題の下に1つ
  - sticky にする前（ba6c2135）の同じ画像：`_vault-work/820/shots/impl-before-sticky/`（C-*-theme は画面の中に0・top=-285 / -224）
- 撮った台本：`_vault-work/820/scripts/check-impl-820.spec.js`（#817 の check-impl-817 を写し、WT を issue-820・出力を shots/impl に替えた）。名前・自己紹介・アイコン・リンク（案C は3件・'0' は1件）・色の順に変えた後を撮る

## 検証の数（PORT=8120・2026-12-02）

### 区切り線の後（b127d86f・push の直前・origin/main 907a5f70 の上）

| 何 | 結果 | ログ（_vault-work/820/） |
|---|---|---|
| publish-profile.spec（chromium） | 28 passed | step4-chromium.log |
| publish-profile.spec（webkit・`BACKNAV_WEBKIT=1`） | 28 passed | step4-webkit.log |
| `npm run audit -- --grep=publish-settings` | 巡回 24 passed・layout：clip 0/64・overflow 0/30（上限以内） | step4-audit.log |
| `npm run lint`（rebase の後） | 12 本中 0 本失敗 | step4-lint.log |
| `npm test`（rebase の後） | 110 files・1749 passed（2 todo） | step4-unit.log |
| `check:version --range=origin/main..HEAD` | OK | — |

### sticky の直しの後（e489390b）

| 何 | 結果 | ログ（_vault-work/820/） |
|---|---|---|
| `npm run lint` | 12 本中 0 本失敗 | step3c-lint.log |
| `npm test` | 110 files・1749 passed（2 todo） | step3c-unit.log |
| publish-profile.spec＋publish-article-editor.spec（chromium・`--fully-parallel --workers=4`） | 140 passed（#820 ③ の2本を足した） | step3c-chromium.log |
| publish-profile.spec（webkit・`BACKNAV_WEBKIT=1`・`--fully-parallel --workers=4`） | 28 passed | step3c-webkit.log |
| `npm run audit -- --grep=publish-settings` | 巡回 24 passed・a11y/buttons/layout とも上限以内（layout：clip 0/64・overflow 0/30） | step3c-audit.log |
| `check:version --range=origin/main..HEAD` | OK | — |
| #820 ③ を直す前の css（ba6c2135 の css）で流す | chromium の 1280・390 とも赤（色の後 inView=false） | — |
| 他の spec（back-nav-matrix 等の5本・webkit の3本） | sticky の後は流し直していない（1回目の tp の時は緑）。②の差し戻しの流し直しの一覧に無く、run の時間の内で上の物を優先した | — |

### 1回目の tp の時（ba6c2135・sticky の前）

| 何 | 結果 | ログ（_vault-work/820/） |
|---|---|---|
| `npm run lint` | 12 本中 0 本失敗 | step3-lint.log |
| `npm test` | 110 files・1749 passed（2 todo） | step3-unit.log |
| publish-profile.spec＋publish-article-editor.spec（chromium・`--fully-parallel --workers=4`） | 138 passed | step3-chromium.log |
| publish-profile.spec（webkit・`BACKNAV_WEBKIT=1`・`--fully-parallel --workers=4`） | 26 passed | step3-webkit.log |
| `npm run audit -- --grep=publish-settings` | 巡回 24 passed・a11y/buttons/layout とも exit 0（layout：clip 0/64・overflow 0/30） | step3-audit.log |
| 他の spec（chromium）：back-nav-matrix・checklist-timing・focus-trap-deeplink・publish-target-demotion・sync-chosen-mark | 186 passed | step3-extra-chromium.log |
| 他の spec（webkit）：back-nav-matrix・checklist-timing・focus-trap-deeplink | 166 passed・6 skipped（spec 側の webkit 除外） | step3-extra-webkit.log |

## 本番の確かめ（push b127d86f・2026-12-02）

- push：`907a5f70..b127d86f -> main`（10:57 JST）。
- 本番の `?v=`（`https://asayake.org/bookshelf/index.html`・10:58 に出た）：`css/bookshelf.css?v=2026120240`・`js/screens/public-profile.js?v=2026120220`・`js/screens/article-editor.js?v=2026120220`。Pages の run 46791282919 は success。
- 撮った台本：`_vault-work/820/scripts/prod-820.spec.js`（#817 の prod-817.spec.js の型。本番のアプリを開き、偽ハブ `https://mockhub.test` を route で受ける＝本物のアカウントには入らない。hub は触っていない）。
- 数えた結果（`_vault-work/820/shots/prod/C-390.json`・`C-1280.json`）：390・1280 とも、名前・自己紹介・アイコン・リンク・色のどれを変えた後も「保存しました」は1つで、`#pub-profile-saved`（題の下）。色を変えた直後も top=64・bottom=84＝画面の中。
- 画像：`_vault-work/820/shots/prod/C-390-theme.png`・`C-1280-theme.png`（色を変えた直後）・`C-390-top.png`・`C-1280-top.png`（頭まで戻した）。

## CI（push b127d86f）

- run：https://github.com/hahero-asayake/bookshelf/actions/runs/46791284742
- 最大待ち時間5分（11:04 JST）の時点：test (char)＝success、test (e2e)・(webkit)・(audit)＝in_progress。Visual（46791284802）＝success。
- その後の結論は、この節を足した後で見た分を step4 の報告に書く。

## CI 46784275975（#817 の 7186abed・ついで）

- 結論：success（全ジョブ緑。run は 2026-12-02 01:27Z＝10:27 JST に completed）。赤が無いので原因の調べは無し。

## 戻し方

1. `git revert <results の直しの sha> b127d86f ec7a72ac b55d5b69 e489390b 92d6a57a ba6c2135 9d3f639d f672e355 d903123d`（新しい順）
2. revert で index.html の `css/bookshelf.css`・`screens/article-editor.js`・`screens/public-profile.js` の `?v=` が古い値へ戻る。その時の origin/main の index.html の値より新しい値へ上げ直し、`npm run check:version -- --range=origin/main..HEAD` で確かめる（古い値のままだと端末の控えが前の版を出し続ける）

## 気づいた事と直し（1回目の tp → ②が案A に決めて差し戻し → 直した）

1回目の tp の時（ba6c2135）：`.pub-look-top`（題の下の行）は sticky ではなく（sticky なのは頭の `.pub-look-hd` だけ）、下の方の欄（色）を変えた直後は知らせが画面の外にあった。390 は top=-285px、1280 は top=-224px で、どちらも見えなかった（`_vault-work/820/shots/impl-before-sticky/C-390-theme.png`・`C-1280-theme.png`）。前は色の箱の中に出ていたので、直さずに出すと悪くなる。

案は A（題の下の行を頭と一緒に sticky）・B（知らせだけ頭の中に出す）・C（今のまま）の3つを出した。②は A に決めた。理由は、K5 の約束（題の下の1行）を変えずにどこで変えても見えること。未反映の行が出ている間は上の約60px が埋まるが、その行も要る情報なので受け入れる。

直した事（92d6a57a・e489390b・b55d5b69）：
- css：`.pub-look-top { position: sticky; top: 56px; z-index: 5; background: var(--panel); }`。左右は箱の余白まで塗り、下を流れる中身を隠す（390 は ±16px・901px 以上は ±32px）。`.pub-look .modal-content { scroll-padding-top: 160px; }`（136px では webkit の 390 で入力が 4px 潜ったので上げた）で、欄へ移る時のスクロールが行の裏に入らないようにした。
- `?v=`：`css/bookshelf.css` を 2026120210 → 2026120230 に上げた。`check:version --range=origin/main..HEAD` は OK。
- E2E「#820 ③」（1280・390）：下の端で色を変えた後と、リンクを外した後に、知らせが画面の中にあるかを見る。下の端から名前の欄へ移っても、入力が題の下の行に潜らないかも見る。直す前の css では 1280・390 とも赤、直した後は緑。
- 後の画像：`_vault-work/820/shots/impl/C-390-theme.png`・`C-1280-theme.png`。題の下の行（保存しました。＋未反映の知らせ）が頭の直下に付いて来ている。`-top` の見た目は直す前と同じ。
- '0' には `.pub-look-top` が無いので変わらない（#820 ②・#814・#816 ⑤⑦ が緑）。

step3 の tp の後（②の追加指示・b127d86f）：行のすぐ下を流れる欄の説明文（例「自分のページの題と ©…」）が行の続きに見えたので、`.pub-look-top` の下に `border-bottom: 1px solid var(--line)`（頭 `.pub-look-hd` の下の線と同じ色）を常に引いた。付いている時だけ出す判定は入れていない。css の `?v=` を 2026120230 → 2026120240 に上げた（check:version OK）。撮り直した `C-1280-theme.png`・`C-390-theme.png` で、行の下に線があり説明文と分かれている。
