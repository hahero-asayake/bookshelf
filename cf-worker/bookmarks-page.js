// ハブのブックマークのページ (bookshelf.asayake.org/bookmarks・イシュー#914・ハヘロ決裁 3A＝Google でログインした人が付ける)。
// 型は通報の頁 (report-page.js): このページだけ専用の CSP で GIS と hub への通信を許す。記事の頁・利用者の頁の CSP (ADR-032) は変えない。
//
// 配信は bookshelf-cdn.js (read-only・認証なし) 側に置く。このファイルは HTML/JS の文字列を組むだけ (書き込み・秘匿情報は持たない)。
// 付ける・外す・一覧はフロントの script が hub (asayake-hub.js の /session・PUT /community/bookmarks・GET /community/me/bookmarks)
// へ別オリジンで fetch する (APP_ORIGIN に bookshelf.asayake.org は既に在る)。
//
// 認証: hub の Bearer キー (hk_...) は sessionStorage に置く (cookie は使わない・通報の頁と同じ)。タブを閉じれば消える。
// ?add=<名前>/<publicId> が在れば、ログインの後に1回だけ付ける (切り替えにしない＝読み直しで外れない)。外すのは一覧のボタン。
//
// 頭と色は hub-chrome.js の入口の形 (HUB_ENTRY_CSS・#913)。

import { HUB_ENTRY_CSS, hubHeaderHtml } from './hub-chrome.js';
import { reportPageCsp } from './report-page.js';

// /bookmarks.js の版 (古い script が max-age=3600 で残るため、読み方を変えたら必ず上げる)
export const BOOKMARKS_SCRIPT_VERSION = 1;

// 頭の右のボタン (ブックマークのページから記事の一覧へ)
export const BOOKMARKS_HEAD_ACTION = Object.freeze({ label: '記事の一覧へ', href: '/top' });

// 許す通信は通報の頁と同じ (自ホストの script・GIS・hub)。同じ関数を使い、字を2か所に持たない。
export function bookmarksPageCsp(hubApiOrigin) {
    return reportPageCsp(hubApiOrigin);
}

// ?add= の形: <名前>/<publicId> だけ (名前は利用者名の形・publicId は英数10文字)。合わなければ付けない。
const ADD_RE = /^([a-z0-9-]{3,30})\/([0-9A-Za-z]{10})\/?$/;
export function parseBookmarkAdd(raw) {
    const m = String(raw || '').match(ADD_RE);
    return m ? `https://bookshelf.asayake.org/${m[1]}/${m[2]}/` : '';
}

const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renderBookmarksPage({ add = '', googleClientId = '' } = {}) {
    const addUrl = parseBookmarkAdd(add);
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>ブックマーク — AsayakeBookshelf</title>
<style>
  ${HUB_ENTRY_CSS}
  *{box-sizing:border-box}
  body{margin:0;background:var(--hub-bg);color:var(--hub-fg);font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
  .bm-main{max-width:640px}
  h1{font-family:var(--hub-serif);font-size:22px;margin:0 0 6px}
  .hint{font-size:13px;color:var(--hub-sub);margin:0 0 16px}
  #gsi-btn-wrap{margin:8px 0 20px;min-height:44px}
  #bm-error{font-size:13px;color:#c23a3a;margin:0 0 12px}
  #bm-error:empty{display:none}
  #bm-status{font-size:14px;color:var(--hub-accent);background:var(--hub-soft);border:1px solid var(--hub-line);border-radius:8px;padding:10px 12px;margin:0 0 16px}
  #bm-status:empty{display:none}
  .bm-list{list-style:none;margin:0;padding:0}
  .bm-item{display:flex;gap:12px;align-items:flex-start;padding:14px 0;border-top:1px solid var(--hub-line)}
  .bm-item:first-child{border-top:0}
  .bm-thumb{flex:0 0 72px;width:72px;height:72px;border-radius:6px;object-fit:cover;background:var(--hub-soft);border:1px solid var(--hub-line)}
  .bm-body{flex:1 1 auto;min-width:0}
  .bm-title{display:block;font-family:var(--hub-serif);font-size:16px;font-weight:700;color:var(--hub-fg);text-decoration:none;word-break:break-word;overflow-wrap:anywhere}
  .bm-title:hover{text-decoration:underline}
  .bm-meta{display:block;font-size:12px;color:var(--hub-sub);margin-top:4px;overflow-wrap:anywhere}
  .bm-remove{flex:0 0 auto;min-height:44px;padding:0 14px;border-radius:22px;border:1px solid var(--hub-line);background:#fff;color:var(--hub-fg);font-size:13px;font-weight:600;cursor:pointer}
  .bm-remove:disabled{opacity:.6;cursor:default}
  #bm-empty{font-size:14px;color:var(--hub-sub)}
  a.back{color:var(--hub-accent)}
  [hidden]{display:none !important}
  @media (max-width:420px){.bm-thumb{flex-basis:56px;width:56px;height:56px}}
</style>
</head>
<body>
${hubHeaderHtml({ action: BOOKMARKS_HEAD_ACTION })}
<main id="bm-root" class="hub-main bm-main" data-add="${esc(addUrl)}" data-google-client-id="${esc(googleClientId)}">
  <h1>ブックマーク</h1>
  <p class="hint">後で読みたい記事を保存しておく場所です。記事を書いた人には、ブックマークされた数だけが伝わり、誰が保存したかは伝わりません。</p>
  <section id="bm-login">
    <p class="hint">ブックマークを使うには、Asayake アカウントに Google でログインしてください（このページの上で済みます）。</p>
    <div id="gsi-btn-wrap"></div>
  </section>
  <p id="bm-error" role="alert"></p>
  <p id="bm-status" role="status" aria-live="polite"></p>
  <section id="bm-list-wrap" hidden aria-labelledby="bm-list-title">
    <h2 id="bm-list-title" style="font-size:15px;margin:0 0 4px">保存した記事</h2>
    <p id="bm-empty" hidden>まだブックマークはありません。記事のページの「ブックマークする」から保存できます。</p>
    <ul id="bm-list" class="bm-list"></ul>
  </section>
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <script src="/bookmarks.js?v=${BOOKMARKS_SCRIPT_VERSION}"></script>
</main>
</body>
</html>`;
}

// /bookmarks.js: GIS→/session→sessionStorage→(?add= があれば付ける)→一覧。インライン script は使わない (CSP)。
// 一覧の字は textContent で入れる。リンクは記事の URL の形に合う時だけ href にし、絵は https の時だけ出す。
export function renderBookmarksScript(hubApiOrigin) {
    return `(function(){
  'use strict';
  var HUB = ${JSON.stringify(String(hubApiOrigin || ''))};
  var root = document.getElementById('bm-root');
  var cfg = root ? { add: root.dataset.add || '', googleClientId: root.dataset.googleClientId || '' } : {};
  var KEY = 'bookshelf.hub.bookmarksKey';
  var ARTICLE_RE = /^https:\\/\\/bookshelf\\.asayake\\.org\\/[a-z0-9-]{3,30}\\/[0-9A-Za-z]{10}\\/$/;
  var added = false;
  function $(id){ return document.getElementById(id); }
  function setError(msg){ var el=$('bm-error'); if(el) el.textContent = msg || ''; }
  function setStatus(msg){ var el=$('bm-status'); if(el) el.textContent = msg || ''; }
  function getKey(){ try { return sessionStorage.getItem(KEY) || ''; } catch(_) { return ''; } }
  function setKey(k){ try { sessionStorage.setItem(KEY, k); } catch(_) {} }
  function dropKey(){ try { sessionStorage.removeItem(KEY); } catch(_) {} }
  function loggedOut(){
    dropKey();
    var gate = $('bm-login'); if (gate) gate.hidden = false;
    var wrap = $('bm-list-wrap'); if (wrap) wrap.hidden = true;
    setError('ログインが切れています。もう一度ログインしてください。');
  }

  function put(url, on){
    return fetch(HUB + '/community/bookmarks', {
      method: 'PUT',
      headers: { 'Authorization': 'Bearer ' + getKey(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ articleUrl: url, on: on })
    });
  }

  function renderList(items){
    var ul = $('bm-list'), empty = $('bm-empty'), wrap = $('bm-list-wrap');
    if (!ul) return;
    ul.textContent = '';
    items.forEach(function(it){
      var li = document.createElement('li'); li.className = 'bm-item';
      var ok = ARTICLE_RE.test(String(it.url || ''));
      if (/^https:\\/\\//.test(String(it.coverUrl || ''))) {
        var img = document.createElement('img'); img.className = 'bm-thumb'; img.alt = ''; img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer'; img.src = it.coverUrl; li.appendChild(img);
      }
      var body = document.createElement('div'); body.className = 'bm-body';
      var t = document.createElement(ok ? 'a' : 'span'); t.className = 'bm-title';
      if (ok) t.href = it.url;
      t.textContent = it.title || '（題なし）';
      body.appendChild(t);
      var meta = document.createElement('span'); meta.className = 'bm-meta';
      var d = it.createdAt ? new Date(it.createdAt) : null;
      var when = d && !isNaN(d) ? (d.getFullYear() + '/' + (d.getMonth()+1) + '/' + d.getDate() + ' に保存') : '';
      meta.textContent = [it.author || '', when].filter(Boolean).join('・');
      body.appendChild(meta);
      li.appendChild(body);
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'bm-remove'; btn.textContent = '外す';
      btn.setAttribute('aria-label', 'ブックマークを外す：' + (it.title || '題なし'));
      btn.addEventListener('click', function(){
        btn.disabled = true; setError(''); setStatus('');
        put(it.url, false).then(function(res){
          if (res.status === 401) { loggedOut(); return; }
          if (!res.ok) { setError('外せませんでした。時間をおいて、もう一度お試しください。'); btn.disabled = false; return; }
          li.remove();
          setStatus('ブックマークを外しました。');
          if (empty && !ul.children.length) empty.hidden = false;
          var h = $('bm-list-title'); if (h) { h.tabIndex = -1; h.focus(); }
        }).catch(function(){ setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); btn.disabled = false; });
      });
      li.appendChild(btn);
      ul.appendChild(li);
    });
    if (empty) empty.hidden = items.length > 0;
    if (wrap) wrap.hidden = false;
  }

  function load(){
    return fetch(HUB + '/community/me/bookmarks', { headers: { 'Authorization': 'Bearer ' + getKey() } })
      .then(function(res){
        if (res.status === 401) { loggedOut(); return; }
        if (!res.ok) { setError('一覧を読めませんでした。時間をおいて、再読み込みしてください。'); return; }
        return res.json().then(function(data){ renderList((data && data.bookmarks) || []); });
      }).catch(function(){ setError('通信に失敗しました。時間をおいて、再読み込みしてください。'); });
  }

  function start(){
    var gate = $('bm-login'); if (gate) gate.hidden = true;
    setError('');
    if (cfg.add && !added) {
      added = true;
      put(cfg.add, true).then(function(res){
        if (res.status === 401) { loggedOut(); added = false; return; }
        if (res.status === 404) setError('この記事は見つかりませんでした。公開が取り消されたか、ハブで公開された記事ではありません。');
        else if (res.status === 429) setError('操作が多すぎます。時間をおいて、もう一度お試しください。');
        else if (res.status === 400) setError('ブックマークの上限に達しました。いくつか外してから、もう一度お試しください。');
        else if (!res.ok) setError('ブックマークできませんでした。時間をおいて、もう一度お試しください。');
        else setStatus('ブックマークしました。');
        return load();
      }).catch(function(){ setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); });
      return;
    }
    load();
  }

  function onCredential(resp){
    fetch(HUB + '/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: resp.credential })
    }).then(function(r){
      if (!r.ok) throw new Error('login failed');
      return r.json();
    }).then(function(data){ setKey(data.key); start(); })
      .catch(function(){ setError('ログインに失敗しました。もう一度お試しください。'); });
  }

  function gsiReady(){ return !!(window.google && google.accounts && google.accounts.id); }
  function initGsi(){
    if (!cfg.googleClientId || !gsiReady()) return;
    google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: onCredential });
    var wrap = $('gsi-btn-wrap');
    if (wrap) google.accounts.id.renderButton(wrap, { theme: 'outline', size: 'large', text: 'signin_with' });
  }

  // ログインのボタンは鍵が在っても用意する (鍵が切れて 401 になった時に、同じページでログインし直せるように)
  if (getKey()) start();
  if (gsiReady()) initGsi();
  else {
    var tries = 0;
    var t = setInterval(function(){
      tries++;
      if (gsiReady()) { clearInterval(t); initGsi(); }
      else if (tries > 100) { clearInterval(t); if (!getKey()) setError('Google ログインの読み込みに失敗しました。時間をおいて再読み込みしてください。'); }
    }, 100);
  }
})();`;
}

// ===== 記事のページの「ブックマークする」(配る時に差し込む) =====
// 記事のページ (端末の生成器が作る静的 HTML) の </article> の直前に、/bookmarks?add=<名前>/<publicId> へのリンクを1つ足す。
// 記事のページの CSP (ADR-032: script も form も無し) は変えない＝ただのリンク。当てる所 (</article> の直後に
// <footer class="pub-footer">) がちょうど1か所の時だけ足し、当たらない・2か所以上・名前や publicId の形が違う時は素通し。
// 数は出さない (ハヘロ決裁 4A＝ブックマークされた数は書いた人だけに見せる)。
const ARTICLE_END_RE = /<\/article>(\s*)<footer class="pub-footer">/g;
export const BOOKMARK_LINK_LABEL = 'ブックマークする';
// 「ブックマークする」の段落の頭。スキのリンク (like-page.js・#925) はこの直後に入る＝出す HTML は前と同じ
export const BOOKMARK_PARA_HEAD = '<p class="pp-bookmark" style="margin:28px 0 0">';
export function withBookmarkLink(html, username, publicId) {
    if (typeof html !== 'string' || !html) return html;
    if (!/^[a-z0-9-]{3,30}$/.test(String(username || '')) || !/^[0-9A-Za-z]{10}$/.test(String(publicId || ''))) return html;
    const hits = html.match(ARTICLE_END_RE);
    if (!hits || hits.length !== 1) return html;
    if (html.includes('class="pp-bookmark"')) return html;
    const link = `${BOOKMARK_PARA_HEAD}<a href="/bookmarks?add=${username}/${publicId}" rel="nofollow" style="display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1px solid currentColor;border-radius:22px;font-weight:600;text-decoration:none">${BOOKMARK_LINK_LABEL}</a></p>\n`;
    return html.replace(ARTICLE_END_RE, (m, sp) => `${link}</article>${sp}<footer class="pub-footer">`);
}

// 差し込んだページの ETag (R2 の版のままだと、差し込む前のページを持つ端末が 304 で古いまま残るため印を足す)
export function bookmarkEtag(etag) {
    const s = String(etag || '');
    return /"$/.test(s) ? s.replace(/"$/, '.bm1"') : s;
}
