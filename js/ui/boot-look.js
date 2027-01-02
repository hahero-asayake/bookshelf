// BootLook — 見た目を変えるプラグイン (manifest の categories に theme) が画面に当てている物を端末に控え、次に開いた時に最初から当てる (イシュー#1213)
//
// 配色のプラグインは、保存先を読んでから動く。それまでの間に別の配色のコマが出ないように、前に当たっていた CSS と body の class を控えておき、
// index.html の頭の inline (window.__bootLook) が最初に描く前に当てる。外す関数と30秒の時計もその inline に在る (ここが読めない時にも外れるように)。
// 本体は、どのプラグインかも色の中身も知らない。当たっていない人 (切り替えを入れていない・プラグインが無い) には控えを作らない。
// 控えはこの端末の localStorage だけに置き、保存先へは送らない。保存先が替わると js/sync-config.js (save・clear) が控えごと消す。
//
// 控えの形: { v, dest, looks: [{ id, cls: ['plugin-…'], css }] }   dest = 保存先の鍵 / cls = body に付いていた class / css = そのプラグインが入れた CSS
(function () {
    'use strict';

    const KEY = 'bookshelf_bootLook_v1';
    const V = 1;
    const MAX_CSS = 20000;
    const HOLD = 'data-boot-hold';
    const noted = new Map(); // このタブで動いている見た目のプラグイン: id → このタブで最後に見た形の字
    let watcher = null;

    const off = (id) => window.__bootLook?.off(id);
    const destNow = () => SyncConfigManager.destinationKey(SyncConfigManager.load());
    const isLook = (l) => !!l && typeof l.id === 'string' && Array.isArray(l.cls) && typeof l.css === 'string';

    /** 今の保存先の控え。無い・壊れている・別の保存先の物は null */
    function load() {
        let r = null;
        try { r = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; }
        return r && r.v === V && r.dest === destNow() && Array.isArray(r.looks) && r.looks.every(isLook) ? r : null;
    }

    const clear = () => { try { localStorage.removeItem(KEY); } catch (_) { /* 無効 */ } };

    /** 控えを今の保存先の物として書く。0個なら消す。書けない端末 (容量がいっぱい) では、古い形を残さないように消す */
    function write(looks) {
        if (SyncConfigManager.pageMoved({ quiet: true })) return false; // 別のタブで保存先が替わったページは書かない
        if (!looks.length) { clear(); return true; }
        const text = JSON.stringify({ v: V, dest: destNow(), looks });
        try { if (localStorage.getItem(KEY) !== text) localStorage.setItem(KEY, text); } catch (_) { clear(); }
        return true;
    }
    const others = (id) => (load()?.looks || []).filter((l) => l.id !== id);

    /** プラグイン id が今の画面に当てている形。当たっていない・大きすぎる時は null。
     *  CSS に body.plugin-… の条件が在るのに、body にどれも付いていなければ「当たっていない」(切り替えを切っている) */
    function current(id) {
        const css = [...document.querySelectorAll('style[id]')].filter((e) => e.id.startsWith(`plugin-style-${id}-`)).map((e) => e.textContent).join('\n');
        if (!css.trim() || css.length > MAX_CSS) return null;
        const names = [...new Set([...css.matchAll(/body\.(plugin-[\w-]+)/g)].map((m) => m[1]))];
        const cls = names.filter((c) => document.body.classList.contains(c));
        return names.length && !cls.length ? null : { id, cls, css };
    }

    /** このタブで形が変わった時だけ書く。変わっていないのに書くと、別のタブで切った物を、開いたままのタブが書き戻す */
    function keep(id) {
        const look = current(id), text = JSON.stringify(look);
        if (noted.get(id) === text) return;
        if (write([...others(id), ...(look ? [look] : [])])) noted.set(id, text);
    }

    /** 本物が付くまでの間、先に当てた形を持たせる。class は本物と同じ名前なので、付けたままだと本物が付いたかを見分けられない。
     *  同じ強さの属性の条件に書き換えて当てる */
    function hold(look) {
        const st = document.createElement('style');
        st.setAttribute('data-boot-look', look.id);
        st.textContent = look.css.replace(/body\.(plugin-[\w-]+)/g, (m, c) => (look.cls.includes(c) ? `body[${HOLD}~="${c}"]` : m));
        document.head.appendChild(st);
        document.body.setAttribute(HOLD, look.cls.join(' '));
        const mo = new MutationObserver(() => { if (current(look.id)) done(); });
        const done = () => { mo.disconnect(); off(look.id); };
        mo.observe(document.head, { childList: true });
        mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        return done;
    }

    window.BootLook = {
        /** プラグインを動かす (run = activate の呼び出し)。先に当てた形は、動かす直前に外す = 同じ1回の処理の中で本物が付き、間にコマが入らない。
         *  先に待ってから色を付けるプラグインでは、本物が付くか run が終わるまで持たせる。run の返り値をそのまま返す */
        handOver(id, run) {
            const st = [...document.querySelectorAll('style[data-boot-look]')].find((e) => e.getAttribute('data-boot-look') === id);
            if (!st) return run();
            const look = { id, cls: (st.getAttribute('data-cls') || '').split(' ').filter(Boolean), css: st.textContent };
            off(id);
            const result = run();
            if (result && typeof result.then === 'function' && !current(id)) {
                const done = hold(look);
                result.then(done, done);
            }
            return result;
        },

        /** プラグインが動いた後: 見た目の物なら今の形を控え、この後の切り替えも控える */
        note(id, manifest) {
            if (!(manifest?.categories || []).includes('theme')) { if (load()?.looks.some((l) => l.id === id)) write(others(id)); return; }
            noted.delete(id);
            keep(id);
            if (watcher) return;
            watcher = new MutationObserver(() => noted.forEach((_, k) => keep(k)));
            watcher.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        },

        /** プラグインを止めた時 (切った・削除した・新しい版に替える): 画面からも控えからも外す */
        forget(id) {
            noted.delete(id);
            off(id);
            if (load()) write(others(id));
        },

        /** 起動の終わり: まだ残っている、先に当てた形を外す。loader を渡すと、もう使わない控え (切った・入っていない・壊れている) も消す。
         *  読めなかっただけの物 (一覧が読めない・通信) の控えは残す = 次に読めた時は最初から当たる */
        settle(loader, disabled) {
            off();
            const rec = loader && !loader.lastListFailed && loader._isReady() ? load() : null;
            if (!rec) return;
            const installed = new Set((loader._installed || []).map((p) => p.id));
            const gone = (id) => (disabled || []).includes(id)
                || (!installed.has(id) && !loader.unreadableIds?.has(id))
                || ['broken', 'missing', 'deps'].includes(loader.failReasons.get(id)?.kind);
            const left = rec.looks.filter((l) => !gone(l.id));
            if (left.length !== rec.looks.length) write(left);
        },
    };

    // 別の保存先の控え・壊れた控えは使わない。inline はこの js より先に当てているので、ここで外す
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (_) { /* 無効 */ }
    if (raw !== null && !load()) { off(); clear(); }
})();
