# アプリの版の名前とリリースの tag

イシュー#875 (ADR-013 の案A)。リリースの PR の題・tag・設定の「このアプリについて」に出す版の名前の決まりと、PR を作る時・merge の後に流す台本の使い方。リリースの流れそのもの (枝の切り方・承認・merge) は運用の手順書の側に書く。この文書は本番 (Pages) には出ない。

## 1. 版の名前の決まり

形は `v左.中.右` (例 `v1.1.0`)。リリースの日の最初の版が `v1.0.0`。

| 上げる所 | いつ | 誰が決める |
|---|---|---|
| 中 (右は0に戻す) | 入った commit のうち1本でも、`feat` で**外から見える所**を変えた時 | 台本 (`next-version.mjs`) が出す |
| 右 | それ以外 (直し・台本・テスト・文書だけ。`feat` でも外から見えない所だけなら右) | 台本が出す |
| 左 (中・右は0に戻す) | 古いデータを読めなくなる等、使う人が困る変更 (`feat!:` 等の `!` か本文の `BREAKING CHANGE:`) | 台本は止まる。上げるかはその都度確かめて、`--version` で人が入れる |

- **外から見える所** = 本番に出る物 (`scripts/pages/site-files.json` の `include`) か、`cf-worker/` の下でテストでない物。`cf-worker/` の文書 (`.md`) も外から見える所に数えるので、文書だけの変更は `docs:` で書く。
- merge commit は数えない。
- 版の字の置き場は `index.html` の `data-app-release` の1か所だけ。設定の「このアプリについて」はここを出す。tag の名前とこの字が合っているかは CI の検査 (`npm run lint:app-release`) が見る。

## 2. 版の名前と別に残す番号

次の5つは版の名前に替えない (それぞれ役目が違う)。

| 番号 | 置き場 | 替えない理由 |
|---|---|---|
| `?v=` | `index.html` の js・css の読み込み | ファイルごとの読み込みの番号で、同じ版の中の出し直しも区別する。上げ忘れは `check:version` が見る |
| キャッシュの名前 | `sw.js` の `CACHE`・`COVER_CACHE` | 名前を上げると端末の控えを捨てる合図になる。リリースごとに上げると表紙の控えまで毎回捨てる |
| エラーの送信の `v` | `js/ui-feedback.js` (`?v=` の一番新しい値) | `?v=` の方が細かく、どの出し直しで起きたかまで分かる |
| 更新の知らせ | `js/bookshelf.js` の `_checkAppVersion` | `?v=` で比べるので、版が同じままの急ぎの出し直しも知らせられる |
| プラグインの `version` | 各プラグインの `manifest.json` | プラグインごとの版で、作者が付ける |

## 3. リリースの PR

- 枝: `release/<日付>` (版の名前を枝に入れない＝枝を切る時に版が決まっていなくてよい)
- 題: `v1.1.0 リリース（2026-12-27）` (版と日付)
- 本文の頭: `v1.0.0 → v1.1.0（中を上げた：外から見て挙動が変わる物 2 件＝#12・#34）`。人が上書きした時は次の行に `台本の値 v1.0.1 → 人の値 v1.1.0（理由）`
- 画面の字 (`data-app-release`) も同じ値に書き換えて、同じ PR に載せる

### 版を出す: `scripts/release/next-version.mjs`

```sh
git fetch origin --tags
git switch release/<日付>
# 出すだけ (題・本文の頭・入った commit の表)
node scripts/release/next-version.mjs
# 画面の字も書き換える
node scripts/release/next-version.mjs --write
# 人が上書きする (理由が要る)
node scripts/release/next-version.mjs --version v1.2.0 --reason "<理由>" --write
```

- 引数: `--base` (既定 `origin/main`)・`--head` (既定 `HEAD`)・`--remote` (既定 `origin`)・`--date YYYY-MM-DD` (既定は日本時間の今日)・`--json`
- 検査: 形が `vX.Y.Z`・前の版より大きい・同じ名前の tag が origin に無い
- 終わりの値: 0 出せた／1 検査や引数の誤り／2 前の版の tag (`v*`) が無い (`v1.0.0` の前)／3 左を上げる変更が在る

### PR を作る

```sh
node scripts/release/next-version.mjs --write > <台本の出力のファイル>
git add index.html
git commit -m "chore: 版を v1.1.0 にする" -m "Issue: #<番号>"
git push origin release/<日付>
gh pr create --base main --head release/<日付> --title "v1.1.0 リリース（2026-12-27）" --body-file <本文のファイル>
```

本文のファイルは、台本の出力の「本文の頭」と commit の表 (先頭の「題:」の行と末尾の書き換えの行は除く) に、手順書の決まりの欄 (入ったイシューの一覧・検査の結果) を足して作る。承認の時は、題の版の上げ方 (中か右か) が中身に合っているかを見る。

## 4. merge の後に tag を打つ: `scripts/release/tag-release.mjs`

リリースの PR が main に入ったら、その merge commit に**注釈つきの tag** を打つ。

```sh
# 1. 空回し (検査して、打つ命令を出すだけ)
node scripts/release/tag-release.mjs --pr <PR の番号>
# 2. 打つ (tag を打って push し、origin の tag が merge commit を指すかを確かめる)
node scripts/release/tag-release.mjs --pr <PR の番号> --apply
# 3. GitHub の Release も作る時 (任意・無くても tag で足りる)
node scripts/release/tag-release.mjs --pr <PR の番号> --apply --release
```

- PR は `gh pr view <番号> --json number,state,baseRefName,mergeCommit,title,body` で読む。gh の命令は `--gh` か環境変数 `BOOKSHELF_GH` で替えられる。`--pr-json <ファイル>` で同じ JSON をファイルで渡すこともできる。
- **検査** (1つでも違えば exit 1 で何も打たない):
  1. PR が MERGED で main 向け・merge commit の sha が在る
  2. 題の頭が `vX.Y.Z リリース（YYYY-MM-DD）` の形
  3. merge commit が origin/main に在る (取り直してから見る。main に入っていない commit へは打たない)
  4. merge commit の `index.html` の `data-app-release` の字＝題の版
  5. 同じ名前の tag が origin にも手元にも無い
  6. merge commit から辿れる前の `v*` tag より大きい
- 打つ物: `git tag -a vX.Y.Z <merge commit> -m "vX.Y.Z（YYYY-MM-DD）"` → `git push origin refs/tags/vX.Y.Z` → `git ls-remote --tags origin` の `^{}` の sha＝merge commit。日付は題の日付 (`--date` で替えられる)。
- Release: `gh release create vX.Y.Z --title vX.Y.Z --notes-file <PR の本文>`。
- 終わりの値: 0 済んだ (空回しを含む)／1 検査や引数の誤り／4 打つ途中で落ちた (出力に出た続きの命令を手で流す)。
- tag の push に push 前の検査 (`.githooks/pre-push`) が掛かるのは公開の門だけ (main への push の検査は掛からない)。`--no-verify` は使わない。

## 5. 最初の `v1.0.0`

`v1.0.0` はリリースの日に、公開リポジトリの履歴を作り直す台本が作り直した main の commit に打つ (**軽い tag**)。画面の字は今から `v1.0.0` にしてあるので、その日に書き換える段は無い。`v1.1.0` からは上の `tag-release.mjs` で**注釈つきの tag** を打つ。台本と CI の検査は、軽い tag と注釈つきの tag の両方を読む (`git describe --tags`)。
