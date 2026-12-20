// ブックマークの部品 (イシュー#914 で専用のページ /bookmarks を作り、イシュー#979 で無くした)。
// 一覧と取り消しは管理画面の「ブックマークした記事」のタブ (me-page.js)、付ける・外すは記事のページの枠 (reader-actions.js)。
// 古い URL (/bookmarks・/bookmarks?add=) は配信 (bookshelf-cdn.js) が管理画面へ 302 で送る。
// このファイルに残すのは、記事の URL の形を見る parseBookmarkAdd (/like?add=・/like?a=・枠の ?a= が使う) と、管理画面の行き先だけ。

// 管理画面の一覧の行き先 (旧 /bookmarks・クエリ無しの /like の転送先・script が動かない時のログインの行き先)
export const ME_BOOKMARKS_PATH = '/me?tab=bookmarks';
export const ME_LIKES_PATH = '/me?tab=likes';

// ?add= / ?a= の形: <名前>/<publicId> だけ (名前は利用者名の形・publicId は英数10文字)。合わなければ空。
const ADD_RE = /^([a-z0-9-]{3,30})\/([0-9A-Za-z]{10})\/?$/;
export function parseBookmarkAdd(raw) {
    const m = String(raw || '').match(ADD_RE);
    return m ? `https://bookshelf.asayake.org/${m[1]}/${m[2]}/` : '';
}
