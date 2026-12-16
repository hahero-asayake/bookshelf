// /top の前の形 (イシュー#913 step4 の着手時点の top-page.js の写し・以後は直さない)。
// env.TOP_LOOK === 'v1' の時だけ top-page.js の renderTopPage から呼ばれる (戻す時は wrangler.bookshelf.toml の
// [vars] に TOP_LOOK = "v1" を足して出す)。新しい形が本番で確かめられたら、このファイルごと撤去する。
// /top (全ユーザー横断の公開記事一覧) の SSR HTML。bookshelf-cdn.js から呼ばれる (S7・イシュー#269)。
// community-sites-query.js の cursor ページング・タグ横断検索をそのまま使う (hub の GET /community/sites
// と同じクエリロジック)。D1 は bookshelf-cdn.js 側にも read-only で bind する (wrangler.bookshelf.toml)。
// 公開中 (article-pub.js の liveArticleCond・#958) のみを対象にするため、通報で隠した記事 (hidden/quarantined)・非公開・公開待ちは出ない。

import { queryActiveSitesPage, encodeSitesCursor, queryPopularTags, normalizeSearchQuery } from './community-sites-query.js';
import { OPERATOR_EMAIL } from './suspended-page.js';
import { HUB_CHROME_CSS, HUB_ACTION_MAKE, hubHeaderHtml } from './hub-chrome.js';

// 全ページ共通のブランドOGP画像 (T11・イシュー#335決裁B案)。GitHub Pages配信の
// js/publish-article-generator.js `SHARED_OG_IMAGE` と同一アセット・同一URLを指す
// (cf-worker からは別ファイルのため定数を共有できず、ここは値を直書きで同期する)。
// ?v= は画像を差し替えるたびに上げる (2026-10-24: キャッチ文言・バッジを外しロゴのみに変更)。
const OG_IMAGE_URL = 'https://asayake.org/bookshelf/icons/og-image.png?v=2026102402';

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

// GET /top・/top?tag=<tag>・/top?q=<語>・/top?cursor=<opaque>。env.DB 未設定 (ローカル検証・移行直後) でも
// 真っ白な500にせず、0件のページとして返す。q (イシュー#808) はタグ名の部分一致 (30字)・tag と両方ある時は tag を取る。
// profiles 表 (migrations/0005) が無い D1 でも落とさない: 書き手なしで引き直す。
export async function renderTopPageV1(env, url) {
    const tag = (url.searchParams.get('tag') || '').trim().slice(0, 50);
    const q = tag ? '' : normalizeSearchQuery(url.searchParams.get('q'));
    const cursor = url.searchParams.get('cursor');
    let rows = [], hasMore = false, popular = [];
    if (env.DB && typeof env.DB.prepare === 'function') {
        const args = { tag, q, cursor, limit: url.searchParams.get('limit') };
        let page;
        try { page = await queryActiveSitesPage(env, { ...args, withAuthor: true }); }
        catch (e) { console.warn('[top] 書き手つきの問い合わせが失敗 (profiles 未適用?)・書き手なしで引き直す:', e && e.message); page = await queryActiveSitesPage(env, args); }
        rows = page.rows;
        hasMore = page.hasMore;
        try { popular = await queryPopularTags(env, 20); } catch (_) { popular = []; }
    }
    const nextCursor = hasMore && rows.length ? encodeSitesCursor(rows[rows.length - 1]) : null;
    const heading = tag ? `「#${escapeHtml(tag)}」の記事` : q ? `「${escapeHtml(q)}」を含むタグの記事` : '公開された記事';
    const items = rows.map(cardHtml).join('\n');
    const tagQS = tag ? `tag=${encodeURIComponent(tag)}&` : q ? `q=${encodeURIComponent(q)}&` : '';
    const nextLink = nextCursor
        ? `<a class="next" href="/top?${tagQS}cursor=${encodeURIComponent(nextCursor)}">次へ →</a>`
        : '';
    const clearTag = (tag || q) ? `<a class="clear-tag" href="/top">すべての記事に戻る</a>` : '';
    const description = tag
        ? `「#${tag}」タグの公開記事一覧です。`
        : q ? `「${q}」を含むタグの公開記事一覧です。` : PROVISIONAL_DESCRIPTION;
    const canonical = `${url.origin}/top${tag ? `?tag=${encodeURIComponent(tag)}` : q ? `?q=${encodeURIComponent(q)}` : ''}`;
    // 検索欄 (イシュー#808・GET の form・スクリプトなし)。値は全部エスケープする。
    const searchForm = `<form class="search" method="get" action="/top" role="search">
<label class="search-label" for="top-q">タグで探す</label>
<div class="search-row"><input id="top-q" type="search" name="q" maxlength="30" value="${escapeHtml(q)}" placeholder="例: SF" autocomplete="off"><button type="submit">検索</button></div>
</form>`;
    const popularHtml = popular.length
        ? `<nav class="popular" aria-label="よく使われているタグ"><p class="popular-title">よく使われているタグ</p><p class="tags">${popular.map(p => `<a class="tag" href="/top?tag=${encodeURIComponent(p.tag)}">#${escapeHtml(p.tag)}</a>`).join(' ')}</p></nav>`
        : '';
    const emptyText = tag ? `「#${escapeHtml(tag)}」の付いた記事はありません。`
        : q ? `「${escapeHtml(q)}」を含むタグの付いた記事はありません。` : 'まだ公開された記事がありません。';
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
${q ? '<meta name="robots" content="noindex">' : ''}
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
  ${HUB_CHROME_CSS}
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; background: var(--hub-bg); color: var(--hub-fg); font-size: 16px; line-height: 1.7; }
  h1 { font-size: 20px; margin: 0 0 14px; }
  .list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
  .card { background: var(--hub-surface); border: 1px solid var(--hub-line); border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }
  .card .cover, .card .cover-none { display: block; width: 100%; height: auto; aspect-ratio: 1200 / 630; object-fit: contain; background: var(--hub-bg); }
  .card .cover-none { display: flex; align-items: center; justify-content: center; font-size: 14px; color: #666; }
  .card .cover-link { display: block; color: inherit; text-decoration: none; }
  .card-body { padding: 12px 14px 14px; display: flex; flex-direction: column; flex: 1 1 auto; }
  .card h2 { font-size: 16px; margin: 0 0 6px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .card h2 a { color: var(--hub-fg); text-decoration: none; }
  .card h2 a:hover { text-decoration: underline; }
  .desc { font-size: 14px; color: #444; margin: 0 0 8px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .tags { margin: 0; font-size: 13px; }
  .tag { color: var(--hub-accent); text-decoration: none; margin-right: 8px; }
  .tag:hover { text-decoration: underline; }
  .empty { background: var(--hub-surface); border-radius: 10px; padding: 24px; text-align: center; color: #666; }
  .pager { display: flex; justify-content: center; margin-top: 20px; }
  .next { display: inline-block; padding: 10px 18px; background: var(--hub-accent); color: #fff; border-radius: 8px; text-decoration: none; font-size: 15px; }
  .clear-tag { display: inline-block; margin-bottom: 14px; font-size: 14px; color: var(--hub-accent); }
  .search { margin: 0 0 12px; max-width: 560px; }
  .search-label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 4px; }
  .search-row { display: flex; gap: 8px; }
  .search-row input { flex: 1 1 auto; min-width: 0; font-size: 16px; padding: 8px 10px; border: 1px solid #c9c9cf; border-radius: 8px; background: var(--hub-surface); }
  .search-row button { flex: 0 0 auto; font-size: 15px; padding: 8px 16px; border: 0; border-radius: 8px; background: var(--hub-accent); color: #fff; }
  .popular { margin: 0 0 16px; }
  .popular-title { font-size: 13px; color: #555; margin: 0 0 2px; }
  .author { margin: 0 0 8px; font-size: 14px; }
  .author a { display: inline-flex; align-items: center; gap: 6px; color: #333; text-decoration: none; }
  .author a:hover .author-name { text-decoration: underline; }
  .av { width: 24px; height: 24px; border-radius: 50%; flex: 0 0 24px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #fff; object-fit: cover; }
  .av-c0 { background: #3d52ff; } .av-c1 { background: #c23a3a; } .av-c2 { background: #2e7d4f; } .av-c3 { background: #a06800; } .av-c4 { background: #7a3db8; } .av-c5 { background: #2a6f8f; }
  .site-footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--hub-line); font-size: 13px; color: #666; }
  .site-footer a { color: var(--hub-accent); }
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_MAKE })}
<main class="hub-main">
<h1>${heading}</h1>
${searchForm}
${popularHtml}
${clearTag}
${rows.length ? `<ul class="list">\n${items}\n</ul>` : `<div class="empty">${emptyText}</div>`}
<div class="pager">${nextLink}</div>
<footer class="site-footer">お問い合わせ: <a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a></footer>
</main>
</body>
</html>`;
    return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30' }
    });
}
