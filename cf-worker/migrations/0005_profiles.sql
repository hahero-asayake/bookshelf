-- イシュー#808: 利用者のプロフィールの写し (profiles 表) を追加する。追加型のみ (既存の表は変えない)。
-- 適用: wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0005_profiles.sql
-- ※ 適用前に `wrangler d1 export asayake-community --remote --output=...` で退避すること。
-- ※ CREATE TABLE は IF NOT EXISTS なので再実行しても壊れない (冪等)。
-- 戻し方: `DROP TABLE profiles;` と `DELETE FROM reports WHERE target_type='profile';` (他表からの参照は無い)。
-- community-schema.sql にも同じ文がある (単体テストの D1 はそちらから作る)。

CREATE TABLE IF NOT EXISTS profiles (
  uid          TEXT PRIMARY KEY,                -- 持ち主 (Google sub)。外へ出さない
  display_name TEXT NOT NULL DEFAULT '',        -- 公開名義の写し (30字)
  avatar_v     TEXT NOT NULL DEFAULT '',        -- アイコンの版 (16進8桁)。'' = 無し (①では常に '')
  status       TEXT NOT NULL DEFAULT 'active',  -- active | hidden
  report_count INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
