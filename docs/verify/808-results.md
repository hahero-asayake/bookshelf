# #808 通しの検証の結果（step7・push とデプロイの前）

- 対象：issue/808 の HEAD（origin/main 62211629＝#809 step4 の上に rebase。#808 の commit は step4・step5・step6 の3本）。
- rebase の衝突は index.html の ?v= の1か所だけ（#809 が plugin-api.js・plugin-loader.js を 2026113091 に上げた分を採った）。#809 は js/publish-article-generator.js（pluginFooter）に触れていない（題と差分で確かめた）。
- 2026-11-30 06:12〜 手元（homelab）で流した。

## 1. 機械の検査

| 検査 | 結果 |
|---|---|
| `npm run lint` | 12 本中 0 本失敗 |
| `npm test`（vitest） | 103 files・1600 passed・0 failed（2 todo） |
| `check:version --range=origin/main..HEAD` | OK（変更した js/css は ?v= を上げ済み） |
| 監査の絞った巡回 `npm run audit -- --grep=publish-settings`（欄を足した面） | 巡回 24 passed。layout clip 0・overflow 0・pageX 0・overlap 0／a11y axe 0・input 0・select 0／buttons variants 2/9。前回の一覧から増えた物 0（「消えた」は絞った巡回のため） |
| E2E と画像比較 `scripts/verify/e2e-diff-main.mjs` | 下の §2 |

## 2. 全件比較（e2e-diff-main）

base＝origin/main 62211629、work＝HEAD cb6de745（06:12:15〜06:22:41・約10分）。除外は sort-perf-budget（CI と同じ）だけ。

| 表 | base | work | 新しく落ちた |
|---|---|---|---|
| E2E（playwright・全プロジェクト） | expected 1459・unexpected 0・flaky 0・skipped 592 | expected 1463（+4＝publish-profile.spec）・unexpected 0・flaky 0・skipped 592 | **0件** |
| 単体（vitest） | 1524 passed・0 failed | 1599 passed・1 failed | 0件（下の1件はフレーク判定） |
| 画像比較（visual・work 側） | ― | 差分 0 / 54 件 | ― |

- 単体の1件＝`tests/unit/article-list-779.test.js` › 「⑧ 件数に対して跳ねない 600件は60件の約10倍の範囲 (固定の秒数でなく比で見る)」。E2E と同時に流した時に1回落ちた。台本が3回流し直して判定は flake。その後、単独で2回流して2回とも 26 passed。#808 はこのファイルにも、この一覧のコード（js/publish-article-list.js）にも触れていない。
- 画像の差分が0件なので、基準画像の撮り直しは要らなかった（公開の設定の箱は visual の54枚に入っていない）。
- 結果一式：`~/kuroko/_vault-work/808/e2ediff/report.md`（作業ツリーの外）。

## 3. 完了の条件の照合（他人のプロフィールを書き換えられない・XSS）

| 条件 | テスト（ファイル › 名前） | 結果 |
|---|---|---|
| 他人の行を書き換えられない | hub-profile › T2 body に他人の uid・username・siteId を入れても、変わるのは A の行だけ (B の行は変わらない) | passed |
| セッション無しでは書けない | hub-profile › T3 セッション無しは 401 で、何も書かれない | passed |
| パスで他人の場所へ書けない | hub-profile › `../` を含むパスは 400 で、プロフィールも書かれない | passed |
| 隠された人が自分で戻せない | hub-profile › T6 hidden の間は、名前は保存し status は hidden のまま (本人の公開では戻らない) | passed |
| 許さない URL・自己紹介を D1 に残さない | hub-profile › T9 自己紹介・リンク・アイコンの版は受け取っても D1 に保存しない (許さない URL も含めて列が無い) | passed |
| 運営の口は運営だけ | hub-profile › T23 運営でない人は 403、未ログインは 401、無い siteId・`..` は 404 | passed |
| 自分の頁を通報できない | hub-profile › T19 自分の頁は 400。重複は duplicate で件数が増えない | passed |
| XSS（検索語） | top-page › 検索語に <script>・"><img onerror>・javascript:・data: を入れても生のタグが出ない | passed |
| XSS（/top の書き手） | top-page › 公開名義に XSS の文字・改行を入れても、札の書き手はエスケープされ、href は利用者の頁だけ | passed |
| XSS・弾く URL（利用者の頁の帯） | public-profile › 名義・自己紹介・リンクに XSS・javascript:・data: を入れても、生のタグが出ず href は https の許したホストだけ | passed |
| % と _ が効かない | top-page › 検索語の % と _ は文字として探す (何にでも当たる印にならない) | passed |
| 画面から通す（入れる→保存→公開→送った中身） | publish-profile.spec › 自己紹介とリンクを入れて保存→公開すると…（弾く URL 4種・字数・再読込・`<script>` がエスケープされる） | passed（step6・全プロジェクト） |

本数：hub-profile 22 passed・top-page 15 passed・public-profile 39 passed（rebase 後に単独で流した）。

## 4. 確かめた事（U2）

- settings.json の書き出しは項目を選び取っていない：`js/bookshelf.js` の同期の書き出しは `_commonSettings(this.userData.settings)`（端末ごとの13キーを除いた全部）を書く＝`publicProfile` は保存先の `private/settings.json` に載る（コードで確かめた。E2E では見ていない）。
