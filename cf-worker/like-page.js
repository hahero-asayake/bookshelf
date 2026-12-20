// 記事のスキ (イシュー#925)。記事のページの中のスキは枠 /reader-actions (reader-actions.js・イシュー#979) が出す＝
// 記事の HTML に数とリンクを差し込む形 (withLikeLink・readLikeCount) は #979 で無くした。
// 鍵は target_type='article'・target_id='<siteId>/<publicId>'。
//
// スキのページ (/like・/like.js) も組む。?a= では数の下に「スキした人」の一覧を出す (#979)。クエリの無い /like は管理画面へ 302 (配信側)。型は #914 の /bookmarks (専用の CSP・no-store・noindex・Google でログイン→hub の /session・
// 鍵は bookshelf.hub.bookmarksKey を共有＝/top・管理画面でのログインがそのまま効く。出し入れは hub-key-store.js・イシュー#1005)。
// ?add=<名前>/<publicId> は開いた時に1回だけ付ける (ログインして鍵が在る時だけ)。付けた後は ?a= (見るだけ) に替え、
// 読み直しても付け直さない。外すのは「スキを外す」だけ。bot・HEAD・先読みは鍵を持たないので付かない。
import { parseBookmarkAdd } from './bookmarks-page.js';
import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml, HUB_BRAND } from './hub-chrome.js';
import { reportPageCsp } from './report-page.js';
import { HUB_KEY_STORE_JS } from './hub-key-store.js';
import { HUB_LOGIN_CSS, HUB_LOGIN_SCRIPT, hubLoginConf, hubLoginLead } from './top-page.js';

// /like.js の版 (古い script が max-age=3600 で残るため、読み方を変えたら必ず上げる)
export const LIKE_SCRIPT_VERSION = 3;
// 頭の右のボタンは /top と同じ「記事を書く」(HUB_ACTION_WRITE・イシュー#1009 案B。前は「記事の一覧へ」→/top＝左の名前と同じ行き先)

// 約束の文 (イシュー#979・ハヘロ決裁 問1 A＝スキした人は誰でも見られる)。privacy.html のスキの行と揃える
export const LIKE_PUBLIC_TEXT = '付けた人の名前は誰でも見られ、外すと消えます。';
export const LIKE_LOGIN_TEXT = 'スキを付けるには、Google のログインが要ります。';
export const LIKE_NAMELESS_TEXT = (n) => `ほかに、名前を付けていない人 ${n}人`;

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

export function renderLikePage({ add = '', a = '', googleClientId = '', hubApiOrigin = '' } = {}) {
    const q = parseLikeQuery(add, a);
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>スキ — ${HUB_BRAND}</title>
<style>
  ${HUB_ENTRY_CSS}
${HUB_LOGIN_CSS}  *{box-sizing:border-box}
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
  h2{font-size:16px;margin:24px 0 8px}
  .lk-users{list-style:none;margin:0;padding:0;border-top:1px solid var(--hub-line)}
  .lk-users li{border-bottom:1px solid var(--hub-line)}
  .lk-users a{display:flex;align-items:center;gap:12px;min-height:44px;padding:6px 0;color:var(--hub-fg);text-decoration:none}
  .lk-users img,.lk-users .lk-av{width:32px;height:32px;border-radius:50%;flex:none;background:var(--hub-soft)}
  a.back{color:var(--hub-accent)}
  [hidden]{display:none !important}
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE, lead: hubLoginLead(hubLoginConf({ GOOGLE_CLIENT_ID: googleClientId, HUB_API_ORIGIN: hubApiOrigin })) })}
<main id="lk-root" class="hub-main lk-main" data-article="${esc(q.article)}"${q.add ? ' data-add="1"' : ''} data-google-client-id="${esc(googleClientId)}">
  <h1>スキ</h1>
  <p class="hint">読んでよかった記事に付ける印です。</p>
  <p class="hint">${LIKE_PUBLIC_TEXT}</p>
  <p id="lk-error" role="alert"></p>
  <p id="lk-status" role="status" aria-live="polite"></p>
  <p id="lk-count"></p>
  <p id="lk-noquery" class="hint"${q.article ? ' hidden' : ''}>記事のページの「スキ」から開いてください。 <a class="back" href="/top">記事の一覧へ</a></p>
  <section id="lk-login" hidden>
    <p class="hint">${LIKE_LOGIN_TEXT}</p>
    <div id="gsi-btn-wrap"></div>
  </section>
  <div id="lk-actions" class="lk-actions" hidden>
    <button type="button" id="lk-off" class="lk-btn" hidden>スキを外す</button>
    <button type="button" id="lk-on" class="lk-btn" hidden>スキする</button>
    <a id="lk-back" class="lk-btn" href="${esc(q.article || '/top')}">記事へ戻る</a>
  </div>
  <section id="lk-users" aria-labelledby="lk-users-h" hidden>
    <h2 id="lk-users-h">スキした人</h2>
    <ul id="lk-users-list" class="lk-users"></ul>
    <p id="lk-nameless" class="hint" hidden></p>
    <button type="button" id="lk-users-more" class="lk-btn" hidden>もっと見る</button>
  </section>
  <p id="lk-delay" class="hint" hidden>記事のページの数に出るまで、1〜2分かかることがあります。</p>
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <script src="/like.js?v=${LIKE_SCRIPT_VERSION}"></script>
</main>
</body>
</html>`;
}

// /like.js: 数を読む→(鍵が無ければログインの欄)→(?add= なら1回付けて ?a= に替える)→外す・付ける。インライン script は使わない (CSP)。
export function renderLikeScript(hubApiOrigin) {
    // 頭の「ログイン」とアイコンのメニューは /top と同じ部品を前に連ねる (me-page.js と同じ・イシュー#1005)
    return HUB_LOGIN_SCRIPT + `(function(){
  'use strict';
  var HUB = ${JSON.stringify(String(hubApiOrigin || ''))};
  var root = document.getElementById('lk-root');
  var cfg = root ? { article: root.dataset.article || '', add: root.dataset.add === '1', googleClientId: root.dataset.googleClientId || '' } : {};
  ${HUB_KEY_STORE_JS}
  var NOT_FOUND = 'この記事は見つかりませんでした。公開が取り消されたか、Asayake Reads の外の記事です。';
  var started = false;
  function $(id){ return document.getElementById(id); }
  function setError(msg){ var el=$('lk-error'); if(el) el.textContent = msg || ''; }
  function setStatus(msg){ var el=$('lk-status'); if(el) el.textContent = msg || ''; }
  var getKey = hubKeys.key, setKey = hubKeys.setKey, dropKey = hubKeys.drop;
  // 頭の「ログイン」・ログアウトと、他のタブでのログイン・ログアウトの時は読み直して表示を合わせる (イシュー#1005)。
  // ページの中のログインは detail.self で投げる＝頭だけをアイコンにし、ここでは読み直さない
  function tellSession(){ try { document.dispatchEvent(new CustomEvent('hub:session', { detail: { self: true } })); } catch(_) {} }
  document.addEventListener('hub:session', function(e){ if (!(e.detail && e.detail.self)) location.reload(); });
  document.addEventListener('hub:logout', function(e){ if (!(e.detail && e.detail.expired)) location.reload(); });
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
    }).then(function(data){ setKey(data.key); tellSession(); start(); })
      .catch(function(){ setError('ログインに失敗しました。もう一度お試しください。'); });
  }

  function gsiReady(){ return !!(window.google && google.accounts && google.accounts.id); }
  function initGsi(){
    if (!cfg.googleClientId || !gsiReady()) return;
    google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: onCredential });
    var wrap = $('gsi-btn-wrap');
    if (wrap) google.accounts.id.renderButton(wrap, { theme: 'outline', size: 'large', text: 'signin_with' });
  }

  // スキした人 (イシュー#979)：GET /community/stars/users (鍵なし・20人ずつ・名前を出せない人は数だけ・60秒の写し)
  var usersNext = null, nameless = 0;
  function drawUsers(d){
    var ul = $('lk-users-list'); if (!ul) return;
    (d.users || []).forEach(function(u){
      // 口は自分のオリジンの絶対 URL (PUBLIC_ORIGIN/<名前>/) を返す＝同じオリジンの物だけ通す
      if (!u || typeof u.url !== 'string' || u.url.indexOf(location.origin + '/') !== 0) return;
      var li = document.createElement('li'), a = document.createElement('a');
      a.href = u.url;
      if (u.avatar) { var img = document.createElement('img'); img.src = u.avatar; img.alt = ''; img.width = 32; img.height = 32; a.appendChild(img); }
      else { var sp = document.createElement('span'); sp.className = 'lk-av'; a.appendChild(sp); }
      a.appendChild(document.createTextNode(u.name || ''));
      li.appendChild(a); ul.appendChild(li);
    });
    nameless += Number(d.nameless) || 0;
    var nl = $('lk-nameless');
    if (nl) { nl.textContent = ${JSON.stringify(LIKE_NAMELESS_TEXT('N'))}.replace('N', String(nameless)); nl.hidden = nameless <= 0; }
    usersNext = d.next || null;
    show('lk-users-more', !!usersNext);
    show('lk-users', ul.children.length > 0 || nameless > 0);
  }
  function loadUsers(cursor){
    var q = '/community/stars/users?articleUrl=' + encodeURIComponent(cfg.article) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    return fetch(HUB + q).then(function(res){ return res.ok ? res.json() : null; })
      .then(function(d){ if (d) drawUsers(d); }).catch(function(){});
  }
  var more = $('lk-users-more'); if (more) more.addEventListener('click', function(){ if (usersNext) loadUsers(usersNext); });

  var off = $('lk-off'); if (off) off.addEventListener('click', function(){ send(false, off); });
  var on = $('lk-on'); if (on) on.addEventListener('click', function(){ send(true, on); });

  if (!cfg.article) return;
  loadUsers(null);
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
      else if (tries > 100) { clearInterval(t); if (!getKey()) setError('ログインの読み込みに失敗しました。時間をおいて、再読み込みしてください。'); }
    }, 100);
  }
})();`;
}
