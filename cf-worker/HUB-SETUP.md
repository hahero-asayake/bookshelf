# Asayake Hub セットアップ手順 (hahero 初回 1 回)

> 共有公開先＋私的同期 (平文) のインフラを立てる runbook。設計は [09_公開システム設計] §10 / ADR-032。
> Worker 実体は [asayake-hub.js](asayake-hub.js)、設定は [wrangler.hub.toml](wrangler.hub.toml)。
>
> **方式: 単一ドメイン・パス分離**。公開は `https://<HUB_DOMAIN>/public/<siteId>/...`、
> 私的同期と API は `https://<HUB_DOMAIN>/data|/session|/publish`。origin 分離 (サブドメイン) はしない
> → **wildcard DNS/TLS も PSL も不要**。安全性は「hub≠アプリ origin ＋ cookie 不使用 (Bearer) ＋ /public は CSP script 無し」で担保 (asayake-hub.js 冒頭の 4 不変条件)。
>
> **依存順**: A リソース作成 → B Worker デプロイ＋配線 → C 検証 → D 公開準備。

---

## Step 0. ドメイン (確定: `asayake.org`)

- **ドメイン**: `asayake.org` (取得済み)。
- **hub (Asayake アカウント)**: `hub.asayake.org` ← `HUB_DOMAIN`。アプリと別 origin にして機密 localStorage を守る。
- **アプリ (任意・後でよい)**: GitHub Pages の**ユーザサイト**にカスタムドメインを当てると `hahero-asayake.github.io/bookshelf` → **`asayake.org/bookshelf`** (パス維持・github.io は 301 リダイレクト)。→ 末尾「アプリ移行」。

> hub (Phase A–C) はアプリ移行と独立。アプリは github.io のままでも動く。

---

## Phase A. リソース作成

### A-1. Cloudflare ゾーン
1. Cloudflare アカウント作成 → Registrar で取得 (or 既存ドメインを Add a Site → NS 変更)。
2. ゾーンが Active、Universal SSL 発行済みを確認 (SSL/TLS → Edge Certificates)。**wildcard 証明書は不要** (単一ホストのみ)。

### A-2. R2 バケット
1. R2 を有効化 (**無料枠内でも支払い方法の登録が必要**)。
2. バケット作成: **名前 `asayake-hub`**。
3. (durability) R2 に S3 的版管理は無い (原文での再確認は未実施)。私的データ (平文) の誤削除/障害対策の**バックアップ方針は 2026-09-28 に方針転換 (イシュー#235・ADR-100 追補)＝Cloudflare 内で完結する Cron Worker が専用の別バケットへ全量コピー**。個人 PC・GitHub は経由しない・残らない → Phase G-5。当初 (#226) の個人 PC 経由＋GitHub オフサイトの案は、ハヘロの指摘 (ユーザーデータを個人 PC に置くのは想定していなかった) により置き換えた。

### A-3. KV 名前空間
1. Workers & Pages → KV → Create: **`asayake-hub-kv`**。📝控える: **namespace ID**。

### A-4. Google OAuth クライアント (サインイン用 ID トークン)
1. Google Cloud でプロジェクト作成。
2. **OAuth consent screen**: External、scope = `openid` `email` `profile` (**非センシティブ**) → **Publish 可** (Google 審査不要・テストユーザ上限なし)。
3. **Credentials → OAuth client ID → Web application**:
   - **Authorized JavaScript origins** = `https://hahero-asayake.github.io` ＋ (アプリ移行するなら) `https://asayake.org`。ローカル検証時は `http://localhost:8011` も。
   - リダイレクト URI 不要 (Sign in with Google の ID トークン credential 方式)。secret も不要。
4. 📝控える: **Client ID** (`xxxxx.apps.googleusercontent.com`)。

---

## Phase B. Worker デプロイ + 配線

> oauth-proxy とは別 Worker (service 名 `asayake-hub`)。

### B-1. wrangler.hub.toml を埋める
[wrangler.hub.toml](wrangler.hub.toml) の `<...>` を置換: `HUB_DOMAIN` (=単一ホスト)、`GOOGLE_CLIENT_ID`、KV `id`、route の `<your-hub-host>` / `zone_name`、`APP_ORIGIN`、`QUOTA_BYTES`。**secret 不要**。

### B-2. デプロイ
```bash
npm i -g wrangler            # 初回のみ
wrangler login               # 人間が手で行う場合のみ。kuroko が deploy する場合は login 不要 (下の「デプロイ運用」= API トークンを環境変数で渡す)
cd cf-worker
wrangler deploy -c wrangler.hub.toml
```

### デプロイ運用 (2026-09-24 ハヘロ決裁・#210 で実施／2026-12-06 ハヘロ決裁・#864 で台本を1本に)
**本番 deploy は ②レビューの承認後に kuroko が範囲を絞った API トークンで行う** (8/16 の「本人手動・トークンを置かない」方針を変更)。`wrangler login` の OAuth は不要。

- **出す台本は `scripts/hub/deploy.mjs` の1本** (#864)。検査 (HEAD＝最新の origin/main・作業ツリー clean・D1 の当て済みの申告・同じ中身は出さない)・Message (`#<番号> <commit 7桁> <一言>`)・出した後の sha256 の照合と確かめを台本が行う。照合だけは `scripts/hub/compare.mjs`、戻しは `scripts/hub/rollback.mjs`。
- **リリースの後は GitHub Actions (`.github/workflows/hub-deploy.yml`) だけが出す** (決裁 2026-12-06 問1＝A・今は未有効)。壊れた時は承認なしで「直前に本番だった版」へだけ戻してよく、戻したらすぐ報告する (問2＝A)。
- 詳しい手順・有効にする日の順・戻すだけの権限の扱いは [docs/ops/hub-deploy.md](../docs/ops/hub-deploy.md)。

- **トークン**: 運用者の手元の秘密の置き場 (リポジトリ外・600・運用者だけが読める) に置く。**値はリポジトリ・ログ・報告・スクショに出さない**。
- **渡し方**: 環境変数 `CLOUDFLARE_API_TOKEN` (上の置き場から読む) と `CLOUDFLARE_ACCOUNT_ID` (toml の `account_id`) で wrangler に渡す。**運用者 (kuroko) の専用の HOME で実行し、人間用の wrangler のログイン設定は参照も更新もしない**。`PATH` に node が無い環境では node の bin を PATH 先頭に入れる。Bash に `$` を含むコマンドを渡せない場合は node スクリプト (child_process) 経由で渡す。
- **型 (この順)**: ① `wrangler secret list -c wrangler.hub.toml` で `TOMBSTONE_SALT` の有無を確認 (**既設なら上書きしない**) ・本番 KV の件数を **読むだけ**で数える (手順書 `ハブ退会修正_本番反映手順` §3。キー文字列・メールは出力しない) → ② `node scripts/hub/deploy.mjs --target all --issue <番号> --d1-applied <当てた最後の migrations> --out <記録>` を空回しして、今動いている版 (戻し先)・本番と HEAD の差を見る → ③ 同じ命令に `--execute` を付けて出す (hub → bookshelf-cdn の順・hub が失敗したら cdn へ進まない・同じ中身の Worker は出さない・出した後に sha256 の照合と curl 4 点 (不正 idToken の `POST /session`=401・キー無し `GET /usage`=401・`GET /community/sites`=200・`bookshelf.asayake.org/hahero/`=200) を台本が行う。`ishanten` には触らない) → ④ 実機再検証 (Phase C step 7 の退会)。
- **rollback**: `node scripts/hub/rollback.mjs --target hub|cdn --reason <理由>` (空回しで戻し先を表示・`--execute` で戻す)。戻し先は「直前に本番だった版」(deployments list の末尾から2番目) に固定で、版 ID は渡せない。`wrangler secret put` も新しいバージョン (Source: Secret Change) を作る＝直前の版が secret 込みの版になる事がある (secret を入れた直後に戻すと secret だけが外れる) ので、戻す前に空回しで戻し先を見る。⚠️ **新版で退会 (墓標化) が走った後に旧版へ戻すと、旧コードは墓標に対して 409 を返し続ける**＝退会後の rollback は ② に判断を返す。
- **実績の行は #864 から足さない**: 出した記録は Cloudflare の版の Message (イシュー番号と commit) に残る (`wrangler deployments list` で読める)。下の行は #864 より前の記録として残す。
- **実績 (#210・2026-09-25)**: hub `0da945c5-ab86-4111-9ad5-f904043a09d7`・bookshelf-cdn `99a0805b-0cef-40e6-be65-5ee0498578ed` (どちらも HEAD=ee88451)。直前版は hub `02481685-d717-4bf9-a55a-ac71177c5ef9`・bookshelf-cdn `f9a8f011-23a8-4d34-a05d-6469d3c67d36`。
- **実績 (#213・2026-09-25・OGP 画像 `og.png` の base64 公開経路)**: hub `c29766d0-0fc5-4938-9974-6a224983ffbf` (HEAD=e08772c・**hub のみ deploy。bookshelf-cdn は未変更**)。直前版は hub `0da945c5-ab86-4111-9ad5-f904043a09d7` (#210 の版)。rollback は `wrangler rollback 0da945c5-ab86-4111-9ad5-f904043a09d7 -c wrangler.hub.toml -m <理由>`。⚠️ worker だけ戻すとアプリ (main) が送る base64 PNG を旧 worker が文字列として計量し公開が壊れる＝戻す時は main の revert/公開停止とセットにする。疎通確認は本番で `POST /publish` を 従来の文字列のみ / base64 PNG / `.png` 以外への base64 (400) / PNG でないバイト列 (400) の 4 通りで確認済み (quota は復号後バイト長で計量: 本番 `usedBytes` 121040 = 記事 HTML 8769 + トップ 6896 + og.png 105375 の一致を実測)。
- **実績 (#220・2026-09-26・索引屋 = 索引登録/削除連動/通報・ADR-099)**: hub `ae537d89-aca0-4375-9616-02d455d4d547` (HEAD=96bacb4・**hub のみ deploy。bookshelf-cdn は未変更**)。順序は ①`d1 export` を bookshelf/tmp へ退避 (`asayake-community-before-2026-09-25.sql`・gitignore 済み) → ②D1 マイグレーション `0001_index_articles.sql` を適用 (適用前 = sites 0 件・reports 1 件・旧列のみ。0002 は sites の `public_id=''` が 0 件のため不要) → ③専用 Discord webhook を #📚bookshelf に作成しテスト投稿 1 回 (届くことを確認) → ④`secret put REPORT_WEBHOOK_URL` (これで **Worker の版が 1 つ増える**: `cfa76361-38de-4a2e-8d91-28e7386c0293` = 旧コード＋secret 込みの中間版) → ⑤hub deploy → ⑥curl → ⑦bookshelf を push。直前版は hub `c29766d0-0fc5-4938-9974-6a224983ffbf` (#213 の版・secret 無し)。rollback は `wrangler rollback c29766d0-0fc5-4938-9974-6a224983ffbf -c wrangler.hub.toml -m <理由>` (通知を残したいなら secret 込みの `cfa76361-…`)。**D1 は追加型なので旧 Worker のまま動く** (マイグレーション後・deploy 前に旧コードの `GET /community/sites`=200 を確認済み)。ただし deploy 後に退会 (墓標化) が走った後の rollback は旧コードが墓標に 409 を返すため自分で戻さず判断する。
- **実績 (#584・2026-11-14・端末エラーの受け口 /client-error・一覧に出さない印 unlisted)**: hub `92039c90-0e42-42f0-9e2c-5377ed653b74`・bookshelf-cdn `3edb7418-c8dd-40b8-9888-cb4f6c0fbcbe` (どちらも HEAD=7766e12)。直前版は hub `8c2c255f-d9aa-4c10-8935-837672c16ec9` (10-28)・cdn `7b03c705-8a4f-4bfd-bed9-806395dfc7d0` (11-01)。順序は ①D1 の Time Travel の目印を控える (export はしない＝利用者のデータを PC に置かない) → `migrations/0004_client_errors.sql` を適用 (表 1 つ追加・0 行) → ②hub → cdn の順に deploy → 確認 5 点 (`POST /session`=401・`GET /usage`=401・`/hahero/`=200・`POST /client-error` に壊れた本文=400・`/sitemap.xml`=200) → ③KV `uname:kurokotest` に `unlisted:true`。台本は運用者の手元 (リポジトリ外) に在る (既定は空回し・`--execute` で実行・ログも運用者の手元に残る)。一緒に出た別件は通報ページの予約名 (`reserved-usernames.js` +4 −1)。**`/sitemap.xml` は確認で読むとその中身が配信のキャッシュ (エッジ) に最長 1 時間 (max-age 3600) 残る**＝印や公開の変化は sitemap には最長 1 時間遅れて出る。(当時 max-age 14400 と見えたのは、zone の Browser Cache TTL が Cache API の写しの頭を書き換えたブラウザ向けの値で、エッジの寿命ではなかった。#882 で写しの頭も 3600 に付け直した)
- **実績 (#600・2026-11-14・一括書き込み /data/batch の並列化・使用量の書き込みを1回に・ctx.waitUntil で書き切る)**: hub `43cb2663-9b96-4031-a5dc-396b5eb90bc9` (HEAD=fa90108 = origin/main 7368e1b＋修正。main へは rebase 後の 5858b6d として入った (記録は 3a81087・?v= の上げ直しは af7933e)。ハブのコードは同じ (差分0行)。**hub のみ deploy。bookshelf-cdn は未変更**)。直前版は hub `92039c90-0e42-42f0-9e2c-5377ed653b74` (#584 の版)。deploy 前に「7766e12 (#584 の版の元) とのハブのコードの差分0行」と「有効な版=92039c90」を確かめた。経緯: 05:18:33 JST に deploy → 計測中に「同じ ifMatch の同時2件で両方200」が出たため止める条件どおり 05:20:45 に 92039c90 へ rollback → 原因は計測の組み方 (R2 の ETag は中身のハッシュ＝今と同じ中身の書き直しは ETag を変えないので、もう片方の ifMatch も成り立つ。旧版 92039c90 でも同じく両方200を実測) と分かり、②承認で 05:27:40 に `wrangler rollback 43cb2663…` で戻し直した。確認5点 (/session=401・/usage=401・/hahero/=200・/client-error=400・sitemap=200) OK・deploy 後の 5xx 0件・canceled 0件。実測 (ハブ側の中央値): 7件 19.5→3.57秒・20件 54.6→7.32秒 (`scripts/verify/600-results.md`)。rollback は `wrangler rollback 92039c90-0e42-42f0-9e2c-5377ed653b74 -c wrangler.hub.toml -m <理由>` (データ形式は変えていないので、戻してもアプリはそのまま動く。遅さが戻るだけ)。**同時2件の確かめは「両方とも今の中身と違う中身」で流す** (片方が今と同じ中身なら両方200は正しい挙動)。
- **実績 (#612・2026-11-14・一括書き込み /data/batch の成功応答で、書いた後の ETag `{etags:{パス:ETag}}` を返す・ADR-163)**: hub `22d0417c-83eb-4b61-bbbd-b03e6259a0ec` (15:36:35 JST・HEAD=712a5af の作業ツリー・**hub のみ deploy。bookshelf-cdn は未変更**)。直前版は hub `43cb2663-9b96-4031-a5dc-396b5eb90bc9` (#600 の版)。deploy 前に「有効な版=43cb2663 (100%)」と「5858b6d (#600 の版の元) とのハブのコードの差分が #612 の分だけ (`cf-worker/asayake-hub.js` の12行。ほかは HUB-SETUP.md の記録のみ)」を確かめた。確認5点 (/session=401・/usage=401・/hahero/=200・/client-error=400・sitemap=200) OK。変えたのは成功応答の本文だけ (状態コード・失敗の応答・並列化・使用量は同じ) で、古いアプリは本文を読まない。rollback は `wrangler rollback 43cb2663-9b96-4031-a5dc-396b5eb90bc9 -c wrangler.hub.toml -m <理由>` (戻しても新しいアプリは動く。応答に ETag が無い時は、今までどおり覚えた ETag を捨てて次の保存の前に HEAD で取り直す)。
- **実績 (#808・2026-11-30・公開ハブの検索欄 ?q=・札の書き手・プロフィールの帯 profiles 表)**: hub `043fe1e6-5bfb-46f3-9bb3-3104bb4594db` (06:25:09 JST)・bookshelf-cdn `9fb9e3d1-6a24-4090-aecc-027a489f1d74`。直前版は hub `22d0417c-83eb-4b61-bbbd-b03e6259a0ec`・cdn `ae515fab-d072-431e-b745-efe42a274c49`。D1 に 0005_profiles.sql を先に適用。push は 5765b359。**この行は #813 が #808 の結果 (DB の result) から写した** (#808 が書き忘れたため・②指示)。
- **実績 (#813・2026-11-30・まとめ保存 POST /data/batch にも容量の上限の検査 assertBatchQuota・超える回は 413 で1件も書かない・ADR-189)**: **#813 は deploy していない**。#813 の変更 (e7e89017 まで) の上に #814 が載り、#814 の hub `c9842735-1f72-4e2e-a389-9eb860e637a9` (07:19:03 JST) で一緒に本番へ出た (本番の asayake-hub.js が origin/main 8d549915 の dry-run と sha256 一致・`assertBatchQuota` を含む・`scripts/verify/813-cf-compare.mjs`)。#813 の HEAD から deploy すると #814 を外すので出していない。確かめ: curl 3点 (/session=401・/usage=401・/hahero/=200) OK・kurokotest の `_probe813/` でまとめ保存の往復 (新規2件→ifMatch の上書き→delete) が 200/200/200・ETag が返る・usedBytes が作る前の値に戻る (`scripts/verify/813-probe-prod.mjs`)。413 そのものは本番で出していない (単体テストが根拠)。古いアプリはまとめ保存の 413 を通信の失敗として扱うが、アプリ (e7e89017) は先に push 済み。戻すなら #814 の直前版 `043fe1e6-5bfb-46f3-9bb3-3104bb4594db` (ただし #814 も一緒に戻る＝戻す前に②へ)。
- **実績 (#816・2026-12-01・自分のページだけの反映 (deleteMissing:false) では置いたアイコンの古い版を消さない・通報の通知の題「利用者のページ」)**: hub `f2c4ee09-778d-4d55-a28d-47fcf4af04c7` (09:18:32 JST・HEAD=76d6c9b7 = push した origin/main・作業ツリー clean・**hub のみ deploy。bookshelf-cdn は未変更**)。直前版は hub `c9842735-1f72-4e2e-a389-9eb860e637a9` (#814 の版・元 8d549915。そこからの cf-worker の差分は #816 の分だけ)。確認 = `POST /session`=401・`GET /community/sites`=200・`GET /usage`=401。rollback は `wrangler rollback c9842735-1f72-4e2e-a389-9eb860e637a9 -c wrangler.hub.toml -m <理由>` (データ形式は同じ。戻すと頁だけの反映でアイコンを替えた時に古い版が消え、記事の頁の絵が次の記事の公開まで切れる)。**report-page.js の文言 (「利用者のページ」「元のページへ戻る」) は bookshelf-cdn が配る＝cdn を次に deploy するまで本番は「頁」のまま**。
- **実績 (#699・2026-11-22・公開ページの本のリンク /go を bookshelf-cdn がハブの /go へ 302 で送る・ADR-178)**: bookshelf-cdn `ae515fab-d072-431e-b745-efe42a274c49` (05:39:11 JST・HEAD=c0e99c2 = push した origin/main・**bookshelf-cdn のみ deploy。hub は未変更**)。直前版は bookshelf-cdn `3edb7418-c8dd-40b8-9888-cb4f6c0fbcbe` (#584 の版)。deploy 前に「本番の中身 = origin/main の dry-run (sha256 一致)・差は /go の分岐だけ」と「今動いている版 = 3edb7418」を確かめた (`scripts/verify/699-cf-compare.mjs`・`699-cf-deploy.mjs`)。deploy 後は本番 = HEAD の dry-run で一致。確認 = `/go/<siteId>/<asin>` が 302 で hub の `/go` へ・記事・トップ・/top・/report・robots・sitemap の 200 と記事の ETag は前と同じ・形が違う `/go` と無い username は 404 のまま (`699-prod-codes.mjs`)。rollback は `wrangler rollback 3edb7418-c8dd-40b8-9888-cb4f6c0fbcbe -c wrangler.bookshelf.toml -m <理由>` (戻すと記事の本のリンクがまた 404 になる)。

### B-3. DNS (自動)
`wrangler.hub.toml` の route は `custom_domain = true` なので、**`wrangler deploy` が `hub.asayake.org` の DNS レコードと TLS 証明書を自動作成**する。手動の DNS 追加は不要 (証明書発行に数分かかることがある)。

---

## Phase C. 検証 (security-critical — 必ず実機で) ＝ B-3「実機検証」の手順書

> Worker 再デプロイ後、**hub の機能を本番投入する前に必ずここを通す**。Google ログインは自動化できないので手動。
> アプリ (`asayake.org/bookshelf`。旧 `hahero-asayake.github.io/bookshelf` は 301 で移行済み) を開き、設定→同期/アカウントから操作する。
> 2026-09-24 に kuroko アカウントで本番の実機検証を実施済み (イシュー#199)。結果と既知の課題は運用者の手元の非公開の記録に在る。

1. **配信**: R2 に `sites/test/index.html` を置き、`https://<HUB_DOMAIN>/public/test/` が表示。レスポンスに **CSP (`script-src` 無し＝`default-src 'none'`)**・`Set-Cookie` 無しを確認。
2. **認証**: Google サインイン → ID トークンを `POST /session` → `{key, siteId, publicBase}`。改ざん/別 aud は **401**。
   - 既知の不整合 (2026-09-24 実測): 3 分割だが中身が JSON でない `aaa.bbb.ccc` は **500** (`verifyGoogleIdToken` の JSON.parse が未捕捉)。ドット無し・別 aud・署名偽造は 401。
   - ※ 事前に **Google Cloud Console の OAuth クライアント (Web)** の「承認済み JavaScript 生成元」にアプリ配信元 (`https://hahero-asayake.github.io`、移行後は `https://asayake.org`) が登録済みであること。未登録だと GIS ボタンが出ても認証が通らない。OAuth 同意画面にプライバシー URL (`…/bookshelf/legal/privacy.html`) も登録。
3. **私的 API**: 返ったキーで
   - `PUT /data/private/library.json` → `ETag` → 古い If-Match で再 PUT は **412**。
   - 別キーで他人の `/data/` が読めないこと。`?list=1` / `DELETE` / `POST /data/batch` 往復。quota 超過で **413**。
4. **パストラバーサル**: `..` 入り path が **400**。
5. **公開**: `POST /publish` (キー付) → `sites/<siteId>/` に書かれ `/public/<siteId>/` で見える。削除同期 (`deleteMissing`) で消える。
   - **記事ごとの取り消し (#896)**: body の `deletes: ["<publicId>", …]` で、名指しした記事の `<publicId>/` の下 (index.html・og.png) と D1 の索引の行 (紐づく通報・スター・コメント・集計も) だけを消す。publicId の形 (英数字10字) でない物・サイト直下 (index.html・profile.json・アイコン) は **400**。同じ記事を置きながら消すのも **400**。
   - **書いた人の部品 `profile.json` (#896)**: サイト直下に1つ。`{ version, name, avatarV, parts: { byline, authorBox } }` (parts は端末が `js/public-profile.js` で作った HTML)。配信 (bookshelf-cdn と旧道 `/public/`) が記事のページ (`<publicId>/index.html`) を配る時に、書き手の行・この記事を書いた人の箱・`og:site_name`・`<title>` の名前・©の行・JSON-LD の author を部品の物に差し替える (`cf-worker/author-part.js`)。記事のページの ETag は `W/"<記事の版>.<部品の版>"`。一覧の index.html・og.png・アイコンには通さない。形の合わないページ・部品の無いサイトは素通し。プロフィールが隠されている間に置いた部品と、運営が隠した時の部品には `hidden: true` が付き、自己紹介とアイコンが出なくなる (戻しても付けたまま＝利用者の次の反映で外れる)。
   - **置く順 (#896)**: アイコン → 記事 → サイト直下 (一覧) → `profile.json`。途中で落ちても置けた物が指すアイコンは在る。部品と一緒に新しいアイコンを置く時は、今回の版と1つ前の版 (今の `profile.json` が指す版) を残し、それより古い版を消す。
   - **`GET /publish/file?path=<相対>` (#896)**: ログイン必須。自分の `sites/<siteId>/` の下の文字のファイル (.html/.json/.txt/.xml) だけを `no-store` で返す (画像は 400・無い物は 404)。端末が「公開した版の控え」を初めて作る時に、今公開中の一覧を読むのに使う。
6. **アフィリンク /go (ADR-034追補・ADR-178)**: 公開ページの Amazon リンクは `/go/<siteId>/<asin>` (先頭が `/` の相対パス) で、配信元のオリジンで解決される。新URLの記事 (`bookshelf.asayake.org/<username>/…`) では `curl -sI https://bookshelf.asayake.org/go/<siteId>/<asin>` が **302** で `https://<HUB_DOMAIN>/go/<siteId>/<asin>` を指し、そこが **302** で Amazon を指すこと (旧URLの記事は hub の `/go` に直接届く)。リダイレクトは追わず Location で確かめる (Amazon へ要求を出さない)。まとめて見るのは `node scripts/verify/699-prod-codes.mjs <出力>`。
   - **Free** のとき → `?tag=<OPERATOR_AFFILIATE_TAG>` 付き (vars の値) に飛ぶ。
   - **Plus** のとき → 公開時に送った本人タグ付きに飛ぶ。
   - **Plus→Free 降格 (Phase E で解約)** 後、**再公開せずに**同じ `/go` を開くと運営タグに切替わっている (= キャッシュ無効 `no-store` の効果)。`..`/不正 ASIN は **400**。
7. **退会 `DELETE /account`**: アカウント削除 → `data/<uid>/`・`sites/<siteId>/`・KV (`uid:`/そのアカウントの**全** `key:`/`ukey:`/`email:`/`report:`/`site:`) が消える。削除後 `/public/<siteId>/` が **404**、**同じアカウントの別キーも含めて全キーが 401**。`uname:<username>` は消さず**墓標** (`{tombstone:true, owner:<ハッシュ>}`) に置換される＝bookshelf.asayake.org では **404**、他人は同名を取れず (409)、退会した本人が再登録すれば取り戻せる (ADR-097)。
   - ✅ 2026-09-24 に #199 の実機検証で見つかった欠陥 (退会に使ったキー 1 本しか失効しない／`uname:`・`email:` が残り再登録で `/usage` の username が null／不正トークンで 500) を **#204 でコード修正** (単体テスト＋`wrangler dev --local` で確認)。**2026-09-25 (#210) に本番反映 (hub と bookshelf-cdn の両方) と実機再検証まで完了して C-7 通過** (別キーの `PUT /data`・`/usage` が 401・退会後の username が 404・再登録で同名を取り戻し `/usage` に入る・旧キーは 401 のまま・不正 idToken が 401。未確認の 1 点＝別の Google アカウントでは墓標の名前を取れない (409) はアカウントが無く実機未確認・単体テストで担保)。再検証の手順: 2 回ログインしてキーを 2 本作る → 片方で退会 → もう片方の `PUT /data/x.txt` が **401** → 再ログインして同名 username を `POST /username` で取り直し `/usage` に username が入る → `POST /session` に `{"idToken":"aaa.bbb.ccc"}` で **401** (500 でない)。
   - 索引導入前に発行されたキーの `key:` レコードは退会後も KV に残る (認証は①アカウント存在②作成世代で無効化される)。デプロイ前に「退会→再登録」済みのアカウントは旧キーを判別できないので、デプロイ後に一度退会→再登録して世代を切る。
   - 公開ページは Cache API (`max-age=60`) 越しのため、退会・停止の反映は最大 60 秒遅れる。

> ここが通って初めて UI 統合 (5 つ目の同期方式・公開先「共有」) と課金 (Phase E) を本番投入する。

---

## Phase D. 公開準備 (運営として必須)

1. **ToS / プライバシーポリシー** (平文で私的個人データを預かる = hahero が管理者)。削除・エクスポート要求の窓口、通報導線。
2. **バックアップ** (2026-09-28 に方針転換・実装済み・方針と復元手順は Phase G-5。`legal/privacy.html` の保存期間の文言も G-5 の実装に合わせて修正済み)。
3. **通報→停止**: KV `report:<siteId>` に JSON `{"status":"suspended"}` を置くと `/public/<siteId>/` が 451（コードは `rep.status === 'suspended'` で判定＝素の文字列 `suspended` では効かない）。具体コマンドは Phase G。

---

## Phase E. 課金 (Stripe Managed Payments, ADR-035 / ADR-037) — Plus プラン

> アプリ側の課金導線・Worker エンドポイント (`/billing/checkout` `/billing/portal` `/billing/webhook`)・プラン反映ロジックは**実装済**。
> ここは **Stripe 口座・商品・キー設定**だけ。未設定の間は課金系が **503** を返し、他機能には影響しない。
>
> **Managed Payments (ADR-037)**: Checkout に `managed_payments[enabled]=true` を送り、Stripe を **Merchant of Record** にする。
> 売上税/VAT の計算・徴収・納付は **Stripe が代行**する (= hahero 自身が各国の税登録・申告をしなくてよい)。
> **プレビュー機能**につき、Checkout・商品作成・Webhook はいずれも **`Stripe-Version: 2026-02-25.preview` 以上**で叩く。
> 手数料は標準 (2.9%+$0.30) に税処理ぶんが上乗せされる → 価格設定はこれ込みで判断する。

### E-1. Stripe アカウント + 商品/価格 (tax_code 付き)
1. Stripe アカウント作成 (https://dashboard.stripe.com)。最初は **テストモード**で通す。`STRIPE_SECRET_KEY` を環境変数に入れておく (`sk_test_…`)。
2. 課金資格 (本人確認/口座) を済ませ、**Managed Payments** が使える状態にする (プレビュー枠の有効化が要る場合は Stripe に依頼)。
3. **商品 (tax_code 付き) と Price 2 本を API で作成** (Dashboard はプレビューの税コードを出さないことがあるため curl が確実):
   ```bash
   # 1) 商品を作成。tax_code はデジタル/SaaS 用 (適格要件は Stripe の Tax codes 一覧で確認)。📝 返り値の id (prod_…) を控える
   curl https://api.stripe.com/v1/products \
     -u "$STRIPE_SECRET_KEY:" \
     -H "Stripe-Version: 2026-02-25.preview" \
     -d name="AsayakeBookshelf Plus" \
     -d description="公開ストレージ 3GB ＋ アフィリエイト収益を自分のタグで受け取る" \
     -d tax_code="txcd_10103100"

   # 2) 月額 Price ($2/月 = 200)。📝 price_… → STRIPE_PRICE_MONTHLY
   curl https://api.stripe.com/v1/prices \
     -u "$STRIPE_SECRET_KEY:" \
     -H "Stripe-Version: 2026-02-25.preview" \
     -d product="prod_xxx" -d unit_amount=200 -d currency=usd -d "recurring[interval]=month"

   # 3) 年額 Price ($5/年 = 500。月額の約2か月ぶんへ大幅割引=年額に寄せる)。📝 price_… → STRIPE_PRICE_YEARLY
   curl https://api.stripe.com/v1/prices \
     -u "$STRIPE_SECRET_KEY:" \
     -H "Stripe-Version: 2026-02-25.preview" \
     -d product="prod_xxx" -d unit_amount=500 -d currency=usd -d "recurring[interval]=year"
   ```
4. **Customer Portal** を有効化 (Settings → Billing → Customer portal)。`/billing/portal` がこれを開く。次を ON にする (アプリ側 UI が「プラン変更・支払い・解約」をここに委ねるため):
   - **支払い方法の更新**
   - **サブスクリプションのキャンセル** (期間末で解約。即時解約でなく period end 推奨 → アプリが「◯◯まで利用可能」を表示)
   - **プランの変更 (switch plans)** → 対象 product に **月額・年額の両 price を登録**。これで顧客が Portal で月↔年を切替できる (アプリは現在の周期を表示するだけ)。

### E-2. Webhook エンドポイント (Checkout と同じプレビュー版で)
1. Developers → **Webhooks → Add endpoint**: URL = `https://hub.asayake.org/billing/webhook`。
2. **API version = `2026-02-25.preview`** を選ぶ (Checkout と同版。イベント形を揃え、Managed Payments の `checkout.session.completed` を確実に受ける)。
3. 送信イベント: **`checkout.session.completed`** / **`customer.subscription.deleted`** / **`customer.subscription.updated`**。
4. 📝 **Signing secret** (`whsec_…`) を控える → `STRIPE_WEBHOOK_SECRET`。

### E-3. キー/価格を Worker に設定 → 再デプロイ
```bash
cd cf-worker
# vars (wrangler.hub.toml): STRIPE_PRICE_* を E-1 の price_… に、STRIPE_API_VERSION は 2026-02-25.preview のまま
wrangler secret put STRIPE_SECRET_KEY      -c wrangler.hub.toml   # sk_test_… → 本番は sk_live_…
wrangler secret put STRIPE_WEBHOOK_SECRET  -c wrangler.hub.toml   # whsec_…
wrangler deploy -c wrangler.hub.toml
```

### E-4. 実機検証 (テストモード)
1. アプリ→設定→アカウントでログイン (Free) → **「月額で Plus にする」** → Stripe Checkout。
2. **請求先住所を変えて** 税額の出方を見る (Managed Payments が地域別に計算)。テストカード `4242 4242 4242 4242` で決済 → 戻ると `?billing=success` → 数秒後に使用量バーが **Plus / 3GB** に。
3. Webhook ログ (Stripe Dashboard) が 200。KV `plan:<uid>.plan=plus`・`stripe:<customer>=<uid>` を確認。
4. **「支払い・解約の管理」** → Portal で解約 → `customer.subscription.deleted` → KV が `plan=free`・quota 100MB に戻る。Phase C-6 の **/go 降格切替**もここで確認。
5. 通れば **本番キー** (`sk_live_…`・本番 webhook secret) に差し替えて再デプロイ。

> 決済の実体は Stripe ホスト画面。アプリ/Worker はカード情報を一切持たない (PCI 範囲を Stripe に寄せる)。税も Stripe (MoR) が処理する。

### E-5. 本番 (live) への移行
> **test と live は商品・price・webhook・キーがすべて別物**。live モードで E-1〜E-4 をもう一周する。先に E-4 をテストモードで一度通しておくこと (未検証のまま live にしない)。

1. Stripe ダッシュボード左上のトグルを **本番モード** に切替。**アカウントを有効化** (事業者情報・銀行口座・本人確認)。
2. **Managed Payments が live で使えるか確認** (プレビュー機能のため枠が要る場合あり)。使えなければ ADR-037 の revert (Checkout の `managed_payments[enabled]` と版固定を外す) で標準 Checkout に即戻せる。
3. **live で商品 (tax_code) + price 2 本を作成** (E-1 の curl を、`$STRIPE_SECRET_KEY` に **`sk_live_…`** を入れて実行。または Dashboard)。📝 **live の `price_…` を 2 つ控える**。
4. **live の Webhook を作成** (E-2 と同手順・`api_version=2026-02-25.preview`・同 3 イベント)。📝 **live の `whsec_…`** を控える。
5. `wrangler.hub.toml` の `STRIPE_PRICE_MONTHLY`/`STRIPE_PRICE_YEARLY` を **live の price_… に差替** (test ID のままだと live キーで決済が落ちる)。
6. secret を live に差替えて再デプロイ:
   ```bash
   cd cf-worker
   wrangler secret put STRIPE_SECRET_KEY      -c wrangler.hub.toml   # sk_live_…
   wrangler secret put STRIPE_WEBHOOK_SECRET  -c wrangler.hub.toml   # live の whsec_…
   wrangler deploy -c wrangler.hub.toml
   ```
7. **Customer Portal を live モードでも設定** (E-1 step 4 と同じ。プラン切替・期間末解約)。
8. 実カードで**少額スモークテスト** → 即解約/返金で確認。Webhook ログ 200・KV の `plan:` 反映を確認。

> ⚠️ live は実際にお金が動く。価格 (月$2/年$5) と税 (MoR=Stripe 処理) を最終確認してから公開導線を出すこと。

#### test→live の stale Stripe ID 対策 (ADR-039)
test モードで一度でも Plus 化 (または Checkout) した uid は、KV `plan:<uid>` に **test の `cus_…`/`sub_…` が残る** (test/live で ID プレフィクスが共通)。これを live API に渡すと `502 No such customer` になる。対策は実装済み:
- **自己修復**: `handleCheckout` は `No such customer` を検知すると customer を外して作り直し、stale を掃除する → 被害ユーザは「もう一度アップグレード」を押すだけで直る。`handleBillingPortal` も掃除して 400 に縮退。
- **管理者リセット**: 管理者は アプリの管理者パネル「**課金リンクをリセット**」、または `POST /admin/plan {email, resetBilling:true}` で対象を純 KV で free に戻し Stripe リンクを外せる (stale でも必ず成功)。
- **一括**: 移行直後に `plan:*` を棚卸しし `stripeCustomerId`/`stripeSubscriptionId` を剥がす + `stripe:*` 逆引きを削除する wrangler kv 一括処理を流すと最も確実。
- **デプロイ後の確認 (必須ゲート)**: live の最初の失敗時に実際の **error.code / param / message** を 1 度採取し、`isStripeMissing` の `resource_missing` 判定・正規表現と一致するか確認 (プレビュー版が code を返すか)。文言が違えば正規表現を調整。

### E-5b. 退会済み username 墓標の塩 (ADR-097, **本番デプロイ前に必須**)
退会したアカウントの `uname:` は、退会者の識別子 (Google sub) を残さないよう `HMAC-SHA-256(uid)` のハッシュを持つ墓標になる。その塩を secret で与える。**塩が無い (公開値の `GOOGLE_CLIENT_ID` で代替される) と、既知の Google sub からハッシュを再計算でき、墓標と突き合わせて退会者を特定できてしまう**ため、deploy 前に必ず設定する。
```bash
cd cf-worker
wrangler secret put TOMBSTONE_SALT -c wrangler.hub.toml   # 推測されにくいランダム文字列 (例 openssl rand -hex 32)
wrangler deploy -c wrangler.hub.toml
```
- コード上は未設定でも動く (塩は `GOOGLE_CLIENT_ID`、それも無ければ固定文字列で代替・退会時に `console.warn` の警告ログが出る＝`wrangler tail` で見える (#208)。墓標化は続行) が、それは開発・テスト用の挙動。本番では設定済みであることを deploy 前に確認する (`wrangler secret list -c wrangler.hub.toml` に `TOMBSTONE_SALT` が出ること)。**本番は 2026-09-25 に設定済み** (kuroko が乱数を生成して `secret put` の stdin へ直接流した＝値はどこにも残していない)。
- ⚠️ **一度設定したら変えない**: 変更すると既存の墓標は本人でも取り戻せなくなる (ハッシュが一致しなくなる)。toml には書かない。
- **2026-09-26 (#226) に作り直した**: 墓標は kuroko の検証アカウント (kurokotest) の 1 件だけだったため実害なし (その墓標は取り戻せなくなった)。
- **控えの在りか**: Cloudflare の中のバックアップ (G-5) の各世代の `secrets.json` に入っている (Cron が毎日 `env.TOMBSTONE_SALT` を読んで書く)。secret を失ったら、最新世代の `secrets.json` の値を `secret put` し直す (G-5 の「secret の再設定」の表)。2026-12-06 に最新世代に `secrets.json` が在ることを確かめた (中身は開いていない)。
- 旧方式 (#226) の「gpg で暗号化した手元の控え＋毎日の暗号化バックアップに同梱」は、2026-09-28 の方式転換 (G-5) で廃止した。今は使っていない。

### E-6. 管理者プラン切替 (ADR-038, 任意)
運営/招待アカウントを Stripe 非経由で 無料↔Plus に切替えたいとき設定する。
```bash
cd cf-worker
wrangler secret put ADMIN_EMAILS -c wrangler.hub.toml   # カンマ区切りの管理者メール (例 自分のメール)
wrangler deploy -c wrangler.hub.toml
```
- 設定後、その管理者でアプリにログインすると 設定→アカウントに「**管理者: プラン手動切替**」パネルが出る。対象メール (相手が一度ログイン済みであること) を入れて「Plus にする/無料にする」。
- 付与した Plus (`adminGrant`) は Stripe の解約イベントでは剥がれない (comp 用)。解除は同パネルで「無料にする」。
- ⚠️ `ADMIN_EMAILS` 漏洩=任意アカウントを Plus にできる。secret 厳守 (toml に書かない)。未設定なら `/admin/plan` は 403。

## Phase F. プラグインマーケット (ADR-040 Phase1, 任意・後でよい)
公式カタログ (一覧 + ワンタップ導入) を有効にする。コードは既存 Worker に同梱済みなので **再デプロイのみ**。新しい binding/secret は不要 (既存 `KV` / `ADMIN_EMAILS` を流用)。

1. **再デプロイ**: `wrangler deploy -c wrangler.hub.toml` (`GET /plugins`・`POST /admin/plugins` が有効化)。
2. **seed の SHA を確定**: `cf-worker/market-seed.json` の `"sha"` を、公開する **bookshelf main の最新コミット SHA** に置換 (SHAピン=検証コード=配布コード)。
3. **管理者キーを控える**: 管理者メール (`ADMIN_EMAILS`) でアプリにログイン → DevTools の `localStorage['bookshelf_sync']` の `hub.key` (`hk_…`)。
4. **登録** (各 plugin に共通の repoUrl/sha/author を付与して 12 回 POST):
   ```bash
   cd cf-worker
   export KEY=hk_xxxxx   # 手順3で控えた管理者キー (下の node は process.env.KEY を参照するため export 必須。PowerShell は $env:KEY='hk_…')
   node -e '
     const s=require("./market-seed.json");
     (async()=>{ for(const p of s.plugins){
       const body={...p, repoUrl:s.repoUrl, sha:s.sha, author:s.author};
       const r=await fetch("https://hub.asayake.org/admin/plugins",{method:"POST",
         headers:{"Authorization":"Bearer "+process.env.KEY,"Content-Type":"application/json"},
         body:JSON.stringify(body)});
       console.log(p.id, r.status);
     }})();' 
   ```
5. **確認**: アプリ 設定→プラグイン→「マーケット」に一覧が出れば成功。「導入」で SHA ピン取得 → 同期先 `plugins/` に展開。
- capability の静的解析・第三者投稿・星/通報は Phase2-4 (未実装)。Phase1 は hahero 手動登録 = 公式カタログのみ。
- 更新時: プラグインを直したら main を push → seed の `sha` を新コミットに更新 → 手順4を再実行 (KV 上書き)。

---

## 控える値チェックリスト (B で使用)
- [ ] `HUB_DOMAIN` = `hub.asayake.org` (確定)
- [ ] KV namespace ID
- [ ] Google Client ID
- [ ] (確認) R2 `asayake-hub` / KV `asayake-hub-kv` / Universal SSL 発行済

> UI 統合 (`js/hub-auth.js` の `GOOGLE_CLIENT_ID`・`HUB_API_BASE`、設定導線) は Phase C 通過後。

---

## アプリ移行 (任意・後でよい) — `asayake.org/bookshelf` 化

hub (A–C) とは独立。github.io のままでも動くので**急がない**。やるなら:

1. **GitHub Pages のユーザサイトにカスタムドメイン**: `hahero-asayake.github.io` **repo** (ユーザサイト) の Settings → Pages → Custom domain = `asayake.org`。repo に `CNAME` ファイル (`asayake.org`) がコミットされる。
   → アカウント全体に波及: `hahero-asayake.github.io/bookshelf` → **`asayake.org/bookshelf`** (パス維持)。github.io は 301 で `asayake.org` にリダイレクト。
2. **DNS** (`asayake.org` ゾーン): apex の A レコードを **GitHub Pages の IP** (`185.199.108–111.153`) に。**GitHub に TLS を取らせるため DNS-only (グレー雲)** にする (proxied だと Pages の Let's Encrypt が詰まる)。`www` も CNAME → `hahero-asayake.github.io` (任意)。
3. **OAuth オリジンを追加** (アプリが `asayake.org` origin で動くため。消さず追加):
   - **hub** (Google OIDC): JS オリジンに `https://asayake.org`
   - **GitHub** (Device Flow): 変更不要 (origin 非依存)
4. **Worker `APP_ORIGIN`**: 既に `https://hahero-asayake.github.io,https://asayake.org` を許可済 (移行中も両対応)。
5. コード内の絶対参照 (publish-generator の footer リンク `https://hahero-asayake.github.io/bookshelf`、`storage.js` の `extensionImportOrigins`) は動くが旧ドメイン指す → 落ち着いたら `asayake.org/bookshelf` に更新 (任意)。

> hub だけ先に立てる場合、この節は飛ばしてよい。

---

## Phase G. 監視・停止運用 (WP-B6 / WP-A9)

公開後に「気づける」ための最低線と、通報を受けたときの停止手順。

### G-1. Workers Logs (observability)

- `wrangler.hub.toml` の `[observability] enabled = true` を deploy に同乗させる (WP-A1)。
- 確認: Cloudflare ダッシュボード → Workers & Pages → `asayake-hub` → **Observability** タブにリクエストログ/例外が流れていること。sampling はデフォルト 1.0 (全件)。

### G-2. 外形監視 (UptimeRobot・無料枠)

- **管理主体 = kuroko 用の Google アカウントの UptimeRobot** (資格情報は kuroko 側で保持・アドレスは公開しない)。2026-09-24 に 8/12 のハヘロ個人アカウントでの登録から kuroko アカウントへ登録し直した (イシュー#201)。ハヘロ側の旧アカウントには触っていない (旧URLを叩き続けても 301 で新URLへ行くため害は無い。消すかはハヘロ判断)。
- 監視 URL は **未認証で 200 が返る具体パス**に固定する: `https://bookshelf.asayake.org/hahero/` (H-5 の切替後の URL で作成済み)。
  ルート `/` や `/top` は使わない (ハンドラ無し / S7 まで 404)。
- モニタ: HTTP(s)・間隔 5 分 (無料枠)・名前 `bookshelf hub (hahero)`。
- 通知先: Discord **#📚bookshelf** (UptimeRobot の Discord 連携。専用に作った webhook を登録済み・webhook URL は公開しない)。
  UptimeRobot の「Test Notification」が送る `Monitor is DOWN … Connection Timeout` は**テスト送信の定型文**で実障害ではない。
- API キー: Main API key (読み書き) を 運用者の手元の秘密の置き場 (リポジトリ外・パーミッション 600) に保存。**値はリポジトリに書かない**。
  監視の追加・変更・一時停止は kuroko が UptimeRobot API v2 (`https://api.uptimerobot.com/v2/` の `getMonitors` / `newMonitor` / `editMonitor`) で行う (ダッシュボードの手作業は不要)。
- 検証済み (2026-09-24): status up・テスト通知が Discord に到達・保存キーの `getMonitors` で該当モニタが返る (§1-#7)。

### G-3. Stripe webhook 失敗通知

- Stripe ダッシュボード → 開発者 → Webhook → 対象エンドポイント → 失敗時のメール通知を ON。

### G-4. 通報→停止/解除 (Phase D-3 の具体コマンド)

値は JSON (`asayake-hub.js` は `rep.status === 'suspended'` で判定)。KV namespace id は `wrangler.hub.toml` の `d429572547b4434486d44ee0159f46ae`。

```powershell
# 停止 (451 化)
wrangler kv key put "report:<siteId>" '{"status":"suspended","reason":"<通報概要>","at":"<ISO日時>"}' --namespace-id d429572547b4434486d44ee0159f46ae --remote
# 確認: https://bookshelf.asayake.org/<username>/ が 451 (キャッシュヒット中・KV エッジキャッシュで最大 60〜120 秒遅れ)
#   ※ username 設定済みのサイトは https://hub.asayake.org/public/<siteId>/ が report 判定より前に 301 で bookshelf.asayake.org/<username>/ へ飛ぶ。
#     hub の URL は 451 にならない (301)。curl なら -L で最終 451 を確認する。
# 解除
wrangler kv key delete "report:<siteId>" --namespace-id d429572547b4434486d44ee0159f46ae --remote
```

- 検証・一時停止には **`--ttl <秒>` (最小 60) 付きの put** が便利 (自動失効するので解除し忘れない): `wrangler kv key put "report:<siteId>" '{"status":"suspended"}' --namespace-id d429572547b4434486d44ee0159f46ae --remote --ttl 480`
- 451 応答はキャッシュされない実装のため、解除は即時〜60 秒で反映。
- 退会 (`DELETE /account`) 時は `report:<siteId>` もコード側で削除される。
- **通報→停止は完全手動**: `POST /community/report` は D1 `reports` に 1 行積むだけで、KV `report:` は書かれず、運営への通知も自動停止も無い (通報を誰がいつ見て KV を書くかの運用は未定義)。D1 の通報行は、退会で消える (ADR-099・#220 以降: 本人が付けた通報と本人の記事への通報を `handleAccountDelete` が削除)。通報の審査は管理 API (`GET /admin/reports`・`POST /admin/articles/:id/hide|restore`・`POST /admin/reports/:id/dismiss`・`ADMIN_EMAILS` の管理者のみ) とアプリの設定→アカウント→「通報の審査」で行う (記事の実体は変えず索引から外すだけ)。通報の受付時は secret `REPORT_WEBHOOK_URL` (Discord webhook) へ通知する (未設定でも通報は記録される)。サイト全体の 451 停止は引き続き手動 (上記)。
- **wrangler の認証 (`wrangler login` の OAuth) は失効する**。2026-09-05 に失効を確認 (2026-09-24 時点)。**kuroko の API トークン (上の「デプロイ運用」) を使えば login は不要**で、KV への put/delete も `wrangler deploy` もこのトークンで行える。人間が手で行う場合だけ `wrangler login` をやり直すこと。

> 451 の実機確認は **2026-09-26 に実施済み** (イシュー#223・kuroko の検証用サイト・本番)。`--ttl 300` 付きで `report:<siteId>` に suspended を put → 記事ページは put の約 37 秒後・トップは約 91 秒後に **HTTP 451** (`text/plain`・本文 `This site has been suspended.`・`hub.asayake.org/public/<siteId>/` は 301→451) → **TTL 失効の約 11 秒後に自動で 200 復帰** (delete 不要) → 退会で公開 URL は 404。反映は URL ごとに Cache API (max-age=60) のエントリが別なので、ページごとに 451 になる時刻がずれる。451 の応答は英語 1 行のみ (日本語の説明・連絡先なし＝文言方針は決裁待ち)。

### G-5. バックアップ (KV / R2 / D1・外-11・イシュー#226→#235 で方針転換)

**方針 (2026-09-28 決定・ADR-100 追補)**: **Cloudflare の中だけで完結させる**。`asayake-hub` Worker に `scheduled` (Cron Trigger) を足し (実装は [backup.js](backup.js))、KV・R2・D1・`TOMBSTONE_SALT` を**同じ Cloudflare アカウント内の非公開バケット `asayake-hub-backup`** へ全量コピーする。個人 PC にもGitHub にも一切置かない。理由: 2026-09-26 11:34 のハヘロの指摘「ユーザーのデータを個人 PC に置くのは想定していなかった」。暗号化はしない (E0)。元データも同じ Cloudflare アカウントに平文で置かれているため、同一アカウント内の平文コピーで漏洩の面は増えないと判断 (②承認・2026-09-26)。費用は追加 0 円のまま。**「Cloudflare のアカウントごと失うと一緒に消える」ことは受け入れる** (決裁B)。

旧方式 (#226・個人 PC 経由＋GitHub の非公開リポジトリの専用ブランチ) は 2026-09-28 に廃止した。旧 timer/unit・個人 PC の世代ファイル・鍵ディレクトリは退避済み。GitHub 側の専用ブランチは削除済み (`main`・`HEAD` は無傷)。旧方式の台本は停止済み (ファイル先頭に注記・鍵ディレクトリが無いため実行しても動かない)。

| データ | 消えたら | Cloudflare 側の保護 | バックアップ |
|---|---|---|---|
| KV (`uid:` `plan:` `usage:` `site:` `email:` `key:` `uname:` `unames:` `ukey:` `stripe:` `report:` `plugin:`) | 全ユーザーが siteId・プラン・username・同期キーを失う。退会墓標 (`uname:` tombstone) が消えると退会済み username の取り戻し保護が崩れる。`report:` が消えると停止中の記事が復活する | なし | 全量 (`expiration`・`metadata` も保存)。`rl:`・`kindle:relay:` は TTL の一時値なので除外 (`kindle:relay:` は Kindle の中継の旧置き場・イシュー#983 で R2 の `kindle-relay/` へ移した) |
| R2 `data/<uid>/…` (私的同期データ・平文) / `sites/<siteId>/…` (公開サイト) | 私的データの喪失 (信頼毀損が最大)／公開ページが 404 (再公開で復元可) | なし (版管理なし) | 全量 (`httpMetadata`・`customMetadata` を保持。サイズ・etag を manifest に記録)。`kindle-relay/` (Kindle の中継の一時物・15 分で失効・日次の scheduled が古い物を消す) は写さない (manifest の `r2.excluded` に数だけ・イシュー#983) |
| D1 `asayake-community` (`sites` `reports` `stars` `comments` `stats`) | 索引・通報履歴・スター/コメント | **Time Travel** (分単位・実測で 30 日まで保持を確認・2026-09-26。Free 7 日/Paid 30 日の原文と整合的でこのアカウントは Paid の可能性が高いが確定ではない) | scheduled が作る `d1.sql` (スキーマ＋INSERT。空の DB へ `wrangler d1 execute --remote --file=d1.sql` で復元できる)。Time Travel が一次、export は期間超過・アカウント喪失への備え |
| Worker secret (`TOMBSTONE_SALT` 以外の 4 件) | 下の再設定手順 | 値は読み出せない | **値はバックアップしない** (secret 名の一覧は持たない・下表参照) |
| `TOMBSTONE_SALT` | 退会済み username の本人取り戻しができなくなる (影響は限定的) | 値は読み出せない | Worker が `env.TOMBSTONE_SALT` から読み、`secrets.json` に**平文で**バックアップバケットへ同梱する (S1・②承認・2026-09-26)。同じ束に KV の `email:` 等の平文も入るため、鍵で守る場合と比べて追加の実害は小さいと判断 |

**仕組み**
- 実装: `cf-worker/backup.js`。`asayake-hub.js` の `scheduled` ハンドラから呼ぶ (fetch の経路には触れない)。
- Cron: `wrangler.hub.toml` の `[triggers] crons = ["50 18 * * *"]` (UTC 18:50 = **JST 03:50**。D1 の読みで他のリクエストを長く止めない深夜帯)。
- バケット: `asayake-hub-backup` (APAC・非公開。r2.dev 無効・カスタムドメイン無し・`asayake-hub.js` の `fetch` からは触らない)。中身は `LATEST.json`・`gen/<JST日時>/{manifest.json, d1.sql, kv.json, r2/<元のキー>, secrets.json}`。
- 保存前ガード: KV・R2 の件数突合、R2 のサイズ・etag 突合に失敗したら例外を投げて世代を作らない (manifest を最後に書くため、manifest が無い世代は不完全)。1 起動の操作数が Free の内部サービス宛上限 (1,000) の手前 (既定 900) を超えそうなら何も書かずに中断する (`BACKUP_OPS_LIMIT` で調整可)。
- **世代**: 日付ごとの最新 1 世代を直近 7 日分＋日曜の最新 1 世代を直近 4 週分 (最長約 28 日・旧方式と同じ)。古い世代は**新世代の書き込みが成功した後にだけ** Worker が間引く (lifecycle rule は使わない＝失敗し続けた時に最後の良い世代まで消えるのを避ける)。件数が前回成功の 50% 未満に縮小した回は、間引かずに警告だけ通知する。
- **失敗通知**: 毎回 `LATEST.json` に結果 (ok・時刻・世代 id・件数・エラー種別) を書く。失敗時と縮小警告時だけ既存の `REPORT_WEBHOOK_URL` へ 1 行通知 (種別と最後の成功時刻のみ・email・ユーザー名・キー名・salt は入れない)。
- **暗号化しない (E0)**。鍵の管理コスト・「復元に個人 PC の秘密鍵が要る＝結局 PC 依存に戻る」という問題を避けるため。バケットへの読み取りアクセスは Worker の binding と kuroko の Cloudflare トークンに限られ、本番の R2 (`asayake-hub`) と同じ強さのアクセス制御で守られる。

**状態の確認**
```bash
# kuroko のトークンで (値は出さない):
#   GET /workers/scripts/asayake-hub/schedules              → ["50 18 * * *"] だけになっているか
#   GET /r2/buckets/asayake-hub-backup/objects/LATEST.json  → {ok, gen, at, counts, ops, pruned, error, lastSuccess}
#   GET /r2/buckets/asayake-hub-backup/objects?prefix=gen/&delimiter=/  → 保持中の世代一覧
# scheduled の cpuTimeMs・outcome は Workers Logs (Observability) に出る。telemetry/query API は Observability の Write しか受けず、読むだけの鍵では読めない＝画面の Observability で見る (G-9)。
```

**鮮度監視 (`GET /backup-status`・イシュー#236)**: 上の内部確認 (トークン必須) とは別に、認証なしで叩ける外形監視用の窓。`curl https://hub.asayake.org/backup-status` → `{"status":"ok"|"stale","lastSuccess":"<ISO8601>"|null}` の2項目だけ (キー名・件数・email は出ない)。Cron が止まる・未登録のまま気づかない、という「無音の障害」を UptimeRobot のキーワード監視 (G-2 に追記) から検知するための窓。閾値は既定 176400 秒 (49h)・`wrangler.hub.toml` の `[vars] BACKUP_STALE_SECONDS` で一時的に上書きできる (stale 検証用。本番データは変えない)。仕様は [06_データ仕様書] 「hubのバックアップ」。
復元リハーサル (本番へ書かない・件数/sha256/値の一致表だけを出す): 運用者の手元の台本 (リポジトリ外) で流す (2026-09-28: 最新世代で25項目一致・不一致 0・salt の非空確認込み)。

**復元手順** (⚠️ **本番への書き込み `d1 execute --remote`・`kv bulk put`・`r2 object put` は人間の承認を経てから行う**)
1. 取得 (平文の私的データを含むので tmpfs で): `wrangler r2 object get asayake-hub-backup/gen/<世代>/manifest.json` ほか各ファイルを `/run/user/$(id -u)/` へ。中身は `manifest.json`・`d1.sql`・`kv.json`・`r2/<key>`・(あれば) `secrets.json`。
2. **D1**: 期間内 (実測で 30 日まで確認・Time Travel) が一次 (`wrangler d1 time-travel restore asayake-community --timestamp=<ISO>`)。期間外は空の DB へ `wrangler d1 execute asayake-community --remote --file=d1.sql`。
3. **KV**: `kv.json` から **`expiration` が過去 (または 60 秒以内) のキーを除いて**から `wrangler kv bulk put <除いたjson> --binding KV -c wrangler.hub.toml --remote`。1 件でも過去の expiration が混じるとバッチ全体が 400 で失敗する (#226 のリハーサルで実測・新方式でも同じ)。
4. **R2**: `manifest.json` の `r2.objects` を回して `wrangler r2 object put asayake-hub/<key> --file=r2/<key> --remote` (httpMetadata/customMetadata は manifest から復元)。書き込みは**直列**で (ローカルの sqlite 永続化は並列だと 1 件落ちた)。
5. **secret**: 下の表。`TOMBSTONE_SALT` は同じ世代の `secrets.json` に平文で入っている。
6. **復元後に退会済みユーザーのデータを再削除する** (`legal/privacy.html` の「退会申出から 30 日以内に削除」を満たすため。バックアップ取得後に退会した uid のデータが戻るのを放置しない)。
7. 突合の基準は**取得時点の `manifest.json`** (本番は取得後も動く)。

**secret の再設定** (値は取り出せない。`wrangler secret list -c wrangler.hub.toml` は名前のみ。各コマンドは stdin か対話入力で値を渡す・値をログに出さない)

| secret | 再設定 | 失うと |
|---|---|---|
| `ADMIN_EMAILS` | `wrangler secret put ADMIN_EMAILS -c wrangler.hub.toml` (管理者メール・複数はカンマ区切り) | 管理 API が 403 |
| `REPORT_WEBHOOK_URL` | 「通報の通知」節の手順で専用 webhook を作り直して `secret put REPORT_WEBHOOK_URL` (URL の控えは運用者の手元の秘密の置き場に在る) | 通報通知が止まる (通報は記録される)。バックアップ失敗の通知も止まる |
| `STRIPE_SECRET_KEY` | Stripe ダッシュボード → 開発者 → API キーで再発行 → `secret put STRIPE_SECRET_KEY` | 課金 API が動かない |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Webhook エンドポイントの署名シークレットを再表示 → `secret put STRIPE_WEBHOOK_SECRET` | webhook 検証が失敗する |
| `TOMBSTONE_SALT` | 最新世代の `secrets.json` の値をそのまま `wrangler secret put TOMBSTONE_SALT -c wrangler.hub.toml` に渡す (値は平文でバックアップに同梱済み・S1) | 退会済み username の本人取り戻しが永久にできなくなる (値は変更しない) |

**既知の限界**: (1) Workers のプラン (Free/Paid) は kuroko のトークンで読めず未確認。D1 Time Travel が実測で 30 日保持できたこと・scheduled の CPU 時間が 51〜68ms (Free の Cron 上限 10ms を超える) で 2 回とも成功したことから、Paid の可能性が高いと判断している (確定ではない)。(2) R2 の取得は 1 オブジェクトずつ呼ぶため、数千件規模になると 1 起動の操作数上限 (既定 900) に近づく。増えたら etag 差分だけコピーする方式へ見直す。(3) `asayake-hub-backup` バケット自体が漏れた場合は平文が読める (暗号化しない判断・E0)。バケットの読み取り権限は本番 R2 と同じ強さの Cloudflare トークン管理下にある。

### G-6. 端末エラーの匿名収集 (イシュー#584・ADR-152)

- **仕組み**: アプリ (`js/ui-feedback.js`) が予期しないエラーを `POST /client-error` へ送る。送るのは版・画面名・エラーの先頭行だけ。受け口は [client-errors.js](client-errors.js)。D1 の `client_errors` に、(JST の日, 指紋) ごとに件数を足す。IP・User-Agent・アカウントは保存しない。行は 30 日で日次 cron が消す。
- **通知**: 同じ日・同じ指紋が 10 件を超えた最初の 1 回だけ、`REPORT_WEBHOOK_URL` (Discord #📚bookshelf) に「【端末エラー】…」が 1 行届く。
- **通知が来たら**: (1) 下のコマンドで内訳を見る (2) 版と画面名から直近の変更を当たる (3) 致命・高ならアプリを戻す (G-8)。
  ```bash
  wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --command "SELECT day, v, screen, msg, count FROM client_errors ORDER BY day DESC, count DESC LIMIT 20"
  ```
- **止める**: `wrangler.hub.toml` の `[vars]` に `CLIENT_ERRORS_OFF = "1"` を足して hub を deploy する (受けても捨てて 204 を返す)。端末側から送らせない時は、アプリの `errorReportEnabled()` を直して push する。
- **利用者が止める**: 設定 →「このアプリについて」→「エラー情報を送らない」。その端末からは送らなくなる (端末ごとの設定・localStorage `bookshelf_errReportOff`)。プライバシーポリシーにも止め方を書く。
- **乱用対策**: IP ごとのレート制限 (`WRITE_LIMITER`・保存はしない)・本文 1KB まで・1 日の新しい指紋は 500 まで。
- **初回の反映**: マイグレーション `migrations/0004_client_errors.sql` を流してから hub を deploy する。戻し方は hub の rollback と `DROP TABLE client_errors` (追加型なので他の表には触れない)。

### G-6b. push の受け口と記事の公開の状態 (イシュー#958・切り替え PUSH_SPLIT)

- **仕組み**: 切り替えが on の人の `POST /publish` は、記事のファイル (`<publicId>/index.html`・`og.png`) を `pushed/<siteId>/` に置き、公開中の記事だけを `sites/<siteId>/` へ写す (index.html を最後)。公開の状態は D1 の `article_pub` (published / private / pending)、自動公開の設定は `publish_settings`。行が無い記事は公開中とみなす (今の記事のデータは動かさない)。「公開中」の条件は [article-pub.js](article-pub.js) の1か所。
- **切り替え**: `PUSH_SPLIT` (`[vars]`・`all` で全員) と `PUSH_SPLIT_UIDS` (**secret**・カンマ区切りの uid。uid は公開リポジトリに書けないため secret に置く。値はここに書かない)。どちらも空なら全員が今の道。入れる・外すは `wrangler secret put PUSH_SPLIT_UIDS -c wrangler.hub.toml` / `wrangler secret delete …` (②の承認の後に手で。secret の書き込みも新しい版を作る)。
- **運営の非表示** (通報の審査の hide / restore): 切り替えの on/off に依らず、隠すと `sites/` から index.html → 他の順に消し (pushed/ に無ければ先に写す)、戻すと公開の状態が published の時だけ pushed/ から写し直す。off の道の `POST /publish` も、非表示の記事のファイルは `sites/` でなく `pushed/` に置く。
- **初回の反映**: マイグレーション `migrations/0008_article_pub.sql` を流してから hub と bookshelf-cdn を deploy する (表が無いと `/community/sites`・`/top` の一覧が落ちる)。
- **戻し方**: 切り替えを外す (`PUSH_SPLIT_UIDS` を消す・`PUSH_SPLIT` を空に) → それで足りなければ hub・cdn の rollback。表は追加型なので、Worker を戻した後に `DROP TABLE article_pub; DROP TABLE publish_settings;` で消せる (他の表には触れない)。切り替えの裏で pushed/ にだけ在る記事 (非公開・公開待ち) は、Worker を戻すと配信されないまま残る。

### G-7. 本番の常時テスト (イシュー#584・ADR-153)

- **何を確かめるか**: テスト専用アカウント `kurokotest` で次の 2 つを流す。
  - (1) 保存 (Asayake アカウント): **1 時間ごと**。保存→別のブラウザで読める、を確かめる。決まった目印の本 1 冊の短文メモを上書きする (本棚の追加・削除は使わない。Asayake アカウントでは本棚を消しても本棚ごとのファイルが残るため)。
  - (2) 公開 (Asayake Reads): **1 日 1 回**。公開→公開 URL が 200→非公開→404 を確かめる。状態ファイルは保存と別。
  - GitHub の保存は、資格がそろうまで流していない (実行役は資格の無い流れを飛ばす作り。資格を置けば台本を変えずに流れ始める)。
- **稼働**: 2026-12-06 から定期実行している (イシュー#869)。2026-11-14 の実証 (#584・#626) の後、この日まで定期実行はしていなかった (timer が置かれていなかった)。
- **どこで動くか**: 運用者の PC の systemd user timer 2 つ (保存用・公開用。運用者のユーザーで動く)。実行役の台本と状態ファイル 2 つは運用者の手元 (リポジトリ外) に在る。状態ファイルには最後に成功した時刻・連続失敗数・最後に落ちた流れと段が入る。依存 (Playwright) は版を固定した専用の置き場から読む (他の作業で版が変わって、アプリは正常なのに落ちる、を避けるため)。
- **見張り**: timer が止まる・一覧から消えると、運用者の手元の見張りが知らせる。
- **資格** (値はどこにも書かない・すべて 600): hub の鍵／通知先の2つ (GitHub は上のとおり未設定)。運用者の手元の秘密の置き場 (リポジトリ外) に在る。
- **一覧に出さない印**: テストの記事が /top・sitemap・検索に出ないよう、KV の `uname:kurokotest` に `unlisted: true` を付けてある。`wrangler kv key put` は値を丸ごと上書きするので、既存の項目 (`uid`・`siteId`) を保ったまま足す。退会→再登録をしたら印は消えるので付け直す。印が無い間は、公開の流れを流さない (公開用の timer を止める。公開の流れは `CANARY_ALLOW_PUBLISH=1` が付いた時だけ動く)。2026-12-06 に印が効いている (/top・sitemap・検索に出ない) ことを確かめた。
- **通知**: 「成功→失敗」に変わった最初の回と、「失敗→成功」に戻った回だけ、Discord #📚bookshelf に 1 行届く。
- **失敗の通知が来たら**: 通知の文の流れの名前 (保存か公開か) で、どちらの unit かを決める。(1) その状態ファイルの `lastFailure` を見る (2) `journalctl --user -u <常時テストの unit> -n 50` を見る (3) 手で 1 回流す (`systemctl --user start <常時テストの unit>.service`) (4) 2 回続けて落ちるなら本番の不具合として調べる。401 なら鍵が切れている (他の検証で退会・再登録をした時など)＝hubへログインし直して鍵を置き直す。
- **止める・再開**: timer は保存用と公開用の 2 つ。両方を止める時は `systemctl --user disable --now <保存の unit>.timer <公開の unit>.timer`、再開は `enable --now` で同じ 2 つを渡す。片方だけ止める時はその 1 つを渡す。
- **書込の量**: hub はファイルを 1 つ書くたびに KV を 1 回書く (`addUsage`)。Free の KV 書込は 1 日 1,000 回まで。1 回あたりの実測は、保存が 7 回・公開が約 30 回 (#584・#626)。保存を毎時・公開を 1 日 1 回にして、合計は約 200 回/日 (上限の 2 割)。公開を毎時にすると約 740 回/日増えて上限に近づくので、公開は 1 日 1 回にとどめる。

### G-8. 戻し方と復元の練習 (イシュー#584)

| 対象 | 戻し方 | 練習の記録 |
|---|---|---|
| Worker | deploy の前に `wrangler deployments list -c <toml>` で直前の版 ID を控える → `wrangler rollback <版ID> -c <toml> -m <理由> --yes`。D1 は戻らない (追加型のマイグレーションだけを使う)。台本は運用者の手元 (リポジトリ外・`hub-rollback` / `cdn-rollback`) | 2026-11-14 に 2 回。(1) 練習用 Worker `asayake-drill-584` を版A→版B と deploy → 版A へ rollback (**2.2 秒**) → workers.dev が版A の応答を返すことを確認 → 削除。全体 12.5 秒。(2) 本番 hub を直前版 `8c2c255f` へ実際に戻した (**2.4 秒**・保存の不具合が deploy 由来か切り分けるため)。新しい版 `92039c90` へ戻し直し (約 3 秒) → 確認 5 点が通った |
| アプリ | `git revert --no-commit <sha>` → 戻したファイルを読む index.html の `?v=` を、origin/main の今の値より新しい値に上げる (revert は `?v=` も古い値に戻し、検査はそれを見逃す) → `Issue: #N` を付けて 1 つの commit にする → `node scripts/check-version-bump.mjs --range=origin/main..HEAD` → push → `curl` で新しい `?v=` が配信されたことを確かめる | 練習ブランチで 1 回 (2026-11-14・約 2 分・push と配信の切替は含まない)。[docs/ops/drill-app-rollback.md](../docs/ops/drill-app-rollback.md) |
| データ | G-5 の「復元手順」。本番へ書く前に人の承認を得る。練習の台本は運用者の手元 (リポジトリ外) に在る (既定は空回し・`--execute` で練習用の資源 `asayake-drill-584` を作って戻し、照合して必ず消す。本番の名前・id には書けない作り) | 2026-11-14 に 1 回。最新世代 (KV 43 キー・D1 sites 2 件・R2 50 件) を練習用の KV・D1・R2 へ戻し、照合 19 項目すべて一致。全体約 4 分 10 秒 (R2 が 198 秒＝1 件約 4 秒)。片付けの後に練習用の資源と作業フォルダが消えたことを確認 |

### G-9. サーバの 5xx の率の見方 (閾値 1%・イシュー#584)

- **見る物**: Worker 3 本 (`asayake-hub`・`bookshelf-cdn`・`bookshelf-oauth-proxy`) の、直近 24 時間のリクエストの総数と、状態コード 500 以上の数。率＝5xx ÷ 総数。
- **閾値**: 1% を超えたら調べる。総数が 100 未満の日は 1〜2 件で 1% を超えるので、件数と中身で判断する。
- **調べ方**: Observability (下の手段の (3)) で 5xx のパスと例外を見る → 直近の deploy が原因なら rollback (G-8) → 外部 (Stripe・Google・GitHub) の障害なら様子を見る。
- **頻度**: 最初の 7 日間は毎日。その後は週 1 回と、deploy の直後。
- **手段** (リリースの後・イシュー#886・#889): ハヘロが Cloudflare の画面で見る。(1) Workers & Pages → 対象の Worker (見る物の3本) → Metrics の Requests と Errors。Errors は呼び出しの失敗 (例外・資源の超過・内部エラー) の数で、Worker が返した 5xx の応答は入らない (公式文書「Invocation statuses differ from HTTP status codes」)。(2) 状態コード別は、ゾーンの Workers Analytics の Status codes のグラフ (ゾーンの Worker の合計で、Worker ごとには分かれない)。公式文書はこの集計を「ゾーンの routes に割り当てた Worker」の物と書き、Custom Domain が入るかは書いていない＝Custom Domain で動く `asayake-hub`・`bookshelf-cdn` が入るかは未確認。`bookshelf-oauth-proxy` は routes が無く workers.dev で動くので、入らない見込み。(3) 5xx のパスと中身は、Workers & Pages → 対象の Worker → Observability で見る。5xx に絞る欄は `$workers.event.response.status` で、比べ方は Greater or equals・値は 500 (公式文書の例の「greater than 500」は 500 を含まない)。(1)〜(3) の字は公式文書の字で、画面ではまだ通していない。率は (1)〜(3) から見立てる (5xx の正確な数は今は数えていない)。
- **運用者の手元の鍵では数えない**: 手元の鍵は読むだけ (docs/ops/hub-deploy.md の ⑦)。Workers Observability の telemetry/query API は Observability の Write しか受けないので使わない (前に使っていた手元の台本も退けた)。GraphQL の `workersInvocationsAdaptive` の status も呼び出しの結果で、HTTP の状態コードではない。ゾーンの GraphQL (`httpRequestsAdaptiveGroups` の `edgeResponseStatus`) で数える案は、文書で確かめられなかった＝未確認 (確かめるなら別のイシュー)。
- **実測** (2026-11-14 03:15 JST・直近 24 時間・前の手段の telemetry/query で): `asayake-hub` 285 件中 5xx 0／`bookshelf-cdn` 581 件中 5xx 0／`bookshelf-oauth-proxy` 0 件。絞り込みが効いていることは、400 以上で cdn 8 件・hub 1 件が出ることで確かめた。

---

## Phase H. 公開URL移設 (S6・ADR-076・イシュー#124/#126)

> 公開記事の配信URLを `hub.asayake.org/public/<siteId>/` から `bookshelf.asayake.org/<username>/<publicId>/` へ移す。設計は [09_公開システム設計] §10.3-v2 / §11.7、決定記録は 08 ADR-076。**ローンチ前に実施**(公開後は既出URLの301維持コストが乗るため)。
> コード実装・単体テスト・E2E・ローカル (`wrangler dev`) での実機検証は完了済み。以下は**ハヘロが実行する Cloudflare 本番操作**。

### H-0. 着手前に把握しておくこと

- ✅ **記事ID (`publicId`) のコード実装は完了済み** (イシュー#126)。記事の公開パスは `bookshelf.asayake.org/<username>/<publicId>/` (base62 10文字・初回公開時に1回だけ発番し以後不変)。旧 `${article.slug}` ベースの欠陥 (タイトル変更でURLが変わる・日本語タイトルの%エンコード肥大) は解消済み。既存記事にも公開時に自動発番される。旧slug→publicId の301マッピングは新設していない (09 §10.3-v2「slugmapは新設しない」・ADR-006整合)。
- ✅ **username 設定 UI は実装済み** (イシュー#126)。アプリの設定画面「アカウント」節から表示・設定・変更ができる。公開ボタン押下時に username 未設定ならブロックし設定を促す (Asayake Reads への公開のみ・GitHub/ローカル書き出しは対象外)。curl 手動設定 (H-4) は他ユーザ対応・UI障害時の復旧経路として引き続き有効。
- Worker は **`bookshelf-cdn` (新設) と `asayake-hub` (既存・要再デプロイ) の2本**。役割分離のため別 Worker にした (09 §11.7「Worker構成」/ ADR-076 決定5)。

### H-1. `bookshelf-cdn` Worker を新規デプロイ

[wrangler.bookshelf.toml](wrangler.bookshelf.toml) は control 済み (`account_id`・KV/R2 は `asayake-hub` と同一 binding を参照)。**新規の値入力は不要**。

```bash
cd cf-worker
wrangler deploy -c wrangler.bookshelf.toml
```

route は `custom_domain = true` なので、**`bookshelf.asayake.org` の DNS レコードと TLS 証明書は wrangler が自動作成**する (Phase B-3 と同様、手動 DNS 追加は不要。証明書発行に数分かかることがある)。

⚠️ **推奨 (任意)**: `bookshelf-cdn` は配信専用で認証を持たないため、可能ならこの Worker をデプロイする API トークンは Workers Scripts の Edit 権限のみに絞る (`wrangler.bookshelf.toml` 冒頭コメント参照)。今回は既存の `wrangler login` セッションで問題ない。

### H-2. `asayake-hub` Worker を再デプロイ (既存コードの更新分を反映)

`serveSite` の username 301 分岐・`POST /username` 新設・`handlePublish`/`handleUsage` の `bookshelfBase` 追従が入っている。**route・KV/R2 の設定変更は無い**、コード更新のみ。

```bash
cd cf-worker
wrangler deploy -c wrangler.hub.toml
```

### H-3. 動作確認 (curl)

デプロイ直後、**まだ誰も username を設定していない状態**なので、まずは「予約語ガード」と「未登録 username は404」だけ確認できる。username 設定 (H-4) 後に「200配信」「301」を確認する。

```bash
# 予約語 (①②) は 404 (/top は S7 で専用ページになったため別扱い。下の Phase I 参照)
curl -s -o /dev/null -w "status=%{http_code}\n" https://bookshelf.asayake.org/about/
curl -s -o /dev/null -w "status=%{http_code}\n" https://bookshelf.asayake.org/favicon.ico

# 未登録 username は 404
curl -s -o /dev/null -w "status=%{http_code}\n" https://bookshelf.asayake.org/nobody-here/

# 旧 URL は今まで通り生きている (username 未設定の間は 200 のまま・移行して初めて 301 になる)
curl -s -o /dev/null -w "status=%{http_code}\n" "https://hub.asayake.org/public/<自分のsiteId>/"
```

### H-4. 既存ユーザ (ハヘロ本人) へ username を割り当てる

**UI から設定する (主手順)**:

1. アプリで Asayake アカウントにログイン → 設定 → 「アカウント」節を開く。
2. 「公開URLのユーザー名」欄に割り当てたい username (`[a-z0-9-]{3,30}`・先頭末尾ハイフン不可・予約語不可) を入力し「設定する」。
3. 現在値表示が新しい username に切り替わり、`https://bookshelf.asayake.org/<username>/` が表示されれば成功。以後の公開はこの新URLで行われる (`hub.bookshelfBase` が自動保存される)。
4. **確認**:
   ```bash
   # 新URLで配信されているか (200)
   curl -s -o /dev/null -w "status=%{http_code}\n" https://bookshelf.asayake.org/hahero/
   # 公開済み記事も publicId パスで見えるか (200、<publicId> は記事一覧の公開URLから控える)
   curl -s -o /dev/null -w "status=%{http_code}\n" https://bookshelf.asayake.org/hahero/<publicId>/
   # 旧URLが新URLへ301しているか
   curl -s -D - -o /dev/null "https://hub.asayake.org/public/<自分のsiteId>/" | grep -iE "^(HTTP|location)"
   ```

<details>
<summary>予備手順: curl で直接叩く (UI が使えない障害時・他ユーザへの個別案内用)</summary>

1. アプリで Asayake アカウントにログイン済みの状態で、ブラウザ DevTools → `localStorage['bookshelf_sync']` を開き `hub.key` (`hk_…`) を控える。
2. 割り当てたい username を決めて実行:
   ```bash
   curl -s -X POST -H "Authorization: Bearer hk_xxxxx" -H "Content-Type: application/json" \
     -d '{"username":"hahero"}' -w "\nstatus=%{http_code}\n" \
     https://hub.asayake.org/username
   ```
   成功なら `{"username":"hahero","bookshelfBase":"https://bookshelf.asayake.org/hahero/"}` と `status=200`。
3. 確認は上記「UI から設定する」の手順4と同じ。
4. アプリで再度ログイン (または `/usage` 相当のリロード) すると `hub.bookshelfBase` が設定へ反映される。

</details>

> 他の既存ユーザがいる場合も同じ手順 (UI 優先) を個別に案内する (KV への直接 `wrangler kv key put` での一括投入も技術的には可能だが、username の重複チェック・movedTo 整合を手で管理するのは事故りやすいため、**必ず `POST /username` 経由で1人ずつ設定**することを推奨)。

### H-5. UptimeRobot 監視URLの切替 (Phase G-2 の更新)

Phase G-2 の監視URLは、H-4 で自分の username を設定した後の `https://bookshelf.asayake.org/<自分のusername>/` に切り替える。

**2026-09-24 実施済み (イシュー#201)**: 監視を kuroko アカウントの UptimeRobot に登録し直した際、最初から新URL `https://bookshelf.asayake.org/hahero/` で作成した (旧URL `hub.asayake.org/public/<siteId>/` からの差替は不要)。以後の URL 変更は kuroko が API で行う (キーの保存場所は G-2)。

URL を変える必要が出たときの手順:

1. kuroko が `editMonitor` (対象モニタの `url` を更新) で変更する。ダッシュボードで手動編集してもよい。
2. **監視URLは `https://bookshelf.asayake.org/<自分のusername>/`** (未認証で200が返る具体パス)。
3. `https://bookshelf.asayake.org/top` も S7 (イシュー#269) で実装済み＝未認証・D1未設定でも0件ページで200を返すため監視URLの候補になる (Phase I 参照)。個人ページ (`/<username>/`) は「自分のアカウント/KVが生きているか」、`/top` は「D1/一覧表示まで生きているか」を見る点が違う＝**どちらか一方で足りるなら個人ページのままでよい** (既存の監視を無理に切り替える必要は無い)。両方の経路を見たい場合だけ `/top` へ変更/追加する。
   - **2026-10-01 実測 (イシュー#269 step5)**: 現在のモニタは2件 (`bookshelf hub (hahero)`=`/hahero/`・`Keyword on hub.asayake.org/backup-status`)。`getAccountDetails` の `monitor_limit=50`(使用中2件)＝**枠には十分余裕がある**ため、既存の `/hahero/` 監視を`/top`へ**差し替える必要は無い**。おすすめは**追加**＝`/top`を3件目として新設 (type=HTTP・既存と同じ通知先)。ただし **newMonitor は Free プランの制限で API からは403**(2026-09-28実測、変わらず)＝追加はハヘロ/kurokoがダッシュボード (dashboard.uptimerobot.com → 「+ Add New Monitor」) から手動で行う。このステップでは追加していない (報告のみ)。
4. `getMonitors` の `status` が 2 (up) に戻ることを確認。

### H-6. ロールバック (何かおかしければ)

- `bookshelf-cdn` Worker を止めたいだけなら Cloudflare ダッシュボード → Workers & Pages → `bookshelf-cdn` → Delete (または route を外す)。DNS レコードは custom_domain 経由なので Worker 削除と一緒に整理される。
- username を設定したユーザを旧URLに戻したい場合、KV `uid:<uid>` から `username` フィールドを削除すれば `serveSite`/`handlePublish` が旧URL配信に戻る (`uname:<username>` の予約自体は残るので、他人が同じ username を取れる状態にはならない=安全側)。

## D1 マイグレーション (索引・通報: ADR-099 / イシュー#220)

`cf-worker/migrations/` に**追加型のみ**の SQL を置く (既存列は消さない = 旧 hub Worker でも動く・`wrangler rollback` しても D1 は壊れない)。**1 回だけ**実行する (`ALTER TABLE ADD COLUMN` は再実行すると duplicate column で失敗)。新規 DB は `community-schema.sql` を流せば同じ形になる。

1. 適用前に退避: `wrangler d1 export asayake-community --remote -c wrangler.hub.toml --output=<tmp>/asayake-community-before.sql` (**`wrangler rollback` は D1 を戻さない**ので、戻すときはこの SQL から復元する)。
2. `wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0001_index_articles.sql`
3. 旧 `POST /community/sites` 由来の行 (`public_id=''`) が残っていれば (`SELECT COUNT(*) FROM sites WHERE public_id=''`)、export 済みを確認して `migrations/0002_purge_legacy_sites.sql` を実行する (0 件なら不要)。
4. hub Worker を deploy (D1 適用の**後**。先に deploy すると `public_id`/`status` 列が無く索引の更新が失敗する = 公開自体は成功するが索引は空のまま)。

### プロフィールの自己紹介・リンク (`migrations/0009_profile_texts.sql`・イシュー#959・ADR-234)

- **当て方**: 先に D1 の Time Travel の目印を控える (`wrangler d1 time-travel info asayake-community -c wrangler.hub.toml`・export はしない＝利用者のデータを PC に置かない・#584/#958 と同じ) → `wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0009_profile_texts.sql` → hub を deploy (順は D1 → hub → cdn)。`profiles` に `bio`・`links`・`texts_at` が足される (既存の行は '' / '[]' / 0＝未移行)。
- **2回目は止まる**: `ALTER TABLE ADD COLUMN` は再実行で duplicate column。途中で止まったら `PRAGMA table_info(profiles);` で在る欄を見て、無い欄の文だけを流す。
- **戻し方**: hub・cdn を戻す (`scripts/hub/rollback.mjs`) だけで足りる (欄が在っても古い Worker は読まない)。欄ごと消す時は `ALTER TABLE profiles DROP COLUMN texts_at;`・`links`・`bio` の順 (D1 の自己紹介・リンクは消えるが、端末の設定に残る＝次の公開で入り直す)。丸ごと前へ戻すなら `wrangler d1 time-travel restore asayake-community --bookmark=<控えた目印>` (その後の書き込みも消える)。
- **配る時に D1 から組む切り替え** `PROFILE_FROM_D1` (`wrangler.bookshelf.toml` の [vars]・既定 `"0"`): 入れる時は `"1"` にして cdn を出し直す (②の承認の後・⑦のアプリの切り替えと同じ日)。入でも `texts_at>0` の人だけが D1 の道 (他は今の `profile.json`)。戻す時は `"0"` にして cdn を出し直すか、cdn を rollback。反映は記事の写しの max-age (60秒) 以内。
- **利用者のページを hub の D1・R2 から組む切り替え** `USER_PAGE_FROM_HUB` (`wrangler.bookshelf.toml` の [vars]・既定 `"0"`・イシュー#963): 入の時は `/<名前>/` を端末が書いた `index.html` でなく、D1 の `profiles`・`sites` と R2 の公開中の記事 (`listPublishedArticleIds`) から `cf-worker/user-page.js` が組む。入れるのは⑦のアプリの切り替えの日、`PROFILE_FROM_D1` と同じ deploy で `"1"` にして cdn を出し直す (②の承認の後)。入でも `texts_at>0` の人だけがこの道 (他は今の `index.html`)。記事が0本の人も 200 でプロフィールと「記事 0本」を出す (noindex)。端末が一覧 (`index.html`) を一度も書いていない人のトップは、切り替えの入・切に依らずhubが組む (#973・名前とアイコンだけ・`texts_at=0` の自己紹介とリンクは出さない・行が無ければ URL の名前と頭文字・0本か unlisted なら noindex・組めなければ 404)。運営が非表示 (`status='hidden'`) の人は札と文。戻す時は `"0"` にして cdn を出し直すか、cdn を rollback。反映はページの写しの max-age (60秒) 以内。

※ kuroko の Cloudflare トークンの D1 権限について: 2026-09-25 時点で `wrangler d1 list` は Authentication error 10000 だったが、これは「データベース一覧」専用の制限で、**既知のDB名を指定した `d1 execute`/`d1 export` (読取・書込とも) には別権限が効いている**。2026-10-01 (イシュー#269 step5) に `migrations/0003_site_tags.sql` (CREATE TABLE + INSERT) の本番適用で実際に書込/DDLが成功した (運用者の手元の非公開の記録のとおり)。D1 操作自体に技術的な制約は無い。

## 切り替えの日 (#973)

> GitHub 型の分担の切り替え4つを同じ日に入れる手順。入れるのは②の承認とハヘロの OK の後。トークンは範囲を絞った Cloudflare API トークン (置き場は実行役の側の記録)。段ごとに止まれる台本は実行役の側に置く (段の名前はこの節の 0〜5)。

| # | 切り替え | 置き場 | Worker／配信 | 今 → 入 |
|---|---|---|---|---|
| A | `PROFILE_FROM_D1` (書いた人の部品を D1 から組む) | `wrangler.bookshelf.toml` [vars] | bookshelf-cdn | `"0"` → `"1"` |
| B | `USER_PAGE_FROM_HUB` (利用者のページを hub の D1・R2 から組む) | `wrangler.bookshelf.toml` [vars] | bookshelf-cdn | `"0"` → `"1"` |
| C | `PUSH_SPLIT` (push の受け口・`all`＝全員・判定は `article-pub.js` の `isPushSplit`) | `wrangler.hub.toml` [vars] (今は行が無い＝切) | asayake-hub | 無し → `"all"` |
| D | `GITHUB_PUSH_DEFAULT` (自前 GitHub の push の道の既定) | `js/publish-mode.js` | アプリ (Pages・main への push で本番) | `false` → `true` |

**入れた記録 (2026-12-20)**: 移し替え (`push-migrate.mjs --apply`・書いた6件・後の空回し0件) → A・B・C を1つの commit (bookshelf@99951d58) → cdn 版 `f0309272` (直前 `6d53d60e`) → hub 版 `59604eec` (直前 `0f1076a0`) → D (bookshelf@f6a2288d・`?v=2026122056`)。cdn と hub は bundle が同じで `deploy.mjs` が「出す物が無い」と止まる＝空回しの後に `wrangler deploy -c … --message` を手で出し、出た版の vars を見た。戻す時の行き先は上の直前の版。同じ日の後に meta author を足した cdn 版 `345ef160` (bookshelf@7e5702b9・直前 `f0309272`) を出した＝cdn の直前の版も A・B が入のまま。

- 鍵: 手元の Cloudflare の鍵は**読む用と deploy 用の2本** (#975)。写し・rollback の空回し・移し替えの空回し・KV の読みは読む用、`--apply`・deploy・secret は deploy 用。置き場はリポジトリに書かない (実行役の側の記録に在る)。

- Asayake アカウントの利用者のアプリの道は C だけで替わる (アプリは `GET /publish/articles` の 200／404 で決める＝`js/publish-mode.js`)。D は送り先が自前 GitHub の人だけに効く (端末の `localStorage` の `bookshelf.flag.pushGithub` が `'1'`/`'0'` ならそちらが勝つ)。自前 GitHub に名前は入れない (#966)。
- A・B は今の道の下でも正しく組める (どちらの道の `POST /publish` も `syncProfile` で D1 `profiles` を書く・B が読む R2 は `sites/`)。逆に C を先に入れると、push の道のアプリは一覧のページ (`index.html`)・`profile.json` を書かなくなる＝cdn が今の道のままだと利用者のページと書いた人の部品が古いまま残る。＝**cdn (A・B) → hub (C) → アプリ (D)** の順にする。
- **自己紹介を D1 へ移していない人 (`profiles.texts_at = 0`) も壊れない**: A・B は `texts_at > 0` の人だけに効き、他の人は書いた人の部品もユーザページも今の `profile.json`・`index.html` の道に落ちる (#959・#963 の門)。その人が一度公開する (今の道でも push の道でもよい) と `syncProfile` で `texts_at` が進み、hubの組むページに替わる。移し替えの道具はプロフィールを移さない。C の後は push の道が `index.html` を書かないので、`texts_at = 0` のままの人のページは切り替えの日の形で止まる＝ハヘロには切り替えの前に1回公開してもらう。

### 前提 (入れる前に揃っている事)

1. D1 に `0008_article_pub.sql`・`0009_profile_texts.sql` が当て済み (deploy.mjs の `--d1-applied 0009_profile_texts.sql`)。
2. 移し替えの道具 `scripts/hub/push-migrate.mjs` (今 `sites/<siteId>/<pid>/` に在る記事を `pushed/<siteId>/<pid>/` へ写し、D1 `article_pub` に `published` の行を入れる。既定は空回し・`--apply` で書く・`--only <URLの名前>` で1人・何度流しても同じ・行の在る記事は上書きしない・運営の非表示の記事は写さない)。行が無い記事も今は公開中とみなされる＝前の日に流しても見え方は変わらない。
3. kurokotest で C を通した (`PUSH_SPLIT_UIDS` で kurokotest だけ・#973)。A・B は cdn を1人だけに入れる手が無い＝当日の確かめで見る (外れたら A・B の戻し)。
4. 常時テストの台本 (実行役の側・毎日の hub-publish) が push の道で通る。**#973 の通しの時点では削除の段で落ちる** (記事の削除の後に「新しい記事」の釦が15秒で見えない・ハブ側の削除は効いている)＝直してから入れる。
5. `wrangler secret put`／`delete` は入れる日の前に済ませる (secret の書き込みも版を作る＝当日に挟むと rollback の戻し先がずれる)。`PUSH_SPLIT_UIDS` は空 (`npx wrangler secret list -c wrangler.hub.toml` に無い)。
6. ハヘロの OK (利用者に見える変化＝管理画面・ユーザページ・push の名前が一度に出る)。

### 順 (1行1手順)

0. **前の写し**: `node scripts/verify/snap-user-pages.mjs --base=<配信の origin> --user=<名前> --legacy=<旧 URL> --out=<記録>/before.json`・D1 の Time Travel の目印 (`npx wrangler d1 time-travel info asayake-community -c wrangler.hub.toml`)・今動いている版 (`node scripts/hub/rollback.mjs --target hub --reason "<一言>"` と `--target cdn` の空回し＝戻し先が分かる)。export はしない (利用者のデータを PC に置かない)。
1. **移し替え**: `node scripts/hub/push-migrate.mjs` (空回し・人ごとの表を控える) → `--apply` → もう一度空回しで「する事」0件。表の usage と countedBytes の差は控えるだけ (直さない)。
2. **cdn (A・B)**: `wrangler.bookshelf.toml` の2行を `"1"` に → commit → push (main) → `node scripts/hub/deploy.mjs --target cdn --issue 973 --d1-applied 0009_profile_texts.sql --note "<一言>" --out <記録>` の空回し → 出す (下の⚠️) → 確かめ (下) が通るまで次へ進まない。
3. **hub (C)**: `wrangler.hub.toml` の [vars] に `PUSH_SPLIT = "all"` を足す → commit → push → 2 と同じく出す → 確かめが通るまで次へ進まない。
4. **アプリ (D)**: `js/publish-mode.js` の `GITHUB_PUSH_DEFAULT` を `true` に・`index.html` の `?v=` を上げる (`npm run check:version -- --range=origin/main..HEAD`) → commit → push (main への push で Pages が出す) → 配信物を curl。
5. **後の写しと比べる**: `snap-user-pages.mjs --diff=<before.json> --out=<after.json>`・移し替えの空回しで「する事」0件 (1 と 3 の間に今の道で公開された記事が在れば `--apply`)・常時テスト (G-7) の次の回 (保存・公開) が通るのを見る。

- ⚠️ **deploy.mjs は [vars] だけの変更を出さない**: 検査6 は本番の中身と HEAD の dry-run の bundle (js) の sha256 を比べるが、[vars] は bundle に入らない＝コードの差が無い日は「一致 (出す物が無い)」で飛ばす。出した後の照合も vars を見ない。⇒ 2・3 は deploy.mjs の空回しで「bundle が一致・他の検査は通る」を見てから、**この日だけ手で出す**: `cd cf-worker && npx wrangler deploy -c wrangler.<bookshelf|hub>.toml --message "#973 <段>"`。出た版の vars は `npx wrangler versions view <版ID> -c …` で見る (deploy.mjs に vars の比べを足すのは 07 の行)。
- 2・3・4 の各 push は main への push＝その都度 Pages も出直す (アプリの中身は 4 まで変わらない)。push してから出す (HEAD＝origin/main・clean)。
- 2 の後に記事の写しの max-age (60秒) を待ってから確かめる。sitemap の写しは max-age 3600 (#959)＝切り替えの直後は古い (1時間で替わる。確かめに使わない)。

### 各段の確かめ

- **A・B (cdn)**: 版の Message (`npx wrangler deployments list -c wrangler.bookshelf.toml`) と版の vars が `"1"`。60 秒待ってから:
  - B: `texts_at > 0` の人の `/<名前>/` に `class="up-` が在る (`user-page.js` が組んだページだけの印。端末の `index.html` には無い)。`texts_at = 0` の人は前と同じ HTML (落ちる道)。
  - A: `texts_at > 0` の人の記事 `/<名前>/<publicId>/` の書いた人の部品が D1 の自己紹介と同じ。
  - 記事の URL・`/hahero/`・旧 `/public/<siteId>/` (301) は前と同じ状態の番号。B の道で見える変化: トップのアソシエイトの開示・©・出典の行・最終更新が無い・末尾に `/` の無い URL は 200 から 301・記事0本の人のトップは 200 でプロフィールと「記事 0本」(noindex)。
- **C (hub)**: 版の Message と vars。kurokotest でログインして `POST /session` の応答の `pushSplit` が `true`・`GET /publish/articles` が 200 (切なら 404)。台本の確かめ (`/session`＝401・`/usage`＝401・`/community/sites`＝200)。`/community/sites`・`/top` の件数が入れる前と同じ (移し替えの行は `published`＝行が無い時と同じ扱い)。
- **D (アプリ)**: 本番の `js/publish-mode.js?v=<新しい値>` に `GITHUB_PUSH_DEFAULT = true` が在る (`curl -s <Pages の origin>/js/publish-mode.js?v=<値> | grep 'GITHUB_PUSH_DEFAULT = true'`)。
- **通し**: 常時テスト (G-7) の保存・公開の次の回が成功。G-6 の端末エラーの通知と G-9 の 5xx の率を当日見る。

### 戻し方 (段ごと・アプリ → hub → cdn の順)

- **D (アプリ)**: `GITHUB_PUSH_DEFAULT` を `false` に戻す commit (と `?v=` を上げる) → push。急ぐ人は端末で `bookshelf.flag.pushGithub` を `'0'`。今の道の spec と道を消した後 (#973 の最後の段) は、アプリの戻しは消した commit の revert になる。
- **C (hub)**: `node scripts/hub/rollback.mjs --target hub --reason "<理由>"` の空回しで戻し先が C の前の版かを見る → `--execute`。Cloudflare の版は vars も含むので、戻すと `PUSH_SPLIT` も外れる。その後 `wrangler.hub.toml` から `PUSH_SPLIT` を消す commit を push (残すと次に出した時にまた入る)。`PUSH_SPLIT_UIDS` に uid が残っていれば消す (`npx wrangler secret delete PUSH_SPLIT_UIDS -c wrangler.hub.toml`)。
- **A・B (cdn)**: toml の2行を `"0"` にして commit・push し、空回しの後に `wrangler deploy -c wrangler.bookshelf.toml --message …` を手で出す (bundle が同じなので `deploy.mjs` は出さない)。`rollback.mjs --target cdn` は直前の版へ戻すだけで、切り替えの後に cdn を出した後 (12/20 の `345ef160` から) は直前の版も A・B が入＝これでは切り替えは戻らない (コードの不具合を戻す時に使う)。片方だけ戻すのは、その1行だけを `"0"` にして同じく手で出す。
- rollback.mjs の戻し先は「直前に本番だった版」に固定 (2つ前へは戻せない)。当日に同じ Worker を2回出した・secret を書いた時は、戻し先が思った版でない＝空回しで必ず見る。
- **最後の手段**: D1 の Time Travel (`npx wrangler d1 time-travel restore asayake-community --bookmark=<0 の目印>`)。目印の後の書き込み (利用者の公開・プロフィール・通報・閲覧数) も全部消える＝②に判断を返してから。R2 の `pushed/` は Time Travel では戻らない。

### 戻しても残る物 (消さない)

- 移し替えで足した `article_pub` の行は `published`＝行が無い記事と同じ扱い (`liveArticleCond`)。今の道の一覧・`/top` は変わらない。
- D1 の自己紹介 (`profiles.bio`・`links`・`texts_at`) は、cdn を戻せば読まれない (A・B が切なら今の `profile.json` を読む)。
- `sites/` の一覧のページ・`profile.json`・アイコンは、戻した時に今の道が読む物＝**切り替えの後も消さない** (push の道は `deleteMissing` を送らない・#973)。
- 移し替えで足した `pushed/` の写しは、cdn も今の道の `POST /publish` も読まない。**例外**: 運営の非表示／戻す (`POST /admin/articles/<id>/hide`・`/restore`) は切り替えに依らず `pushed/` を使う＝戻した後に利用者が今の道で記事を直すと、その記事を非表示 → 戻すと古い版が `sites/` に写し戻される。戻した後に運営の非表示を使う時は、先に `pushed/` の写しが `sites/` と同じかを見る。
- C の間に利用者が「非公開」「公開待ち」にした記事: 行は `private`／`pending` のまま残る。戻した後に今の道で公開し直すと、記事は `sites/` に出る (今の道は `article_pub` を見ない) が、一覧・`/top` からは外れたまま (`liveArticleCond` は道に依らず行を見る)。戻した時はその行を数えて②に返す (`SELECT count(*) FROM article_pub WHERE state != 'published'`)。

## Phase I. S7 本体 (`/top`・ページング・タグ横断検索: イシュー#269)

> `/top` (全ユーザー横断の公開記事一覧)・`GET /community/sites` の cursor ページング・`?tag=` タグ横断検索を実装。設計は ADR-115 (08_意思決定記録)・09 §11.12。コード実装・単体テスト (vitest・実SQLite) は完了済み。以下は**ハヘロが実行する Cloudflare 本番操作**。
>
> ✅ **本番適用済み (2026-10-01・イシュー#269 step5)**。下記 I-1〜I-3 の手順どおり実行し、kurokotest (kuroko の Google アカウント) でテスト記事2本を実際に公開して /top掲載・cursorページング・?tag=絞り込み・site_tags連動削除を実機確認した (結果は ADR-115 に転記)。デプロイ後の version id: hub=`164f119d-c6d0-4c90-80b5-a33b36fdfafa`、bookshelf-cdn=`4e49b690-dc89-4b95-bdc3-cf8fa430b2e8` (直前版=rollback先: hub=`f838189f-11b0-42b9-98ab-e3533db9cf7c`・cdn=`6d91316e-fedc-4693-ad95-68dcdb9d003a`)。D1 migration (0003) 適用も成功 (sites_n=0/site_tags_n=0 のまま・backfill対象データが無かったため想定どおり)。

### I-1. D1 migration (`migrations/0003_site_tags.sql`)

`site_tags` 表 (タグ横断検索用の副次索引。正本は `sites.tags`) を追加し、既存 `sites.tags` から backfill する。**追加型のみ** (既存列は触らない)。

1. 適用前に退避: `wrangler d1 export asayake-community --remote -c wrangler.hub.toml --output=<tmp>/asayake-community-before-0003.sql`
2. `wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0003_site_tags.sql`
3. 確認: `wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --command "SELECT COUNT(*) AS n FROM site_tags"` が `sites.tags` に入っている件数と矛盾しない数になっているか (0件でもエラーにはならない＝ローンチ前で記事0件なら0のままでよい)。
4. 戻し方: `DROP TABLE site_tags;` (他の表には触れていないため、これだけで巻き戻る)。

### I-2. Worker を deploy (D1 migration の**後**。順序: hub → bookshelf-cdn)

`asayake-hub` 側の `GET /community/sites` ページング・`site_tags` 同期コードは `site_tags` 表が無い状態で動かすと upsert 時の `syncSiteTagsForUid` が例外になるが、`syncArticleIndex` はこれを catch して `indexed:false` を返す設計 (索引失敗で公開自体は失敗させない、既存の例外処理方針のまま)。ただし**ページング・タグ検索は `site_tags`/新しい `sites` クエリに依存するため、I-1 を先に適用してから deploy する**こと。

```bash
cd cf-worker
wrangler deploy -c wrangler.hub.toml          # ① GET /community/sites ページング・site_tags 同期
wrangler deploy -c wrangler.bookshelf.toml    # ② /top (新しい D1 binding を反映するため再デプロイ必須)
```

⚠️ `wrangler.bookshelf.toml` に **D1 binding (`DB`) を新規追加した** (イシュー#269 step3)。この Worker は元々 KV/R2 のみ (read-only) だったため、deploy 前に `wrangler.bookshelf.toml` の `[[d1_databases]]` ブロックが入っていることを確認する (database_id は `wrangler.hub.toml` と同一値)。

### I-3. 動作確認 (curl)

```bash
# /top が 200 で返り、HTMLにカード一覧(0件なら「まだ公開された記事がありません」)が出る
curl -s -o /dev/null -w "status=%{http_code}\n" https://bookshelf.asayake.org/top
curl -s https://bookshelf.asayake.org/top | grep -o "まだ公開された記事がありません\|<h1>" | head -1

# ページング: limit=1 で next_cursor が付くか (JSON API 側)
curl -s "https://hub.asayake.org/community/sites?limit=1" | head -c 300

# タグ検索 (記事が無ければ空配列でもエラーにならないことだけ確認)
curl -s "https://hub.asayake.org/community/sites?tag=SF" | head -c 300

# sitemap.xml に /top が載っているか
curl -s https://bookshelf.asayake.org/sitemap.xml | grep -o "https://bookshelf.asayake.org/top"
```

### I-4. ロールバック

- Worker だけ戻したい: `wrangler rollback -c wrangler.hub.toml` / `wrangler rollback -c wrangler.bookshelf.toml` (直前のバージョンIDは `wrangler deployments list` で deploy 前に控えておく、既存の運用ルールと同じ)。D1 (`site_tags` 表) は Worker ロールバックでは戻らない＝必要なら I-1 の「戻し方」(`DROP TABLE site_tags;`) を別途実行する。
- `site_tags` 表が無い状態に Worker (新コード) を deploy してしまった場合: `GET /community/sites`/`/top` の `?tag=` 検索・`JOIN site_tags` を含むクエリだけが失敗する (D1 のテーブル不在エラー)。タグ無しの通常一覧 (sort=new・tag無指定) は `site_tags` を参照しないため影響しない。復旧は I-1 を実行するだけでよい。

## 通報の通知 (Discord webhook・ADR-099 / イシュー#220)

通報を受け付けたとき、ハヘロへ Discord で知らせる。secret `REPORT_WEBHOOK_URL` に webhook URL を設定する (値はリポジトリ・ログ・報告に出さない)。

- 設定: `wrangler secret put REPORT_WEBHOOK_URL -c wrangler.hub.toml` (**`secret put` も新しい Worker バージョンを作る**＝rollback 先は secret 込みの版を選ぶ)。
- 本文は記事タイトル・URL・カテゴリ・その記事への通報件数・理由の先頭 100 字だけ。**通報者の uid・メールは載せない**。メンションは無効 (`allowed_mentions: {parse: []}`)。
- 未設定・送信失敗のときは通知だけ省き、通報自体は記録する (Worker ログに `[report] REPORT_WEBHOOK_URL 未設定` の warn)。UptimeRobot 用の webhook とは別に、#📚bookshelf に専用を作る。
