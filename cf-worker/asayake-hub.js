// Asayake Hub Worker  (参考実装 / リファレンス — ADR-032, 設計書 09 §10)
// =======================================================================
// hahero 運営の共有公開先 + 私的同期 (平文) を 1 つの Worker + R2 + KV で提供する。
// **単一ドメイン・パス分離** (origin 分離はしない。ADR-032 改訂 2026-06-14)。
//
//   配信 (公開):  GET  https://<HUB_DOMAIN>/public/<siteId>/...  → R2 sites/<siteId>/...  (誰でも・CSP)
//   投稿 (公開):  POST https://<HUB_DOMAIN>/publish              → sites/<siteId>/ を置換
//   私的同期:     GET/PUT/DELETE https://<HUB_DOMAIN>/data/<path> → data/<uid>/<path> (本人のみ・平文)
//   認証:         POST https://<HUB_DOMAIN>/session             → Google ID トークン検証 → ハブ公開キー発行
//   ログアウト:   POST https://<HUB_DOMAIN>/session/logout      → 呼んだ鍵自身 (key:・ukey:) だけを消す (#1005)
//
// 同一ドメインで安全な根拠 (この 4 不変条件を保つこと):
//   (1) ハブのドメインはアプリ配信元 (github.io) と別 → 公開ページはアプリと別 origin。
//   (2) 認証は Authorization: Bearer (cookie を使わない) → 公開ページに渡る ambient セッションが無い。
//   (3) /public は CSP `script-src 'none'` → 公開ページで JS が動かない (API を叩けない)。
//   (4) 私的データは /data の認証必須経路のみ。/public からは到達不能。
//   → JS を吐くスタイルを将来許可するなら、この前提が崩れるので origin 分離 or 厳格サニタイズを再検討。
//
// ⚠️ 未検証: API 契約と挙動の定義。**本番投入前に live infra で必ず実機検証**。
//   特に Google JWT 検証・私的 API の認可・パストラバーサル防止はセキュリティの要。
//
// env バインディング:
//   BUCKET           R2 bucket (sites/ と data/ を格納)
//   KV               KV namespace (キー/uid/通報)
//   GOOGLE_CLIENT_ID Google OAuth クライアント ID (ID トークンの aud 検証)
//   HUB_DOMAIN       ハブの単一ホスト名 (例 "asayake.app")。公開 URL の組立に使う
//   APP_ORIGIN       アプリ配信元 (CORS 許可。例 "https://hahero-asayake.github.io")
//   QUOTA_BYTES      1 ユーザの保存上限 (任意、既定 100MB = Free プラン。Plus は uid レコードで個別に引き上げ)
//   TOMBSTONE_SALT   (secret・本番では必須) 退会済み username の墓標に持たせる本人照合ハッシュの塩 (#204)。コード上は未設定でも
//                    動く (GOOGLE_CLIENT_ID で代替) が、公開値の塩では既知の Google sub から墓標を突き合わせられるので
//                    本番では `wrangler secret put TOMBSTONE_SALT` を deploy 前に行う (変更すると既存の墓標は取り戻せなくなる)。
//                    未設定のまま退会が走ると handleAccountDelete が console.warn を出す (挙動は変えない・設定漏れの検知用, #208)。
//   WRITE_LIMITER    (任意) ratelimit バインディング。書込 (PUT/DELETE/batch/publish) を uid/キー単位で制限
//                    し、Class A 書込暴走による課金事故を防ぐ (ADR-033)。未設定なら制限なし (本番では必須)。
//   OPERATOR_AFFILIATE_TAG (任意) ハブ公開ページの Amazon アフィタグ (Free / 解決不能時)。/go が解決して使う。
//                    空なら Free 公開は無印リンク (誤ったタグへの送客を防ぐ)。タグ正本はここで一元管理 (ADR-034追補)。
//   PUSH_SPLIT       (任意・var) 'all' で全員に push の受け口と公開の新しい道を通す (イシュー#958・article-pub.js の isPushSplit)。
//                    空 (既定) は今の動き。
//   PUSH_SPLIT_UIDS  (任意・secret) カンマ区切りの uid。在る人だけ新しい道を通す (試しに一部の人だけ ON にする用)。
//                    uid は公開リポジトリに書けないため secret に置く (toml に書かない)。
//   --- 課金 (Stripe, ADR-035。未設定なら課金系は 503 を返し無効化) ---
//   STRIPE_SECRET_KEY      (secret) Stripe シークレットキー (sk_…)。Checkout / Portal セッション作成に使う。
//   STRIPE_WEBHOOK_SECRET  (secret) Webhook 署名シークレット (whsec_…)。/billing/webhook の署名検証。
//   STRIPE_PRICE_MONTHLY   (var)    月額プランの Price ID (price_…)。
//   STRIPE_PRICE_YEARLY    (var)    年額プランの Price ID (price_…)。
//   STRIPE_API_VERSION     (任意)   Checkout を叩く Stripe バージョン。既定 = Managed Payments のプレビュー版
//                    (2026-02-25.preview, ADR-037)。Stripe が版を上げたらここで追従。Webhook 側も同版にする。
//   PLUS_QUOTA_BYTES       (var)    Plus プランの保存上限 (既定 3GB)。Checkout 完了で uid レコードを引き上げる。
//   ADMIN_EMAILS           (secret) カンマ区切りの管理者メール。/admin/plan で特定アカウントを無料↔Plus に手動
//                    切替できる (Stripe を経由しない優待。ADR-038)。未設定なら /admin/plan は 403。
//   BACKUP                 (R2 binding・#235) 日次バックアップ専用の非公開バケット asayake-hub-backup。書込は scheduled だけが行う (公開しない)。
//                    未設定なら scheduled は何もコピーせず失敗として記録する。バックアップの失敗は REPORT_WEBHOOK_URL へ 1 行通知 (backup.js)。
//                    fetch は GET /backup-status からこのバケットの LATEST.json を読み取り専用で見る (#236・時刻と判定語のみ返す、中身は返さない)。
//   BACKUP_STALE_SECONDS   (var・任意) GET /backup-status の stale 判定閾値 (秒)。未設定なら既定 176400 (49h = Cron 周期 2 回分+1 時間)。
//                    stale の検証用に一時的に下げる想定 (#236)。
//   REPORT_WEBHOOK_URL     (secret) 通報を受けたときにハヘロへ知らせる Discord webhook の URL (ADR-099)。未設定でも通報は受け付け、
//                    通知だけ省く (console.warn)。/admin/reports などの通報審査 API は ADMIN_EMAILS の管理者だけが使える。
//
// コスト防御 (ADR-033, 収益化分析):
//   ① Class A 書込暴走 → WRITE_LIMITER で書込系を Bearer キー単位にレート制限 (KV/R2 参照前に弾く)。
//   ② 公開 Class B 読取テール → /public を Cache API (caches.default) でキャッシュし R2 読取を間引く。

import { serveHeaders, contentType, noindexHeaders, cachedResponse, PAGE_CACHE_CONTROL } from './serve-headers.js';
import { isValidUsername, isReservedTopLevel } from './reserved-usernames.js';
import { scheduledBackup } from './backup.js';
import { isArticlePage, servedArticlePart } from './author-part.js';
import { parseProfileTexts, PROFILE_LIMITS } from './profile-part.js';
import { handleClientError, pruneClientErrors } from './client-errors.js';
import { suspendedResponse } from './suspended-page.js';
import { queryActiveSitesPage, clampLimit, decodeSitesCursor, encodeSitesCursor } from './community-sites-query.js';
import { liveArticleCond, readArticleState, isPublishedState, isPushSplit } from './article-pub.js';
import { jstDay } from './view-count.js';
import { listPublishedArticleIds, hasPublicSite } from './seo.js';
import { publicPeopleOf, openUserPageRec } from './user-page.js';

const DEFAULT_QUOTA = 100 * 1024 * 1024;  // Free プラン = 100MB (収益化設計 ADR-033)
const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs';

export default {
    // Cron Trigger (wrangler.hub.toml の [triggers])。日次バックアップ (イシュー#235・backup.js)。fetch の経路には触れない。
    // 今の Cron はバックアップだけ (初回の手動実行で一時的な cron を足しても動く)。別の Cron を足す時は controller.cron でここを振り分ける。
    async scheduled(controller, env, ctx) {
        // 端末エラーの古い行の掃除 (イシュー#584)。失敗してもバックアップの成否・戻り値に影響させない
        try { await pruneClientErrors(env); } catch (e) { console.error('[client-error] prune 失敗:', e && e.message); }
        // Kindle の中継の受け取られなかった物の掃除 (イシュー#983)。同じく失敗してもバックアップに影響させない
        try { await pruneKindleRelay(env); } catch (e) { console.error('[kindle-relay] prune 失敗:', e && e.message); }
        await scheduledBackup(env);
    },

    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const path = url.pathname;

        // 公開配信 (認証不要・同一ホストの GET)。Cache API で R2 読取 (Class B) を間引く
        if (path.startsWith('/public/')) return serveSite(request, env, path, ctx);

        // バックアップ鮮度監視 (認証不要・UptimeRobot 用)。時刻と判定語だけ返す (#236)
        if (path === '/backup-status' && request.method === 'GET') return handleBackupStatus(env);

        // アフィリンク・リダイレクタ (認証不要・公開ページからクリックされる)。クリック時にタグを解決
        if (path.startsWith('/go/')) return handleGo(request, env, path);

        // Stripe Webhook (サーバ間・署名検証。CORS 不要。アプリ origin 制限の外なので個別処理)
        if (path === '/billing/webhook' && request.method === 'POST') return handleStripeWebhook(request, env);

        // Kindle リレー (認証不要・amazon.co.jp ブックマークレットから呼ばれるため CORS は全開放)
        if ((path === '/kindle/relay' || path.startsWith('/kindle/relay/')) && request.method === 'OPTIONS') {
            return corsAll(new Response(null, { status: 204 }));
        }
        // 400 等も CORS つきで返す (外へ投げると例外の 500 になり、ブックマークから理由が読めない・イシュー#983)
        if (path === '/kindle/relay' && request.method === 'POST') return corsAll(await relayOrError(() => handleKindleRelayCreate(request, env)));
        if (path.startsWith('/kindle/relay/') && request.method === 'GET') return corsAll(await relayOrError(() => handleKindleRelayGet(request, env, path)));

        // API (アプリは別 origin なので CORS 付与)
        if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }), env, request);
        try {
            if (path === '/session' && request.method === 'POST') return cors(await handleSession(request, env), env, request);
            if (path === '/session/logout' && request.method === 'POST') return cors(await handleSessionLogout(request, env), env, request);
            if (path === '/username' && request.method === 'POST') return cors(await handleUsername(request, env), env, request);
            if (path === '/usage' && request.method === 'GET') return cors(await handleUsage(request, env), env, request);
            if (path === '/publish' && request.method === 'POST') return cors(await handlePublish(request, env), env, request);
            if (path === '/profile' && request.method === 'PUT') return cors(await handleProfilePut(request, env), env, request);
            if (path === '/publish/file' && request.method === 'GET') return cors(await handlePublishFile(request, env), env, request);
            if (path === '/publish/articles' && request.method === 'GET') return cors(await handlePublishArticles(request, env), env, request);
            if (path === '/publish/visibility' && request.method === 'POST') return cors(await handlePublishVisibility(request, env), env, request);
            if (path === '/publish/settings' && request.method === 'POST') return cors(await handlePublishSettings(request, env), env, request);
            if (path === '/me/stats' && request.method === 'GET') return cors(await handleMeStats(request, env, url), env, request);
            if (path === '/me/settings' && request.method === 'GET') return cors(await handleMeSettings(request, env), env, request);
            if (path === '/profile/avatar' && request.method === 'PUT') return cors(await handleAvatarPut(request, env), env, request);
            if (path === '/data/batch' && request.method === 'POST') return cors(await handleBatch(request, env, ctx), env, request);
            if (path === '/account' && request.method === 'DELETE') return cors(await handleAccountDelete(request, env), env, request);
            if (path === '/admin/plan' && request.method === 'POST') return cors(await handleAdminSetPlan(request, env), env, request);
            if (path === '/plugins' && request.method === 'GET') return cors(await handleListPlugins(request, env), env, request);
            if (path === '/admin/plugins' && request.method === 'POST') return cors(await handleAdminUpsertPlugin(request, env), env, request);
            if (path === '/billing/checkout' && request.method === 'POST') return cors(await handleCheckout(request, env), env, request);
            if (path === '/billing/portal' && request.method === 'POST') return cors(await handleBillingPortal(request, env), env, request);
            // --- Asayake コミュニティ (ADR-044): 公開本棚ギャラリー＋マーケット社会機能。D1 (env.DB) 必須 ---
            if (path === '/community/plugins' && request.method === 'GET') return cors(await handleCommunityPlugins(request, env), env, request);
            if (path === '/community/sites' && request.method === 'GET') return cors(await handleCommunitySitesList(request, env, url), env, request);
            if (path === '/community/sites' && request.method === 'POST') return cors(await handleCommunitySiteUpsert(request, env), env, request);
            if (path.startsWith('/community/sites/') && request.method === 'DELETE') return cors(await handleCommunitySiteDelete(request, env, path), env, request);
            if (path === '/community/stars' && request.method === 'POST') return cors(await handleCommunityStar(request, env), env, request);
            if (path === '/community/stars' && request.method === 'PUT') return cors(await handleArticleStarPut(request, env), env, request);
            if (path === '/community/stars' && request.method === 'GET') return cors(await handleArticleStarGet(request, env, url), env, request);
            if (path === '/community/stars/users' && request.method === 'GET') return cors(await handleArticleStarUsers(request, env, url, ctx), env, request);
            if (path === '/community/me/likes' && request.method === 'GET') return cors(await handleMyLikes(request, env), env, request);
            if (path === '/community/me/stars' && request.method === 'GET') return cors(await handleCommunityMyStars(request, env), env, request);
            if (path === '/community/me/article-stats' && request.method === 'GET') return cors(await handleMyArticleStats(request, env), env, request);
            if (path === '/community/bookmarks' && request.method === 'PUT') return cors(await handleBookmarkPut(request, env), env, request);
            if (path === '/community/me/bookmarks' && request.method === 'GET') return cors(await handleMyBookmarks(request, env), env, request);
            if (path === '/community/comments' && request.method === 'GET') return cors(await handleCommunityCommentsList(request, env, url), env, request);
            if (path === '/community/comments' && request.method === 'POST') return cors(await handleCommunityCommentAdd(request, env), env, request);
            if (path === '/community/install' && request.method === 'POST') return cors(await handleCommunityInstall(request, env), env, request);
            if (path === '/community/report' && request.method === 'POST') return cors(await handleCommunityReport(request, env, ctx), env, request);
            // --- 通報の審査 (管理者のみ・ADR-099) ---
            if (path === '/admin/reports' && request.method === 'GET') return cors(await handleAdminReports(request, env, url), env, request);
            let mm;
            if (request.method === 'POST' && (mm = path.match(/^\/admin\/articles\/([^/]+)\/(hide|restore)$/))) return cors(await handleAdminArticleModerate(request, env, decodeURIComponent(mm[1]), mm[2]), env, request);
            if (request.method === 'POST' && (mm = path.match(/^\/admin\/profiles\/([^/]+)\/(hide|restore)$/))) return cors(await handleAdminProfileModerate(request, env, decodeURIComponent(mm[1]), mm[2]), env, request);
            if (request.method === 'POST' && (mm = path.match(/^\/admin\/reports\/([^/]+)\/dismiss$/))) return cors(await handleAdminReportDismiss(request, env, decodeURIComponent(mm[1])), env, request);
            // 端末エラーの匿名受け口 (認証なし・イシュー#584・client-errors.js)
            if (path === '/client-error' && request.method === 'POST') return cors(await handleClientError(request, env, ctx), env, request);
            if (path.startsWith('/data/')) return cors(await handleData(request, env, url), env, request);
            return cors(json({ error: 'not found' }, 404), env, request);
        } catch (e) {
            console.error('[hub] unhandled:', e);
            return cors(json({ error: e.message || 'error' }, e.status || 500), env, request);
        }
    }
};

// ===== 公開配信: /public/<siteId>/<rest> → R2 sites/<siteId>/<rest> =====
// Cache API (caches.default) を前段に置き、ヒット時は R2 / KV を一切叩かない。
// Class B (R2 読取) のテール課金を抑える主防御 (ADR-033)。キャッシュは max-age=60。
// ※ ヒット中は通報停止 (report:suspended) の反映が最大 60 秒遅れる (許容)。
async function serveSite(request, env, pathname, ctx) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('method not allowed', { status: 405 });
    }
    const cache = caches.default;
    // HEAD も GET としてキャッシュ照合 (本文は呼び出し側で捨てる)。クエリ無し URL をキーに正規化
    const cacheKey = new Request(new URL(request.url).origin + pathname, { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) return cachedResponse(cached, request.method, PAGE_CACHE_CONTROL);

    const rest = decodeURIComponent(pathname.slice('/public/'.length));
    const slash = rest.indexOf('/');
    const siteId = slash < 0 ? rest : rest.slice(0, slash);
    let sub = slash < 0 ? '' : rest.slice(slash + 1);
    if (!siteId || siteId.split('/').some(s => s === '..')) return new Response('bad path', { status: 400 });
    if (sub === '' || sub.endsWith('/')) sub += 'index.html';
    if (sub.split('/').some(s => s === '..')) return new Response('bad path', { status: 400 });

    // S6 (ADR-076): username 移行済みなら bookshelf.asayake.org/<username>/ へ 301。
    // 旧 slug ベースの記事個別パスへの301マッピングは新設しない (ADR-006・②承認2026-09-05 決定4) —
    // トップ (/<username>/) への1系統のみ。username 未設定 (=移行未了) の siteId は従来どおり配信を続ける。
    const redirectUid = await env.KV.get(`site:${siteId}`);
    if (redirectUid) {
        const uidRec = await env.KV.get(`uid:${redirectUid}`, 'json');
        if (uidRec && uidRec.username) {
            return new Response(null, {
                status: 301,
                headers: { 'Location': `https://bookshelf.asayake.org/${uidRec.username}/`, 'Cache-Control': 'no-store' }
            });
        }
    }

    const rep = await env.KV.get(`report:${siteId}`, 'json');
    if (rep && rep.status === 'suspended') return suspendedResponse();

    const obj = await env.BUCKET.get(`sites/${siteId}/${sub}`);
    if (!obj) return new Response('Not found', { status: 404, headers: noindexHeaders('text/plain') });
    // 記事のページは書いた人の部品 (profile.json) を差し込んで配る (イシュー#896)。ETag は記事の版.部品の版
    // 旧道は uid を持たない (username の在る人は上で 301 済み)＝servedArticlePart は常に profile.json の道 (イシュー#959 step4)
    const part = isArticlePage(sub) ? await servedArticlePart(env, siteId, obj) : null;
    const res = new Response(part ? part.body : obj.body, { headers: serveHeaders(contentType(sub), part ? part.etag : obj.httpEtag) });
    // 200 のみキャッシュ (404/451 はしない)。waitUntil でレスポンスを遅らせない
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
}

// ===== アフィリンク・リダイレクタ: /go/<siteId>/<asin> → Amazon (タグ解決) =====
// 公開ページの Amazon リンクをタグ焼き込みではなくこのリダイレクタ経由にする (ADR-034追補)。
// クリック時に「現在の」プラン/タグを解決して 302 するため、Plus→Free 降格でも再公開不要で
// 運営タグへ即切替でき、静的キャッシュとも両立する (タグ正本は env = ハブ側で一元管理)。
//   Free / 解決不能 … env.OPERATOR_AFFILIATE_TAG (空なら無印)
//   Plus            … uid レコードの affiliateTag (本人が公開時に送る。空なら無印)
async function handleGo(request, env, pathname) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
    const rest = decodeURIComponent(pathname.slice('/go/'.length));
    const slash = rest.indexOf('/');
    const siteId = slash < 0 ? '' : rest.slice(0, slash);
    const asin = slash < 0 ? rest : rest.slice(slash + 1);
    // ASIN は英数字 (10桁前後)。安全な文字種だけ許可し、オープンリダイレクトを構造的に防ぐ
    if (!siteId || !/^[A-Za-z0-9]{8,14}$/.test(asin)) return new Response('bad path', { status: 400 });

    let tag = env.OPERATOR_AFFILIATE_TAG || '';      // 既定 = 運営タグ (Free / 解決不能時)
    const uid = await env.KV.get(`site:${siteId}`);
    if (uid) {
        const planRec = await getPlan(env, uid);
        if (planRec && planRec.plan === 'plus') {     // Plus は本人タグ (uid レコード。空なら無印)
            const rec = await env.KV.get(`uid:${uid}`, 'json');
            tag = (rec && rec.affiliateTag) || '';
        }
    }
    const dest = `https://www.amazon.co.jp/dp/${asin}` + (tag ? `?tag=${encodeURIComponent(tag)}` : '');
    return new Response(null, {
        status: 302,
        headers: {
            'Location': dest,
            // プラン変更に追従させるためキャッシュさせない (クリックは低頻度・コスト無視可)
            'Cache-Control': 'no-store',
            // Amazon アソシエイト規約 (ADR-058 §11.10): Referrer を落とすと流入元が判別できず
            // アフィリエイトが無効化されうる。no-referrer は不採用、origin までは渡す既定値にする。
            'Referrer-Policy': 'strict-origin-when-cross-origin'
        }
    });
}

// ===== ログアウト: 呼んだ鍵自身だけを消す (イシュー#1005) =====
// 読む場の鍵は localStorage に残る (開き直しても保つ) ので、ログアウトではハブ側の鍵も消す。
// 消すのは Bearer の鍵の key:<鍵> と ukey:<uid>:<鍵> だけ (同じ人の他の鍵＝アプリ等は残す)。
// 既に消えた鍵・無効な鍵で呼んでも 204 (何度呼んでも同じ結果)。鍵の形でない時だけ 401。
async function handleSessionLogout(request, env) {
    const auth = request.headers.get('Authorization') || '';
    const m = auth.match(/^Bearer\s+(hk_[a-f0-9]+)$/i);
    if (!m) throw httpError(401, 'missing key');
    const hk = m[1];
    const sess = await env.KV.get(`key:${hk}`, 'json');
    if (sess && sess.uid) await env.KV.delete(`ukey:${sess.uid}:${hk}`);
    await env.KV.delete(`key:${hk}`);
    return new Response(null, { status: 204 });
}

// ===== 認証: Google ID トークン → ハブ公開キー =====
async function handleSession(request, env) {
    const { idToken } = await request.json().catch(() => ({}));
    if (!idToken) throw httpError(400, 'idToken required');
    const claims = await verifyGoogleIdToken(idToken, env.GOOGLE_CLIENT_ID);
    const uid = claims.sub;
    const email = claims.email || null;

    // KV は read-modify-write の last-writer-wins (CAS 無し)。同一キーを頻繁な書き手 (addUsage) と
    // 課金書き手 (setPlan) が共有すると相互クロバーするため、レコードを 3 キーに分離する (ADR-035 競合対策):
    //   uid:<uid>   identity + affiliateTag   (session で作成 / handlePublish が affiliateTag)
    //   plan:<uid>  課金 plan/quota/stripe    (session で作成 / setPlan のみ)
    //   usage:<uid> 使用量バイト数            (session で作成 / addUsage のみ)
    let rec = await env.KV.get(`uid:${uid}`, 'json');
    if (!rec) {
        // 公開 URL は不透明な siteId (uuid)。本名/メール/Google sub を URL に晒さない
        const siteId = crypto.randomUUID();
        rec = { siteId, email, status: 'ok', createdAt: Date.now() };
        await env.KV.put(`uid:${uid}`, JSON.stringify(rec));
        // plan='free' が既定。Plus 化は plan:<uid> の plan/quotaBytes を引き上げるだけ (アプリ再実装不要)
        await env.KV.put(`plan:${uid}`, JSON.stringify({ plan: 'free', quotaBytes: Number(env.QUOTA_BYTES) || DEFAULT_QUOTA }));
        await env.KV.put(`usage:${uid}`, '0');
    }
    // siteId → uid の逆引き (/go リダイレクタが利用)。新規/既存とも冪等に張る (既存アカウントの backfill 兼)
    await env.KV.put(`site:${rec.siteId}`, uid);
    // email → uid の逆引き (管理者プラン切替 /admin/plan がメール指定で対象を引くため。ADR-038)。冪等
    if (rec.email) await env.KV.put(`email:${String(rec.email).toLowerCase()}`, uid);
    const key = 'hk_' + crypto.randomUUID().replace(/-/g, '');
    await env.KV.put(`key:${key}`, JSON.stringify({ uid, siteId: rec.siteId, createdAt: Date.now() }));
    await env.KV.put(`ukey:${uid}:${key}`, '1');   // uid→キー索引 (退会時の実削除用・1キー1エントリで RMW 競合なし)
    const planRec = await getPlan(env, uid);
    return json({
        key, uid, siteId: rec.siteId, email,
        plan: planRec.plan, quotaBytes: planRec.quotaBytes, usedBytes: await getUsed(env, uid),
        interval: planRec.interval, currentPeriodEnd: planRec.currentPeriodEnd,
        cancelAtPeriodEnd: planRec.cancelAtPeriodEnd, subStatus: planRec.subStatus,
        billingManaged: !!planRec.stripeCustomerId,    // Stripe 顧客がある=Portal を開ける (ADR-039)
        planSource: planSourceOf(planRec),             // comp/stale の区別 (イシュー#248)
        isAdmin: isAdminEmail(rec.email || email, env),
        apiBase: `https://${env.HUB_DOMAIN}`,
        publicBase: `https://${env.HUB_DOMAIN}/public/${rec.siteId}/`,
        // S6 (ADR-076): username 未設定 (=旧siteIdのまま) なら null。アプリはこれを見て設定を促す
        username: rec.username || null,
        bookshelfBase: rec.username ? `https://bookshelf.asayake.org/${rec.username}/` : null,
        // イシュー#962: 管理画面 (/me) の口が開いている人か (切り替え PUSH_SPLIT の値)。/top のメニューの行の出し分けに使う
        pushSplit: isPushSplit(env, uid),
        // イシュー#962: ハブの頭のアイコンの頭の1字 (名前 → 無ければ URL の名前) に使う。D1 profiles の名前
        displayName: await ownDisplayName(env, uid)
    });
}

// 自分の名前 (D1 profiles.display_name)。行が無い・読めない時は ''。ハブの頭のアイコンの字だけに使う (イシュー#962)
async function ownDisplayName(env, uid) {
    try {
        if (!env.DB) return '';
        const row = await env.DB.prepare(`SELECT display_name FROM profiles WHERE uid = ?1`).bind(uid).first();
        return row && row.display_name ? String(row.display_name) : '';
    } catch (_) { return ''; }
}

// ===== username 予約 (S6・ADR-076・09 §10.3-v2) =====
// POST /username { username } → KV `uname:<username>` を一意予約し uid:<uid>.username を更新する。
// 改名時、旧 username は解放しない (movedTo で 301 に使う。なりすまし防止)。退会時も解放せず墓標にする (handleAccountDelete)。
// ⚠️ KV は CAS 無し (read-modify-write last-writer-wins)。同時登録レースでの受容根拠は 09 §10.3-v2 参照。
// S7 で D1/Durable Object へ移行するまでの暫定実装。
async function handleUsername(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    const { username } = await request.json().catch(() => ({}));
    if (!isValidUsername(username)) throw httpError(400, 'invalid or reserved username');

    const uidRec = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (!uidRec) throw httpError(401, 'unknown session');
    const existing = await env.KV.get(`uname:${username}`, 'json');
    if (existing && existing.tombstone) {
        // 退会済みアカウントの墓標 (handleAccountDelete)。退会した本人 (owner ハッシュ一致) だけ取り戻せる。他人は 409。
        if (existing.owner !== await tombstoneOwner(env, sess.uid)) throw httpError(409, 'username taken');
    } else if (existing && existing.uid === sess.uid && !existing.movedTo && uidRec.username === username) {
        // 冪等: uid レコードが実際にその username を現用として持つときだけ (uname: の残骸だけで 200 を返さない・#204)。
        // movedTo 付きの自分のレコードは「元の名前に戻す」再取得なので冪等扱いにせず、下の改名ロジックへ
        // 通して movedTo をクリアする (A→B→A で 301 ループになるのを防ぐ、#126 ②指摘)。
        return json({ username, bookshelfBase: `https://bookshelf.asayake.org/${username}/` });
    } else if (existing && existing.uid !== sess.uid) {
        // 他人が現用 or 他人の movedTo 記録 (=他人が過去に使っていた名前) は横取り不可
        throw httpError(409, 'username taken');
    }

    // 一覧に出さない印 (unlisted・運営が KV を直接書く) は名前でなくアカウントに付く印なので、現用名 (または取り直す
    // 自分の名前) のレコードから新しいレコードへ引き継ぐ。ここで落とすと改名後の公開で索引・sitemap に載ってしまう。
    const prevRec = uidRec.username && uidRec.username !== username ? await env.KV.get(`uname:${uidRec.username}`, 'json') : null;
    const unlisted = [prevRec, existing].some(r => r && r.uid === sess.uid && r.unlisted === true);
    // 改名: 旧 username は削除せず movedTo で残す (解放しない・なりすまし防止。退会時は墓標化)
    if (uidRec.username && uidRec.username !== username) {
        await env.KV.put(`uname:${uidRec.username}`, JSON.stringify({ uid: sess.uid, siteId: uidRec.siteId, movedTo: username }));
    }
    await env.KV.put(`uname:${username}`, JSON.stringify({ uid: sess.uid, siteId: uidRec.siteId, ...(unlisted ? { unlisted: true } : {}) }));
    await env.KV.put(`unames:${sess.uid}:${username}`, '1');   // uid→予約名索引 (退会時に現用名+旧名を全て解放するため)
    const renamed = !!uidRec.username && uidRec.username !== username;
    uidRec.username = username;
    await env.KV.put(`uid:${sess.uid}`, JSON.stringify(uidRec));
    // 索引の記事 URL を新しい名前へ追随 (旧 URL は cdn が 301 で新へ転送するが、索引は正しい URL を持つ)。失敗しても改名は成功させる。
    if (renamed && hasD1(env)) {
        try {
            await env.DB.prepare(`UPDATE sites SET url = ?1 || public_id || '/' WHERE uid = ?2 AND public_id != ''`)
                .bind(`https://bookshelf.asayake.org/${username}/`, sess.uid).run();
        } catch (e) { console.warn('[username] 索引の url 更新に失敗:', e && e.message); }
    }
    await promotePending(env, sess.uid);   // イシュー#958: URL の名前が付いたら公開待ちを繰り上げる (失敗しても成功させる)

    return json({ username, bookshelfBase: `https://bookshelf.asayake.org/${username}/` });
}

// 退会済み username の墓標に持たせる本人照合用ハッシュ (#204)。退会者の識別子 (Google sub) を KV に残さないため
// HMAC-SHA-256(uid)。塩は TOMBSTONE_SALT (secret)。未設定でも動く (GOOGLE_CLIENT_ID で代替) が、本番では設定すること
// (未設定の退会は handleAccountDelete が警告ログを出す)。
async function tombstoneOwner(env, uid) {
    const salt = env.TOMBSTONE_SALT || env.GOOGLE_CLIENT_ID || 'asayake-hub';
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(uid)));
    return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 管理者判定: ADMIN_EMAILS (secret, カンマ区切り) に含まれるメールか。未設定なら常に false。
function isAdminEmail(email, env) {
    if (!email || !env.ADMIN_EMAILS) return false;
    const set = String(env.ADMIN_EMAILS).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    return set.includes(String(email).toLowerCase());
}

// 課金レコード plan:<uid> を返す (旧形式=uid レコードに plan/quota を持つ場合は遅延フォールバック)。
async function getPlan(env, uid) {
    const p = await env.KV.get(`plan:${uid}`, 'json');
    if (p) return { plan: p.plan || 'free', quotaBytes: p.quotaBytes || (Number(env.QUOTA_BYTES) || DEFAULT_QUOTA),
                    stripeCustomerId: p.stripeCustomerId, stripeSubscriptionId: p.stripeSubscriptionId,
                    interval: p.interval, currentPeriodEnd: p.currentPeriodEnd, cancelAtPeriodEnd: !!p.cancelAtPeriodEnd, subStatus: p.subStatus,
                    adminGrant: !!p.adminGrant };
    const rec = await env.KV.get(`uid:${uid}`, 'json');
    if (!rec) return { plan: 'free', quotaBytes: Number(env.QUOTA_BYTES) || DEFAULT_QUOTA };
    return { plan: rec.plan || 'free', quotaBytes: rec.quotaBytes || (Number(env.QUOTA_BYTES) || DEFAULT_QUOTA),
             stripeCustomerId: rec.stripeCustomerId, stripeSubscriptionId: rec.stripeSubscriptionId };
}

// Plus の出どころを区別する (イシュー#248): comp (管理者付与) と stale (Stripe リンク残骸) は
// どちらも stripeCustomerId 無し=billingManaged=false で返るため、フロントは billingManaged だけでは
// 区別できない。plan:<uid> の adminGrant/stripeCustomerId で判定する。
//   null    : plan!=='plus' (Free。出どころの概念が無い)
//   'stripe': stripeCustomerId あり (Portal を開ける通常の課金 Plus。adminGrant も立っていればこちらを優先, ADR-039)
//   'comp'  : stripeCustomerId 無し・adminGrant あり (管理者付与, ADR-038)
//   'stale' : どちらも無し (clearStaleStripe が customer/subscription だけ消して plan=plus が残った残骸, ADR-039)
function planSourceOf(planRec) {
    if (!planRec || planRec.plan !== 'plus') return null;
    if (planRec.stripeCustomerId) return 'stripe';
    if (planRec.adminGrant) return 'comp';
    return 'stale';
}

// 使用量バイト数を返す (旧形式=uid レコードに usedBytes を持つ場合は遅延フォールバック)。
async function getUsed(env, uid) {
    const v = await env.KV.get(`usage:${uid}`);
    if (v != null) return Number(v) || 0;
    const rec = await env.KV.get(`uid:${uid}`, 'json');
    return rec ? (rec.usedBytes || 0) : 0;
}

// ===== 使用量照会 (認証必須): プラン/quota/used を返す。UI の使用量バー更新用 =====
async function handleUsage(request, env) {
    const sess = await requireAuth(request, env);
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (!rec) throw httpError(404, 'no account');
    const planRec = await getPlan(env, sess.uid);
    return json({
        plan: planRec.plan,
        quotaBytes: planRec.quotaBytes,
        usedBytes: await getUsed(env, sess.uid),
        interval: planRec.interval,
        currentPeriodEnd: planRec.currentPeriodEnd,
        cancelAtPeriodEnd: planRec.cancelAtPeriodEnd,
        subStatus: planRec.subStatus,
        billingManaged: !!planRec.stripeCustomerId,    // Stripe 顧客がある=Portal を開ける (ADR-039)
        planSource: planSourceOf(planRec),             // comp/stale の区別 (イシュー#248)
        isAdmin: isAdminEmail(rec.email, env),
        siteId: rec.siteId,
        publicBase: `https://${env.HUB_DOMAIN}/public/${rec.siteId}/`,
        // S6 (ADR-076): handleSession と同じフィールドを返し、使用量再取得時にも username 状態が追従する
        username: rec.username || null,
        bookshelfBase: rec.username ? `https://bookshelf.asayake.org/${rec.username}/` : null,
        displayName: await ownDisplayName(env, sess.uid)
    });
}

// 管理者によるプラン手動切替 (ADR-038): 特定アカウントを無料↔Plus に切替える (Stripe を経由しない)。
// 用途は運営/招待アカウントの優待・検証。対象は **Stripe サブスクを持たないアカウント** を想定。
// adminGrant フラグを立て、Stripe 失効イベントで降格しないようにする (comp が webhook で剥がれない)。
async function handleAdminSetPlan(request, env) {
    const sess = await requireAuth(request, env);
    const caller = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (!caller || !isAdminEmail(caller.email, env)) throw httpError(403, 'admin only');
    const body = await request.json().catch(() => ({}));
    const resetBilling = body.resetBilling === true || body.resetBilling === 'true';   // 課金リンクのリセット (ADR-039)
    const plan = body.plan === 'plus' ? 'plus' : 'free';
    const email = String(body.email || '').trim().toLowerCase();
    if (!email) throw httpError(400, 'email required');
    const targetUid = await env.KV.get(`email:${email}`);
    if (!targetUid) throw httpError(404, 'account not found (まだログインしていない可能性)');
    let ok;
    if (resetBilling) {
        // test→live 残骸の課金リンクを純 KV で安全にリセット (Stripe を呼ばないので stale ID でも 502 にならない, ADR-039)。
        // customer/subscription/周期メタ/adminGrant を全消去し free に戻す。逆引きは自分を指すときだけ削除。
        const old = await getPlan(env, targetUid);
        ok = await setPlan(env, targetUid, 'free', { stripeCustomerId: null, stripeSubscriptionId: null, interval: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, subStatus: null, adminGrant: false });
        if (ok && old.stripeCustomerId) {
            const owner = await env.KV.get(`stripe:${old.stripeCustomerId}`);
            if (owner === targetUid) await env.KV.delete(`stripe:${old.stripeCustomerId}`);
        }
    } else {
        // adminGrant: Plus 付与時 true / 解除時 false。setPlan が plan/quota も合わせて更新する
        ok = await setPlan(env, targetUid, plan, { adminGrant: plan === 'plus' });
    }
    if (!ok) throw httpError(404, 'account record missing');
    return json({ ok: true, email, uid: targetUid, plan: resetBilling ? 'free' : plan, adminGrant: resetBilling ? false : (plan === 'plus'), reset: resetBilling });
}

// ===== プラグインマーケット レジストリ (ADR-040 Phase1) =====
// 公開レジストリ。plugin:<id> に { id, name, description, author, repoUrl, path, sha,
// categories, capabilities, stars, installs, reportCount, updatedAt } を保持する。
// 配布は GitHub の SHA ピン (repoUrl + path + sha)。Phase1 は hahero が手動登録 = 公式カタログ。

async function handleListPlugins(request, env) {
    // 公開一覧 (認証不要)。plugin:* を全件列挙して name 順で返す。
    const out = [];
    let cursor;
    do {
        const res = await env.KV.list({ prefix: 'plugin:', cursor });
        for (const k of res.keys) {
            const v = await env.KV.get(k.name, 'json');
            if (v) out.push(v);
        }
        cursor = res.list_complete ? null : res.cursor;
    } while (cursor);
    out.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
    return json({ plugins: out });
}

async function handleAdminUpsertPlugin(request, env) {
    // 管理者のみ。レジストリにエントリを upsert / 削除する (Phase1 は hahero 手動登録)。
    const sess = await requireAuth(request, env);
    const caller = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (!caller || !isAdminEmail(caller.email, env)) throw httpError(403, 'admin only');
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || '').trim();
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw httpError(400, 'invalid id');
    if (body.delete === true) {
        await env.KV.delete(`plugin:${id}`);
        return json({ ok: true, deleted: id });
    }
    if (!/^https:\/\/github\.com\//.test(String(body.repoUrl || ''))) throw httpError(400, 'repoUrl must be a github.com URL');
    const entry = {
        id,
        name: String(body.name || id),
        description: String(body.description || ''),
        author: String(body.author || ''),
        repoUrl: String(body.repoUrl),
        path: String(body.path || ''),
        sha: String(body.sha || ''),
        categories: Array.isArray(body.categories) ? body.categories.map(String) : [],
        capabilities: Array.isArray(body.capabilities) ? body.capabilities.map(String) : [],
        // 予約フィールド (Phase3/4: 星 / インストール数 / 通報)
        stars: Number(body.stars) || 0,
        installs: Number(body.installs) || 0,
        reportCount: Number(body.reportCount) || 0,
        updatedAt: Date.now()
    };
    await env.KV.put(`plugin:${id}`, JSON.stringify(entry));
    return json({ ok: true, plugin: entry });
}

// ===== 認証ヘルパ (ハブ公開キー → uid/siteId) =====
async function requireAuth(request, env) {
    const auth = request.headers.get('Authorization') || '';
    const m = auth.match(/^Bearer\s+(hk_[a-f0-9]+)$/i);
    if (!m) throw httpError(401, 'missing key');
    const sess = await resolveKey(env, m[1]);
    if (!sess) throw httpError(401, 'invalid key');
    return sess; // { uid, siteId }
}

// キー文字列 → セッション。key レコードが有り、かつ ①uid:<uid> (アカウント) が存在し、
// ②アカウントの作成世代より後に発行されたキーだけ有効。退会済み/作り直し前のキーは全て無効 (#204)。
async function resolveKey(env, hk) {
    const sess = await env.KV.get(`key:${hk}`, 'json');
    if (!sess) return null;
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (!rec) return null;
    if (rec.createdAt && (sess.createdAt || 0) < rec.createdAt) return null;
    return sess;
}

// ===== 書込レート制限 (Class A 書込暴走対策, ADR-033) =====
// Bearer キー (無ければ IP) 単位で制限し、KV/R2 を叩く前に弾く。
// WRITE_LIMITER 未設定なら何もしない (本番では必ず ratelimit バインディングを設定すること)。
async function enforceWriteLimit(request, env) {
    if (!env.WRITE_LIMITER || typeof env.WRITE_LIMITER.limit !== 'function') return;
    const auth = request.headers.get('Authorization') || '';
    const m = auth.match(/^Bearer\s+(hk_[a-f0-9]+)$/i);
    const limitKey = m ? m[1] : (request.headers.get('CF-Connecting-IP') || 'anon');
    const { success } = await env.WRITE_LIMITER.limit({ key: limitKey });
    if (!success) throw httpError(429, 'rate limit exceeded (slow down)');
}

// ===== 私的同期 (data/<uid>/...) — uid スコープ。URL の siteId とは無関係 =====
async function handleData(request, env, url) {
    // 書込系 (PUT/DELETE) は認証・R2 参照の前にレート制限で弾く
    if (request.method === 'PUT' || request.method === 'DELETE') await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    const rel = safeRel(decodeURIComponent(url.pathname.slice('/data/'.length)));
    const key = `data/${sess.uid}/${rel}`;

    if (request.method === 'GET' || request.method === 'HEAD') {
        if (url.searchParams.get('list') === '1') return listDir(env, `data/${sess.uid}/`, rel);
        const obj = await env.BUCKET.get(key);
        if (!obj) return new Response(null, { status: 404 });
        return new Response(request.method === 'HEAD' ? null : obj.body, {
            status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'ETag': obj.httpEtag }
        });
    }
    if (request.method === 'PUT') {
        return putObject(env, sess, key, await request.text(), request.headers.get('If-Match'));
    }
    if (request.method === 'DELETE') {
        const head = await env.BUCKET.head(key);
        if (head) { await env.BUCKET.delete(key); await addUsage(env, sess.uid, -head.size); }
        return new Response(null, { status: 204 });
    }
    throw httpError(405, 'method not allowed');
}

// クライアントの If-Match/ifMatch は HTTP 標準どおりクォート付き ("abc")。R2 の etag / onlyIf.etagMatches は
// クォート無し (abc) を要求するため正規化する (W/ 弱 ETag 接頭辞も除去)。putObject と handleBatch で共有。
function normalizeEtag(ifMatch) {
    return ifMatch ? ifMatch.replace(/^W\//, '').replace(/^"(.*)"$/, '$1') : null;
}

async function putObject(env, sess, key, body, ifMatch) {
    const size = new TextEncoder().encode(body).length;
    const head = await env.BUCKET.head(key);
    const wantEtag = normalizeEtag(ifMatch);
    if (wantEtag && (!head || head.etag !== wantEtag)) throw httpError(412, 'etag mismatch');
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    const projected = (rec ? await getUsed(env, sess.uid) : 0) - (head ? head.size : 0) + size;
    if (rec && projected > (await getPlan(env, sess.uid)).quotaBytes) throw httpError(413, 'quota exceeded');
    const putOpts = {};
    if (wantEtag) putOpts.onlyIf = { etagMatches: wantEtag };
    const res = await env.BUCKET.put(key, body, putOpts);
    if (!res) throw httpError(412, 'etag mismatch'); // onlyIf 失敗 (TOCTOU)
    await addUsage(env, sess.uid, size - (head ? head.size : 0));
    return new Response(null, { status: 200, headers: { 'ETag': res.httpEtag } });
}

// イシュー#392: files/dirs (既存互換・フィールド追加のみ) に加えて entries[] を返す。
// クライアント (hub-adapter) は files 一括 GET の代わりに entries[].etag を見て、変わった
// ファイルだけを並列取得できる (#391 と同じ R+PAR の作り)。
// include 未指定でも R2 の ListObject は etag/httpEtag/size/uploaded を持つ (httpMetadata/
// customMetadata だけが include 指定を要る) ので、追加コスト無しで使える。
// まとめ保存の容量の判定 (イシュー#813)。書き始める前に呼ぶ。prevSizes[i] は keyed[i] の今の大きさ (無ければ 0)。
// キーごとに「最後の大きさ − 初めの大きさ」を足した差分 (同じキーが2回ある時は最後の結果で数える＝途中の分を二重に数えない)。
// 差分が 0 以下 (使用量を増やさない回＝削除・小さくする保存) は何も読まずに通す。増やす回だけ、putObject と同じく
// uid のレコードが在って `使用量 + 差分 > 上限` なら 413 (ちょうど上限は通す)。
async function assertBatchQuota(env, uid, keyed, prevSizes) {
    const before = new Map();
    const after = new Map();
    keyed.forEach(({ e, key }, i) => {
        if (!before.has(key)) { before.set(key, prevSizes[i] || 0); after.set(key, prevSizes[i] || 0); }
        if (e.op === 'put') after.set(key, new TextEncoder().encode(e.content || '').length);
        else if (e.op === 'delete') after.set(key, 0);
    });
    let delta = 0;
    for (const [key, size] of after) delta += size - before.get(key);
    if (delta <= 0) return;
    const [rec, used, plan] = await Promise.all([env.KV.get(`uid:${uid}`, 'json'), getUsed(env, uid), getPlan(env, uid)]);
    if (rec && used + delta > plan.quotaBytes) throw httpError(413, 'quota exceeded');
}

async function listDir(env, base, rel) {
    const prefix = base + (rel ? rel.replace(/\/?$/, '/') : '');
    const out = { files: [], dirs: [], entries: [], truncated: false };
    const res = await env.BUCKET.list({ prefix, delimiter: '/' });
    for (const o of res.objects) {
        const name = o.key.slice(prefix.length);
        out.files.push(name);
        out.entries.push({ name, etag: o.httpEtag, size: o.size, uploaded: o.uploaded });
    }
    for (const p of (res.delimitedPrefixes || [])) out.dirs.push(p.slice(prefix.length).replace(/\/$/, ''));
    // 1000件超 (R2 list の既定上限) の truncated/cursor は未対応 (今回のスコープ外)。
    // files/dirs は従来どおり先頭ページのみ返す (既存挙動を変えない)。entries も同じ先頭ページの
    // 分だけ返すが、それだけでは全体の差分判定ができないため truncated:true を立てて、
    // クライアント側に「entries を信用せず全件取得へフォールバックする」契約にする (②指示2026-10-29)。
    if (res.truncated) out.truncated = true;
    return json(out);
}

// ===== バッチ (複数 put/delete を 1 リクエスト) =====
// 楽観ロック (イシュー#376・#374 ADR-132 で発見): entries[] の各要素は任意で
//   ifMatch:     クォート付きETag (putObject の If-Match と同じ意味・正規化)。既存ファイルの期待版。
//   ifNoneMatch: '*' のみ対応。新規作成 (対象が存在してはならない) の意味。delete には無効 (400)。
// どちらも無い entry は旧アプリ互換で常に無条件。バッチ全体に ifMatch/ifNoneMatch が1件も
// 無ければ従来の無条件コードパスを通る (挙動不変)。
//
// 原子性 (R2 はトランザクション非対応・KV も原子的 CAS が無いため完全な原子性は不可。
// Durable Object で uid 単位に直列化すれば可能だが新バインディング・本番構成変更を伴うため
// 本イシューでは採らない。ADR-xxx 参照):
//   段階1 検証: 全 entry を get で並列に読み (ETag・本文・大きさ)、条件付き entry が1件でも不一致なら
//     何も書かずに 412 (conflicts 付き) で返す。get 1回で検証と補償用の元本文の退避を兼ねる。
//   段階2 書込: 全 entry を並列に書く (条件付き entry は onlyIf 付き)。1件でも失敗 (onlyIf 不成立=段階1〜2 間の
//     TOCTOU、または例外) したら、書けた entry を退避内容へ戻し (新規作成分は delete) 412 を返す。
//     補償自体が失敗したら 409 + partial:true (この回では直せない=要人手介入)。
// 並列化と使用量 (イシュー#600・ADR-xxx):
//   1件ずつ順番に待つと R2 の往復 (head 約0.28秒・put と使用量 約1.8秒) が件数分積み上がり、7件で約19.5秒＝
//   アプリの打ち切り (当時10秒) を必ず超えていた (scripts/verify/600-step1.md)。Worker が同時に待てる接続は
//   6本まで (R2・KV の呼び出しも数える) で、7本目からは runtime が順番待ちにする＝Promise.all で投げてよい。
//   同じキーへの条件付き書込は R2 が直列化するので、同時2件の両方が通ることは無い (#376/#381 の契約は不変)。
//   別々のキーで交差した2つのバッチは両方 412 になりうる (安全側＝失われる更新は無い。アプリは 412 の後に
//   本文を比べて再送する)。同じキーが1つのバッチに2回ある時だけは、順番どおり1件ずつ書く。
//   使用量 (usage:<uid>) は書けた分の差分の合計をバッチで1回だけ足す。失敗してもデータは戻さない (ログのみ)。
// 打ち切り (イシュー#600): アプリが接続を切っても書き切る・戻し切るよう、処理全体を ctx.waitUntil にも渡す。
//   waitUntil は応答・切断の後 30 秒まで。6件で1回 ≈ 2.2秒 (get 0.4 + put と使用量 1.8) なので、
//   通常の書込は約80件 (30 ÷ 2.2 × 6)、全件を戻す最悪の場合 (戻しの put +1.8秒/回) は約45件まで収まる。
//   アプリは一括書き込みを30秒待ってから切るので、実際にはその前の30秒も使える。
// ifNoneMatch:'*' (新規作成) の排他 (2026-10-26 イシュー#381で修正):
//   当初は段階1/段階2の head 判定のみで「存在しない」を確認しており、head 判定〜実際の put の間に
//   別タブが新規作成すると TOCTOU で両方が成功する窓があった (#381 本番実測で確定再現=lost update)。
//   Cloudflare 公式ドキュメント (R2 consistency model, developers.cloudflare.com/r2/reference/consistency/)
//   に「Competing conditional writes to the same key are serialized」「two concurrent conditional
//   writes can never both observe success」と明記されており、If-None-Match:'*' の create-only 書込みは
//   完全同時でも R2 側で直列化される。これに基づき、put() に Headers 経由で onlyIf: If-None-Match:'*'
//   を付与するよう修正した。head 判定は「よくある非競合ケースで無駄な put を避ける」事前フィルタとして
//   残す (atomic な保証は onlyIf 側が担う)。
// 残る窓 (ADR に明記):
//   - 補償 (ロールバック) 自体が失敗した場合 (R2 側の一時障害等) は中途半端な状態が残り得る。
// 容量 (イシュー#813): 書き始める前に assertBatchQuota で全件の差分を数え、超えるなら 413 で1件も書かない
//   (使用量も動かない)。条件付きは段階1の get の大きさを使い、版の食い違い (412) を先に返してから容量を見る
//   (単発の putObject と同じ順)。無条件は書く前に全件を head で数える。使用量を増やさない回 (削除・小さくする
//   保存) は上限を超えていても通す＝Plus の解約で上限が下がった利用者等が、まとめ保存でデータを減らせなくならない
//   ようにする (単発 DELETE も検査なしで通る)。putObject・handlePublish の式は変えていない。
async function handleBatch(request, env, ctx) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    const { entries } = await request.json().catch(() => ({}));
    if (!Array.isArray(entries)) throw httpError(400, 'entries required');
    for (const e of entries) {
        if (e.ifMatch && e.ifNoneMatch) throw httpError(400, 'ifMatch and ifNoneMatch are exclusive');
        if (e.ifNoneMatch !== undefined && e.ifNoneMatch !== '*') throw httpError(400, "ifNoneMatch must be '*'");
        if (e.op === 'delete' && e.ifNoneMatch) throw httpError(400, 'ifNoneMatch not valid for delete');
    }
    // パスの検証は書き始める前に全件 (途中の entry で 400 になって前半だけ書かれることを防ぐ)
    const keyed = entries.map(e => ({ e, key: `data/${sess.uid}/${safeRel(e.path)}` }));
    const hasConditional = entries.some(e => e.ifMatch || e.ifNoneMatch);

    const acc = { usageDelta: 0 }; // 実際に書けた分 (戻した分を除く) の使用量の差分
    const guard = (prevSizes) => assertBatchQuota(env, sess.uid, keyed, prevSizes); // 容量 (イシュー#813)
    const work = hasConditional ? writeBatchConditional(env, keyed, acc, guard) : writeBatchUnconditional(env, keyed, acc, guard);
    // 使用量は書き終わった後にバッチで1回だけ足す。失敗してもデータは戻さない (ログだけ)
    const usage = work.catch(() => null).then(() => (acc.usageDelta
        ? addUsage(env, sess.uid, acc.usageDelta).catch(err => console.error('[handleBatch] usage update failed:', err))
        : null));
    // アプリが接続を切っても書き切る・戻し切る (イシュー#600)。waitUntil が無い時 (テスト等) は待つ
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(usage); else await usage;
    return (await work).response;
}

// 旧アプリ互換: 期待ETagを送ってこないバッチは従来どおり無条件で、順番どおりに適用 (挙動不変。使用量だけ1回にまとめる)
async function writeBatchUnconditional(env, keyed, acc, guard) {
    // 容量 (イシュー#813): 書く前に全件の今の大きさを数えて判定する (下の書き込みの for は変えない)
    const heads = await Promise.all(keyed.map(({ key }) => env.BUCKET.head(key)));
    await guard(heads.map(h => (h ? h.size : 0)));
    for (const { e, key } of keyed) {
        if (e.op === 'delete') {
            const head = await env.BUCKET.head(key);
            if (head) { await env.BUCKET.delete(key); acc.usageDelta -= head.size; }
        } else if (e.op === 'put') {
            const head = await env.BUCKET.head(key);
            const size = new TextEncoder().encode(e.content || '').length;
            await env.BUCKET.put(key, e.content || '');
            acc.usageDelta += size - (head ? head.size : 0);
        }
    }
    return { response: new Response(null, { status: 200 }) };
}

async function writeBatchConditional(env, keyed, acc, guard) {
    // ===== 段階1 (事前検証＋補償用の退避): 全件を並列に get =====
    const snaps = await Promise.all(keyed.map(async ({ key }) => {
        const obj = await env.BUCKET.get(key);
        return obj ? { etag: obj.etag, size: obj.size, body: await obj.text() } : null;
    }));
    const conflicts = [];
    keyed.forEach(({ e }, i) => {
        const wantEtag = normalizeEtag(e.ifMatch);
        const snap = snaps[i];
        if (e.ifNoneMatch === '*') {
            if (snap) conflicts.push({ path: e.path, etag: snap.etag });
        } else if (wantEtag && (!snap || snap.etag !== wantEtag)) {
            conflicts.push({ path: e.path, etag: snap ? snap.etag : null });
        }
    });
    if (conflicts.length > 0) return { response: json({ error: 'etag mismatch', conflicts }, 412) };
    // 容量 (イシュー#813): 版の食い違いを先に返し、その後で段階1の大きさから見込みを数える (超えたら 413・1件も書かない)
    await guard(snaps.map(s => (s ? s.size : 0)));

    // ===== 段階2 (書込): 並列。同じキーが2回ある時だけ順番どおり =====
    const sequential = new Set(keyed.map(k => k.key)).size !== keyed.length;
    const settled = await settleAll(keyed, async ({ e, key }, i) => {
        const snap = snaps[i];
        const wantEtag = normalizeEtag(e.ifMatch);
        if (e.op === 'delete') {
            if (!snap) return { op: 'noop' };
            // R2 の delete には条件を付けられない＝消す直前に head で照合する (照合〜削除の窓は従来と同じ幅)
            if (wantEtag) {
                const head = await env.BUCKET.head(key);
                if (!head || head.etag !== wantEtag) return { conflict: true, path: e.path };
            }
            await env.BUCKET.delete(key);
            return { op: 'delete', key, prevBody: snap.body, sizeBefore: snap.size, sizeAfter: 0 };
        }
        if (e.op !== 'put') return { op: 'noop' };
        const content = e.content || '';
        const size = new TextEncoder().encode(content).length;
        const putOpts = {};
        if (wantEtag) putOpts.onlyIf = { etagMatches: wantEtag };
        else if (e.ifNoneMatch === '*') putOpts.onlyIf = new Headers({ 'If-None-Match': '*' }); // R2が同一keyへの競合するIf-None-Match:'*'を直列化する(上のコメント参照)
        const res = await env.BUCKET.put(key, content, putOpts);
        if (!res) return { conflict: true, path: e.path }; // onlyIf 失敗 (TOCTOU、またはifNoneMatch不成立)
        return { op: 'put', key, path: e.path, etag: res.httpEtag, prevBody: snap ? snap.body : null, sizeBefore: snap ? snap.size : 0, sizeAfter: size };
    }, sequential);

    const applied = [];
    let conflictPath = null;
    let failed = false;
    for (const s of settled) {
        if (s.status === 'rejected') { failed = true; console.error('[handleBatch] write failed mid-batch:', s.reason); }
        else if (s.value.conflict) { failed = true; conflictPath = conflictPath || s.value.path; }
        else if (s.value.op !== 'noop') applied.push(s.value);
    }
    let usageDelta = applied.reduce((sum, a) => sum + a.sizeAfter - a.sizeBefore, 0);
    if (!failed) {
        acc.usageDelta = usageDelta;
        // 書いた後の ETag を返す (イシュー#612)。アプリはこれを覚えて次の保存の ifMatch に使う＝2回目以降の保存でも
        // 「自分が最後に書いた版」と照合できる。返さないと、アプリは次の保存の前に HEAD で「今の」ETag を取るしかなく、
        // 他の端末が間に書いた変更を古い中身で上書きしてしまう。本文を読まない古いアプリには影響しない (状態コードは同じ)。
        const etags = {};
        for (const a of applied) if (a.op === 'put' && a.etag) etags[a.path] = a.etag;
        return { response: json({ etags }, 200) };
    }

    // 補償ロールバック: 書けた entry (無条件 entry 含む) を退避内容へ戻す (新規作成分は delete)
    let compensateFailed = false;
    await settleAll(applied.slice().reverse(), async (a) => {
        try {
            if (a.prevBody != null) await env.BUCKET.put(a.key, a.prevBody);
            else await env.BUCKET.delete(a.key);
            usageDelta -= a.sizeAfter - a.sizeBefore;
        } catch (compErr) {
            compensateFailed = true;
            console.error(`[handleBatch] compensate failed for ${a.key}:`, compErr);
        }
    }, sequential);
    acc.usageDelta = usageDelta; // 戻せなかった分だけが残る (全部戻せたら 0＝書かない)
    if (compensateFailed) return { response: json({ error: 'batch write failed, partial compensation', partial: true }, 409) };
    return { response: json({ error: 'etag mismatch', conflicts: [{ path: conflictPath || '(unknown)' }] }, 412) };
}

// Promise.allSettled と同じ形の結果を返す。sequential=true の時は順番どおりに1件ずつ実行する
async function settleAll(items, fn, sequential) {
    if (!sequential) return Promise.allSettled(items.map((x, i) => fn(x, i)));
    const out = [];
    for (let i = 0; i < items.length; i++) {
        try { out.push({ status: 'fulfilled', value: await fn(items[i], i) }); } catch (reason) { out.push({ status: 'rejected', reason }); }
    }
    return out;
}

// ===== 公開 (投稿): sites/<siteId>/ を今回集合で置換 =====
// quota を強制し usedBytes を更新する (公開経路の容量防御, ADR-033)。
// 原子性: R2 はトランザクション非対応のため、全 put を先に行い (失敗時は delete に進まず
// サイトを空にしない)、最後に削除同期する。中途失敗は次回の成功公開で自己修復する。
async function handlePublish(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    if (isPushSplit(env, sess.uid)) return handlePublishSplit(request, env, sess);   // イシュー#958: 切り替えの裏の新しい道
    const { files, deleteMissing, affiliateTag, index, profile, deletes: deleteIds } = await request.json().catch(() => ({}));
    if (!Array.isArray(files)) throw httpError(400, 'files required');
    const base = `sites/${sess.siteId}/`;
    // 記事ごとの取り消し (イシュー#896): 消す記事の publicId を名指しする。自分のサイトの <publicId>/ の下だけを消す
    // (index.html・profile.json・アイコン等のサイト直下は名指しできない＝形が publicId に合わない物は 400)。
    const removeIds = deleteIds === undefined || deleteIds === null ? [] : deleteIds;
    if (!Array.isArray(removeIds) || removeIds.length > INDEX_MAX_PER_UID || removeIds.some(id => typeof id !== 'string' || !PUBLIC_ID.test(id))) {
        throw httpError(400, 'bad deletes');
    }

    // 既存オブジェクトのサイズ把握 (quota 差分計算 + 削除同期に使う)
    const existing = new Map();
    let cursor;
    do {
        const res = await env.BUCKET.list({ prefix: base, cursor });
        for (const o of res.objects) existing.set(o.key, o.size);
        cursor = res.truncated ? res.cursor : undefined;
    } while (cursor);

    // プロフィールが運営に隠されているか (イシュー#814)。R2 に書く前に1回だけ読む。読めない時は隠されていない扱い (公開を止めない)。
    const profileHidden = await readProfileHidden(env, sess.uid);
    // 運営に非表示にされた記事 (sites.hidden=1・イシュー#958): その記事のファイルは sites/ でなく pushed/ へ置き、
    // sites/ に残る物は消す (再公開で配信の穴が開き直さないように)。off の道の変更はこれだけ。読めない時は空 (今の動き)。
    const hiddenIds = await readHiddenArticleIds(env, sess.uid);
    const hiddenPushedSizes = new Map();
    for (const id of hiddenIds) for (const [k, s] of await listSizes(env, `pushed/${sess.siteId}/${id}/`)) hiddenPushedSizes.set(k, s);
    const hiddenArticleOf = (rel) => (rel.includes('/') && hiddenIds.has(rel.split('/')[0])) ? rel.split('/')[0] : null;

    // 今回の集合と差分サイズ (新規/置換/削除) を算出
    const enc = new TextEncoder();
    const puts = [];
    const keep = new Set();
    let delta = 0;
    let avatarKey = null;   // 今回置くアイコン (サイト直下の avatar-<8桁>.png・1回に1枚まで)
    let partPut = false;    // 今回 profile.json (書いた人の部品・イシュー#896) を置くか
    const removeSet = new Set(removeIds);
    for (const f of files) {
        const rel = safeRel(f.path);
        const key = base + rel;
        if (removeSet.has(rel.split('/')[0])) throw httpError(400, `put and delete the same article: ${rel}`);
        const isAvatar = AVATAR_FILE.test(rel);
        if (isAvatar) {
            if (avatarKey !== null) throw httpError(400, 'only one avatar per publish');
            if (f.encoding !== 'base64') throw httpError(400, `avatar must be base64 png: ${rel}`);
            avatarKey = key;
            // 隠されている間はアイコンを置かない (puts・keep・delta に入れない＝下で R2 の物も消す)
            if (profileHidden) continue;
        }
        // encoding 未指定 = 従来どおり文字列 (旧アプリ互換)。'base64' = バイナリ (og.png・ADR-098・アイコン #814)。
        let content, size;
        if (f.encoding === undefined || f.encoding === null || f.encoding === '') {
            content = f.content || '';
            if (rel === PROFILE_PART_FILE) {
                // 書いた人の部品: JSON の物だけ。隠されている間は hidden を付けて置く (配る時に自己紹介とアイコンを抜く・author-part.js)
                let part;
                try { part = JSON.parse(content); } catch (e) { throw httpError(400, 'bad profile.json'); }
                if (!part || typeof part !== 'object' || Array.isArray(part)) throw httpError(400, 'bad profile.json');
                if (profileHidden) part.hidden = true; else delete part.hidden;
                content = JSON.stringify(part);
                partPut = true;
            }
            size = enc.encode(content).length;
        } else if (f.encoding === 'base64') {
            content = decodePublishPng(rel, f.content);
            size = content.byteLength;   // quota はデコード後のバイト長で計量する
        } else {
            throw httpError(400, `unsupported encoding: ${f.encoding}`);
        }
        if (hiddenArticleOf(rel)) {
            const pKey = `pushed/${sess.siteId}/${rel}`;
            delta += size - (hiddenPushedSizes.get(pKey) || 0);
            puts.push({ key: pKey, content });
            continue;   // keep に入れない＝sites/ に残る同じ物は下で消す
        }
        keep.add(key);
        delta += size - (existing.get(key) || 0);
        puts.push({ key, content });
    }
    if (profileHidden) avatarKey = null;
    // 置く順 (イシュー#896・#874 の実測): アイコン → 記事 → サイト直下 (一覧の index.html 等) → profile.json。
    // 途中で落ちても、置けた物が指す絵は在る (新しい部品が新しいアイコンを指すのは、アイコンと記事を置き終えた後)。
    const putRank = (key) => {
        const rel = key.slice(base.length);
        if (AVATAR_FILE.test(rel)) return 0;
        if (rel.includes('/')) return 1;
        if (rel === PROFILE_PART_FILE) return 3;
        return 2;
    };
    puts.sort((a, b) => putRank(a.key) - putRank(b.key));
    // アイコンの古い版 (イシュー#896): 部品 (profile.json) と一緒に新しいアイコンを置く時は、今回の版と1つ前の版
    // (今 R2 に在る profile.json が指す版) を残し、それより古い版を消す (配信の控えの間は1つ前を指すページが残るため)。
    let prevAvatarV = null;
    if (avatarKey !== null && partPut && !deleteMissing) {
        const cur = await env.BUCKET.get(base + PROFILE_PART_FILE);
        if (cur && typeof cur.text === 'function') {
            try { const v = JSON.parse(await cur.text()).avatarV; if (typeof v === 'string' && AVATAR_VERSION.test(v)) prevAvatarV = v; } catch (e) { /* 読めない時は消さない */ }
        }
    }
    // アイコンは1人1枚: 隠されている時は全部、deleteMissing に依らず消す。置いた時の別の版は deleteMissing の時だけ消す
    // (イシュー#816: 自分のページだけの反映 (deleteMissing:false) では記事の頁がまだ古い版 ../avatar-<旧>.png を指すため、
    // 消すと記事の頁の絵が切れる。古い版は次の記事の公開 (deleteMissing:true) で消える)。
    const dropOldAvatar = (key) => {
        const m = AVATAR_FILE.exec(key.slice(base.length));
        if (!m) return false;
        if (profileHidden || (avatarKey !== null && deleteMissing)) return true;
        return prevAvatarV !== null && m[1] !== prevAvatarV;   // 今回の版は keep に在る
    };
    const inRemoved = (key) => removeSet.has(key.slice(base.length).split('/')[0]) && key.slice(base.length).includes('/');
    const deletes = [];
    for (const [key, size] of existing) {
        if (keep.has(key)) continue;
        if (deleteMissing || dropOldAvatar(key) || inRemoved(key) || hiddenArticleOf(key.slice(base.length))) { deletes.push(key); delta -= size; }
    }
    // 非表示の記事の sites/ の残りは index.html を先に消す (配信の入口を先に断つ)
    deletes.sort((a, b) => (hiddenArticleOf(b.slice(base.length)) !== null && b.endsWith('/index.html')) - (hiddenArticleOf(a.slice(base.length)) !== null && a.endsWith('/index.html')));
    // 公開の後に R2 に残るアイコンの版 (今ある物＋今回置く物−消す物。R2 を読み足さない＝C-3 の8)
    const dropped = new Set(deletes);
    const avatarVersions = new Set();
    for (const key of [...existing.keys(), ...keep]) {
        const m = AVATAR_FILE.exec(key.slice(base.length));
        if (m && !dropped.has(key)) avatarVersions.add(m[1]);
    }

    // quota 判定 (R2 へ書き込む前に弾く)。超過なら 413 (HubStorageAdapter が HubQuotaError 化)
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (rec && (await getUsed(env, sess.uid)) + delta > (await getPlan(env, sess.uid)).quotaBytes) throw httpError(413, 'quota exceeded');

    // 本人の Amazon アフィタグを記録 (/go が Plus 時に解決して使う)。文字種を制限。
    // affiliateTag は uid レコードに書く。課金 (setPlan) は plan:<uid>、使用量 (addUsage) は usage:<uid> を
    // 書くのでキーを共有せず、これらの並行書込が互いをクロバーしない (ADR-035 競合対策)。
    if (rec && typeof affiliateTag === 'string') await applyAffiliateTag(env, sess.uid, rec, affiliateTag);

    // 全 put を先に (失敗時はここで throw → delete に進まず旧ファイルを消さない)、最後に削除
    for (const p of puts) await env.BUCKET.put(p.key, p.content);
    for (const key of deletes) await env.BUCKET.delete(key);

    await addUsage(env, sess.uid, delta);
    // S6 (ADR-076): username 設定済みなら新URL、未設定 (移行未了) なら従来どおり旧URLを返す。
    // serveSite の 301 分岐と同じ判定基準 (uid:<uid>.username の有無)。
    const siteUrl = rec && rec.username
        ? `https://bookshelf.asayake.org/${rec.username}/`
        : `https://${env.HUB_DOMAIN}/public/${sess.siteId}/`;
    // 一覧に出さない印 (unlisted: true・運営のテスト専用アカウント用に運営が KV を直接書く)。印の正本は uname:<username>
    // の1か所 (bookshelf-cdn の noindex・seo.js の sitemap 除外が既に読むレコード)。uid → username は uid レコードから引ける。
    // username 未設定のアカウントは uname: レコードが無い＝印を持てない (印を付けるには先に username を設定する)。
    const unameRec = rec && rec.username ? await env.KV.get(`uname:${rec.username}`, 'json') : null;
    const unlisted = !!(unameRec && unameRec.uid === sess.uid && unameRec.unlisted === true);
    // 索引 (ADR-099): ハブ公開の記事だけを D1 に載せる。R2 反映が済んだ後に行い、失敗しても公開自体は成功させる。
    const idx = await syncArticleIndex(env, sess.uid, { files, index, deleteMissing: !!deleteMissing, siteUrl, unlisted, removeIds });
    // プロフィールの写し (イシュー#808): 行の持ち主はセッションの uid だけで決める (body の uid/username/siteId は読まない)。
    // 検査に落ちても公開は成功させ、profileSkipped に理由を返す (indexSkipped と同じ型)。profile の無い公開 (古いアプリ) は null。
    const prof = await syncProfile(env, sess.uid, profile, unlisted, { avatarVersions, hidden: profileHidden });
    return json({
        ok: true, siteId: sess.siteId, siteUrl, published: files.length, indexed: idx.indexed, ...(idx.reason ? { indexSkipped: idx.reason } : {}),
        ...(prof ? { profile: prof.state, ...(prof.reason ? { profileSkipped: prof.reason } : {}) } : {})
    });
}

// ===== push の受け口 (イシュー#958・切り替え isPushSplit の裏・案A') =====
// 記事のファイル (<publicId>/…) は pushed/<siteId>/ に置き、公開中 (published) の記事だけを sites/<siteId>/ へも写す。
// 記事でない物 (一覧 index.html・profile.json・avatar-*) は今どおり sites/<siteId>/ 直下。
const ARTICLE_REL = /^([0-9A-Za-z]{10})\/(.+)$/;
function articleIdOf(rel) { const m = ARTICLE_REL.exec(rel); return m ? m[1] : null; }

// Amazon アフィタグの検査と記録の1か所 (POST /publish と POST /publish/settings)。空も受ける (タグを外す)。
// 返り値: 'bad' (文字種が合わない＝記録しない) | 'same' | 'saved'
async function applyAffiliateTag(env, uid, rec, affiliateTag) {
    const t = String(affiliateTag).trim().slice(0, 32);
    if (!/^[A-Za-z0-9_-]*$/.test(t)) return 'bad';
    if ((rec.affiliateTag || '') === t) return 'same';
    rec.affiliateTag = t;
    await env.KV.put(`uid:${uid}`, JSON.stringify(rec));
    return 'saved';
}

// 一覧に出さない印 (unlisted) の人か。印の正本は uname:<username> (handlePublish と同じ読み方)
async function readUnlisted(env, uid, rec) {
    if (!rec || !rec.username) return false;
    const u = await env.KV.get(`uname:${rec.username}`, 'json');
    return !!(u && u.uid === uid && u.unlisted === true);
}

// 公開の門の1か所 (イシュー#958)。足りない物の名前の列を返す (空＝満たす)。
//   'username' = URL の名前 (KV uid:<uid>.username) が無い
//   'name'     = 名前が空 (この push の profile の名前と D1 profiles.display_name のどちらも空)。
//                unlisted の人 (運営のテスト用・profiles の行を持たない作り) には当てない
// D1 が読めない時は throw する (呼ぶ側で「決めない」へ倒す)。
async function gateReasons(env, uid, { profile } = {}) {
    const out = [];
    const rec = await env.KV.get(`uid:${uid}`, 'json');
    if (!rec || !rec.username) out.push('username');
    if (!(await readUnlisted(env, uid, rec))) {
        let name = '';
        if (profile && typeof profile === 'object' && !Array.isArray(profile)) {
            // push の名前を採るのは syncProfile が保存する時と同じ条件 (名前も自己紹介・リンクも検査を通る) だけ (イシュー#959 step6)。
            // 自己紹介・リンクが落ちた公開は名前も保存されない＝門だけ通ると D1 の名前が空のまま記事が出る
            const n = normalizeProfileName(profile.displayName);
            if (!n.error && !parseProfileTexts(profile).error) name = n.name;
        }
        if (!name && hasD1(env)) {
            const row = await env.DB.prepare(`SELECT display_name FROM profiles WHERE uid = ?1`).bind(uid).first();
            name = row && row.display_name ? String(row.display_name) : '';
        }
        if (!name) out.push('name');
    }
    return out;
}

// pushed/ の1記事を sites/ へ写す (get → put・index.html を最後)。運営の非表示 (sites.hidden=1) の時は写さない
async function copyArticleToSites(env, uid, siteId, id) {
    if (hasD1(env)) {
        const h = await env.DB.prepare(`SELECT hidden FROM sites WHERE uid = ?1 AND public_id = ?2`).bind(uid, id).first();
        if (h && Number(h.hidden)) return false;
    }
    const pre = `pushed/${siteId}/${id}/`;
    const keys = [...(await listSizes(env, pre)).keys()];
    keys.sort((a, b) => (a === pre + 'index.html') - (b === pre + 'index.html'));
    for (const k of keys) {
        const o = await env.BUCKET.get(k);
        if (!o) continue;
        await env.BUCKET.put(`sites/${siteId}/${k.slice(`pushed/${siteId}/`.length)}`, await o.arrayBuffer());
    }
    return keys.length > 0;
}

// sites/ から1記事を外す。pushed/ に無い今の記事は、先に sites/ → pushed/ へ写す (手元に何も残らなくなるのを防ぐ)
async function removeArticleFromSites(env, siteId, id) {
    const sPre = `sites/${siteId}/${id}/`, pPre = `pushed/${siteId}/${id}/`;
    const sKeys = [...(await listSizes(env, sPre)).keys()];
    const pKeys = await listSizes(env, pPre);
    if (!pKeys.size) {
        for (const k of sKeys) {
            const o = await env.BUCKET.get(k);
            if (o) await env.BUCKET.put(pPre + k.slice(sPre.length), await o.arrayBuffer());
        }
    }
    await unpublishFromSites(env, `sites/${siteId}/`, id, sKeys.map(k => k.slice(`sites/${siteId}/`.length)));
}

async function writeArticleState(env, uid, id, state) {
    await env.DB.prepare(`INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(uid, public_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`).bind(uid, id, state, Date.now()).run();
}

// 公開待ちの繰り上げ (URL の名前を付けた後・名前が入った後)。門を満たせば pending を published にして sites/ へ写す。
// 失敗しても呼んだ側は成功させる (次の push で揃う)。
async function promotePending(env, uid) {
    try {
        if (!hasD1(env) || !isPushSplit(env, uid)) return 0;
        const rs = await env.DB.prepare(`SELECT public_id FROM article_pub WHERE uid = ?1 AND state = 'pending'`).bind(uid).all();
        const ids = (rs.results || []).map(r => r.public_id);
        if (!ids.length) return 0;
        if ((await gateReasons(env, uid)).length) return 0;
        const rec = await env.KV.get(`uid:${uid}`, 'json');
        if (!rec || !rec.siteId) return 0;
        for (const id of ids) {
            await writeArticleState(env, uid, id, 'published');
            await copyArticleToSites(env, uid, rec.siteId, id);
        }
        return ids.length;
    } catch (e) {
        console.warn('[promotePending] 公開待ちの繰り上げが失敗 (次の push で揃う):', e && e.message);
        return 0;
    }
}

// 自分の記事の id の集合 (pushed/ と sites/ の <publicId>/)
async function ownArticleIds(env, siteId) {
    const ids = new Set();
    for (const base of [`pushed/${siteId}/`, `sites/${siteId}/`]) {
        for (const key of (await listSizes(env, base)).keys()) { const id = articleIdOf(key.slice(base.length)); if (id) ids.add(id); }
    }
    return ids;
}

// GET /publish/articles (本人のセッションだけ・切り替えの裏だけ)
async function handlePublishArticles(request, env) {
    const sess = await requireAuth(request, env);
    if (!isPushSplit(env, sess.uid)) return json({ error: 'not found' }, 404);
    if (!hasD1(env)) throw httpError(503, 'd1 unavailable');
    const set = await env.DB.prepare(`SELECT auto_publish FROM publish_settings WHERE uid = ?1`).bind(sess.uid).first();
    const missing = await gateReasons(env, sess.uid);
    const ids = await ownArticleIds(env, sess.siteId);
    const st = new Map(((await env.DB.prepare(`SELECT public_id, state FROM article_pub WHERE uid = ?1`).bind(sess.uid).all()).results || []).map(r => [r.public_id, r.state]));
    const hid = new Set(((await env.DB.prepare(`SELECT public_id FROM sites WHERE uid = ?1 AND hidden = 1`).bind(sess.uid).all()).results || []).map(r => r.public_id));
    const sorted = [...ids].sort();
    const [meta, nums] = await Promise.all([ownArticleMeta(env, sess, sorted), ownArticleNumbers(env, sess.siteId, 0)]);
    return json({
        autoPublish: !set || Number(set.auto_publish) !== 0,
        // gate の各欄は「満たしているか」。missing は足りない物の名前の列
        gate: { name: !missing.includes('name'), username: !missing.includes('username'), missing },
        // publicId・state・moderated は #958 の欄。title 以降は管理画面 (イシュー#962) のために足した欄
        articles: sorted.map(id => ({
            publicId: id, state: st.get(id) || 'published', moderated: hid.has(id),
            ...meta.get(id), ...numsOf(nums, id)
        }))
    });
}

// ===== 管理画面 (/me) の口 (イシュー#962・切り替え isPushSplit の裏) =====
const ME_DAY_MS = 86400000;
const ME_ALL_MAX_DAYS = 365;

function decodeHtmlText(s) {
    return String(s).replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" })[e]);
}
// 記事の HTML から題を読む (og:title → <title>)。生成器は <title>題 — 名前</title> なので og:title を先に読む
function titleFromArticleHtml(html) {
    const og = String(html || '').match(/<meta property="og:title" content="([^"]*)">/);
    if (og && og[1].trim()) return decodeHtmlText(og[1]).trim();
    const t = String(html || '').match(/<title>([^<]*)<\/title>/);
    return t && t[1].trim() ? decodeHtmlText(t[1]).trim() : '';
}

// 自分の記事の題・タグ・URL・日付。D1 sites に行が在ればそこから、無ければ (unlisted の人・非公開だけの記事)
// R2 の記事の HTML (pushed/ → sites/) の題を読む。読めなければ publicId。URL は今の URL の名前で組む (改名の後も今の URL)。
async function ownArticleMeta(env, sess, ids) {
    const out = new Map();
    if (!ids.length) return out;
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    const uname = rec && rec.username ? rec.username : '';
    const rows = new Map(((await env.DB.prepare(
        `SELECT public_id, title, tags, url, published_at, modified_at FROM sites WHERE uid = ?1 AND public_id != ''`
    ).bind(sess.uid).all()).results || []).map(r => [r.public_id, r]));
    for (const id of ids) {
        const r = rows.get(id);
        const url = uname ? `https://bookshelf.asayake.org/${uname}/${id}/` : (r && r.url) || null;
        if (r) {
            out.set(id, {
                title: r.title || id, tags: r.tags ? String(r.tags).split(',').filter(Boolean) : [], url,
                publishedAt: r.published_at == null ? null : Number(r.published_at), modifiedAt: r.modified_at == null ? null : Number(r.modified_at)
            });
            continue;
        }
        let title = '';
        for (const base of [`pushed/${sess.siteId}/`, `sites/${sess.siteId}/`]) {
            const o = await env.BUCKET.get(`${base}${id}/index.html`);
            if (o) { title = titleFromArticleHtml(await o.text()); if (title) break; }
        }
        out.set(id, { title: title || id, tags: [], url, publishedAt: null, modifiedAt: null });
    }
    return out;
}

// 自分の記事ごとの数 (閲覧・スキ・ブックマーク)。since (epoch ms) より後に付いたスキ・ブックマークだけを数える (0 = 全部)。
// 閲覧は通算 (article_views)。期間で切る閲覧は呼ぶ側が article_views_daily で数える。
// ブックマークは自分で付けた分を数えない (handleMyArticleStats と同じ)。スキの鍵は '<siteId>/<publicId>' (#925)。
async function ownArticleNumbers(env, siteId, since) {
    const [v, l, b] = await Promise.all([
        env.DB.prepare(`SELECT public_id, views FROM article_views WHERE site_id = ?1`).bind(siteId).all(),
        env.DB.prepare(`SELECT target_id, COUNT(*) AS n FROM stars WHERE target_type = 'article' AND target_id >= ?1 AND target_id < ?2 AND created_at >= ?3 GROUP BY target_id`)
            .bind(`${siteId}/`, `${siteId}0`, since).all(),
        env.DB.prepare(`SELECT public_id, COUNT(*) AS n FROM bookmarks WHERE site_id = ?1 AND uid != owner_uid AND created_at >= ?2 GROUP BY public_id`).bind(siteId, since).all(),
    ]);
    const pre = `${siteId}/`.length;
    return {
        views: new Map((v.results || []).map(r => [r.public_id, Number(r.views) || 0])),
        likes: new Map((l.results || []).map(r => [String(r.target_id).slice(pre), Number(r.n) || 0])),
        bookmarks: new Map((b.results || []).map(r => [r.public_id, Number(r.n) || 0])),
    };
}
function numsOf(nums, id) {
    return { views: nums.views.get(id) || 0, likes: nums.likes.get(id) || 0, bookmarks: nums.bookmarks.get(id) || 0 };
}

// GET /me/stats?period=7|28|all (本人のセッションだけ・切り替えの裏だけ)。
// 合計と記事ごとの行は「公開中」の記事だけ＝listPublishedArticleIds (配信・sitemap・箱の件数と同じ判定) を通す。
// 日ごとの閲覧は JST の日。7/28 は今日を含む N 日、all は記録の在る最初の日から (最大 365 日)。
// スキ・ブックマークは付いた時刻 (created_at) で期間を切る。all の閲覧は通算 (article_views)。
async function handleMeStats(request, env, url) {
    const sess = await requireAuth(request, env);
    if (!isPushSplit(env, sess.uid)) return json({ error: 'not found' }, 404);
    if (!hasD1(env)) throw httpError(503, 'd1 unavailable');
    const period = url.searchParams.get('period') || '7';
    if (!['7', '28', 'all'].includes(period)) throw httpError(400, 'period must be 7, 28 or all');
    const now = Date.now();
    const to = jstDay(now);
    let from;
    if (period === 'all') {
        const first = await env.DB.prepare(`SELECT MIN(day) AS d FROM article_views_daily WHERE site_id = ?1`).bind(sess.siteId).first();
        const floor = jstDay(now - (ME_ALL_MAX_DAYS - 1) * ME_DAY_MS);
        from = first && first.d ? (first.d > floor ? first.d : floor) : to;
    } else {
        from = jstDay(now - (Number(period) - 1) * ME_DAY_MS);
    }
    const since = period === 'all' ? 0 : Date.parse(`${from}T00:00:00+09:00`);
    const live = (await listPublishedArticleIds(env.BUCKET, sess.siteId)).sort();
    const liveSet = new Set(live);
    const [nums, dailyRs, meta] = await Promise.all([
        ownArticleNumbers(env, sess.siteId, since),
        env.DB.prepare(`SELECT public_id, day, views FROM article_views_daily WHERE site_id = ?1 AND day >= ?2 AND day <= ?3`).bind(sess.siteId, from, to).all(),
        ownArticleMeta(env, sess, live),
    ]);
    const byDay = new Map();
    const periodViews = new Map();
    for (const r of dailyRs.results || []) {
        if (!liveSet.has(r.public_id)) continue;
        const n = Number(r.views) || 0;
        byDay.set(r.day, (byDay.get(r.day) || 0) + n);
        periodViews.set(r.public_id, (periodViews.get(r.public_id) || 0) + n);
    }
    const daily = [];
    for (let t = Date.parse(`${from}T12:00:00+09:00`), end = Date.parse(`${to}T12:00:00+09:00`); t <= end; t += ME_DAY_MS) {
        const day = jstDay(t);
        daily.push({ day, views: byDay.get(day) || 0 });
    }
    const articles = live.map(id => {
        const n = numsOf(nums, id);
        const m = meta.get(id) || {};
        return { publicId: id, title: m.title || id, url: m.url || null, views: period === 'all' ? n.views : (periodViews.get(id) || 0), likes: n.likes, bookmarks: n.bookmarks };
    }).sort((a, b) => b.views - a.views || a.publicId.localeCompare(b.publicId));
    const sum = (k) => articles.reduce((s, a) => s + a[k], 0);
    return json({
        period, from, to,
        totals: { views: sum('views'), likes: sum('likes'), bookmarks: sum('bookmarks'), articles: articles.length },
        daily, articles
    });
}

// POST /publish/visibility {ids, publish} (本人のセッションだけ・切り替えの裏だけ)。行と R2 は sess だけで決める
async function handlePublishVisibility(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    if (!isPushSplit(env, sess.uid)) return json({ error: 'not found' }, 404);
    const { ids, publish } = await request.json().catch(() => ({}));
    if (!Array.isArray(ids) || !ids.length || ids.length > INDEX_MAX_PER_UID || ids.some(id => typeof id !== 'string' || !PUBLIC_ID.test(id))) throw httpError(400, 'bad ids');
    if (typeof publish !== 'boolean') throw httpError(400, 'publish must be boolean');
    if (!hasD1(env)) throw httpError(503, 'd1 unavailable');
    const own = await ownArticleIds(env, sess.siteId);
    const missing = publish ? await gateReasons(env, sess.uid) : [];
    const results = [];
    for (const id of new Set(ids)) {
        if (!own.has(id)) { results.push({ publicId: id, error: 'not found' }); continue; }
        if (!publish) {
            await writeArticleState(env, sess.uid, id, 'private');   // 先に印 (重なった push の読み直しが見る)
            await removeArticleFromSites(env, sess.siteId, id);
            results.push({ publicId: id, state: 'private' });
        } else if (missing.length) {
            await writeArticleState(env, sess.uid, id, 'pending');
            results.push({ publicId: id, state: 'pending', gate: missing });
        } else {
            await writeArticleState(env, sess.uid, id, 'published');
            const copied = await copyArticleToSites(env, sess.uid, sess.siteId, id);
            results.push({ publicId: id, state: 'published', ...(copied ? {} : { moderated: true }) });
        }
    }
    return json({ ok: true, results, gate: missing });
}

// POST /publish/settings {autoPublish?, affiliateTag?} (本人のセッションだけ・切り替えが off でも効く)
async function handlePublishSettings(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    const { autoPublish, affiliateTag } = await request.json().catch(() => ({}));
    if (autoPublish !== undefined && typeof autoPublish !== 'boolean') throw httpError(400, 'autoPublish must be boolean');
    if (affiliateTag !== undefined && typeof affiliateTag !== 'string') throw httpError(400, 'affiliateTag must be string');
    const out = { ok: true };
    if (affiliateTag !== undefined) {
        const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
        if (!rec) throw httpError(401, 'unknown session');
        const r = await applyAffiliateTag(env, sess.uid, rec, affiliateTag);
        if (r === 'bad') throw httpError(400, 'bad affiliateTag');
        out.affiliateTag = rec.affiliateTag || '';
    }
    if (autoPublish !== undefined) {
        if (!hasD1(env)) throw httpError(503, 'd1 unavailable');
        await env.DB.prepare(`INSERT INTO publish_settings (uid, auto_publish, updated_at) VALUES (?1, ?2, ?3)
            ON CONFLICT(uid) DO UPDATE SET auto_publish = excluded.auto_publish, updated_at = excluded.updated_at`).bind(sess.uid, autoPublish ? 1 : 0, Date.now()).run();
        out.autoPublish = autoPublish;
    }
    return json(out);
}

// quota の数え方の1か所 (R21): 記事ごとに pushed/ に在ればその大きさ、無ければ (今の記事) sites/ の大きさ。
// 加えて記事でない sites/ の物。sites/ の記事の写しは pushed/ に在る間は数えない。
function countedBytes(sitesMap, pushedMap, sBase, pBase) {
    const pushedById = new Map(), sitesById = new Map();
    let total = 0;
    for (const [key, size] of pushedMap) {
        const id = articleIdOf(key.slice(pBase.length));
        if (id) pushedById.set(id, (pushedById.get(id) || 0) + size); else total += size;
    }
    for (const [key, size] of sitesMap) {
        const id = articleIdOf(key.slice(sBase.length));
        if (id) sitesById.set(id, (sitesById.get(id) || 0) + size); else total += size;
    }
    for (const [id, size] of pushedById) total += size;
    for (const [id, size] of sitesById) if (!pushedById.has(id)) total += size;
    return total;
}

async function listSizes(env, prefix) {
    const out = new Map();
    let cursor;
    do {
        const res = await env.BUCKET.list({ prefix, cursor });
        for (const o of res.objects) out.set(o.key, o.size);
        cursor = res.truncated ? res.cursor : undefined;
    } while (cursor);
    return out;
}

async function handlePublishSplit(request, env, sess) {
    const { files, deleteMissing, affiliateTag, index, profile, deletes: deleteIds } = await request.json().catch(() => ({}));
    if (!Array.isArray(files)) throw httpError(400, 'files required');
    const sBase = `sites/${sess.siteId}/`, pBase = `pushed/${sess.siteId}/`;
    const removeIds = deleteIds === undefined || deleteIds === null ? [] : deleteIds;
    if (!Array.isArray(removeIds) || removeIds.length > INDEX_MAX_PER_UID || removeIds.some(id => typeof id !== 'string' || !PUBLIC_ID.test(id))) {
        throw httpError(400, 'bad deletes');
    }
    const sitesEx = await listSizes(env, sBase);
    const pushedEx = await listSizes(env, pBase);
    const profileHidden = await readProfileHidden(env, sess.uid);

    const enc = new TextEncoder();
    const sitePuts = [];                 // 記事でない物 (sites/ 直下)
    const artPuts = new Map();           // publicId → [{ rel, content }]
    const keep = new Set();              // 今回置く key (sites/ と pushed/)
    let avatarKey = null, partPut = false;
    const removeSet = new Set(removeIds);
    for (const f of files) {
        const rel = safeRel(f.path);
        if (removeSet.has(rel.split('/')[0])) throw httpError(400, `put and delete the same article: ${rel}`);
        const aid = articleIdOf(rel);
        const key = (aid ? pBase : sBase) + rel;
        const isAvatar = AVATAR_FILE.test(rel);
        if (isAvatar) {
            if (avatarKey !== null) throw httpError(400, 'only one avatar per publish');
            if (f.encoding !== 'base64') throw httpError(400, `avatar must be base64 png: ${rel}`);
            avatarKey = key;
            if (profileHidden) continue;
        }
        let content;
        if (f.encoding === undefined || f.encoding === null || f.encoding === '') {
            content = f.content || '';
            if (rel === PROFILE_PART_FILE) {
                let part;
                try { part = JSON.parse(content); } catch (e) { throw httpError(400, 'bad profile.json'); }
                if (!part || typeof part !== 'object' || Array.isArray(part)) throw httpError(400, 'bad profile.json');
                if (profileHidden) part.hidden = true; else delete part.hidden;
                content = JSON.stringify(part);
                partPut = true;
            }
        } else if (f.encoding === 'base64') {
            content = decodePublishPng(rel, f.content);
        } else {
            throw httpError(400, `unsupported encoding: ${f.encoding}`);
        }
        keep.add(key);
        if (aid) { if (!artPuts.has(aid)) artPuts.set(aid, []); artPuts.get(aid).push({ rel, key, content }); }
        else sitePuts.push({ key, content });
    }
    if (profileHidden) avatarKey = null;
    const putRank = (key) => {
        const rel = key.slice(sBase.length);
        if (AVATAR_FILE.test(rel)) return 0;
        if (rel === PROFILE_PART_FILE) return 3;
        return 2;
    };
    sitePuts.sort((a, b) => putRank(a.key) - putRank(b.key));
    let prevAvatarV = null;
    if (avatarKey !== null && partPut && !deleteMissing) {
        const cur = await env.BUCKET.get(sBase + PROFILE_PART_FILE);
        if (cur && typeof cur.text === 'function') {
            try { const v = JSON.parse(await cur.text()).avatarV; if (typeof v === 'string' && AVATAR_VERSION.test(v)) prevAvatarV = v; } catch (e) { /* 読めない時は消さない */ }
        }
    }
    const dropOldAvatar = (rel) => {
        const m = AVATAR_FILE.exec(rel);
        if (!m) return false;
        if (profileHidden || (avatarKey !== null && deleteMissing)) return true;
        return prevAvatarV !== null && m[1] !== prevAvatarV;
    };

    // 消す記事 (removeIds と、deleteMissing の時に今回送らなかった記事)
    const knownIds = new Set();
    for (const key of sitesEx.keys()) { const id = articleIdOf(key.slice(sBase.length)); if (id) knownIds.add(id); }
    for (const key of pushedEx.keys()) { const id = articleIdOf(key.slice(pBase.length)); if (id) knownIds.add(id); }
    const dropIds = new Set([...knownIds].filter(id => removeSet.has(id) || (deleteMissing && !artPuts.has(id))));
    // 記事でない物の消し (今の道と同じ決まり)
    const siteDeletes = [];
    for (const key of sitesEx.keys()) {
        const rel = key.slice(sBase.length);
        if (keep.has(key) || articleIdOf(rel)) continue;
        if (deleteMissing || dropOldAvatar(rel)) siteDeletes.push(key);
    }
    // 送った記事で今回送らなかったファイル (deleteMissing の時だけ pushed/ から消す)
    const staleArt = [];
    if (deleteMissing) for (const key of pushedEx.keys()) { const id = articleIdOf(key.slice(pBase.length)); if (id && artPuts.has(id) && !keep.has(key)) staleArt.push(key); }

    // 記事ごとの状態を決める (D1 が読めない時は決めない＝sites/ に書かない)
    const states = {};
    let stateSkipped = null, gate = [];
    const firstPush = new Set();
    if (artPuts.size) {
        try {
            if (!hasD1(env)) throw new Error('no-d1');
            const ids = [...artPuts.keys()];
            const ph = ids.map((_, i) => `?${i + 2}`).join(',');
            const rs = await env.DB.prepare(`SELECT public_id, state FROM article_pub WHERE uid = ?1 AND public_id IN (${ph})`).bind(sess.uid, ...ids).all();
            const rowState = new Map((rs.results || []).map(r => [r.public_id, r.state]));
            const setRow = await env.DB.prepare(`SELECT auto_publish FROM publish_settings WHERE uid = ?1`).bind(sess.uid).first();
            const auto = !setRow || Number(setRow.auto_publish) !== 0;
            gate = await gateReasons(env, sess.uid, { profile });
            for (const id of ids) {
                const has = (m, b) => [...m.keys()].some(k => k.startsWith(`${b}${id}/`));
                if (rowState.has(id)) {
                    const st = rowState.get(id);
                    states[id] = st === 'pending' && !gate.length ? 'published' : st;
                } else if (has(pushedEx, pBase) || has(sitesEx, sBase)) {
                    states[id] = 'published';   // 行が無い今の記事＝公開中
                } else {
                    firstPush.add(id);
                    states[id] = !auto ? 'private' : (gate.length ? 'pending' : 'published');
                }
            }
        } catch (e) {
            console.warn('[publish-split] 公開の状態を読めない (pushed/ にだけ置く):', e && e.message);
            stateSkipped = 'd1';
            for (const k of Object.keys(states)) delete states[k];
        }
    }

    // quota (R21): 数え方は countedBytes の1か所。sites/ への写しと消しは数えない
    const after = (ex, base, puts, dels) => {
        const m = new Map(ex);
        for (const key of dels) m.delete(key);
        for (const p of puts) m.set(p.key, typeof p.content === 'string' ? enc.encode(p.content).length : p.content.byteLength);
        return m;
    };
    const artPutList = [...artPuts.values()].flat();
    const pushedDel = [...pushedEx.keys()].filter(k => dropIds.has(articleIdOf(k.slice(pBase.length)))).concat(staleArt);
    const sitesDelArt = [...sitesEx.keys()].filter(k => dropIds.has(articleIdOf(k.slice(sBase.length))));
    const delta = countedBytes(after(sitesEx, sBase, sitePuts, [...siteDeletes, ...sitesDelArt]), after(pushedEx, pBase, artPutList, pushedDel), sBase, pBase)
        - countedBytes(sitesEx, pushedEx, sBase, pBase);
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (rec && (await getUsed(env, sess.uid)) + delta > (await getPlan(env, sess.uid)).quotaBytes) throw httpError(413, 'quota exceeded');
    if (rec && typeof affiliateTag === 'string') await applyAffiliateTag(env, sess.uid, rec, affiliateTag);

    // 置く順: アイコン → 記事 (pushed/) → 一覧等 → profile.json
    const ordered = [...sitePuts.filter(p => putRank(p.key) === 0), ...artPutList, ...sitePuts.filter(p => putRank(p.key) !== 0)];
    for (const p of ordered) await env.BUCKET.put(p.key, p.content);
    // 状態の行 (初めての push の記事だけ書く。行の在る記事は本人の選びを上書きしない・pending→published の繰り上げは書く)
    if (!stateSkipped && artPuts.size) {
        const now = Date.now();
        const stmts = [];
        for (const [id, st] of Object.entries(states)) {
            if (firstPush.has(id) || st === 'published') {
                stmts.push(env.DB.prepare(`INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?1, ?2, ?3, ?4)
                    ON CONFLICT(uid, public_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at
                    WHERE article_pub.state = 'pending'`).bind(sess.uid, id, st, now));
            }
        }
        // 行が無い今の記事 (published) は INSERT されるが、状態は同じ＝意味は変わらない
        try { await d1Batch(env, stmts); } catch (e) { console.warn('[publish-split] 状態の行を書けない:', e && e.message); stateSkipped = 'd1'; }
    }
    // 公開中の記事を sites/ へ写す (index.html を最後)。書いた後に状態を読み直し、公開中でなくなっていたら消す
    const copied = [];
    if (!stateSkipped) {
        // 運営に非表示にされた記事 (sites.hidden=1) は写さない (公開中のままでも配信は止めておく・step4)
        const hiddenNow = await readHiddenArticleIds(env, sess.uid);
        for (const [id, list] of artPuts) {
            if (states[id] !== 'published' || hiddenNow.has(id)) continue;
            const sorted = list.slice().sort((a, b) => (a.rel === `${id}/index.html`) - (b.rel === `${id}/index.html`));
            for (const p of sorted) await env.BUCKET.put(sBase + p.rel, p.content);
            copied.push(id);
        }
        const hiddenAfter = copied.length ? await readHiddenArticleIds(env, sess.uid) : new Set();
        for (const id of copied) {
            let st;
            try { st = await readArticleState(env, sess.uid, id); } catch (e) { st = null; }
            if (st !== null && isPublishedState(st) && !hiddenAfter.has(id)) continue;
            await unpublishFromSites(env, sBase, id, artPuts.get(id).map(p => p.rel));
            states[id] = st || states[id];
        }
    }
    // 消す: 記事でない物 → 記事 (sites/ の index.html → sites/ の他 → pushed/)
    for (const key of siteDeletes) await env.BUCKET.delete(key);
    for (const id of dropIds) {
        const rels = [...sitesEx.keys()].filter(k => articleIdOf(k.slice(sBase.length)) === id).map(k => k.slice(sBase.length));
        await unpublishFromSites(env, sBase, id, rels);
    }
    for (const key of pushedDel) await env.BUCKET.delete(key);
    if (dropIds.size && hasD1(env)) {
        try {
            const ids = [...dropIds];
            for (let i = 0; i < ids.length; i += SQL_CHUNK) {
                const chunk = ids.slice(i, i + SQL_CHUNK);
                await env.DB.prepare(`DELETE FROM article_pub WHERE uid = ?1 AND public_id IN (${chunk.map((_, k) => `?${k + 2}`).join(',')})`).bind(sess.uid, ...chunk).run();
            }
        } catch (e) { console.warn('[publish-split] 状態の行を消せない:', e && e.message); }
    }
    await addUsage(env, sess.uid, delta);

    const siteUrl = rec && rec.username ? `https://bookshelf.asayake.org/${rec.username}/` : `https://${env.HUB_DOMAIN}/public/${sess.siteId}/`;
    const unameRec = rec && rec.username ? await env.KV.get(`uname:${rec.username}`, 'json') : null;
    const unlisted = !!(unameRec && unameRec.uid === sess.uid && unameRec.unlisted === true);
    const idx = await syncArticleIndex(env, sess.uid, { files, index, deleteMissing: !!deleteMissing, siteUrl, unlisted, removeIds });
    const avatarVersions = new Set();
    const finalSites = after(sitesEx, sBase, sitePuts, siteDeletes);
    for (const key of finalSites.keys()) { const m = AVATAR_FILE.exec(key.slice(sBase.length)); if (m) avatarVersions.add(m[1]); }
    const prof = await syncProfile(env, sess.uid, profile, unlisted, { avatarVersions, hidden: profileHidden });
    return json({
        ok: true, siteId: sess.siteId, siteUrl, published: files.length, indexed: idx.indexed, ...(idx.reason ? { indexSkipped: idx.reason } : {}),
        ...(prof ? { profile: prof.state, ...(prof.reason ? { profileSkipped: prof.reason } : {}) } : {}),
        states, gate, ...(stateSkipped ? { stateSkipped } : {})
    });
}

// sites/ から1記事を外す (index.html を先に、残りを後に)。rels は消す候補の相対パス
async function unpublishFromSites(env, sBase, id, rels) {
    const idxRel = `${id}/index.html`;
    await env.BUCKET.delete(sBase + idxRel);
    for (const rel of new Set(rels)) if (rel !== idxRel) await env.BUCKET.delete(sBase + rel);
}

// ===== プロフィールの写し (イシュー#808・D1 profiles) =====
// 公開名義 (30字)・状態・アイコンの版。自己紹介・リンク (イシュー#959) は profile に bio・links が在る時だけ検査して保存し、
// texts_at を進める (cf-worker/profile-part.js parseProfileTexts)。無い公開 (古いアプリ) は bio・links・texts_at を触らない。
// 1つでも検査に落ちたら名前も含めて何も保存せず profileSkipped に理由を返す。hidden の行も bio・links は保存する (伏せるのは出す時)。
// アイコン (イシュー#814): 実体はサイト直下の avatar-<16進小文字8桁>.png (256×256・300KB 以下・1人1枚)。
// avatar_v に入れるのは「profile.avatar が形に合い・公開の後にその file が在り・隠されていない」時だけ (不変条件2＝avatar_v は在る file だけを指す)。
const PROFILE_NAME_MAX = 30;
const AVATAR_FILE = /^avatar-([0-9a-f]{8})\.png$/;
const AVATAR_VERSION = /^[0-9a-f]{8}$/;
async function readProfileHidden(env, uid) {
    if (!hasD1(env)) return false;
    try {
        const row = await env.DB.prepare(`SELECT status FROM profiles WHERE uid = ?1`).bind(uid).first();
        return !!(row && row.status === 'hidden');
    } catch (e) {
        console.warn('[profile] status を読めない (隠されていない扱いで公開を続ける):', e && e.message);
        return false;
    }
}
// 制御文字・ゼロ幅・向きを変える文字 (見た目を偽る・行を壊す字)
const PROFILE_BAD_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
function normalizeProfileName(v) {
    if (v === undefined || v === null) return { name: '' };
    if (typeof v !== 'string') return { error: 'bad-display-name' };
    const name = v.replace(PROFILE_BAD_CHARS, '').replace(/\s+/g, ' ').trim();
    if ([...name].length > PROFILE_NAME_MAX) return { error: 'display-name-too-long' };
    return { name };
}
async function syncProfile(env, uid, profile, unlisted, { avatarVersions = new Set(), hidden = false } = {}) {
    if (!hasD1(env)) return profile == null ? null : { state: 'skipped', reason: 'no-d1' };
    try {
        if (unlisted) {
            // 一覧に出さない印のアカウントは行を作らず、在れば消す (記事の索引と同じ扱い)
            await env.DB.prepare(`DELETE FROM profiles WHERE uid = ?1`).bind(uid).run();
            return profile == null ? null : { state: 'skipped', reason: 'unlisted' };
        }
        // profile を保存しない公開 (古いアプリ・検査落ち) は行を触らない。ただし avatar_v の指す file が無くなった時だけ '' に直す (不変条件2)。
        // 直しが D1 の失敗で通らなくても、返すのは検査の理由のまま (公開は成功扱い)。
        const keepRow = async (out) => {
            try {
                const cur = await env.DB.prepare(`SELECT avatar_v FROM profiles WHERE uid = ?1`).bind(uid).first();
                if (cur && cur.avatar_v && !avatarVersions.has(cur.avatar_v)) {
                    // updated_at も進める (配る時に D1 から組む道の ETag がこの値で替わる・#959 step4)
                    await env.DB.prepare(`UPDATE profiles SET avatar_v = '', updated_at = ?2 WHERE uid = ?1`).bind(uid, Date.now()).run();
                }
            } catch (e) {
                console.warn('[profile] avatar_v を直せない (公開は成功扱い):', e && e.message);
            }
            return out;
        };
        if (profile == null) return await keepRow(null);
        if (typeof profile !== 'object' || Array.isArray(profile)) return await keepRow({ state: 'skipped', reason: 'bad-profile' });
        const n = normalizeProfileName(profile.displayName);
        if (n.error) return await keepRow({ state: 'skipped', reason: n.error });
        const t = parseProfileTexts(profile);
        if (t.error) return await keepRow({ state: 'skipped', reason: t.error });
        const av = typeof profile.avatar === 'string' && AVATAR_VERSION.test(profile.avatar) && avatarVersions.has(profile.avatar) && !hidden
            ? profile.avatar : '';
        const now = Date.now();
        // status・report_count・created_at は触らない (hidden は本人の公開では戻らない)。hidden の行の avatar_v は常に ''。
        // bio・links・texts_at は自己紹介・リンクを受けた時だけ替える (excluded.texts_at が 0 = 受けていない＝今の値のまま)。
        await env.DB.prepare(
            `INSERT INTO profiles (uid, display_name, avatar_v, status, report_count, created_at, updated_at, bio, links, texts_at)
             VALUES (?1, ?2, ?4, 'active', 0, ?3, ?3, ?5, ?6, ?7)
             ON CONFLICT(uid) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at,
                avatar_v = CASE WHEN profiles.status = 'hidden' THEN '' ELSE excluded.avatar_v END,
                bio = CASE WHEN excluded.texts_at > 0 THEN excluded.bio ELSE profiles.bio END,
                links = CASE WHEN excluded.texts_at > 0 THEN excluded.links ELSE profiles.links END,
                texts_at = CASE WHEN excluded.texts_at > 0 THEN excluded.texts_at ELSE profiles.texts_at END`
        ).bind(uid, n.name, now, av, t.present ? t.bio : '', t.present ? JSON.stringify(t.links) : '[]', t.present ? now : 0).run();
        const row = await env.DB.prepare(`SELECT status FROM profiles WHERE uid = ?1`).bind(uid).first();
        if (n.name) await promotePending(env, uid);   // イシュー#958: 名前が入ったら公開待ちを繰り上げる (失敗しても成功させる)
        return { state: row && row.status === 'hidden' ? 'hidden' : 'saved' };
    } catch (e) {
        console.warn('[profile] D1 への書き込みが失敗 (公開は成功扱い):', e && e.message);
        return profile == null ? null : { state: 'skipped', reason: 'error' };
    }
}

// ===== プロフィールを直す口 (イシュー#959・管理画面④の土台): PUT /profile {displayName?, bio?, links?} =====
// 本人のセッションだけ。行はセッションの uid だけで決める (body の uid/username/siteId は読まない)。部分更新:
//   displayName は在れば normalizeProfileName。bio・links は片方だけでも、無い方を今の行の値で補ってから parseProfileTexts で両方を検査する
//   (公開 POST /publish と同じ検査・同じ欄)。1つでも落ちたら何も保存せず 400 {error:<理由>}。
//   一覧に出さない印の人は行を持たない作り＝409 'unlisted'。status・avatar_v・report_count は触らない (hidden は本人では戻らない)。
// 応答は保存後の値 { ok, profile:{displayName, bio, links:[{kind,url}], avatar, hidden} } (uid は出さない)。
// ⑦までは後勝ち: 公開 (POST /publish) のアプリの値もここで書いた値も、後から届いた方が D1 に残る。
async function handleProfilePut(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'bad-body');
    const hasName = body.displayName !== undefined;
    const hasTexts = body.bio !== undefined || body.links !== undefined;
    if (!hasName && !hasTexts) throw httpError(400, 'empty');
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    const unameRec = rec && rec.username ? await env.KV.get(`uname:${rec.username}`, 'json') : null;
    if (unameRec && unameRec.uid === sess.uid && unameRec.unlisted === true) throw httpError(409, 'unlisted');
    let name = null;
    if (hasName) {
        const n = normalizeProfileName(body.displayName);
        if (n.error) throw httpError(400, n.error);
        name = n.name;
    }
    const cur = await env.DB.prepare(`SELECT display_name, bio, links FROM profiles WHERE uid = ?1`).bind(sess.uid).first();
    let t = { present: false };
    if (hasTexts) {
        let curLinks = [];
        try { const a = JSON.parse((cur && cur.links) || '[]'); if (Array.isArray(a)) curLinks = a; } catch (_) { /* 壊れた行は空として補う */ }
        t = parseProfileTexts({
            bio: body.bio !== undefined ? body.bio : ((cur && cur.bio) || ''),
            links: body.links !== undefined ? body.links : curLinks
        });
        if (t.error) throw httpError(400, t.error);
    }
    const now = Date.now();
    // 行が無ければ作る (名前を送らなければ '')。在れば送った欄だけ替える。
    await env.DB.prepare(
        `INSERT INTO profiles (uid, display_name, avatar_v, status, report_count, created_at, updated_at, bio, links, texts_at)
         VALUES (?1, ?2, '', 'active', 0, ?3, ?3, ?4, ?5, ?6)
         ON CONFLICT(uid) DO UPDATE SET updated_at = excluded.updated_at,
            display_name = CASE WHEN ?7 = 1 THEN excluded.display_name ELSE profiles.display_name END,
            bio = CASE WHEN excluded.texts_at > 0 THEN excluded.bio ELSE profiles.bio END,
            links = CASE WHEN excluded.texts_at > 0 THEN excluded.links ELSE profiles.links END,
            texts_at = CASE WHEN excluded.texts_at > 0 THEN excluded.texts_at ELSE profiles.texts_at END`
    ).bind(sess.uid, name == null ? '' : name, now, t.present ? t.bio : '', t.present ? JSON.stringify(t.links) : '[]', t.present ? now : 0, hasName ? 1 : 0).run();
    if (hasName && name) await promotePending(env, sess.uid);   // 名前が入ったら公開待ちを繰り上げる (公開の口と同じ・#958。失敗しても成功させる)
    const row = await env.DB.prepare(`SELECT display_name, avatar_v, status, bio, links FROM profiles WHERE uid = ?1`).bind(sess.uid).first();
    let links = [];
    try { const a = JSON.parse(row.links || '[]'); if (Array.isArray(a)) links = a.map(l => ({ kind: String(l.kind), url: String(l.url) })); } catch (_) { /* 空で返す */ }
    return json({ ok: true, profile: { displayName: row.display_name || '', bio: row.bio || '', links, avatar: row.avatar_v || null, hidden: row.status === 'hidden' } });
}

// ===== 管理画面の設定の口 (イシュー#962・切り替え isPushSplit の裏) =====
// GET /me/settings: 設定タブが読む値。名前・自己紹介・リンク・アイコンは D1 profiles (PUT /profile と同じ欄)。
// 一覧に出さない印の人は PUT /profile が 409 'unlisted' (行を持たない作り)＝ここでは unlisted:true を返し、プロフィールの欄は空で返す
// (自動公開・URL の名前・タグは読めるように 200 にする)。affiliateTag は表示だけ (変えるのはアプリの設定・#953)。
async function handleMeSettings(request, env) {
    const sess = await requireAuth(request, env);
    if (!isPushSplit(env, sess.uid)) return json({ error: 'not found' }, 404);
    requireD1(env);
    const rec = (await env.KV.get(`uid:${sess.uid}`, 'json')) || {};
    const username = rec.username || null;
    const unlisted = await readUnlisted(env, sess.uid, rec);
    const set = await env.DB.prepare(`SELECT auto_publish FROM publish_settings WHERE uid = ?1`).bind(sess.uid).first();
    const missing = await gateReasons(env, sess.uid);
    let profile = { name: '', bio: '', links: [], avatarUrl: null, hidden: false };
    if (!unlisted) {
        const row = await env.DB.prepare(`SELECT display_name, avatar_v, status, bio, links FROM profiles WHERE uid = ?1`).bind(sess.uid).first();
        if (row) {
            let links = [];
            try { const a = JSON.parse(row.links || '[]'); if (Array.isArray(a)) links = a.map(l => ({ kind: String(l.kind), url: String(l.url) })); } catch (_) { /* 空で返す */ }
            const hidden = row.status === 'hidden';
            const v = !hidden && AVATAR_VERSION.test(String(row.avatar_v || '')) ? row.avatar_v : '';
            profile = {
                name: row.display_name || '', bio: row.bio || '', links, hidden,
                avatarUrl: v && username ? `https://bookshelf.asayake.org/${username}/avatar-${v}.png` : null,
            };
        }
    }
    return json({
        autoPublish: !set || Number(set.auto_publish) !== 0,
        affiliateTag: rec.affiliateTag || '',
        username, unlisted,
        ...profile,
        limits: { name: PROFILE_NAME_MAX, bio: PROFILE_LIMITS.bio, bioLines: PROFILE_LIMITS.bioLines, links: PROFILE_LIMITS.links },
        gate: { name: !missing.includes('name'), username: !missing.includes('username'), missing },
    });
}

// PUT /profile/avatar (本文＝256×256 の PNG のバイト列・画面の側で縮める)。本人だけ・切り替えの裏だけ。
// 置き場は公開と同じ sites/<siteId>/avatar-<16進8桁>.png (#814)。版は中身の SHA-256 の先頭8桁。
// D1 profiles.avatar_v を新しい版にして updated_at を進める (#959 の部品と ETag が読む)。
// 古い版は「今回の版」と「1つ前の版 (D1 が指していた版・profile.json が指す版)」を残して消す (#896 と同じ＝配信の控えや
// アプリが焼いたページの間は1つ前を指すページが残るため)。使用量は置いた分と消した分を足し引きする。
// 一覧に出さない印の人は 409 'unlisted'・運営が隠した人は 409 'hidden' (隠されている間は置かない・公開の道と同じ)。
async function handleAvatarPut(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    if (!isPushSplit(env, sess.uid)) return json({ error: 'not found' }, 404);
    requireD1(env);
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (await readUnlisted(env, sess.uid, rec)) throw httpError(409, 'unlisted');
    const cur = await env.DB.prepare(`SELECT avatar_v, status FROM profiles WHERE uid = ?1`).bind(sess.uid).first();
    if (cur && cur.status === 'hidden') throw httpError(409, 'hidden');
    const len = Number(request.headers.get('Content-Length') || 0);
    if (len > AVATAR_MAX_BYTES) throw httpError(413, 'binary too large: avatar');
    const bytes = new Uint8Array(await request.arrayBuffer());
    checkAvatarPng(bytes, 'avatar');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const v = [...hash.slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
    const base = `sites/${sess.siteId}/`;
    const key = `${base}avatar-${v}.png`;
    const existing = new Map();
    let cursor;
    do {
        const res = await env.BUCKET.list({ prefix: `${base}avatar-`, cursor });
        for (const o of res.objects || []) if (AVATAR_FILE.test(o.key.slice(base.length))) existing.set(o.key, o.size || 0);
        cursor = res.truncated ? res.cursor : undefined;
    } while (cursor);
    const keepV = new Set([v]);
    if (cur && AVATAR_VERSION.test(String(cur.avatar_v || ''))) keepV.add(cur.avatar_v);
    const part = await env.BUCKET.get(base + PROFILE_PART_FILE);
    if (part && typeof part.text === 'function') {
        try { const pv = JSON.parse(await part.text()).avatarV; if (typeof pv === 'string' && AVATAR_VERSION.test(pv)) keepV.add(pv); } catch (_) { /* 読めない時は足さない */ }
    }
    const deletes = [...existing.keys()].filter(k => !keepV.has(AVATAR_FILE.exec(k.slice(base.length))[1]));
    const added = existing.has(key) ? 0 : bytes.length;
    const delta = added - deletes.reduce((sum, k) => sum + existing.get(k), 0);
    if (rec && delta > 0 && (await getUsed(env, sess.uid)) + delta > (await getPlan(env, sess.uid)).quotaBytes) throw httpError(413, 'quota exceeded');
    if (added) await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: 'image/png' } });
    const now = Date.now();
    // 先に新しい版を置いてから D1 を指し替え、最後に古い版を消す (不変条件2＝avatar_v は在る file だけを指す)
    await env.DB.prepare(
        `INSERT INTO profiles (uid, display_name, avatar_v, status, report_count, created_at, updated_at) VALUES (?1, '', ?2, 'active', 0, ?3, ?3)
         ON CONFLICT(uid) DO UPDATE SET avatar_v = excluded.avatar_v, updated_at = excluded.updated_at`
    ).bind(sess.uid, v, now).run();
    for (const k of deletes) await env.BUCKET.delete(k);
    if (delta) await addUsage(env, sess.uid, delta);
    const username = rec && rec.username ? rec.username : null;
    return json({ ok: true, avatar: v, avatarUrl: username ? `https://bookshelf.asayake.org/${username}/avatar-${v}.png` : null, removed: deletes.length });
}

// ===== 索引 (ADR-099): ハブ公開の記事だけを D1 sites に記事単位で載せる =====
// 正本は「今回 R2 に置いた記事」= files の <publicId>/index.html。アプリが同送する index はタイトル・タグ等のメタだけで、
// files に無い publicId の要素は無視する (他人の URL・未公開記事は索引に入らない)。自前公開 (GitHub) は /publish を通らない＝索引されない。
const PUBLIC_ID_PATH = /^([0-9A-Za-z]{10})\/index\.html$/;
const PUBLIC_ID = /^[0-9A-Za-z]{10}$/;
// 書いた人の部品 (イシュー#896)。サイト直下に1つ。配る時に記事のページへ差し込む (author-part.js)
const PROFILE_PART_FILE = 'profile.json';

// ===== 公開したファイルを読む (イシュー#896): GET /publish/file?path=<相対> =====
// 端末が「公開した版の控え」を初めて作る時に、今公開中の一覧 index.html を読むための口 (配るページに CORS の許可は無い)。
// ログイン必須・自分の sites/<siteId>/ の下だけ・文字のファイルだけ・控えない (no-store)。
const PUBLISH_FILE_TEXT = /\.(html|json|txt|xml)$/;
async function handlePublishFile(request, env) {
    const sess = await requireAuth(request, env);
    const rel = safeRel(new URL(request.url).searchParams.get('path') || '');
    if (!PUBLISH_FILE_TEXT.test(rel)) throw httpError(400, 'text files only');
    // イシュー#958: 切り替えの裏では記事のファイルは pushed/ を読み、無ければ sites/ (今の記事)。記事でない物は sites/
    let obj = null;
    if (isPushSplit(env, sess.uid) && articleIdOf(rel)) obj = await env.BUCKET.get(`pushed/${sess.siteId}/${rel}`);
    if (!obj) obj = await env.BUCKET.get(`sites/${sess.siteId}/${rel}`);
    if (!obj) return json({ error: 'not found' }, 404);
    return new Response(await obj.text(), { headers: { 'Content-Type': contentType(rel), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
const INDEX_MAX_PER_UID = 200;
const SQL_CHUNK = 50;   // D1 は 1 文あたり bind 100 個まで

function hasD1(env) { return !!(env.DB && typeof env.DB.prepare === 'function'); }

// 複数文を 1 回の D1 呼び出しにまとめる (Workers Free のサブリクエスト 50/起動を節約・batch は 1 トランザクション)。
async function d1Batch(env, stmts) {
    if (!stmts.length) return;
    if (typeof env.DB.batch === 'function') { await env.DB.batch(stmts); return; }
    for (const st of stmts) await st.run();
}

// 記事 (sites.id) に紐づく社会データを消す文の列。stars/comments/stats/reports/site_tags は
// target_id (or site_id) = sites.id で参照している。
function siteCascadeStmts(env, ids) {
    const stmts = [];
    for (let i = 0; i < ids.length; i += SQL_CHUNK) {
        const chunk = ids.slice(i, i + SQL_CHUNK);
        const ph = chunk.map((_, k) => `?${k + 1}`).join(',');
        for (const t of ['reports', 'stars', 'comments', 'stats']) {
            stmts.push(env.DB.prepare(`DELETE FROM ${t} WHERE target_type IN ('site','article') AND target_id IN (${ph})`).bind(...chunk));
        }
        stmts.push(env.DB.prepare(`DELETE FROM site_tags WHERE site_id IN (${ph})`).bind(...chunk));
        stmts.push(env.DB.prepare(`DELETE FROM sites WHERE id IN (${ph})`).bind(...chunk));
    }
    return stmts;
}

// site_tags (タグ横断検索用の副次索引・S7) を sites.tags (正本) から作り直す。pids は今回 upsert した
// publicId 集合。ON CONFLICT upsert は新規/既存どちらでも sites.id を直接は返さないため、upsert 後に
// uid+publicId で引き直して確定した id に対して全消し→入れ直しする (件数は1公開あたり最大 INDEX_MAX_PER_UID 件)。
async function syncSiteTagsForUid(env, uid, pids) {
    const list = [...pids];
    if (!list.length) return;
    const ph = list.map((_, i) => `?${i + 2}`).join(',');
    const rs = await env.DB.prepare(`SELECT id, tags FROM sites WHERE uid = ?1 AND public_id IN (${ph})`).bind(uid, ...list).all();
    const rows = rs.results || [];
    if (!rows.length) return;
    const ids = rows.map(r => r.id);
    const idPh = ids.map((_, i) => `?${i + 1}`).join(',');
    const stmts = [env.DB.prepare(`DELETE FROM site_tags WHERE site_id IN (${idPh})`).bind(...ids)];
    for (const r of rows) {
        const tags = r.tags ? String(r.tags).split(',').filter(Boolean) : [];
        for (const t of tags) stmts.push(env.DB.prepare(`INSERT INTO site_tags (site_id, tag) VALUES (?1, ?2)`).bind(r.id, t));
    }
    await d1Batch(env, stmts);
}

async function syncArticleIndex(env, uid, { files, index, deleteMissing, siteUrl, unlisted, removeIds = [] }) {
    if (!hasD1(env)) return { indexed: false, reason: 'no-d1' };
    try {
        if (unlisted) {
            // 一覧に出さない印のあるアカウント: index を送ってきても1件も登録しない。印を付ける前に載っていた行は
            // deleteMissing に関係なく公開のたびに全て消す (/top・/community/sites は sites 表から作るのでそこから消える)。
            // public_id='' の旧行も /top の対象なので uid の全行を消す。紐づく通報・スター・コメント・集計も同じ扱い。
            const cur = await env.DB.prepare(`SELECT id FROM sites WHERE uid = ?1`).bind(uid).all();
            const ids = (cur.results || []).map(r => r.id);
            await d1Batch(env, siteCascadeStmts(env, ids));
            return { indexed: false, reason: 'unlisted', removed: ids.length };
        }
        const present = new Set();
        for (const f of files) { const m = PUBLIC_ID_PATH.exec(safeRel(f.path)); if (m) present.add(m[1]); }
        const base = String(siteUrl || '').replace(/\/+$/, '') + '/';
        const now = Date.now();
        const stmts = [];
        const seen = new Set();
        for (const e of (Array.isArray(index) ? index.slice(0, INDEX_MAX_PER_UID) : [])) {
            const pid = e && typeof e.publicId === 'string' ? e.publicId : '';
            if (!present.has(pid) || seen.has(pid)) continue;
            const title = String(e.title || '').trim().slice(0, 200);
            if (!title) continue;
            seen.add(pid);
            const description = String(e.description || '').slice(0, 1000);
            // 表紙は自分の公開先 (このハブの自分の URL 配下) だけ許可。外部 URL を索引の画像に混ぜない。
            const cover = String(e.coverUrl || '').trim().slice(0, 500);
            const coverUrl = cover.startsWith(base) ? cover : '';
            const tags = (Array.isArray(e.tags) ? e.tags : []).map(t => String(t).replace(/,/g, ' ').trim()).filter(Boolean).slice(0, 10).join(',');
            const pub = Number.isFinite(e.publishedAt) ? Math.floor(e.publishedAt) : now;
            const mod = Number.isFinite(e.modifiedAt) ? Math.floor(e.modifiedAt) : now;
            // upsert は status / report_count / created_at / published_at を触らない (通報で隠した記事を再公開で復活させない)
            stmts.push(env.DB.prepare(
                `INSERT INTO sites (id, uid, url, title, description, cover_url, tags, created_at, updated_at, hidden, source, public_id, status, report_count, published_at, modified_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, 0, 'hub', ?9, 'active', 0, ?10, ?11)
                 ON CONFLICT(uid, public_id) WHERE public_id != '' DO UPDATE SET
                   url = excluded.url, title = excluded.title, description = excluded.description, cover_url = excluded.cover_url,
                   tags = excluded.tags, updated_at = excluded.updated_at, modified_at = excluded.modified_at`
            ).bind(crypto.randomUUID(), uid, `${base}${pid}/`, title, description, coverUrl, tags, now, pid, pub, mod));
        }
        let removed = 0;
        if (!deleteMissing && removeIds.length) {
            // 記事ごとの取り消し (イシュー#896): 名指しされた記事の行と、紐づく通報・スター・コメント・集計を消す
            const gone = [];
            for (let i = 0; i < removeIds.length; i += SQL_CHUNK) {
                const chunk = removeIds.slice(i, i + SQL_CHUNK);
                const ph = chunk.map((_, k) => `?${k + 2}`).join(',');
                const cur = await env.DB.prepare(`SELECT id FROM sites WHERE uid = ?1 AND public_id IN (${ph})`).bind(uid, ...chunk).all();
                gone.push(...(cur.results || []).map(r => r.id));
            }
            removed = gone.length;
            stmts.push(...siteCascadeStmts(env, gone));
        }
        if (deleteMissing) {
            // 今回置いた記事に無い自分の行 = 公開取り消し/削除された記事。索引の在庫は R2 と常に一致させる。
            const cur = await env.DB.prepare(`SELECT id, public_id FROM sites WHERE uid = ?1 AND public_id != ''`).bind(uid).all();
            const gone = (cur.results || []).filter(r => !present.has(r.public_id)).map(r => r.id);
            removed = gone.length;
            stmts.push(...siteCascadeStmts(env, gone));
        }
        await d1Batch(env, stmts);
        await syncSiteTagsForUid(env, uid, seen);
        return { indexed: true, removed };
    } catch (e) {
        // 索引の失敗で公開を失敗させない (R2 は反映済み)。次回の公開で同期し直される。
        console.warn('[publish] 索引の更新に失敗 (公開自体は成功):', e && e.message);
        return { indexed: false, reason: 'error' };
    }
}

// 退会: この uid の社会データ (公開した記事・記事への通報/スター/コメント/集計・本人が付けたスター/コメント/通報) を消す。
// stats の集計は「本人が他人の対象に付けた分」だけ減算する (自分の記事の行は丸ごと消える)。
async function deleteCommunityData(env, uid, siteId = null) {
    if (!hasD1(env)) return;
    const q = (sql) => env.DB.prepare(sql).bind(uid);
    const own = `(SELECT id FROM sites WHERE uid = ?1)`;
    const stmts = [
        q(`UPDATE stats SET star_count = MAX(star_count - 1, 0) WHERE EXISTS (SELECT 1 FROM stars s WHERE s.uid = ?1 AND s.target_type = stats.target_type AND s.target_id = stats.target_id)`),
        q(`UPDATE stats SET comment_count = MAX(comment_count - (SELECT COUNT(*) FROM comments c WHERE c.uid = ?1 AND c.target_type = stats.target_type AND c.target_id = stats.target_id), 0) WHERE EXISTS (SELECT 1 FROM comments c WHERE c.uid = ?1 AND c.target_type = stats.target_type AND c.target_id = stats.target_id)`),
        q(`DELETE FROM reports WHERE target_type IN ('site','article') AND target_id IN ${own}`),
        q(`DELETE FROM stars WHERE target_type IN ('site','article') AND target_id IN ${own}`),
        q(`DELETE FROM comments WHERE target_type IN ('site','article') AND target_id IN ${own}`),
        q(`DELETE FROM stats WHERE target_type IN ('site','article') AND target_id IN ${own}`),
        q(`DELETE FROM site_tags WHERE site_id IN ${own}`),
        q(`DELETE FROM sites WHERE uid = ?1`),
        q(`DELETE FROM reports WHERE uid = ?1`),
        q(`DELETE FROM stars WHERE uid = ?1`),
        q(`DELETE FROM comments WHERE uid = ?1`),
        q(`DELETE FROM reports WHERE target_type = 'profile' AND target_id = ?1`),   // この利用者の頁への通報 (イシュー#808)
        q(`DELETE FROM profiles WHERE uid = ?1`),
        q(`DELETE FROM article_pub WHERE uid = ?1`),        // 記事の公開の状態 (イシュー#958)
        q(`DELETE FROM publish_settings WHERE uid = ?1`),   // 自動公開の設定 (イシュー#958)
    ];
    // 記事の閲覧数 (イシュー#914)。鍵は site_id。取り消し・削除では消さず (再公開で数が続く)、退会でだけ消す
    if (siteId) {
        stmts.push(env.DB.prepare(`DELETE FROM article_views WHERE site_id = ?1`).bind(siteId));
        stmts.push(env.DB.prepare(`DELETE FROM article_views_daily WHERE site_id = ?1`).bind(siteId));
        stmts.push(env.DB.prepare(`DELETE FROM bookmarks WHERE site_id = ?1`).bind(siteId));   // 自分の記事に付いたブックマーク (#914)
        // 自分の記事に付いたスキ (#925)。鍵は '<siteId>/<publicId>'＝「<siteId>/ で始まる」を範囲で取る ('/' の次の字が '0')
        stmts.push(env.DB.prepare(`DELETE FROM stars WHERE target_type = 'article' AND target_id >= ?1 AND target_id < ?2`).bind(`${siteId}/`, `${siteId}0`));
        stmts.push(env.DB.prepare(`DELETE FROM stats WHERE target_type = 'article' AND target_id >= ?1 AND target_id < ?2`).bind(`${siteId}/`, `${siteId}0`));
    }
    stmts.push(q(`DELETE FROM bookmarks WHERE uid = ?1`));   // 自分が付けたブックマーク (#914)
    // 上の減算で 0 になった記事のスキの集計の行は残さない (#925)
    stmts.push(env.DB.prepare(`DELETE FROM stats WHERE target_type = 'article' AND star_count = 0 AND install_count = 0 AND view_count = 0 AND comment_count = 0`));
    await d1Batch(env, stmts);
}

// ===== アカウント削除 (退会, ADR-033 / 個人情報の削除権) =====
// uid の私的データ (data/<uid>/) と公開サイト (sites/<siteId>/) を全削除し、
// 使用量レコード・そのアカウントの全公開キー (ukey: 索引)・email 逆引き・通報レコードを KV から消す (#204)。
// username 予約 (uname:) は墓標に置換する: 名前は他人へ渡さず、退会した本人だけが再登録で取り戻せる (ADR-076 の延長)。
// 先に uid:<uid> を消すことで、他のキーも含め退会後の書込を即座に遮断する (resolveKey)。
async function handleAccountDelete(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    const auth = request.headers.get('Authorization') || '';
    const m = auth.match(/^Bearer\s+(hk_[a-f0-9]+)$/i);
    const key = m ? m[1] : null;

    // 退会後の課金継続を防ぐため、有効な Stripe サブスクがあれば解約する (billing 未設定/sub 無しはスキップ)。
    const planRec = await getPlan(env, sess.uid);
    if (env.STRIPE_SECRET_KEY && planRec && planRec.stripeSubscriptionId) {
        try {
            await stripeApi(env, 'DELETE', `subscriptions/${planRec.stripeSubscriptionId}`, null);
        } catch (e) {
            console.warn('[account-delete] stale subscription解約失敗:', e && e.message);
            // 1本目が stale (No such subscription) なら、customer に紐づく生きたサブスクを全解約して課金継続を防ぐ (ADR-039)。
            // status=all で取り、終了済み (canceled/incomplete_expired) 以外を解約する (trialing/past_due 等も拾う)。
            if (isStripeMissing(e, 'subscription') && planRec.stripeCustomerId) {
                try {
                    const list = await stripeApi(env, 'GET', `subscriptions?customer=${encodeURIComponent(planRec.stripeCustomerId)}&status=all&limit=100`, null);
                    for (const s of (list.data || [])) {
                        if (['canceled', 'incomplete_expired'].includes(s.status)) continue;
                        try { await stripeApi(env, 'DELETE', `subscriptions/${s.id}`, null); } catch (_) {}
                    }
                } catch (e2) { console.warn('[account-delete] stale subscription一覧取得失敗:', e2 && e2.message); }
            }
        }
    }

    // 先に uid:<uid> を消す＝全キーが即座に無効 (resolveKey ①)。以降の R2/KV 掃除中に別キーの書込が入らない。
    // 掃除で例外が出たら uid レコードを戻して再実行できるようにする。
    const uidRec = await env.KV.get(`uid:${sess.uid}`, 'json');
    await env.KV.delete(`uid:${sess.uid}`);
    try {
        await deletePrefix(env, `data/${sess.uid}/`);
        if (sess.siteId) await deletePrefix(env, `sites/${sess.siteId}/`);
        if (sess.siteId) await deletePrefix(env, `pushed/${sess.siteId}/`);   // push 済みの記事 (イシュー#958)
        await deleteCommunityData(env, sess.uid, sess.siteId);   // 索引・通報・スター・コメント (ADR-099・旧穴④)・閲覧数 (#914)
    } catch (e) {
        if (uidRec) await env.KV.put(`uid:${sess.uid}`, JSON.stringify(uidRec));
        throw e;
    }

    await env.KV.delete(`plan:${sess.uid}`);
    await env.KV.delete(`usage:${sess.uid}`);
    if (planRec && planRec.stripeCustomerId) {
        const owner = await env.KV.get(`stripe:${planRec.stripeCustomerId}`);
        if (owner === sess.uid) await env.KV.delete(`stripe:${planRec.stripeCustomerId}`);   // 自分を指す逆引きだけ削除 (ADR-039)
    }
    // 全キーの実削除 (無効化は resolveKey が担保済み。索引に無い旧キーは残るが使えない)。呼び出しキーは索引外でも消す。
    if (key) await env.KV.delete(`key:${key}`);
    await deleteIndexed(env, `ukey:${sess.uid}:`, (hk) => env.KV.delete(`key:${hk}`));
    // username 予約 (現用名 + 改名で movedTo が付いた旧名) は墓標化する: 名前は他人へ渡さず (旧 URL の読者が第三者の
    // ページに着かない=ADR-076 の「解放しない」を退会後へ延長)、生の uid は残さず本人照合用ハッシュだけ持つ。
    // 退会した本人が再登録すれば取り戻せる (handleUsername)。他 uid を指すものは触らない。
    const names = new Set();
    if (uidRec && uidRec.username) names.add(uidRec.username);
    await deleteIndexed(env, `unames:${sess.uid}:`, async (n) => { names.add(n); });
    // 塩の設定漏れに気づけるよう警告だけ出す (挙動は変えない=フォールバック塩で墓標化は続行)。識別子・塩の値は出さない。
    if (!env.TOMBSTONE_SALT) console.warn('[account-delete] TOMBSTONE_SALT 未設定: フォールバック塩 (公開値) で墓標のハッシュを計算した');
    const tombOwner = await tombstoneOwner(env, sess.uid);
    for (const n of names) {
        const u = await env.KV.get(`uname:${n}`, 'json');
        if (u && u.uid === sess.uid) await env.KV.put(`uname:${n}`, JSON.stringify({ tombstone: true, owner: tombOwner, at: Date.now() }));
    }
    const email = uidRec && uidRec.email ? String(uidRec.email).toLowerCase() : null;
    if (email && (await env.KV.get(`email:${email}`)) === sess.uid) await env.KV.delete(`email:${email}`);
    if (sess.siteId) {
        await env.KV.delete(`report:${sess.siteId}`);
        await env.KV.delete(`site:${sess.siteId}`);   // /go の逆引きも除去 (孤立防止)
    }

    return json({ ok: true, deleted: true });
}

// KV: prefix 配下の索引エントリを列挙 (ページング対応)し、各エントリ名(prefix 除去後)を fn に渡して索引自体も削除
async function deleteIndexed(env, prefix, fn) {
    let cursor;
    do {
        const res = await env.KV.list({ prefix, cursor });
        for (const k of res.keys) { await fn(k.name.slice(prefix.length)); await env.KV.delete(k.name); }
        cursor = res.list_complete ? undefined : res.cursor;
    } while (cursor);
}

// R2: prefix 配下のオブジェクトを全削除 (ページング対応)
async function deletePrefix(env, prefix) {
    let cursor;
    do {
        const res = await env.BUCKET.list({ prefix, cursor });
        for (const o of res.objects) await env.BUCKET.delete(o.key);
        cursor = res.truncated ? res.cursor : undefined;
    } while (cursor);
}

// ===== 課金 (Stripe Checkout / Billing Portal / Webhook, ADR-035) =====
// Plus 化は plan:<uid> の plan/quotaBytes を引き上げるだけ (既存設計の延長)。決済の正本は Stripe。
// 未設定 (STRIPE_* なし) の環境では課金系は 503 を返し、何も起きない (口座準備前でも他機能は動く)。
const PLUS_QUOTA_DEFAULT = 3 * 1024 * 1024 * 1024;   // Plus = 3GB (ADR-033/035)

// Managed Payments (Stripe = Merchant of Record。税の計算/徴収/納付を Stripe が代行) のプレビュー版 (ADR-037)。
// このバージョン以上が必須。STRIPE_API_VERSION で上書き可 (Stripe が版を上げたら toml で追従)。
const STRIPE_MANAGED_PAYMENTS_VERSION = '2026-02-25.preview';

// アップグレード: Stripe Checkout セッション (Managed Payments) を作り、その URL を返す (アプリがリダイレクト)。
async function handleCheckout(request, env) {
    if (!env.STRIPE_SECRET_KEY) throw httpError(503, 'billing not configured');
    const sess = await requireAuth(request, env);
    const body = await request.json().catch(() => ({}));
    const price = body.plan === 'yearly' ? env.STRIPE_PRICE_YEARLY : env.STRIPE_PRICE_MONTHLY;
    if (!price || String(price).startsWith('REPLACE')) throw httpError(503, 'price not configured');
    const rec = await env.KV.get(`uid:${sess.uid}`, 'json');
    const planRec = await getPlan(env, sess.uid);
    const ret = safeReturnUrl(body.returnUrl, env);
    const form = new URLSearchParams();
    form.set('mode', 'subscription');
    form.set('managed_payments[enabled]', 'true');    // Stripe を MoR 化 → 税は Stripe が処理 (ADR-037)
    form.set('line_items[0][price]', price);
    form.set('line_items[0][quantity]', '1');
    form.set('client_reference_id', sess.uid);        // Webhook で uid を特定する
    form.set('success_url', `${ret}?billing=success`);
    form.set('cancel_url', `${ret}?billing=cancel`);
    if (planRec && planRec.stripeCustomerId) form.set('customer', planRec.stripeCustomerId);
    else if (rec && rec.email) form.set('customer_email', rec.email);
    // Managed Payments はプレビュー版バージョンヘッダ必須。Webhook 側も同版で設定すること (HUB-SETUP Phase E)。
    const ver = env.STRIPE_API_VERSION || STRIPE_MANAGED_PAYMENTS_VERSION;
    let data;
    try {
        data = await stripeApi(env, 'POST', 'checkout/sessions', form, ver);
    } catch (e) {
        // test→live 等でKVに残った customer が live に存在しない ("No such customer") → customer を外し
        // email で1回だけ作り直し、stale を掃除する (self-heal, ADR-039)。次回 checkout は新 customer で通る。
        if (planRec && planRec.stripeCustomerId && isStripeMissing(e, 'customer')) {
            form.delete('customer');
            if (rec && rec.email) form.set('customer_email', rec.email);
            data = await stripeApi(env, 'POST', 'checkout/sessions', form, ver);
            await clearStaleStripe(env, sess.uid, planRec.stripeCustomerId);
        } else throw e;
    }
    return json({ url: data.url });
}

// 解約/支払い方法の管理: Stripe Billing Portal セッションを作り URL を返す。
async function handleBillingPortal(request, env) {
    if (!env.STRIPE_SECRET_KEY) throw httpError(503, 'billing not configured');
    const sess = await requireAuth(request, env);
    const planRec = await getPlan(env, sess.uid);
    if (!planRec || !planRec.stripeCustomerId) throw httpError(400, 'no subscription');
    const body = await request.json().catch(() => ({}));
    const form = new URLSearchParams();
    form.set('customer', planRec.stripeCustomerId);
    form.set('return_url', safeReturnUrl(body.returnUrl, env));
    let data;
    try {
        data = await stripeApi(env, 'POST', 'billing_portal/sessions', form);
    } catch (e) {
        // stale customer (test→live 残骸) なら掃除して「管理対象なし」に縮退 → ユーザは再 Checkout で自己修復 (ADR-039)
        if (isStripeMissing(e, 'customer')) { await clearStaleStripe(env, sess.uid, planRec.stripeCustomerId); throw httpError(400, 'no subscription'); }
        throw e;
    }
    return json({ url: data.url });
}

// Webhook: 署名を検証し、課金イベントを uid レコードに反映する。
async function handleStripeWebhook(request, env) {
    if (!env.STRIPE_WEBHOOK_SECRET) return new Response('billing not configured', { status: 503 });
    const sig = request.headers.get('Stripe-Signature') || '';
    const raw = await request.text();
    let event;
    try { event = await verifyStripeSignature(raw, sig, env.STRIPE_WEBHOOK_SECRET); }
    catch (e) { return new Response(`bad signature: ${e.message}`, { status: 400 }); }
    try { await applyStripeEvent(event, env); }
    catch (e) { return new Response(`handler error: ${e.message}`, { status: 500 }); }
    return new Response('ok', { status: 200 });
}

// イベント → プラン反映 (テスト対象。KV だけに依存する純ロジック)。
async function applyStripeEvent(event, env) {
    const type = event && event.type;
    const obj = (event && event.data && event.data.object) || {};
    if (type === 'checkout.session.completed') {
        const uid = obj.client_reference_id;
        if (!uid) return;
        // 二重課金防止 (ADR-039): 同一 uid に既存の別サブスクが残っていたら解約する (1 uid = 1 有効サブスク)。
        // self-heal の再 Checkout やユーザの連打で複数サブスクが並行成立するのを防ぐ。stale な旧 sub は DELETE 失敗→無視。
        const prev = await getPlan(env, uid);
        if (env.STRIPE_SECRET_KEY && prev.stripeSubscriptionId && obj.subscription && prev.stripeSubscriptionId !== obj.subscription) {
            try { await stripeApi(env, 'DELETE', `subscriptions/${prev.stripeSubscriptionId}`, null); } catch (_) {}
        }
        // サブスク詳細 (周期/次回更新/解約予約) は session に無い → Stripe から取得して一緒に保存し UI に出す。
        // 秘密鍵が無い環境 (単体テスト) では取得をスキップ (plus 化だけ行う)。
        let meta = {};
        if (obj.subscription && env.STRIPE_SECRET_KEY) {
            try { meta = subMeta(await stripeApi(env, 'GET', `subscriptions/${obj.subscription}`, null, env.STRIPE_API_VERSION || STRIPE_MANAGED_PAYMENTS_VERSION)); }
            catch (_) {}
        }
        const ok = await setPlan(env, uid, 'plus', { stripeCustomerId: obj.customer, stripeSubscriptionId: obj.subscription, ...meta });
        // setPlan が false = uid レコードが無い (退会レース等)。throw で 500 を返し Stripe にリトライさせる
        // (取りこぼしの検知。orphaned な stripe: 逆引きも張らない)。
        if (!ok) throw httpError(409, 'account record missing (deleted?) — retry');
        if (obj.customer) await env.KV.put(`stripe:${obj.customer}`, uid);   // customer→uid 逆引き (失効/変更イベント用)
    } else if (type === 'customer.subscription.updated' || type === 'customer.subscription.created') {
        const uid = obj.customer ? await env.KV.get(`stripe:${obj.customer}`) : null;
        if (!uid) return;   // 逆引き未確立 (created が completed より先着) — completed 側で確定する
        const meta = subMeta(obj);
        if (['active', 'trialing'].includes(obj.status)) {
            // 周期変更 (月↔年)・解約予約 (cancel_at_period_end) もここで取り込む。降格中からの復帰も Plus に戻す
            await setPlan(env, uid, 'plus', { stripeSubscriptionId: obj.id, ...meta });
        } else if (['canceled', 'unpaid', 'incomplete_expired'].includes(obj.status)) {
            if (!(await isAdminGranted(env, uid))) await setPlan(env, uid, 'free', {});   // 管理者付与は剥がさない
        }
    } else if (type === 'customer.subscription.deleted') {
        // 解約予約の期間満了でサブスクが実際に終了 → Free に降格 (周期/更新日もクリア)
        const uid = obj.customer ? await env.KV.get(`stripe:${obj.customer}`) : null;
        if (uid && !(await isAdminGranted(env, uid))) await setPlan(env, uid, 'free', {});
    }
}

// 管理者付与 (ADR-038) が立っているか。立っていれば Stripe 失効でも Plus を維持する。
async function isAdminGranted(env, uid) {
    const p = await env.KV.get(`plan:${uid}`, 'json');
    return !!(p && p.adminGrant);
}

// サブスクから UI 表示用メタを抽出 (課金周期/次回更新日/解約予約/状態)。版差で period が item 側にも入るので両対応。
function subMeta(sub) {
    if (!sub || typeof sub !== 'object') return {};
    const item = sub.items && sub.items.data && sub.items.data[0];
    const interval = item && item.price && item.price.recurring && item.price.recurring.interval;
    const periodEnd = sub.current_period_end || (item && item.current_period_end) || undefined;
    return {
        interval: interval || undefined,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        subStatus: sub.status || undefined
    };
}

// プラン/quota を引き上げ/引き下げる (plan:<uid> に書く)。/go の Plus 解決もこの plan を見る (降格で運営タグへ戻る)。
// uid レコードが無ければ false を返す (退会レースの取りこぼし検知に使う)。
async function setPlan(env, uid, plan, extra) {
    const rec = await env.KV.get(`uid:${uid}`, 'json');
    if (!rec) return false;
    // 既存 plan:<uid> を継承 (旧形式は uid レコードから引き継ぐ)。setPlan 以外はこのキーを書かない
    const cur = (await env.KV.get(`plan:${uid}`, 'json'))
        || { plan: rec.plan, quotaBytes: rec.quotaBytes, stripeCustomerId: rec.stripeCustomerId, stripeSubscriptionId: rec.stripeSubscriptionId };
    const next = { ...cur, plan,
        quotaBytes: plan === 'plus' ? (Number(env.PLUS_QUOTA_BYTES) || PLUS_QUOTA_DEFAULT) : (Number(env.QUOTA_BYTES) || DEFAULT_QUOTA) };
    // 'in extra' 判定: キーを渡したときだけ更新。truthy なら上書き、null/'' なら明示クリア (ADR-039)。
    // キー未指定 (通常の Stripe イベントは extra に customer を含めない) では既存値を温存する。
    if (extra && 'stripeCustomerId' in extra) { if (extra.stripeCustomerId) next.stripeCustomerId = extra.stripeCustomerId; else delete next.stripeCustomerId; }
    if (extra && 'stripeSubscriptionId' in extra) { if (extra.stripeSubscriptionId) next.stripeSubscriptionId = extra.stripeSubscriptionId; else delete next.stripeSubscriptionId; }
    // サブスク表示メタ (周期/次回更新/解約予約/状態) を取り込む (渡されたぶんだけ更新)
    if (extra && extra.interval !== undefined) next.interval = extra.interval;
    if (extra && extra.currentPeriodEnd !== undefined) next.currentPeriodEnd = extra.currentPeriodEnd;
    if (extra && extra.cancelAtPeriodEnd !== undefined) next.cancelAtPeriodEnd = !!extra.cancelAtPeriodEnd;
    if (extra && extra.subStatus !== undefined) next.subStatus = extra.subStatus;
    if (extra && extra.adminGrant !== undefined) next.adminGrant = !!extra.adminGrant;   // 管理者付与 (ADR-038)
    // Free 降格時は周期/更新日/解約予約をクリア (有効なサブスクが無い)
    if (plan === 'free') { delete next.interval; delete next.currentPeriodEnd; next.cancelAtPeriodEnd = false; delete next.subStatus; }
    await env.KV.put(`plan:${uid}`, JSON.stringify(next));
    return true;
}

// test→live 等で残った stale な Stripe リンク (customer/subscription) を KV から掃除する (純 KV・Stripe を呼ばない, ADR-039)。
// plan 自体は変えない (Plus 化は再 Checkout 完了の webhook が行う)。
// CAS ガード: (1) webhook が先に新 customer を書いていたら消さない (現値が oldCustomer と一致時のみ)。
//            (2) 逆引きは自分(uid)を指すときだけ削除 (他 uid の逆引きを巻き込まない)。
async function clearStaleStripe(env, uid, oldCustomer) {
    const cur = await getPlan(env, uid);
    if (cur.stripeCustomerId && oldCustomer && cur.stripeCustomerId !== oldCustomer) return;   // 既に新 customer に置換済み → 触らない
    await setPlan(env, uid, cur.plan, { stripeCustomerId: null, stripeSubscriptionId: null });
    if (oldCustomer) {
        const owner = await env.KV.get(`stripe:${oldCustomer}`);
        if (owner === uid) await env.KV.delete(`stripe:${oldCustomer}`);
    }
}

// Stripe 署名検証 (Stripe-Signature: t=…,v1=… の HMAC-SHA256(`${t}.${payload}`))。
async function verifyStripeSignature(payload, header, secret, toleranceSec = 300) {
    const parts = {};
    for (const kv of String(header).split(',')) {
        const i = kv.indexOf('=');
        if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    }
    const t = parts.t, v1 = parts.v1;
    if (!t || !v1) throw new Error('missing t/v1');
    if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) throw new Error('timestamp out of tolerance');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
    const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
    if (!timingSafeEqualHex(hex, v1)) throw new Error('signature mismatch');
    return JSON.parse(payload);
}

function timingSafeEqualHex(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

// Stripe REST 呼び出し (application/x-www-form-urlencoded)。失敗は 502 に正規化。form 無し (DELETE 等) は body なし。
// apiVersion を渡すとその呼び出しだけ Stripe-Version を固定する (Managed Payments のプレビュー版用, ADR-037)。
// 渡さなければアカウント既定バージョン (Portal/解約はこちら)。
async function stripeApi(env, method, path, form, apiVersion) {
    const headers = { 'Authorization': `Bearer ${env.STRIPE_SECRET_KEY}` };
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (apiVersion) headers['Stripe-Version'] = apiVersion;
    const res = await fetch(`https://api.stripe.com/v1/${path}`, { method, headers, body: form || undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const se = (data && data.error) || {};
        const e = httpError(502, `stripe: ${se.message || res.status}`);
        e.stripeCode = se.code; e.stripeParam = se.param; e.stripeStatus = res.status;   // 呼び出し側が stale を判別できるよう構造を残す (ADR-039)
        throw e;
    }
    return data;
}

// Stripe の「対象が存在しない」エラーか (test→live で残った customer/subscription ID 等, ADR-039)。
// code(resource_missing) を最優先。Managed Payments プレビュー版が code を返さない場合に備え message 正規表現も併用。
function isStripeMissing(e, param) {
    if (!e) return false;
    const msg = String(e.message || '');
    const codeMissing = e.stripeCode === 'resource_missing';
    const msgMissing = /no such (customer|subscription)/i.test(msg) || /similar object exists in test mode/i.test(msg);
    if (!(codeMissing || msgMissing)) return false;
    if (!param) return true;
    return e.stripeParam === param || new RegExp('no such ' + param, 'i').test(msg);
}

// 戻り先 URL を APP_ORIGIN 許可リストで検証 (オープンリダイレクト防止)。不正なら先頭 origin。
function safeReturnUrl(url, env) {
    const allow = String(env.APP_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
    const fallback = (allow[0] || '') + '/bookshelf/';
    if (!url) return fallback;
    try {
        const u = new URL(url);
        const origin = `${u.protocol}//${u.host}`;
        if (allow.includes(origin)) return `${origin}${u.pathname}`;   // クエリ/ハッシュは落とす
    } catch (_) {}
    return fallback;
}

// テスト用に課金/プランロジックを名前付きエクスポート (Cloudflare は default のみ使用・named は無視)。
// ===== Asayake コミュニティ (ADR-044): 公開本棚ギャラリー＋マーケット社会機能 =====
// バックエンドは hub Worker 相乗り。社会データ (sites/stars/comments/reports/stats) は D1 (env.DB)。
// 設計: スター=ログイン無料 / コメント投稿=有料(Plus)のみ・閲覧は無料 / 直接インストール=hub同期ユーザ。
// 広告・UI はフロント (別repo bookshelf-community) 側で、ここは API のみを提供する。
// target_type は 'plugin' | 'site' の2種で star/comment/report/install を共通土台に載せる (拡張前提)。

function requireD1(env) {
    if (!env.DB || typeof env.DB.prepare !== 'function') throw httpError(503, 'community backend (D1) not configured');
    return env.DB;
}
function ttOk(t) { return t === 'plugin' || t === 'site'; }
async function isPlus(env, uid) { return (await getPlan(env, uid)).plan === 'plus'; }
function rawGitHubBase(repoUrl, sha, subPath) {
    // repoUrl (https://github.com/owner/repo) + SHA ピン + subPath → raw.githubusercontent.com ベース。
    const m = String(repoUrl || '').match(/^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
    if (!m) return null;
    const ref = String(sha || 'main');
    let p = String(subPath || '').replace(/^\/+|\/+$/g, '');
    if (p) p += '/';
    return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${ref}/${p}`;
}
async function fetchRaw(rawUrl) {
    const r = await fetch(rawUrl, { cf: { cacheTtl: 300 } });
    if (!r.ok) return null;
    return await r.text();
}
// stats を 1 行 upsert し metric を delta 加算 (ランキング読取用の集計を書込時に維持)。
async function bumpStat(env, type, id, metric, delta) {
    const cols = ['star_count', 'install_count', 'view_count', 'comment_count'];
    if (!cols.includes(metric)) return;
    const init = cols.map(c => c === metric ? delta : 0);
    await env.DB.prepare(
        `INSERT INTO stats (target_type, target_id, star_count, install_count, view_count, comment_count)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(target_type, target_id) DO UPDATE SET ${metric} = ${metric} + ?7`
    ).bind(type, id, init[0], init[1], init[2], init[3], delta).run();
}
async function getStatsMap(env, type) {
    const map = {};
    if (!env.DB || typeof env.DB.prepare !== 'function') return map;
    const rs = await env.DB.prepare(
        `SELECT target_id, star_count, install_count, view_count, comment_count FROM stats WHERE target_type = ?1`
    ).bind(type).all();
    for (const r of (rs.results || [])) map[r.target_id] = r;
    return map;
}

// 一覧 (公開): プラグイン (KV レジストリ) に D1 の星/インストール数/コメント数を合成して返す。
async function handleCommunityPlugins(request, env) {
    const baseRes = await handleListPlugins(request, env);
    const data = await baseRes.json();
    const map = await getStatsMap(env, 'plugin');
    for (const p of (data.plugins || [])) {
        const st = map[p.id] || {};
        p.stars = st.star_count || 0;
        p.installs = st.install_count || p.installs || 0;
        p.comments = st.comment_count || 0;
    }
    return json(data);
}

// Bearer キーがあれば uid を返す (無ければ null)。公開エンドポイントで「自分のものか」を判定する用。
async function optionalUid(request, env) {
    const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(hk_[a-f0-9]+)$/i);
    if (!m) return null;
    const sess = await resolveKey(env, m[1]);
    return sess ? sess.uid : null;
}

// annotate: stats (stars/comments/views) を付け・tags をカンマ区切り→配列に変換し・owned フラグを立て・
// uid (Google sub) を落とす。一覧 JSON の共通整形 (ページング有無に関わらず使う)。
async function annotateSites(env, sites, viewer) {
    const map = await getStatsMap(env, 'site');
    for (const s of sites) {
        const st = map[s.id] || {};
        s.stars = st.star_count || 0;
        s.comments = st.comment_count || 0;
        s.views = st.view_count || 0;
        s.tags = s.tags ? String(s.tags).split(',').filter(Boolean) : [];
        s.owned = !!(viewer && s.uid === viewer);
        delete s.uid;   // Google sub を公開レスポンスに出さない
    }
    return sites;
}

// 一覧 (公開): 掲載された公開本棚。?sort=new(既定)|stars・?tag=<tag>・?cursor=<opaque>・
// ?limit=<n、既定24/上限50>。uid は晒さず owned フラグだけ返す (S7・イシュー#269)。
//
// sort=new は community-sites-query.js の cursor ページング (created_at DESC, id DESC・
// idx_sites_status_created を SQL レベルで使用) に委譲する。sort=stars はスター集計 (stats) が
// 別表で同じ cursor 条件が使えないため、従来どおり全件取得して JS でソートし、cursor/limit は
// ソート後の配列に対して適用する (件数が増えたら要見直し・07 残検討事項に積み残す)。
async function handleCommunitySitesList(request, env, url) {
    requireD1(env);
    const sort = (url && url.searchParams.get('sort')) || 'new';
    const tag = ((url && url.searchParams.get('tag')) || '').trim().slice(0, 50);
    const viewer = await optionalUid(request, env);
    const cursor = url && url.searchParams.get('cursor');
    const limitParam = url && url.searchParams.get('limit');

    if (sort === 'stars') {
        const base = tag
            ? `SELECT s.id, s.uid, s.url, s.title, s.description, s.cover_url, s.tags, s.created_at, s.updated_at, s.published_at, s.modified_at
               FROM sites s JOIN site_tags st ON st.site_id = s.id WHERE ${liveArticleCond('s')} AND st.tag = ?1`
            : `SELECT id, uid, url, title, description, cover_url, tags, created_at, updated_at, published_at, modified_at
               FROM sites WHERE ${liveArticleCond('sites')}`;
        const rs = tag ? await env.DB.prepare(base).bind(tag).all() : await env.DB.prepare(base).all();
        const all = rs.results || [];
        await annotateSites(env, all, viewer);
        all.sort((a, b) => (b.stars - a.stars) || (b.created_at - a.created_at) || (a.id < b.id ? 1 : -1));
        const lim = clampLimit(limitParam);
        const cur = decodeSitesCursor(cursor);
        let startIdx = 0;
        if (cur) {
            const idx = all.findIndex(r => r.id === cur.id);
            startIdx = idx >= 0 ? idx + 1 : 0;
        }
        const page = all.slice(startIdx, startIdx + lim);
        const nextCursor = (startIdx + lim < all.length && page.length) ? encodeSitesCursor(page[page.length - 1]) : null;
        return json({ sites: page, next_cursor: nextCursor });
    }

    const { rows, hasMore } = await queryActiveSitesPage(env, { tag, cursor, limit: limitParam });
    await annotateSites(env, rows, viewer);
    const nextCursor = hasMore && rows.length ? encodeSitesCursor(rows[rows.length - 1]) : null;
    return json({ sites: rows, next_cursor: nextCursor });
}

// 旧: 任意の公開本棚 URL を登録する口。ADR-099 決裁で廃止 (索引に載るのはハブ公開の記事だけ・自前公開は恒久に索引しない)。
// 索引への登録は POST /publish の index 同送のみ。互換不要 (ADR-006) だが、旧アプリが叩いても分かるよう 410 を返す。
async function handleCommunitySiteUpsert(request, env) {
    throw httpError(410, 'index registration is done by /publish (hub-published articles only)');
}

// 掲載の取り下げ (本人 or 管理者)。
async function handleCommunitySiteDelete(request, env, path) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    const id = decodeURIComponent(path.slice('/community/sites/'.length));
    const row = await env.DB.prepare(`SELECT uid FROM sites WHERE id = ?1`).bind(id).first();
    if (!row) return new Response(null, { status: 204 });
    const caller = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (row.uid !== sess.uid && !(caller && isAdminEmail(caller.email, env))) throw httpError(403, 'not owner');
    await env.DB.prepare(`DELETE FROM site_tags WHERE site_id = ?1`).bind(id).run();
    await env.DB.prepare(`DELETE FROM sites WHERE id = ?1`).bind(id).run();
    return new Response(null, { status: 204 });
}

// スター toggle (ログイン無料・1 uid 1 票)。
async function handleCommunityStar(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    const body = await request.json().catch(() => ({}));
    const type = String(body.targetType || body.target_type || '');
    const id = String(body.targetId || body.target_id || '');
    if (!ttOk(type) || !id) throw httpError(400, 'bad target');
    const existing = await env.DB.prepare(`SELECT 1 AS x FROM stars WHERE target_type=?1 AND target_id=?2 AND uid=?3`).bind(type, id, sess.uid).first();
    let starred;
    if (existing) {
        await env.DB.prepare(`DELETE FROM stars WHERE target_type=?1 AND target_id=?2 AND uid=?3`).bind(type, id, sess.uid).run();
        await bumpStat(env, type, id, 'star_count', -1);
        starred = false;
    } else {
        await env.DB.prepare(`INSERT INTO stars (target_type, target_id, uid, created_at) VALUES (?1,?2,?3,?4)`).bind(type, id, sess.uid, Date.now()).run();
        await bumpStat(env, type, id, 'star_count', 1);
        starred = true;
    }
    const st = await env.DB.prepare(`SELECT star_count FROM stats WHERE target_type=?1 AND target_id=?2`).bind(type, id).first();
    return json({ ok: true, starred, starCount: (st && st.star_count) || 0 });
}

// 自分がスター済みの一覧 (UI の塗り分け用)。uid は返さない。
async function handleCommunityMyStars(request, env) {
    const sess = await requireAuth(request, env);
    requireD1(env);
    const rs = await env.DB.prepare(`SELECT target_type, target_id FROM stars WHERE uid = ?1`).bind(sess.uid).all();
    return json({ stars: rs.results || [] });
}

// 自分の記事の閲覧数 (イシュー#914・書いた人だけに見せる)。自分の site_id の行だけ。uid・site_id は返さない。
// today＝今日 (JST)・last7＝今日を含む7日。読むだけなので enforceWriteLimit は通さない。
async function handleMyArticleStats(request, env) {
    const sess = await requireAuth(request, env);
    requireD1(env);
    if (!sess.siteId) return json({ articles: [] });
    const now = Date.now();
    const today = jstDay(now);
    const from = jstDay(now - 6 * 86400000);
    const [tot, week, day] = await Promise.all([
        env.DB.prepare(`SELECT public_id, views, first_at, last_at FROM article_views WHERE site_id = ?1`).bind(sess.siteId).all(),
        env.DB.prepare(`SELECT public_id, SUM(views) AS v FROM article_views_daily WHERE site_id = ?1 AND day >= ?2 GROUP BY public_id`).bind(sess.siteId, from).all(),
        env.DB.prepare(`SELECT public_id, views FROM article_views_daily WHERE site_id = ?1 AND day = ?2`).bind(sess.siteId, today).all(),
    ]);
    const wk = new Map((week.results || []).map(r => [r.public_id, Number(r.v) || 0]));
    const td = new Map((day.results || []).map(r => [r.public_id, Number(r.views) || 0]));
    // ブックマークされた数 (自分で付けた分は数えない・誰が付けたかは返さない)
    const bm = await env.DB.prepare(`SELECT public_id, COUNT(*) AS n FROM bookmarks WHERE site_id = ?1 AND uid != owner_uid GROUP BY public_id`).bind(sess.siteId).all();
    const bmMap = new Map((bm.results || []).map(r => [r.public_id, Number(r.n) || 0]));
    const articles = (tot.results || []).map(r => ({
        publicId: r.public_id, views: Number(r.views) || 0, today: td.get(r.public_id) || 0, last7: wk.get(r.public_id) || 0,
        bookmarks: bmMap.get(r.public_id) || 0, firstAt: r.first_at, lastAt: r.last_at,
    }));
    const seen = new Set(articles.map(a => a.publicId));
    for (const [publicId, n] of bmMap) {
        if (!seen.has(publicId)) articles.push({ publicId, views: 0, today: 0, last7: 0, bookmarks: n, firstAt: null, lastAt: null });
    }
    return json({ articles });
}

// ===== ブックマーク (イシュー#914・ログインした人が記事を後で読むために保存する) =====
// 記事の URL は https://bookshelf.asayake.org/<名前>/<publicId>/ だけ。KV uname:<名前> で持ち主を引く
// (改名前の名前は movedTo を1回辿る・墓標と無い名前は対象にしない)。uid・siteId は呼び手の中だけで使い、応答に出さない。
const BOOKMARK_MAX_PER_UID = 500;
const BOOKMARK_LIST_MAX = 200;
const BOOKMARK_URL_RE = /^https:\/\/bookshelf\.asayake\.org\/([a-z0-9-]{3,30})\/([0-9A-Za-z]{10})\/$/;

async function resolveArticleTarget(env, rawUrl) {
    const m = typeof rawUrl === 'string' ? rawUrl.match(BOOKMARK_URL_RE) : null;
    if (!m || !PUBLIC_ID.test(m[2])) return null;
    let rec = await env.KV.get(`uname:${m[1]}`, 'json');
    let name = m[1];
    if (rec && rec.movedTo) { name = rec.movedTo; rec = await env.KV.get(`uname:${name}`, 'json'); }
    if (!rec || rec.tombstone || rec.movedTo || !rec.uid || !rec.siteId) return null;
    // 非公開・公開待ちの記事は対象にしない (イシュー#958)。状態は article_pub にだけ在る (unlisted の人は sites に行が無い)
    if (!isPublishedState(await readArticleState(env, rec.uid, m[2]))) return null;
    return { ownerUid: rec.uid, siteId: rec.siteId, publicId: m[2], url: `https://bookshelf.asayake.org/${name}/${m[2]}/` };
}

// PUT /community/bookmarks { articleUrl, on } → 付ける (on:true) / 外す (on:false) を名指しする。押し直しで反転しない (冪等)。
async function handleBookmarkPut(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    const body = await request.json().catch(() => ({}));
    if (typeof body.on !== 'boolean') throw httpError(400, 'bad on');
    const t = await resolveArticleTarget(env, body.articleUrl);
    if (!t) throw httpError(404, 'article not found');
    if (!body.on) {
        await env.DB.prepare(`DELETE FROM bookmarks WHERE uid = ?1 AND site_id = ?2 AND public_id = ?3`).bind(sess.uid, t.siteId, t.publicId).run();
        return json({ ok: true, on: false });
    }
    if (env.BUCKET && typeof env.BUCKET.head === 'function' && !(await env.BUCKET.head(`sites/${t.siteId}/${t.publicId}/index.html`))) {
        throw httpError(404, 'article not found');
    }
    const cnt = await env.DB.prepare(`SELECT COUNT(*) AS n FROM bookmarks WHERE uid = ?1`).bind(sess.uid).first();
    const has = await env.DB.prepare(`SELECT 1 AS x FROM bookmarks WHERE uid = ?1 AND site_id = ?2 AND public_id = ?3`).bind(sess.uid, t.siteId, t.publicId).first();
    if (!has && cnt && Number(cnt.n) >= BOOKMARK_MAX_PER_UID) throw httpError(400, 'too many bookmarks');
    await env.DB.prepare(`INSERT INTO bookmarks (uid, site_id, public_id, owner_uid, url, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(uid, site_id, public_id) DO NOTHING`)
        .bind(sess.uid, t.siteId, t.publicId, t.ownerUid, t.url, Date.now()).run();
    return json({ ok: true, on: true });
}

// --- 記事のスキ (イシュー#925)。stars・stats に target_type='article'・target_id='<siteId>/<publicId>' で載せる
// (表は足さない)。鍵は取り消し・再公開で変わらない (sites.id と結ばない)。数は足し引きせず行から数え直す
// (二重押し・同時押しでも stars の行数と同じ)。0 になった集計の行は残さない。POST /community/stars の toggle は別。
function articleStarKey(t) {
    if (!t || typeof t.siteId !== 'string' || t.siteId.includes('/')) return null;   // 退会の範囲の文の前提
    return `${t.siteId}/${t.publicId}`;
}

async function readArticleStarCount(env, key) {
    const r = await env.DB.prepare(`SELECT star_count FROM stats WHERE target_type = 'article' AND target_id = ?1`).bind(key).first();
    return r ? Math.max(0, Number(r.star_count) || 0) : 0;
}

// PUT /community/stars { articleUrl, on } → 付ける (on:true) / 外す (on:false) を名指しする (冪等)。応答は { ok, on, count }。
async function handleArticleStarPut(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    const body = await request.json().catch(() => ({}));
    if (typeof body.on !== 'boolean') throw httpError(400, 'bad on');
    const t = await resolveArticleTarget(env, body.articleUrl);
    const key = articleStarKey(t);
    if (!key) throw httpError(404, 'article not found');
    if (body.on && env.BUCKET && typeof env.BUCKET.head === 'function' && !(await env.BUCKET.head(`sites/${t.siteId}/${t.publicId}/index.html`))) {
        throw httpError(404, 'article not found');
    }
    const cnt = `(SELECT COUNT(*) FROM stars WHERE target_type = 'article' AND target_id = ?1)`;
    await env.DB.batch([
        body.on
            ? env.DB.prepare(`INSERT INTO stars (target_type, target_id, uid, created_at) VALUES ('article', ?1, ?2, ?3) ON CONFLICT(target_type, target_id, uid) DO NOTHING`).bind(key, sess.uid, Date.now())
            : env.DB.prepare(`DELETE FROM stars WHERE target_type = 'article' AND target_id = ?1 AND uid = ?2`).bind(key, sess.uid),
        env.DB.prepare(`INSERT INTO stats (target_type, target_id, star_count, install_count, view_count, comment_count) VALUES ('article', ?1, ${cnt}, 0, 0, 0) ON CONFLICT(target_type, target_id) DO UPDATE SET star_count = ${cnt}`).bind(key),
        env.DB.prepare(`DELETE FROM stats WHERE target_type = 'article' AND target_id = ?1 AND star_count = 0 AND install_count = 0 AND view_count = 0 AND comment_count = 0`).bind(key),
    ]);
    return json({ ok: true, on: body.on, count: await readArticleStarCount(env, key) });
}

// GET /community/stars?articleUrl= → { count, on }。鍵なしで読める (on は Bearer が解決できた時だけ true になりうる)。
async function handleArticleStarGet(request, env, url) {
    requireD1(env);
    const t = await resolveArticleTarget(env, url.searchParams.get('articleUrl'));
    const key = articleStarKey(t);
    if (!key) throw httpError(404, 'article not found');
    const count = await readArticleStarCount(env, key);
    const uid = await optionalUid(request, env);
    let on = false;
    if (uid) on = !!(await env.DB.prepare(`SELECT 1 AS x FROM stars WHERE target_type = 'article' AND target_id = ?1 AND uid = ?2`).bind(key, uid).first());
    return json({ count, on });
}

// GET /community/stars/users?articleUrl=&cursor= → { users:[{name,url,avatar}], nameless, next } (イシュー#979)。鍵なし。
// 新しい順に20人ずつ。名前を出せない人 (user-page.js publicPeopleOf が null) は nameless に数だけ。uid は返さない。
// 応答は Cache API に60秒置く (鍵なし・誰が読んでも同じ)。付け外しの直後は最大60秒古い。
const STAR_USERS_PAGE = 20;
async function handleArticleStarUsers(request, env, url, ctx) {
    requireD1(env);
    const articleUrl = url.searchParams.get('articleUrl') || '';
    const cursor = url.searchParams.get('cursor') || '';
    if (cursor && !/^\d{1,6}$/.test(cursor)) throw httpError(400, 'bad cursor');
    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/community/stars/users?articleUrl=${encodeURIComponent(articleUrl)}&cursor=${cursor}`, { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) return cachedResponse(cached, 'GET', STAR_USERS_CACHE_CONTROL);
    const t = await resolveArticleTarget(env, articleUrl);
    const key = articleStarKey(t);
    if (!key) throw httpError(404, 'article not found');
    const off = cursor ? Number(cursor) : 0;
    const rs = await env.DB.prepare(`SELECT uid FROM stars WHERE target_type = 'article' AND target_id = ?1 ORDER BY created_at DESC, uid LIMIT ?2 OFFSET ?3`)
        .bind(key, STAR_USERS_PAGE + 1, off).all();
    const rows = (rs.results || []);
    const page = rows.slice(0, STAR_USERS_PAGE).map(r => r.uid);
    const people = await publicPeopleOf(env, page);
    const users = [];
    let nameless = 0;
    for (const uid of page) {
        const p = people.get(uid);
        if (p) users.push({ name: p.name, url: p.url, avatar: p.avatar });
        else nameless++;
    }
    const res = json({ users, nameless, next: rows.length > STAR_USERS_PAGE ? String(off + STAR_USERS_PAGE) : null });
    res.headers.set('Cache-Control', STAR_USERS_CACHE_CONTROL);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
}
const STAR_USERS_CACHE_CONTROL = 'public, max-age=60';

// GET /community/me/likes → 自分がスキした記事の一覧 (イシュー#979・/community/me/bookmarks と同じ形と上限)。
// 公開中 (liveArticleCond) の記事だけ。記事の行は #954 と同じ結び方 (target_id の '/' の後ろ＝sites.public_id)。uid は返さない。
async function handleMyLikes(request, env) {
    const sess = await requireAuth(request, env);
    requireD1(env);
    const rs = await env.DB.prepare(`SELECT s.url, s.title, s.cover_url, p.display_name, st.created_at
        FROM stars st
        JOIN sites s ON s.public_id != '' AND s.public_id = substr(st.target_id, instr(st.target_id, '/') + 1) AND ${liveArticleCond('s')}
        LEFT JOIN profiles p ON p.uid = s.uid AND p.status = 'active'
        WHERE st.uid = ?1 AND st.target_type = 'article' AND instr(st.target_id, '/') > 0
        ORDER BY st.created_at DESC LIMIT ${BOOKMARK_LIST_MAX}`).bind(sess.uid).all();
    const likes = (rs.results || []).map(r => ({
        url: r.url, title: r.title || '', coverUrl: r.cover_url || '', author: r.display_name || '', createdAt: r.created_at,
    }));
    return json({ likes });
}

// GET /community/me/bookmarks → 自分の一覧 (新しい順・200件まで)。公開中 (liveArticleCond) でない記事 (隠された・非公開・公開待ち) は出さない。
// sites に行が無い記事 (取り消し中) も出さない。uid・owner_uid・site_id は返さない。
async function handleMyBookmarks(request, env) {
    const sess = await requireAuth(request, env);
    requireD1(env);
    const rs = await env.DB.prepare(`SELECT s.url, s.title, s.cover_url, p.display_name, b.created_at
        FROM bookmarks b
        JOIN sites s ON s.uid = b.owner_uid AND s.public_id = b.public_id AND ${liveArticleCond('s')}
        LEFT JOIN profiles p ON p.uid = b.owner_uid AND p.status = 'active'
        WHERE b.uid = ?1 ORDER BY b.created_at DESC LIMIT ${BOOKMARK_LIST_MAX}`).bind(sess.uid).all();
    const bookmarks = (rs.results || []).map(r => ({
        url: r.url, title: r.title || '', coverUrl: r.cover_url || '', author: r.display_name || '', createdAt: r.created_at,
    }));
    return json({ bookmarks });
}

// コメント閲覧 (公開)。uid は晒さず author_name のみ返す。
async function handleCommunityCommentsList(request, env, url) {
    requireD1(env);
    const type = url.searchParams.get('targetType') || url.searchParams.get('target_type') || '';
    const id = url.searchParams.get('targetId') || url.searchParams.get('target_id') || '';
    if (!ttOk(type) || !id) throw httpError(400, 'bad target');
    const rs = await env.DB.prepare(
        `SELECT id, author_name, body, created_at FROM comments WHERE target_type=?1 AND target_id=?2 AND hidden=0 ORDER BY created_at DESC LIMIT 200`
    ).bind(type, id).all();
    return json({ comments: rs.results || [] });
}

// コメント投稿 (有料会員のみ・民度対策, ADR-044)。
async function handleCommunityCommentAdd(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    if (!(await isPlus(env, sess.uid))) throw httpError(403, 'comments are for Plus members');
    const body = await request.json().catch(() => ({}));
    const type = String(body.targetType || body.target_type || '');
    const id = String(body.targetId || body.target_id || '');
    const text = String(body.body || '').trim().slice(0, 2000);
    if (!ttOk(type) || !id) throw httpError(400, 'bad target');
    if (!text) throw httpError(400, 'empty comment');
    const name = String(body.authorName || '').trim().slice(0, 60);
    const cid = crypto.randomUUID();
    await env.DB.prepare(
        `INSERT INTO comments (id, target_type, target_id, uid, author_name, body, created_at, hidden, report_count) VALUES (?1,?2,?3,?4,?5,?6,?7,0,0)`
    ).bind(cid, type, id, sess.uid, name, text, Date.now()).run();
    await bumpStat(env, type, id, 'comment_count', 1);
    return json({ ok: true, id: cid });
}

// 直接インストール (hub 同期ユーザ向け, ADR-044): レジストリの SHA ピンから GitHub raw を取得し、
// 認証ユーザの hub ストレージ data/<uid>/plugins/<id>/ へ書き込む (アプリが次回ロードで取り込む)。
// GitHub/ローカル同期ユーザはサーバがストレージに書けないため、アプリ内マーケットでインストールする。
async function handleCommunityInstall(request, env) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    const body = await request.json().catch(() => ({}));
    const id = String(body.pluginId || body.id || '').trim();
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw httpError(400, 'invalid plugin id');
    const entry = await env.KV.get(`plugin:${id}`, 'json');
    if (!entry) throw httpError(404, 'plugin not found');
    const rawBase = rawGitHubBase(entry.repoUrl, entry.sha, entry.path);
    if (!rawBase) throw httpError(400, 'bad repoUrl');
    const manifestText = await fetchRaw(rawBase + 'manifest.json');
    if (manifestText == null) throw httpError(502, 'manifest.json fetch failed');
    let manifest;
    try { manifest = JSON.parse(manifestText); } catch { throw httpError(502, 'manifest.json invalid'); }
    const files = ['manifest.json', 'index.js'];
    if (Array.isArray(manifest.files)) for (const f of manifest.files) if (typeof f === 'string') files.push(f);
    const written = [];
    let added = 0;
    for (const f of [...new Set(files)]) {
        const safe = safeRel(f);
        const text = f === 'manifest.json' ? manifestText : await fetchRaw(rawBase + safe);
        if (text == null) { if (f === 'index.js') throw httpError(502, `fetch failed: ${f}`); else continue; }
        const key = `data/${sess.uid}/plugins/${id}/${safe}`;
        const head = await env.BUCKET.head(key);
        await env.BUCKET.put(key, text);
        added += new TextEncoder().encode(text).length - (head ? head.size : 0);
        written.push(safe);
    }
    if (added) await addUsage(env, sess.uid, added);
    if (env.DB && typeof env.DB.prepare === 'function') await bumpStat(env, 'plugin', id, 'install_count', 1);
    return json({ ok: true, installed: id, files: written });
}

// 通報 (Phase C: モデレーションキュー)。非表示化は hahero の審査で別途行う。
// profile_content・impersonation は利用者の頁の通報の種類 (イシュー#862)。対象と種類の組は検査しない
// (古い通報の頁からの送信を落とさないため)。
const REPORT_CATEGORIES = ['spam', 'abuse', 'illegal', 'discrimination', 'dead', 'profile_content', 'impersonation', 'other'];
const REPORT_CATEGORY_LABEL = { spam: 'スパム', abuse: '誹謗中傷・嫌がらせ', illegal: '違法・犯罪予告', discrimination: '差別・侮辱', dead: 'リンク切れ', profile_content: '不適切なアイコン・自己紹介', impersonation: 'なりすまし', other: 'その他' };
const REPORT_DAILY_LIMIT = 20;   // 1 uid あたり 1 日 (UTC) の通報試行の上限 (重複の再送も数える)

// 通報 (ADR-099・全件手動審査): Google ログイン済みなら誰でも。索引の記事 (target=site) は articleUrl か targetId (=sites.id) で指す。
// 重複 (同一 uid が同一対象) は 200 {duplicate:true} で件数を増やさない。自動では status を変えない (審査は管理 API)。
async function handleCommunityReport(request, env, ctx) {
    await enforceWriteLimit(request, env);
    const sess = await requireAuth(request, env);
    requireD1(env);
    const body = await request.json().catch(() => ({}));
    const category = String(body.category || '');
    if (!REPORT_CATEGORIES.includes(category)) throw httpError(400, 'category required');
    const reason = String(body.reason || '').slice(0, 500);
    const commentId = String(body.commentId || body.comment_id || '');
    const articleUrl = String(body.articleUrl || body.article_url || '').trim();
    let type = String(body.targetType || body.target_type || '');
    let id = String(body.targetId || body.target_id || '');
    let site = null;   // 通報対象の索引行 (記事の通報のとき)
    let owner = null;  // 通報対象の利用者 (利用者の頁の通報のとき・イシュー#808)
    if (articleUrl) {
        // 索引に載っている公開中の記事だけが対象 (自前公開・非公開・公開待ち・退会済みの URL は 404)
        site = await env.DB.prepare(`SELECT s.id, s.uid, s.title, s.url, s.report_count FROM sites s WHERE s.url = ?1 AND ${liveArticleCond('s')}`).bind(articleUrl).first();
        if (site) { type = 'site'; id = site.id; }
        else {
            // 記事でなければ利用者の頁 (本棚トップ) として解く (イシュー#808・今までは 404 で通らなかった)
            owner = await resolveProfileTarget(env, articleUrl);
            if (!owner) throw httpError(404, 'article not found in index');
            type = 'profile'; id = owner.uid;
        }
    } else if (!ttOk(type) || !id) {
        throw httpError(400, 'bad target');
    } else if (type === 'site' && !commentId) {
        site = await env.DB.prepare(`SELECT s.id, s.uid, s.title, s.url, s.report_count FROM sites s WHERE s.id = ?1 AND ${liveArticleCond('s')}`).bind(id).first();
        if (!site) throw httpError(404, 'article not found in index');
    }
    if (site && site.uid === sess.uid) throw httpError(400, 'cannot report your own article');
    if (owner && owner.uid === sess.uid) throw httpError(400, 'cannot report your own page');

    // uid あたり日次上限 (KV カウンタ・重複の再送も数える)。WRITE_LIMITER (60/分/キー) は瞬間的な連投用で別。
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rlKey = `rl:report:${sess.uid}:${day}`;
    const used = parseInt((await env.KV.get(rlKey)) || '0', 10) || 0;
    if (used >= REPORT_DAILY_LIMIT) throw httpError(429, 'daily report limit exceeded');
    await env.KV.put(rlKey, String(used + 1), { expirationTtl: 172800 });

    const rid = crypto.randomUUID();
    const ins = await env.DB.prepare(
        `INSERT INTO reports (id, target_type, target_id, comment_id, uid, reason, created_at, category) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
         ON CONFLICT(target_type, target_id, uid, comment_id) DO NOTHING`
    ).bind(rid, type, id, commentId, sess.uid, reason, Date.now(), category).run();
    if (ins && ins.meta && ins.meta.changes === 0) return json({ ok: true, duplicate: true });   // 二重計上・二重通知しない

    if (commentId) await env.DB.prepare(`UPDATE comments SET report_count = report_count + 1 WHERE id = ?1`).bind(commentId).run();
    if (site) await env.DB.prepare(`UPDATE sites SET report_count = report_count + 1 WHERE id = ?1`).bind(site.id).run();
    let ownerCount = 0;
    if (owner) {
        const now = Date.now();
        await env.DB.prepare(
            `INSERT INTO profiles (uid, created_at, updated_at, report_count) VALUES (?1, ?2, ?2, 1)
             ON CONFLICT(uid) DO UPDATE SET report_count = report_count + 1`
        ).bind(owner.uid, now).run();
        const pr = await env.DB.prepare(`SELECT report_count FROM profiles WHERE uid = ?1`).bind(owner.uid).first();
        ownerCount = pr ? pr.report_count : 1;
    }
    // ハヘロへ通知 (Discord webhook)。失敗・未設定でも通報は成功。ctx.waitUntil で応答を遅らせない。
    const notify = notifyReport(env, {
        title: site ? site.title : owner ? `利用者のページ ${owner.label}` : `${type}:${id}${commentId ? ' (コメント)' : ''}`,
        url: site ? site.url : owner ? owner.url : '', category, reason,
        count: site ? (site.report_count || 0) + 1 : ownerCount
    });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(notify); else await notify;
    return json({ ok: true });
}

// 利用者の頁の URL → 持ち主 (イシュー#808)。形は2つだけ:
//   https://bookshelf.asayake.org/<名前>/ (KV uname:<名前>。改名前の名前も uid を持つので今の持ち主に付く・墓標は不可)
//   https://<HUB_DOMAIN>/public/<siteId>/ (利用者名が未設定の人。KV site:<siteId> で uid を引く)
// 公開していない (seo.js hasPublicSite＝一覧 index.html も公開中の記事も無い・イシュー#966) なら対象にしない。uid は呼び手の中だけで使い、応答に出さない。
async function resolveProfileTarget(env, rawUrl) {
    let u;
    try { u = new URL(rawUrl); } catch (_) { return null; }
    if (u.protocol !== 'https:' || u.search || u.hash || u.username || u.password) return null;
    let uid = null, label = '';
    let m;
    if (u.hostname === 'bookshelf.asayake.org' && (m = u.pathname.match(/^\/([a-z0-9-]{3,30})\/$/))) {
        const rec = await env.KV.get(`uname:${m[1]}`, 'json');
        if (!rec || rec.tombstone || !rec.uid) return null;
        uid = rec.uid; label = m[1];
    } else if (env.HUB_DOMAIN && u.hostname === env.HUB_DOMAIN && (m = u.pathname.match(/^\/public\/([0-9A-Za-z_-]{1,64})\/$/))) {
        uid = await env.KV.get(`site:${m[1]}`);
        label = m[1];
        if (!uid) return null;
    } else return null;
    const uidRec = await env.KV.get(`uid:${uid}`, 'json');
    if (!uidRec || !uidRec.siteId) return null;
    // 記事0本でも利用者のページが開く人は対象にする (イシュー#979・判定は user-page.js openUserPageRec＝配信と同じ)。それ以外は今どおり公開物の有無。
    const opensRec = uidRec.username ? await openUserPageRec(env, uidRec.username) : null;
    const opens = !!opensRec && opensRec.uid === uid;
    if (!opens && env.BUCKET && typeof env.BUCKET.head === 'function' && !(await hasPublicSite(env.BUCKET, uidRec.siteId))) return null;
    const url = uidRec.username ? `https://bookshelf.asayake.org/${uidRec.username}/` : `https://${env.HUB_DOMAIN}/public/${uidRec.siteId}/`;
    return { uid, siteId: uidRec.siteId, url, label: uidRec.username || label };
}

// 通報の通知本文。通報者の uid・メールは載せない (誰が通報したかは管理画面にも出さない)。
async function notifyReport(env, { title, url, category, reason, count }) {
    if (!env.REPORT_WEBHOOK_URL) { console.warn('[report] REPORT_WEBHOOK_URL 未設定: 通知せず通報だけ記録した'); return; }
    const lines = [`【通報】${String(title).slice(0, 100)}`];
    if (url) lines.push(url);
    lines.push(`カテゴリ: ${REPORT_CATEGORY_LABEL[category] || category}${count ? `／この記事への通報 ${count} 件` : ''}`);
    if (reason) lines.push(`理由: ${reason.slice(0, 100)}`);
    lines.push('審査: アプリの設定→アカウント→「通報の審査」');
    try {
        const res = await fetch(env.REPORT_WEBHOOK_URL, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'bookshelf 通報', content: lines.join('\n').slice(0, 1800), allowed_mentions: { parse: [] } })
        });
        if (!res.ok) console.warn('[report] webhook が失敗:', res.status);
    } catch (e) { console.warn('[report] webhook が失敗:', e && e.message); }
}

// ===== 通報の審査 (管理者のみ・ADMIN_EMAILS): 一覧・非表示・復帰・却下 =====
async function requireAdmin(request, env) {
    const sess = await requireAuth(request, env);
    const caller = await env.KV.get(`uid:${sess.uid}`, 'json');
    if (!caller || !isAdminEmail(caller.email, env)) throw httpError(403, 'admin only');
    return sess;
}

// GET /admin/reports?status=open: 記事単位に集約した未対応の通報 + 非表示中の記事。通報者は返さない。
async function handleAdminReports(request, env, url) {
    await requireAdmin(request, env);
    requireD1(env);
    const st = url && url.searchParams.get('status');
    const status = ['open', 'actioned', 'dismissed'].includes(st) ? st : 'open';
    const rs = await env.DB.prepare(
        `SELECT s.id AS article_id, s.url, s.title, s.status AS article_status, r.id AS report_id, r.category, r.reason, r.created_at
         FROM reports r JOIN sites s ON s.id = r.target_id WHERE r.target_type = 'site' AND r.comment_id = '' AND r.status = ?1
         ORDER BY r.created_at DESC LIMIT 300`
    ).bind(status).all();
    const byArticle = new Map();
    for (const r of (rs.results || [])) {
        let a = byArticle.get(r.article_id);
        if (!a) {
            a = { articleId: r.article_id, url: r.url, title: r.title, articleStatus: r.article_status, count: 0, categories: {}, latestReason: '', latestAt: r.created_at, reportIds: [] };
            byArticle.set(r.article_id, a);
        }
        a.count++; a.categories[r.category] = (a.categories[r.category] || 0) + 1; a.reportIds.push(r.report_id);
        if (!a.latestReason && r.reason) a.latestReason = r.reason;
    }
    const hid = await env.DB.prepare(
        `SELECT id, url, title, report_count FROM sites WHERE status != 'active' ORDER BY updated_at DESC LIMIT 100`
    ).all();
    // 利用者の頁への通報 (イシュー#808)。運営の画面に uid を出さない＝鍵は siteId (KV uid:<uid> から引く)
    const pr = await env.DB.prepare(
        `SELECT r.target_id AS uid, p.display_name, p.status AS profile_status, r.id AS report_id, r.category, r.reason, r.created_at
         FROM reports r LEFT JOIN profiles p ON p.uid = r.target_id WHERE r.target_type = 'profile' AND r.status = ?1
         ORDER BY r.created_at DESC LIMIT 300`
    ).bind(status).all();
    const byOwner = new Map();
    for (const r of (pr.results || [])) {
        let a = byOwner.get(r.uid);
        if (!a) {
            const ref = await profileRef(env, r.uid);
            a = { siteId: ref.siteId, url: ref.url, displayName: r.display_name || '', profileStatus: r.profile_status || 'active', count: 0, categories: {}, latestReason: '', latestAt: r.created_at, reportIds: [] };
            byOwner.set(r.uid, a);
        }
        a.count++; a.categories[r.category] = (a.categories[r.category] || 0) + 1; a.reportIds.push(r.report_id);
        if (!a.latestReason && r.reason) a.latestReason = r.reason;
    }
    const hp = await env.DB.prepare(`SELECT uid, display_name, report_count FROM profiles WHERE status != 'active' ORDER BY updated_at DESC LIMIT 100`).all();
    const hiddenProfiles = [];
    for (const h of (hp.results || [])) {
        const ref = await profileRef(env, h.uid);
        hiddenProfiles.push({ siteId: ref.siteId, url: ref.url, displayName: h.display_name || '', reportCount: h.report_count });
    }
    return json({
        reports: [...byArticle.values()],
        hidden: (hid.results || []).map(h => ({ articleId: h.id, url: h.url, title: h.title, reportCount: h.report_count })),
        profiles: [...byOwner.values()],
        hiddenProfiles
    });
}
async function profileRef(env, uid) {
    const rec = await env.KV.get(`uid:${uid}`, 'json');
    if (!rec || !rec.siteId) return { siteId: '', url: '' };
    return { siteId: rec.siteId, url: rec.username ? `https://bookshelf.asayake.org/${rec.username}/` : `https://${env.HUB_DOMAIN}/public/${rec.siteId}/` };
}

// POST /admin/profiles/:siteId/hide|restore (イシュー#808・G-3 の1段目＋#814 のアイコンの削除)。
// hide=/top に名前とアイコンを出さない (status=hidden・avatar_v=''・本人の公開では戻らない)＋未対応の通報を対応済みに。
//   D1 を先に書き、次に R2 の sites/<siteId>/avatar-*.png を消して使用量を減らす。R2 が失敗しても 200 で avatarRemoved:false
//   (もう一度押せば消える)。アイコン以外の頁の中身 (R2) には触らない (重い件はアカウントの停止で受ける)。
// restore=status を active・件数を 0・その利用者への通報を却下扱いに。アイコンは戻さない (本人の次の公開で戻る)。
async function handleAdminProfileModerate(request, env, siteId, action) {
    await requireAdmin(request, env);
    requireD1(env);
    const uid = /^[0-9A-Za-z_-]{1,64}$/.test(siteId) ? await env.KV.get(`site:${siteId}`) : null;
    if (!uid) throw httpError(404, 'profile not found');
    const now = Date.now();
    if (action === 'hide') {
        await d1Batch(env, [
            env.DB.prepare(`INSERT INTO profiles (uid, avatar_v, status, created_at, updated_at) VALUES (?1, '', 'hidden', ?2, ?2) ON CONFLICT(uid) DO UPDATE SET status = 'hidden', avatar_v = '', updated_at = ?2`).bind(uid, now),
            env.DB.prepare(`UPDATE reports SET status = 'actioned', handled_at = ?2 WHERE target_type = 'profile' AND target_id = ?1 AND status = 'open'`).bind(uid, now)
        ]);
        const avatarRemoved = await removeAvatarFiles(env, uid, siteId);
        const partHidden = await hideProfilePart(env, siteId);
        return json({ ok: true, status: 'hidden', avatarRemoved, partHidden });
    }
    await d1Batch(env, [
        env.DB.prepare(`UPDATE profiles SET status = 'active', report_count = 0, updated_at = ?2 WHERE uid = ?1`).bind(uid, now),
        env.DB.prepare(`UPDATE reports SET status = 'dismissed', handled_at = ?2 WHERE target_type = 'profile' AND target_id = ?1 AND status IN ('open','actioned')`).bind(uid, now)
    ]);
    return json({ ok: true, status: 'active' });
}

// 書いた人の部品 (profile.json・イシュー#896) に hidden を付ける＝配る記事のページから自己紹介とアイコンが消える (author-part.js)。
// 戻す (restore) 時は付けたままにする (アイコンの実体はもう消してある)。利用者の次の反映・公開で hidden の無い部品に置き換わる。
// 部品が無い時は何もしない (true)。読めない・書けない時は false (呼び手は 200 のまま返す)。
async function hideProfilePart(env, siteId) {
    try {
        const key = `sites/${siteId}/${PROFILE_PART_FILE}`;
        const cur = await env.BUCKET.get(key);
        if (!cur) return true;
        const part = JSON.parse(await cur.text());
        if (!part || typeof part !== 'object' || Array.isArray(part)) return false;
        part.hidden = true;
        await env.BUCKET.put(key, JSON.stringify(part));
        return true;
    } catch (e) {
        console.warn('[admin] 書いた人の部品を隠せない (もう一度押せば隠れる):', e && e.message);
        return false;
    }
}

// 利用者のサイト直下のアイコン (avatar-<8桁>.png) を R2 から消し、使用量を減らす。失敗したら false (呼び手は 200 のまま返す)。
async function removeAvatarFiles(env, uid, siteId) {
    try {
        const base = `sites/${siteId}/`;
        let freed = 0, cursor;
        do {
            const res = await env.BUCKET.list({ prefix: `${base}avatar-`, cursor });
            for (const o of res.objects) {
                if (!AVATAR_FILE.test(o.key.slice(base.length))) continue;
                await env.BUCKET.delete(o.key);
                freed += o.size || 0;
            }
            cursor = res.truncated ? res.cursor : undefined;
        } while (cursor);
        if (freed) await addUsage(env, uid, -freed);
        return true;
    } catch (e) {
        console.warn('[admin] アイコンの削除が失敗 (もう一度押せば消える):', e && e.message);
        return false;
    }
}

// POST /admin/articles/:id/hide|restore。hide=索引から外す (status=hidden・旧 hidden 列も同期)＋未対応の通報を対応済みに。
// restore=索引へ戻す＋その記事の通報を却下扱いにして件数を 0 に戻す。実体 (R2) には触らない (責任範囲は索引まで)。
async function handleAdminArticleModerate(request, env, id, action) {
    await requireAdmin(request, env);
    requireD1(env);
    const row = await env.DB.prepare(`SELECT id, uid, public_id FROM sites WHERE id = ?1`).bind(id).first();
    if (!row) throw httpError(404, 'article not found');
    const now = Date.now();
    // 配信の置き場 (イシュー#958・07 の穴): siteId は KV uid:<uid> から引く。切り替えの on/off に依らず全員に効かせる。
    const rec = row.uid ? await env.KV.get(`uid:${row.uid}`, 'json') : null;
    const siteId = env.BUCKET && rec && rec.siteId;   // R2 の無い環境 (D1 だけの単体) では配信に触らない
    const pid = row.public_id && PUBLIC_ID.test(row.public_id) ? row.public_id : null;
    if (action === 'hide') {
        // 先に印 (D1) → 配信を外す (index.html → 他)。印が先なので、間に来た push・公開も sites/ へ写さない
        await d1Batch(env, [
            env.DB.prepare(`UPDATE sites SET status = 'hidden', hidden = 1 WHERE id = ?1`).bind(id),
            env.DB.prepare(`UPDATE reports SET status = 'actioned', handled_at = ?2 WHERE target_type = 'site' AND target_id = ?1 AND status = 'open'`).bind(id, now)
        ]);
        if (siteId && pid) await removeArticleFromSites(env, siteId, pid);
        return json({ ok: true, status: 'hidden' });
    }
    await d1Batch(env, [
        env.DB.prepare(`UPDATE sites SET status = 'active', hidden = 0, report_count = 0 WHERE id = ?1`).bind(id),
        env.DB.prepare(`UPDATE reports SET status = 'dismissed', handled_at = ?2 WHERE target_type = 'site' AND target_id = ?1 AND status IN ('open','actioned')`).bind(id, now)
    ]);
    // 戻す: 公開の状態が published (行が無い今の記事を含む) の時だけ pushed/ から写し直す
    if (siteId && pid && isPublishedState(await readArticleState(env, row.uid, pid))) await copyArticleToSites(env, row.uid, siteId, pid);
    return json({ ok: true, status: 'active' });
}

// 運営に非表示にされた本人の記事の publicId の集合 (off の道の handlePublish が使う)。D1 が無い・読めない時は空
async function readHiddenArticleIds(env, uid) {
    if (!hasD1(env)) return new Set();
    try {
        const rs = await env.DB.prepare(`SELECT public_id FROM sites WHERE uid = ?1 AND hidden = 1`).bind(uid).all();
        return new Set((rs.results || []).map(r => r.public_id).filter(Boolean));
    } catch (_) { return new Set(); }
}

// POST /admin/reports/:id/dismiss: 通報 1 件を却下 (記事の状態は変えない・件数は減らす)。
async function handleAdminReportDismiss(request, env, id) {
    await requireAdmin(request, env);
    requireD1(env);
    const r = await env.DB.prepare(`SELECT id, target_type, target_id, status FROM reports WHERE id = ?1`).bind(id).first();
    if (!r) throw httpError(404, 'report not found');
    if (r.status === 'open') {
        const stmts = [env.DB.prepare(`UPDATE reports SET status = 'dismissed', handled_at = ?2 WHERE id = ?1`).bind(id, Date.now())];
        if (r.target_type === 'site') stmts.push(env.DB.prepare(`UPDATE sites SET report_count = MAX(report_count - 1, 0) WHERE id = ?1`).bind(r.target_id));
        if (r.target_type === 'profile') stmts.push(env.DB.prepare(`UPDATE profiles SET report_count = MAX(report_count - 1, 0) WHERE uid = ?1`).bind(r.target_id));
        await d1Batch(env, stmts);
    }
    return json({ ok: true });
}

export { applyStripeEvent, setPlan, verifyStripeSignature, getPlan, getUsed, handleCheckout, handleAdminSetPlan, isAdminEmail, handleBillingPortal, handleAccountDelete, isStripeMissing, clearStaleStripe, handleListPlugins, handleAdminUpsertPlugin, rawGitHubBase, handleCommunityInstall, handleCommunityStar, handleCommunitySiteUpsert, handleCommunitySitesList, handleCommunitySiteDelete, handleCommunityCommentAdd, handleCommunityCommentsList, handleCommunityPlugins, handleCommunityMyStars, handleCommunityReport, isPlus, bumpStat, handleGo, serveHeaders, handleUsername, serveSite, handleUsage, handlePublish, handleSession, handleBackupStatus,
    // 移し替えの道具 (scripts/hub/push-migrate.mjs・イシュー#973) がハブと同じ判定を使うため
    gateReasons, normalizeProfileName, countedBytes, articleIdOf };

// ===== Google ID トークン検証 (RS256, JWKS) =====
async function verifyGoogleIdToken(idToken, clientId) {
    const [h, p, s] = idToken.split('.');
    if (!h || !p || !s) throw httpError(401, 'malformed token');
    let header, payload, sigBytes;
    try {
        header = JSON.parse(b64urlToText(h));
        payload = JSON.parse(b64urlToText(p));
        sigBytes = b64urlToBytes(s);
    } catch (_) { throw httpError(401, 'malformed token'); }
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') throw httpError(401, 'malformed token');
    if (payload.aud !== clientId) throw httpError(401, 'aud mismatch');
    if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') throw httpError(401, 'iss mismatch');
    if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) throw httpError(401, 'token expired');

    const certs = await (await fetch(GOOGLE_CERTS)).json();
    const jwk = certs.keys.find(k => k.kid === header.kid);
    if (!jwk) throw httpError(401, 'signing key not found');
    const cryptoKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBytes, new TextEncoder().encode(`${h}.${p}`));
    if (!ok) throw httpError(401, 'signature invalid');
    return payload;
}

// ===== バックアップ鮮度監視 (#236): GET /backup-status =====
// #235 の日次バックアップ (backup.js) が動いているかを認証なしで外形監視 (UptimeRobot) から見れるようにする。
// 返すのは判定語 (ok|stale) と最終成功時刻だけ。email・ユーザー名・キー名・バケットの中身・件数は一切出さない。
const BACKUP_CRON_PERIOD_SEC = 24 * 3600;                          // #235 の Cron 周期 (日次 1 回)
const DEFAULT_BACKUP_STALE_SECONDS = 2 * BACKUP_CRON_PERIOD_SEC + 3600; // 2 周期 + 1 時間 = 49h = 176400 秒
async function handleBackupStatus(env) {
    let lastSuccess = null;
    try {
        if (env.BACKUP) {
            const obj = await env.BACKUP.get('LATEST.json');
            if (obj) {
                const latest = JSON.parse(await obj.text());
                lastSuccess = (latest && latest.ok) ? (latest.at || null) : (latest && latest.lastSuccess ? latest.lastSuccess.at || null : null);
            }
        }
    } catch (_) { lastSuccess = null; } // 読み取り失敗・壊れた JSON はすべて stale 扱い (例外文言は返さない)
    const thresholdSec = Number(env.BACKUP_STALE_SECONDS) > 0 ? Number(env.BACKUP_STALE_SECONDS) : DEFAULT_BACKUP_STALE_SECONDS;
    const ageSec = lastSuccess ? (Date.now() - new Date(lastSuccess).getTime()) / 1000 : NaN;
    const status = (lastSuccess && Number.isFinite(ageSec) && ageSec >= 0 && ageSec <= thresholdSec) ? 'ok' : 'stale';
    return new Response(JSON.stringify({ status, lastSuccess: lastSuccess || null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
}

// ===== ユーティリティ =====
// base64 で受けるのは PNG (公開記事の og.png・プロフィールのアイコン) だけ。拡張子・PNG シグネチャ・サイズを検査してバイト列を返す。
// path はサイト直下からの相対 (safeRel 済み)。サイト直下の avatar-<8桁>.png だけ、300KB・IHDR が 256×256・末尾が IEND で終わる事も見る (#814)。
const PUBLISH_BINARY_MAX_BYTES = 512 * 1024;
const AVATAR_MAX_BYTES = 300 * 1024;
const AVATAR_SIZE_PX = 256;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// 長さ 0・型 IEND・CRC AE426082 の 12 バイト (中身の無い IEND のかたまりは常にこの並び)
const PNG_IEND = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
function decodePublishPng(path, b64) {
    if (!/\.png$/.test(String(path || ''))) throw httpError(400, `base64 is allowed only for .png: ${path}`);
    const isAvatar = AVATAR_FILE.test(String(path));
    const max = isAvatar ? AVATAR_MAX_BYTES : PUBLISH_BINARY_MAX_BYTES;
    const cleaned = String(b64 || '').replace(/\s+/g, '');
    if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) throw httpError(400, `invalid base64: ${path}`);
    if (cleaned.length > Math.ceil(max * 4 / 3) + 4) throw httpError(413, `binary too large: ${path}`);
    let bin;
    try { bin = atob(cleaned); } catch (_) { throw httpError(400, `invalid base64: ${path}`); }
    if (bin.length > max) throw httpError(413, `binary too large: ${path}`);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (isAvatar) checkAvatarPng(bytes, path);
    else if (bytes.length <= PNG_SIG.length || !PNG_SIG.every((b, i) => bytes[i] === b)) throw httpError(400, `not a png: ${path}`);
    return bytes;
}
// アイコンの PNG の検査の1か所 (#814。公開 POST /publish の avatar-<8桁>.png と PUT /profile/avatar (イシュー#962) が呼ぶ)。
// 300KB 以下 (413)・PNG の署名・署名の直後が IHDR (長さ13) で 256×256・末尾が IEND。
function checkAvatarPng(bytes, path) {
    if (bytes.length > AVATAR_MAX_BYTES) throw httpError(413, `binary too large: ${path}`);
    if (bytes.length <= PNG_SIG.length || !PNG_SIG.every((b, i) => bytes[i] === b)) throw httpError(400, `not a png: ${path}`);
    const u32 = (o) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
    const isIhdr = bytes.length >= 33 && u32(8) === 13
        && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
    if (!isIhdr) throw httpError(400, `avatar png has no IHDR: ${path}`);
    if (u32(16) !== AVATAR_SIZE_PX || u32(20) !== AVATAR_SIZE_PX) throw httpError(400, `avatar must be ${AVATAR_SIZE_PX}x${AVATAR_SIZE_PX}: ${path}`);
    const tail = bytes.length - PNG_IEND.length;
    if (tail < 33 || !PNG_IEND.every((b, i) => bytes[tail + i] === b)) throw httpError(400, `avatar png must end with IEND: ${path}`);
}
function safeRel(path) {
    const p = String(path || '').replace(/^\/+/, '');
    if (p.split('/').some(seg => seg === '..' || seg === '.' || seg === '')) throw httpError(400, `unsafe path: ${path}`);
    return p;
}
async function addUsage(env, uid, delta) {
    // 使用量は usage:<uid> に分離して書く (頻繁な書込が課金レコード plan:<uid> をクロバーしないため, ADR-035)。
    const rec = await env.KV.get(`uid:${uid}`, 'json');
    if (!rec) return;   // アカウント無し (削除レース) は無視
    await env.KV.put(`usage:${uid}`, String(Math.max(0, (await getUsed(env, uid)) + delta)));
}
// ===== Kindle リレー =====
// ブックマークレットが amazon.co.jp から結果を送り付け、bookshelf 側がポーリングで受け取る。
// UUID は bookshelf 側が生成・Amazon URL に ?bs_relay= で埋め込む。15 分 (900 秒) で失効。
// 認証なし・CORS 全開放 (UUID の 128bit 非推測性がセキュリティ根拠)。
// 置き場は R2 の kindle-relay/<id>.json (イシュー#983)。KV は「無い」も拠点ごとに最長 60 秒控えるため、
// 送る側 (Amazon のタブ) と待つ側 (アプリ) が別の拠点に着くと、送った後も 60 秒近く届かなかった。
// R2 は書いた直後の読みがどこからでも新しい＝届くまではポーリング 1 回分。
// 期限は GET の時に uploaded で見る＋日次の scheduled で古い物を消す (pruneKindleRelay)。
// 使用量 (addUsage) には数えない。日次バックアップは kindle-relay/ を写さない (backup.js R2_EXCLUDE)。
export const KINDLE_RELAY_PREFIX = 'kindle-relay/';
export const KINDLE_RELAY_TTL_MS = 900 * 1000;
const RELAY_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const relayKey = (id) => `${KINDLE_RELAY_PREFIX}${id.toLowerCase()}.json`;
const relayExpired = (obj, now) => !obj.uploaded || now - new Date(obj.uploaded).getTime() > KINDLE_RELAY_TTL_MS;

async function handleKindleRelayCreate(request, env) {
    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.items)) throw httpError(400, 'need {id, items:[...]}');
    if (!body.id || !RELAY_ID_RE.test(body.id)) throw httpError(400, 'invalid relay id');
    if (body.items.length > 10000) throw httpError(400, 'too many items');
    await env.BUCKET.put(relayKey(body.id), JSON.stringify(body.items), { httpMetadata: { contentType: 'application/json' } });
    return json({ ok: true });
}

async function handleKindleRelayGet(request, env, path) {
    const id = path.slice('/kindle/relay/'.length);
    if (!RELAY_ID_RE.test(id)) throw httpError(400, 'invalid relay id');
    const key = relayKey(id);
    const obj = await env.BUCKET.get(key);
    if (!obj) return json({ items: null }); // まだ届いていない
    await env.BUCKET.delete(key);           // 1 回限り消費 (古い物も消す)
    if (relayExpired(obj, Date.now())) return json({ items: null });
    return json({ items: JSON.parse(await obj.text()) });
}

async function relayOrError(fn) {
    try { return await fn(); }
    catch (e) {
        if (!e.status) console.error('[kindle-relay] unhandled:', e);
        return json({ error: e.message || 'error' }, e.status || 500);
    }
}

// 日次の scheduled から呼ぶ。15 分より古い中継の物を消す (受け取られずに残った分)。消した数を返す
export async function pruneKindleRelay(env, now = Date.now()) {
    let cursor, n = 0;
    do {
        const res = await env.BUCKET.list({ prefix: KINDLE_RELAY_PREFIX, cursor });
        const old = res.objects.filter(o => relayExpired(o, now)).map(o => o.key);
        if (old.length) { await env.BUCKET.delete(old); n += old.length; }
        cursor = res.truncated ? res.cursor : undefined;
    } while (cursor);
    return n;
}

function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
// APP_ORIGIN はカンマ区切りの許可リスト (移行中は github.io と asayake.org を併記)。
// リクエストの Origin が許可リストにあればそれを echo、無ければ先頭。
function cors(res, env, request) {
    const allow = String(env.APP_ORIGIN || '*').split(',').map(s => s.trim()).filter(Boolean);
    const origin = request && request.headers.get('Origin');
    const allowed = allow.includes('*') ? '*' : (origin && allow.includes(origin) ? origin : (allow[0] || '*'));
    const h = new Headers(res.headers);
    h.set('Access-Control-Allow-Origin', allowed);
    h.set('Vary', 'Origin');
    h.set('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, HEAD, OPTIONS');
    h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-Match');
    h.set('Access-Control-Expose-Headers', 'ETag');
    return new Response(res.body, { status: res.status, headers: h });
}
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function corsAll(res) {
    const h = new Headers(res.headers);
    h.set('Access-Control-Allow-Origin', '*');
    h.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    h.set('Access-Control-Allow-Headers', 'Content-Type');
    return new Response(res.body, { status: res.status, headers: h });
}
function b64urlToText(s) { return new TextDecoder().decode(b64urlToBytes(s)); }
function b64urlToBytes(s) {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}
