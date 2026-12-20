# cf-worker (Asayake アカウント・Asayake Reads) の本番への出し方

イシュー#864 (2026-12-06 の決裁)。対象は Cloudflare Workers の `asayake-hub` (hub・`cf-worker/wrangler.hub.toml`) と `bookshelf-cdn` (cdn・`cf-worker/wrangler.bookshelf.toml`) の2つ。`cf-worker/wrangler.toml` (OAuth proxy) は別のアカウントなので、ここの台本と workflow は扱わない。この文書は本番 (Pages) には出ない。

決裁の中身:

- **問1＝A**: リリースの後、cf-worker は「承認した main」からだけ出る。出すのは GitHub Actions だけ (environment の secret・出せる枝は main・承認者は置かない)。運用者の手元の Cloudflare の鍵は読むだけにする。
- **問2＝A**: cf-worker が壊れた時、運用者は承認なしで「直前に本番だった版」へだけ戻してよい。戻したらすぐ報告する。

## 1. 今〜リリースの日の出し方

決まりは今のまま: **②のレビューの承認の後に、運用者が手元から出す**。出す台本は `scripts/hub/deploy.mjs` の1本だけ (旧 `scripts/verify/699-cf-deploy.mjs` は外した)。

```sh
# 空回し (検査と照合まで。本番は読むだけ)
node scripts/hub/deploy.mjs --target all --issue <番号> --d1-applied <ファイル名> --note "<一言>" --out <記録のフォルダ>
# 出す
node scripts/hub/deploy.mjs --target all --issue <番号> --d1-applied <ファイル名> --note "<一言>" --out <記録のフォルダ> --execute
```

- `--target` は `hub`・`cdn`・`all` (all は hub → cdn の順。hub が失敗したら cdn へ進まない)。`--out` が無ければ環境変数 `BOOKSHELF_VERIFY_OUT`。トークンは環境変数 `CLOUDFLARE_API_TOKEN` で渡し、出力・記録しない。account_id は toml から読む。
- **検査** (1つでも違えば exit 2 で出さない):
  1. `git fetch` で origin/main を取り直せる
  2. HEAD が最新の origin/main と**同じ commit** (祖先では通さない。古い commit から出すと、後から main に入った cf-worker の変更を本番から外す＝#813 の例)。＝**push してから出す**
  3. 作業ツリーが clean (未追跡も含む)・`cf-worker/` に無視されたファイルも無い
  4. `--d1-applied` が `cf-worker/migrations` の辞書順で最後のファイル名と同じ (台本は D1 に触らない。出す人が「ここまで本番の D1 に当てた」と申告する)
  5. 今動いている版を読んで記録する (`--expect-hub` / `--expect-cdn` を渡せば一致を見る)
  6. 本番の中身と HEAD の dry-run の sha256 を比べ、**同じ Worker は出さない** (「出す物が無い」)。違う時は差の行数を出し、差分を `--out` へ
- **Message**: `wrangler deploy --message "#<番号> <HEAD の先頭7桁> <一言>" --tag <先頭7桁>`。出した記録は Cloudflare の版の Message に残る (HUB-SETUP の実績の行は #864 から足さない)。
- **版の名前** (#881): HEAD に版の tag (`git describe --tags --exact-match --match 'v*'`・形 `vX.Y.Z`・origin でも同じ commit を指す物) が在れば Message の頭に付ける (例 `v1.1.0 release 1a2b3c4 actions run 12`)。tag の無い commit (急ぎの直し・リリースの日の前) は今の形のまま。戻す時の鍵は今までどおり版 ID (UUID)。cf-worker だけ戻した時の報告は「cf-worker を v1.0.0 へ戻した (アプリは v1.1.0 のまま)。理由: …」(戻し先の版の名前は、その版の Message の頭)。
- **出した後の照合**: 新しい版と Message を読み、本番の中身と HEAD の dry-run の sha256 を 30秒おき・2分まで比べる。一致しなければ exit 1 と戻す命令を出す (自動では戻さない)。続けて確かめ: hub の `POST /session` (不正 idToken)＝401・`GET /usage` (キー無し)＝401・`GET /community/sites`＝200、cdn の `/hahero/`＝200。`/sitemap.xml` は読まない (読むと配信の控えに最長4時間残る)。
- **照合だけ**: `node scripts/hub/compare.mjs --target all [--ref <ref>]` (読むだけ・全部一致で exit 0)。
- **D1**: migrations は出す前に手で当て (②の承認の後)、当てた最後のファイル名を `--d1-applied` で渡す。当て方と戻し方は `cf-worker/HUB-SETUP.md`「D1 マイグレーション」(0009＝プロフィールの自己紹介・リンク・#959)。`wrangler d1 migrations list` も表を作る書き込みを流すので、読むだけのつもりで使わない。
- **[vars] の切り替え** (`PROFILE_FROM_D1`・`USER_PAGE_FROM_HUB` 等。2つは⑦の日に同じ deploy で入れる＝HUB-SETUP の 0009 の節) は toml を直して commit・push してから出す (台本は HEAD と同じ物しか出さない)。[vars] だけの変更は台本が「一致 (出す物が無い)」で飛ばす＝その日だけ手で出す。4つの切り替え (`PROFILE_FROM_D1`・`USER_PAGE_FROM_HUB`・`PUSH_SPLIT`・アプリの `GITHUB_PUSH_DEFAULT`) を入れる日の順・確かめ・戻し方は [HUB-SETUP「切り替えの日 (#973)」](../../cf-worker/HUB-SETUP.md#切り替えの日-973)。
- **secret・KV の書き込み**は台本の外 (②の承認の後に手で)。`wrangler secret put` も新しい版を作る。
- **push の受け口の切り替え (#958)**: `PUSH_SPLIT` (vars・`all`＝全員) と `PUSH_SPLIT_UIDS` (secret・uid のカンマ区切り・値は書かない)。既定はどちらも空＝全員が今の道。出す前に `migrations/0008_article_pub.sql` を当てる (表2つの追加型・戻すのは `DROP TABLE article_pub; DROP TABLE publish_settings;`)。切り替えの戻し方は secret を消す (`wrangler secret delete PUSH_SPLIT_UIDS -c wrangler.hub.toml`)。仕組みは HUB-SETUP の G-6b。
- **戻し方**: `node scripts/hub/rollback.mjs --target hub|cdn --reason "<理由>" [--execute]`。戻し先は「直前に本番だった版」(deployments list の末尾から2番目) に固定で、版 ID は渡せない。段階の配信中 (100% でない版が在る) は戻さない。戻した後は版と確かめを見る。戻したらすぐ報告する。

## 2. リリースの後の形 (今は未有効)

| workflow | 役目 |
|---|---|
| `.github/workflows/hub-deploy.yml` | D1 (`d1 migrations apply --remote`) → hub → cdn (`deploy.mjs --issue release --execute`) → 確かめ (`compare.mjs --ref HEAD`) → アプリ (`gh workflow run pages.yml --ref main`) |
| `.github/workflows/hub-rollback.yml` | 入力は対象 (hub・cdn) の選択1つだけ。`rollback.mjs --execute` で直前の版へ戻す |

- **未有効の3重**: ① 引き金は手動 (workflow_dispatch) だけ ② リポジトリの変数 `HUB_DEPLOY` が `on` でなければ、最初の job (gate) が「未有効」と注記して終わる ③ environment `hub-production` と secret `CLOUDFLARE_API_TOKEN` を作っていない。
- **番人**は変数 `HUB_DEPLOY` (と main であること)。gate の job は environment を名指ししない (名指しした job が動くと、空の environment が作られる)。
- **守りの本体は environment**: personal account のリポジトリでは、environment の設定 (出せる枝・承認者) と environment の secret は**持ち主だけ**が作れる・変えられる。出せる枝を main に絞ると、ほかの枝・PR で workflow を書き換えても鍵に届かない (GITHUB_REF が main でないため)。リポジトリの secret は共同作業者も変えられるので、鍵はリポジトリの secret に置かない。
- 鍵をよその action に渡さない (`cloudflare/wrangler-action` は使わない)。secret を env に渡すのは自前の run の step だけ。wrangler は手元と同じ版 (4.114.0) に固定する (版が違うと bundle の sha256 が合わない恐れ)。
- **引き金は有効にした後も手動のまま** (#881): 版の tag を打った後に流す。順は merge → `node scripts/release/tag-release.mjs --pr <番号> --apply` → `gh workflow run hub-deploy.yml --ref main`。理由: (1) push の引き金だと merge の直後、tag より前に走り、版の名前が載らない (流し直しても同じ中身の Worker は出さない＝検査6 なので載せ直せない) (2) tag の push や Release を引き金にすると、workflow は tag の commit の物で走り、出せる枝に tag の型を足す事になる＝main 以外の commit に tag を打てる人が鍵に届き、「承認した main からだけ出る」が崩れる (3) 手動の起動は main の workflow で走るので、今の守り (gate・出せる枝は main) のまま。
- main に入るのはリリースの PR だけ (急ぎの直しも急ぎのリリースの PR)。どれも merge の後に tag→hub-deploy の起動を必ず行う。起動しないとアプリも cf-worker も出ない。
- GITHUB_TOKEN で起動した `workflow_dispatch` は run を作る (docs.github.com「Events that trigger workflows」) ので、アプリ (pages.yml) を後ろに流せる。

## 3. 有効にする日の順

GitHub の設定は持ち主のアカウントの `gh` (scope repo) で入れられる。Cloudflare の鍵は Cloudflare の画面でしか作れない。

| # | 何を | 誰が・どこで |
|---|---|---|
| ① | environment `hub-production` を作る (Deployment branches＝Selected branches で `main` を名指し・承認者は置かない) | 持ち主の `gh` (`gh api -X PUT repos/<owner>/<repo>/environments/hub-production` と deployment-branch-policies) か、GitHub の Settings → Environments → New environment |
| ② | 書ける token を新しく作る (Workers Scripts: Edit と D1: Edit・期限つき・Worker の在る Cloudflare アカウントだけ) | **ハヘロ・Cloudflare の画面** (My Profile → API Tokens → Create Token → Custom token) |
| ③ | ②の値を environment の secret `CLOUDFLARE_API_TOKEN` に置く (リポジトリの secret には置かない) | 持ち主の `gh secret set CLOUDFLARE_API_TOKEN --env hub-production` (値は標準入力で渡し、画面・記録に出さない) か、Settings → Environments → hub-production → Add secret |
| ④ | D1 の適用済みの記録を揃える: 本番の D1 の表 `d1_migrations` に、既に当てた migrations のファイル名が在るかを見て、無い物を入れる (無いと workflow の `migrations apply` が当て直そうとする) | 運用者・リリースの日に②の承認の後 (本番の D1 への書き込み) |
| ⑤ | 有効にする変更の PR: `hub-deploy.yml` の引き金は手動のまま (§2)・`pages.yml` の push の引き金を外す (アプリは hub-deploy の後ろで流す)・変数 `HUB_DEPLOY=on` | PR は運用者。変数は持ち主の `gh variable set HUB_DEPLOY --body on` |
| ⑥ | workflow で1回出して、compare が全部一致する事を見る | 運用者 (`gh workflow run hub-deploy.yml` と run の注記) |
| ⑦ | 運用者の手元の鍵を読むだけに替える (Workers Scripts・D1・Workers R2 Storage・Workers KV Storage の Read の4つ。Edit と Workers Observability は選ばない＝5xx はこの鍵で数えない・HUB-SETUP の G-9) | **ハヘロ・Cloudflare の画面** (新しく作り、古い書ける鍵は無効にする) |
| ⑧ | 読むだけの鍵で `compare.mjs` と `deployments list` が通る事、復元の練習の台本 (リポジトリ外) の R2・KV・D1 の読みが通る事、`deploy` と `rollback` が拒否される事を試す | 運用者 |

## 4. 戻すだけの権限の扱い

- Cloudflare の文書には、rollback だけを許す権限が無い (命令ごとの権限は書かれていない。rollback も新しい配備を作る＝推定は Workers Scripts: Edit・未確認)。
- ＝**手元に戻す権限は残さない**。戻しは `hub-rollback.yml` で行う (`gh workflow run hub-rollback.yml -f target=hub`)。
- ⑧で読むだけの鍵の rollback が通ってしまった時、または戻すだけの権限が在った時は、そこで止めて②とハヘロに返す (決裁は「戻してよい」で、「手元に書ける鍵を残してよい」ではない)。
- GitHub の Actions が止まっている間は、ハヘロが Cloudflare の画面で戻す: Workers & Pages → 対象の Worker → Deployments → 戻したい版 (直前の版) の右の「⋯」→ Rollback。
- rollback で D1・KV は戻らない (Worker のコードと設定だけ)。データの形を変えた後の戻しは②に判断を返す。退会 (墓標化) が走った後に旧版へ戻すと、旧コードが墓標に 409 を返し続ける。

## 5. 今回決めていない事 (起票の候補)

- リリースの後の secret・KV・D1 の手の書き込みの扱い (workflow にするか、承認つきの手の操作に残すか)
- 照合 (`compare.mjs`) の定期の実行と、ずれた時の知らせ先
- 公開の門の報告で、workflow と cf-worker の変更を目立たせる行
