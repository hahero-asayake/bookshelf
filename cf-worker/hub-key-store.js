// 読む場のログインの鍵の置き場 (イシュー#1005)。/top・/about 等の頭 (top-page.js の HUB_LOGIN_SCRIPT)・/me・/bookmarks・/like・/report の
// script が、鍵を読む・置く・消す時はここの片だけを通す (sessionStorage・localStorage を各ページで直に書かない)。
//
// - 鍵: bookshelf.hub.bookmarksKey (Bearer の hk_...)・me: bookshelf.hub.me (名前・自分のページ・pushSplit の写し)。名前は前から同じ。
// - 置き場は localStorage＝新しいタブ・開き直しでもログインを保つ (前は sessionStorage でタブごと)。読める範囲は同じオリジンで動く script
//   で前と同じ。書いた人の物を配る応答は CSP で script が動かない事が前提 (ADR-032・#1005 の線引き)。
// - 開いた時に sessionStorage に前の鍵が在れば localStorage へ移して sessionStorage から消す (ログイン中のタブを落とさない)。
// - 他のタブで鍵を置いた・消した時は storage イベントを受けて、document へ hub:session・hub:logout を知らせる
//   (detail.remote=true)。同じタブの中の知らせ (各ページが自分で投げる) と同じ名前に乗せる。
// - ログアウト (hubKeys.logout(HUB)) は手元の鍵と me を消し、ハブの POST /session/logout で鍵自身も消す (失敗しても手元は消す)。
// - 1ページに script が2本 (頭＋ページ) 在っても、片は window.__hubKeys の1つだけを使う (storage イベントの知らせを2回投げない)。
// - 例外は握る (localStorage が使えない時は、鍵が無い人と同じに振る舞う)。
// 使い方: 各 script の IIFE の頭に ${HUB_KEY_STORE_JS} を差し込み、var hubKeys を使う。
export const HUB_KEY = 'bookshelf.hub.bookmarksKey';
export const HUB_ME = 'bookshelf.hub.me';

export const HUB_KEY_STORE_JS = `var hubKeys = window.__hubKeys || (window.__hubKeys = (function () {
    var KEY = '${HUB_KEY}', ME = '${HUB_ME}', NAMES = [KEY, ME];
    function ls() { try { return window.localStorage; } catch (_) { return null; } }
    function ss() { try { return window.sessionStorage; } catch (_) { return null; } }
    (function move() {
      var l = ls(), s = ss(); if (!l || !s) return;
      try {
        var k = s.getItem(KEY);
        if (k && !l.getItem(KEY)) { l.setItem(KEY, k); var m = s.getItem(ME); if (m != null) l.setItem(ME, m); }
        NAMES.forEach(function (n) { s.removeItem(n); });
      } catch (_) {}
    })();
    function get(n) { var l = ls(); try { return l ? l.getItem(n) : null; } catch (_) { return null; } }
    function put(n, v) { var l = ls(); try { if (!l) return; if (v == null) l.removeItem(n); else l.setItem(n, v); } catch (_) {} }
    function tell(name) { try { document.dispatchEvent(new CustomEvent(name, { detail: { remote: true } })); } catch (_) {} }
    window.addEventListener('storage', function (e) {
      if (e.key === KEY) tell(e.newValue ? 'hub:session' : 'hub:logout');
      else if (e.key === null) tell('hub:logout');
    });
    return {
      KEY: KEY, ME: ME,
      key: function () { return get(KEY) || ''; },
      setKey: function (k) { put(KEY, k || null); },
      get: get, put: put,
      me: function () { try { return JSON.parse(get(ME) || 'null') || {}; } catch (_) { return {}; } },
      drop: function () { put(KEY, null); put(ME, null); },
      logout: function (hub) {
        var k = get(KEY);
        put(KEY, null); put(ME, null);
        if (!k || !hub) return;
        try { fetch(hub + '/session/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + k }, keepalive: true }).catch(function () {}); } catch (_) {}
      }
    };
  })());`;
