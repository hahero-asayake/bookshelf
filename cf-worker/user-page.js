// 利用者のページ (https://bookshelf.asayake.org/<名前>/) をハブが組む (イシュー#963・09 §11.12-v3・ADR-230 の⑤)。
// 端末が作る sites/<siteId>/index.html の代わりに、D1 profiles (名前・アイコン・自己紹介・リンク) と
// 公開中の記事 (R2 の sites/ の判定＝seo.js listPublishedArticleIds) から組む。全員同じ見た目 (配色の設定なし)。
// 見た目は /top に揃える: 頭と色は hub-chrome.js (#913)、札は top-page.js の cardHtml (書いた人は出さず公開日だけ＝prof-D)。
// 配る時の CSP は今の利用者のページと同じ (serve-headers.js・script を走らせない)＝script は JSON-LD だけ・on* 属性なし。
// 配信へ繋ぐのは bookshelf-cdn.js (切り替え USER_PAGE_FROM_HUB の裏・#963 step3)。
import { listPublishedArticleIds } from './seo.js';
import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml, HUB_BRAND, HUB_APP_ENTRY_CSS, hubAppEntryHtml } from './hub-chrome.js';
import { cardHtml, TOP_CARD_CSS, TOP_CARD_WIDE_CSS, FOOTER_LINKS, OG_IMAGE_URL, PROVISIONAL_DESCRIPTION, HUB_LOGIN_CSS, TOP_SCRIPT_VERSION, hubLoginLead } from './top-page.js';
import { normalizeBio, normalizeLinks, initialOf, colorIndexOf } from './profile-part.js';
import { OPERATOR_EMAIL } from './suspended-page.js';
import { liveArticleCond } from './article-pub.js';

const PUBLIC_ORIGIN = 'https://bookshelf.asayake.org';
// 行の無い記事を R2 の記事の index.html から読むのは1回に何本まで (超えた分は札を出さない＝console.warn)
export const USER_PAGE_R2_FALLBACK_MAX = 20;
const AVATAR_V = /^[0-9a-f]{8}$/;
const PUBLIC_ID = /^[0-9A-Za-z]{10}$/;

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function unesc(s) {
    return String(s || '').replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" }[e]));
}
function metaContent(html, attr, name) {
    const re = new RegExp(`<meta\\s+${attr}="${name}"\\s+content="([^"]*)"`, 'gi');
    return [...html.matchAll(re)].map((m) => unesc(m[1]));
}

// 記事の index.html (端末の生成器が作った物) から札の中身を読む。読めない時は題だけ publicId。
function rowFromArticleHtml(publicId, html) {
    const h = String(html || '');
    const title = metaContent(h, 'property', 'og:title')[0] || unesc(((h.match(/<title>([^<]*)<\/title>/i) || [])[1] || '').trim()) || publicId;
    const description = metaContent(h, 'name', 'description')[0] || '';
    const tags = metaContent(h, 'property', 'article:tag').map((t) => t.replace(/,/g, ' ').trim()).filter(Boolean).join(',');
    const pt = Date.parse(metaContent(h, 'property', 'article:published_time')[0] || '');
    const cover = metaContent(h, 'property', 'og:image')[0] || '';
    return { public_id: publicId, title, description, tags, cover_url: cover, published_at: Number.isFinite(pt) ? pt : 0, modified_at: 0 };
}

// D1 profiles の行と公開中の記事を集める。返すのは { profile, articles } か null (＝今の道＝端末の index.html を配る)。
// 門は #959 (author-part.js servedArticlePart) と同じ: profiles の行が在り texts_at > 0 (自己紹介・リンクがハブに届いた人) の時だけ。
// どの記事を出すかは R2 が決める (D1 の status・article_pub は重ねない)。札の中身は D1 sites の行、行の無い記事だけ R2 の記事 HTML。
// 記事が0本でも null にせず { articles: [] } を返す (0本の扱いは配信側が決める)。
// noTexts: true＝門を通さない形 (端末の index.html が R2 に無い人のトップ・イシュー#973)。行が在れば名前・アイコン・非表示だけ使い、
// texts_at=0 の自己紹介・リンクは出さない (#959・#963 の門の意味は変えない)。行が無ければ名前は空＝描く側が URL の名前と頭文字を出す。
export async function buildUserPageData(env, { uid, siteId, username, noTexts = false } = {}) {
    if (!env || !env.DB || typeof env.DB.prepare !== 'function' || !env.BUCKET || !uid || !siteId) return null;
    const row = await env.DB.prepare(
        `SELECT display_name, avatar_v, status, bio, links, texts_at, updated_at FROM profiles WHERE uid = ?1`
    ).bind(uid).first();
    const texts = !!row && Number(row.texts_at) > 0;
    if (!texts && !noTexts) return null;
    let links = [];
    if (texts) {
        try { links = normalizeLinks(JSON.parse(String(row.links || '[]'))).links; } catch (_) { links = []; }
    }
    const profile = {
        name: row ? String(row.display_name || '').trim() : '',
        avatarV: row && AVATAR_V.test(String(row.avatar_v || '')) ? row.avatar_v : '',
        hidden: !!row && row.status === 'hidden',
        bio: texts ? String(normalizeBio(typeof row.bio === 'string' ? row.bio : '') || '') : '',
        links,
        updatedAt: row ? Number(row.updated_at) || 0 : 0
    };
    const ids =(await listPublishedArticleIds(env.BUCKET, siteId)).filter((id) => PUBLIC_ID.test(id));
    if (!ids.length) return { profile, articles: [] };
    const rs = await env.DB.prepare(
        `SELECT public_id, title, description, cover_url, tags, published_at, modified_at FROM sites WHERE uid = ?1 AND public_id != ''`
    ).bind(uid).all();
    const byId = new Map(((rs && rs.results) || []).map((r) => [r.public_id, r]));
    const articles = [];
    const missing = [];
    for (const id of ids) {
        const r = byId.get(id);
        if (r) articles.push({ ...r });
        else missing.push(id);
    }
    if (missing.length > USER_PAGE_R2_FALLBACK_MAX) {
        console.warn(`[user-page] D1 に行の無い記事が ${missing.length} 本・${USER_PAGE_R2_FALLBACK_MAX} 本を超えた分は出さない (siteId=${siteId})`);
    }
    const read = await Promise.all(missing.slice(0, USER_PAGE_R2_FALLBACK_MAX).map(async (id) => {
        try {
            const obj = await env.BUCKET.get(`sites/${siteId}/${id}/index.html`);
            return obj ? rowFromArticleHtml(id, await obj.text()) : null;
        } catch (e) {
            console.warn('[user-page] 記事の HTML を読めない:', id, e && e.message);
            return null;
        }
    }));
    for (const r of read) if (r) articles.push(r);
    return { profile, articles };
}

// 配る時の ETag (イシュー#963 step3): "u<profiles.updated_at>-<短い hash>"。hash は記事の publicId・published_at・modified_at と、
// 組んだ HTML そのもの (題・説明・タグ・絵・非表示・ページの形の変更も拾う) から作る (FNV-1a 32bit・16進)。
export function userPageEtag({ profile, articles = [] } = {}, html = '') {
    const keys = sortUserArticles(articles).map((a) => `${a.public_id}:${Number(a.published_at) || 0}:${Number(a.modified_at) || 0}`).join(',');
    const src = `${keys}\n${html}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < src.length; i++) {
        h ^= src.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `"u${Number(profile && profile.updatedAt) || 0}-${h.toString(16).padStart(8, '0')}"`;
}

// 公開日の字 (日本の時刻): 2026年12月14日
export function jstDateText(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n + 9 * 3600 * 1000);
    return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

// 新しい順 (published_at → modified_at → publicId)
export function sortUserArticles(list) {
    return (list || []).slice().sort((a, b) => (Number(b.published_at) || 0) - (Number(a.published_at) || 0)
        || (Number(b.modified_at) || 0) - (Number(a.modified_at) || 0)
        || String(a.public_id).localeCompare(String(b.public_id)));
}

// 札の絵: 自分の記事の og.png の URL ならそのまま、他の形なら ./<publicId>/og.png、無ければ絵なし
function coverOf(username, publicId, coverUrl) {
    const c = String(coverUrl || '');
    if (!c) return '';
    const own = `${PUBLIC_ORIGIN}/${username}/${publicId}/og.png`;
    if (c === own || c.startsWith(`${own}?`)) return c;
    return `./${publicId}/og.png`;
}

export const USER_PAGE_HIDDEN_BADGE = '運営が非表示';
export const USER_PAGE_HIDDEN_TEXT = '運営がこのプロフィールを非表示にしています。';
export const USER_PAGE_REPORT_TEXT = 'このページを通報';

const USER_PAGE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; background: var(--hub-bg); color: var(--hub-fg); font-size: 16px; line-height: 1.7; }
  .up-band { padding: 8px 0 24px; }
  .up-head { display: flex; align-items: center; gap: 12px; }
  .up-av { flex: none; width: 56px; height: 56px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 700; color: #fff; object-fit: cover; border: 1px solid var(--hub-line); background: var(--hub-soft); }
  .up-c0 { background: #6b8f71; } .up-c1 { background: #8a6d9e; } .up-c2 { background: #b07a4f; } .up-c3 { background: #4f7fa8; } .up-c4 { background: #a8574f; } .up-c5 { background: #6f7a86; }
  .up-name { font-family: var(--hub-serif); font-size: 24px; font-weight: 700; line-height: 1.4; margin: 0; overflow-wrap: anywhere; }
  .up-bio { margin: 8px 0 0; white-space: pre-line; overflow-wrap: anywhere; }
  .up-links { list-style: none; padding: 0; margin: 8px 0 0; display: flex; flex-direction: column; }
  .up-links a { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--hub-accent); text-decoration: none; overflow-wrap: anywhere; }
  .up-links a:hover { text-decoration: underline; }
  .up-kind { font-weight: 600; color: var(--hub-fg); }
  .up-badge { display: inline-block; margin: 8px 0 0; padding: 0 10px; border: 1px solid var(--hub-line); border-radius: 12px; font-size: 13px; font-weight: 600; color: var(--hub-sub); background: var(--hub-soft); }
  .up-hidden-text { margin: 8px 0 0; color: var(--hub-sub); font-size: 14px; }
  h2.up-count { font-size: 14px; font-weight: 700; color: var(--hub-sub); margin: 0 0 8px; letter-spacing: .04em; }
  h2#liked { margin-top: 24px; }
  .up-more a { display: inline-flex; align-items: center; min-height: 44px; color: var(--hub-accent); }
  ${TOP_CARD_CSS}
  .date { margin: 0; font-size: 13px; color: var(--hub-sub); }
  .site-footer { margin-top: 48px; padding-top: 8px; border-top: 1px solid var(--hub-line); font-size: 14px; color: var(--hub-sub); display: flex; flex-wrap: wrap; gap: 0 24px; }
  .site-footer a { color: var(--hub-sub); min-height: 44px; display: inline-flex; align-items: center; text-decoration: none; }
  .site-footer a:hover { text-decoration: underline; }
  @media (min-width: 900px) {
    ${TOP_CARD_WIDE_CSS}
    .up-head { gap: 16px; }
    .up-av { width: 64px; height: 64px; font-size: 26px; }
    .up-name { font-size: 28px; }
  }`;

// 利用者のページの HTML (純関数)。articles は buildUserPageData の物 (並べ替え前でよい)。
// 運営が非表示 (profile.hidden): アイコン・名前・自己紹介・リンクを出さず、名前の所は URL の名前・札と文を出す。記事の札は出す。
// login は hubLoginConf(env) の戻り値 (頭のログインの入口・/top と同じ部品・イシュー#1005)。null なら頭に入口を出さない
export function renderUserPage({ username, origin = PUBLIC_ORIGIN, profile, articles = [], liked = null, login = null } = {}) {
    const p = profile || {};
    const hidden = !!p.hidden;
    const name = hidden ? String(username) : (p.name || String(username));
    const list = sortUserArticles(articles);
    const pageUrl = `${PUBLIC_ORIGIN}/${username}/`;
    const canonical = `${String(origin).replace(/\/$/, '')}/${encodeURIComponent(username)}/`;
    const title = `${name} の本棚`;
    // meta author＝表示名 (今の道の一覧と揃える・#973 step5)。非表示・名前が空の時は出さない
    const authorName = !hidden && p.name ? String(p.name) : '';
    const authorMeta = authorName ? `\n<meta name="author" content="${esc(authorName)}">` : '';
    const icon = hidden ? ''
        : p.avatarV ? `<img class="up-av" src="./avatar-${esc(p.avatarV)}.png" alt="" width="64" height="64">`
            : `<span class="up-av up-c${colorIndexOf(name)}" aria-hidden="true">${esc(initialOf(name))}</span>`;
    const bio = !hidden && p.bio ? `<p class="up-bio">${esc(p.bio)}</p>` : '';
    const links = !hidden && Array.isArray(p.links) && p.links.length
        ? `<ul class="up-links">${p.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="nofollow ugc noopener noreferrer"><span class="up-kind">${esc(l.name)}</span> ${esc(l.label)}</a></li>`).join('')}</ul>`
        : '';
    const hiddenHtml = hidden ? `<p class="up-badge">${USER_PAGE_HIDDEN_BADGE}</p><p class="up-hidden-text">${USER_PAGE_HIDDEN_TEXT}</p>` : '';
    // 並び (927 のモック): アイコンと名前を1行・その下に札と文・自己紹介・リンク (左の端は見出し・札と同じ)
    const band = `<section class="up-band" aria-label="プロフィール">
<div class="up-head">${icon}<h1 class="up-name">${esc(name)}</h1></div>${hiddenHtml}${bio}${links}
</section>`;
    const cards = list.map((a) => cardHtml({
        url: `./${a.public_id}/`,
        title: a.title || a.public_id,
        description: a.description || '',
        tags: a.tags || '',
        cover_url: coverOf(username, a.public_id, a.cover_url)
    }, { author: false, dateText: jstDateText(a.published_at) })).join('\n');
    const reportHref = `/report?target=${encodeURIComponent(pageUrl)}`;
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description: PROVISIONAL_DESCRIPTION,
        url: canonical,
        mainEntity: {
            '@type': 'ItemList',
            itemListElement: list.map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: `${canonical}${a.public_id}/`, name: a.title || a.public_id }))
        }
    };
    // 頭のログインの入口とアイコンのメニューは /top と同じ部品 (hubLoginLead・HUB_LOGIN_CSS・/top.js)。CSP は hubBuiltPageCsp (イシュー#1005)
    const loginLead = hubLoginLead(login);
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(PROVISIONAL_DESCRIPTION)}">${authorMeta}
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(PROVISIONAL_DESCRIPTION)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${HUB_BRAND}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${OG_IMAGE_URL}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${HUB_BRAND}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(PROVISIONAL_DESCRIPTION)}">
<meta name="twitter:image" content="${OG_IMAGE_URL}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
  ${HUB_ENTRY_CSS}${USER_PAGE_CSS}${HUB_APP_ENTRY_CSS}${loginLead ? HUB_LOGIN_CSS : ''}
</style>
${loginLead ? `<script src="/top.js?v=${TOP_SCRIPT_VERSION}" defer></script>` : ''}
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE, lead: loginLead })}
<main class="hub-main">
${band}
<h2 class="up-count">記事 ${list.length}本</h2>
${list.length ? `<ul class="list">\n${cards}\n</ul>` : ''}
${hubAppEntryHtml()}
${likedSectionHtml(liked)}
<footer class="site-footer">${FOOTER_LINKS.map(([t, h]) => `<a href="${esc(h)}">${esc(t)}</a>`).join('')}<a href="${esc(reportHref)}">${USER_PAGE_REPORT_TEXT}</a><span>お問い合わせ: <a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a></span></footer>
</main>
</body>
</html>`;
}

// 「スキした記事」の欄 (イシュー#979・問2 A)。記事の下に縦に積む (0本の人はプロフィールの下＝「記事 0本」の下)。
// liked＝likedArticlesOf の戻り値 ({articles, next, total, cursor})。null (名前を出せない人) の時は欄ごと出さない。script 無し。
export const USER_PAGE_LIKED_TITLE = 'スキした記事';
export function likedSectionHtml(liked) {
    if (!liked || !Array.isArray(liked.articles)) return '';
    const total = Number(liked.total) || 0;
    const cards = liked.articles.map((a) => cardHtml({
        url: a.url,
        title: a.title || a.public_id,
        description: a.description || '',
        tags: a.tags || '',
        cover_url: a.cover_url || ''
    }, { author: false, dateText: jstDateText(a.published_at) })).join('\n');
    const more = liked.next ? `<p class="up-more"><a href="?likes=${encodeURIComponent(liked.next)}#liked">もっと見る</a></p>` : '';
    const empty = !liked.articles.length ? `<p class="up-hidden-text">スキした記事はまだありません。</p>` : '';
    return `<h2 class="up-count" id="liked">${USER_PAGE_LIKED_TITLE} ${total}本</h2>
${liked.articles.length ? `<ul class="list">\n${cards}\n</ul>` : empty}${more}`;
}

// ===== 名前を出す判定 (イシュー#979・K2) =====
// 「その人のページが開く」の rec の所。配信 (bookshelf-cdn.js) も同じ関数で分ける＝判定の正はここ1か所。
// 'missing' (名前が無い)・'tombstone' (退会)・'moved' (改名前の名前)・'nosite' (siteId が無い)・'ok'。
export function userPageRecState(rec) {
    if (!rec) return 'missing';
    if (rec.tombstone) return 'tombstone';
    if (rec.movedTo) return 'moved';
    if (!rec.siteId) return 'nosite';
    return 'ok';
}

// 運営の停止 (report:<siteId>.status === 'suspended')。配信は停止のページを返す。
export async function isSiteSuspended(env, siteId) {
    if (!env || !env.KV || !siteId) return false;
    const r = await env.KV.get(`report:${siteId}`, 'json');
    return !!(r && r.status === 'suspended');
}

// 名前 <username> の利用者のページが開くか (記事0本でも開く・イシュー#973)。開くなら KV の rec、開かないなら null。
// 配信と同じ: rec が ok・停止でない・組むための D1 と uid が在る。
export async function openUserPageRec(env, username) {
    if (!env || !env.KV || !username) return null;
    const rec = await env.KV.get(`uname:${username}`, 'json');
    if (userPageRecState(rec) !== 'ok' || !rec.uid || !env.DB) return null;
    if (await isSiteSuspended(env, rec.siteId)) return null;
    return rec;
}

// uid の並び → Map(uid → { name, url, avatar })。名前を出せない人 (URL の名前が無い・ページが開かない・
// 一覧に出さない印 unlisted・運営の非表示・停止・退会・改名の途中) は Map に入れない＝数だけで数える。uid は外へ出さない。
export async function publicPeopleOf(env, uids = []) {
    const out = new Map();
    const list = [...new Set(uids.filter((u) => typeof u === 'string' && u))];
    if (!list.length || !env || !env.KV || !env.DB) return out;
    const recs = await Promise.all(list.map(async (uid) => {
        const u = await env.KV.get(`uid:${uid}`, 'json');
        const username = u && typeof u.username === 'string' ? u.username : '';
        if (!username) return null;
        const rec = await openUserPageRec(env, username);
        if (!rec || rec.uid !== uid || rec.unlisted === true) return null;
        return { uid, username };
    }));
    const ok = recs.filter(Boolean);
    if (!ok.length) return out;
    const ph = ok.map((_, i) => `?${i + 1}`).join(',');
    const rs = await env.DB.prepare(`SELECT uid, display_name, avatar_v, status FROM profiles WHERE uid IN (${ph})`)
        .bind(...ok.map((r) => r.uid)).all();
    const rows = new Map(((rs && rs.results) || []).map((r) => [r.uid, r]));
    for (const { uid, username } of ok) {
        const row = rows.get(uid);
        if (row && row.status === 'hidden') continue;
        const v = row && AVATAR_V.test(String(row.avatar_v || '')) ? row.avatar_v : '';
        out.set(uid, {
            name: (row && String(row.display_name || '').trim()) || username,
            url: `${PUBLIC_ORIGIN}/${username}/`,
            avatar: v ? `${PUBLIC_ORIGIN}/${username}/avatar-${v}.png` : null
        });
    }
    return out;
}

// uid 1人分 (無ければ null＝数だけ)。
export async function publicPersonOf(env, uid) {
    return (await publicPeopleOf(env, [uid])).get(uid) || null;
}

// その人がスキした公開中の記事 (新しい順・20本ずつ・続きは next を cursor に渡す)。
// stars は idx_stars_uid で引き、記事の行は #954 と同じ結び方 (target_id の '/' の後ろ＝sites.public_id)・公開中は liveArticleCond。
export const LIKED_PAGE_SIZE = 20;
export async function likedArticlesOf(env, uid, { cursor = '' } = {}) {
    if (!env || !env.DB || !uid) return { articles: [], next: null };
    const off = /^\d{1,6}$/.test(String(cursor || '')) ? Number(cursor) : 0;
    const rs = await env.DB.prepare(`SELECT s.url, s.public_id, s.title, s.description, s.cover_url, s.tags, s.published_at, s.modified_at,
            p.display_name AS author, st.created_at AS liked_at
        FROM stars st
        JOIN sites s ON s.public_id != '' AND s.public_id = substr(st.target_id, instr(st.target_id, '/') + 1) AND ${liveArticleCond('s')}
        LEFT JOIN profiles p ON p.uid = s.uid AND p.status = 'active'
        WHERE st.uid = ?1 AND st.target_type = 'article' AND instr(st.target_id, '/') > 0
        ORDER BY st.created_at DESC, s.public_id LIMIT ?2 OFFSET ?3`).bind(uid, LIKED_PAGE_SIZE + 1, off).all();
    const rows = (rs && rs.results) || [];
    const more = rows.length > LIKED_PAGE_SIZE;
    const cnt = await env.DB.prepare(`SELECT COUNT(*) AS n FROM stars st
        JOIN sites s ON s.public_id != '' AND s.public_id = substr(st.target_id, instr(st.target_id, '/') + 1) AND ${liveArticleCond('s')}
        WHERE st.uid = ?1 AND st.target_type = 'article' AND instr(st.target_id, '/') > 0`).bind(uid).first();
    return { articles: rows.slice(0, LIKED_PAGE_SIZE), next: more ? String(off + LIKED_PAGE_SIZE) : null, total: Number(cnt && cnt.n) || 0 };
}
