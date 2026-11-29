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
