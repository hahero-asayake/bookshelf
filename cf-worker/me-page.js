// ハブの管理画面 (bookshelf.asayake.org/me・イシュー#962・GitHub 型の分担の4本目・09 §11.12-v3・ADR-230)。
// 型は /bookmarks・/like (bookmarks-page.js): このページだけ専用の CSP で GIS と hub への通信を許す。
// 配信は bookshelf-cdn.js (read-only・認証なし) 側に置く。このファイルは HTML/JS の文字列を組むだけ (書き込み・秘匿情報は持たない)。
// データはページの script が hub (asayake-hub.js の GET /publish/articles・POST /publish/visibility・GET /me/stats・
// GET /me/settings 等) へ別オリジンで fetch する。どれも切り替え PUSH_SPLIT の裏＝off の人は 404 で、その時は2文の知らせだけを出す。
// ページ自体は noindex で、どこからもリンクしない (/top のメニューの行は /session の pushSplit が true の人だけ)。
//
// ログインの鍵は /bookmarks・/like・/top と同じ sessionStorage の bookshelf.hub.bookmarksKey と bookshelf.hub.me (同じタブで共有)。
// GIS の script は「ログイン」を押した時に初めて読む (#954 の作り)。タブは /me?tab=posts|stats|settings で開き直せる。
// 頭と色は hub-chrome.js の入口の形 (HUB_ENTRY_CSS・/top と同じ)。頭の右のログインの入口とアイコンのメニューは /top の部品
// (top-page.js の HUB_LOGIN_CSS・hubLoginLead・HUB_LOGIN_SCRIPT) をそのまま使う。ページの中の「ログイン」とは hub:session・hub:logout の知らせで合わせる。

import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml } from './hub-chrome.js';
import { reportPageCsp } from './report-page.js';
import { LINK_KIND_BY_HOST } from './profile-part.js';
import { HUB_INITIAL_JS, HUB_LOGIN_CSS, HUB_LOGIN_SCRIPT, hubLoginConf, hubLoginLead } from './top-page.js';

// /me.js の版 (古い script が max-age=3600 で残るため、読み方を変えたら必ず上げる)
export const ME_SCRIPT_VERSION = 7;

// タブ (並び順もこの順)。?tab= が無い・知らない値は記事
export const ME_TABS = Object.freeze([['posts', '記事'], ['stats', '数字'], ['settings', '設定'], ['likes', 'スキした記事'], ['bookmarks', 'ブックマークした記事']]);
// 読む人の一覧のタブ (イシュー#979)。記事を書かない人 (公開の切り替えが off・公開していない人) も開ける＝公開の欄は読まない。
// 口は GET /community/me/likes・/community/me/bookmarks (本人だけ)。20本ずつ出し、続きは「もっと見る」。外すのはその場で。
export const ME_READ_TABS = Object.freeze({
    likes: { path: '/community/me/likes', field: 'likes', put: '/community/stars', off: 'スキを外す', done: 'スキを外しました。', empty: 'スキした記事はまだありません。' },
    bookmarks: { path: '/community/me/bookmarks', field: 'bookmarks', put: '/community/bookmarks', off: 'ブックマークを外す', done: 'ブックマークを外しました。', empty: 'ブックマークした記事はまだありません。' }
});
export const ME_READ_PAGE = 20;
export function meTab(raw) {
    const t = String(raw || '');
    return ME_TABS.some(([id]) => id === t) ? t : 'posts';
}

// 「アプリで編集」の行き先 (#962 step4 で決めた形)＝アプリの入口 (hub-chrome.js の HUB_ACTION_WRITE・同じアプリ) + '#/publish?pid=<publicId>'。
// 今のアプリ (js/router.js) はこの hash をどの route にも当てず main (ホーム) に着く (#/publish/<id> はアプリの記事の id で別物＝
// '/publish/' の後に '?' が来るので当たらない)。publicId で記事を開く道は続きの⑦で router に足す (07_残検討事項)。
export const APP_EDIT_BASE = HUB_ACTION_WRITE.href;
export function appEditUrl(publicId) {
    return `${APP_EDIT_BASE}#/publish?pid=${encodeURIComponent(String(publicId || ''))}`;
}

// URL の名前を変えた時の注記。配信 (bookshelf-cdn.js) は旧い名前のレコードに movedTo を持つ時、同じ道のまま新しい名前へ 301 で送る。
// 旧い名前は解放されず他の人は取れない (asayake-hub.js handleUsername)。
export const ME_RENAME_NOTE = '前の URL は新しい URL へ転送されます。前の名前は人に渡りません。';

// 切り替えが off の人 (データの口が 404) に出す知らせ (2文・#948)
export const ME_OFF_TEXT = '管理画面はまだ使えません。記事の公開は、アプリの公開の画面で行います。';

// 許す通信は /bookmarks と同じ (自ホストの script・GIS・hub)。同じ関数を使い、字を2か所に持たない。
export function mePageCsp(hubApiOrigin) {
    return reportPageCsp(hubApiOrigin);
}

const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function renderMePage({ tab = '', googleClientId = '', hubApiOrigin = '' } = {}) {
    const lead = hubLoginLead(hubLoginConf({ GOOGLE_CLIENT_ID: googleClientId, HUB_API_ORIGIN: hubApiOrigin }));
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
  :root{--me-av:#9fb4a6;--me-edge:#c8c6bf;--me-white:#fff;--me-shadow:rgba(0,0,0,.12);--me-wait-bg:#fdf3e1;--me-mod-bg:#fbe9e9;--me-mod-line:#efc6c6;--me-wait-line:#ead7ae;--me-pub-bg:#e6f1ec;--me-danger:#c23a3a;--me-pub-line:#b9d6c9;--me-mod-fg:#a02f2f;--me-wait-fg:#7a5200;--me-danger-line:#e3b4b4}

  ${HUB_ENTRY_CSS}
${HUB_LOGIN_CSS}  *{box-sizing:border-box}
  body{margin:0;background:var(--hub-bg);color:var(--hub-fg);font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;font-size:16px;line-height:1.6}
  [hidden]{display:none !important}
  .me-main{max-width:880px}
  h1{font-family:var(--hub-serif);font-size:24px;margin:0 0 8px}
  .me-tabs{display:flex;gap:4px;overflow-x:auto;box-shadow:inset 0 -1px 0 var(--hub-line);margin:0 0 16px}
  .me-tab{min-height:44px;display:inline-flex;align-items:center;padding:0 16px;white-space:nowrap;color:var(--hub-sub);text-decoration:none;font-weight:600;border-bottom:2px solid transparent}
  .me-tab[aria-current]{color:var(--hub-fg);border-bottom-color:var(--hub-fg)}
  .hint{font-size:14px;color:var(--hub-sub);margin:0 0 16px}
  .btn{min-height:44px;display:inline-flex;align-items:center;justify-content:center;padding:0 16px;border-radius:22px;border:1px solid var(--me-edge);background:var(--hub-bg);color:var(--hub-fg);font:inherit;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none}
  .btn-primary{background:var(--hub-fg);border-color:var(--hub-fg);color:var(--me-white)}
  .btn:disabled{opacity:.6;cursor:default}
  #me-error{font-size:14px;color:var(--me-danger);margin:0 0 12px}
  #me-error:empty{display:none}
  #me-status{font-size:14px;color:var(--hub-accent);background:var(--hub-soft);border:1px solid var(--hub-line);border-radius:8px;padding:8px 12px;margin:0 0 16px}
  #me-status:empty{display:none}
  #me-gsi{margin:8px 0 0;min-height:44px}
  .me-off{font-size:14px;margin:0 0 16px}
  .flt{display:grid;gap:8px;margin:0 0 8px}
  .flt input[type=search]{min-height:44px;font-size:16px;padding:8px 16px;border:1px solid var(--me-edge);border-radius:22px;background:var(--hub-bg);color:var(--hub-fg);width:100%}
  .flt-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .chips{display:flex;flex-wrap:wrap;gap:8px}
  .chip{min-height:36px;display:inline-flex;align-items:center;gap:8px;padding:0 12px;border:1px solid var(--me-edge);border-radius:18px;background:var(--hub-bg);color:var(--hub-fg);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
  .chip[aria-pressed=true]{background:var(--hub-fg);border-color:var(--hub-fg);color:var(--me-white)}
  .flt select{min-height:36px;font:inherit;font-size:14px;padding:0 8px;border:1px solid var(--me-edge);border-radius:8px;background:var(--hub-bg);color:var(--hub-fg)}
  .flt option{padding:0 4px;gap:8px}
  .bulk{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;margin:0 0 8px;background:var(--hub-soft);border:1px solid var(--hub-line);border-radius:8px;font-size:14px}
  .me-list{list-style:none;margin:0;padding:0;border-top:1px solid var(--hub-line)}
  .me-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--hub-line)}
  .me-row>a{flex:1 1 200px;min-height:44px;display:flex;align-items:center;color:var(--hub-fg)}
  .row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:start;padding:12px 0;border-bottom:1px solid var(--hub-line)}
  .row-check{grid-column:1;min-width:24px;min-height:44px;display:flex;align-items:center}
  .row-check input{width:20px;height:20px}
  .row-check:empty{display:none}
  .row-check:empty~.row-body{grid-column:1 / 3}
  .row-body{grid-column:2;min-width:0}
  .row-title{font-family:var(--hub-serif);font-size:16px;font-weight:700;margin:0;overflow-wrap:anywhere}
  .row-meta{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;font-size:14px;color:var(--hub-sub);margin:4px 0 0}
  .badge{display:inline-flex;align-items:center;padding:0 8px;border-radius:10px;font-size:12px;font-weight:700;border:1px solid var(--hub-line);color:var(--hub-fg);background:var(--hub-bg)}
  .badge-published{background:var(--me-pub-bg);border-color:var(--me-pub-line);color:var(--hub-accent)}
  .badge-pending{background:var(--me-wait-bg);border-color:var(--me-wait-line);color:var(--me-wait-fg)}
  .badge-moderated{background:var(--me-mod-bg);border-color:var(--me-mod-line);color:var(--me-mod-fg)}
  .row-note{font-size:14px;color:var(--hub-fg);margin:8px 0 0}
  .row-note a{color:var(--hub-accent)}
  .row-menu{grid-column:3;position:relative}
  .row-menu>summary{list-style:none;min-width:44px;min-height:44px;display:flex;align-items:center;justify-content:center;border:1px solid var(--hub-line);border-radius:8px;cursor:pointer;font-size:18px}
  .row-menu>summary::-webkit-details-marker{display:none}
  .row-menu-box{position:absolute;right:0;top:44px;z-index:5;min-width:200px;padding:4px 0;margin:0;list-style:none;background:var(--hub-bg);border:1px solid var(--me-edge);border-radius:12px;box-shadow:0 4px 16px var(--me-shadow)}
  .row-menu-box a,.row-menu-box button{display:flex;align-items:center;width:100%;min-height:44px;padding:0 16px;font:inherit;font-size:14px;color:var(--hub-fg);text-decoration:none;background:none;border:0;text-align:left;cursor:pointer}
  #me-empty{font-size:14px;color:var(--hub-sub);margin:16px 0}
  h2{font-size:16px;margin:24px 0 8px}
  .tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .tile{border:1px solid var(--hub-line);border-radius:8px;padding:8px 12px}
  .tile-k{font-size:14px;color:var(--hub-sub);margin:0}
  .tile-v{font-size:24px;font-weight:700;margin:0}
  .graph{display:flex;align-items:flex-end;gap:0;height:120px;border-bottom:1px solid var(--hub-line)}
  .graph span{flex:1 1 0;min-width:1px;border-left:1px solid var(--hub-bg);background:var(--hub-accent);border-radius:2px 2px 0 0}
  .graph-ends{display:flex;justify-content:space-between;font-size:12px;color:var(--hub-sub);margin:4px 0 0}
  .tbl-wrap{overflow-x:auto}
  .tbl{width:100%;border-collapse:collapse;font-size:14px}
  .tbl th,.tbl td{padding:8px;border-bottom:1px solid var(--hub-line);text-align:right;white-space:nowrap}
  .tbl th:first-child,.tbl td:first-child{text-align:left;white-space:normal;overflow-wrap:anywhere}
  .tbl th{font-size:14px;color:var(--hub-sub);font-weight:600}
  .set-row{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;border-bottom:1px solid var(--hub-line)}
  .set-val{color:var(--hub-sub);font-size:14px}
  .sw{appearance:none;-webkit-appearance:none;flex:none;margin:0;width:48px;height:28px;border-radius:14px;background:var(--me-edge);position:relative;cursor:pointer;transition:background .15s}
  .sw::before{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--me-white);transition:transform .15s}
  .sw:checked{background:var(--hub-accent)}
  .sw:checked::before{transform:translateX(20px)}
  .sw:focus-visible{outline:2px solid var(--hub-accent);outline-offset:2px}
  .sw:disabled{opacity:.6}
  .tbl a{color:var(--hub-fg)}
  #me-link-add{justify-self:start}
  .fld{display:grid;gap:4px;margin:12px 0 0;font-size:14px;font-weight:600}
  .fld input[type=text],.fld input[type=url],.fld textarea{font:inherit;font-size:16px;font-weight:400;padding:8px 12px;border:1px solid var(--me-edge);border-radius:8px;background:var(--hub-bg);color:var(--hub-fg);width:100%}
  .count{font-size:12px;color:var(--hub-sub);text-align:right;margin:4px 0 0}
  .set-avatar{display:flex;align-items:center;gap:12px}
  .set-avatar img,.avatar-empty{width:64px;height:64px;border-radius:50%;border:1px solid var(--hub-line);object-fit:cover}
  .avatar-empty{display:inline-flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:var(--me-white);background:var(--me-av);border-color:var(--me-av)}
  .vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  .links{list-style:none;margin:0;padding:0;display:grid;gap:8px}
  .links li{display:flex;gap:8px}
  #me-save{margin:16px 0 0}
  .set-acts{display:flex;flex-wrap:wrap;gap:8px}
  .btn-danger{color:var(--me-danger);border-color:var(--me-danger-line)}
  .leave{margin:12px 0 0;padding:12px;border:1px solid var(--me-danger-line);border-radius:8px;font-size:14px}
  .leave p{margin:0 0 8px}
  @media (min-width:900px){.flt{grid-template-columns:1fr auto}.tiles{grid-template-columns:repeat(4,minmax(0,1fr))}}
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE, lead })}
<main id="me-root" class="hub-main me-main" data-tab="${esc(cur)}" data-google-client-id="${esc(googleClientId)}">
  <h1>管理画面</h1>
  <nav class="me-tabs" aria-label="管理画面のタブ">${tabs}</nav>
  <section id="me-login" hidden>
    <p class="hint">管理画面には、Google のログインが要ります。</p>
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
  <section id="me-reads" aria-label="${esc((ME_TABS.find(([id]) => id === cur) || [])[1] || '')}" hidden>
    <ul id="me-reads-list" class="me-list"></ul>
    <p id="me-reads-empty" class="hint" hidden></p>
    <button type="button" class="btn" id="me-reads-more" hidden>もっと見る</button>
  </section>
  <section id="me-stats" aria-label="数字" hidden>
    <div class="chips" id="me-period" role="group" aria-label="期間" style="margin:0 0 8px">
      <button type="button" class="chip" data-p="28" aria-pressed="true">過去28日</button>
      <button type="button" class="chip" data-p="7" aria-pressed="false">過去7日</button>
      <button type="button" class="chip" data-p="all" aria-pressed="false">すべて</button>
    </div>
    <p class="hint" id="me-range"></p>
    <div class="tiles" id="me-totals"></div>
    <h2>日ごとの閲覧</h2>
    <div class="graph" id="me-graph" role="img" aria-label="日ごとの閲覧"></div>
    <p class="graph-ends"><span id="me-graph-from"></span><span id="me-graph-to"></span></p>
    <h2>記事ごとの数字</h2>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th scope="col">記事</th><th scope="col">閲覧</th><th scope="col">スキ</th><th scope="col">ブックマーク</th></tr></thead>
      <tbody id="me-stats-rows"></tbody>
    </table></div>
    <p class="hint" id="me-stats-empty" hidden>この期間に数えた記事はありません。</p>
    <p class="hint">公開中の記事だけを数えます。</p>
  </section>
  <section id="me-settings" aria-label="設定" hidden>
    <h2>公開</h2>
    <div class="set-row">
      <label for="me-auto">push 時に自動で公開</label>
      <input type="checkbox" id="me-auto" class="sw">
    </div>
    <div class="set-row">
      <span>Amazon アソシエイト タグ</span>
      <span class="set-val" id="me-tag"></span>
    </div>
    <p class="hint">タグはアプリの設定で変えます。</p>
    <h2>プロフィール</h2>
    <p class="hint" id="me-prof-note" hidden></p>
    <div id="me-prof">
      <div class="set-avatar">
        <img id="me-avatar" alt="" width="64" height="64" hidden>
        <span class="avatar-empty" id="me-avatar-empty" aria-hidden="true"></span>
        <label class="btn" for="me-avatar-file">アイコンを替える</label>
        <input type="file" id="me-avatar-file" accept="image/png,image/jpeg,image/webp" class="vh">
      </div>
      <label class="fld" for="me-name"><span>名前（<span id="me-name-max"></span>字まで）</span>
        <input type="text" id="me-name" autocomplete="off"></label>
      <label class="fld" for="me-bio"><span>自己紹介（<span id="me-bio-max"></span>字まで）</span>
        <textarea id="me-bio" rows="4"></textarea></label>
      <p class="count" id="me-bio-count"></p>
      <div class="fld"><span>リンク</span>
        <ul id="me-links" class="links"></ul>
        <button type="button" class="btn" id="me-link-add">＋ リンクを追加</button>
      </div>
    </div>
    <label class="fld" for="me-uname"><span>URL の名前</span>
      <input type="text" id="me-uname" autocomplete="off" spellcheck="false" maxlength="30"></label>
    <p class="hint">${ME_RENAME_NOTE}</p>
    <button type="button" class="btn btn-primary" id="me-save">保存</button>
    <h2>アカウント</h2>
    <div class="set-acts">
      <a class="btn" id="me-open-page" href="/top">自分のページを開く</a>
      <button type="button" class="btn" id="me-logout">ログアウト</button>
      <button type="button" class="btn btn-danger" id="me-leave">退会</button>
    </div>
    <div class="leave" id="me-leave-box" role="group" aria-label="退会の確かめ" hidden>
      <p>退会すると、公開した記事と自分のページは消え、元に戻せません。</p>
      <div class="set-acts">
        <button type="button" class="btn btn-danger" id="me-leave-go">退会する</button>
        <button type="button" class="btn" id="me-leave-cancel">キャンセル</button>
      </div>
    </div>
  </section>
  <script src="/me.js?v=${ME_SCRIPT_VERSION}"></script>
</main>
</body>
</html>`;
}

// /me.js: 鍵が在れば読む・無ければ「ログイン」→ GIS → /session → sessionStorage。インライン script は使わない (CSP)。
// 一覧の字は textContent で入れる。記事を開くリンクは公開中 (運営が隠していない) の記事の URL の形に合う時だけ出す
// (公開中でない記事は配信されず 404 のため)。
export function renderMeScript(hubApiOrigin) {
    return HUB_LOGIN_SCRIPT + `(function(){
  'use strict';
  var HUB = ${JSON.stringify(String(hubApiOrigin || ''))};
  var APP_EDIT = ${JSON.stringify(APP_EDIT_BASE + '#/publish?pid=')};
  var LINK_KIND = ${JSON.stringify(LINK_KIND_BY_HOST)};
  ${HUB_INITIAL_JS}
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
  function showLoginError(msg){
    put(KEY, null); put(ME, null);
    $('me-login').hidden = false; ['me-posts', 'me-stats', 'me-settings', 'me-reads'].forEach(function(id){ $(id).hidden = true; });
    setError(msg || '');
  }
  // 読む口が 200 なら切り替えが効いている人＝頭のメニューに「管理画面」の行を出す印 (bookshelf.hub.me の pushSplit) を合わせる。
  // /bookmarks 等で入って /session の pushSplit を持たないまま /me を開いた時のため
  function markSplit(on){ var m = {}; try { m = JSON.parse(sessionStorage.getItem(ME) || 'null') || {}; } catch(_) {} m.pushSplit = on; put(ME, JSON.stringify(m)); }
  function showOff(){ markSplit(false); $('me-off').hidden = false; ['me-posts', 'me-stats', 'me-settings'].forEach(function(id){ $(id).hidden = true; }); }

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
        // 頭のアイコンのメニュー (top-page.js の HUB_LOGIN_SCRIPT) へ鍵を置いた事を知らせる
        try { document.dispatchEvent(new CustomEvent('hub:session')); } catch(_) {}
      }).catch(loginFail);
  }
  // 頭の「ログイン」で入った時は中身を読む。頭のメニューでログアウトした時は、ページの中もログインの前に戻す
  document.addEventListener('hub:session', function(){ if (getKey() && !$('me-login').hidden) { $('me-login').hidden = true; setError(''); start(); } });
  document.addEventListener('hub:logout', function(){ location.reload(); });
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
  // GET /publish/articles の gate は {name, username, missing}・POST /publish/visibility の gate は足りない物の列
  function gateMissing(g){ return Array.isArray(g) ? g : (g && Array.isArray(g.missing) ? g.missing : []); }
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
    menuItem(ul, 'アプリで編集', null, APP_EDIT + encodeURIComponent(a.publicId));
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
        if (r.status === 401) { showLoginError('ログインが切れています。もう一度ログインしてください。'); return; }
        if (r.status === 404) { showOff(); return; }
        if (r.status === 429) { setError('操作が多すぎます。時間をおいて、もう一度お試しください。'); return; }
        if (!r.ok) { setError('変更できませんでした。時間をおいて、もう一度お試しください。'); return; }
        return r.json().then(function(d){
          var res = (d && d.results) || [], ok = 0, wait = 0, held = 0;
          if (d && d.gate) gate = gateMissing(d.gate);
          res.forEach(function(x){
            if (x.error) return;
            all.forEach(function(a){ if (a.publicId === x.publicId) a.state = x.state; });
            ok++; if (x.state === 'pending') wait++; if (x.moderated) held++;
          });
          chosen = {};
          var msg = !publish ? ok + '件を非公開にしました。'
            : wait ? wait + '件を公開待ちにしました。'
            : ok + '件を公開しました。';
          if (held) msg = msg.replace(/。$/, '（' + held + '件は運営が戻すまで配信されません）。');
          if (ok < res.length) setError('〈n〉件は変更できませんでした。読み直してから、もう一度お試しください。'.replace('〈n〉', String(res.length - ok)));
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
      if (r.status === 401) { showLoginError('ログインが切れています。もう一度ログインしてください。'); return; }
      if (r.status === 404) { showOff(); return; }
      if (!r.ok) { setError('一覧を読めませんでした。時間をおいて、再読み込みしてください。'); return; }
      return r.json().then(function(d){
        markSplit(true);
        all = (d && d.articles) || []; gate = gateMissing(d && d.gate);
        $('me-posts').hidden = false;
        drawFilter(); drawBulk(); drawList();
      });
    }).catch(function(){ setError('通信に失敗しました。時間をおいて、再読み込みしてください。'); });
  }
  // 共通: 401・404 の時は true を返して呼び手を止める
  function gone(r){
    if (r.status === 401) { showLoginError('ログインが切れています。もう一度ログインしてください。'); return true; }
    if (r.status === 404) { showOff(); return true; }
    return false;
  }
  function fail(){ setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); }

  // ---- 数字タブ ----
  var period = '28';
  function num(n){ return Number(n || 0).toLocaleString('ja-JP'); }
  function mdOf(day){ var m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(String(day || '')); return m ? Number(m[2]) + '月' + Number(m[3]) + '日' : ''; }
  function drawStats(d){
    var t = d.totals || {};
    $('me-range').textContent = d.from && d.to ? mdOf(d.from) + '〜' + mdOf(d.to) : '';
    var tiles = $('me-totals'); tiles.textContent = '';
    [['閲覧', t.views], ['スキ', t.likes], ['ブックマーク', t.bookmarks], ['公開中の記事', t.articles]].forEach(function(x){
      var box = document.createElement('div'); box.className = 'tile';
      var k = document.createElement('p'); k.className = 'tile-k'; k.textContent = x[0];
      var v = document.createElement('p'); v.className = 'tile-v'; v.textContent = num(x[1]);
      box.appendChild(k); box.appendChild(v); tiles.appendChild(box);
    });
    var g = $('me-graph'); g.textContent = '';
    var days = d.daily || [], max = 0;
    days.forEach(function(x){ if ((x.views || 0) > max) max = x.views || 0; });
    days.forEach(function(x){
      var b = document.createElement('span');
      b.style.height = (max ? Math.max(2, Math.round((x.views || 0) / max * 100)) : 2) + '%';
      b.title = mdOf(x.day) + ' ' + num(x.views);
      g.appendChild(b);
    });
    g.setAttribute('aria-label', '日ごとの閲覧（' + days.length + '日・いちばん多い日は' + num(max) + '）');
    $('me-graph-from').textContent = days.length ? mdOf(days[0].day) : '';
    $('me-graph-to').textContent = days.length ? mdOf(days[days.length - 1].day) : '';
    var tb = $('me-stats-rows'); tb.textContent = '';
    (d.articles || []).forEach(function(a){
      var tr = document.createElement('tr'), td = document.createElement('td');
      if (ARTICLE_RE.test(String(a.url || ''))) { var link = document.createElement('a'); link.href = a.url; link.rel = 'noopener'; link.textContent = a.title || a.publicId; td.appendChild(link); }
      else td.textContent = a.title || a.publicId;
      tr.appendChild(td);
      [a.views, a.likes, a.bookmarks].forEach(function(n){ var c = document.createElement('td'); c.textContent = num(n); tr.appendChild(c); });
      tb.appendChild(tr);
    });
    $('me-stats-empty').hidden = (d.articles || []).length > 0;
  }
  function loadStats(){
    Array.prototype.forEach.call(document.querySelectorAll('#me-period .chip'), function(b){ b.setAttribute('aria-pressed', b.dataset.p === period ? 'true' : 'false'); });
    return api('/me/stats?period=' + period).then(function(r){
      if (gone(r)) return;
      if (!r.ok) { setError('数字を読めませんでした。時間をおいて、再読み込みしてください。'); return; }
      return r.json().then(function(d){ markSplit(true); $('me-stats').hidden = false; drawStats(d || {}); });
    }).catch(fail);
  }
  Array.prototype.forEach.call(document.querySelectorAll('#me-period .chip'), function(b){
    b.addEventListener('click', function(){ period = b.dataset.p; setError(''); loadStats(); });
  });

  // ---- 設定タブ ----
  var cfg = null;
  function linkKind(u){ try { var h = new URL(u).hostname.toLowerCase(); return LINK_KIND[h] || 'web'; } catch(_) { return 'web'; } }
  function addLinkRow(url){
    var li = document.createElement('li');
    var inp = document.createElement('input'); inp.type = 'url'; inp.value = url || ''; inp.placeholder = 'https://'; inp.setAttribute('aria-label', 'リンクの URL');
    var x = document.createElement('button'); x.type = 'button'; x.className = 'btn'; x.textContent = '外す';
    x.addEventListener('click', function(){ li.parentNode.removeChild(li); drawLinkAdd(); drawDirty(); });
    li.appendChild(inp); li.appendChild(x); $('me-links').appendChild(li);
    drawLinkAdd();
    return inp;
  }
  function drawLinkAdd(){ $('me-link-add').hidden = !cfg || $('me-links').children.length >= (cfg.limits && cfg.limits.links || 5); }
  function drawBioCount(){ var n = Array.from($('me-bio').value).length; $('me-bio-count').textContent = n + '／' + ((cfg && cfg.limits && cfg.limits.bio) || 160); }
  // アイコンが無い時は頭の1字 (top-page.js の hubInitial＝/top と頭のアイコンと同じ1つ)、無ければ人の印
  function person(){
    var NS = 'http://www.w3.org/2000/svg', v = document.createElementNS(NS, 'svg');
    [['width', '28'], ['height', '28'], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']].forEach(function(a){ v.setAttribute(a[0], a[1]); });
    var p = document.createElementNS(NS, 'path'); p.setAttribute('d', 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'); v.appendChild(p);
    var c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', '12'); c.setAttribute('cy', '7'); c.setAttribute('r', '4'); v.appendChild(c);
    return v;
  }
  function drawInitial(){
    var t = hubInitial($('me-name').value, cfg && cfg.username), e = $('me-avatar-empty');
    e.textContent = '';
    if (t) e.textContent = t; else e.appendChild(person());
  }
  function drawAvatar(u){ var img = $('me-avatar'); if (u) { img.src = u; img.hidden = false; $('me-avatar-empty').hidden = true; } else { img.hidden = true; $('me-avatar-empty').hidden = false; drawInitial(); } }
  // 保存は変わった時だけ送る＝変わっていなければ「保存」を押せない (②差し戻し 2026-12-17)
  var base = null;
  function linksNow(){ return Array.prototype.map.call($('me-links').querySelectorAll('input'), function(i){ return i.value.trim(); }).filter(Boolean); }
  function profNow(){ return JSON.stringify([$('me-name').value, $('me-bio').value, linksNow()]); }
  function unameNow(){ return $('me-uname').value.trim(); }
  function profDirty(){ return !!base && !cfg.unlisted && !cfg.hidden && profNow() !== base.prof; }
  function unameDirty(){ return !!base && !!unameNow() && unameNow() !== base.uname; }
  function drawDirty(){ $('me-save').disabled = !(profDirty() || unameDirty()); }
  function drawSettings(d){
    cfg = d;
    var lim = d.limits || {};
    $('me-auto').checked = d.autoPublish !== false;
    $('me-tag').textContent = d.affiliateTag || '未設定';
    $('me-name-max').textContent = lim.name || 30; $('me-name').maxLength = lim.name || 30;
    $('me-bio-max').textContent = lim.bio || 160;
    $('me-name').value = d.name || ''; $('me-bio').value = d.bio || ''; drawBioCount();
    $('me-links').textContent = ''; (d.links || []).forEach(function(l){ addLinkRow(l.url); }); drawLinkAdd();
    drawAvatar(d.avatarUrl);
    $('me-uname').value = d.username || '';
    var note = $('me-prof-note');
    if (d.unlisted) { note.hidden = false; note.textContent = 'このアカウントは一覧に出さない設定のため、プロフィールはここでは変えられません。'; }
    else if (d.hidden) { note.hidden = false; note.textContent = '運営がプロフィールを非表示にしています。運営が戻すまで変えられません。'; }
    else note.hidden = true;
    $('me-prof').hidden = !!d.unlisted;
    Array.prototype.forEach.call($('me-prof').querySelectorAll('input,textarea,button,label.btn'), function(el){ if (el.tagName === 'LABEL') el.hidden = !!d.hidden; else el.disabled = !!d.hidden; });
    $('me-open-page').href = d.username ? 'https://bookshelf.asayake.org/' + d.username + '/' : '/top';
    $('me-open-page').hidden = !d.username;
    base = { prof: profNow(), uname: d.username || '' };
    drawDirty();
  }
  ['me-name', 'me-bio', 'me-uname'].forEach(function(id){ $(id).addEventListener('input', drawDirty); });
  $('me-links').addEventListener('input', drawDirty);
  $('me-name').addEventListener('input', function(){ if ($('me-avatar').hidden) drawInitial(); });
  function loadSettings(){
    return api('/me/settings').then(function(r){
      if (gone(r)) return;
      if (!r.ok) { setError('設定を読めませんでした。時間をおいて、再読み込みしてください。'); return; }
      return r.json().then(function(d){ markSplit(true); $('me-settings').hidden = false; drawSettings(d || {}); });
    }).catch(fail);
  }
  var PROFILE_ERR = { unlisted: 'このアカウントは一覧に出さない設定です。プロフィールはここでは変えられません。', hidden: '運営がプロフィールを非表示にしています。運営が戻すまで変えられません。' };
  function errOf(r, fallback){
    return r.json().catch(function(){ return {}; }).then(function(d){ var e = d && d.error; return PROFILE_ERR[e] || fallback; });
  }
  $('me-auto').addEventListener('change', function(){
    var on = this.checked, box = this; box.disabled = true; setError(''); setStatus('');
    api('/publish/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ autoPublish: on }) })
      .then(function(r){
        if (gone(r)) return;
        if (!r.ok) { box.checked = !on; setError('変更できませんでした。時間をおいて、もう一度お試しください。'); return; }
        setStatus(on ? 'push 時に自動で公開にしました。' : 'push 時の自動の公開を止めました。');
      }).catch(function(){ box.checked = !on; fail(); }).then(function(){ box.disabled = false; });
  });
  $('me-bio').addEventListener('input', drawBioCount);
  $('me-link-add').addEventListener('click', function(){ addLinkRow('').focus(); });
  $('me-avatar-file').addEventListener('change', function(){
    var f = this.files && this.files[0], input = this; if (!f) return;
    setError(''); setStatus('');
    if (!window.createImageBitmap) { setError('この端末では画像を縮められませんでした。別のブラウザでお試しください。'); return; }
    createImageBitmap(f).then(function(bmp){
      var c = document.createElement('canvas'); c.width = 256; c.height = 256;
      var s = Math.min(bmp.width, bmp.height), sx = (bmp.width - s) / 2, sy = (bmp.height - s) / 2;
      c.getContext('2d').drawImage(bmp, sx, sy, s, s, 0, 0, 256, 256);
      return new Promise(function(ok){ c.toBlob(ok, 'image/png'); });
    }).then(function(blob){
      if (!blob) throw new Error('blob');
      return api('/profile/avatar', { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: blob });
    }).then(function(r){
      if (gone(r)) return;
      if (r.status === 409) return errOf(r, '').then(setError);
      if (r.status === 413) { setError('画像が大きすぎます。小さい画像を選んでください。'); return; }
      if (!r.ok) { setError('アイコンを替えられませんでした。別の画像でお試しください。'); return; }
      return r.json().then(function(d){ drawAvatar(d && d.avatarUrl); setStatus('アイコンを替えました。'); });
    }).catch(function(){ setError('画像を読めませんでした。別の画像でお試しください。'); })
      .then(function(){ input.value = ''; });
  });
  function saveProfile(){
    if (!cfg || !profDirty()) return Promise.resolve(true);
    var links = Array.prototype.map.call($('me-links').querySelectorAll('input'), function(i){ return i.value.trim(); })
      .filter(Boolean).map(function(u){ return { kind: linkKind(u), url: u }; });
    return api('/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: $('me-name').value, bio: $('me-bio').value, links: links }) })
      .then(function(r){
        if (gone(r)) return false;
        if (r.status === 400) { setError('保存できませんでした。名前・自己紹介・リンクの書き方を確かめてください。'); return false; }
        if (r.status === 409) return errOf(r, '').then(function(t){ setError(t); return false; });
        if (!r.ok) { setError('保存できませんでした。時間をおいて、もう一度お試しください。'); return false; }
        return true;
      });
  }
  function saveUsername(){
    var u = $('me-uname').value.trim();
    if (!cfg || !u || u === (cfg.username || '')) return Promise.resolve(true);
    return api('/username', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u }) })
      .then(function(r){
        if (gone(r)) return false;
        if (r.status === 400) { setError('この名前は使えません。英小文字・数字・- の3〜30字で入れてください。'); return false; }
        if (r.status === 409) { setError('この URL の名前は使われています。別の名前を入れてください。'); return false; }
        if (!r.ok) { setError('URL の名前を変えられませんでした。時間をおいて、もう一度お試しください。'); return false; }
        return true;
      });
  }
  $('me-save').addEventListener('click', function(){
    var b = this; b.disabled = true; setError(''); setStatus('');
    // 名前が通って URL の名前で止まった時に、次の「保存」で名前を送り直さないよう、通った所で控えを進める
    saveProfile().then(function(ok){ if (ok && base) base.prof = profNow(); return ok ? saveUsername() : false; })
      .then(function(ok){ if (ok) { setStatus('保存しました。'); return loadSettings(); } })
      .catch(fail).then(function(){ drawDirty(); });
  });
  $('me-logout').addEventListener('click', function(){ put(KEY, null); put(ME, null); location.href = '/top'; });
  $('me-leave').addEventListener('click', function(){ $('me-leave-box').hidden = false; $('me-leave-cancel').focus(); });
  $('me-leave-cancel').addEventListener('click', function(){ $('me-leave-box').hidden = true; $('me-leave').focus(); });
  $('me-leave-go').addEventListener('click', function(){
    var b = this; b.disabled = true; setError('');
    api('/account', { method: 'DELETE' }).then(function(r){
      if (r.status === 401) { showLoginError('ログインが切れています。もう一度ログインしてください。'); return; }
      if (!r.ok) { setError('退会できませんでした。時間をおいて、もう一度お試しください。'); return; }
      put(KEY, null); put(ME, null); location.href = '/top';
    }).catch(fail).then(function(){ b.disabled = false; });
  });

  // ---- スキした記事・ブックマークした記事 (イシュー#979) ----
  var READ = ${JSON.stringify(ME_READ_TABS)}, READ_PAGE = ${ME_READ_PAGE};
  var reads = [], readShown = 0;
  function readRow(conf, it){
    var li = document.createElement('li'); li.className = 'me-row';
    var a = document.createElement('a'); a.href = it.url; a.textContent = it.title || it.url; li.appendChild(a);
    if (it.author) { var by = document.createElement('span'); by.className = 'hint'; by.textContent = ' ' + it.author; li.appendChild(by); }
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = conf.off;
    b.addEventListener('click', function(){
      b.disabled = true; setError(''); setStatus('');
      api(conf.put, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ articleUrl: it.url, on: false }) })
        .then(function(r){
          if (r.status === 401) { showLoginError('ログインが切れています。もう一度ログインしてください。'); return; }
          if (!r.ok && r.status !== 404) { b.disabled = false; setError('外せませんでした。時間をおいて、もう一度お試しください。'); return; }
          reads = reads.filter(function(x){ return x !== it; }); readShown = Math.max(0, readShown - 1);
          li.parentNode && li.parentNode.removeChild(li);
          setStatus(conf.done);
          if (!reads.length) { $('me-reads-empty').textContent = conf.empty; $('me-reads-empty').hidden = false; }
        }).catch(function(){ b.disabled = false; setError('通信に失敗しました。時間をおいて、もう一度お試しください。'); });
    });
    li.appendChild(b);
    return li;
  }
  function drawReadsMore(conf){
    var ul = $('me-reads-list');
    reads.slice(readShown, readShown + READ_PAGE).forEach(function(it){ ul.appendChild(readRow(conf, it)); });
    readShown = Math.min(reads.length, readShown + READ_PAGE);
    $('me-reads-more').hidden = readShown >= reads.length;
  }
  function loadReads(){
    var conf = READ[TAB];
    $('me-reads').hidden = false;
    api(conf.path).then(function(r){
      if (r.status === 401) { showLoginError('ログインが切れています。もう一度ログインしてください。'); return null; }
      if (!r.ok) { setError('一覧を読めませんでした。時間をおいて、再読み込みしてください。'); return null; }
      return r.json();
    }).then(function(d){
      if (!d) return;
      reads = (d[conf.field] || []).filter(function(it){ return it && typeof it.url === 'string' && ARTICLE_RE.test(it.url); });
      readShown = 0; $('me-reads-list').textContent = '';
      $('me-reads-empty').textContent = conf.empty; $('me-reads-empty').hidden = reads.length > 0;
      drawReadsMore(conf);
    }).catch(function(){ setError('通信に失敗しました。時間をおいて、再読み込みしてください。'); });
  }
  $('me-reads-more').addEventListener('click', function(){ if (READ[TAB]) drawReadsMore(READ[TAB]); });

  function start(){
    if (READ[TAB]) return loadReads();
    if (TAB === 'stats') return loadStats();
    if (TAB === 'settings') return loadSettings();
    return loadPosts();
  }
  if (getKey()) start(); else $('me-login').hidden = false;
})();`;
}
