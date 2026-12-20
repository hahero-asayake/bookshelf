// 公開配信の安全ヘッダ (script 無し CSP・nosniff・no-cookie)。
// hub Worker (旧 /public/<siteId>/) と bookshelf-cdn Worker (新 /<username>/<publicId>/) の
// 両方が同じ安全根拠 (09 §10.7 の4不変条件) で配信するため、実体をここに集約して共有する。
// 公開ページ・記事・画像の Cache-Control。エッジ (Cache API) の写しの寿命もこの max-age で決まる。
export const PAGE_CACHE_CONTROL = 'public, max-age=60';

const SERVE_CSP = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function serveHeaders(ct, etag) {
    const h = {
        'Content-Type': ct,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': SERVE_CSP,
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': PAGE_CACHE_CONTROL
    };
    if (etag) h['ETag'] = etag;
    return h;
}

// 記事のページ専用 (イシュー#979): 上の CSP に、同じオリジンのスキ・ブックマークの枠 (/reader-actions) の道1本だけを足す。
// script は今どおり動かない (script-src を足さない)。他の配信 (画像・一覧) は serveHeaders のまま。
export function articlePageCsp(origin) {
    return `${SERVE_CSP}; frame-src ${origin}/reader-actions`;
}
export function articlePageHeaders(ct, etag, origin) {
    return { ...serveHeaders(ct, etag), 'Content-Security-Policy': articlePageCsp(origin) };
}

// 404/451/tombstone など「検索に出したくない応答」用。serveHeaders() に X-Robots-Tag: noindex を足す
// (イシュー#247 決裁4)。200 (実際に配信するページ) には付けない。
export function noindexHeaders(ct) {
    return { ...serveHeaders(ct), 'X-Robots-Tag': 'noindex' };
}

export function contentType(path) {
    if (path.endsWith('.html')) return 'text/html; charset=utf-8';
    if (path.endsWith('.css')) return 'text/css; charset=utf-8';
    if (path.endsWith('.json')) return 'application/json; charset=utf-8';
    if (path.endsWith('.svg')) return 'image/svg+xml';
    if (path.endsWith('.png')) return 'image/png';
    if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
    return 'application/octet-stream';
}

// Cache API (caches.default.match) の写し (HIT) を返す応答に組み直す (イシュー#882)。
// zone の Browser Cache TTL (既定4時間=14400) が cache.match の写しの max-age を書き換えるため、
// そのまま返すとブラウザが最長4時間問い合わせなくなる。入れた時の値 (cacheControl) に付け直す。
// ETag・Age・CF-Cache-Status 等の他の頭はそのまま残す。HEAD なら本文は null。
// cf-worker の cache.match( は全部ここを通す (tests/unit/cache-hit-headers-882.test.js の走査が数を突き合わせる)。
export function cachedResponse(cached, method, cacheControl) {
    const headers = new Headers(cached.headers);
    headers.set('Cache-Control', cacheControl);
    return new Response(method === 'HEAD' ? null : cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers
    });
}
