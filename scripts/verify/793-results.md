# イシュー#793 検証記録：art-edit の引き出しの clip 6行が測られずに消えた原因

## 結論

- 6行が消え始めた commit は **b49eca80**（2026-11-23 04:50・Issue: #770・題「PC の引き出しを真ん中のシートに・編集状態では出さない」）。
- 6行の識別子：`clip|art-edit|#art-drawer-list > div.art-drawer-item > div.art-cover|char-1024`・`…|char-1440`・`…|char-1920`、`clip|art-edit|#art-drawer-list > div.art-drawer-item > div.art-drawer-item-title|char-1024`・`…|char-1440`・`…|char-1920`
- 理由：#770 が入れた切り替え artSix（既定 on）で、900px超の編集状態は引き出しを出さなくなった。
  - `css/bookshelf.css`（900px超の @media）：`#art-edit-view.is-six .art-side { display: none; }`。引き出しは開いた時（`.is-open`）だけ真ん中のシートとして出る。
  - `js/screens/article-editor.js` の `_artSixOn()`：既定は `ART_SIX_DEFAULT = true`。
  - `git log -S'#art-edit-view.is-six .art-side { display: none; }' -- css/bookshelf.css` で出る commit は b49eca80 の1件。
- **これは検査の抜けではなく、意図した UI の変更である**（②の判断・2026-11-30）。画面に出なくなった物が測られなくなっただけ。同じ部品（`.art-cover`・`.art-drawer-item-title`）は、シートを開いた行 **art-drawer で 1024 の幅でも測られている**（下の3）。だから「測れる状態に戻す」作業は無い。
- brief の「#785 の2画面と同じ型（記事0件で開けない）か」→ 違う。art-edit は開けていて、巡回は通っている。

## 1. 2点の実測（一時 worktree・`-g "art-edit"`・layout の3データ・18本とも passed）

| 版 | art-edit × char-1024 の #art-drawer-list の clip | art-edit × char-390 |
|---|---|---|
| 7e60b0a8（b49eca80 の1つ前） | 2行（.art-cover「中身 117x45 / 箱 34x34」・.art-drawer-item-title「中身 1354x20 / 箱 198x20」） | 2行 |
| b49eca80 | **0行** | 2行（.art-cover・.art-drawer-item-title「箱 316x20」） |

- 流した命令（worktree の直下で）：
  `PORT=8793 PLAYWRIGHT_BASE_URL=http://localhost:8793 node node_modules/@playwright/test/cli.js test -c playwright.audit.config.js --project=char-1024 --project=char-390 -g "art-edit" --timeout=60000 --output=<出力先> tests/audit/layout.spec.js`
- データが standard/light だけの時は、art-edit の検出は0件。行が出るのは long（長い名前）と many のデータ。

## 2. 編集状態の引き出しの箱（origin/main ee976853・捨ての spec・data=long）

| 幅 | .art-side の display | position | transform | 箱（left, top, 幅, 高さ） | checkVisibility |
|---|---|---|---|---|---|
| 1024×1366 | none | sticky | none | 0,0,0,0 | false |
| 820×1180 | flex | fixed | translateY(436.484px) | 0,1180,820,436 | true |
| 390×844 | flex | fixed | translateY(436.484px) | 0,844,390,436 | true |

- 3幅とも `#art-edit-view` に is-six が付いていて、`.art-side` に is-open は無い（閉じている）。引き出しの行は5件。
- 900px以下では、閉じたシートが画面の下の外（top＝画面の高さ）に置かれたまま残る。検出器の「見えている」（`tests/audit/detectors/common.js` の visible＝checkVisibility と箱の大きさ）は画面の外かどうかを見ない。そのため art-edit の行として数えられる（390・768・820 の6行が残っているのはこのため）。

## 3. art-drawer の行は 1024 の幅で測られている（origin/main ee976853）

- `-g "art-drawer"`・`--project=char-1024`：9本とも passed。
- art-drawer の clip は2行：.art-cover（箱 34x34）と .art-drawer-item-title（中身 1354x20 / 箱 686x20＝真ん中のシートの幅）。
- 引き出しの中の文字切れは、900px超でもシートを開いた状態でこの行が見張っている。

## 4. 件数の前後

| 時点 | clip の実測 | clip の上限（tests/audit/baseline.json） |
|---|---|---|
| b49eca80 より前 | 全件は測っていない（art-edit × 1024〜1920 の6行が入っていた） | 70 |
| b49eca80〜（緑の run 46249335024・2453a7f7） | 64（＝70−6） | 70（空き6） |
| #791 の 3e11efbe（2026-11-30） | 64 | **64**（上限を実測へ下げた） |
| #793 step1・step2（b92db212） | 64 | 64 |

- 上限を実測へ下げる作業（②が採った案1。根拠は `docs/audit/machine-checks.md` §6「下回った時は上限を下げられる」、先例は c8990c58 の variants 9→8）は、#791 の 3e11efbe で既に済んでいた。#793 では baseline.json を触らない。
- 3e11efbe の本文には「その6行が測られるように戻る時は、その直しの側で理由つきで上げ直す」とある。#793 は戻さないと決めたので、上げ直しは起きない。
- `tests/audit/findings/layout.json` は #791（bc8b51c0）が記録し直していた。art-edit の #art-drawer-list の行は6件（char-390・768・820 だけ）。#793 では触らない。

## 5. step1：全件を2回（b92db212・コード変更なし・PORT 8193・--workers=6）

| | 1回目 | 2回目 |
|---|---|---|
| 巡回 | 816 passed・exit 0・108秒 | 816 passed・exit 0・108秒 |
| a11y | axe 6・button 0・link 0・image 0・input 2・inputPlaceholderOnly 12・select 2・other 0（全部が上限ちょうど）・exit 0 | 同じ |
| buttons | variants 9/9・exit 0 | 同じ |
| layout | clip 64/64・overflow 30/30・pageX 0/0・overlap 0/0・exit 0 | 同じ |
| 前回の一覧との差 | 出ない（増えた0・消えた0） | 同じ |

- layout の画面ごと：art-drawer clip 12・art-drawer-shelf-popover clip 6・art-edit clip 6・art-fs overflow 7/clip 6・book-memo clip 6/overflow 7・command-palette clip 6・home clip 6/overflow 2・home-edit overflow 3/clip 6・icon-picker clip 6/overflow 1・shelf overflow 10/clip 4
- 2回の要約（件数・画面ごと・exit・差の行）は diff で一致した。揺れは無い。

## 6. step2：文書と検査

- `docs/audit/machine-checks.md` §1-2 の注記の並びに2行を足した（art-edit は900px超で引き出しを出さない／900px以下は閉じたシートが art-edit・art-fs の行でも数えられる）。
- js・css・index.html は触っていない（`?v=` は上げない）。
- 検査（b92db212＋この変更・PORT 8193）：
  - `npm run audit -- --workers=6`：巡回は 816 passed・exit 0。a11y は axe 6/6 など全部が上限以内。buttons は variants 9/9。layout は clip 64/64・overflow 30/30・pageX 0/0・overlap 0/0。3検査とも exit 0。「前回の一覧との差」と「上限を下げられます」は出ない。
  - 変異検査 `AUDIT_PLANT=aria,button,clip`：3検査とも exit 1（a11y は axe 8>6・button 2>0、buttons は variants 10>9、layout は clip 70>64）。上限 64 で、植えた clip 6件を検出できる。
  - `npm run lint`：「12 本中 0 本失敗」。`npm test`：95 files・1445 passed・2 todo。

## 7. 宿題の候補（#793 では直さない・②の判断）

1. スマホの幅（390・768・820）で、閉じたシートの中身が art-edit・art-fs の行として数えられている（12行・art-drawer の行と同じ部品）。理由は、検出器（`tests/audit/detectors/common.js` の visible）が画面の外かどうかを見ないこと。直すなら検出器の変更になり、ほかの画面の件数も動く＝別イシュー。art-fs は同じ作りの見込みで、まだ確かめていない。
2. 行が「消えた」時、CI は緑のままで、上限の空きに気づけない（今回は 2026-11-23 から 11-29 まで気づかなかった）。`scripts/check-audit.mjs` は「前回の一覧との差」を出すだけで落とさない。

## 8. CI（step3・step4）

- push：`BOOKSHELF_ISSUE=793 git push origin 6d7cf0dd:main`（範囲 b92db212..6d7cf0dd の1件）。pre-push の lint は「12 本中 0 本失敗」。
- run 46283067671（https://github.com/hahero-asayake/bookshelf/actions/runs/46283067671）：
  - test (audit)：succeeded・8分20秒。注記は「94 件 (clip 64・overflow 30・pageX 0・overlap 0)」「9 件 (同じ操作で名前が違うボタン)」「0 件 (名前の無い画像)」「22 件 (名前の無い部品のうち画像以外 (axe 6・自前 16))」＝手元と同じ。
  - test (char)：succeeded。
  - test (webkit)：failed・11分0秒。166 passed・13 skipped・1 failed＝`tests/e2e/art-list-grid-785.spec.js:107`「② 絵が出る…開き直しても描き直さず」の118行目（`allWithImg(page).toBe(3)` が15秒待って 0）。
    - #793 が原因ではないと判断した。#793 の変更は md の2つだけで、js・css・spec を触っていない。1つ前の run 46281890681（b92db212＝コードが同じ）では、webkit は succeeded（11分48秒）。だから #785 の spec の揺れと見ている。
  - test (e2e)：step4 で12分待っても結論が出なかった（走行中・②が後から見る）。1つ前の run では 23分16秒かかって succeeded。
- 手元：step3 の push の前の `npm test` で、1回目に `tests/unit/article-list-779.test.js` ⑧「600件は60件の約10倍の範囲」が落ちた（比 46.7 が上限の40を超えた・負荷の高い時）。流し直すと緑（このファイル3回・全件1回）。これも #793 とは関係が無い。
