-- イシュー#959: プロフィールの正本を D1 へ移す＝profiles に自己紹介・リンク・移行の印の欄を足す。追加型のみ (既存の欄は変えない)。
-- 適用: wrangler d1 execute asayake-community --remote -c wrangler.hub.toml --file=migrations/0009_profile_texts.sql
-- ※ 適用前に D1 の Time Travel の目印を控えること (`wrangler d1 time-travel info asayake-community`・export はしない＝利用者のデータを PC に置かない)。
-- ※ ALTER TABLE ... ADD COLUMN は冪等でない: 2回目は "duplicate column name" で止まる (先の文が通っていれば、その欄は在る)。
--   途中で止まった時は `PRAGMA table_info(profiles);` で在る欄を見て、無い欄の文だけを流す。
-- 戻し方: `ALTER TABLE profiles DROP COLUMN texts_at; ALTER TABLE profiles DROP COLUMN links; ALTER TABLE profiles DROP COLUMN bio;`
--   (他表からの参照は無い)。戻すと D1 の自己紹介・リンクは消えるが、端末の settings.publicProfile は残る＝次の公開で入り直す。
-- community-schema.sql にも同じ欄がある (単体テストの D1 はそちらから作る。0005＋この文で作った表と欄が同じことを単体が確かめる)。
-- texts_at = 自己紹介・リンクを最後に受けた時刻 (epoch ms)。0 = まだ受けていない (未移行) ＝ D1 の bio/links はまだ正本でない
--   ＝配る時は今の profile.json の道に落とす印。値を入れるのは POST /publish の profile に bio・links が在る時だけ (cf-worker/profile-part.js で検査)。

ALTER TABLE profiles ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN links TEXT NOT NULL DEFAULT '[]';
ALTER TABLE profiles ADD COLUMN texts_at INTEGER NOT NULL DEFAULT 0;
