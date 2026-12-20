// 読む場の 404 のページ (イシュー#1009・ハヘロ決裁 2026-12-20 問2「直す」)。前は text/plain の「Not found」だけ。
// 読む場の頭 (サービス名→/top・右に「記事を書く」) と「新着の記事へ」を付ける。status 404・noindex は前と同じ。
// script 無し・D1 も KV も読まない固定の頁 (CSP は serveHeaders の既定＝script を走らせない)。
// 墓標・停止・予約語・名前が無い、の区別は出さない (名前が在ったかを漏らさない＝前と同じ意味)。
import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml, HUB_BRAND } from './hub-chrome.js';
import { noindexHeaders } from './serve-headers.js';

export const NOT_FOUND_TITLE = 'ページが見つかりません';
export const NOT_FOUND_TEXT = 'URL が違うか、記事が非公開になっています。';
export const NOT_FOUND_LINK = Object.freeze({ label: '新着の記事へ ›', href: '/top' });

const NOT_FOUND_CSS = `
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; background: var(--hub-bg); color: var(--hub-fg); font-size: 16px; line-height: 1.7; }
  .nf-title { font-family: var(--hub-serif); font-size: 24px; line-height: 1.4; margin: 0 0 8px; }
  .nf-text { font-size: 16px; margin: 0 0 16px; color: var(--hub-sub); }
  .nf-link { display: inline-flex; align-items: center; min-height: 44px; color: var(--hub-accent); font-size: 16px; font-weight: 600; text-decoration: none; }`;

export function renderNotFoundPage() {
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${NOT_FOUND_TITLE} — ${HUB_BRAND}</title>
<style>
  ${HUB_ENTRY_CSS}${NOT_FOUND_CSS}
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE })}
<main class="hub-main">
<h1 class="nf-title">${NOT_FOUND_TITLE}</h1>
<p class="nf-text">${NOT_FOUND_TEXT}</p>
<a class="nf-link" href="${NOT_FOUND_LINK.href}">${NOT_FOUND_LINK.label}</a>
</main>
</body>
</html>`;
}

// 頁の 404 (HTML)。HEAD は本文なし。ヘッダは前の素の字の 404 と同じ noindexHeaders (Content-Type だけ html)。
export function notFoundPageResponse(method = 'GET') {
    const headers = noindexHeaders('text/html; charset=utf-8');
    return new Response(method === 'HEAD' ? null : renderNotFoundPage(), { status: 404, headers });
}
