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
