// robots.txt / sitemap.xml 生成 (bookshelf-cdn.js 用・イシュー#247 決裁4)。
// ユーザーページの掲載対象は KV `uname:<username>` を列挙して決める (username→siteId 解決に既に
// 使っている索引をそのまま使い回す。新しい索引は増やさない)。件数上限は KV.list() の1呼び出し上限
// (1000件) をそのまま採用する(ローンチ前の登録者数はこれで十分足りる規模。超えたらページング対応が要る)。
// /top (S7・イシュー#269で追加) と /about (紹介ページ・イシュー#913) は常設の公開ページなので無条件で載せる (D1 問い合わせ不要)。

export function buildRobotsTxt(origin) {
    return `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;
}

// 1件のuname:レコードを、Sitemapに載せてよいか判定する。
// 除外: 退会(tombstone)・改名済み(movedTo、新username側だけ載せる)・停止(report:suspended)・
//       siteId未設定・R2にindex.htmlが無い(=公開記事が1件も無い「非公開」相当、ADR-104前提の
//       article.published単位の公開判定と整合: 何も公開していなければsites/配下に何も出力されない)・
//       一覧に出さない印 (unlisted: true。運営のテスト専用アカウント用に運営が KV を直接書く。公開URLでの
//       配信は続けるが、トップも記事も載せない。ハブの索引登録・bookshelf-cdn の noindex と同じ印)。
async function isSitemapEligible(env, rec) {
    if (!rec || rec.tombstone || rec.movedTo || !rec.siteId || rec.unlisted === true) return false;
    const reportRec = await env.KV.get(`report:${rec.siteId}`, 'json');
    if (reportRec && reportRec.status === 'suspended') return false;
    const obj = await env.BUCKET.head(`sites/${rec.siteId}/index.html`);
    if (!obj) return false;
    return true;
}

// siteId配下の「公開中」の記事 (publicId) 一覧 (イシュー#959 step4)。sitemap と、記事のページの箱の「記事 N件」が
// 同じこの判定を使う＝配信と同じ判定: sites/<siteId>/<publicId>/index.html が在る物だけ。
// og.png だけ残った記事 (公開の途中・取り消しの途中) は載せない。案A' (#953) では公開していない記事 (pushed/ だけの物) は
// sites/ に無いので、D1 を読まずに R2 だけで決まる。本棚トップの sites/<siteId>/index.html・profile.json・アイコンは2段でないので混ざらない。
// delimiter 無しの list で鍵を拾う (1ページ 1000 件・cursor で続きを読む・上限 MAX_LIST_PAGES ページ)。
const MAX_LIST_PAGES = 10;
export async function listPublishedArticleIds(bucket, siteId) {
    const prefix = `sites/${siteId}/`;
    const ids = [];
    let cursor;
    for (let i = 0; i < MAX_LIST_PAGES; i++) {
        const res = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) });
        for (const o of (res && res.objects) || []) {
            const m = /^([^/]+)\/index\.html$/.exec(String(o.key || '').slice(prefix.length));
            if (m) ids.push(m[1]);
        }
        if (!res || !res.truncated || !res.cursor) break;
        cursor = res.cursor;
    }
    return ids;
}

export async function buildSitemapXml(env, origin) {
    const list = await env.KV.list({ prefix: 'uname:', limit: 1000 });
    const urls = [`${origin}/top`, `${origin}/about`];
    for (const key of list.keys) {
        const username = key.name.slice('uname:'.length);
        const rec = await env.KV.get(key.name, 'json');
        if (!(await isSitemapEligible(env, rec))) continue;
        const encodedUser = encodeURIComponent(username);
        urls.push(`${origin}/${encodedUser}/`);
        // 記事URL (T11・イシュー#335決裁) も載せる。一覧取得に失敗しても本棚トップ分は出す(1記事の読み取り失敗で全体を落とさない)。
        try {
            const publicIds = await listPublishedArticleIds(env.BUCKET, rec.siteId);
            for (const publicId of publicIds) urls.push(`${origin}/${encodedUser}/${encodeURIComponent(publicId)}/`);
        } catch (_) { /* 記事一覧の取得失敗時は本棚トップURLのみ載せる */ }
    }
    const items = urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`;
}
