# #817 公開の設定（プロフィール編集）の見た目の作り直し — 結果

- 選ばれた案：案C（ハヘロ決裁 2026-12-02 09:20「おすすめでよい」・PC も全画面＝中身は 720px で中央）
- 切り替え：`bookshelf.flag.pubSettingsLook`（既定＝入＝案C／`'0'`＝#816 の既定の形に戻る）。反映の切り替え `pubPageReflect` は #816 のまま。
- 対象の commit：3798afad（実装）・2d93d60f（?v=）・f6d12728（E2E）・8b04ca6a（results）・7186abed（step7 差し戻しの直し＝リンクの行の絵ほか）。2026-12-02 10:04 JST に `7186abed:main` で push（origin/main 04c22859 の上・rebase 不要）。

## 完了の条件

| # | 条件 | 判定 | 根拠 |
|---|---|---|---|
| 1 | 調べた画面が7本以上、画像と出どころつきで頁に載っている | 満たす | 8本（X・Bluesky・GitHub・note・Threads・YouTube Studio・Discord・Substack）。画像に URL・見た日 2026-12-01 を付けた。頁：`https://homelab.tail83cfaa.ts.net:8444/bookshelf/8/4/プロフィール編集の作り直し案20261201/`（本体 `_vault-work/817/hahero/プロフィール編集の作り直し案20261201/index.html`）。調べ物の本文 `_vault-work/817/research/research.md`。共通の型の表は `_vault-work/817/design.md`。 |
| 2 | 本番の公開の設定が、選んだ案の画像のとおり（今と後の画像） | 満たす（本番で確かめた） | 今（#816 の入った形）：`_vault-work/816/shots/ship/ship-{top,links,reflect}-{390,1280}.png`。後（本番・案C）：`_vault-work/817/shots/prod/C-{full,zero}-{390,1280}.png` と頭まで戻した `-top.png`（'0' に戻した形は `off-*`）。手元の後 `_vault-work/817/shots/impl/`、案の画像 `_vault-work/817/hahero/プロフィール編集の作り直し案20261201/img/an-c/`。本番の測り値は手元（impl）の値と全項目で同じ。下の「本番の確かめ」。 |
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
| リンクの行の頭（種類の絵）の左端 − 名前の欄の左端 | 0,0,0 | 0,0,0 | （行なし） | （行なし） |
| リンクの行の右端 − 名前の欄の右端 | 0,0,0 | 0,0,0 | （行なし） | （行なし） |
| リンクの行の高さ（案の画像は 52px） | 52,52,52 | 52,52,52 | （行なし） | （行なし） |
| 円の左端／［外す］の左端（案の画像は 16／108・312／404） | 16／108 | 312／404 | （画像なし） | （画像なし） |
| 円と［外す］の縦の中心 | 0 | 0 | （画像なし） | （画像なし） |
| ［自分のページに反映］と［自分のページを開く］の縦の中心 | 0（下端の帯） | 0（頭の右） | 0 | 0 |
| はみ出し（文書 scrollWidth − 幅／箱 scrollWidth − clientWidth） | 0／0 | 0／0 | 0／0 | 0／0 |

E2E「#817 ④」は同じ項目に加え、リンクの行の［外す］の右端＝［追加］の右端（0px）を 390・1280 で確かめる。E2E「#817 ①」は各行の頭に種類の絵（`.pub-profile-link-ic` の svg）が1つあることを、「#817 ③」は '0' の形では絵が付かないことを確かめる。値は step7 の差し戻しの直しの後に撮り直した物（2026-12-02 10:02）。

## 本番の確かめ（step8・2026-12-02）

- 本番の版：`https://asayake.org/bookshelf/index.html` が `css/bookshelf.css`・`js/public-profile.js`・`js/screens/public-profile.js` の `?v=2026120210` を指す（10:05:51 JST に確認＝push から約1分）。Pages `pages build and deployment`（run 46784273486）は success。
- CI：Visual（run 46784276001）は success。CI（run 46784275975・test (e2e)・test (char)・test (webkit)・test (audit)）は push から5分（10:10 JST）の時点で in_progress＝最大待ち時間を超えたので、途中の状態をここに書いた（`https://github.com/hahero-asayake/bookshelf/actions/runs/46784275975`）。
- 撮り方：本番のアプリ（`https://asayake.org/bookshelf/index.html`）を headless の chromium で開き、localStorage に見本の種を入れ、ハブ（偽の `https://mockhub.test`）と外への通信は route で受けた＝本物のアカウントには入っていない。見本①②は step3〜7 と同じ。台本は repo に入れず `_vault-work/817/scripts/prod-817.spec.js`（`check-impl-817.spec.js` の goto 先と route の除外だけを本番に替えた物）。
- 本番の揃い（案C）：

| 項目 | 390 | 1280 |
|---|---|---|
| リンクの行の左端−名前の欄の左端（3行） | 0・0・0 | 0・0・0 |
| リンクの行の右端−名前の欄の右端（3行） | 0・0・0 | 0・0・0 |
| リンクの行の高さ | 52・52・52 | 52・52・52 |
| 自己紹介・URL の行の左端−名前の欄の左端 | 0・0 | 0・0 |
| 円と［外す］の縦の中心のずれ／円・［外す］の左端 | 0／16・108 | 0／312・404 |
| ［自分のページに反映］と［自分のページを開く］の縦の中心のずれ | 0（下端の帯） | 0（頭の右） |
| はみ出し（文書・箱） | 0・0 | 0・0 |

見本②（リンク0・アイコン無し）も、はみ出し 0・0、欄の左端のずれ 0。'0' の形（off）も 390・1280 ではみ出し 0。

## 案の画像と後の画像の見比べ（step7 差し戻しで確かめた）

案の画像 `_vault-work/817/hahero/プロフィール編集の作り直し案20261201/img/an-c/C-full-{390,1280}.png` ↔ 後 `_vault-work/817/shots/impl/C-full-{390,1280}.png`。

| 見る所 | 結果 |
|---|---|
| リンクの行の頭の種類の絵 | 直した（差し戻しの指摘）。Lucide の絵を行の頭（32px の枠）に置く。`js/icons.js` に専用の絵があるのは GitHub だけで、X・Bluesky・Web 等は globe |
| リンクの行の高さと間 | 直した。行の間が 6px 空いていたので詰め（行どうしは罫線で区切る）、行の高さを 52px にそろえた |
| 件数「3 / 5 件」 | 直した。題「リンク」の横にあったのを題の下の行へ（DS-02・案の画像どおり） |
| 頭の右の［自分のページを開く］（1280） | 直した。文字のリンクだったのを副ボタン（外へ出る印つき）に。下端の帯（≤900px）では案の画像どおり文字のリンク |
| 円とカメラの印・［外す］の位置 | 同じ（円 80px、［外す］の左端・縦の中心が案の画像と同じ値） |
| 題の下の状態の1行 | PC は同じ。390 の案の画像は未反映の文を下端の帯のボタンの上に出しているが、実装は題の下の1行に置く（K5「保存の状態は見出しの帯の下の行」と頁の「こう作ります」の約束に合わせた・帯は高さを取らない） |
| リンクを足す所 | 案の画像（1280）は「＋ リンクを追加」の文字の行、実装は URL を貼る欄と［追加］を常に出す（design.md 案C の「URL を貼る」の形・押す数が1つ少ない）。ID の時だけ種類の行が出る所は案と同じ |
| 名前の題の左の小さな絵・名前の説明の「30字まで。」 | 今のアプリの部品の物をそのまま残した（中身を変えない） |


## 検証の数

| 検証 | 結果 |
|---|---|
| `scripts/verify/e2e-diff-main.mjs`（base origin/main 04c22859 ↔ work f6d12728・workers 6・systemd-run） | E2E：base 1490 通過 ↔ work 1496 通過（両側とも失敗0・揺れ0・skip 592）。新しく落ちた 0・新しく通った 0・両方で落ちた 0。vitest：base 1745 ↔ work 1749 通過（失敗0）。画像比較：54枚中 差分0。報告 `_vault-work/817/e2e-diff/report.md` |
| `publish-profile.spec.js`（`--fully-parallel`・chromium と webkit）＋ `publish-article-editor.spec.js`（chromium） | 差し戻しの直しの後：158 通過（publish-profile 23本×2＋publish-article-editor 112） |
| 公開の設定を開く他の spec（chromium 7本／webkit 3本） | chromium 309 通過・webkit 189 通過（skip 6 は元から） |
| `npm test` | 差し戻しの直しの後：Test Files 110 通過・Tests 1749 通過（失敗0）。最初の回は `article-list-779` ⑧ の時間の比が e2e-diff と並べた負荷で1本揺れた（単独で 26/26） |
| `npm run lint` | 差し戻しの直しの後も 12本中0本失敗 |
| `npm run audit` | 通過（840 通過）。a11y・buttons・layout とも上限以内。publish-settings に clip・overflow の行は無い。戻るボタンの名前の種類に `#pub-look-back`（「公開の一覧へ戻る」）が「{中の文字}へ戻る」の型で入った |
| `npm run audit -- --grep=publish-settings`（差し戻しの直しの後） | 24 通過。a11y 0/6・buttons variants 2/9・layout clip 0/64・overflow 0/30＝上限以内 |
| `check:version --range=origin/main..HEAD` | OK（直しの後も） |
| e2e-diff-main の流し直し | 省いた。差し戻しの直しは公開の設定の箱の中（`.pub-look` の CSS と `_pubLookApply`・リンクの行の描き方）だけで、箱を開く spec（publish-profile・publish-article-editor）と audit で確かめた |

## 戻し方

- 見た目だけ戻す：端末で `localStorage.setItem('bookshelf.flag.pubSettingsLook', '0')` → 再読込で #816 の既定の形（× ・［画像を選ぶ］・節の末尾の反映ボタン）。反映の仕組み（`pubPageReflect`）はそのまま。
- コードごと戻す：`git revert 7186abed 8b04ca6a f6d12728 2d93d60f 3798afad`（新しい順）。revert すると `?v=` が 2026120210 より古い値に戻るので、`bookshelf.css`・`js/public-profile.js`・`js/screens/public-profile.js` の `?v=` を main より新しい値に上げてから push する（`npm run check:version -- --range=origin/main..HEAD`）。hub（cf-worker）は触っていないので、hub の戻しは要らない。

## 残り・後の人へ

- 案C は × を隠し、頭の「← 公開の一覧」（× と同じ Surface の exit）で閉じる。［画像を選ぶ］は円（カメラの印）に置き換え。'0' に戻すと今の形。
- 色の箱の「保存しました。」（`#art-site-theme-hint`）は article-editor.js の持ち物のまま。題の下の1行には寄せていない。
- リンクの並べ替えと見出し画像は、今のアプリに無いので入れていない（提案のまま）。
