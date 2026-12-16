// /top (全ユーザー横断の公開記事一覧) の SSR HTML。bookshelf-cdn.js から呼ばれる (S7・イシュー#269)。
// community-sites-query.js の cursor ページング・タグ横断検索をそのまま使う (hub の GET /community/sites
// と同じクエリロジック)。D1 は bookshelf-cdn.js 側にも read-only で bind する (wrangler.bookshelf.toml)。
// status='active' AND hidden=0 のみを対象にするため、通報で隠した記事 (hidden/quarantined) は出ない。

import { queryActiveSitesPage, encodeSitesCursor, queryPopularTags, normalizeSearchQuery } from './community-sites-query.js';
import { OPERATOR_EMAIL } from './suspended-page.js';
import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml } from './hub-chrome.js';
import { renderTopPageV1 } from './top-page-v1.js';

// 全ページ共通のブランドOGP画像 (T11・イシュー#335決裁B案)。GitHub Pages配信の
// js/publish-article-generator.js `SHARED_OG_IMAGE` と同一アセット・同一URLを指す
// (cf-worker からは別ファイルのため定数を共有できず、ここは値を直書きで同期する)。
// ?v= は画像を差し替えるたびに上げる (2026-10-24: キャッチ文言・バッジを外しロゴのみに変更)。
export const OG_IMAGE_URL = 'https://asayake.org/bookshelf/icons/og-image.png?v=2026102402';

// 仮の説明文 (T11・イシュー#335・2026-10-24 ②判断)。ハヘロ決裁「共有画像のデザインは概ね良いが文言に
// 課題あり。コンセプトを明確にして宣伝用記事作成などをしながら文言を固める」を受け、固まるまでは
// 宣伝調を避け機能だけを並べた仮の文言に統一する。js/publish-article-generator.js の
// PublishArticleGenerator.PROVISIONAL_DESCRIPTION と同文＝差し替え時は両方を直す。
const PROVISIONAL_DESCRIPTION = 'Kindle の蔵書を本棚ごとに整理し、メモや評価を付けて、読書記録を公開できるアプリ。';

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 札の書き手 (イシュー#808・02_設計 F-4)。利用者の頁の URL は記事の URL から作る
// (https://bookshelf.asayake.org/<名前>/<publicId>/ の形の時だけ)。形が違う行 (古い hub の /public/…) は出さない。
// 名前は profiles の display_name (隠した人・行の無い人は空) → 無ければ URL の名前。uid は HTML に出さない。
// アイコンは avatar_v が16進8桁の時だけ <利用者の頁>avatar-<v>.png。無ければ頭文字と色 (①では常にこちら)。
const ARTICLE_URL_RE = /^https:\/\/bookshelf\.asayake\.org\/([a-z0-9-]{3,30})\/[0-9A-Za-z]{10}\/$/;
function authorOf(s) {
    const m = String(s.url || '').match(ARTICLE_URL_RE);
    if (!m) return null;
    const page = `https://bookshelf.asayake.org/${m[1]}/`;
    const name = String(s.author_name || '').trim() || m[1];
    const avatar = /^[0-9a-f]{8}$/.test(String(s.author_avatar || '')) ? `${page}avatar-${s.author_avatar}.png` : '';
    return { page, name, avatar };
}
function colorIndex(name) {
    let h = 0;
    for (const c of String(name || '')) h = (h * 31 + c.codePointAt(0)) >>> 0;
    return h % 6;
}
function authorHtml(a) {
    if (!a) return '';
    const icon = a.avatar
        ? `<img class="av" src="${escapeHtml(a.avatar)}" alt="" width="24" height="24" loading="lazy">`
        : `<span class="av av-c${colorIndex(a.name)}" aria-hidden="true">${escapeHtml(Array.from(a.name)[0].toUpperCase())}</span>`;
    return `<p class="author"><a href="${escapeHtml(a.page)}">${icon}<span class="author-name">${escapeHtml(a.name)}</span></a></p>`;
}

function cardHtml(s) {
    const title = escapeHtml(s.title);
    const desc = String(s.description || '').trim();
    const tags = s.tags ? String(s.tags).split(',').filter(Boolean) : [];
    const tagLinks = tags.map((t) => `<a class="tag" href="/top?tag=${encodeURIComponent(t)}">#${escapeHtml(t)}</a>`).join(' ');
    // 表紙は札の上辺いっぱい・1200:630 の箱で切らない (P04)。無い札にも同じ大きさの面 (P07)。
    const cover = s.cover_url
        ? `<img class="cover" src="${escapeHtml(s.cover_url)}" alt="" loading="lazy" width="1200" height="630">`
        : '<div class="cover-none" aria-hidden="true">表紙なし</div>';
    // 絵を押しても記事へ移る (イシュー#912)。行き先は題のリンクと同じ。Tab と読み上げは題のリンクだけ
    // (絵は飾りで題が同じ札に在る) ＝絵のリンクは tabindex=-1・aria-hidden。札全体を1つのリンクにはしない
    // (札の中に書いた人・タグのリンクが在り、a を入れ子にできない)。
    const href = escapeHtml(s.url);
    return `<li class="card">
  <a class="cover-link" href="${href}" tabindex="-1" aria-hidden="true">${cover}</a>
  <div class="card-body">
  <h2><a href="${href}">${title}</a></h2>
  ${authorHtml(authorOf(s))}
  ${desc ? `<p class="desc">${escapeHtml(desc)}</p>` : ''}
  ${tagLinks ? `<p class="tags">${tagLinks}</p>` : ''}
  </div>
</li>`;
}

// ---- 入口の形 (イシュー#913・ハヘロ決裁 2026-12-14 案J) ----
// 文言とバナーの一覧はここだけにまとめる (仮の文言・#344 で決まったら差し替える。管理画面での編集はしない)。
// バナー1枚 = 題・説明・行き先・色・絵 (img: 描いた絵の URL と幅高さ。無い間は題を大きく載せた仮の板を HTML で描く)・
// 色は地 (color) と字 (fg)・ページの色 (墨・濃い緑・生成り) に合わせる。出す期間 (from/until: 'YYYY-MM-DD'・UTC の日付で比べる・省略は無期限)。公式イベントは中身ができるまで載せない。
export const TOP_BANNERS = Object.freeze([
    { id: 'about', title: 'アプリの使い方', text: 'AsayakeBookshelf でできること・始め方', href: '/about', color: '#0b5c47', fg: '#ffffff' },
    { id: 'writing', title: '記事の書き方', text: '本棚と本を並べて、記事にするまで', href: '/about/writing', color: '#efece4', fg: '#1c1c1a' },
    { id: 'hahero', title: 'hahero のホームページ', text: 'このアプリを作っている人のサイト', href: 'https://asayake.org/', color: '#1c1c1a', fg: '#ffffff' }
]);
// 自動で次へ送る間隔 (仮の値)。マウスを乗せている間・中にフォーカスがある間・タブが裏の間・動きを減らす設定の時は送らない。
export const BANNER_INTERVAL_MS = 6000;
// /top だけの CSP (動く script は自前の /top.js だけ。JSON-LD はデータなので走らない)。
export const TOP_CSP = "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";

function activeBanners(now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    return TOP_BANNERS.filter((b) => (!b.from || b.from <= day) && (!b.until || day <= b.until));
}
function bannerHtml(list) {
    if (!list.length) return '';
    const slides = list.map((b, i) => {
        const art = b.img
            ? `<img class="banner-img" src="${escapeHtml(b.img.src)}" width="${b.img.width}" height="${b.img.height}" alt="${escapeHtml(b.title)}"${i ? ' loading="lazy"' : ''}>`
            : `<span class="banner-art" style="background:${escapeHtml(b.color)};color:${escapeHtml(b.fg || '#ffffff')}"><span class="banner-title">${escapeHtml(b.title)}</span><span class="banner-text">${escapeHtml(b.text)}</span></span>`;
        return `<a class="banner-slide" href="${escapeHtml(b.href)}" aria-label="${escapeHtml(`${b.title}（${i + 1}/${list.length}）`)}">${art}</a>`;
    }).join('');
    const dots = list.map(() => '<span></span>').join('');
    return `<section class="banner" aria-roledescription="carousel" aria-label="案内">
<div class="banner-track">${slides}</div>
<button type="button" class="banner-prev" aria-label="前へ" hidden>‹</button>
<button type="button" class="banner-next" aria-label="次へ" hidden>›</button>
<div class="banner-dots" aria-hidden="true" hidden>${dots}</div>
</section>`;
}

// /top.js (bookshelf-cdn が配る)。script が動かない時も、バナーは横に送れる (scroll-snap)。
export const TOP_SCRIPT = `(function () {
  var b = document.querySelector('.banner'); if (!b) return;
  var t = b.querySelector('.banner-track'), n = t.children.length; if (n < 2) return;
  var prev = b.querySelector('.banner-prev'), next = b.querySelector('.banner-next'), dots = b.querySelector('.banner-dots');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hover = false, focus = false;
  b.classList.add('js'); prev.hidden = next.hidden = dots.hidden = false;
  function cur() { return Math.round(t.scrollLeft / Math.max(1, t.clientWidth)); }
  function go(i) { i = (i + n) % n; t.scrollTo({ left: i * t.clientWidth, behavior: reduce ? 'auto' : 'smooth' }); }
  function mark() { var c = cur(); for (var k = 0; k < dots.children.length; k++) dots.children[k].className = k === c ? 'on' : ''; }
  prev.addEventListener('click', function () { go(cur() - 1); });
  next.addEventListener('click', function () { go(cur() + 1); });
  t.addEventListener('scroll', mark, { passive: true });
  b.addEventListener('mouseenter', function () { hover = true; });
  b.addEventListener('mouseleave', function () { hover = false; });
  b.addEventListener('focusin', function () { focus = true; });
  b.addEventListener('focusout', function (e) { focus = b.contains(e.relatedTarget); });
  mark();
  if (!reduce) setInterval(function () { if (hover || focus || document.hidden) return; go(cur() + 1); }, ${BANNER_INTERVAL_MS});
})();
`;

const FOOTER_LINKS = Object.freeze([
    ['このサイトについて', '/about'],
    ['利用規約', 'https://asayake.org/bookshelf/legal/terms.html'],
    ['プライバシーポリシー', 'https://asayake.org/bookshelf/legal/privacy.html']
]);

// GET /top・/top?tag=<tag>・/top?q=<語>・/top?cursor=<opaque>。env.DB 未設定 (ローカル検証・移行直後) でも
// 真っ白な500にせず、0件のページとして返す。q (イシュー#808) はタグ名の部分一致 (30字)・tag と両方ある時は tag を取る。
// profiles 表 (migrations/0005) が無い D1 でも落とさない: 書き手なしで引き直す。
export async function renderTopPage(env, url) {
    // 前の形へ戻す切り替え (イシュー#913・21_UIUX方針)。既定は新しい形
    if (env && env.TOP_LOOK === 'v1') return renderTopPageV1(env, url);
    const tag = (url.searchParams.get('tag') || '').trim().slice(0, 50);
    const q = tag ? '' : normalizeSearchQuery(url.searchParams.get('q'));
    const cursor = url.searchParams.get('cursor');
    // 並び順 (イシュー#954): ?sort=likes だけがスキが多い順。他の値は新着
    const sort = url.searchParams.get('sort') === 'likes' ? 'likes' : 'new';
    let rows = [], hasMore = false, popular = [];
    if (env.DB && typeof env.DB.prepare === 'function') {
        const args = { tag, q, cursor, limit: url.searchParams.get('limit'), order: sort };
        let page;
        try { page = await queryActiveSitesPage(env, { ...args, withAuthor: true }); }
        catch (e) { console.warn('[top] 書き手つきの問い合わせが失敗 (profiles 未適用?)・書き手なしで引き直す:', e && e.message); page = await queryActiveSitesPage(env, args); }
        rows = page.rows;
        hasMore = page.hasMore;
        try { popular = await queryPopularTags(env, 20); } catch (_) { popular = []; }
    }
    const nextCursor = hasMore && rows.length ? encodeSitesCursor(rows[rows.length - 1], sort) : null;
    const heading = tag ? `「#${escapeHtml(tag)}」の記事` : q ? `「${escapeHtml(q)}」を含むタグの記事` : sort === 'likes' ? 'スキが多い記事' : '新着の記事';
    const items = rows.map(cardHtml).join('\n');
    const tagQS = tag ? `tag=${encodeURIComponent(tag)}&` : q ? `q=${encodeURIComponent(q)}&` : '';
    const sortQS = sort === 'likes' ? 'sort=likes&' : '';
    const nextLink = nextCursor
        ? `<a class="next" href="/top?${tagQS}${sortQS}cursor=${encodeURIComponent(nextCursor)}">次へ →</a>`
        : '';
    // 並び順の行 (イシュー#954)。tag・q を保ち cursor を落とす。末尾の #top-list で押した後も一覧の見出しへ着く
    const sortHref = (o) => {
        const qs = (tagQS + (o === 'likes' ? 'sort=likes&' : '')).replace(/&$/, '');
        return `/top${qs ? `?${qs}` : ''}#top-list`;
    };
    const sortRow = `<nav class="sort-row" aria-label="並び順">${[['new', '新着'], ['likes', 'スキが多い順']]
        .map(([o, t]) => `<a href="${escapeHtml(sortHref(o))}"${o === sort ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`;
    const clearTag = (tag || q) ? `<a class="clear-tag" href="/top">すべての記事に戻る</a>` : '';
    const description = tag
        ? `「#${tag}」タグの公開記事一覧です。`
        : q ? `「${q}」を含むタグの公開記事一覧です。` : PROVISIONAL_DESCRIPTION;
    const canonicalQS = (tagQS + sortQS).replace(/&$/, '');
    const canonical = `${url.origin}/top${canonicalQS ? `?${canonicalQS}` : ''}`;
    // 検索欄 (イシュー#808・GET の form・スクリプトなし)。値は全部エスケープする。
    const searchForm = `<form class="search" method="get" action="/top" role="search">
<label class="search-label" for="top-q">タグで探す</label>
<div class="search-row"><input id="top-q" type="search" name="q" maxlength="30" value="${escapeHtml(q)}" placeholder="例: SF" autocomplete="off"><button type="submit">検索</button></div>
${sort === 'likes' ? '<input type="hidden" name="sort" value="likes">\n' : ''}</form>`;
    const popularHtml = popular.length
        ? `<nav class="popular" aria-label="よく使われているタグ"><p class="popular-title">よく使われているタグ</p><p class="tags">${popular.map(p => `<a class="tag" href="/top?tag=${encodeURIComponent(p.tag)}">#${escapeHtml(p.tag)}</a>`).join(' ')}</p></nav>`
        : '';
    const emptyText = tag ? `「#${escapeHtml(tag)}」の付いた記事はありません。`
        : q ? `「${escapeHtml(q)}」を含むタグの付いた記事はありません。` : 'まだ公開された記事がありません。';
    // バナーは絞り込み無しの1ページ目だけ。script もバナーが在る時だけ読む
    const bannerBlock = (tag || q || cursor) ? '' : bannerHtml(activeBanners());
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: heading,
        description,
        url: canonical,
        mainEntity: {
            '@type': 'ItemList',
            itemListElement: rows.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: s.url, name: s.title }))
        }
    };
    const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${heading} | bookshelf.asayake.org</title>
<meta name="description" content="${escapeHtml(description)}">
${(q || sort === 'likes') ? '<meta name="robots" content="noindex">' : ''}
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:title" content="${escapeHtml(heading)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="AsayakeBookshelf">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta property="og:image" content="${OG_IMAGE_URL}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="AsayakeBookshelf">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(heading)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${OG_IMAGE_URL}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
  ${HUB_ENTRY_CSS}
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; background: var(--hub-bg); color: var(--hub-fg); font-size: 16px; line-height: 1.7; }
  h1 { font-size: 14px; font-weight: 700; color: var(--hub-sub); margin: 0 0 8px; letter-spacing: .04em; }
  .list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--hub-line); }
  .card { display: grid; grid-template-columns: minmax(0, 1fr) 104px; column-gap: 16px; align-items: start; padding: 12px 0 8px; border-bottom: 1px solid var(--hub-line); }
  .card-body { grid-column: 1; grid-row: 1; min-width: 0; }
  /* 枠は絵そのものに付ける＝絵のリンク (#912) の有無で絵の位置と大きさが変わらない */
  .card > .cover-link, .card > .cover { grid-column: 2; grid-row: 1; margin-top: 8px; }
  .card .cover-link { display: block; color: inherit; text-decoration: none; }
  .card .cover-link:has(> .cover-none) { display: none; }
  .card .cover { display: block; width: 100%; height: auto; aspect-ratio: 1200 / 630; object-fit: cover; background: var(--hub-soft); border: 1px solid var(--hub-line); border-radius: 6px; }
  .card .cover-none { display: none; }
  .card h2 { font-family: var(--hub-serif); font-size: 18px; font-weight: 700; line-height: 1.5; margin: 0 0 2px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .card h2 a { color: var(--hub-fg); text-decoration: none; }
  .card h2 a:hover { text-decoration: underline; }
  .desc { font-size: 14px; color: var(--hub-sub); margin: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .tags { margin: 0; display: flex; flex-wrap: wrap; gap: 0 12px; font-size: 13px; }
  .tag { display: inline-flex; align-items: center; min-height: 44px; color: var(--hub-accent); text-decoration: none; }
  .tag:hover { text-decoration: underline; }
  .empty { padding: 32px 0; color: var(--hub-sub); }
  .pager { display: flex; justify-content: center; margin-top: 24px; }
  .next { display: inline-flex; align-items: center; min-height: 44px; padding: 0 24px; border: 1px solid var(--hub-fg); border-radius: 22px; color: var(--hub-fg); text-decoration: none; font-size: 14px; font-weight: 600; }
  .clear-tag { display: inline-flex; align-items: center; min-height: 44px; font-size: 14px; color: var(--hub-accent); }
  .search { margin: 0 0 16px; max-width: 560px; }
  .search-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .search-row { display: flex; gap: 8px; }
  .search-row input { flex: 1 1 auto; min-width: 0; min-height: 44px; font-size: 16px; padding: 8px 14px; border: 1px solid #c8c6bf; border-radius: 22px; background: var(--hub-bg); color: var(--hub-fg); }
  .search-row button { flex: 0 0 auto; min-height: 44px; padding: 0 16px; border: 1px solid var(--hub-fg); border-radius: 22px; background: var(--hub-bg); color: var(--hub-fg); font-size: 14px; font-weight: 600; }
  .sort-row { display: flex; gap: 8px; margin: 12px 0 0; }
  .sort-row a { min-height: 36px; display: inline-flex; align-items: center; padding: 0 14px; border: 1px solid #c8c6bf; border-radius: 18px; font-size: 14px; font-weight: 600; color: var(--hub-fg); text-decoration: none; background: var(--hub-bg); }
  .sort-row a[aria-current] { background: var(--hub-fg); border-color: var(--hub-fg); color: #fff; }
  .popular { margin: 24px 0 0; }
  .popular-title { font-size: 14px; font-weight: 700; color: var(--hub-sub); margin: 0; letter-spacing: .04em; }
  .author { margin: 0; font-size: 13px; }
  .author a { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--hub-fg); text-decoration: none; }
  .author a:hover .author-name { text-decoration: underline; }
  .av { width: 24px; height: 24px; border-radius: 50%; flex: 0 0 24px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: var(--hub-sub); background: var(--hub-soft); border: 1px solid var(--hub-line); object-fit: cover; }
  .site-footer { margin-top: 48px; padding-top: 8px; border-top: 1px solid var(--hub-line); font-size: 14px; color: var(--hub-sub); display: flex; flex-wrap: wrap; gap: 0 24px; }
  .site-footer a { color: var(--hub-sub); min-height: 44px; display: inline-flex; align-items: center; text-decoration: none; }
  .site-footer a:hover { text-decoration: underline; }
  .banner { position: relative; margin: 0 0 24px; }
  .banner-track { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; border-radius: 8px; }
  .banner.js .banner-track { scrollbar-width: none; }
  .banner.js .banner-track::-webkit-scrollbar { display: none; }
  .banner-slide { flex: 0 0 100%; scroll-snap-align: start; display: block; text-decoration: none; }
  .banner-art, .banner-img { display: flex; flex-direction: column; justify-content: center; width: 100%; height: auto; aspect-ratio: 3 / 2; padding: 0 60px; }  /* 左右は矢印 (44+8) の分を空ける */
  .banner-img { padding: 0; object-fit: cover; }
  .banner-title { font-family: var(--hub-serif); font-size: 26px; font-weight: 700; line-height: 1.4; }
  .banner-text { font-size: 15px; margin-top: 8px; opacity: .85; }
  .banner-prev, .banner-next { position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border: 0; border-radius: 50%; background: rgba(255,255,255,.6); color: var(--hub-fg); font-size: 28px; line-height: 1; cursor: pointer; }
  .banner-prev { left: 8px; } .banner-next { right: 8px; }
  .banner-prev:hover, .banner-next:hover, .banner-prev:focus-visible, .banner-next:focus-visible { background: rgba(255,255,255,.9); }
  .banner-dots { display: flex; justify-content: center; gap: 8px; margin-top: 8px; }
  .banner-dots span { width: 8px; height: 8px; border-radius: 50%; background: var(--hub-line); }
  .banner-dots span.on { background: var(--hub-fg); }
  @media (min-width: 900px) {
    .banner-art, .banner-img { aspect-ratio: 8 / 3; padding: 0 64px; }
    .banner-title { font-size: 32px; }
    .card { grid-template-columns: minmax(0, 1fr) 184px; column-gap: 32px; padding: 16px 0 12px; }
    .card h2 { font-size: 22px; }
    .desc { font-size: 15px; }
  }
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE })}
<main class="hub-main">
${bannerBlock}
<h1 id="top-list">${heading}</h1>
${searchForm}
${sortRow}
${clearTag}
${rows.length ? `<ul class="list">\n${items}\n</ul>` : `<div class="empty">${emptyText}</div>`}
<div class="pager">${nextLink}</div>
${popularHtml}
<footer class="site-footer">${FOOTER_LINKS.map(([t, h]) => `<a href="${h}">${t}</a>`).join('')}<span>お問い合わせ: <a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a></span></footer>
</main>
${bannerBlock ? '<script src="/top.js" defer></script>\n' : ''}</body>
</html>`;
    return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30', 'Content-Security-Policy': TOP_CSP }
    });
}
