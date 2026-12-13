// 記事の閲覧数 (イシュー#914)。配信 Worker (bookshelf-cdn) がする唯一の書き込み。
// ======================================================================================
// 配信 Worker は ADR-076 で「読むだけ」。例外はこのファイルの閲覧数の加算1つだけ。
// 書き込み先は article_views と article_views_daily の2表だけ (tests/unit/view-count-914.test.js が
// bookshelf-cdn.js から import を辿った全ファイルを走査して縛る)。
// 持つのは数だけ。IP・User-Agent・Cookie・誰が見たかは持たない (表に列が無い)。
// 応答は待たない・変えない (ctx.waitUntil)。数える処理が落ちても、配る応答には影響しない。

/** 1日 (JST) に数える上限。越えた日は数えない (D1 の1日の上限に当たるとハブ全体の D1 が止まるため)。 */
export const DAILY_VIEW_CAP = 20000;

/** 数えない UA の語 (大小無視)。人が読むアプリ内ブラウザ (LINE 等) は入れない。 */
export const BOT_UA_RE = /bot|crawl|spider|slurp|preview|headless|lighthouse|curl|wget|python|node-fetch|node\.js|undici|axios|go-http-client|facebookexternalhit|okhttp|java\/|libwww|scrapy|phantom|whatsapp|pingdom|uptime/i;

/** 記事ページの道：/<名前>/<publicId>/ と /<名前>/<publicId>/index.html (publicId は hub の PUBLIC_ID_PATH と同じ形)。 */
export const ARTICLE_PATH_RE = /^\/([a-z0-9-]{3,30})\/([0-9A-Za-z]{10})\/(?:index\.html)?$/;

const PREFETCH_RE = /prefetch|prerender|preview/i;

/** 数える要求か (純粋)。GET・UA・先読みの頭・request.cf の bot の欄だけを見る。 */
export function isCountableRequest(request) {
    if (!request || request.method !== 'GET') return false;
    const h = request.headers;
    const ua = h.get('User-Agent') || '';
    if (!ua || BOT_UA_RE.test(ua)) return false;
    for (const name of ['Sec-Purpose', 'Purpose', 'X-Purpose', 'X-Moz']) {
        const v = h.get(name);
        if (v && PREFETCH_RE.test(v)) return false;
    }
    const cf = request.cf;
    if (cf && cf.botManagement && cf.botManagement.verifiedBot === true) return false;
    if (cf && typeof cf.verifiedBotCategory === 'string' && cf.verifiedBotCategory) return false;
    return true;
}

/** 記事ページの道か (純粋)。当たれば { username, publicId }。 */
export function articleOf(pathname) {
    const m = ARTICLE_PATH_RE.exec(pathname || '');
    return m ? { username: m[1], publicId: m[2] } : null;
}

/** JST の日 'YYYY-MM-DD' (純粋)。client_errors.day と同じ形。 */
export function jstDay(ms) {
    return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 1回数える。投げない。siteId を渡されたら KV を読まない (MISS の道)。
 * @returns {Promise<'counted'|'skip:no-db'|'skip:no-account'|'skip:cap'|'skip:error'>}
 */
export async function countView(env, { username, publicId, siteId = null, now = Date.now() }) {
    try {
        if (!env || !env.DB) return 'skip:no-db';
        let sid = siteId;
        if (!sid) {
            const rec = await env.KV.get(`uname:${username}`, 'json');
            if (!rec || rec.tombstone || rec.movedTo || !rec.siteId) return 'skip:no-account';
            sid = rec.siteId;
        }
        const day = jstDay(now);
        const all = await env.DB.prepare(
            "SELECT views FROM article_views_daily WHERE site_id = '*' AND public_id = '*' AND day = ?1"
        ).bind(day).first();
        if (all && Number(all.views) >= DAILY_VIEW_CAP) return 'skip:cap';
        await env.DB.batch([
            env.DB.prepare(
                "INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES ('*', '*', ?1, 1) " +
                'ON CONFLICT(site_id, public_id, day) DO UPDATE SET views = views + 1'
            ).bind(day),
            env.DB.prepare(
                'INSERT INTO article_views (site_id, public_id, views, first_at, last_at) VALUES (?1, ?2, 1, ?3, ?3) ' +
                'ON CONFLICT(site_id, public_id) DO UPDATE SET views = views + 1, last_at = excluded.last_at'
            ).bind(sid, publicId, now),
            env.DB.prepare(
                'INSERT INTO article_views_daily (site_id, public_id, day, views) VALUES (?1, ?2, ?3, 1) ' +
                'ON CONFLICT(site_id, public_id, day) DO UPDATE SET views = views + 1'
            ).bind(sid, publicId, day)
        ]);
        return 'counted';
    } catch (e) {
        // 種類だけ残す (URL・UA は書かない)
        console.warn('view-count failed', e && e.name);
        return 'skip:error';
    }
}

/** 配信の口から呼ぶ入口。数える要求で記事ページの道なら ctx.waitUntil(countView(...))。応答は待たない。 */
export function countArticleView(request, env, ctx, { pathname, siteId = null }) {
    try {
        if (!env || !env.DB || !ctx || typeof ctx.waitUntil !== 'function') return;
        const art = articleOf(pathname);
        if (!art || !isCountableRequest(request)) return;
        ctx.waitUntil(countView(env, { ...art, siteId }));
    } catch (_) { /* 配る応答に影響させない */ }
}
