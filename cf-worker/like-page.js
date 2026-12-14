// 記事のスキ (イシュー#925)。配信 Worker (bookshelf-cdn.js) が記事のページを配る時 (MISS の道だけ) に、
// stats を1回読んで「スキ」のリンクと数を差し込む。D1 は読むだけ (書くのは hub の PUT /community/stars)。
// 鍵は target_type='article'・target_id='<siteId>/<publicId>'。
// 当てる所は「ブックマークする」の段落の頭 (bookmarks-page.js の BOOKMARK_PARA_HEAD) がちょうど1か所の時だけ。
// 当たらない (古い記事・プロフィールのページ)・名前や publicId の形が違う・既に在る時は素通し。
// 0・読めない時は数字を出さない (字は「スキ」だけ)。記事のページの CSP は変えない (ただのリンクと style 属性)。
//
// スキのページ (/like・/like.js) も組む。型は #914 の /bookmarks (専用の CSP・no-store・noindex・Google でログイン→hub の /session・
// 鍵は sessionStorage の bookshelf.hub.bookmarksKey を共有＝同じタブなら /bookmarks でのログインがそのまま効く)。
// ?add=<名前>/<publicId> は開いた時に1回だけ付ける (ログインして鍵が在る時だけ)。付けた後は ?a= (見るだけ) に替え、
// 読み直しても付け直さない。外すのは「スキを外す」だけ。bot・HEAD・先読みは鍵を持たないので付かない。
import { BOOKMARK_PARA_HEAD, parseBookmarkAdd } from './bookmarks-page.js';
import { HUB_ENTRY_CSS, hubHeaderHtml } from './hub-chrome.js';
import { reportPageCsp } from './report-page.js';

// /like.js の版 (古い script が max-age=3600 で残るため、読み方を変えたら必ず上げる)
export const LIKE_SCRIPT_VERSION = 1;
export const LIKE_HEAD_ACTION = Object.freeze({ label: '記事の一覧へ', href: '/top' });

export function likePageCsp(hubApiOrigin) {
    return reportPageCsp(hubApiOrigin);
}

const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// add (開いたら付ける) が a (見るだけ) より先。どちらも形が合う時だけ記事の URL にする。
export function parseLikeQuery(add, a) {
    const fromAdd = parseBookmarkAdd(add);
    if (fromAdd) return { article: fromAdd, add: true };
    return { article: parseBookmarkAdd(a), add: false };
}

export function renderLikePage({ add = '', a = '', googleClientId = '' } = {}) {
    const q = parseLikeQuery(add, a);
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>スキ — AsayakeBookshelf</title>
<style>
  ${HUB_ENTRY_CSS}
  *{box-sizing:border-box}
  body{margin:0;background:var(--hub-bg);color:var(--hub-fg);font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
  .lk-main{max-width:640px}
  h1{font-family:var(--hub-serif);font-size:22px;margin:0 0 6px}
  .hint{font-size:13px;color:var(--hub-sub);margin:0 0 16px}
  #gsi-btn-wrap{margin:8px 0 20px;min-height:44px}
  #lk-error{font-size:13px;color:#c23a3a;margin:0 0 12px}
  #lk-error:empty{display:none}
  #lk-status{font-size:14px;color:var(--hub-accent);background:var(--hub-soft);border:1px solid var(--hub-line);border-radius:8px;padding:10px 12px;margin:0 0 16px}
  #lk-status:empty{display:none}
  #lk-count{font-size:16px;font-weight:600;margin:0 0 16px}
  #lk-count:empty{display:none}
  .lk-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:0 0 12px}
  .lk-btn{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:22px;border:1px solid var(--hub-line);background:#fff;color:var(--hub-fg);font-size:14px;font-weight:600;cursor:pointer;text-decoration:none}
  .lk-btn:disabled{opacity:.6;cursor:default}
  a.back{color:var(--hub-accent)}
  [hidden]{display:none !important}
</style>
</head>
<body>
${hubHeaderHtml({ action: LIKE_HEAD_ACTION })}
<main id="lk-root" class="hub-main lk-main" data-article="${esc(q.article)}"${q.add ? ' data-add="1"' : ''} data-google-client-id="${esc(googleClientId)}">
  <h1>スキ</h1>
  <p class="hint">読んでよかった記事に付ける印です。記事のページに出るのは数だけで、誰が付けたかは出ません。</p>
  <p id="lk-error" role="alert"></p>
  <p id="lk-status" role="status" aria-live="polite"></p>
  <p id="lk-count"></p>
  <p id="lk-noquery" class="hint"${q.article ? ' hidden' : ''}>記事のページの「スキ」から開いてください。 <a class="back" href="/top">記事の一覧へ</a></p>
  <section id="lk-login" hidden>
    <p class="hint">スキを付けるには、Asayake アカウントに Google でログインしてください（このページの上で済みます）。</p>
    <div id="gsi-btn-wrap"></div>
  </section>
  <div id="lk-actions" class="lk-actions" hidden>
    <button type="button" id="lk-off" class="lk-btn" hidden>スキを外す</button>
    <button type="button" id="lk-on" class="lk-btn" hidden>スキする</button>
    <a id="lk-back" class="lk-btn" href="${esc(q.article || '/top')}">記事へ戻る</a>
  </div>
  <p id="lk-delay" class="hint" hidden>記事のページの数に出るまで、1〜2分かかることがあります。</p>
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <script src="/like.js?v=${LIKE_SCRIPT_VERSION}"></script>
</main>
</body>
</html>`;
}

// /like.js: 数を読む→(鍵が無ければログインの欄)→(?add= なら1回付けて ?a= に替える)→外す・付ける。インライン script は使わない (CSP)。
export function renderLikeScript(hubApiOrigin) {
    return `(function(){
  'use strict';
  var HUB = ${JSON.stringify(String(hubApiOrigin || ''))};
  var root = document.getElementById('lk-root');
  var cfg = root ? { article: root.dataset.article || '', add: root.dataset.add === '1', googleClientId: root.dataset.googleClientId || '' } : {};
  var KEY = 'bookshelf.hub.bookmarksKey';
  var NOT_FOUND = 'この記事は見つかりませんでした。公開が取り消されたか、ハブで公開された記事ではありません。';
  var started = false;
  function $(id){ return document.getElementById(id); }
  function setError(msg){ var el=$('lk-error'); if(el) el.textContent = msg || ''; }
  function setStatus(msg){ var el=$('lk-status'); if(el) el.textContent = msg || ''; }
  function getKey(){ try { return sessionStorage.getItem(KEY) || ''; } catch(_) { return ''; } }
  function setKey(k){ try { sessionStorage.setItem(KEY, k); } catch(_) {} }
  function dropKey(){ try { sessionStorage.removeItem(KEY); } catch(_) {} }
  function show(id, on){ var el=$(id); if (el) el.hidden = !on; }
  function setCount(n){
    var el = $('lk-count'); if (!el) return;
    el.textContent = (typeof n === 'number' && n > 0) ? ('この記事のスキ：' + n) : 'まだスキはありません。';
  }
  function setOn(on){
    show('lk-actions', true);
    show('lk-off', !!on); show('lk-on', !on);
  }
  function toViewOnly(){
    try {
      var u = new URL(location.href);
      var v = u.searchParams.get('add');
      if (!v) return;
      u.searchParams.set('a', v); u.searchParams.delete('add');
      history.replaceState(null, '', u.pathname + u.search);
    } catch(_) {}
  }
  function loggedOut(){
    dropKey(); started = false;
    show('lk-login', true); show('lk-actions', false); show('lk-delay', false);
    setError('ログインが切れています。もう一度ログインしてください。');
  }
  function failed(res, msg){
    if (res.status === 401) { loggedOut(); return; }
    if (res.status === 404) { setError(NOT_FOUND); show('lk-actions', false); return; }
    if (res.status === 429) { setError('操作が多すぎます。時間をおいて、もう一度お試しください。'); return; }
    setError(msg);
  }

  function readState(){
    var h = {}; var k = getKey(); if (k) h['Authorization'] = 'Bearer ' + k;
    return fetch(HUB + '/community/stars?articleUrl=' + encodeURIComponent(cfg.article), { headers: h })
      .then(function(res){
        if (!res.ok) { failed(res, 'スキの数を読めませんでした。時間をおいて、再読み込みしてください。'); return null; }
        return res.json().then(function(d){ setCount(d.count); return d; });
      });
  }
  function put(on){
    return fetch(HUB + '/community/stars', {
      method: 'PUT',
      headers: { 'Authorization': 'Bearer ' + getKey(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ articleUrl: cfg.article, on: on })
    });
  }
  function send(on, btn){
    if (btn) btn.disabled = true;
    setError(''); setStatus('');
    return put(on).then(function(res){
      if (btn) btn.disabled = false;
      if (!res.ok) { failed(res, 'スキできませんでした。時間をおいて、もう一度お試しください。'); return; }
      return res.json().then(function(d){
        setCount(d.count); setOn(d.on);
        setStatus(d.on ? 'スキしました。' : 'スキを外しました。');
        show('lk-delay', !!d.on);
        toViewOnly();
        var next = $(d.on ? 'lk-off' : 'lk-on'); if (next) next.focus();
      });
    }).catch(function(){ if (btn) btn.disabled = false; setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); });
  }

  function start(){
    if (started || !cfg.article || !getKey()) return;
    started = true;
    show('lk-login', false); setError('');
    readState().then(function(d){
      if (!d) return;
      if (cfg.add && !d.on) return send(true, null);
      setOn(d.on);
      if (d.on) setStatus('この記事にスキしています。');
      toViewOnly();
    }).catch(function(){ started = false; setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); });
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

  var off = $('lk-off'); if (off) off.addEventListener('click', function(){ send(false, off); });
  var on = $('lk-on'); if (on) on.addEventListener('click', function(){ send(true, on); });

  if (!cfg.article) return;
  if (getKey()) start();
  else {
    show('lk-login', true);
    readState().catch(function(){ setError('通信に失敗しました。時間をおいて、再読み込みしてください。'); });
  }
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

export const LIKE_LINK_LABEL = 'スキ';
export const LIKE_READ_TIMEOUT_MS = 800;

const NAME_RE = /^[a-z0-9-]{3,30}$/;
const PUBLIC_ID_RE = /^[0-9A-Za-z]{10}$/;

const isCount = (n) => Number.isInteger(n) && n >= 0;

// 記事のスキの数。env.DB が無い・投げた・上限 (800ms) を越えた時は null (数なしで配る・配信は止めない)。
export async function readLikeCount(env, siteId, publicId, timeoutMs = LIKE_READ_TIMEOUT_MS) {
    if (!env || !env.DB || typeof env.DB.prepare !== 'function') return null;
    if (typeof siteId !== 'string' || !siteId || siteId.includes('/') || !PUBLIC_ID_RE.test(String(publicId || ''))) return null;
    let timer;
    try {
        const read = env.DB.prepare(`SELECT star_count FROM stats WHERE target_type = 'article' AND target_id = ?1`)
            .bind(`${siteId}/${publicId}`).first();
        const late = new Promise((res) => { timer = setTimeout(() => res(undefined), timeoutMs); });
        const r = await Promise.race([read, late]);
        if (r === undefined) return null;
        if (!r) return 0;
        const n = Number(r.star_count);
        return isCount(n) ? n : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export function withLikeLink(html, username, publicId, count) {
    if (typeof html !== 'string' || !html) return html;
    if (!NAME_RE.test(String(username || '')) || !PUBLIC_ID_RE.test(String(publicId || ''))) return html;
    if (html.includes('class="pp-like"')) return html;
    const at = html.indexOf(BOOKMARK_PARA_HEAD);
    if (at < 0 || html.indexOf(BOOKMARK_PARA_HEAD, at + 1) >= 0) return html;
    const num = isCount(count) && count > 0 ? `<span class="pp-like-n" style="margin-left:8px">${count}</span>` : '';
    const link = `<a class="pp-like" href="/like?add=${username}/${publicId}" rel="nofollow" style="display:inline-flex;align-items:center;min-height:44px;padding:0 18px;margin:0 12px 8px 0;border:1px solid currentColor;border-radius:22px;font-weight:600;text-decoration:none">${LIKE_LINK_LABEL}${num}</a>`;
    const end = at + BOOKMARK_PARA_HEAD.length;
    return html.slice(0, end) + link + html.slice(end);
}

// 数が変われば ETag も変わる (304 で古い数が残らない)。数なしは .lk1、数ありは .lk1-<数>。
export function likeEtag(etag, count) {
    const s = String(etag || '');
    const tag = isCount(count) ? `.lk1-${count}"` : '.lk1"';
    return /"$/.test(s) ? s.replace(/"$/, tag) : s;
}
