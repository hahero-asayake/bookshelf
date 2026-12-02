# #817 公開の設定（プロフィール編集）の見た目の作り直し — 結果

- 選ばれた案：案C（ハヘロ決裁 2026-12-02 09:20「おすすめでよい」・PC も全画面＝中身は 720px で中央）
- 切り替え：`bookshelf.flag.pubSettingsLook`（既定＝入＝案C／`'0'`＝#816 の既定の形に戻る）。反映の切り替え `pubPageReflect` は #816 のまま。
- 対象の commit（push 前）：3798afad（実装）・2d93d60f（?v=）・f6d12728（E2E）・本ファイルの commit

## 完了の条件

| # | 条件 | 判定 | 根拠 |
|---|---|---|---|
| 1 | 調べた画面が7本以上、画像と出どころつきで頁に載っている | 満たす | 8本（X・Bluesky・GitHub・note・Threads・YouTube Studio・Discord・Substack）。画像に URL・見た日 2026-12-01 を付けた。頁：`https://homelab.tail83cfaa.ts.net:8444/bookshelf/8/4/プロフィール編集の作り直し案20261201/`（本体 `_vault-work/817/hahero/プロフィール編集の作り直し案20261201/index.html`）。調べ物の本文 `_vault-work/817/research/research.md`。共通の型の表は `_vault-work/817/design.md`。 |
| 2 | 本番の公開の設定が、選んだ案の画像のとおり（今と後の画像） | 手元は満たす・本番は step8 | 今（origin/main＝#816 の入った形）：`_vault-work/816/shots/ship/ship-{top,links,reflect}-{390,1280}.png`。後（work・案C）：`_vault-work/817/shots/impl/C-{full,zero}-{390,1280}.png`（'0' に戻した形は `off-*`）。案の画像 `_vault-work/817/shots/C/` と同じ並び。本番の後の画像は step8 で足す。 |
| 3 | 揃いを座標で測り、はみ出し0 | 満たす | 下の「揃い」。E2E `publish-profile.spec.js` の「#817 ④」が 390・1280 で同じ項目を毎回測る（chromium・webkit）。 |
| 4 | 12/20 に触る手順の頁の、当たる所を直す | 満たす | `_vault-work/808/hahero/触って確かめる手順20261220/index.html` の B・C・E の11か所（部品の名前と場所だけ。#816 の反映の手順の文言は変えていない）。直す前の写し `_vault-work/817/backup/触って確かめる手順20261220-index.html`。 |
| 5 | #816 の作りと切り替え（pubPageReflect）を壊さない | 満たす | E2E「#816 ①〜⑦」が全部緑（既定が案C になった所は置き場の確かめを直した）。4組（pubSettingsLook × pubPageReflect）の E2E「#817 ③」。反映が '0' の時は帯・頭の右・状態の行を出さず、今の印「まだ公開に反映していません」を出す。 |
| 6 | 頼まれていない所（公開先・アフィリエイト）は変えない | 満たす | 中身・文言・挙動は触っていない（DOM の位置は今のまま、全画面の中に入るだけ）。 |

## 揃い（getBoundingClientRect・本物のアプリ・見本①＝リンク3件とアイコンあり／見本②＝リンク0・アイコン無し）

差は px（四捨五入）。台本 `_vault-work/817/scripts/check-impl-817.spec.js`、値 `_vault-work/817/shots/impl/C-*.json`。

| 項目 | 390 見本① | 1280 見本① | 390 見本② | 1280 見本② |
|---|---|---|---|---|
| 自己紹介の左端 − 名前の欄の左端 | 0 | 0 | 0 | 0 |
| URL の行の左端／右端 − 名前の欄 | 0／0 | 0／0 | 0／0 | 0／0 |
| リンクの行の頭の左端 − 名前の欄の左端 | 0,0,0 | 0,0,0 | （行なし） | （行なし） |
| 円と［外す］の縦の中心 | 0 | 0 | （画像なし） | （画像なし） |
| ［自分のページに反映］と［自分のページを開く］の縦の中心 | 0（下端の帯） | 0（頭の右） | 0 | 0 |
| はみ出し（文書 scrollWidth − 幅／箱 scrollWidth − clientWidth） | 0／0 | 0／0 | 0／0 | 0／0 |

E2E「#817 ④」は同じ項目に加え、リンクの行の［外す］の右端＝［追加］の右端（0px）を 390・1280 で確かめる。

## 検証の数

| 検証 | 結果 |
|---|---|
| `scripts/verify/e2e-diff-main.mjs`（base origin/main 04c22859 ↔ work f6d12728・workers 6・systemd-run） | E2E：base 1490 通過 ↔ work 1496 通過（両側とも失敗0・揺れ0・skip 592）。新しく落ちた 0・新しく通った 0・両方で落ちた 0。vitest：base 1745 ↔ work 1749 通過（失敗0）。画像比較：54枚中 差分0。報告 `_vault-work/817/e2e-diff/report.md` |
| `publish-profile.spec.js`（`--fully-parallel`・chromium と webkit） | 46 通過（23本×2） |
| 公開の設定を開く他の spec（chromium 7本／webkit 3本） | chromium 309 通過・webkit 189 通過（skip 6 は元から） |
| `npm test` | 1748 通過・失敗1＝`article-list-779` の ⑧ の時間の比（49倍 > 40倍。e2e-diff と並べて流した負荷による揺れ。単独で2回流して 26/26 通過）。#817 の変更とは関係しない |
| `npm run lint` | 12本中0本失敗 |
| `npm run audit` | 通過（840 通過）。a11y・buttons・layout とも上限以内。publish-settings に clip・overflow の行は無い。戻るボタンの名前の種類に `#pub-look-back`（「公開の一覧へ戻る」）が「{中の文字}へ戻る」の型で入った |
| `check:version --range=origin/main..HEAD` | OK |

## 残り・後の人へ

- 案C は × を隠し、頭の「← 公開の一覧」（× と同じ Surface の exit）で閉じる。［画像を選ぶ］は円（カメラの印）に置き換え。'0' に戻すと今の形。
- 色の箱の「保存しました。」（`#art-site-theme-hint`）は article-editor.js の持ち物のまま。題の下の1行には寄せていない。
- リンクの並べ替えと見出し画像は、今のアプリに無いので入れていない（提案のまま）。
