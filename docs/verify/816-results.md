# #816 公開の設定：自分のページだけを反映する道と、箱の見た目・文言の直し — 検証の記録

- 作業：issue/816（worktree `issue-816`）。origin/main `6f0fde5d`（#815 まで入った版）へ rebase した後の HEAD で検証した。
- 案：ハヘロ向けの頁（`_vault-work/816/hahero/公開の設定の直し案20261201/`）のおすすめ ①A（箱の下の帯の［自分のページに反映］）・リンクの欄 L1（1行＝種類｜URL または ID｜追加）・③A（記事の頁は次の記事の公開まで前のまま）。②承認（2026-12-01 08:41）で、ハヘロの返事を待たずにおすすめで進めた。別の案が選ばれたら、css の `.pub-look` と `_pubLookApply` の1か所ずつで差し替える。
- 判断の記録：ADR-192（vault `08_意思決定記録.md`）。

## 完了の条件ごと

| # | 条件 | 判定 | 根拠 |
|---|---|---|---|
| 1 | 記事を公開せずに、プロフィール・配色・名義の変更を自分のページへ出せる（本番で kurokotest で1回） | 手元は満たす／本番は step7 で確かめる | E2E `publish-profile.spec.js`「#816 ①」：記事を公開した後に名前・自己紹介・リンク・色を変えて帯の［自分のページに反映］→ 送った index.html に自己紹介・リンク・`data-color` が入り、`profile.displayName` が新しい名前。記事0本でも出せる（「#816 ③」）。GitHub の公開先も1 commit で出せる（「#816 ④」）。本番の確かめは step7（push とハブの deploy の後）。 |
| 2 | 自分のページだけの公開で、既存の記事の頁が消えない（deleteMissing を使わない） | 満たす | E2E「#816 ①②③」：送る files は `['index.html']`（アイコンを新しくした時は `['avatar-<v>.png','index.html']`）・`deleteMissing=false`・index（索引）を送らない・記事の `lastBuiltAt` が変わらない。単体 `exporter-publish-page-816.test.js` 9本（記事が読めない時は何も送らない・GitHub は一覧0回と削除0件・serialWrite 1回）。ハブ側は `hub-profile.test.js` の #816 の2本＝本物のハンドラと模擬の R2・D1 で、頁だけの反映の後も記事の頁・og.png・古いアイコンの版が残り、次の通常の公開（deleteMissing=true）で古い版が消える。 |
| 3 | 箱の文言と見た目が、ハヘロが頁で選んだ案のとおり（今と後の画像） | おすすめの案のとおりに満たす（ハヘロの選択は②の tp で受ける） | 今：`_vault-work/816/shots/now/now-{1,2}-{390,1280}{,-2}.png`（見本①②・箱の中をスクロールした2枚目つき）。後：`_vault-work/816/shots/impl/impl-{top,links}-{390,1280}.png`（実装の上で撮った物）。案ごとの後の形：`_vault-work/816/hahero/公開の設定の直し案20261201/img/`。390px のリンクの行2本と足す行の3列の端のずれは ±1px 以内（E2E「#816 ⑥」）。 |
| 4 | 12/20 の手順の頁の当たる手順を直す | 満たす | `_vault-work/808/hahero/触って確かめる手順20261220/index.html`（直す前の写し：`_vault-work/816/backup/触って確かめる手順20261220/`）。B の5・6・8・9・10（「公開する名前」・リンクの［追加］・「保存しました」と帯）、C の11を「帯の［自分のページに反映］」にして、記事の公開（タグを見るため）を12に分けた（以降の番号を1つずつ下げた）。E の19・20・22・24・25（帯の印・［自分のページに反映］・記事の頁は次の記事の公開で替わる・「自分のページを開く」・外した時の文）。F の通報の頁の文言（頁→ページ・#816 step4 の lint:terms の直し）。 |

## 作った物の要点

- 入口：公開の設定の箱の下に sticky の帯 `#pub-reflect-bar`（状態の1行・［自分のページに反映］・「自分のページを開く」）。進み具合（記事を読んでいます→ページを作っています→送っています）と「反映しました」。
- 送る物：`BookshelfExporter.exportPublishPage()`＝`export({pageOnly:true})`。index.html と、アイコンがある時はいつも `avatar-<版>.png`。`ogImage:false`・`lastBuiltAt`/ogHash は書かない。published より読めた記事が少ない・errors がある時は止める。
- ハブ（`cf-worker/asayake-hub.js`）：古いアイコンの版を消すのは `profileHidden || (新しい版を送った && deleteMissing)` の時だけ（ADR-190 を改めた）。あわせて通報の頁・admin の題の「頁」を「ページ」に（lint:terms）。
- 未反映の判定は1か所（`_pubPageChangedAt`/`_pubPageIsPending`）。名義と配色の保存でも時刻を控え、GitHub の公開でも成功で控える。別の端末からの公開は数えない（07 に扱いを書いた）。
- 切り替え（既定は入）：`bookshelf.flag.pubPageReflect`・`bookshelf.flag.pubSettingsLook`。どちらかが '0' なら帯は出ず旧の形（E2E「#816 ⑤」）。

## 検証の数（rebase の後・HEAD は下の push する sha）

- `npm run lint`：12 本中 0 本失敗。
- `npm test`：Test Files 108 passed・Tests 1726 passed（2 todo）・失敗 0。
- `check:version --range=origin/main..HEAD`：OK。
- `npm run audit`：exit 0。巡回 840 passed。a11y・buttons・layout とも上限以内（layout は clip 64/64・overflow 30/30）。publish-settings は全端末（390・768・820・1024・1920）×見本4種で通り、layout の画面ごとの表に出ない＝違反0件。
- `scripts/verify/e2e-diff-main.mjs`（base=origin/main 6f0fde5d と work の E2E 全件＋vitest＋画像比較）：3表とも新しく落ちた 0件・新しく通った 0件・両方で落ちた 0件。E2E は base 1475 passed／work 1482 passed（増えた7本＝#816 の E2E）・unexpected 0・flaky 0（skip 592 は両側同じ・sort-perf-budget は既定の除外）。vitest は base 1710／work 1726 passed・失敗 0。画像比較は 54件中 差分 0件。report は `_vault-work/816/e2ediff/report.md`（work の HEAD 4bd43322・未コミットはこの results だけ）。
- step4 の時点（rebase の前）：`publish-profile.spec.js` chromium・webkit とも 15本、`publish-article-editor.spec.js` とあわせて 127 passed。
- 画像比較の基準画像：公開の設定の箱は tests/visual の対象に無い（grep 0件）。e2e-diff の画像比較も 54件中 差分 0件＝撮り直しは要らない。

## 本番（step6・7 で書き足す）

- push する sha・ハブの deploy の版・戻し先・kurokotest の頁を戻すか見本に残すかは、step6・7 で書き足す。
- step7 で見る事：反映の後に `https://bookshelf.asayake.org/kurokotest/` の題（「〇〇 の本棚」）に名義が出るか（E2E は送った `profile.displayName` までしか見ていない）、記事の頁が 200 のままか。
