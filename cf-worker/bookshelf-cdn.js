// bookshelf.asayake.org 配信専用 Worker (S6・ADR-076・設計書 09 §11.7「Worker 構成」)
// ======================================================================================
// hub.asayake.org (認証・課金・私的同期) とは別 Worker に分離する。理由:
//   - 配信ロジック (pathname→R2 lookup→返す、認証なし) と hub の複雑な API を混在させない
//   - KV/R2 は read-only の最小権限で bind する (plan:/stripe:/管理者権限などは持たせない)
//   - デプロイの独立性 (配信ロジックの変更が hub API の再デプロイを要求しない)
//
//   GET https://bookshelf.asayake.org/<username>/<publicId>/  → KV uname:<username> で siteId 解決
//                                                                 → R2 sites/<siteId>/<publicId>/index.html
//   GET https://bookshelf.asayake.org/<username>/              → R2 sites/<siteId>/index.html (プロフィール/一覧)
//
//   GET https://bookshelf.asayake.org/top                       → 全ユーザー横断の公開記事一覧 (SSR・S7・イシュー#269)
//   GET https://bookshelf.asayake.org/about                     → 紹介ページ (固定の頁・D1/KV を読まない・イシュー#913)
//   GET https://bookshelf.asayake.org/about/writing             → 記事の書き方 (枠だけ・noindex・中身は #924)
//   GET https://bookshelf.asayake.org/top.js                    → /top のバナーを送る script (イシュー#913)
//   GET https://bookshelf.asayake.org/go/<siteId>/<asin>        → hub の同じ道へ 302 (記事の中の本のリンク・イシュー#699)
//
// env バインディング (wrangler.bookshelf.toml, read-only 運用):
//   BUCKET   R2 bucket (asayake-hub と同一。sites/ のみ参照)
//   KV       KV namespace (asayake-hub と同一。uname:/uid:/site:/report: のみ参照、書込は行わない)
//   DB       D1 (asayake-hub と同一。/top の一覧表示を参照。書込は記事の閲覧数の加算だけ (view-count.js・イシュー#914)。
//            ADR-076 の「読むだけ」の唯一の例外で、ほかの書き込みが無い事を tests/unit/view-count-914.test.js が走査する)
//
// 予約語・除外パスは reserved-usernames.js を hub 側 (POST /username) と共有する。

import { serveHeaders, articlePageHeaders, contentType, noindexHeaders, cachedResponse, PAGE_CACHE_CONTROL } from './serve-headers.js';
import { withReaderActionsFrame, readerActionsEtag, renderReaderActions, renderReaderActionsScript, readerActionsCsp } from './reader-actions.js';

// robots.txt / sitemap.xml の Cache-Control (入れる時と HIT で付け直す時に共有・イシュー#882)
const SEO_CACHE_CONTROL = 'public, max-age=3600';
import { isReservedTopLevel } from './reserved-usernames.js';
import { suspendedResponse } from './suspended-page.js';
import { isArticlePage, servedArticlePart } from './author-part.js';
import { buildRobotsTxt, buildSitemapXml } from './seo.js';
import { renderTopPage, TOP_SCRIPT, hubLoginConf, hubBuiltPageCsp } from './top-page.js';
import { renderAboutPage, renderWritingPage } from './about-page.js';
import { renderReportPage, renderReportScript, reportPageCsp, reportTargetInfo } from './report-page.js';
import { lookupReportTarget } from './report-target.js';
import { ME_BOOKMARKS_PATH, ME_LIKES_PATH } from './bookmarks-page.js';
import { renderLikePage, renderLikeScript, likePageCsp } from './like-page.js';
import { notFoundPageResponse } from './not-found-page.js';
import { withReadsBand, readsBandEtag, withAppEntry, appEntryEtag } from './article-band.js';
import { countArticleView } from './view-count.js';
import { buildUserPageData, renderUserPage, userPageEtag, userPageRecState, isSiteSuspended, publicPersonOf, likedArticlesOf } from './user-page.js';
import { renderMePage, renderMeScript, mePageCsp } from './me-page.js';

// 利用者のページをハブが組んで配る (イシュー#963)。null を返したら呼び手は今の道 (R2 の index.html) へ進む。
// noTexts: true＝門 (texts_at>0) を通さない形 (R2 に一覧の無い人のトップ・イシュー#973)。
async function serveHubUserPage(request, env, ctx, { url, pathname, rec, siteId, username, slash, cache, cacheKey, noTexts = false }) {
    let data;
    try {
        data = await buildUserPageData(env, { uid: rec.uid, siteId, username, noTexts });
    } catch (e) {
        console.warn('[user-page] 組めないので今の道へ:', e && e.message);
        return null;
    }
    if (!data) return null;
    // 札・アイコンのリンクは相対 (./<publicId>/)＝末尾 / の無い /<名前> は /<名前>/ へ送る
    if (slash < 0) {
        return new Response(null, { status: 301, headers: { 'Location': `${url.origin}/${encodeURIComponent(username)}/`, 'Cache-Control': 'no-store' } });
    }
    // スキした記事 (イシュー#979・問2 A)：名前を出す判定 (publicPersonOf) に当たる人だけ。20本ずつ・続きは ?likes=<cursor>
    let liked = null;
    try {
        if (await publicPersonOf(env, rec.uid)) liked = await likedArticlesOf(env, rec.uid, { cursor: url.searchParams.get('likes') || '' });
    } catch (e) {
        console.warn('[user-page] スキした記事を読めない:', e && e.message);
    }
    const html = renderUserPage({ username, origin: url.origin, login: hubBuiltPageCsp(url.origin, env) ? hubLoginConf(env) : null, ...data, liked });
    const headers = serveHeaders('text/html; charset=utf-8', userPageEtag(data, html));
    // ハブが組むページなので /top と同じ頭の部品 (/top.js 1本) を動かす (イシュー#1005)。書いた人の物を配る応答は既定の script 無しのまま
    const csp = hubBuiltPageCsp(url.origin, env);
    if (csp) headers['Content-Security-Policy'] = csp;
    // 記事0本の人も開ける (ユーザが居ればアクセスできる・ハヘロ 12/20)。中身はプロフィールと「記事 0本」だけ＝検索には出さない (noindex)。
    if (rec.unlisted === true || !data.articles.length) headers['X-Robots-Tag'] = 'noindex';
    const res = new Response(html, { headers });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cache.put(cacheKey, res.clone()));
    countArticleView(request, env, ctx, { pathname, siteId });
    return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
}

export default {
    async fetch(request, env, ctx) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response('method not allowed', { status: 405 });
        }
        const url = new URL(request.url);
        const pathname = url.pathname;

        // robots.txt / sitemap.xml (イシュー#247 決裁4)。reserved-usernames.js の EXCLUDED_PATHS に
        // 含まれるため isReservedTopLevel は true になる = 下の予約語チェックより前で捌く必要がある。
        // sitemap.xml は利用者ごとに KV.list + R2.head を行うため Cache API でキャッシュする
        // (②差し戻し2026-09-30)。鍵は URL のみ (クエリ/ヘッダ無視)。停止・退会の反映が最大
        // max-age (1時間) 遅れる点は 09_公開システム設計 に明記する (下記コミットで追記)。
        if (pathname === '/robots.txt' || pathname === '/sitemap.xml') {
            const cache = caches.default;
            const cacheKey = new Request(url.origin + pathname, { method: 'GET' });
            const cachedSeo = await cache.match(cacheKey);
            if (cachedSeo) return cachedResponse(cachedSeo, request.method, SEO_CACHE_CONTROL);

            const res = pathname === '/robots.txt'
                ? new Response(buildRobotsTxt(url.origin), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': SEO_CACHE_CONTROL } })
                : new Response(await buildSitemapXml(env, url.origin), { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': SEO_CACHE_CONTROL } });
            if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cache.put(cacheKey, res.clone()));
            return res;
        }

        // ルート / は読む場の入口 /top へ移す (イシュー#1009・②の決め1。前は素の字の 404)。クエリは持ち越さない
        if (pathname === '/') return Response.redirect(`${url.origin}/top`, 301);

        const rest = decodeURIComponent(pathname.slice(1)); // 先頭の '/' を落とす
        const slash = rest.indexOf('/');
        const username = slash < 0 ? rest : rest.slice(0, slash);
        let sub = slash < 0 ? '' : rest.slice(slash + 1);

        // /top (全ユーザー横断の公開記事一覧) は S7 で実装済み。予約語チェックより前で捌く (専用ページを持つ
        // 予約語は /top・/about・/report・/bookmarks・/like だけ。他は下の 404)。クエリ (?tag=/?cursor=) 付きも同じ扱い。
        if (username === 'top') return renderTopPage(env, url);
        // /about (紹介ページ・イシュー#913): D1 も KV も読まない固定の頁。/about/ も同じ頁。/about/x は下の予約語の 404。
        if (username === 'about' && !sub) return renderAboutPage(url, env);
        // /about/writing (記事の書き方・#913 で枠と道だけ作る。中身は #924)。それ以外の /about/x は下の予約語の 404。
        if (username === 'about' && (sub === 'writing' || sub === 'writing/')) return renderWritingPage(url, env);
        // /top.js (/top のバナーを送る script・#913)。/top の CSP は自前の script だけ許す
        if (username === 'top.js') {
            return new Response(TOP_SCRIPT, {
                headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=3600' }
            });
        }

        // /report (通報専用ページ・イシュー#408): ハブのオリジン上でログイン〜送信まで完結させる。
        // /public (ユーザー公開ページ) の CSP (ADR-032) には手を入れず、この1ページだけ専用 CSP を被せる。
        // HUB_API_ORIGIN・GOOGLE_CLIENT_ID は wrangler.bookshelf.toml の vars (未設定時は空文字で安全側: 対象
        // URL が読めてもログインボタンが描画されず、フォームへ進めない=誤って緩い CSP だけが出ることはない)。
        if (username === 'report' && !sub) {
            const target = url.searchParams.get('target') || '';
            // 対象の名前 (イシュー#862): 記事か利用者の頁の形の時だけ KV/D1 を読む。引けない・例外は null＝名前の行なし
            const targetName = target.length <= 500 ? await lookupReportTarget(env, target, reportTargetInfo(target).kind) : null;
            const html = renderReportPage({ target, googleClientId: env.GOOGLE_CLIENT_ID || '', targetName, hubApiOrigin: env.HUB_API_ORIGIN || 'https://hub.asayake.org' });
            // serveHeaders()/noindexHeaders() は ADR-032 の script 無し CSP を既定で持つため、ここでは使わず
            // 個別に組む (script-src 無しの既定で上書きされ、専用 CSP が効かなくなる事故を避けるため)。
            return new Response(html, {
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer',
                    'Content-Security-Policy': reportPageCsp(env.HUB_API_ORIGIN || 'https://hub.asayake.org'),
                    'Cache-Control': 'no-store',
                    'X-Robots-Tag': 'noindex'
                }
            });
        }
        if (username === 'report.js') {
            return new Response(renderReportScript(env.HUB_API_ORIGIN || 'https://hub.asayake.org'), {
                headers: {
                    'Content-Type': 'application/javascript; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': 'public, max-age=3600'
                }
            });
        }

        // /bookmarks (旧ブックマークのページ・イシュー#914) はイシュー#979 で無くした＝一覧と取り消しは管理画面のタブへ寄せた。
        // 古い URL (/bookmarks・/bookmarks?add=) は管理画面の「ブックマークした記事」へ 302。/bookmarks.js は下の予約語の 404。
        if (username === 'bookmarks' && !sub) return redirectNoStore(new URL(ME_BOOKMARKS_PATH, url).toString());

        // /me (管理画面・イシュー#962): /bookmarks と同じ形 (専用の CSP・no-store・noindex)。KV も D1 も読まない
        // (データはページの script が hub の切り替え PUSH_SPLIT の裏の口へ送る)。?tab= は形を見るだけ。/me/x は下の予約語の 404。
        if (username === 'me' && !sub) {
            const html = renderMePage({ tab: url.searchParams.get('tab') || '', googleClientId: env.GOOGLE_CLIENT_ID || '', hubApiOrigin: env.HUB_API_ORIGIN || 'https://hub.asayake.org' });
            return new Response(html, {
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer',
                    'Content-Security-Policy': mePageCsp(env.HUB_API_ORIGIN || 'https://hub.asayake.org'),
                    'Cache-Control': 'no-store',
                    'X-Robots-Tag': 'noindex'
                }
            });
        }
        if (username === 'me.js') {
            return new Response(renderMeScript(env.HUB_API_ORIGIN || 'https://hub.asayake.org'), {
                headers: {
                    'Content-Type': 'application/javascript; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': 'public, max-age=3600'
                }
            });
        }

        // /like (スキのページ・イシュー#925): /bookmarks と同じ形 (専用の CSP・no-store・noindex)。KV も D1 も読まない
        // (数を読む・付ける・外すはページの script が hub へ送る)。?add= / ?a= は形を見るだけ。
        if (username === 'like' && !sub) {
            // クエリ (?a= / ?add=) が無い /like は管理画面の「スキした記事」へ (イシュー#979)
            if (!url.searchParams.get('a') && !url.searchParams.get('add')) return redirectNoStore(new URL(ME_LIKES_PATH, url).toString());
            const html = renderLikePage({ add: url.searchParams.get('add') || '', a: url.searchParams.get('a') || '', googleClientId: env.GOOGLE_CLIENT_ID || '', hubApiOrigin: env.HUB_API_ORIGIN || 'https://hub.asayake.org' });
            return new Response(html, {
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer',
                    'Content-Security-Policy': likePageCsp(env.HUB_API_ORIGIN || 'https://hub.asayake.org'),
                    'Cache-Control': 'no-store',
                    'X-Robots-Tag': 'noindex'
                }
            });
        }
        // /reader-actions (記事のページの中の枠・イシュー#979): 同じオリジンの中でだけ枠にできる (frame-ancestors 'self')。
        // HTML は数も鍵も持たない (誰が開いても同じ) ＝短く置いてよい。?a= の形が違えば 404。KV も D1 も読まない。
        if (username === 'reader-actions' && !sub) {
            const html = renderReaderActions({ a: url.searchParams.get('a') || '', c: url.searchParams.get('c') || '', googleClientId: env.GOOGLE_CLIENT_ID || '' });
            if (!html) return new Response('Not found', { status: 404, headers: noindexHeaders('text/plain') });
            return new Response(html, {
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Referrer-Policy': 'no-referrer',
                    'Content-Security-Policy': readerActionsCsp(env.HUB_API_ORIGIN || 'https://hub.asayake.org'),
                    'Cache-Control': 'public, max-age=60',
                    'X-Robots-Tag': 'noindex'
                }
            });
        }
        if (username === 'reader-actions.js') {
            return new Response(renderReaderActionsScript(env.HUB_API_ORIGIN || 'https://hub.asayake.org'), {
                headers: {
                    'Content-Type': 'application/javascript; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': 'public, max-age=3600'
                }
            });
        }
        if (username === 'like.js') {
            return new Response(renderLikeScript(env.HUB_API_ORIGIN || 'https://hub.asayake.org'), {
                headers: {
                    'Content-Type': 'application/javascript; charset=utf-8',
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': 'public, max-age=3600'
                }
            });
        }

        // /go/<siteId>/<asin> (公開ページの本のリンク・イシュー#699): 記事はこの Worker が配信するので、記事の中の
        // 本のリンク (先頭が / の相対パス) はこのオリジンに届く。行き先 (プランとタグ) を決めるのは hub の /go
        // (asayake-hub.js handleGo) だけにして、ここは同じ道へ 302 で送るだけにする = KV を読まない・タグを持たない
        // (冒頭の最小権限のとおり)。形の検査と応答のヘッダは handleGo と同じ。形が違えば下の予約語の 404 に落ちる。
        if (username === 'go') {
            const cut = sub.indexOf('/');
            const siteId = cut < 0 ? '' : sub.slice(0, cut);
            const asin = cut < 0 ? sub : sub.slice(cut + 1);
            if (siteId && /^[A-Za-z0-9]{8,14}$/.test(asin)) {
                return new Response(null, {
                    status: 302,
                    headers: {
                        'Location': `${env.HUB_API_ORIGIN || 'https://hub.asayake.org'}/go/${encodeURIComponent(siteId)}/${asin}`,
                        'Cache-Control': 'no-store',
                        'Referrer-Policy': 'strict-origin-when-cross-origin'
                    }
                });
            }
        }

        // 頁の 404 は読む場の頭つきのページ (イシュー#1009・問2「直す」)。status 404・noindex・意味は前と同じ
        if (!username) return notFoundPageResponse(request.method);
        if (isReservedTopLevel(username)) {
            // ①②いずれの予約語も専用ページを持たない (/top・/about・/report・/bookmarks・/like は上で処理済み)
            return notFoundPageResponse(request.method);
        }
        if (username.split('/').some(s => s === '..') || sub.split('/').some(s => s === '..')) {
            return new Response('bad path', { status: 400 });
        }

        const cache = caches.default;
        // 利用者のページの「スキした記事」の続き (?likes=<cursor>・イシュー#979) は別の写しに置く (他のクエリは今どおり捨てる)
        const likesCursor = (sub === '' || sub === 'index.html') && /^\d{1,6}$/.test(url.searchParams.get('likes') || '') ? url.searchParams.get('likes') : '';
        const cacheKey = new Request(url.origin + pathname + (likesCursor ? `?likes=${likesCursor}` : ''), { method: 'GET' });
        const cached = await cache.match(cacheKey);
        if (cached) {
            countArticleView(request, env, ctx, { pathname }); // 閲覧数 (HIT の道・イシュー#914)
            return cachedResponse(cached, request.method, PAGE_CACHE_CONTROL);
        }

        const rec = await env.KV.get(`uname:${username}`, 'json');
        // ページが開くかの判定は user-page.js userPageRecState の1か所 (スキした人の名前を出す判定と同じ・イシュー#979)
        const recState = userPageRecState(rec);
        // 名前が無い・退会済みアカウントの墓標 (hub の handleAccountDelete): 名前は他人へ渡さず、301 でも誰にも飛ばさない (#204)
        if (recState === 'missing' || recState === 'tombstone') return notFoundPageResponse(request.method);

        // 改名: 旧 username へのアクセスは新 username へ 301 (解放しない・なりすまし防止, 09 §10.3-v2)
        if (recState === 'moved') {
            return new Response(null, {
                status: 301,
                headers: { 'Location': `https://bookshelf.asayake.org/${rec.movedTo}/${sub}`, 'Cache-Control': 'no-store' }
            });
        }

        const siteId = rec.siteId;
        if (recState !== 'ok') return notFoundPageResponse(request.method);

        if (await isSiteSuspended(env, siteId)) {
            return suspendedResponse();
        }

        // 利用者のページをハブが組む (イシュー#963・切り替え USER_PAGE_FROM_HUB・既定 "0")。門は #959 と同じ (texts_at>0)。
        // 組めない (行無し・texts_at=0・例外) 時は下の今の道 (端末の index.html) のまま。記事0本の人もプロフィールと「記事 0本」で出す (noindex)。
        if ((sub === '' || sub === 'index.html') && env.USER_PAGE_FROM_HUB === '1' && env.DB && rec.uid) {
            const hubPage = await serveHubUserPage(request, env, ctx, { url, pathname, rec, siteId, username, slash, cache, cacheKey });
            if (hubPage) return hubPage;
        }

        const isTop = sub === '' || sub === 'index.html';
        if (sub === '' || sub.endsWith('/')) sub += 'index.html';
        const obj = await env.BUCKET.get(`sites/${siteId}/${sub}`);
        if (!obj) {
            // 一覧 (index.html) を一度も書いていない人のトップも開ける (ユーザが居ればアクセスできる・ハヘロ 12/20・イシュー#973)。
            // 切り替え USER_PAGE_FROM_HUB に依らずハブが組む＝名前とアイコン・公開中の記事の札 (0本なら「記事 0本」)。組めなければ今と同じ 404。
            if (isTop && env.DB && rec.uid) {
                const hubPage = await serveHubUserPage(request, env, ctx, { url, pathname, rec, siteId, username, slash, cache, cacheKey, noTexts: true });
                if (hubPage) return hubPage;
            }
            // 頁 (.html) は読む場の頭つきの 404・絵や CSS 等は前の素の字のまま
            return sub.endsWith('.html') ? notFoundPageResponse(request.method) : new Response('Not found', { status: 404, headers: noindexHeaders('text/plain') });
        }

        // 記事のページは書いた人の部品を差し込んで配る (イシュー#896)。ETag は記事の版.部品の版
        // 切り替え PROFILE_FROM_D1 が入で D1 の行が移行済みなら D1 から組む・それ以外は profile.json (イシュー#959 step4)
        const part = isArticlePage(sub) ? await servedArticlePart(env, siteId, obj, { uid: rec.uid, username, origin: url.origin }) : null;
        let body = part ? part.body : obj.body;
        let etag = part ? part.etag : obj.httpEtag;
        // 記事のページにスキ・ブックマークの枠 (/reader-actions) を1つ足す (イシュー#979・当てる所が1か所の時だけ・当たらなければ素通し)。
        // 数は枠が hub から読む＝ここでは D1 を読まない。記事のページの CSP は frame-src の道1本だけを足す (script は動かないまま)。
        if (isArticlePage(sub)) {
            const raw = part ? part.body : (typeof obj.text === 'function' ? await obj.text() : null);
            // 上の「Asayake Reads」の帯 (イシュー#1005・配る時に差し込む＝公開し直さずに出る)。読む場が記事として配る応答なら
            // 置き場 (ブックマーク・スキのリンク／#979 の枠) の有無に依らず出す。下の置き場の塊とは別の行＝塊を置き換える時も帯の2行 (withReadsBand・readsBandEtag) は残す。
            const html = withReadsBand(raw);
            if (typeof html === 'string' && html !== raw) etag = readsBandEtag(etag);
            if (typeof html === 'string') {
                const publicId = sub.slice(0, sub.indexOf('/'));
                const withFrame = withReaderActionsFrame(html, username, publicId, url.origin);
                if (withFrame !== html) etag = readerActionsEtag(etag);
                // 記事の下のアプリへの入口の行 (イシュー#1009・枠の後・</article> の直前に1回)
                body = withAppEntry(withFrame);
                if (body !== withFrame) etag = appEntryEtag(etag);
            }
        }
        const headers = isArticlePage(sub) ? articlePageHeaders(contentType(sub), etag, url.origin) : serveHeaders(contentType(sub), etag);
        // 一覧に出さない印 (uname:<username>.unlisted === true。運営のテスト専用アカウント用に運営が KV を直接書く) の
        // アカウントは、配信は続けたまま検索に出さない (sitemap から外す seo.js・ハブの索引に載せない handlePublish と同じ印)。
        // ヘッダはキャッシュにも一緒に入る。印を付け外しした直後はキャッシュの max-age (60秒) だけ反映が遅れる。
        if (rec.unlisted === true) headers['X-Robots-Tag'] = 'noindex';
        const res = new Response(body, { headers });
        if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cache.put(cacheKey, res.clone()));
        countArticleView(request, env, ctx, { pathname, siteId }); // 閲覧数 (MISS の道・KV は読み直さない・イシュー#914)
        return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
    }
};

// 302 (転送先は毎回同じでも、旧ページの置き換えは後で変わり得る＝写しに残さない)
function redirectNoStore(location) {
    return new Response(null, { status: 302, headers: { 'Location': location, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}
