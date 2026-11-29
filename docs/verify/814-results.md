# イシュー#814 の検証の結果

## step3 アプリの欄（アイコンの画像）— 判定を先に置く

使いやすくなったと言える条件（実装の前に書いた）。確かめ方は tests/e2e/publish-profile.spec.js の #814 の行。

| 番号 | 条件 | 確かめ方 |
|---|---|---|
| ① | 画像を選んでから見本が出るまで1操作（切り抜きの画面を挟まない） | ［画像を選ぶ］→ file を1つ渡すだけで `#pub-avatar-preview` が img になる |
| ② | 選んだ直後に見本と「保存しました。次に公開すると反映されます。」が出る | 同じ操作の直後に、行のすぐ下の知らせの行 `#pub-avatar-msg` に文（節の末尾の `#pub-profile-saved` は画面の下にあり選んだ所から見えないため、アイコンは行の下に出す） |
| ③ | 外すが1操作（確認の箱なし＝リンクの「外す」と同じ） | ［外す］1回で avatar.json が消え、見本が頭文字に戻る |
| ④ | 読めない画像は欄の下に理由が出て、何も保存されない | 文字のファイルを .png にした物 → `#pub-avatar-msg` に理由・avatar.json なし |
| ⑤ | 390px で横のはみ出し0・見本とボタンの縦の中心が ±1px で揃う・ボタンの高さ 44px | 390px の座標の行 |

## step3 の結果

| 番号 | 結果 | 根拠 |
|---|---|---|
| ① | 満たす | E2E「アイコン: 400×200 を選ぶと…」: filechooser に1つ渡すだけで `#pub-avatar-preview img` が出る（切り抜きの画面なし） |
| ② | 満たす | 同じ行で、直後に `#pub-avatar-msg`＝「保存しました。次に公開すると反映されます。」・「まだ公開に反映していません」も出る |
| ③ | 満たす | ［外す］1回で「外しました。次に公開すると反映されます。」・確認の箱なし（リンクの「外す」も箱なし）・avatar.json が消え、次の公開で profile.avatar=null・avatar-*.png なし |
| ④ | 満たす | 文字のファイルを .png にした物 →「この画像は読めませんでした。PNG・JPEG・WebP・GIF の画像を選んでください。」（is-bad）・avatar.json なし・見本は頭文字のまま |
| ⑤ | 満たす | 390px: 見本と［画像を選ぶ］［外す］の縦の中心の差 ≤1px・ボタンの高さ ≥44px・scrollWidth ≤390・見本の左端＝公開名義の左端 ±1px |

ほかに確かめた事（同じ spec）：E3＝400×200 から avatar.json が 256×256 の PNG（版は16進8桁）で、左端は赤・右端は青＝中央を正方形に切った。E1＝再読込で見本が残る。E4＝公開で profile.avatar=版・`avatar-<v>.png`（base64）・index.html に `<img class="pp-avatar">`・記事の頁に `pp-byline`。切り替え pubAvatar=0 で行なし。「自分の頁を開く（今公開されている形）」はハブにログイン済みで href=bookshelfBase・target=_blank。

流した物：`npx playwright test tests/e2e/publish-profile.spec.js`（このspecは chromium のプロジェクトだけが対象）＝8 passed。#808 の1本目は `body.profile` に `avatar: null` が載るようになったので期待を直した（step2 の送信の仕様どおり）。

## step4 /top の直し（P05・P04・P07）— 判定を先に置く

実装の前に書いた。見本は8枚（長い題・タグ5個・表紙なし・説明なし・短い題を混ぜる）。撮影と矩形は `_vault-work/814/scripts/`（render.mjs・shoot.cjs）、画像は `_vault-work/814/shots/before/`・`after/`。

| 番号 | 条件 |
|---|---|
| P04 | 1280px で札の幅が 360px 以下・表紙が切れない（画像の箱の縦横比が 1200:630） |
| P05 | 390×844 と 1280×800 の最初の画面（スクロールなし）にサービス名「AsayakeBookshelf」と「自分の本棚を作る」が入る |
| P07 | 同じ段の札の上端と下端が ±1px で揃う・表紙なしの札にも同じ大きさの面・題と説明は2行まで |
| 共通 | 390・768・1280 で横のはみ出し 0（scrollWidth ≤ 画面の幅） |

## step4 の結果

前＝origin/main の cf-worker（`git archive origin/main cf-worker` を `_vault-work/814/local/before-src/` に展開）、後＝このブランチ。同じ見本8行を `render.mjs` で描き、`shoot.cjs` で 390×844・768×1024・1280×800 を撮って `rects.json` に矩形を取った。表紙は 1200×630 の代わりの絵で返し、外へは出していない。

| 番号 | 結果 | 後の実測（前） |
|---|---|---|
| P04 | 満たす | 1280px＝3列・札の幅 342.7px（前は1列・1252px）。表紙の箱の縦横比は全幅で 1.905＝1200:630（前は 2.075／4.438／7.638＝縦が 160px で切れていた）。object-fit:contain で切らない |
| P05 | 満たす | 390・768・1280 のどれでも、最初の画面に「AsayakeBookshelf」（href=/top）と「自分の本棚を作る」（href=https://asayake.org/bookshelf/）が入る（前はどちらも無い）。高さは 44px |
| P07 | 満たす | 同じ段の札の上端の差 0px・下端の差 0px（3つの幅とも）。表紙なしの札3枚にも、表紙と同じ大きさの面（「表紙なし」）がある（前は面が無く、札の高さが 97〜433px でばらばら）。題と説明は最大2行（前は 390px で3行） |
| 共通 | 満たす | scrollWidth＝390・768・1280（はみ出し0）。768px は2列（札 364px）。検索欄は PC で 560px まで |

変えていない物：応答のヘッダ（Content-Type・Cache-Control）、タグの札の見た目（色は同じ値を名前で書いただけ）、「よく使われているタグ」の形、並び順の表示、meta の説明（PROVISIONAL_DESCRIPTION）。頭の説明の行は引数だけ作り、今は何も渡していない（#344 の持ち物）。

単体：tests/unit/top-page.test.js＝18本が通った（今ある15本＋頭の href が2つだけ・表紙なしの面と格子・XSS の題でも頭が崩れない）。npm test＝1641 passed・失敗0。npm run lint＝12本中0本失敗（監査の見本 tests/fixtures/audit/extract/cf-worker/top-page.js は lint が求めなかったので直していない）。

## step5 通報の頁（P08・P18）と全画面の前後

### 判定（先に置いた条件）

| 番号 | 条件 |
|---|---|
| P08 | 通報の頁に /top と同じ頭（「AsayakeBookshelf」→/top・右に「記事の一覧へ」→/top）と色の名前（--hub-*）。CSP は変わらない |
| P18 | 記事の URL＝題「この記事を通報」・「通報する対象：記事」、利用者の頁の URL＝題「プロフィール・本棚を通報」・「通報する対象：利用者の頁（プロフィール）」。決まった形（`https://bookshelf.asayake.org/<名前>/<10桁>/`・`/<名前>/`）の時だけ URL をリンクにし、送る前に「やめて元の頁へ戻る」・送った後に「元の頁へ戻る」。それ以外の URL は文字だけ |
| 崩れ | 404・停止の頁・プロフィールを渡さない時の利用者の頁と記事の頁は、前後で画素の差 0 |

### 作り方

前＝origin/main（e263015c。5765b359 から cf-worker と生成器の差は無い）を `git archive` で展開した物、後＝このブランチ。同じ見本の HTML を一時の vitest（`_trash/814-step5/zz-814-dump.test.js`・commit の外）で両方から書き出し（`_vault-work/814/local/html5/before`・`after`）、`_vault-work/814/scripts/shoot5.cjs` で 390×844 と 1280×800 を撮って画素の差を数えた（`_vault-work/814/shots/step5/before`・`after`・`diff5.json`）。表紙は 1200×630 の代わりの絵で返し、外へは出していない。

### 全画面の前後（画素の差）

| 画面 | 390 | 1280 | 変わってよいか | 判定 |
|---|---|---|---|---|
| /top | 505,903 | 1,330,580 | よい（step4） | — |
| /top?tag= | 277,215 | 566,086 | よい（step4） | — |
| /top 0件 | 101,069 | 295,395 | よい（step4） | — |
| 利用者の頁（プロフィールなし） | 0 | 0 | 0 であるべき | 満たす |
| 記事の頁（プロフィールなし） | 0 | 0 | 0 であるべき | 満たす |
| 通報（記事） | 325,401 | 1,019,661 | よい | — |
| 通報（利用者の頁） | 325,103 | 1,019,661 | よい | — |
| 通報（対象なし） | 329,160 | 1,024,000 | よい | — |
| 404 | 0 | 0 | 0 であるべき | 満たす |
| 停止の頁 | 0 | 0 | 0 であるべき | 満たす |

HTML のバイトでも、利用者の頁・記事の頁・404・停止の頁は前後で同じ（cmp で一致）。撮れなかった画面は無い。

### 通報の頁の座標（後）

| 画面@幅 | 頭（サービス名／ボタン） | 題 | 対象の箱 | 戻る道 | scrollWidth |
|---|---|---|---|---|---|
| 記事@390 | x14 h44 /top ／ x260 w116 h44 /top | x14「この記事を通報」 | x14 w362 | x14 h44 → 対象の URL | 390 |
| 利用者の頁@390 | 同上 | x14「プロフィール・本棚を通報」 | x14 w362 | x14 h44 → 対象の URL | 390 |
| 対象なし@390 | 同上 | x14「この記事・本棚を通報」 | なし | なし | 390 |
| 記事@1280 | x114 ／ x1050（頭の箱 1080px） | x420 | x420 w440 | x420 h44 | 1280 |

題・対象の箱・戻る道の左端は同じ x（390＝14px・1280＝420px）。本体は今までどおり 480px の段（入力の頁なので /top の 1080px には広げない）。頭は /top と同じ 1080px の箱。

### P08・P18 の結果

| 番号 | 結果 |
|---|---|
| P08 | 満たす。HUB_CHROME_CSS と hubHeaderHtml（hub-chrome.js）を使い、頁の色（--bg・--ink・--line・--acc）を --hub-* に向けた。CSP は reportPageCsp のまま（単体で応答のヘッダが同じ値か確かめた）。利用者の頁・記事の頁・404・停止の頁は触っていない |
| P18 | 満たす。種類は reportTargetInfo（URL の形）で決める。`javascript:alert(1)`・`https://evil.example/`・`https://bookshelf.asayake.org.evil.example/taro/`・旧 URL `/public/site1/` は a の href にならない（頭の /top だけ）。「すでに通報済み」の文は 記事／プロフィール・本棚／今の文 で出し分け。/report.js の版を ?v=2 にした（長く控えられるため） |

ついでに直した事：送った後の知らせ（#report-done）は、送ると隠れるフォームの中に在ったので、出ても見えなかった。フォームの外に出した（単体で位置を確かめた）。

変えていない物：通報の種類（サーバーの5種類・select）、送る中身（articleUrl・category・reason）、CSP。モックの「不適切なアイコン・自己紹介」などの種類と、対象の名前（〇〇 の本棚）の表示は作っていない（サーバーの種類と配信側の読み足しが要る）。

単体：tests/unit/report-page.test.js に8本を足した（bookshelf-cdn の fetch を通す）。npm test＝103 files・1649 passed・2 todo・失敗0。npm run lint＝12本中0本失敗。

モックと違えた点：/top の格子は 600〜899px で2列（モックは 900px 以上の3列だけ・step4）。通報の種類の出し分けと対象の名前は作らない（上）。

## step6 通しの検証（push と本番の前）

origin/main を取り直して rebase した（e263015c の上に5本）。入っていたのは #812 の6本だけで、#809・#813 はまだ入っていない（題で確かめた）。重なったのは index.html の `hub-adapter.js?v=` だけ（#812 が 2026113092、こちらが 2026113011）＝両方より新しい 2026113093 にした。js/hub-adapter.js の中身は衝突なく合わさった。

### 機械の検査

| 検査 | 結果 |
|---|---|
| `npm run lint` | 12本中0本失敗 |
| `npm test`（vitest） | 104 files・1678 passed・2 todo・失敗0 |
| `check:version --range=origin/main..HEAD` | OK（変えた js/css の ?v= はすべて上がっている） |
| 監査 `npm run audit -- --grep=publish-settings` | 巡回 24 passed。a11y（axe 0/6 ほか）・buttons（variants 2/9）・layout（clip 0/64・overflow 0/30・pageX 0・overlap 0）すべて上限以内 |

### 全件比較（`scripts/verify/e2e-diff-main.mjs`・base＝origin/main e263015c・work＝この作業ツリー 0e933425）

| 表 | base | work | 新しく落ちた | 新しく通った | 両方で落ちた |
|---|---|---|---|---|---|
| E2E（playwright・sort-perf-budget を除く） | 1464 expected・0 unexpected・0 flaky | 1468 expected・0 unexpected・0 flaky | 0 | 0 | 0 |
| 単体（vitest） | 1629 passed・0 failed | 1678 passed・0 failed | 0 | 0 | 0 |
| 画像の差分（visual・work 側） | — | 0件 / 54件 | — | — | — |

約11分（12分の内）。結果一式は `~/kuroko/_vault-work/814/e2ediff/`（report.md・*.json）。systemd-run の unit `e2ediff-814-s6`（終わって inactive）。E2E の4本増は publish-profile.spec.js の #814 の分。

### ハブの画面の前後（rebase の後に撮り直し）

step5 と同じ見本・同じ台本で、rebase の後の作業ツリーから撮り直した（`~/kuroko/_vault-work/814/shots/step6/before`・`after`・`diff5.json`。HTML は `local/html6/`）。後の HTML 10画面は step5 の物とバイトで同じ。

| 画面 | 390 | 1280 | 判定 |
|---|---|---|---|
| 利用者の頁（プロフィールなし） | 0 | 0 | 差0のまま |
| 記事の頁（プロフィールなし） | 0 | 0 | 差0のまま |
| 404 | 0 | 0 | 差0のまま |
| 停止の頁 | 0 | 0 | 差0のまま |
| /top・/top?tag=・0件 | 505,903・277,215・101,069 | 1,330,580・566,086・295,395 | 変わってよい（step4） |
| 通報（記事・利用者の頁・対象なし） | 325,401・325,103・329,160 | 1,019,661・1,019,661・1,024,000 | 変わってよい（step5） |

### 完了の条件の照合（本番の前の分）

| 条件 | 確かめたテスト・物 | 結果 |
|---|---|---|
| アイコンの PNG の検査（256×256・300KB） | `tests/unit/hub-profile.test.js`（Worker）・`tests/unit/public-profile.test.js`（normalizeAvatar） | 通過 |
| 端末での縮小・「画像を選ぶ」の欄 | `tests/e2e/publish-profile.spec.js`（E1・E3・文字のファイルを .png にした物・390px の座標） | 通過 |
| 隠す時に R2 から消す・1人1枚 | `tests/unit/hub-profile.test.js`（T22・替えると1枚だけ残る・隠すと使用量が減る・R2 失敗で avatarRemoved:false） | 通過 |
| 記事の頁の書き手の行・自分の頁を開く | `tests/unit/public-profile.test.js`・`exporter-publish.test.js`・`publish-profile.spec.js`（E4） | 通過 |
| P04・P05・P07（/top） | `tests/unit/top-page.test.js`＋step4 の座標の表 | 通過・満たす |
| P08・P18（通報の頁） | `tests/unit/report-page.test.js`＋step5 の座標の表 | 通過・満たす |
| 意図した所以外に崩れが無い | 上の画面の前後（差0の4画面）・visual 0/54・E2E 新しく落ちた0 | 満たす |
| 03 の PublicProfile | vault 03_詳細設計書「PublicProfile」「公開プロフィールの欄」の節を足した | 済（vault は未 commit） |
| 本番に出す・curl・テスト用アカウントで公開1回 | step7 | 済（下の「本番」） |

## 本番（step7・2026-11-30 07:16〜07:21 JST）

入る条件：#808 は DB で `done`（step_idx 8）。本番の `/top` に検索欄（`name="q"`）が在る（curl 200）。＝満たす。

| 順 | した事 | 結果 |
|---|---|---|
| 0 | 直前の版を控えた（`wrangler deployments list`） | hub `043fe1e6-5bfb-46f3-9bb3-3104bb4594db`・cdn `9fb9e3d1-6a24-4090-aecc-027a489f1d74`（どちらも #808 の版） |
| 1 | D1：移行なし。Time Travel の目印だけ控えた（export しない） | bookmark `000036f2-00000000-00005132-a74c2aefaede7158f1690fde8107cf40`。`SELECT count(*) FROM profiles WHERE avatar_v<>''` が通る（n=0＝列が在る） |
| 1b | 旧コードのまま `GET hub /community/sites`・`/top` | 200・200 |
| 2 | origin/main を取り直し（#813 の6本が入っていた）→ rebase（衝突なし）→ `hub-adapter.js?v=` が #813 と同じ 2026113093 になったので 2026113094 へ（973edd7c）→ `check:version --range=origin/main..HEAD` OK・`npm run lint` 12本中0本失敗・`npm test` 105 files・1701 passed・2 todo・失敗0 → `BOOKSHELF_ISSUE=814 git push origin 973edd7c:main`（7本とも `Issue: #814`・pre-push の lint 12本中0本失敗） | `e7e89017..973edd7c` |
| 3 | `wrangler deploy -c wrangler.hub.toml`（作業ツリー＝973edd7c・未 commit の差分なし） | hub `c9842735-1f72-4e2e-a389-9eb860e637a9`。直後に `POST /session`=401・`GET /usage`=401・`/community/sites`=200 |
| 4 | `wrangler deploy -c wrangler.bookshelf.toml` | cdn `9a9bdb36-0b8a-47a2-83e6-e217d44573f8` |

⚠️ hub の版には、origin/main に先に入っていた **#813 の b5087bcb（`POST /data/batch` の容量の検査・asayake-hub.js +33/−3）も載っている**（②の step7 の決め2「push したのと同じ HEAD から hub、cdn の順に」のとおり。#813 のアプリ側 7e26c8a0 も main に入っている＝#813 の「アプリを先に出す」の順は崩れていない）。#813 の step7 の「配備前の確かめ（本番＝自分の HEAD の dry-run）」は、この版を前提に取り直す必要がある。

### curl（デプロイの後）

| # | 確かめた事 | 結果 |
|---|---|---|
| 1 | `/top` | 200。`class="hub-head"`・「自分の本棚を作る」・`minmax(280px`・`aspect-ratio:1200/630`・検索欄が在る |
| 2 | `/top?q=%25` | 200・「ありません。」（全件にならない）。`?q=%3Cscript%3E` も 200 で生の `<script>` 0 |
| 3 | `/report?target=https://bookshelf.asayake.org/hahero/` | 200。共通の頭・「通報する対象：利用者の頁（プロフィール）」・題「プロフィール・本棚を通報」・対象の URL が a の href。CSP は `default-src 'none'; script-src 'self' …`（reportPageCsp のまま） |
| 4 | `/report?target=javascript:alert(1)` | 200。`href="javascript` 0・フォーム 0 |
| 5 | `/report.js?v=2` | 200 |
| 6 | セッション無しの `POST hub /publish` | 401 |
| 7 | 運営でない（セッション無し）`POST hub /admin/profiles/x/hide` | 401 |
| 8 | `/hahero/` | 200 |

### テスト用アカウント（kurokotest）で公開1回

やり方は #808 の step8 と同じ（台本で POST /publish・`deleteMissing:false`・hubKey は出さない）。files は本物の生成器 `PublishArticleGenerator.build()` に `publicProfile` と `publicAvatar`（256×256 の実 PNG・1010 バイト・版 `015855d0`＝SHA-256 の頭8桁）を渡して作った3件（`index.html`・`Kt814AvTst/index.html`＝テスト用の記事1本・`avatar-015855d0.png`＝base64）。台本は `~/kuroko/_vault-work/814/scripts/pub814.mjs`、公開前の `/kurokotest/` は `~/kuroko/_vault-work/814/local/kurokotest-index-before-814.html` に控えた。

| 確かめた事 | 結果 |
|---|---|
| 応答 | 200 `{ok:true, published:3, indexed:false, indexSkipped:"unlisted", profile:"skipped", profileSkipped:"unlisted"}` |
| `avatar-015855d0.png` | 200・`image/png`・`x-content-type-options: nosniff`・中身は PNG で 256×256 |
| 利用者の頁 `/kurokotest/` | 200。帯に `<img class="pp-avatar" src="avatar-015855d0.png" width="48" height="48" alt="">`。自己紹介の `<script>` はエスケープされて出る |
| 記事の頁 `/kurokotest/Kt814AvTst/` | 200。題の下に `<p class="pp-byline"><a href="../"><img class="pp-byline-av" src="../avatar-015855d0.png" …>kurokotest</a></p>`。`../avatar-015855d0.png` も 200 |
| `/top` の札にアイコン | **確かめられない**：kurokotest は「一覧に出さない印」（unlisted）付きで、profiles の行も索引も作られない（応答の profileSkipped・indexSkipped）。②の決め5のとおり、利用者の頁と `avatar-<v>.png` の 200 で代えた。/top でアイコンが出る事は単体（T22・top-page）とハヘロの手順で見る |
| 運営の「隠す」 | 押していない（公開1回の約束。単体 T22 で代える） |

戻しはしていない（失敗なし）。戻し方：cdn は `wrangler rollback 9fb9e3d1-6a24-4090-aecc-027a489f1d74 -c wrangler.bookshelf.toml -m <理由>`、続けて hub は `wrangler rollback 043fe1e6-5bfb-46f3-9bb3-3104bb4594db -c wrangler.hub.toml -m <理由>`（hub を戻すと #813 の容量の検査も外れる）。アプリは `PublicProfile.avatarFlagOn()` の既定を切にする1行。

### CI（step8・07:26〜07:31 JST に見た・上限5分）

- run 46317092843（973edd7c）：test (audit)・test (char) は success。test (e2e)・test (webkit) は 07:31 の時点で in_progress（結論は見られていない）。
- run 46317326616（8d549915）：test (audit)・test (char) は success。test (e2e)・test (webkit) は 07:31 の時点で in_progress。
- Pages の build と deploy（46317092522・46317325847）は success。
- 本番の hub c9842735 は #813 の b5087bcb を含む。
