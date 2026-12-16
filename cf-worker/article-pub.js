// 記事ごとの公開の状態 (D1 article_pub) と「公開中」の条件の1か所 (イシュー#958・GitHub 型の分担の2本目)。
//
// 公開の状態 (article_pub.state):
//   published = 公開中   (配信の物が R2 sites/<siteId>/<publicId>/ に在る)
//   private   = 非公開   (push 済み。物は R2 pushed/<siteId>/<publicId>/ にだけ在る)
//   pending   = 公開待ち (push を受けたが公開へ進めていない。門 (名前が空・URL の名前が未設定) で留めた等)
// article_pub に行が無い記事は「公開中」とみなす (#958 より前に公開した記事。データは動かさない)。
//
// 「公開中」= sites.status='active' AND sites.hidden=0 AND 状態が published。
// D1 の一覧・タグ・ブックマーク・通報の対象は、この条件 (liveArticleCond / isLive) だけを読む＝条件を直書きしない。
// R2 を読む所 (配信・/public・sitemap 等) はこの条件を読まない (案A'＝置き場で分ける。公開中の物だけが sites/ に在る)。
// unlisted の人は sites に行を持たない＝状態は article_pub にだけ在る (sites に列を足さない理由)。

export const PUB_STATES = Object.freeze(['published', 'private', 'pending']);
export const PUB_DEFAULT_STATE = 'published';   // article_pub に行が無い記事の状態

const ALIAS_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
function checkAlias(alias) {
    if (!ALIAS_RE.test(String(alias || ''))) throw new Error(`article-pub: bad alias ${alias}`);
    return alias;
}

// sites の行 (別名 alias) の公開の状態を返す SQL の式。行が無ければ 'published'。
export function pubStateSql(alias = 's') {
    const a = checkAlias(alias);
    return `COALESCE((SELECT ap.state FROM article_pub ap WHERE ap.uid = ${a}.uid AND ap.public_id = ${a}.public_id), '${PUB_DEFAULT_STATE}')`;
}

// 「公開中」の SQL の条件 (WHERE / JOIN ON に足す断片)。alias は sites の別名 (別名なしなら 'sites')。
export function liveArticleCond(alias = 's') {
    const a = checkAlias(alias);
    return `${a}.status = 'active' AND ${a}.hidden = 0 AND ${pubStateSql(a)} = '${PUB_DEFAULT_STATE}'`;
}

// 状態だけの判定 (sites に行が無い記事＝unlisted の人の記事にも使う)。null/undefined は行が無い＝公開中。
export function isPublishedState(state) {
    return (state == null ? PUB_DEFAULT_STATE : String(state)) === PUB_DEFAULT_STATE;
}

// JS の「公開中」の判定。row = { status, hidden, state } (state は pubStateSql で引いた値か、行が無ければ省く)。
export function isLive(row) {
    if (!row) return false;
    return row.status === 'active' && !Number(row.hidden) && isPublishedState(row.state);
}

// D1 から1記事の状態を読む。行が無ければ 'published'。
export async function readArticleState(env, uid, publicId) {
    const row = await env.DB.prepare(`SELECT state FROM article_pub WHERE uid = ?1 AND public_id = ?2`)
        .bind(String(uid), String(publicId)).first();
    return row && row.state ? row.state : PUB_DEFAULT_STATE;
}

// 切り替え: push の受け口と公開の新しい道を通すか。既定 (どちらも空) は今の動き。
//   PUSH_SPLIT='all'     → 全員
//   PUSH_SPLIT_UIDS      → (secret) カンマ区切りの uid に在る人だけ。uid は公開リポジトリに書けないため secret に置く
export function isPushSplit(env, uid) {
    if (!env) return false;
    if (String(env.PUSH_SPLIT || '').trim() === 'all') return true;
    if (!uid) return false;
    return String(env.PUSH_SPLIT_UIDS || '').split(',').map(s => s.trim()).filter(Boolean).includes(String(uid));
}
