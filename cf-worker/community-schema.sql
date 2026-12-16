-- Asayake コミュニティ (ADR-044) D1 スキーマ
-- 公開本棚ギャラリー＋プラグインマーケットの社会機能 (スター/コメント/通報/集計)。
-- 適用例 (hahero 手動・着手時):
--   wrangler d1 create asayake-community            # database_id を控える
--   wrangler.hub.toml の [[d1_databases]] を有効化し database_id を貼る
--   wrangler d1 execute asayake-community --remote --file=community-schema.sql
-- ※ wrangler は WSL 不可 → powershell.exe 経由で実行する。

-- 索引 (ADR-099): ハブ公開の記事だけを載せる記事単位の行。POST /publish が index を同送して upsert / 削除同期する。
-- 自前公開 (GitHub Pages 等) の記事は索引に入れない (登録口は無い)。url は https://bookshelf.asayake.org/<username>/<publicId>/。
CREATE TABLE IF NOT EXISTS sites (
  id           TEXT PRIMARY KEY,            -- 索引エントリ id (uuid)
  uid          TEXT NOT NULL,               -- 公開者 (Google sub)。URL には晒さない
  url          TEXT NOT NULL,               -- 記事の公開 URL
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  cover_url    TEXT NOT NULL DEFAULT '',    -- OGP/サムネ
  tags         TEXT NOT NULL DEFAULT '',    -- カンマ区切り
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  hidden       INTEGER NOT NULL DEFAULT 0,  -- 旧列。status と同期して残す (旧 Worker へ戻しても隠した記事が出ないため)
  source       TEXT NOT NULL DEFAULT 'hub', -- 常に 'hub' (自前公開は索引しない)
  public_id    TEXT NOT NULL DEFAULT '',    -- 記事の publicId (base62 10 文字・不変)
  status       TEXT NOT NULL DEFAULT 'active', -- active | hidden | quarantined (自動仮非表示 B 用の予約)
  report_count INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER NOT NULL DEFAULT 0,
  modified_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sites_uid    ON sites(uid);
CREATE INDEX IF NOT EXISTS idx_sites_hidden ON sites(hidden);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sites_uid_pub ON sites(uid, public_id) WHERE public_id != '';
CREATE INDEX IF NOT EXISTS idx_sites_status_created ON sites(status, created_at DESC);

-- タグ横断検索 (S7・イシュー#269)。sites.tags (カンマ区切り、表示/OGP用の正本) を1タグ1行へ展開した副次索引。
-- 正本は sites.tags のまま＝この表は常に syncArticleIndex() が sites.tags から作り直す (手で書き換えない)。
CREATE TABLE IF NOT EXISTS site_tags (
  site_id TEXT NOT NULL,   -- sites.id
  tag     TEXT NOT NULL,
  PRIMARY KEY (site_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_site_tags_tag ON site_tags(tag);

-- 集計 (ランキング読取の高速化。star/comment/install は書込時に増減する)。
CREATE TABLE IF NOT EXISTS stats (
  target_type   TEXT NOT NULL,             -- 'plugin' | 'site' | 'article' (記事のスキ・#925。target_id は '<siteId>/<publicId>')
  target_id     TEXT NOT NULL,
  star_count    INTEGER NOT NULL DEFAULT 0,
  install_count INTEGER NOT NULL DEFAULT 0,
  view_count    INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (target_type, target_id)
);

-- スター (ログイン無料・1 uid 1 票で重複防止)。
CREATE TABLE IF NOT EXISTS stars (
  target_type TEXT NOT NULL,              -- 'plugin' | 'site' | 'article' (記事のスキ・#925。取り消しでは消さず退会で消す)
  target_id   TEXT NOT NULL,
  uid         TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_id, uid)
);
CREATE INDEX IF NOT EXISTS idx_stars_uid ON stars(uid);

-- コメント (投稿=有料会員のみ・閲覧は無料, Phase B)。
CREATE TABLE IF NOT EXISTS comments (
  id           TEXT PRIMARY KEY,
  target_type  TEXT NOT NULL,
  target_id    TEXT NOT NULL,
  uid          TEXT NOT NULL,              -- 投稿者 (内部。一覧では author_name のみ返す)
  author_name  TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  hidden       INTEGER NOT NULL DEFAULT 0,
  report_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_comments_target ON comments(target_type, target_id, created_at);

-- 通報 (Phase C モデレーションキュー / ADR-099)。全件手動審査 (自動措置なし)。
CREATE TABLE IF NOT EXISTS reports (
  id          TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  comment_id  TEXT NOT NULL DEFAULT '',
  uid         TEXT NOT NULL,
  reason      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  category    TEXT NOT NULL DEFAULT 'other',   -- spam | abuse | illegal | discrimination | dead | profile_content | impersonation | other
  status      TEXT NOT NULL DEFAULT 'open',    -- open | actioned | dismissed
  handled_at  INTEGER NOT NULL DEFAULT 0,
  weight      INTEGER NOT NULL DEFAULT 1       -- 自動仮非表示 B 用の予約 (ローンチは常に 1)
);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at);
-- 重複通報の防止 (同一 uid が同一対象を再通報できない)
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_uniq ON reports(target_type, target_id, uid, comment_id);

-- 端末エラーの匿名受け口 (POST /client-error・client-errors.js・イシュー#584)。(JST の日, 指紋) ごとに件数を数える。
-- IP・User-Agent・Cookie・Bearer は持たない (列を作らない)。30 日より古い日の行は scheduled が消す。
CREATE TABLE IF NOT EXISTS client_errors (
  day      TEXT NOT NULL,               -- JST の 'YYYY-MM-DD'
  fp       TEXT NOT NULL,               -- sha256("v|screen|msg") の先頭 16 桁 hex
  v        TEXT NOT NULL,               -- アプリの版
  screen   TEXT NOT NULL,               -- 画面名 (英数と - _)
  msg      TEXT NOT NULL,               -- エラーの先頭行 (200 字まで)
  count    INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL,            -- epoch ms
  last_at  INTEGER NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0,  -- 10 件超えの通知を送ったら 1 (一度きり)
  PRIMARY KEY (day, fp)
);

-- 利用者のプロフィールの写し (イシュー#808・migrations/0005_profiles.sql＋0009_profile_texts.sql と同じ欄)。
-- 利用者名は持たない (利用者名は記事の URL から取る)。uid は外へ出さない。
-- 自己紹介・リンク (イシュー#959): texts_at > 0 の行だけ D1 が正本 (0 = 未移行＝端末の settings.publicProfile と profile.json の道のまま)。
CREATE TABLE IF NOT EXISTS profiles (
  uid          TEXT PRIMARY KEY,                -- 持ち主 (Google sub)。外へ出さない
  display_name TEXT NOT NULL DEFAULT '',        -- 公開名義の写し (30字)
  avatar_v     TEXT NOT NULL DEFAULT '',        -- アイコンの版 (16進8桁)。'' = 無し
  status       TEXT NOT NULL DEFAULT 'active',  -- active | hidden
  report_count INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  bio          TEXT NOT NULL DEFAULT '',        -- 自己紹介 (160字・5行・整えた後の平文。HTML にする時にエスケープする)
  links        TEXT NOT NULL DEFAULT '[]',      -- リンクの JSON 配列 [{kind,url}] (5本・web は1本・url は作り直した https だけ)
  texts_at     INTEGER NOT NULL DEFAULT 0       -- bio・links を最後に受けた時刻 (epoch ms)。0 = 未移行
);


-- イシュー#914: 記事の閲覧数。migrations/0006_article_views.sql と同じ文 (持つのは数だけ・IP/UA/Cookie は持たない)。
-- 通算。記事1つに1行。鍵は持ち主のサイトと記事 (改名・取り消しと再公開で変わらない)。
CREATE TABLE IF NOT EXISTS article_views (
  site_id   TEXT NOT NULL,               -- 持ち主のサイト (KV uid:<uid>.siteId)
  public_id TEXT NOT NULL,               -- 記事の publicId (10 文字・不変)
  views     INTEGER NOT NULL DEFAULT 0,  -- 通算の閲覧数
  first_at  INTEGER NOT NULL,            -- 最初に数えた時刻 (epoch ms)
  last_at   INTEGER NOT NULL,            -- 最後に数えた時刻 (epoch ms)
  PRIMARY KEY (site_id, public_id)
);

-- 日ごと。閲覧の在った日だけ行ができる。
-- その日の全体の数は、予約の行 (site_id='*', public_id='*') に持つ (1日に数える上限の判定に使う)。
CREATE TABLE IF NOT EXISTS article_views_daily (
  site_id   TEXT NOT NULL,
  public_id TEXT NOT NULL,
  day       TEXT NOT NULL,               -- JST の 'YYYY-MM-DD' (client_errors.day と同じ形)
  views     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, public_id, day)
);


-- イシュー#914: ブックマーク。migrations/0007_bookmarks.sql と同じ文。
-- ブックマーク (ログインした人が、後で読む記事を保存する)。スター (stars) とは別の物。
-- 鍵は付けた人と記事 (持ち主のサイト・publicId)。記事の取り消しでは消さない (再公開で戻る)。
CREATE TABLE IF NOT EXISTS bookmarks (
  uid        TEXT NOT NULL,              -- 付けた人 (Google sub)。外へ出さない
  site_id    TEXT NOT NULL,              -- 記事の持ち主のサイト
  public_id  TEXT NOT NULL,              -- 記事の publicId (10 文字・不変)
  owner_uid  TEXT NOT NULL,              -- 記事の持ち主 (sites との突き合わせに使う)。外へ出さない
  url        TEXT NOT NULL,              -- 付けた時の記事の URL の写し (sites に行が無い記事の表示用)
  created_at INTEGER NOT NULL,           -- epoch ms
  PRIMARY KEY (uid, site_id, public_id)
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_article ON bookmarks(site_id, public_id);


-- イシュー#958: 記事ごとの公開の状態と「push 時に自動で公開」の設定。migrations/0008_article_pub.sql と同じ文。
-- 記事ごとの公開の状態の正本。行が無い記事は「公開中」(published) とみなす (#958 より前の記事)。
-- sites に列を足さない理由: unlisted の人は sites に行を持たないので、状態を持てない。
CREATE TABLE IF NOT EXISTS article_pub (
  uid        TEXT NOT NULL,              -- 記事の持ち主 (Google sub)。外へ出さない
  public_id  TEXT NOT NULL,              -- 記事の publicId (10 文字・不変)
  state      TEXT NOT NULL CHECK (state IN ('published', 'private', 'pending')),   -- 公開中 | 非公開 | 公開待ち
  updated_at INTEGER NOT NULL,           -- epoch ms
  PRIMARY KEY (uid, public_id)
);

-- 「push 時に自動で公開」の設定。行が無ければ ON (auto_publish=1)。
-- KV uid:<uid> に置かない理由: POST /publish が uid: を読んで丸ごと書き戻すので、並行の書き込みで消える。
CREATE TABLE IF NOT EXISTS publish_settings (
  uid          TEXT PRIMARY KEY,         -- 持ち主 (Google sub)。外へ出さない
  auto_publish INTEGER NOT NULL DEFAULT 1,   -- 1 = push 時に自動で公開 / 0 = push では公開しない
  updated_at   INTEGER NOT NULL          -- epoch ms
);
