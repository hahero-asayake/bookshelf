-- イシュー#914: ブックマーク (bookmarks) を追加する。追加型のみ (既存の表は変えない)。
-- 適用: wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0007_bookmarks.sql
-- ※ 適用前に D1 の Time Travel の目印を控えること。
-- ※ IF NOT EXISTS なので再実行しても壊れない (冪等)。
-- 戻し方: `DROP TABLE bookmarks;` (他表からの参照は無い)。
-- community-schema.sql にも同じ文がある (単体テストの D1 はそちらから作る)。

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
