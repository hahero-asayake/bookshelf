# イシュー#791 検証記録：CI の audit が e3a7a2dc から赤

## step1：worktree を整え、赤を手元で確かめ直す（2026-11-30 00:12〜00:15 JST）

### 起点

- worktree `issue-791` の HEAD＝`ee976853`＝`origin/main` の先頭（fetch 後に一致を確認）。作業ツリーは clean。
- `node_modules` は worktree 直下の実フォルダ（symlink ではない）。`npm run check:deps` → 「node_modules は package-lock.json と一致 (直接の依存 9 件)」。
- 計画runの一時 worktree `_vault-work/791/plan-wt` は `_vault-work/791/_trash/plan-wt` へ mv し、`git worktree prune` を打った（`git worktree list` に plan-wt は残っていない）。`_vault-work/791/plan-sweep1.log` は残した。

### 原因（計画runで突き止め、step1 で再現）

- 件数は基準を超えていない。赤の run 46272095455（e3a7a2dc）の注記は、緑の run 46249335024（2453a7f7）と同じ：表示崩れ 94（clip 64・overflow 30）・ボタン名 8・aria 22（axe 6・自前 16）。`tests/audit/baseline.json` は clip 70・overflow 30・variants 8・axe 6・自前 16 で、全部が上限以内。
- 落ちているのは巡回（playwright）そのもの。`scripts/run-audit.mjs` 16行 `if (pw !== 0) status = 1`。
- #785 が監査に2画面を足した：`art-list-sheet`（50816334・step5）と `art-bulk-bar`（f028a3cc・step6）。場所は `tests/audit/screens.js` 37-38行・`tests/audit/open-article.js` 31-40行。開き方は publish-list の後で `#art-list-sort-btn`／`#art-list-select` を押す。
- 監査の publish-list は記事が0件（`tests/audit/open.js` 68-74行 → `tests/audit/app.js` 115-123行の mockPublishAdapter は空の Map）。
- 道具の段 `#art-list-tools` は記事が1件以上の時だけ出る（`js/screens/article-editor.js` 986行と1063-1065行＝#779 の仕様）。0件では2つのボタンが見えず、click が既定の120秒で時間切れになる。
- 2画面×6幅×4組合せ＝48本が落ちる。CI（workers=4）では約24分余計にかかる。

### CI の最新 run（46274810585・ee976853）の結論（00:14 に run 画面の HTML で読んだ）

- run の状態：**In progress**・「3/4 jobs completed」。
- 終わった3つ：test (char)・test (webkit)・test (e2e)。注記は各「E2E 失敗 0件」（Playwright Run Summary：575 skipped 199 passed (2.5m)／13 skipped 167 passed (9.4m)／ほか1つ 失敗 0件）。
- 走行中：**test (audit)**（注記がまだ無い）。計画の見込みどおり、48本の時間切れを待っている途中と見られる（結論は step5・step6 で読み直す）。

### 手元の再現（char-1440・standard/light・時間切れ25秒・PORT=8191）

コマンド：

```
PORT=8191 PLAYWRIGHT_BASE_URL=http://localhost:8191 AUDIT_RUNS=standard/light \
  node node_modules/@playwright/test/cli.js test -c playwright.audit.config.js \
  --output=test-results-audit/791-pre tests/audit/all.spec.js --project=char-1440 \
  -g "art-list-sheet|art-bulk-bar|publish-settings" --timeout=25000
```

結果（全ログ＝`~/kuroko/_vault-work/791/step1-pre.log`）：

```
✘  1 [char-1440] › tests/audit/sweep.js:52:13 › a11y+buttons+layout [standard/light]: publish-list → art-list-sheet (25.1s)
✘  2 [char-1440] › tests/audit/sweep.js:52:13 › a11y+buttons+layout [standard/light]: publish-list → art-bulk-bar (25.0s)
✓  3 [char-1440] › tests/audit/sweep.js:52:13 › a11y+buttons+layout [standard/light]: publish-list → publish-settings (511ms)
2 failed / 1 passed (51.7s)
```

- art-list-sheet：`locator.click: Test timeout of 25000ms exceeded.` … `locator resolved to <button ... id="art-list-sort-btn" ...>` … `element is not visible`（47回以上再試行）… `at open-article.js:34`。
- art-bulk-bar：`Test timeout of 25000ms exceeded.`（call log は出ず）。error-context の page snapshot に「まだ公開記事がありません。「新規」から作ってください。」があり、一覧は0件・［選ぶ］は見えていない＝同じ原因。
- publish-settings は通る＝publish-list までの開き方は壊れていない。

判定：期待どおり（2本が ✘・publish-settings が ✓）。step2 の直しへ進める。

## step2：監査に「記事のある一覧」の見本と行を足し、2画面を開けるようにする（2026-11-30 00:15〜00:19 JST）

### 直したところ

- `tests/audit/app.js`：`sampleArticles(data)` を足した（1件の形は `tests/e2e/art-list-tools-779.spec.js` と同じ・日時は固定）。
  - standard（8件）：未公開／公開中／公開の後に変えた（変更あり）／中身が空（`無題の記事`・blocks 空）／別の版の組（mergeNote original・variant）／本ブロック（B000000001）／タグ2個。
  - many（60件）：779 の spec と同じ作り（5件に1件が公開中・更新の順は (i*37)%60）。
  - long（8件）：standard と同じ並びで、題は全角80字、タグは全角20字×3個。
  - 779 の spec の sampleArticles には手を入れていない。
- `mockPublishAdapter(page, { articles } = {})`：articles を渡すと Map に `private/publish/articles.json` → `{ articles }` を入れる。引数なし（0件）の呼び方は今までどおり。
- `tests/audit/screens.js`：publish-list の次に `publish-list-filled`（記事の一覧（記事あり）・scope なし）を足した。publish-list（0件）の行は残した。
- `tests/audit/open.js`：`publish-list-filled` の開き方を足した（after なし・root `#art-list-sort-btn`）。
- `tests/audit/open-article.js`：art-list-sheet と art-bulk-bar の after を `publish-list-filled` に変えた。

### 絵の待ち方（選んだ方と理由）

**差し替えはせず、アプリの見張りと同じ範囲のカードの絵が出そろうのを `expect.poll` で待つ方を選んだ**（`waitCardImagesSettled`）。
- 待つ範囲は、画面（上下を400px広げる）と、スクロールで切れる親の枠を重ねたもの。アプリの IntersectionObserver（rootMargin `400px 0px`）と同じにした。その範囲のカードが全部 `pp-card-has-img` か `pp-card-no-img` になるまで待つ。上限は20秒。
- 理由：`page.clock.install` は時刻を固定するだけで、時計は進む。実測でも絵は時間内に出そろったので、差し替えは要らなかった。本物の絵で測れば、絵があるカードの見た目のまま検出できる。
- 実測（一時的に数を出して確かめた。今のコードには残していない）：幅とデータごとに、出た絵の数は2回とも同じだった（揺れなし）。`pp-card-no-img` は0。
  - standard：1024・1440・1920 で 8/8、768 で 2/8、390・820 で 3/8。
  - many：1920 で 48/60、1440 で 30/60、1024 で 28/60、390・820 で 3/60、768 で 2/60。
  - long：standard と同じ数。
  - 範囲の外のカードは、スクロールするまで絵を作らない。これはアプリの仕様のとおり。

### 確かめた事

- a・b：`-g "publish-list"`・`--timeout=25000`・AUDIT_RUNS なし（4組合せ）で6幅を流した → **240 passed (45.2s)**（10列×6幅×4組合せ。standard/light の6幅を含む）。列は publish-list-filled → art-list-sheet／art-bulk-bar、publish-list → art-viewing 以降の7列、publish-list → publish-settings。char-1440 の standard/light だけを先に流した時も 10 passed（ログ：`_vault-work/791/step2-a1440.log`・`step2-b.log`）。
- c：`npm test` → Test Files 95 passed・Tests 1445 passed（`audit-screens-coverage.test.js` の5本を含む）。`npm run lint` → 12 本中 0 本失敗。

## step3：全件を2回流した件数と新しい検出（2026-11-30 00:19〜00:25 JST）

- 1回目：`PORT=8191 … AUDIT_FROM=test-results-audit/791-r1 npm run audit -- --workers=6` → 巡回は **816 passed・exit 0（158秒）**。結果は a11y exit 0・**buttons exit 1**・layout exit 0。ログは `_vault-work/791/step3-run1.log`。
- 2回目：`AUDIT_FROM=test-results-audit/791-r2` → 816 passed・exit 0（124秒）。3検査の結論は1回目と同じ。ログは `step3-run2.log`。
- **2回の「件数」「OK/違反」の行と「増えた／消えた」の全行を diff した → 同じだった**（揺れなし）。
- 巡回の本数は、直す前が744本で、今回は816本（+72本＝新しい3画面の列）。

### 件数の表

| 検査 | 種類 | 上限 | 直す前（緑の run 46249335024） | 今回 |
|---|---|---|---|---|
| layout | clip | 70 | 64 | **70**（上限ちょうど） |
| layout | overflow | 30 | 30 | 30 |
| layout | pageX | 0 | 0 | 0 |
| layout | overlap | 0 | 0 | 0 |
| buttons | variants | 8 | 8 | **17（超過 +9）** |
| a11y | axe | 6 | 6 | 6 |
| a11y | button・link・image | 0・0・0 | 0・0・0 | 0・0・0 |
| a11y | input | 2 | 2 | 2 |
| a11y | inputPlaceholderOnly | 12 | 12 | 12 |
| a11y | select | 2 | 2 | 2 |
| a11y | other | 0 | 0 | 0 |

（「直す前」の自前16 は input 2＋inputPlaceholderOnly 12＋select 2。）

### 「増えた」の全行

**新しい3画面の分**
- buttons（10行）：
  - `act:edit` の名前が9種類になった。publish-list-filled の格子のカード `#art-list > li.pp-row > button.pp-card-art` の名前が、記事ごとに「<題> を開く」で8種類（タグつきの記事・元の版・公開中の記事・公開後に変えた記事・別の版・未公開の記事・本の記事・無題の記事）。これまで1種類だけだった shelf-tree-menu `#tree-node-menu > button`「編集」が、同じ操作キー（`data-act="edit"`）の組に入った。
  - `std:cancel` に「やめる」が増えた（art-bulk-bar の `#art-bulk-cancel`）。
  - 幅はどれも全幅。ボタン名の検出は幅ごとに分けない。
- layout clip（6行）：publish-list-filled の `#art-list > li.pp-row > button.pp-card-art > span.pp-row-title`。幅は char-390・768・820・1024・1440・1920（それぞれ standard・many・long の3データ）。
- a11y：増えた行は無い。

**それ以外の画面の分**
- 増えた行は無い。
- layout で「消えた」が6行ある：`clip|art-edit|#art-drawer-list > div.art-drawer-item > div.art-cover`・`… > div.art-drawer-item-title` × char-1024・1440・1920。findings/layout.json（基準を記録した時）にはこの6行があった。緑の run（64）でも既に無かった計算になる（70−6＝64）＝#791 より前から消えていたと見ている。#791 の変更は art-edit の列に触れていない。

### 上限を超えた種類と扱いの案

**buttons variants：17（上限8・+9）**

1. `act:edit`（+8）：格子のカードの名前は、記事を見分けるために題を含む（`js/screens/article-editor.js` 1229-1231行）。検出器は `data-act` の値だけで組を作るので（`tests/audit/detectors/button-names.js` 21行）、題の数だけ「揺れ」に数えている。ツリーの「編集」（本棚を編集）と記事のカード（記事を開く）は、別の画面の別の操作が、局所の振り分けの鍵 `edit` を共有しているだけ。
   - (ア) UI を直す：カードの名前を全部同じ「記事を開く」にする → 読み上げで記事を見分けられなくなる（a11y が悪くなる）。見た目は変わらないが、**採らない**。`data-act` の名前を変えても、題ごとに名前が違うのは残るので解けない。
   - **(イ) 監査の作りを直す【推す】**：button-names の検出器を2つ直す。
     - ①名前が、そのボタンの中の文字（＝記事の題）を含む時は、そこを「{中の文字}」に置き換えてから比べる（項目ごとの名前の型を1種類と数える）。
     - ②`data-act` の操作キーに、いちばん近い id を持つ入れ物を付ける（`act:edit@art-list`・`act:edit@tree-node-menu`。data-act は画面の中の振り分けの鍵で、アプリ全体の操作の名前ではないため）。
     - 見込みは act:edit 分が +8→0。UI と見た目は変わらない。直したら selftest（tests/audit/selftest）で、変異検査が引き続き揺れを捕まえることを確かめる。
   - (ウ) 基準値を 8→16 に上げる → 本物の揺れも隠れるので推さない。
2. `std:cancel`「やめる」（+1）：`#art-bulk-cancel` の文字「やめる」は、ui-standards §1 の公開記事モーダルの行で決まっている（「［やめる］は選ぶ状態だけやめ」・#785）。この操作は入力のキャンセルではなく、選ぶ状態から出るもの。
   - (ア1) 文字を「キャンセル」にする → 見た目が変わる（文字と幅）。ui-standards とも食い違う。#791 では行わない。
   - **(ア2) id を `#art-bulk-exit` に改める【推す】** → 見た目は変わらない。「選ぶ状態から出る」という意味に id を合わせる。触るのは index.html・js/screens/article-editor.js・css/bookshelf.css・tests/e2e/art-list-tools-779.spec.js の4ファイル（#784 と重なる3ファイルは、id の1行ずつ）。検出器は操作キーなし（未分類）として扱う。
   - (ウ) 基準値を 8→9（理由＝ui-standards §1 で決まった文言）→ (ア2) が見た目を変えずに済むので次点。

**layout clip：70（上限70・超過なし。ただし上限ちょうど）**
- +6 の `span.pp-row-title` は、絵が出たカードで題を読み上げ専用に隠す作り（`css/bookshelf.css` 4883行 `.pp-card.pp-card-has-img .pp-row-title { width:1px; height:1px; clip: rect(0 0 0 0) … }`）。意図した表示。
- 上限に収まったのは、art-edit の6行が消えていたから。その6行が戻ると 76 で超過する。
- **(ウ) layout-allowlist.json に `{ kind: 'clip', selector: '.pp-card.pp-card-has-img .pp-row-title', reason: '絵の出たカードの題は読み上げ専用に隠す (css 4883行)' }` を足す【推す】**（②の承認が要る）。
- (イ) 検出器で 1px・clip:rect の「読み上げ専用」の要素を一般に外す、でもよい（他の画面にも効く・作りが大きい）。

**超過なし**：a11y の全種類・layout の overflow・pageX・overlap。

### この step で書き換えていないもの
baseline.json・layout-allowlist.json・findings/*.json は触っていない。

## step4（②の判定に沿った片付け・commit bc8b51c0）

- A：検出器 `tests/audit/detectors/button-names.js` で、名前がボタンの中の文字を含む時は「{中の文字}」に置き換えてから比べるようにした（名前＝中の文字そのものの時は置き換えない＝変異検査 button の「変異検査のとじる」はそのまま数える）。残った差は act:edit の「{中の文字} を開く」（格子のカード）と「編集」（ツリー）の1件。カードの `data-act="edit"` は E2E の6本以上が使うため article-editor.js の中だけでは改められない＝基準値 buttons.variants を 8→9（②の判定どおり）。
  - 置き換えで既存の名前の書き方が変わった（種類の数は同じ）：std:back「記事の一覧へ戻る」→「{中の文字}へ戻る」・「← 設定」→「← {中の文字}」、std:close「← ホーム」→「← {中の文字}」。
- B：`#art-bulk-cancel` → `#art-bulk-exit`（index.html 937行・article-editor.js 232行・css 4836行・art-list-tools-779.spec.js 294/442/457行）。?v= は css・article-editor.js とも 2026113001。
- C：layout-allowlist.json に `.pp-card.pp-card-has-img .pp-row-title` を足した。
- findings/*.json は `--baseline=/tmp/791-throwaway-baseline-<検査>.json` で記録し直した（buttons・layout が変わり、a11y は変化なし）。

| 種類 | 上限（前→後） | 件数（step3→step4） |
|---|---|---|
| variants | 8→9 | 17→9 |
| clip | 70 | 70→64 |
| overflow | 30 | 30→30 |
| a11y（axe 6・input 2・inputPlaceholderOnly 12・select 2・ほか0） | 変えず | 変わらず |

### 検査
- `npm run audit -- --workers=6`（PORT=8191）：816 passed・exit 0。a11y／buttons（variants 9/9）／layout（clip 64/70）とも「OK: 上限以内」。前回の一覧との差なし。
- 変異検査 `AUDIT_PLANT=aria,button,clip`：a11y exit 1（axe 8・button 2）・buttons exit 1（variants 10）・**layout exit 0（clip 70/70）＝通らない**。clip の上限 70 に、#791 より前から6件分の余り（art-edit の6行が消えている・緑の run も 64）があり、植えた6件がちょうど余りに収まった。origin/main でも clip は 64/70 なので、同じく捕まらない見込み（手元では流していない・#791 由来ではない）。直すには clip の上限を 70→64 に下げる（締める方向）。基準値を動かすのは②の承認が要るので、②へ返す。
- `npm run lint`：12 本中 0 本失敗。`npm test`：95 files・1445 passed。
- E2E（chromium）：art-list-tools-779・art-list-grid-785・publish-article-editor で 140 passed。
- visual「記事の一覧」：手元で 5 failed／1 passed（1514〜1629 px・ratio 0.01）。同じ操作を origin/main の一時 worktree で流しても同じ 5 failed で、撮れた actual.png は5幅とも **#791 と origin/main でバイト単位で同じ**＝#791 の変更で見た目は変わっていない。差は手元の環境（基準画像は公式コンテナで撮る・#728）のもの。

## step4 やり直し（②の差し戻し：clip の上限 70→64）

- `tests/audit/baseline.json` の layout.clip を 70→64 にした。理由は、余りの6件が art-edit の引き出しの6行で、#791 より前から測られていない分だから。その6行が戻る時は、その直しの側で理由つきで上げ直す。
- `npm run audit -- --workers=6`（PORT=8191）：816 passed・exit 0。3検査とも「OK: 上限以内」（a11y 全部上限どおり・variants 9/9・clip 64/64・overflow 30/30）。
- 変異検査 `AUDIT_PLANT=aria,button,clip`：3検査とも exit 1 になった。
  - a11y：axe 8>6・button 2>0
  - buttons：variants 10>9
  - layout：clip 70>64

## step5・step6（push と CI の結論）

- push：`BOOKSHELF_ISSUE=791 git push origin 3e11efbe:main`（ee976853..3e11efbe・5 commit とも #791）。
- CI run 46279874735（ci.yml・3e11efbe）：4つとも succeeded。
  - test (audit)：succeeded・9m 34s（job 141399387462）。赤の時の48本×120秒の時間切れが消えた。
  - test (char)：succeeded・3m 2s。
  - test (webkit)：succeeded・9m 55s。
  - test (e2e)：succeeded・21m 6s（job 141399387155）。注記「E2E 失敗 0件」。
- Visual run 46279874742（visual.yml・3e11efbe）：succeeded。
- CI の audit の注記と手元の結果は一致した：表示崩れ 94（clip 64・overflow 30・pageX 0・overlap 0）／ボタン名 9（未分類 385 は別）／alt 0／aria 22（axe 6・自前 16）。

### 件数の前後（緑の run 46249335024 → 赤の run 46272095455 → #791 の後の run 46279874735）

| 種類 | 上限（前→後） | 緑 | 赤（巡回が時間切れ） | #791 の後 |
|---|---|---|---|---|
| clip | 70→64 | 64 | 64 | 64 |
| overflow | 30 | 30 | 30 | 30 |
| variants | 8→9 | 8 | 8 | 9 |
| axe | 6 | 6 | 6 | 6 |
| 自前（input 2・inputPlaceholderOnly 12・select 2） | 16 | 16 | 16 | 16 |

- 赤の run の件数は緑と同じで、基準を超えた検査は無かった。赤の原因は、巡回そのものが art-list-sheet・art-bulk-bar を開けずに時間切れで落ちていたこと。
- #791 の後に測る範囲が増えた：記事のある一覧（publish-list-filled）・並び順と絞り込みのシート（art-list-sheet）・選ぶ帯（art-bulk-bar）。巡回は 744→816 本。
