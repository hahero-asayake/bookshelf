# #778 の検証結果（案C：2台で同じ記事がぶつかっても止めずに両方残す）

対象：origin/main（0be997f2）の上に積んだ #778 の commit（9c883830・e10eedda・3501f890・eaf642c4 と、この結果の commit）。

## 2台の場面 × 結果（tests/e2e/art-two-device-merge-778.spec.js・iPhone 13 の画面）

合否：保存先（模擬の private/publish/articles.json）に両方の文が在る／再読込した画面に在る／保存の失敗の表示が出ない。

| 場面 | 保存先 | chromium | webkit |
|---|---|---|---|
| ① 同じ記事を別々に書く（題と、文章ブロックを足す）→ 1本の記事に両方 | GitHub | 緑 | 緑 |
| ② 機内モードで書く→別の端末が別の段落を保存→通信が戻って「もう一度保存」→ 両方 | GitHub | 緑 | 緑 |
| ③ 同じ段落を両方で直す → 別の版に残る・知らせが上部バーと重ならない（390px） | GitHub | 緑 | 緑 |
| ③ 同上 | ハブ | 緑 | 緑 |
| ④ 別の段落を直す → 1本に両方・小さな知らせだけ | GitHub | 緑 | 緑 |
| ④ 同上 | ハブ | 緑 | 緑 |
| ⑤ 別の記事を別々に直す → 何も出ずに両方 | GitHub | 緑 | 緑 |
| ⑥ 合わせた後にもう1文字打って保存 → 相手の文が残る | GitHub | 緑 | 緑 |
| ⑦ artMerge='0' → 今までどおり止まって知らせる | GitHub | 緑 | 緑 |
| 2つ目のブラウザで2台とも書く（同じ段落と別の段落）→ 両方の画面に両方 | GitHub | 緑 | 緑 |
| 同上 | ハブ | 緑 | 緑 |
| 別の版へ移った後に再読込して別の版を開いても相手の段落が残る | GitHub | test.fixme（揺れる赤・未実装） | 同左 |

chromium は --repeat-each=2・2 workers で 22 passed・2 skipped、webkit（BACKNAV_WEBKIT=1）は 11 passed・1 skipped（skip は fixme の1本）。

## 切り替え

- `bookshelf.flag.artMerge`（StorageAdapter.artMergeOn・既定 on）：'0' で #776 の形（ぶつかったら止めて「他の場所で更新されています」）。
- `bookshelf.flag.saveQueue='0'`（#776）の時も合わせない（前の形）。

## 変えた振る舞い

- 送信の 409/412・*ConflictError の時、保存先を読み、記事ごとに3方向で合わせて送り直す（最大3回・4回目は今までどおり止めて知らせる）。通信・認証の失敗は合わせない。
- 読み直しで手元も保存先も変わっていた時は、置き換えずに合わせる。
- 同じ段落・同じ項目を別の値にした記事だけ、この端末の文を別の記事「〇〇（別の版 M/D H:MM）」として残す（mergeNote：別の版 role 'copy'・元の記事 role 'kept'・pair で互いの id）。別の版は未公開。
- エディタの保存は「下書きの変更分を store の今の記事へ3方向で当てる」。開いている記事に別の版ができたら、エディタ・URL・端末の下書きの鍵は別の版へ移る。
- 知らせ：同じ段落の時は上部バーの下の閉じるまで消えない段、自動でまとまった時は小さな toast。一覧の印「別の版あり」。
- 既存の E2E 2本（#771 の「本当に他の端末が変えた時は衝突の表示が出る」・art-entry-leave の1場面）は artMerge='0' の時の振る舞いとして残した。

## 全件比較（scripts/verify/e2e-diff-main.mjs・origin/main 0be997f2 と作業ツリー eaf642c4）

- 全件は未了。base 側（origin/main・chromium 全件）は流し終えた：1082 passed・17 skipped・失敗 0。work 側の全件は1回の上限12分に収まらず、途中で止めた。
- 代替判定（step7 の detail どおり）：work 側で記事・公開・同期の spec 23 ファイルを流した（chromium・6 workers）。273 passed・1 skipped（#778 の fixme）・失敗 0。base の同じファイルは 262 passed。
  - 新しく落ちたものは 0。
  - base にだけ在る1本は、名前を変えた #771 の場面（「…（artMerge='0'）」として work に在る）。
  - 増えた分は #778 の spec。
- vitest（npm test）は全件緑。
- visual（画像比較）は流していない（全件比較の途中で止めたため）。一覧の印「別の版あり」は mergeNote のある記事にだけ出るので、基準画像の見本には出ない見込み。ただし確かめてはいない。

## lint・単体・版

- npm run lint：12 本中 0 本失敗
- npm test：92 files・1390 passed・2 todo・失敗 0
- check:version --range=origin/main..HEAD：OK

## 残り

- 端末の下書きに base が無い（step1 0-2 の③）：別の版へ移った後に再読込すると、時刻だけで決める復元で別の版から相手の段落が消えることがある（上の fixme）。
- 公開の途中でぶつかった時に公開を止める・別の端末で消された記事を開いたままの保存（step1 §5-4・⑦）は未実装。
