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
