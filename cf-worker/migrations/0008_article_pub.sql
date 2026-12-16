-- イシュー#958: 記事ごとの公開の状態 (article_pub) と「push 時に自動で公開」の設定 (publish_settings) を追加する。
-- 追加型のみ (既存の表は変えない)。
-- 適用: wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0008_article_pub.sql
-- ※ 適用前に D1 の Time Travel の目印を控えること。
-- ※ hub と配信 (bookshelf-cdn) の Worker を deploy する前に当てること (一覧の問い合わせが article_pub を読む)。
-- ※ IF NOT EXISTS なので再実行しても壊れない (冪等)。
-- 戻し方: `DROP TABLE article_pub;` と `DROP TABLE publish_settings;` (他表からの参照は無い)。
--         先に Worker を #958 より前の版へ戻すこと (今の Worker は article_pub を読む)。
-- community-schema.sql にも同じ文がある (単体テストの D1 はそちらから作る)。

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
