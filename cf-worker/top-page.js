// /top (全ユーザー横断の公開記事一覧) の SSR HTML。bookshelf-cdn.js から呼ばれる (S7・イシュー#269)。
// community-sites-query.js の cursor ページング・タグ横断検索をそのまま使う (hub の GET /community/sites
// と同じクエリロジック)。D1 は bookshelf-cdn.js 側にも read-only で bind する (wrangler.bookshelf.toml)。
// 公開中 (article-pub.js の liveArticleCond・#958) のみを対象にするため、通報で隠した記事 (hidden/quarantined)・非公開・公開待ちは出ない。

import { queryActiveSitesPage, encodeSitesCursor, queryPopularTags, normalizeSearchQuery } from './community-sites-query.js';
import { OPERATOR_EMAIL } from './suspended-page.js';
import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, hubHeaderHtml } from './hub-chrome.js';
import { renderTopPageV1 } from './top-page-v1.js';
import { HUB_KEY_STORE_JS } from './hub-key-store.js';

// 全ページ共通のブランドOGP画像 (T11・イシュー#335決裁B案)。GitHub Pages配信の
// js/publish-article-generator.js `SHARED_OG_IMAGE` と同一アセット・同一URLを指す
// (cf-worker からは別ファイルのため定数を共有できず、ここは値を直書きで同期する)。
// ?v= は画像を差し替えるたびに上げる (2026-10-24: キャッチ文言・バッジを外しロゴのみに変更)。
export const OG_IMAGE_URL = 'https://asayake.org/bookshelf/icons/og-image.png?v=2026102402';

// 仮の説明文 (T11・イシュー#335・2026-10-24 ②判断)。ハヘロ決裁「共有画像のデザインは概ね良いが文言に
// 課題あり。コンセプトを明確にして宣伝用記事作成などをしながら文言を固める」を受け、固まるまでは
// 宣伝調を避け機能だけを並べた仮の文言に統一する。js/publish-article-generator.js の
// PublishArticleGenerator.PROVISIONAL_DESCRIPTION と同文＝差し替え時は両方を直す。
export const PROVISIONAL_DESCRIPTION = 'Kindle の蔵書を本棚ごとに整理し、メモや評価を付けて、読書記録を公開できるアプリ。';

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
// 丸の中の頭の1字 (イシュー#962・②承認 2026-12-17)＝名前の頭の1字 → 無ければ URL の名前の頭の1字 → 無ければ '' (呼び手が人の印を出す)。
// /top の札の書き手・頭のアイコン (/top.js) と、管理画面 /me の頭と設定の丸 (/me.js) がこの1つを使う。
// 頁の script へは HUB_INITIAL_JS (この関数の字) で差し込む＝ES5 の形で書く。
export function hubInitial(name, username) {
  var t = String(name == null ? '' : name).trim() || String(username == null ? '' : username).trim();
  return t ? Array.from(t)[0].toUpperCase() : '';
}
export const HUB_INITIAL_JS = hubInitial.toString();
function authorHtml(a) {
    if (!a) return '';
    const icon = a.avatar
        ? `<img class="av" src="${escapeHtml(a.avatar)}" alt="" width="24" height="24" loading="lazy">`
        : `<span class="av av-c${colorIndex(a.name)}" aria-hidden="true">${escapeHtml(hubInitial(a.name))}</span>`;
    return `<p class="author"><a href="${escapeHtml(a.page)}">${icon}<span class="author-name">${escapeHtml(a.name)}</span></a></p>`;
}

// 札1枚 (/top と利用者のページ #963 で共用)。opts.author=false で書いた人の行を出さない (利用者のページ＝prof-D)、
// opts.dateText で公開日の行 (.date・CSS は使う側) を足す。既定は /top の今の札そのまま。
export function cardHtml(s, { author = true, dateText = '' } = {}) {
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
  ${author ? authorHtml(authorOf(s)) : ''}${dateText ? `<p class="date">${escapeHtml(dateText)}</p>` : ''}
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
// /top.js の版 (配る口は max-age=3600 で版が無い＝読み方を変えたら必ず上げる)
export const TOP_SCRIPT_VERSION = 7;
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const LOGIN_ICON = '<svg class="hub-login-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
// ログインの入口 (イシュー#954) は GOOGLE_CLIENT_ID と HUB_API_ORIGIN の両方が在る時だけ出す (通報の頁と同じ安全側)。
// HUB_API_ORIGIN は CSP に入るので https のオリジンの形の時だけ使う。
function topLoginConf(env) {
    const gid = String((env && env.GOOGLE_CLIENT_ID) || '').trim();
    const hub = String((env && env.HUB_API_ORIGIN) || '').trim();
    if (!gid || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(hub)) return null;
    return { gid, hub };
}
// ログインの入口がある時だけ、GIS の script・枠と hub への通信を足す (他の指示は TOP_CSP のまま)。
export function topCsp(env) {
    const c = topLoginConf(env);
    if (!c) return TOP_CSP;
    return `script-src 'self' ${GIS_SRC}; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com ${c.hub}; object-src 'none'; base-uri 'none'; form-action 'self'`;
}

// 利用者のページのうちハブが組む形 (user-page.js) の CSP (イシュー#1005・②の線引き)。ハブの部品だけで出来ているので
// /top と同じ頭の部品 (/top.js) を動かす。許す script は /top.js のファイル1本と GIS だけ ('self' 全体は許さない＝
// 利用者が自分の置き場に置いた .js は動かない)。inline と eval は許さない。ログインの入口が無い時は null＝serve-headers.js の既定 (script 無し) のまま。
// 書いた人の物を配る応答 (記事・端末が書いた index.html・画像・404) は serve-headers.js の既定 (script 無し) のまま。
export function hubBuiltPageCsp(origin, env) {
    const c = topLoginConf(env);
    const base = "default-src 'none'; img-src https: data:; font-src https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    if (!c || !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(String(origin || ''))) return null;
    return `${base}; style-src 'unsafe-inline' https://accounts.google.com; script-src ${origin}/top.js ${GIS_SRC}; frame-src https://accounts.google.com; connect-src https://accounts.google.com ${c.hub}`;
}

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

// 頭のログインの入口とアイコンのメニューの CSS (イシュー#954)。/top と管理画面 /me (イシュー#962) が同じ物を使う＝2か所に書かない
export const HUB_LOGIN_CSS = `  .hub-head-in { position: relative; }
  .add-grp { display: inline-flex; align-items: center; gap: 4px; }
  .hub-login { min-height: 44px; display: inline-flex; align-items: center; padding: 0 12px; font-size: 14px; font-weight: 600; color: var(--hub-fg); text-decoration: none; }
  .av-btn { width: 36px; height: 36px; border-radius: 50%; border: 0; padding: 0; background: var(--hub-avatar); color: var(--hub-on-fg); display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; cursor: pointer; }
  .hub-menu { position: absolute; right: 16px; top: 100%; z-index: 5; background: var(--hub-bg); border: 1px solid var(--hub-edge); border-radius: 12px; box-shadow: 0 4px 16px var(--hub-shadow); min-width: 200px; padding: 4px 0; list-style: none; margin: 0; }
  .hub-menu a, .hub-menu button { display: flex; align-items: center; width: 100%; min-height: 44px; padding: 0 16px; font: inherit; font-size: 14px; color: var(--hub-fg); text-decoration: none; background: none; border: 0; text-align: left; cursor: pointer; }
  .hub-menu-login { padding: 12px 16px; }
  .hub-login-ic { display: none; }
  /* 頭に「ログイン」の字が入らない幅 (イシュー954 の step2 で実測): 390 未満は人の印、359 以下は入口もアイコンも出さない (ログインは /me から) */
  @media (max-width: 389.98px) {
    .hub-login { width: 36px; height: 36px; min-height: 36px; padding: 0; justify-content: center; border: 1px solid var(--hub-edge); border-radius: 50%; }
    .hub-login-tx { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .hub-login-ic { display: block; }
  }
  @media (max-width: 359.98px) {
    .add-grp > .hub-login, .add-grp > .av-btn { display: none; }
  }
  .hub-login-err { margin: 8px 0 0; font-size: 14px; color: var(--hub-fg); }
`;
// 頭のログインの入口 (a#hub-login)。script が動かない時は管理画面 /me のログインへ行く (#979 で /bookmarks を無くした)。conf は hubLoginConf の戻り値
export function hubLoginLead(conf) {
    if (!conf) return '';
    return `<a class="hub-login" id="hub-login" href="/me" aria-label="ログイン" data-hub="${escapeHtml(conf.hub)}" data-gid="${escapeHtml(conf.gid)}"><span class="hub-login-tx">ログイン</span>${LOGIN_ICON}</a>`;
}
export { topLoginConf as hubLoginConf };

// ログインの入口とログイン後のメニュー (イシュー#954)。鍵の出し入れは hub-key-store.js の片だけを通す
// (localStorage・他のタブでのログインとログアウトも storage イベントで合わせる・イシュー#1005)。
// GIS の script は「ログイン」を押した時に初めて読む。One Tap は使わない。
export const HUB_LOGIN_SCRIPT = `(function () {
  var login = document.getElementById('hub-login'); if (!login) return;
  var HUB = login.getAttribute('data-hub'), GID = login.getAttribute('data-gid');
  ${HUB_KEY_STORE_JS}
  var KEY = hubKeys.KEY, ME = hubKeys.ME;
  var grp = login.parentNode, head = grp.parentNode;
  var trg = login, box = null, av = null, inited = false;
  var get = hubKeys.get, put = hubKeys.put, me = hubKeys.me;
  // pushSplit (イシュー#962) は /session だけが返す。/usage の読み直しでは前の値を保つ
  // displayName (イシュー#962) は /session と /usage が返す。無い応答では前の値を保つ
  function keepMe(d) { var m = me(); put(ME, JSON.stringify({ username: d.username || '', displayName: d.displayName === undefined ? (m.displayName || '') : (d.displayName || ''), bookshelfBase: d.bookshelfBase || '', pushSplit: d.pushSplit === undefined ? m.pushSplit === true : d.pushSplit === true })); }
  ${HUB_INITIAL_JS}
  function close(back) {
    if (!box) return;
    box.parentNode.removeChild(box); box = null;
    trg.setAttribute('aria-expanded', 'false');
    if (back) trg.focus();
  }
  function open(el) {
    close(false);
    box = el; box.id = 'hub-menu'; box.className = 'hub-menu' + (el.className ? ' ' + el.className : '');
    head.appendChild(box);
    trg.setAttribute('aria-expanded', 'true');
  }
  function toggle(make) { if (box) close(true); else open(make()); }
  login.setAttribute('role', 'button');
  login.setAttribute('aria-expanded', 'false');
  login.setAttribute('aria-controls', 'hub-menu');
  login.addEventListener('click', function (e) { e.preventDefault(); toggle(loginBox); });
  login.addEventListener('keydown', function (e) { if (e.key === ' ') { e.preventDefault(); toggle(loginBox); } });
  document.addEventListener('keydown', function (e) { if (box && e.key === 'Escape') close(true); });
  document.addEventListener('click', function (e) { if (box && !box.contains(e.target) && !trg.contains(e.target)) close(true); });
  function loginBox() {
    var d = document.createElement('div'); d.className = 'hub-menu-login';
    var g = document.createElement('div'); g.className = 'hub-gsi'; d.appendChild(g);
    setTimeout(function () { gsi(g); }, 0);
    return d;
  }
  function showError(t) {
    if (!box || box.querySelector('.hub-login-err')) return;
    var p = document.createElement('p'); p.className = 'hub-login-err'; p.setAttribute('role', 'alert');
    p.textContent = t;
    box.appendChild(p);
  }
  function fail() { showError('ログインできませんでした。もう一度ログインしてください。'); }
  function ready() { return !!(window.google && google.accounts && google.accounts.id); }
  function gsi(el) {
    if (ready()) return draw(el);
    var s = document.createElement('script'); s.src = '${GIS_SRC}'; s.async = true;
    s.onload = function () { if (ready()) draw(el); else fail(); };
    s.onerror = fail;
    document.head.appendChild(s);
  }
  function draw(el) {
    if (!inited) { google.accounts.id.initialize({ client_id: GID, callback: onCred }); inited = true; }
    if (box && box.contains(el)) google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with' });
  }
  function onCred(resp) {
    fetch(HUB + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: resp.credential }) })
      .then(function (r) { if (!r.ok) throw new Error('login'); return r.json(); })
      .then(function (d) {
        if (!d || !d.key) throw new Error('login');
        put(KEY, d.key);
        if (d.username !== undefined) keepMe(d); else put(ME, null);
        close(false); showAvatar(true);
        if (d.username === undefined) loadMe();
        tell('hub:session');
      })
      .catch(fail);
  }
  function loadMe() {
    var k = get(KEY); if (!k) return;
    fetch(HUB + '/usage', { headers: { Authorization: 'Bearer ' + k } })
      .then(function (r) {
        if (r.status === 401) { logout(false, false); return null; }
        return r.ok ? r.json() : null;
      })
      .then(function (d) { if (d && get(KEY) === k) { keepMe(d); showAvatar(false); } })
      .catch(function () {});
  }
  function face(b) {
    var m = me(), t = hubInitial(m.displayName, m.username);
    if (t) { b.textContent = t; return; }
    b.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  }
  function showAvatar(focus) {
    close(false);
    if (!av) {
      av = document.createElement('button'); av.type = 'button'; av.className = 'av-btn';
      av.setAttribute('aria-label', '自分のメニュー'); av.setAttribute('aria-expanded', 'false'); av.setAttribute('aria-controls', 'hub-menu');
      av.addEventListener('click', function () { toggle(menuBox); });
    }
    face(av);
    if (trg !== av) { grp.replaceChild(av, trg); trg = av; }
    if (focus) av.focus();
  }
  function menuBox() {
    var m = me(), base = /^https:[/][/]/.test(m.bookshelfBase || '') ? m.bookshelfBase : '';
    // 行は1つの配列に置く。管理画面 (イシュー#962) の行は /session の pushSplit が true の人だけ (切り替え PUSH_SPLIT の裏)
    var rows = [['管理画面', '/me'], base ? ['自分のページ', base] : null, ['ログアウト', null]];   // 管理画面は記事を書かない人にも出す (スキ・ブックマークの一覧・#979)
    var ul = document.createElement('ul');
    rows.forEach(function (r) {
      if (!r) return;
      var li = document.createElement('li'), el;
      if (r[1]) { el = document.createElement('a'); el.href = r[1]; }
      else { el = document.createElement('button'); el.type = 'button'; el.addEventListener('click', function () { logout(true, true); }); }
      el.textContent = r[0]; li.appendChild(el); ul.appendChild(li);
    });
    return ul;
  }
  // remote＝ハブの鍵も消す (ログアウトを押した時)。401 の時は鍵がもう効かないので手元だけ消す
  function logout(focus, remote) {
    if (remote) hubKeys.logout(HUB); else hubKeys.drop();
    try { if (ready()) google.accounts.id.disableAutoSelect(); } catch (_) {}
    showLogin(focus);
    // expired＝鍵が切れて (401) 手元だけ消した。ページの中は自分の 401 の道で案内する (読み直さない)
    tell('hub:logout', remote ? null : { expired: true });
  }
  function showLogin(focus) {
    close(false);
    if (trg !== login) { grp.replaceChild(login, trg); trg = login; }
    if (focus) login.focus();
  }
  // 同じページの他の入口 (管理画面のページの中の「ログイン」・イシュー#962) とログインの状態を合わせる。
  // hub:session＝鍵を置いた・hub:logout＝鍵を消した (document への CustomEvent)
  function tell(name, detail) { try { document.dispatchEvent(new CustomEvent(name, detail ? { detail: detail } : undefined)); } catch (_) {} }
  // 他のタブでのログイン・ログアウト (hubKeys が storage イベントから detail.remote つきで投げる)
  document.addEventListener('hub:session', function () { if (get(KEY) && trg !== av) { showAvatar(false); loadMe(); } });
  document.addEventListener('hub:logout', function (e) { if (e.detail && e.detail.remote && trg !== login) showLogin(false); });
  if (get(KEY)) { showAvatar(false); loadMe(); }
})();
`;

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
${HUB_LOGIN_SCRIPT}`;

// 足のリンク (/top・利用者のページ #963 で共用。about-page.js にも同じ並びが在る)
export const FOOTER_LINKS = Object.freeze([
    ['このサイトについて', '/about'],
    ['利用規約', 'https://asayake.org/bookshelf/legal/terms.html'],
    ['プライバシーポリシー', 'https://asayake.org/bookshelf/legal/privacy.html']
]);

// 札の CSS (/top と利用者のページ #963 で共用)。TOP_CARD_CSS は .list と札、TOP_CARD_WIDE_CSS は 900px 以上の札。
// 色は HUB_ENTRY_CSS の --hub-* を使う。行の間は /top の <style> の字下げ (2つ・4つ) に合わせてある。
export const TOP_CARD_CSS = [".list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--hub-line); }",
    ".card { display: grid; grid-template-columns: minmax(0, 1fr) 104px; column-gap: 16px; align-items: start; padding: 12px 0 8px; border-bottom: 1px solid var(--hub-line); }",
    ".card-body { grid-column: 1; grid-row: 1; min-width: 0; }",
    "/* 枠は絵そのものに付ける＝絵のリンク (#912) の有無で絵の位置と大きさが変わらない */",
    ".card > .cover-link, .card > .cover { grid-column: 2; grid-row: 1; margin-top: 8px; }",
    ".card .cover-link { display: block; color: inherit; text-decoration: none; }",
    ".card .cover-link:has(> .cover-none) { display: none; }",
    ".card .cover { display: block; width: 100%; height: auto; aspect-ratio: 1200 / 630; object-fit: cover; background: var(--hub-soft); border: 1px solid var(--hub-line); border-radius: 6px; }",
    ".card .cover-none { display: none; }",
    ".card h2 { font-family: var(--hub-serif); font-size: 18px; font-weight: 700; line-height: 1.5; margin: 0 0 2px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }",
    ".card h2 a { color: var(--hub-fg); text-decoration: none; }",
    ".card h2 a:hover { text-decoration: underline; }",
    ".desc { font-size: 14px; color: var(--hub-sub); margin: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }",
    ".tags { margin: 0; display: flex; flex-wrap: wrap; gap: 0 12px; font-size: 13px; }",
    ".tag { display: inline-flex; align-items: center; min-height: 44px; color: var(--hub-accent); text-decoration: none; }",
    ".tag:hover { text-decoration: underline; }"
].join("\n  ");
export const TOP_CARD_WIDE_CSS = [".card { grid-template-columns: minmax(0, 1fr) 184px; column-gap: 32px; padding: 16px 0 12px; }",
    ".card h2 { font-size: 22px; }",
    ".desc { font-size: 15px; }"
].join("\n    ");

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
    const items = rows.map((s) => cardHtml(s)).join('\n');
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
    // ログインの入口 (イシュー#954)。script が動かない時は /me のログインへ行く (#979)
    const lc = topLoginConf(env);
    // 390 未満は字を隠して人の印 (lucide user)、359 以下は出さない (CSS・②判断 2026-12-17＝今の部品の見た目を変えない)
    const loginLead = hubLoginLead(lc);
    // バナーは絞り込み無しの1ページ目だけ。/top.js はいつも読む (ログインの部分が在るため・#954)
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
  ${TOP_CARD_CSS}
  .empty { padding: 32px 0; color: var(--hub-sub); }
  .pager { display: flex; justify-content: center; margin-top: 24px; }
  .next { display: inline-flex; align-items: center; min-height: 44px; padding: 0 24px; border: 1px solid var(--hub-fg); border-radius: 22px; color: var(--hub-fg); text-decoration: none; font-size: 14px; font-weight: 600; }
  .clear-tag { display: inline-flex; align-items: center; min-height: 44px; font-size: 14px; color: var(--hub-accent); }
  .search { margin: 0 0 16px; max-width: 560px; }
  .search-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .search-row { display: flex; gap: 8px; }
  .search-row input { flex: 1 1 auto; min-width: 0; min-height: 44px; font-size: 16px; padding: 8px 14px; border: 1px solid #c8c6bf; border-radius: 22px; background: var(--hub-bg); color: var(--hub-fg); }
  .search-row button { flex: 0 0 auto; min-height: 44px; padding: 0 16px; border: 1px solid var(--hub-fg); border-radius: 22px; background: var(--hub-bg); color: var(--hub-fg); font-size: 14px; font-weight: 600; }
${HUB_LOGIN_CSS}  .sort-row { display: flex; gap: 8px; margin: 12px 0 0; }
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
    ${TOP_CARD_WIDE_CSS}
  }
</style>
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE, lead: loginLead })}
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
<script src="/top.js?v=${TOP_SCRIPT_VERSION}" defer></script>
</body>
</html>`;
    return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30', 'Content-Security-Policy': topCsp(env) }
    });
}
