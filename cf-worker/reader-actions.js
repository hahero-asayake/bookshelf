// 記事のページのスキ・ブックマークの枠 (イシュー#979・計画の決め2 §2 案B)。
// 記事のページ (端末が組んだ静的 HTML) は script 無しのまま。</article> の直前に同じオリジンの枠
// (iframe /reader-actions?a=<名前>/<publicId>) を1つ差し込み、記事のページの CSP には frame-src の道1本だけを足す。
// 枠の中では script (/reader-actions.js・外ファイル) が動き、押してもページは移らない (その場で付く/外れる)。
// 鍵が無い時は枠の中で Google のログイン→ hub の /session→ 押した操作を続ける。
// script が動かない時は字のリンク (target=_top で /like?add=・管理画面の「ブックマークした記事」。/bookmarks は #979 で無くした) のまま。
// 記事を決めるのは枠の URL の ?a= だけ (記事の HTML から枠の中は触れない・script は自分の枠の DOM だけを触る)。
// 数は枠が hub から読む＝記事の HTML に数を入れない (配信は D1 を読まない)。
// 見た目 (イシュー#1005・ハヘロの決め 問1＝A)：アイコン＋字＋数の札。押すと記事のテーマの差し色で塗る。
// 枠は別の文書で記事の CSS 変数を受け継がない＝記事の <html data-color> を枠の URL の ?c= で渡し、枠は配色の写し
// (READER_COLOR_TOKENS・js/publish-article-generator.js の ARTICLE_COLOR_TOKENS の写し) から同じ変数を組む。
// 写しは tests/unit/reader-actions-1005.test.js が generator の値と字のまま突き合わせる。
import { reportPageCsp } from './report-page.js';
import { HUB_KEY_STORE_JS } from './hub-key-store.js';

// /reader-actions.js の版 (古い script が max-age=3600 で残るため、読み方を変えたら必ず上げる)。
// 差し込んだ記事のページの ETag の印 (.ra<版>) にも使う＝差し込み方を変えた時も上げる
// (2: #1005 の鍵の置き場と、記事の HTML の meta の CSP にも frame-src を足す形・#979 step5。本番で枠が塞がれた 1 の形を受けた端末を 304 で残さない)。
// (3: #1005 の札の見た目・枠の URL に ?c= (記事の配色) を足した)。
export const READER_ACTIONS_SCRIPT_VERSION = 3;
// 枠は左右へ 4px はみ出す (枠の中の段の余白 4px は focus の輪の分＝札の左の端を記事の本文の左の端に揃える・#1005)。
// 枠の高さ (決め打ち)。ボタンの行 (44px)・ログインのボタン (44px)・知らせの1行が入る高さ。
export const READER_FRAME_HEIGHT = 168;
export const READER_FRAME_TITLE = 'スキとブックマーク';

const ARTICLE_RE = /^[a-z0-9-]{3,30}\/[0-9A-Za-z]{10}$/;
const ARTICLE_END_RE = /<\/article>(\s*)<footer class="pub-footer">/g;
const META_CSP_RE = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)("\s*\/?>)/gi;
const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i;
const HTML_COLOR_RE = /<html\b[^>]*\sdata-color="([a-z-]{1,20})"/i;

// 記事の配色の写し (js/publish-article-generator.js の ARTICLE_COLOR_TOKENS から、枠が使う6つ)。
// 既定 (?c= が無い・知らない値) は generator と同じ aqua-white (js/publish-article-store.js の ARTICLE_DEFAULT_COLOR)。
export const READER_DEFAULT_COLOR = 'aqua-white';
export const READER_COLOR_TOKENS = {
    'reads-white': { surface: '#f6f5f1', txt: '#1c1c1a', sub: '#5c5c57', line: '#e4e2dc', acc: '#0b5c47', accT: '#ffffff' },
    'gold-dark': { surface: '#26231f', txt: '#efe9df', sub: '#b7ab97', line: '#847761', acc: '#c99a3a', accT: '#1c1a17' },
    'gold-white': { surface: '#f2f0ea', txt: '#2e2a24', sub: '#786c54', line: '#ded5c1', acc: '#906e28', accT: '#ffffff' },
    'gold-comp': { surface: '#c0cde8', txt: '#25272d', sub: '#4c576e', line: '#94acdb', acc: '#7b5e22', accT: '#ffffff' },
    'aqua-dark': { surface: '#1b2338', txt: '#e8ecf5', sub: '#a9b3c9', line: '#6375a8', acc: '#6fb2e6', accT: '#0c1220' },
    'aqua-white': { surface: '#eaeff2', txt: '#24292e', sub: '#596f80', line: '#c1d2de', acc: '#2177bb', accT: '#ffffff' },
    'aqua-comp': { surface: '#e8d1c0', txt: '#2d2825', sub: '#6b594b', line: '#dbb394', acc: '#1c69a5', accT: '#ffffff' },
    'lime-dark': { surface: '#18251b', txt: '#e6efe4', sub: '#a7bba3', line: '#5e7c64', acc: '#8fd15a', accT: '#132015' },
    'lime-white': { surface: '#edf2ea', txt: '#282e24', sub: '#607351', line: '#cedec1', acc: '#4d8024', accT: '#ffffff' },
    'lime-comp': { surface: '#d6c0e8', txt: '#29252d', sub: '#5f4d6e', line: '#bb94db', acc: '#416c1e', accT: '#ffffff' },
    'rose-dark': { surface: '#241b2c', txt: '#ece3f2', sub: '#b8a9c4', line: '#7f6a89', acc: '#e37fa0', accT: '#1a1420' },
    'rose-white': { surface: '#f2eaed', txt: '#2e2427', sub: '#895f6d', line: '#dec1ca', acc: '#d23368', accT: '#ffffff' },
    'rose-comp': { surface: '#c0e8da', txt: '#252d2a', sub: '#49695e', line: '#94dbc3', acc: '#c32a5d', accT: '#ffffff' }
};
// 枠の字は記事の本文と同じ書体 (= /top の body・js/publish-article-generator.js の ARTICLE_FONT_SANS)。
export const READER_FONT_SANS = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';

// ?c= を配色の名前にする (知らない値は既定)。
export function parseReaderColor(c) {
    const s = String(c == null ? '' : c);
    return Object.prototype.hasOwnProperty.call(READER_COLOR_TOKENS, s) ? s : READER_DEFAULT_COLOR;
}

// 札のアイコン (Lucide の heart・bookmark。押した後は CSS で塗る)。
const ICON_ATTR = 'width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
const ICON_HEART = `<svg class="ra-ic" ${ICON_ATTR}><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`;
const ICON_MARK = `<svg class="ra-ic" ${ICON_ATTR}><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>`;

// ?a= の形を見る (合わなければ '')。
export function parseReaderArticle(a) {
    const s = String(a == null ? '' : a);
    return ARTICLE_RE.test(s) ? s : '';
}

// 枠のページの CSP: /like と同じ組み (自ホストの script・Google のログイン・hub) に、同じオリジンの中でだけ枠にできる印を足す。
export function readerActionsCsp(hubApiOrigin) {
    return `${reportPageCsp(hubApiOrigin)}; frame-ancestors 'self'`;
}

// 記事のページの </article> の直前に枠を1つ足す。当てる所 (</article> の直後に <footer class="pub-footer">) が
// ちょうど1か所の時だけ。当たらない・2か所以上・名前や publicId の形が違う・既に在る時は素通し。
export function withReaderActionsFrame(html, username, publicId, origin) {
    if (typeof html !== 'string' || !html) return html;
    const a = parseReaderArticle(`${username}/${publicId}`);
    if (!a) return html;
    const hits = html.match(ARTICLE_END_RE);
    if (!hits || hits.length !== 1) return html;
    if (html.includes('class="pp-reader"')) return html;
    // 端末が組んだ記事の HTML は <meta http-equiv="Content-Security-Policy"> (default-src 'none'・frame-src 無し) を持つ
    // (js/publish-article-generator.js)。応答のヘッダと meta の両方が効く＝meta にも同じ道1本を足さないと枠が塞がれる
    // (#979 step5 の本番で見つけた)。meta が2つ以上・既に frame-src を持つ・origin の形が違う時は差し込まない (素通し)。
    const metas = html.match(META_CSP_RE) || [];
    if (metas.length > 1) return html;
    let page = html;
    if (metas.length === 1) {
        if (/frame-src/i.test(metas[0]) || !ORIGIN_RE.test(String(origin || ''))) return html;
        page = html.replace(META_CSP_RE, (m, head, content, tail) => `${head}${content}; frame-src ${origin}/reader-actions${tail}`);
    }
    // 記事の配色 (<html data-color>) を枠へ ?c= で渡す (#1005)。知らない値・無い時は付けない (枠は既定の配色)。
    const cm = html.match(HTML_COLOR_RE);
    const c = cm && Object.prototype.hasOwnProperty.call(READER_COLOR_TOKENS, cm[1]) ? `&amp;c=${cm[1]}` : '';
    const frame = `<iframe class="pp-reader" src="/reader-actions?a=${a}${c}" title="${READER_FRAME_TITLE}" loading="lazy" style="display:block;width:calc(100% + 8px);height:${READER_FRAME_HEIGHT}px;border:0;margin:24px -4px 0;background:transparent"></iframe>\n`;
    return page.replace(ARTICLE_END_RE, (m, sp) => `${frame}</article>${sp}<footer class="pub-footer">`);
}

// 差し込んだページの ETag (R2 の版のままだと、差し込む前のページを持つ端末が 304 で古いまま残るため印を足す)。
// 枠の版が変わったら .ra<版> を上げる。
export function readerActionsEtag(etag) {
    const s = String(etag || '');
    return /"$/.test(s) ? s.replace(/"$/, `.ra${READER_ACTIONS_SCRIPT_VERSION}"`) : s;
}

const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// 枠のページ。a が形に合わなければ null (配る側が 404)。数も鍵も持たない (誰が開いても同じ HTML)。
export function renderReaderActions({ a = '', c = '', googleClientId = '' } = {}) {
    const art = parseReaderArticle(a);
    if (!art) return null;
    const t = READER_COLOR_TOKENS[parseReaderColor(c)];
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${READER_FRAME_TITLE}</title>
<style>
  :root{--surface:${t.surface};--txt:${t.txt};--sub:${t.sub};--line:${t.line};--acc:${t.acc};--acc-t:${t.accT}}
  *{box-sizing:border-box}
  html,body{margin:0;background:transparent;color:var(--txt);font-family:${READER_FONT_SANS};font-size:16px;line-height:1.7}
  .ra-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:4px}
  .ra-btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:22px;background:var(--surface);color:var(--txt);font:inherit;font-weight:600;line-height:1;text-decoration:none;cursor:pointer;transition:border-color .15s,background-color .15s}
  .ra-ic{color:var(--acc);flex:none}
  .ra-btn:hover{border-color:var(--acc)}
  .ra-btn:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
  .ra-btn[aria-pressed="true"]{background:var(--acc);border-color:var(--acc);color:var(--acc-t)}
  .ra-btn[aria-pressed="true"] .ra-ic{color:var(--acc-t);fill:currentColor}
  .ra-btn:disabled{opacity:.6;cursor:default}
  .ra-n:empty{display:none}
  .ra-sub{display:inline-flex;align-items:center;min-height:44px;color:var(--sub)}
  .ra-sub:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
  .ra-hint{margin:0 0 8px;color:var(--sub);font-size:14px}
  #ra-login{padding:4px}
  #gsi-btn-wrap{min-height:44px}
  #ra-status{margin:8px 0 0;min-height:1.4em}
  [hidden]{display:none !important}
</style>
</head>
<body>
<div id="ra-root" data-google-client-id="${esc(googleClientId)}">
  <div id="ra-row" class="ra-row">
    <a id="ra-like-link" class="ra-btn" href="/like?add=${art}" target="_top" rel="nofollow">${ICON_HEART}スキ</a>
    <button id="ra-like" class="ra-btn" type="button" aria-pressed="false" hidden>${ICON_HEART}<span>スキ</span><span id="ra-like-n" class="ra-n"></span></button>
    <a id="ra-bm-link" class="ra-btn" href="/me?tab=bookmarks" target="_top" rel="nofollow">${ICON_MARK}ブックマーク</a>
    <button id="ra-bm" class="ra-btn" type="button" aria-pressed="false" hidden>${ICON_MARK}<span id="ra-bm-t">ブックマーク</span></button>
    <a id="ra-likers" class="ra-sub" href="/like?a=${art}" target="_top" hidden>スキした人（<span id="ra-likers-n"></span>人）</a>
  </div>
  <div id="ra-login" hidden>
    <p id="ra-hint" class="ra-hint">スキとブックマークには、Asayake アカウントのログインが要ります。</p>
    <div id="gsi-btn-wrap"></div>
  </div>
  <p id="ra-status" role="status" aria-live="polite"></p>
</div>
<script src="/reader-actions.js?v=${READER_ACTIONS_SCRIPT_VERSION}" defer></script>
</body>
</html>`;
}

// 枠の script。記事は自分の URL の ?a= だけで決める。触るのは自分の文書 (document) の DOM だけ。
// 鍵は読む場の他のページと同じ bookshelf.hub.bookmarksKey。出し入れは hub-key-store.js の片だけ (localStorage・イシュー#1005)。
// 他のタブでログイン・ログアウトした時は (hub:session・hub:logout の remote) 状態を読み直す。
export function renderReaderActionsScript(hubApiOrigin) {
    return `(function(){
  'use strict';
  var HUB = ${JSON.stringify(String(hubApiOrigin || ''))};
  ${HUB_KEY_STORE_JS}
  var a = ''; try { a = new URLSearchParams(location.search).get('a') || ''; } catch(_) {}
  if (!/^[a-z0-9-]{3,30}\\/[0-9A-Za-z]{10}$/.test(a)) return;
  var ARTICLE = 'https://bookshelf.asayake.org/' + a + '/';
  var root = document.getElementById('ra-root');
  var clientId = root ? (root.getAttribute('data-google-client-id') || '') : '';
  var state = { like: false, bm: false, count: 0 };
  var pending = '';
  function $(id){ return document.getElementById(id); }
  function show(id, on){ var el = $(id); if (el) el.hidden = !on; }
  function say(msg){ var el = $('ra-status'); if (el) el.textContent = msg || ''; }
  var getKey = hubKeys.key, setKey = hubKeys.setKey, dropKey = hubKeys.drop;
  function auth(h){ var k = getKey(); if (k) h['Authorization'] = 'Bearer ' + k; return h; }
  function paint(){
    var like = $('ra-like'), bm = $('ra-bm');
    if (like) like.setAttribute('aria-pressed', state.like ? 'true' : 'false');
    if (bm) {
      bm.setAttribute('aria-pressed', state.bm ? 'true' : 'false');
      var bt = $('ra-bm-t'); if (bt) bt.textContent = state.bm ? 'ブックマーク済' : 'ブックマーク';
    }
    var n = $('ra-like-n'); if (n) n.textContent = state.count > 0 ? String(state.count) : '';
    var ln = $('ra-likers-n'); if (ln) ln.textContent = String(state.count);
    show('ra-likers', state.count > 0);
  }
  // スキ・ブックマークはログインした人だけ (ハヘロ 2026-12-20・#1005)。鍵が無ければ札の段を出さず、同じ場所にログインのボタンを出す。
  // 開いた時・他のタブでログアウトした時は what=''。鍵が切れていた (401) 時は what＝押した操作で、ログインの後に続ける (#979 の流れ)。
  function needLogin(what){
    pending = what; dropKey();
    var h = $('ra-hint');
    if (h) h.textContent = what ? 'ログインが切れました。ログインし直すと、押した操作を続けます。' : 'スキとブックマークには、Asayake アカウントのログインが要ります。';
    show('ra-row', false);
    show('ra-login', true);
    say('');
    initGsi();
  }
  function failed(res, what){
    if (res.status === 401) { needLogin(what); return; }
    if (res.status === 404) { say('この記事は見つかりませんでした。'); return; }
    if (res.status === 429) { say('操作が多すぎます。時間をおいて、もう一度お試しください。'); return; }
    say('うまくいきませんでした。時間をおいて、もう一度お試しください。');
  }
  function readLike(){
    return fetch(HUB + '/community/stars?articleUrl=' + encodeURIComponent(ARTICLE), { headers: auth({}) })
      .then(function(res){ if (!res.ok) return null; return res.json(); })
      .then(function(d){ if (d) { state.count = Number(d.count) || 0; state.like = !!d.on; } });
  }
  function readBm(){
    if (!getKey()) return Promise.resolve();
    return fetch(HUB + '/community/me/bookmarks', { headers: auth({}) })
      .then(function(res){ if (res.status === 401) { dropKey(); return null; } return res.ok ? res.json() : null; })
      .then(function(d){
        if (!d || !d.bookmarks) return;
        state.bm = d.bookmarks.some(function(b){ return b && b.url === ARTICLE; });
      });
  }
  function readAll(){ return Promise.all([readLike(), readBm()]).then(paint); }
  function showRow(){ show('ra-login', false); show('ra-row', true); }
  // 他のタブでログイン・ログアウトした時は、札の段とログインのボタンを入れ替えて読み直す
  function onRemote(e){ if (!(e.detail && e.detail.remote)) return; if (getKey()) showRow(); else needLogin(''); state.like = false; state.bm = false; readAll(); }
  document.addEventListener('hub:session', onRemote);
  document.addEventListener('hub:logout', onRemote);
  function send(what, btn){
    if (!getKey()) { needLogin(what); return Promise.resolve(); }
    var like = what === 'like';
    var on = like ? !state.like : !state.bm;
    if (btn) btn.disabled = true;
    say('');
    return fetch(HUB + (like ? '/community/stars' : '/community/bookmarks'), {
      method: 'PUT',
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ articleUrl: ARTICLE, on: on })
    }).then(function(res){
      if (btn) btn.disabled = false;
      if (!res.ok) { failed(res, what); return; }
      return res.json().then(function(d){
        if (like) { state.like = !!d.on; if (typeof d.count === 'number') state.count = d.count; }
        else state.bm = !!d.on;
        paint();
        say(like ? (d.on ? 'スキしました。' : 'スキを外しました。') : (d.on ? 'ブックマークしました。' : 'ブックマークを外しました。'));
      });
    }).catch(function(){ if (btn) btn.disabled = false; say('通信に失敗しました。時間をおいて、もう一度お試しください。'); });
  }
  function onCredential(resp){
    fetch(HUB + '/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: resp.credential })
    }).then(function(r){ if (!r.ok) throw new Error('login failed'); return r.json(); })
      .then(function(data){
        setKey(data.key);
        showRow();
        var what = pending; pending = '';
        return readAll().then(function(){
          // ログインの前に押した操作を続ける (既に付いていれば付け直さない)
          if (what === 'like' && !state.like) return send('like', $('ra-like'));
          if (what === 'bm' && !state.bm) return send('bm', $('ra-bm'));
        });
      })
      .catch(function(){ say('ログインに失敗しました。もう一度お試しください。'); });
  }
  var gsiInit = false;
  function gsiReady(){ return !!(window.google && google.accounts && google.accounts.id); }
  function initGsi(){
    if (gsiInit || !clientId) return;
    if (!gsiReady()) { loadGsi(); return; }
    gsiInit = true;
    google.accounts.id.initialize({ client_id: clientId, callback: onCredential });
    var wrap = $('gsi-btn-wrap');
    if (wrap) google.accounts.id.renderButton(wrap, { theme: 'outline', size: 'large', text: 'signin_with' });
  }
  var gsiLoading = false;
  function loadGsi(){
    if (gsiLoading) return;
    gsiLoading = true;
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = function(){ initGsi(); };
    s.onerror = function(){ say('ログインの読み込みに失敗しました。時間をおいて、もう一度お試しください。'); };
    document.head.appendChild(s);
  }

  // script が動いた＝字のリンクをボタンに替える
  show('ra-like-link', false); show('ra-bm-link', false);
  show('ra-like', true); show('ra-bm', true);
  var lb = $('ra-like'); if (lb) lb.addEventListener('click', function(){ send('like', lb); });
  var bb = $('ra-bm'); if (bb) bb.addEventListener('click', function(){ send('bm', bb); });
  if (!getKey()) needLogin('');
  readAll().catch(function(){});
})();`;
}
