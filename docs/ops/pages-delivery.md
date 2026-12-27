# 本番 (GitHub Pages) の配信の仕組み

イシュー#843 (#832 の案E)。本番 `https://asayake.org/bookshelf/` には、main の木を丸ごとではなく、**アプリとして出す物の一覧に載った物だけ**を配信する。この文書自体も本番には出ない (docs/ops は一覧に無い)。

**扱うのはアプリの配信だけ**。サーバの側 (Asayake アカウント・Asayake Reads) のコード・設定・出し方と戻し方の手順は、このリポジトリには無い (別の置き場で管理する・イシュー#1010)。このリポジトリの push で替わるのはアプリだけで、サーバの側は替わらない。

## 1. 仕組み

| 部品 | 役目 |
|---|---|
| `scripts/pages/site-files.json` | 出す物の一覧。`mode` (`list` / `all`)・`include` (写す物)・`mustExist` (Jekyll の後に在るべき物)・`mustContain` (Jekyll が作る html に入っているべき文字列)・`mustNotExist` (在ってはいけない物) |
| `scripts/pages/build-site.mjs` | `--out <dir>` で一覧の物だけを写す (元は `git ls-files`＝追っている物だけ)。`list` の時は写し先に `_config.yml` (`include: ["_legal.css"]`) を書く。`--check <_site>` で Jekyll の後を検査する。`--list` で写す物を出す |
| `.github/workflows/pages.yml` | push(main)・手動で流れる。checkout → build-site → `actions/jekyll-build-pages` → `--check` → `upload-pages-artifact` → deploy |
| `tests/unit/pages-site-files.test.js` | index.html・manifest・js の相対 fetch・legal・公開ページが読む物が一覧で写るか、記録・作業用の物が写らないかを確かめる |

- **Jekyll を残している理由**: 手引きの `docs/plugin-dev.html`・`docs/ios-shortcut-import.html` は木に無く、Jekyll が md から作っている (枝配信の時から同じ)。Jekyll を外すとこの2つが 404 になる。
- **`_config.yml` を写し先だけに書く理由**: Jekyll は `_` で始まる物を外すので、枝配信では `legal/_legal.css` が 404 で legal の頁の見た目が崩れていた。repo 直下には置かない (枝配信に戻した時の振る舞いを変えないため)。
- **`mustContain` の理由**: Jekyll (github-metadata) は Pages の設定から本番の URL を読み、手引きの中のリンク (`/bookshelf/plugins-sample/...`・canonical) を作る。token が無い等で読めないと `/pages/<owner>/<repo>/...` になり本番で 404 になる。手元の docker では token が無いのでここが赤になる (CI では GITHUB_TOKEN で読める)。
- **deploy の番人**: build ジョブが Pages の設定の `build_type` を読み、`workflow` (Source が「GitHub Actions」) の時だけ deploy ジョブが流れる。Source が「ブランチから」の間は build と検査だけが流れて本番は替わらない。読めなかった時は `unknown` になり deploy しない。
- **今の状態**: 2026-12-06 06:2x (JST) に Pages の Source を「GitHub Actions」(build_type=workflow) へ切り替えた。それ以降の push で一覧の配信が本番に出る。
- **run の確かめ方**: run の記録 (log) は管理者でないと読めないので、build ジョブは `Pages build_type=…` と検査の数 (`check-site: …`)・誤りを注記 (annotation) にも出す。注記は未認証の API (`/repos/<owner>/<repo>/check-runs/<job id>/annotations`) か run の画面で読める。

## 2. 一覧の足し方

- アプリ・手引き・legal が読むファイルを**新しい置き場**に足した時は、`include` に足す (既にある置き場の下なら要らない。`css/**`・`js/**`・`icons/**`・`legal/**`・`plugins-sample/**`・`assets/**` は下の全部が出る)。
- 書き方は「そのままのパス」か「フォルダ/**」の2つだけ (他の `*` は台本が止める)。
- 足したら `npm test` (上の単体) と `node scripts/pages/build-site.mjs --list` で確かめる。
- 記録 (docs/verify 等)・作業用の台本・設定は足さない＝本番に出さない。

## 3. 戻し方

- **正の戻し方 (ハヘロ・設定1つ)**: GitHub の repo の Settings → Pages → Build and deployment の Source を「Deploy from a branch」(main・/ (root)) に戻す。枝配信 (木を丸ごと) に戻り、pages.yml の deploy は番人で自動で止まる (workflow を消さなくてよい)。
- **同じ設定を gh で戻す (repo の管理者の権限を持つ gh)**: `gh api -X PUT repos/<owner>/<repo>/pages -f build_type=legacy -f 'source[branch]=main' -f 'source[path]=/'`。戻した後に `gh api repos/<owner>/<repo>/pages` で `build_type` が `legacy` になったかを読み戻す。Actions へ入れ直す時は `-f build_type=workflow` だけで足りる。
- **クロコだけで戻せる口**: `site-files.json` の `mode` を `all` にして push する。木を丸ごと写す (今までの枝配信と同じ物・`_config.yml` も書かない)。単体の「mode は list」が落ちるので、そのテストも同じ commit で直す。
