# #816 公開の設定：自分のページだけを反映する道と、箱の見た目・文言の直し — 検証の記録

- 作業：issue/816（worktree `issue-816`）。origin/main `6f0fde5d`（#815 まで入った版）へ rebase した後の HEAD で検証した。
- 案：ハヘロ向けの頁（`_vault-work/816/hahero/公開の設定の直し案20261201/`）のおすすめ ①A・L1・③A で一度作ったが、ハヘロ 2026-12-01 08:47 が見た目の案（①A の帯の形・リンクの欄 L1）を「一般的なUIではどうなっているかを見るべき。ちゃちい」と退けた。②の差し戻し（09:10）で、#816 から出すのは**反映の仕組みとボタンだけ**にした。見た目の切り替え `bookshelf.flag.pubSettingsLook` は既定を切（'1' で入）にし、#817 がこの名前を引き継いで一般的なアプリを調べて作り直す。③A（記事の頁は次の記事の公開まで前のまま）は変わらない。
- 判断の記録：ADR-192（vault `08_意思決定記録.md`）。

## 完了の条件ごと

| # | 条件 | 判定 | 根拠 |
|---|---|---|---|
| 1 | 記事を公開せずに、プロフィール・配色・名義の変更を自分のページへ出せる（本番で kurokotest で1回） | 手元は満たす／本番は step7 で確かめる | E2E `publish-profile.spec.js`「#816 ①」：記事を公開した後に名前・自己紹介・リンク・色を変えてプロフィールの節の末尾の［自分のページに反映］（既定の形＝見た目が切）→ 送った index.html に自己紹介・リンク・`data-color` が入り、`profile.displayName` が新しい名前。記事0本でも出せる（「#816 ③」）。GitHub の公開先も1 commit で出せる（「#816 ④」）。本番の確かめは step7（push とハブの deploy の後）。 |
| 2 | 自分のページだけの公開で、既存の記事の頁が消えない（deleteMissing を使わない） | 満たす | E2E「#816 ①②③」：送る files は `['index.html']`（アイコンを新しくした時は `['avatar-<v>.png','index.html']`）・`deleteMissing=false`・index（索引）を送らない・記事の `lastBuiltAt` が変わらない。単体 `exporter-publish-page-816.test.js` 9本（記事が読めない時は何も送らない・GitHub は一覧0回と削除0件・serialWrite 1回）。ハブ側は `hub-profile.test.js` の #816 の2本＝本物のハンドラと模擬の R2・D1 で、頁だけの反映の後も記事の頁・og.png・古いアイコンの版が残り、次の通常の公開（deleteMissing=true）で古い版が消える。 |
| 3 | 箱の文言と見た目が、ハヘロが頁で選んだ案のとおり（今と後の画像） | 満たさない（#817 へ回した） | ハヘロが見た目の案を退けたため、出す形は今の本番の箱の並びのまま、プロフィールの節の末尾に「自分のページに反映」のボタンと状態の1行を足しただけ（凝った形にしない）。見た目の直しは #817。今：`_vault-work/816/shots/now/now-{1,2}-{390,1280}{,-2}.png`。出す形（見た目が切）：`_vault-work/816/shots/ship/ship-{top,links,reflect}-{390,1280}.png`。退けられた試しの形（pubSettingsLook='1'）：`_vault-work/816/shots/impl/impl-{top,links}-{390,1280}.png`。文言の「頁→ページ」（自分のページを開く・通報の頁と admin の題）は見た目の切り替えに依らず出す。 |
| 4 | 12/20 の手順の頁の当たる手順を直す | 満たす（出す形＝見た目が切に合わせた） | `_vault-work/808/hahero/触って確かめる手順20261220/index.html`（直す前の写し：`_vault-work/816/backup/触って確かめる手順20261220/`）。B の5（節のいちばん下に［自分のページに反映］と状態の1行）・8・9（［リンクを足す］のまま・「URL か ID」）・10（「保存しました。」と状態の1行）。C の11を「節のいちばん下の［自分のページに反映］」にし、記事の公開（/top のタグを見るため）を12に分けた（以降の番号を1つずつ下げた）。E の19・20・22・24・25（状態の1行・［自分のページに反映］・記事の頁は次の記事の公開で替わる・ボタンの下の「自分のページを開く」・外した時の文）。F の通報の頁の文言（頁→ページ）。 |

## 作った物の要点

- 入口：公開の設定のプロフィールの節の末尾（「保存しました」の知らせの下）に `#pub-reflect-bar`（状態の1行・［自分のページに反映］・「自分のページを開く」）。出すのは pubPageReflect と pubProfile が入の時（見た目の切り替えに依らない）。出ている間は保存の知らせ（名義・プロフィール・配色）から「次に公開すると…反映されます。」を外し、節の頭の「まだ公開に反映していません」と旧の「自分のページを開く（今公開されている形）」は出さない。進み具合（記事を読んでいます→ページを作っています→送っています）と「反映しました」。
- 送る物：`BookshelfExporter.exportPublishPage()`＝`export({pageOnly:true})`。index.html と、アイコンがある時はいつも `avatar-<版>.png`。`ogImage:false`・`lastBuiltAt`/ogHash は書かない。published より読めた記事が少ない・errors がある時は止める。
- ハブ（`cf-worker/asayake-hub.js`）：古いアイコンの版を消すのは `profileHidden || (新しい版を送った && deleteMissing)` の時だけ（ADR-190 を改めた）。あわせて通報の頁・admin の題の「頁」を「ページ」に（lint:terms）。
- 未反映の判定は1か所（`_pubPageChangedAt`/`_pubPageIsPending`）。名義と配色の保存でも時刻を控え、GitHub の公開でも成功で控える。別の端末からの公開は数えない（07 に扱いを書いた）。
- 切り替え：`bookshelf.flag.pubPageReflect`（既定は入・'0' でボタンが出ず旧の印と文言・E2E「#816 ⑤⑦」）・`bookshelf.flag.pubSettingsLook`（既定は切・'1' の時だけ試しの形＝リンクの1行・文言・ボタンを箱の下の sticky の帯へ移す・E2E「#816 ⑤⑥」）。

## 差し戻しの後の検証（見た目を既定で切にした後）

- `npm run lint`：12 本中 0 本失敗。`npm test`：Test Files 108 passed・Tests 1726 passed（2 todo）・失敗 0。
- `publish-profile.spec.js`：chromium・webkit とも 17本＝計 34 passed（#816 は9本：①既定の形で files=['index.html']・deleteMissing=false・ボタンは `#pub-profile` の中、②アイコン、③記事0本、④GitHub、⑤切り替え2つを 0／見た目 1・反映 0、⑥pubSettingsLook='1' で L1 の形と 390px の揃い・帯は `#pub-reflect-slot-end` の中、⑦既定の形はプロフィールの節の末尾で static・pubPageReflect='0' でボタンが出ない）。
- `publish-article-editor.spec.js`（chromium）：112 passed（配色の知らせ「保存しました」）。
- `npm run audit -- --grep=publish-settings`：exit 0（巡回 24 passed・a11y axe 0・buttons 2/9・layout clip 0/overflow 0）。
- `check:version --range=origin/main..HEAD`：OK（css・public-profile.js・article-editor.js を 2026120130 に上げた）。
- e2e-diff-main は流し直していない：差し戻しで触ったのは公開の設定の箱の中（index.html の帯の置き場所・public-profile.js の出し分け・css の帯の位置・article-editor.js の配色の知らせ1行）と publish-profile.spec.js だけのため（②の指示どおり省いた）。下の数は差し戻しの前の 4bd43322 の物。

## 検証の数（差し戻しの前・rebase の後・HEAD 4bd43322）

- `npm run lint`：12 本中 0 本失敗。
- `npm test`：Test Files 108 passed・Tests 1726 passed（2 todo）・失敗 0。
- `check:version --range=origin/main..HEAD`：OK。
- `npm run audit`：exit 0。巡回 840 passed。a11y・buttons・layout とも上限以内（layout は clip 64/64・overflow 30/30）。publish-settings は全端末（390・768・820・1024・1920）×見本4種で通り、layout の画面ごとの表に出ない＝違反0件。
- `scripts/verify/e2e-diff-main.mjs`（base=origin/main 6f0fde5d と work の E2E 全件＋vitest＋画像比較）：3表とも新しく落ちた 0件・新しく通った 0件・両方で落ちた 0件。E2E は base 1475 passed／work 1482 passed（増えた7本＝#816 の E2E）・unexpected 0・flaky 0（skip 592 は両側同じ・sort-perf-budget は既定の除外）。vitest は base 1710／work 1726 passed・失敗 0。画像比較は 54件中 差分 0件。report は `_vault-work/816/e2ediff/report.md`（work の HEAD 4bd43322・未コミットはこの results だけ）。
- step4 の時点（rebase の前）：`publish-profile.spec.js` chromium・webkit とも 15本、`publish-article-editor.spec.js` とあわせて 127 passed。
- 画像比較の基準画像：公開の設定の箱は tests/visual の対象に無い（grep 0件）。e2e-diff の画像比較も 54件中 差分 0件＝撮り直しは要らない。

## 本番（step6・7 で書き足す）

### step6（2026-12-01）push と hub の deploy

- push：`BOOKSHELF_ISSUE=816 git push origin 76d6c9b7:main`（09:18 JST 頃・`6f0fde5d..76d6c9b7`）。push の直前に origin/main を取り直し、6f0fde5d のまま＝rebase は不要（lint・npm test は step5 差し戻し後の流し直しが最新）。pre-push の lint は 12本中0本失敗。
- hub：`asayake-hub` を `f2c4ee09-778d-4d55-a28d-47fcf4af04c7`（2026-12-01 09:18:32 JST・HEAD=76d6c9b7・作業ツリー clean）で deploy。直前版は `c9842735-1f72-4e2e-a389-9eb860e637a9`（#814・元 8d549915）。8d549915 から HEAD までの cf-worker の差分は #816 の分だけ（asayake-hub.js の dropOldAvatar と通報の通知の題・report-page.js・HUB-SETUP.md）。
- 確かめ（curl）：`POST /session`（不正な idToken）=401・`GET /community/sites`=200・`GET /usage`=401。
- **bookshelf-cdn は deploy していない**：通報の頁の文言（report-page.js の「利用者のページ」「元のページへ戻る」）は bookshelf-cdn が配る（asayake-hub は report-page.js を読み込まない）。本番の通報の頁は、次に bookshelf-cdn を deploy するまで「頁」のまま。動きは変わらない（文言だけ）。hub 側の admin の通知の題（「利用者のページ」）は今回の deploy で出た。
- Pages：`pages build and deployment` は success（run 46544037801）。本番の `https://asayake.org/bookshelf/index.html` が `js/screens/public-profile.js?v=2026120130` を指す＝76d6c9b7 の版が出ている（09:24 JST に確認）。
- CI（最大5分で打ち切り・09:24 JST 時点）：CI run https://github.com/hahero-asayake/bookshelf/actions/runs/46544039065 は in_progress。`test (char)`=success。`test (e2e)` は lint・check:version・Unit を過ぎて Smoke tests（Playwright・並列）の途中、`test (audit)`・`test (webkit)` も途中。Visual run https://github.com/hahero-asayake/bookshelf/actions/runs/46544039230 も in_progress。結論は step7 の頭で見る。

### 戻し方

- hub：`wrangler rollback c9842735-1f72-4e2e-a389-9eb860e637a9 -c wrangler.hub.toml -m <理由>`。データ形式は変えていない。戻すと、頁だけの反映でアイコンを替えた時に古い版の avatar が消え、記事の頁の絵が次の記事の公開まで切れる（#814 の時の挙動）。
- アプリ：`git revert 76d6c9b7 7d3b935d 4bd43322 5ff67e43 21feeaff`（新しい順）。revert の後、触った ?v=（css/bookshelf.css・js/screens/public-profile.js・js/screens/article-editor.js・js/exporter.js・js/bookshelf.js）を今の値（css・public-profile・article-editor は 2026120130・exporter は 2026120116）より大きい値へ上げ、`check:version --range=origin/main..HEAD` を通してから push する（?v= を戻すだけだと端末の古い控えが残る）。
- アプリだけを止めたい時は、戻さずに切り替えで止められる：`localStorage['bookshelf.flag.pubPageReflect']='0'`（ボタンが消え、今までの「次に公開すると反映」に戻る）。
- step7 で見る事：反映の後に `https://bookshelf.asayake.org/kurokotest/` の題（「〇〇 の本棚」）に名義が出るか（E2E は送った `profile.displayName` までしか見ていない）、記事の頁が 200 のままか。

### step7（2026-12-01 09:25〜09:26 JST）本番で kurokotest を使って1回確かめた

- 本番の版：`https://asayake.org/bookshelf/index.html` が `js/screens/public-profile.js?v=2026120130`＝76d6c9b7 の版（09:24 に確認・アプリの中で読んだ src も同じ）。
- canary：`kuroko-bookshelf-canary.timer` は今は登録されていない（`list-timers --all` に無い・台本 `tools/bookshelf-prod-canary.mjs` も無い）＝重なる回は無い。入り方は canary の鍵ファイル（`bookshelf-canary.json`）の項目をアプリの `bookshelf_sync`（method:'hub'・publish.target:'hub'）へ入れる形にした。鍵の値は出していない。
- やり方（推奨どおりアプリで入った）：本番のアプリを headless の chromium で開き、ハブの保存先として kurokotest で入った。公開の設定の箱で自己紹介を「816 反映の確かめ 9:25:47」に変え、［自分のページに反映］を1回押した（台本 `_vault-work/816/scripts/prod816.mjs`・記録 `_vault-work/816/prod816-log.json`・画像 `_vault-work/816/shots/prod-after-reflect-1280.png`）。
- 箱の状態の1行：開いた時「自分のページは最新です」→自己紹介の保存後「自分のページにまだ出ていない変更があります（名前・自己紹介・アイコン・色）」→押した後「反映しました」。保存の知らせは「保存しました。」。「自分のページを開く」は `https://bookshelf.asayake.org/kurokotest/` を指す。端末のエラー 0件。
- 送った `/publish`（1回・200）：files の path は `['index.html']` だけ・`deleteMissing:false`・index（索引）なし・profile は `{displayName, avatar:null}`・送った index.html に自己紹介の文が入っている。
- 前と後の curl：
  - `/kurokotest/`：前 200 → 後 200。自己紹介の文が押してから約6秒で出た（09:26:11）。
  - 前に並んでいた記事の頁 `/kurokotest/Kt814AvTst/`：前 200 → 後 200。記事の頁が指すアイコン `../avatar-015855d0.png` も 200 のまま（アイコンの古い版は消えていない）。`og.png` は 404 だが、#814 の公開の時も送っていない（前から無い）。
- 見て分かった事（不具合ではない・kurokotest の作りによる）：
  - 頁の題が「kurokotest の本棚 — kurokotest」から「マイ本棚 の本棚 — マイ本棚」に変わった。記事の頁への一覧のリンク（`./Kt814AvTst/`）と頭のアイコンも頁から消えた。kurokotest の記事 Kt814AvTst・名義・アイコンは #814 の台本が直接 POST した物で、kurokotest の保存先（アプリの側）には入っていない。頁だけの反映は、アプリの今の中身（記事0本・名義とアイコン無し）から index.html を作り直すため、こうなる（③A のとおり＝記事の頁には触らない）。名義を入れた人の題に名義が出るかは、kurokotest の保存先に名義が無いので本番では見ていない（E2E の送った profile.displayName が根拠）。
  - kurokotest の自己紹介は「816 反映の確かめ 9:25:47」のまま残した（テスト用の値）。
- CI：Visual（46544039230）は success。CI（46544039065）は 09:26 の時点でまだ in_progress（`test (char)`=success）。
