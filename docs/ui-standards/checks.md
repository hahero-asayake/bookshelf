# 確かめ方の目録

> 検査を足す・直す時に読む。入口は [docs/ui-standards.md](../ui-standards.md)。検査の仕組みそのものは [docs/audit/machine-checks.md](../audit/machine-checks.md)。

## 1 確かめ方は3つ

| 確かめ方 | 何で言えるか | 言えない事 |
|---|---|---|
| 機械 | 検査（lint・単体・E2E・audit）が落とす | 検査が見る範囲の外の事。使いやすくなった事（PL-02） |
| AI が見る | UI/UX精査の回に、決まりの「AI が見る」の見方で、画面を動かして測る・撮る | 指摘を採るかどうか（ハヘロが決める） |
| ハヘロが見る | 案の画像と、実機で使った結果 | — |

決まりの「確かめ方」の欄は、3つの全部を書く（無い物は「無し」）。機械の欄には、検査の名と、その検査が決まりのどこまでを見るかを書く。

## 2 機械が読む表と、値の置き場

| 物 | 正本 | 直し方 | 読む検査 |
|---|---|---|---|
| 面の閉じ方の期待の表 | [ops-table.md](ops-table.md) | 手で直す | tests/unit/audit-screens-coverage.test.js（表を読む）。tests/audit/screens.js と tests/e2e/standard-ops.spec.js は表に合わせて手で書いた物で、表は読まない |
| 用語の表 | [docs/ui-terms.json](../ui-terms.json) | json を直し、`npm run terms:table` で写しの [terms-table.md](terms-table.md) を作り直す | scripts/check-ui-terms.mjs（lint:terms） |
| 文言の規則 | [docs/ui-copy-rules.json](../ui-copy-rules.json) | 手で直す | scripts/check-ui-style.mjs（lint:copy） |
| 色・幅の境目・大きさの値 | css の変数と検査の設定 | css を直す | lint:css・lint:breakpoint・lint:js-color |

## 3 検査の今の限り（2026-12-30 の時点）

- lint:terms（用語）：避ける語だけを落とす。決めた語を使っているかは見ない。写しの「備考」の列は比べない。
- lint:copy（文言）：上限を増やさない事だけを見る（「ください」93・40字超え46・知らせの2文目21 が残っている）。
- audit-screens-coverage.test.js：行が画面の一覧に在るかだけを見る。閉じ方は見ない。
- standard-ops.spec.js：「進む」を打たない。面ごとに何を打つかは、期待の表の最後の列。
- lint:standards（標準の形）：旧い番号は、js・css・tests・scripts（scripts/verify を除く）だけを見る。docs のほかの文書と設計書は見ない。文書の名前を書かずに §1 や §2-3 とだけ書いた所は、別の文書の節と見分けられないので落とさない。欄は空かどうか、量は OP-05 の上限だけを見る。

## 4 検査の名から、決まりを引く表

「決まりの『確かめ方』の欄」に名の在る検査だけ。

| 検査 | 見る決まり |
|---|---|
| art-drawer-shelf-popover-sheet.spec.js | OV-01 |
| audit-screens-coverage.test.js | CK-03 |
| back-nav-matrix.spec.js | NV-03 NV-04 |
| boot-load-failure-message.spec.js | FB-03 |
| check-breakpoint-literal.mjs | ST-03 |
| check-confirm-label.mjs | CP-09 |
| esc-focus.spec.js | NV-02 |
| focus-trap-deeplink.spec.js | NV-03 NV-05 |
| forward-reopen-idempotent.spec.js | NV-03 |
| keyboard-only-paths.spec.js | KB-02 KB-03 KB-06 |
| lint:copy | CP-03 CP-04 CP-05 CP-06 CP-07 |
| lint:css | VS-01 VS-02 |
| lint:ime | KB-01 |
| lint:standards | OP-01 OP-02 OP-05 |
| lint:terms | CP-01 CP-02 |
| settings-close-visible.spec.js | NV-01 AC-01 |
| standard-ops.spec.js | NV-01 NV-02 NV-03 SV-03 SV-04 CK-03 |
| tests/e2e/book-list-keys.spec.js | KB-06 |
| tests/e2e/confirm-enter-1036.spec.js | KB-07 |
| tests/e2e/ime-enter-1041.spec.js | KB-01 |
| tests/e2e/status-bar-over-faces.spec.js | OV-02 |
| tests/e2e/widget-settings-kb-941.spec.js | OV-04 |
| tests/unit/shortcut-defs.test.js | KB-08 |
| ui-copy-rules.json | VS-05 |
| ux-u4-contrast.spec.js | AC-02 VS-01 |
| widget-settings-911.spec.js | SV-01 |

機械の検査が無い決まり（AI が見る・ハヘロが見るだけ）：47件

PL-01 PL-02 PL-03 PL-04 PL-05 PL-06 PR-01 PR-02 PR-03 PR-04 PR-05 PR-06 PR-07 ST-01 ST-04 ST-05 ST-06 SV-01 SV-02 KB-04 KB-05 KB-10 FB-01 FB-02 FB-04 FB-05 FB-06 AC-03 AC-04 AC-05 AC-06 OV-03 VS-03 VS-04 VS-06 FL-01 FL-02 FL-03 FL-04 FL-05 CP-08 CP-09 CK-01 CK-02 CK-04 OP-03 OP-04
