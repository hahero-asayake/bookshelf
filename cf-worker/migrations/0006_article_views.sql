-- イシュー#914: 記事の閲覧数 (article_views・article_views_daily) を追加する。追加型のみ (既存の表は変えない)。
-- 適用: wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0006_article_views.sql
-- ※ 適用前に D1 の Time Travel の目印を控えること。
-- ※ CREATE TABLE は IF NOT EXISTS なので再実行しても壊れない (冪等)。
-- 戻し方: `DROP TABLE article_views_daily;` と `DROP TABLE article_views;` (他表からの参照は無い)。
-- community-schema.sql にも同じ文がある (単体テストの D1 はそちらから作る)。
-- 持つのは数だけ。IP・User-Agent・Cookie・誰が見たかは持たない (列を作らない)。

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
