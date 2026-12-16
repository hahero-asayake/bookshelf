// ハブの管理画面 (bookshelf.asayake.org/me・イシュー#962・GitHub 型の分担の4本目・09 §11.12-v3・ADR-230)。
// 型は /bookmarks・/like (bookmarks-page.js): このページだけ専用の CSP で GIS と hub への通信を許す。
// 配信は bookshelf-cdn.js (read-only・認証なし) 側に置く。このファイルは HTML/JS の文字列を組むだけ (書き込み・秘匿情報は持たない)。
// データはページの script が hub (asayake-hub.js の GET /publish/articles・POST /publish/visibility・GET /me/stats・
// GET /me/settings 等) へ別オリジンで fetch する。どれも切り替え PUSH_SPLIT の裏＝off の人は 404 で、その時は2文の知らせだけを出す。
// ページ自体は noindex で、どこからもリンクしない (/top のメニューの行は /session の pushSplit が true の人だけ)。
//
// ログインの鍵は /bookmarks・/like・/top と同じ sessionStorage の bookshelf.hub.bookmarksKey と bookshelf.hub.me (同じタブで共有)。
// GIS の script は「ログイン」を押した時に初めて読む (#954 の作り)。タブは /me?tab=posts|stats|settings で開き直せる。
// 頭と色は hub-chrome.js の入口の形 (HUB_ENTRY_CSS・/top と同じ)。

import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml } from './hub-chrome.js';
import { reportPageCsp } from './report-page.js';

// /me.js の版 (古い script が max-age=3600 で残るため、読み方を変えたら必ず上げる)
export const ME_SCRIPT_VERSION = 1;

// タブ (並び順もこの順)。?tab= が無い・知らない値は記事
export const ME_TABS = Object.freeze([['posts', '記事'], ['stats', '数字'], ['settings', '設定']]);
export function meTab(raw) {
    const t = String(raw || '');
    return ME_TABS.some(([id]) => id === t) ? t : 'posts';
}

// 「アプリで編集」の行き先。アプリに publicId で記事を開く道はまだ無い (続きの⑦・#962 step4 で形を決める)＝今はアプリの入口
export const APP_EDIT_BASE = 'https://asayake.org/bookshelf/';

// 切り替えが off の人 (データの口が 404) に出す知らせ (2文・#948)
export const ME_OFF_TEXT = '管理画面はまだ使えません。記事の公開はアプリの公開の画面で行ってください。';

// 許す通信は /bookmarks と同じ (自ホストの script・GIS・hub)。同じ関数を使い、字を2か所に持たない。
export function mePageCsp(hubApiOrigin) {
    return reportPageCsp(hubApiOrigin);
}

const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renderMePage({ tab = '', googleClientId = '' } = {}) {
    const cur = meTab(tab);
    const tabs = ME_TABS.map(([id, label]) => `<a class="me-tab" href="/me?tab=${id}"${id === cur ? ' aria-current="page"' : ''}>${label}</a>`).join('');
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>管理画面 — AsayakeBookshelf</title>
<style>
  ${HUB_ENTRY_CSS}
  *{box-sizing:border-box}
  body{margin:0;background:var(--hub-bg);color:var(--hub-fg);font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;font-size:16px;line-height:1.6}
  [hidden]{display:none !important}
  .me-main{max-width:880px}
  h1{font-family:var(--hub-serif);font-size:22px;margin:0 0 8px}
  .me-tabs{display:flex;gap:4px;border-bottom:1px solid var(--hub-line);margin:0 0 16px}
  .me-tab{min-height:44px;display:inline-flex;align-items:center;padding:0 16px;color:var(--hub-sub);text-decoration:none;font-weight:600;border-bottom:2px solid transparent;margin-bottom:-1px}
  .me-tab[aria-current]{color:var(--hub-fg);border-bottom-color:var(--hub-fg)}
  .hint{font-size:14px;color:var(--hub-sub);margin:0 0 16px}
  .btn{min-height:44px;display:inline-flex;align-items:center;justify-content:center;padding:0 16px;border-radius:22px;border:1px solid #c8c6bf;background:var(--hub-bg);color:var(--hub-fg);font:inherit;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none}
  .btn-primary{background:var(--hub-fg);border-color:var(--hub-fg);color:#fff}
  .btn:disabled{opacity:.6;cursor:default}
  #me-error{font-size:14px;color:#c23a3a;margin:0 0 12px}
  #me-error:empty{display:none}
  #me-status{font-size:14px;color:var(--hub-accent);background:var(--hub-soft);border:1px solid var(--hub-line);border-radius:8px;padding:10px 12px;margin:0 0 16px}
  #me-status:empty{display:none}
  #me-gsi{margin:8px 0 0;min-height:44px}
  .me-off{font-size:15px;margin:0 0 16px}
  .flt{display:grid;gap:8px;margin:0 0 8px}
  .flt input[type=search]{min-height:44px;font-size:16px;padding:8px 14px;border:1px solid #c8c6bf;border-radius:22px;background:var(--hub-bg);color:var(--hub-fg);width:100%}
  .flt-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .chips{display:flex;flex-wrap:wrap;gap:6px}
  .chip{min-height:36px;display:inline-flex;align-items:center;gap:6px;padding:0 12px;border:1px solid #c8c6bf;border-radius:18px;background:var(--hub-bg);color:var(--hub-fg);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
  .chip[aria-pressed=true]{background:var(--hub-fg);border-color:var(--hub-fg);color:#fff}
  .flt select{min-height:36px;font:inherit;font-size:13px;padding:0 8px;border:1px solid #c8c6bf;border-radius:8px;background:var(--hub-bg);color:var(--hub-fg)}
  .bulk{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;margin:0 0 8px;background:var(--hub-soft);border:1px solid var(--hub-line);border-radius:8px;font-size:14px}
  .me-list{list-style:none;margin:0;padding:0;border-top:1px solid var(--hub-line)}
  .row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:start;padding:12px 0;border-bottom:1px solid var(--hub-line)}
  .row-check{grid-column:1;min-width:24px;min-height:44px;display:flex;align-items:center}
  .row-check input{width:20px;height:20px}
  .row-body{grid-column:2;min-width:0}
  .row-title{font-family:var(--hub-serif);font-size:16px;font-weight:700;margin:0;overflow-wrap:anywhere}
  .row-meta{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;font-size:13px;color:var(--hub-sub);margin:4px 0 0}
  .badge{display:inline-flex;align-items:center;padding:0 8px;border-radius:10px;font-size:12px;font-weight:700;border:1px solid var(--hub-line);color:var(--hub-fg);background:var(--hub-bg)}
  .badge-published{background:#e6f1ec;border-color:#b9d6c9;color:var(--hub-accent)}
  .badge-pending{background:#fdf3e1;border-color:#ead7ae;color:#7a5200}
  .badge-moderated{background:#fbe9e9;border-color:#efc6c6;color:#a02f2f}
  .row-note{font-size:13px;color:var(--hub-fg);margin:6px 0 0}
  .row-note a{color:var(--hub-accent)}
  .row-menu{grid-column:3;position:relative}
  .row-menu>summary{list-style:none;min-width:44px;min-height:44px;display:flex;align-items:center;justify-content:center;border-radius:22px;cursor:pointer;font-size:18px}
  .row-menu>summary::-webkit-details-marker{display:none}
  .row-menu-box{position:absolute;right:0;top:44px;z-index:5;min-width:200px;padding:4px 0;margin:0;list-style:none;background:var(--hub-bg);border:1px solid #c8c6bf;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.12)}
  .row-menu-box a,.row-menu-box button{display:flex;align-items:center;width:100%;min-height:44px;padding:0 16px;font:inherit;font-size:14px;color:var(--hub-fg);text-decoration:none;background:none;border:0;text-align:left;cursor:pointer}
  #me-empty{font-size:14px;color:var(--hub-sub);padding:16px 0}
  @media (min-width:900px){.flt{grid-template-columns:1fr auto}}
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE })}
<main id="me-root" class="hub-main me-main" data-tab="${esc(cur)}" data-google-client-id="${esc(googleClientId)}">
  <h1>管理画面</h1>
  <nav class="me-tabs" aria-label="管理画面のタブ">${tabs}</nav>
  <section id="me-login" hidden>
    <p class="hint">管理画面を使うには、Google でログインしてください。</p>
    <button type="button" class="btn btn-primary" id="me-login-btn">ログイン</button>
    <div id="me-gsi"></div>
  </section>
  <p id="me-off" class="me-off" role="status" hidden>${ME_OFF_TEXT}</p>
  <p id="me-error" role="alert"></p>
  <p id="me-status" role="status" aria-live="polite"></p>
  <section id="me-posts" aria-label="記事" hidden>
    <div class="flt">
      <input type="search" id="me-q" placeholder="タイトルかタグで探す" aria-label="タイトルかタグで探す" maxlength="50" autocomplete="off">
      <div class="flt-row">
        <label for="me-sort" class="hint" style="margin:0">並び順</label>
        <select id="me-sort">
          <option value="new">新しい順</option>
          <option value="old">古い順</option>
          <option value="views">閲覧の多い順</option>
          <option value="likes">スキの多い順</option>
        </select>
        <button type="button" class="chip" id="me-select" aria-pressed="false">選択</button>
      </div>
    </div>
    <div class="chips" id="me-filter" role="group" aria-label="状態で絞り込む" style="margin:0 0 12px"></div>
    <div class="bulk" id="me-bulk" hidden>
      <span id="me-bulk-count">0件を選択中</span>
      <button type="button" class="btn" id="me-bulk-pub">公開する</button>
      <button type="button" class="btn" id="me-bulk-priv">非公開にする</button>
    </div>
    <ul id="me-list" class="me-list"></ul>
    <p id="me-empty" hidden></p>
  </section>
  <section id="me-stats" aria-label="数字" hidden></section>
  <section id="me-settings" aria-label="設定" hidden></section>
  <script src="/me.js?v=${ME_SCRIPT_VERSION}"></script>
</main>
</body>
</html>`;
}

// /me.js: 鍵が在れば読む・無ければ「ログイン」→ GIS → /session → sessionStorage。インライン script は使わない (CSP)。
// 一覧の字は textContent で入れる。記事を開くリンクは公開中 (運営が隠していない) の記事の URL の形に合う時だけ出す
// (公開中でない記事は配信されず 404 のため)。
export function renderMeScript(hubApiOrigin) {
    return `(function(){
  'use strict';
  var HUB = ${JSON.stringify(String(hubApiOrigin || ''))};
  var APP_EDIT = ${JSON.stringify(APP_EDIT_BASE)};
  var root = document.getElementById('me-root'); if (!root) return;
  var TAB = root.dataset.tab || 'posts', GID = root.dataset.googleClientId || '';
  var KEY = 'bookshelf.hub.bookmarksKey', ME = 'bookshelf.hub.me';
  var GIS_SRC = 'https://accounts.google.com/gsi/client';
  var ARTICLE_RE = /^https:\\/\\/bookshelf\\.asayake\\.org\\/[a-z0-9-]{3,30}\\/[0-9A-Za-z]{10}\\/$/;
  var STATE_LABEL = { published: '公開中', private: '非公開', pending: '公開待ち' };
  var GATE_LABEL = { username: 'URL の名前', name: '名前' };
  var all = [], gate = [], filter = 'all', selecting = false, chosen = {};
  function $(id){ return document.getElementById(id); }
  function setError(t){ $('me-error').textContent = t || ''; }
  function setStatus(t){ $('me-status').textContent = t || ''; }
  function getKey(){ try { return sessionStorage.getItem(KEY) || ''; } catch(_) { return ''; } }
  function put(k, v){ try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch(_) {} }
  function api(path, opt){
    opt = opt || {}; opt.headers = opt.headers || {};
    opt.headers.Authorization = 'Bearer ' + getKey();
    return fetch(HUB + path, opt);
  }
  function showLogin(msg){
    put(KEY, null); put(ME, null);
    $('me-login').hidden = false; $('me-posts').hidden = true;
    setError(msg || '');
  }
  function showOff(){ $('me-off').hidden = false; $('me-posts').hidden = true; }

  // ---- ログイン (GIS は押した時に読む・#954) ----
  function gsiReady(){ return !!(window.google && google.accounts && google.accounts.id); }
  function loginFail(){ setError('ログインできませんでした。もう一度ログインしてください。'); }
  function onCred(resp){
    fetch(HUB + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: resp.credential }) })
      .then(function(r){ if (!r.ok) throw new Error('login'); return r.json(); })
      .then(function(d){
        if (!d || !d.key) throw new Error('login');
        put(KEY, d.key);
        put(ME, JSON.stringify({ username: d.username || '', bookshelfBase: d.bookshelfBase || '', pushSplit: d.pushSplit === true }));
        $('me-login').hidden = true; setError('');
        start();
      }).catch(loginFail);
  }
  function drawGsi(){
    google.accounts.id.initialize({ client_id: GID, callback: onCred });
    google.accounts.id.renderButton($('me-gsi'), { theme: 'outline', size: 'large', text: 'signin_with' });
  }
  $('me-login-btn').addEventListener('click', function(){
    if (!GID) { loginFail(); return; }
    if (gsiReady()) { drawGsi(); return; }
    var s = document.createElement('script'); s.src = GIS_SRC; s.async = true;
    s.onload = function(){ if (gsiReady()) drawGsi(); else loginFail(); };
    s.onerror = loginFail;
    document.head.appendChild(s);
  });

  // ---- 記事タブ ----
  function fmtDay(s){ var d = s ? new Date(s) : null; return d && !isNaN(d) ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : ''; }
  function stateOf(a){ return a.moderated ? 'moderated' : (STATE_LABEL[a.state] ? a.state : 'published'); }
  function matches(a){
    var q = ($('me-q').value || '').trim().toLowerCase();
    if (filter !== 'all' && stateOf(a) !== filter) return false;
    if (!q) return true;
    if (String(a.title || '').toLowerCase().indexOf(q) >= 0) return true;
    return (a.tags || []).some(function(t){ return String(t).toLowerCase().indexOf(q) >= 0; });
  }
  function sorted(list){
    var k = $('me-sort').value;
    var day = function(a){ return String(a.publishedAt || a.modifiedAt || ''); };
    return list.slice().sort(function(a, b){
      if (k === 'views') return (b.views || 0) - (a.views || 0);
      if (k === 'likes') return (b.likes || 0) - (a.likes || 0);
      if (k === 'old') return day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : 0;
      return day(a) < day(b) ? 1 : day(a) > day(b) ? -1 : 0;
    });
  }
  function count(st){ return all.filter(function(a){ return st === 'all' || stateOf(a) === st; }).length; }
  function drawFilter(){
    var box = $('me-filter'); box.textContent = '';
    var list = [['all', 'すべて'], ['published', '公開中'], ['private', '非公開'], ['pending', '公開待ち']];
    if (count('moderated')) list.push(['moderated', '運営が非表示']);   // 在る時だけ
    if (!list.some(function(f){ return f[0] === filter; })) filter = 'all';
    list.forEach(function(f){
      var b = document.createElement('button'); b.type = 'button'; b.className = 'chip';
      b.setAttribute('aria-pressed', f[0] === filter ? 'true' : 'false');
      b.textContent = f[1] + ' ' + count(f[0]);
      b.addEventListener('click', function(){ filter = f[0]; drawFilter(); drawList(); });
      box.appendChild(b);
    });
  }
  function menuItem(ul, label, fn, href){
    var li = document.createElement('li'), el;
    if (href) { el = document.createElement('a'); el.href = href; el.rel = 'noopener'; }
    else { el = document.createElement('button'); el.type = 'button'; el.addEventListener('click', fn); }
    el.textContent = label; li.appendChild(el); ul.appendChild(li);
  }
  function closeMenus(except){
    Array.prototype.forEach.call(document.querySelectorAll('.row-menu[open]'), function(d){ if (d !== except) d.open = false; });
  }
  function rowNote(a){
    if (a.moderated) return '運営が非表示にしたため、公開にしても運営が戻すまで配信されません。';
    if (a.state === 'pending' && gate.length) return 'gate';
    return '';
  }
  function drawRow(a){
    var li = document.createElement('li'); li.className = 'row'; li.dataset.id = a.publicId;
    var ck = document.createElement('label'); ck.className = 'row-check';
    if (selecting) {
      var c = document.createElement('input'); c.type = 'checkbox'; c.checked = !!chosen[a.publicId];
      c.setAttribute('aria-label', '選ぶ：' + (a.title || a.publicId));
      c.addEventListener('change', function(){ chosen[a.publicId] = c.checked; drawBulk(); });
      ck.appendChild(c);
    }
    li.appendChild(ck);
    var body = document.createElement('div'); body.className = 'row-body';
    var h = document.createElement('p'); h.className = 'row-title'; h.textContent = a.title || a.publicId; body.appendChild(h);
    var meta = document.createElement('p'); meta.className = 'row-meta';
    var st = stateOf(a);
    var badge = document.createElement('span'); badge.className = 'badge badge-' + st;
    badge.textContent = st === 'moderated' ? '運営が非表示' : STATE_LABEL[st]; meta.appendChild(badge);
    [['閲覧', a.views], ['スキ', a.likes], ['ブックマーク', a.bookmarks]].forEach(function(n){
      var s = document.createElement('span'); s.textContent = n[0] + ' ' + (n[1] || 0); meta.appendChild(s);
    });
    var day = fmtDay(a.publishedAt || a.modifiedAt);
    if (day) { var d = document.createElement('span'); d.textContent = day; meta.appendChild(d); }
    body.appendChild(meta);
    var note = rowNote(a);
    if (note) {
      var p = document.createElement('p'); p.className = 'row-note';
      if (note === 'gate') {
        p.appendChild(document.createTextNode('公開するには' + gate.map(function(g){ return GATE_LABEL[g] || g; }).join('と') + 'の設定が要ります。'));
        var go = document.createElement('a'); go.href = '/me?tab=settings'; go.textContent = '設定を開く';
        p.appendChild(go);
      } else p.textContent = note;
      body.appendChild(p);
    }
    li.appendChild(body);
    var menu = document.createElement('details'); menu.className = 'row-menu';
    var sum = document.createElement('summary'); sum.textContent = '…'; sum.setAttribute('aria-label', 'メニュー：' + (a.title || a.publicId));
    menu.appendChild(sum);
    var ul = document.createElement('ul'); ul.className = 'row-menu-box';
    if (a.state === 'published') menuItem(ul, '非公開にする', function(){ setVisibility([a.publicId], false); });
    else menuItem(ul, '公開する', function(){ setVisibility([a.publicId], true); });
    menuItem(ul, 'アプリで編集', null, APP_EDIT);
    var live = a.state === 'published' && !a.moderated && ARTICLE_RE.test(String(a.url || ''));
    if (live) menuItem(ul, '記事を開く', null, a.url);
    if (ARTICLE_RE.test(String(a.url || ''))) menuItem(ul, 'URL をコピー', function(){ copyUrl(a.url); });
    menu.appendChild(ul);
    menu.addEventListener('toggle', function(){ if (menu.open) closeMenus(menu); });
    li.appendChild(menu);
    return li;
  }
  function drawList(){
    var ul = $('me-list'), empty = $('me-empty'); ul.textContent = '';
    var list = sorted(all.filter(matches));
    list.forEach(function(a){ ul.appendChild(drawRow(a)); });
    empty.hidden = list.length > 0;
    empty.textContent = all.length ? '条件に合う記事はありません。' : 'まだ記事はありません。アプリで書いて push すると、ここに並びます。';
  }
  function picked(){ return Object.keys(chosen).filter(function(k){ return chosen[k]; }); }
  function drawBulk(){
    var n = picked().length;
    $('me-bulk').hidden = !selecting;
    $('me-bulk-count').textContent = n + '件を選択中';
    $('me-bulk-pub').disabled = $('me-bulk-priv').disabled = !n;
  }
  function copyUrl(u){
    closeMenus(null);
    if (!navigator.clipboard) { setError('コピーできませんでした。記事を開いて、アドレスをコピーしてください。'); return; }
    navigator.clipboard.writeText(u).then(function(){ setError(''); setStatus('URL をコピーしました。'); },
      function(){ setError('コピーできませんでした。記事を開いて、アドレスをコピーしてください。'); });
  }
  function setVisibility(ids, publish){
    closeMenus(null); setError(''); setStatus('');
    var btns = [$('me-bulk-pub'), $('me-bulk-priv')]; btns.forEach(function(b){ b.disabled = true; });
    api('/publish/visibility', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids, publish: publish }) })
      .then(function(r){
        if (r.status === 401) { showLogin('ログインが切れています。もう一度ログインしてください。'); return; }
        if (r.status === 404) { showOff(); return; }
        if (r.status === 429) { setError('操作が多すぎます。時間をおいて、もう一度お試しください。'); return; }
        if (!r.ok) { setError('変更できませんでした。時間をおいて、もう一度お試しください。'); return; }
        return r.json().then(function(d){
          var res = (d && d.results) || [], ok = 0, wait = 0, held = 0;
          if (Array.isArray(d.gate)) gate = d.gate;
          res.forEach(function(x){
            if (x.error) return;
            all.forEach(function(a){ if (a.publicId === x.publicId) a.state = x.state; });
            ok++; if (x.state === 'pending') wait++; if (x.moderated) held++;
          });
          chosen = {};
          var msg = !publish ? ok + '件を非公開にしました。'
            : wait ? wait + '件を公開待ちにしました。'
            : ok + '件を公開しました。';
          if (held) msg += held + '件は運営が戻すまで配信されません。';
          if (ok < res.length) setError((res.length - ok) + '件は変更できませんでした。読み直してから、もう一度お試しください。');
          setStatus(msg);
          drawFilter(); drawList();
        });
      }).catch(function(){ setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); })
      .then(function(){ drawBulk(); });
  }
  $('me-q').addEventListener('input', drawList);
  $('me-sort').addEventListener('change', drawList);
  $('me-select').addEventListener('click', function(){
    selecting = !selecting; chosen = {};
    this.setAttribute('aria-pressed', selecting ? 'true' : 'false');
    drawBulk(); drawList();
  });
  $('me-bulk-pub').addEventListener('click', function(){ setVisibility(picked(), true); });
  $('me-bulk-priv').addEventListener('click', function(){ setVisibility(picked(), false); });
  document.addEventListener('keydown', function(e){
    if (e.key !== 'Escape') return;
    var open = document.querySelector('.row-menu[open]');
    if (open) { open.open = false; open.querySelector('summary').focus(); }
  });
  document.addEventListener('click', function(e){
    Array.prototype.forEach.call(document.querySelectorAll('.row-menu[open]'), function(d){ if (!d.contains(e.target)) d.open = false; });
  });

  function loadPosts(){
    return api('/publish/articles').then(function(r){
      if (r.status === 401) { showLogin('ログインが切れています。もう一度ログインしてください。'); return; }
      if (r.status === 404) { showOff(); return; }
      if (!r.ok) { setError('一覧を読めませんでした。時間をおいて、再読み込みしてください。'); return; }
      return r.json().then(function(d){
        all = (d && d.articles) || []; gate = (d && d.gate) || [];
        $('me-posts').hidden = false;
        drawFilter(); drawBulk(); drawList();
      });
    }).catch(function(){ setError('通信に失敗しました。時間をおいて、再読み込みしてください。'); });
  }
  // 数字・設定のタブは #962 step4 で足す (それまでは記事のタブと同じ口で切り替えの on/off だけを見る)
  function start(){
    if (TAB === 'posts') return loadPosts();
    return api('/me/settings').then(function(r){
      if (r.status === 401) showLogin('ログインが切れています。もう一度ログインしてください。');
      else if (r.status === 404) showOff();
      else $('me-' + TAB).hidden = false;
    }).catch(function(){ setError('通信に失敗しました。時間をおいて、再読み込みしてください。'); });
  }
  if (getKey()) start(); else $('me-login').hidden = false;
})();`;
}
