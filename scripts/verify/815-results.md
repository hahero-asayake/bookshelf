# #815 標準機能の直しがハヘロの保存先に届いていない件 — 記録

設計: vault 08 ADR-191（ADR-059 決定4 から指す）・05「標準機能の配り方と更新」・04 プラグイン管理・07 プラグイン更新の受け入れ UI。

## 原因（根拠つき）

1. **仕組みは控えを残すまでで、比べて更新する所が無かった**。`.seed` を書くのは `ensureStandardPlugins` が欠けている標準を種から書く時だけ（`js/plugin-loader.js` のコメント「今回は記録のみ」）。修正前の `git grep "\.seed" -- js` は4行で、読んで比べる所は0。07 の「この更新 UI は別イシュー」が起票されないまま。
2. **ハヘロの保存先は仕組みより前の物**。保存先（ハヘロの保存先のリポジトリ）で `plugins/` を触った commit は4つ（最後は 2026-06-07 20:39 の 7f5046b）。`.seed` の導入は bookshelf 331eee90（2026-08-17）。標準5個は「在る」ので起動の種は何も書かず、`.seed` も付かない（11個とも `.seed` 無し）。
3. **配布の方が新しい**。保存先の22本（11個×manifest.json・index.js）は全部、bookshelf の履歴の blob と完全一致＝本人の書き換えは0。
   - dark-theme：未着 d9d0d733（9/29 主色）・b72efe7c（9/29 危険/警告色）・f4cdabb2（9/30 hover）・48d0b21f（11/13 文字のコントラスト）
   - highlights-builtin・memo-templates：未着 d9d0d733（9/29 主色）
   - series-grouping：未着 46b4987b（6/22 registerActiveFilter）
   - author-grouping：index.js は同じ
   - 標準5個の manifest.json：保存先は 6/03 の版、配布は 511c4adb（6/07・categories を足した版）
4. **manifest の version は 0.2.0 のまま中身が変わっていた**＝version では更新が分からない。
5. **昔のサンプルが有効なのは仕様どおり**（入っている物は原則有効・在る物は消さない）。今の版で読み込み失敗0・pageerror 0（csv-export・random-pick は実行も確認）。

詳細: `_vault-work/815/01_原因と案.md`。

## 案の比べ

| 案 | 中身 | 次の直しも届く | ハヘロの保存先に届く | 検査の増え方 |
|---|---|---|---|---|
| 1（採用） | 受け入れるボタン＋`.seed` が無い物は受け入れの前に確かめる | ○ | ○（確かめを押す） | ○ |
| 2 | 過去に配った版のハッシュの表を同梱 | △（表を毎回足す） | ○ | × |
| 3 | フォルダを消してもらい種で入れ直す（コード変更なし） | × | ○（今回だけ） | ○ |

前提: 07 の 2026-08-14 19:09「標準も明示同意」で、黙って更新する案は却下済み（問い直していない）。

## ハヘロの返事（2026-12-01 08:16・原文「2イ」「3消す」）

- 問い1＝イ：プラグインの一覧に加え、設定の入口にも更新の件数を出す。
- 問い2＝昔のサンプル5個は消す（ハヘロが一覧のごみ箱から・アプリは変えない）。頁＝`_vault-work/815/hahero/標準機能の更新の届け方20261130/`。

## 実装の要点

- `js/plugin-loader.js`
  - `static _buildSeedText(manifestText, indexText)`：起動の種と受け入れが共用（`.seed` の形は不変）。
  - `getStandardUpdateStatus({useReadCache})`：`STANDARD_PLUGIN_IDS` のうち保存先に在る id ごとに配布と現物の sha256 を比べ `[{id, hasUpdate, edited}]`。`edited`＝`.seed` と同じ false／違う true／無し・壊れ `'unknown'`。無効の標準も対象。読めない id・配布の取得の失敗は結果に入れず warn。`standardUpdates` に控え、`getStandardUpdateCount()` で件数。
  - `acceptStandardUpdate(id)`：配布の manifest.json・index.js と新しい `.seed` を1回の `syncBatch` で書く（data/ は触らない）。動いている版は unload→list→`_loadPlugin` で差し替え、`disabledPlugins` は変えない。
  - `_readStoreText`：無い時 null、読めない・未接続は例外。
- `js/bookshelf.js`：起動の後半（`loadEnabledPlugins` の直後）で判定を1回流し `_standardUpdatePromise` に控える（await しない・読込で読んだ index.js を `_readIndexCache` で使い回す）。
- `js/screens/settings.js`：一覧に「更新あり」（`.plugin-state`＋refresh-cw）と「更新する」。`edited` が true か `'unknown'` の時だけ `confirmDialog` で確かめる。入口の「プラグイン」の行の説明を「更新がN件あります」（0件で元へ）。CSS は変えていない。
- 入れていない物：`required` の印・過去の版の表・外から入れたプラグインの更新（07 に残す）。

## 試験

- 単体 `tests/unit/plugin-standard-update-815.test.js`（9本）：同じ／更新あり・未編集／編集済み／`.seed` 無し／無効の標準／標準でない id は出ない／version 同じで中身違い／読めない・配布の失敗は warn／未接続は空／受け入れ後 hasUpdate=false・`.seed` が配布のハッシュ／data/ と他の id は1バイトも変わらない／動いている版の差し替え・無効は書くだけ／例外の時は保存先不変／起動の種の `.seed` なら5個とも同じ。
- E2E `tests/e2e/plugin-standard-update-815.spec.js`（6本・起動の読込から）
  - (a)(f)(h) `.seed` 無し・古い版：印→押す→確かめ→保存先が配布と同じ＋`.seed`、他の id・data/ 不変／起動だけで入口に「更新が1件あります」、受け入れ後は元の説明／reading-goal・csv-export は印無し・削除ボタンあり
  - (b) `.seed` 在り・未編集：確かめ無しで入る
  - (c) 書き換え済み：確かめが出る・キャンセルで plugins/ への書き込み0
  - (d) 全部同じ：印0・入口は元の説明
  - (e) 無効の標準にも印・受け入れ後も無効のまま読まれない
  - (g) GitHub の保存先で (a)（`tests/e2e/helpers/gate-github.js` に `putGitHubFilesForTest`・`readGitHubFileForTest`）
- step4：関連の既存 spec と合わせ全 project 207 passed・1 skipped・失敗0。visual 54/54 一致（公式コンテナ）。
- step5：`check:version --range=origin/main..HEAD` OK・`npm run lint`・`npm test`・`e2e-diff-main.mjs` の結果は下に追記。

## step5 の検査

（2026-12-01・HEAD a7cd7d55・origin/main 5024415a の上＝rebase 不要）

- `?v=`：`js/plugin-loader.js`・`js/bookshelf.js`・`js/screens/settings.js` を 2026120101 へ（CSS は変えていないので上げない）。`npm run check:version -- --range=origin/main..HEAD` OK。
- `npm run lint`：12 本中 0 本失敗。
- `npm test`：1回目は e2e-diff と並行で 1 failed / 1709 passed（落ちた名前は取れていない・負荷下）。直後の2回は 106 files・1710 passed・失敗0。e2e-diff の vitest でも work 1710 passed・失敗0。
- `node scripts/verify/e2e-diff-main.mjs --port=8115`（08:29〜08:40）
  - E2E：base 1469 passed・work 1475 passed（新規6本）・unexpected 0・flaky 0（sort-perf-budget は既定の除外）
  - 3表：main だけ赤 0・手元だけ赤 0・両方赤 0
  - vitest：base 1701・work 1710 passed、3表とも 0
  - visual：54件中 0件 差分
- 検査の後に origin/main が fb88909e（#809 の standard-plugins-809.spec.js の直し1本）へ進んだので rebase。`check:version` OK、`standard-plugins-809.spec.js`＋`plugin-standard-update-815.spec.js` を chromium・PORT=8115 で 13 passed。

## step6 push・CI・本番（2026-12-01）

- push：`BOOKSHELF_ISSUE=815 git push origin 6f0fde5d:main`（fb88909e..6f0fde5d・pre-push の lint 12本中0本失敗）。
- CI：Visual run 46539224136 は Success（08:50 に確認）。CI run 46539224107（test (e2e)・test (char)）は 09:04 の時点で In progress（20分の上限で打ち切り・結論は step7 の頭で見る）。
- 本番（https://asayake.org/bookshelf/・GitHub Pages・08:44:55 に反映）：index.html の ?v= は plugin-loader.js・bookshelf.js・screens/settings.js とも 2026120101。配信の plugin-loader.js・settings.js・bookshelf.js の sha256 は origin/main と一致（plugin-loader.js に getStandardUpdateStatus・acceptStandardUpdate 等が8か所）。plugins-sample の標準5個の index.js・manifest.json 10本は全部 origin/main と同じ sha256。

## step7 予行（2026-12-01 09:05・保存先の写し 93bd2e8〔2026-12-01 08:18〕・アプリは main 6f0fde5d）

- 写しの plugins/ 11個（.seed 0個）と private/settings.json の disabledPlugins を模擬の保存先（ハブの模擬）に置いて起動した。一時の spec は commit していない（_vault-work/815/_trash/_rehearsal815.spec.js）。
- 判定：標準5個とも hasUpdate=true・edited='unknown'。設定の入口に「更新が5件あります」、一覧に「更新する」5つ（同じ著者の本・ダークテーマ・Kindle ハイライト表示・メモテンプレート〔無効〕・シリーズまとめ）。
- 押した回数 5・確かめ 5（.seed が無いので5つとも確かめが出る）。
- 押した後：標準5個の index.js・manifest.json が plugins-sample と同じ、.seed が5つとも付いた。変わったのは標準5個の manifest.json・index.js・.seed だけ（author-grouping の index.js は元から同じ）。昔のサンプル・reading-goal・private/ への書き込み0。入口の説明は元に戻った。
- 気づいた事：390幅で、無効のメモテンプレートのカードは「更新あり」「無効」の札が折り返す（img/2b-memo-templates.png）。動きには関係しない。
- step6 の CI の結論（09:10 に確認）：run 46539224107 は Failure。落ちたのは test (webkit) の1本だけ＝`[gate-webkit] book-card-tap-after-touch-drag.spec.js:274 (f) pop 有りの設定で長押しして離した後、同じカードの余白のタップで詳細が開く [touch]`（:73 blankPoint の hit が inCard:false）。e2e・char・audit は失敗0。直前の main の run（fb88909 46537309405・5024415 46318378151）は Success。手元（6f0fde5d・GATE_WEBKIT=1・PORT=8115）ではこの spec 全体×2回＝18 passed、(f) だけ×5回＝5 passed＝手元では再現しない。プラグインの一覧・設定には触らないテストで、揺れの見込み（直していない・②へ）。

## step8 照合と締め（2026-12-07 02:42・保存先の写し 88f91de〔2026-12-07 01:42〕・配布は origin/main a6ce1992）

- ハヘロの返事：2026-12-07 02:42「815は終わっている」（step7 の5手を保存先で済ませた）。
- 照合の対象：その時点の標準6個（`STANDARD_PLUGIN_IDS`・#830 で widget-pack を足した後）。`_vault-work/815/match815.cjs` と sha256 の直比べの両方で見た。

| id | index.js | manifest.json | .seed |
|---|---|---|---|
| author-grouping | 配布と同じ | 配布と同じ | 在り・現物と同じハッシュ |
| dark-theme | 配布と同じ（48d0b21f 11/13 の版） | 配布と同じ | 在り・同じ |
| highlights-builtin | 配布と同じ（385c92cb 12/01 の版） | 配布と同じ | 在り・同じ |
| memo-templates | 配布と同じ（ff4c17d2 12/05 の版） | 配布と同じ | 在り・同じ |
| series-grouping | 配布と同じ（46b4987b 6/22 の版） | 配布と同じ | 在り・同じ |
| widget-pack | 配布と同じ | 配布と同じ | 在り・同じ |

- 昔のサンプル5個（csv-export・export-markdown・hello-bookshelf・random-pick・view-spines）：`plugins/` に無い＝返事「3消す」のとおり。reading-goal も無い（#809・#830 の扱い）。`plugins/` は標準6個だけ。
- 完了の条件：①原因と根拠＝上の「原因」／②方針はハヘロが決め（「2イ」「3消す」）、実装と試験（単体9本・E2E 6本・e2e-diff の3表0）が緑／③保存先の標準6個が配布と同じ・`.seed` 付き。
