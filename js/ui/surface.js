// Surface — 出口と重なりの部品 (イシュー#509 U3・設計 docs/arch/surface.md)
//
// 面1枚の「開く・閉じる・Esc・枠外・戻る (履歴の段)・開き直し」を1回の登録 (define) で束ね、
// 重なり管理役 (window.overlays・ADR-131) と画面遷移の台帳 (NavState・ADR-129) を正しい順で呼ぶ。
// 段を積むかどうかは hist で面ごとに持つ (画面の幅では変えない・イシュー#513・#1112):
//   hist: 'always'      … 既定。どの幅でも段を積む = 戻るで1段ずつ閉じる
//   hist: 'never'       … 段を積まない (plugins-modal)
//   hist: { isMobile }  … 面ごとの判定関数。開く時に渡してもよい (art-sheet)
// 出口の決まり (イシュー#511 X1・docs/char/x1-exits.md §1)。画面ごとに別々の実装を書かず、define の2項目に寄せる:
//   exit: 'page' | 'overlay' | 'edit'  … 既定 'overlay'。'page' は←で親(parent)へ行く面 (×は置かない)。
//                                        'edit' は編集モード (Esc・戻る=完了。呼び手の close がその意味を持つ)
//   parent: {view,...} または () => {view,...}  … exit:'page' の時の←の行き先。閉じる時の returnRoute は
//                                                  ここから導く (parent(id) で取得)。履歴がアプリの外なら
//                                                  呼び手 (nav.closeFace 等) が replace で親へ行く (push しない)
// 使い方:
//   surface.define('art-add-sheet', { el: '#art-add-sheet', kind: 'sheet', layer: false, esc: false, close: (o) => ... });
//   surface.open('art-add-sheet', { extra });  /  surface.close('art-add-sheet', { reason: 'button' });
//   surface.push(id, close, { isMobile, extra, route }) / surface.pop(id, { fromHistory, route }) … 段だけの操作 (旧 _modalHistPush/Pop)
//   children: ['plugin-page'] … unwind の面を閉じる時に一緒に畳む、上に積んだ段 (イシュー#1165)
//   surface.parent('settings-modal') … define の parent を解決した route を返す (無ければ null)
(function () {
    'use strict';

    class Surface {
        constructor() {
            this.defs = {};
            this.host = null;     // VirtualBookshelf (nav・_bindSettingsPopstate を持つ)
        }

        bind(host) { this.host = host; return this; }

        define(id, def) { this.defs[id] = Object.assign({ id, hist: 'always', overlay: true, exit: 'overlay' }, def || {}); return this; }

        get(id) { return this.defs[id] || null; }

        // 出口 (イシュー#511 X1): exit:'page' の面の←の行き先 (parent) を解決して返す。無ければ null
        parent(id) {
            const def = this.get(id);
            if (!def) return null;
            const p = def.parent;
            return typeof p === 'function' ? p() : (p || null);
        }

        _ov() { return (typeof window !== 'undefined' && window.overlays) || null; }

        _el(def) {
            const e = def.el;
            if (!e) return document.getElementById(def.id);
            if (typeof e === 'function') return e();
            if (typeof e === 'string') return document.querySelector(e);
            return e;
        }

        // 面を開く: overlays に載せ (段は Surface が積むので hist:false)、条件を満たせば段を積む
        open(id, opts) {
            const def = this.get(id);
            if (!def) return null;
            const o = opts || {};
            let handle = null;
            if (def.overlay !== false) {
                const ov = this._ov();
                const el = this._el(def);
                if (ov && el) {
                    handle = ov.open(el, {
                        id, kind: def.kind || 'modal', size: def.size, hist: false,
                        esc: def.esc, backdrop: def.backdrop, showClass: def.showClass, onOpen: def.onOpen,
                        layer: def.layer, sizeTarget: def.sizeTarget,
                        onClose: def.onClose,
                        // イシュー#952: メニューのキー (↑↓・Home/End・Tab で閉じる) を宣言した面。開いた元は呼び手が渡せる
                        menuKeys: def.menuKeys === true, opener: o.opener || null,
                        // Tab の閉じる要求は面の閉じる関数へ回す (overlays だけ外れて hidden と段が残らないように)
                        onRequestClose: def.menuKeys === true ? () => { const c = o.close || def.close; if (c) { c({}); return false; } return true; } : undefined,
                    });
                }
            }
            // close: 戻るで閉じる関数 (呼び手が渡せば定義より優先)。isMobile も同じ (art-sheet)
            const close = o.close || def.close;
            const isMobile = o.isMobile || (def.hist && def.hist.isMobile);
            if (o.hist !== false && close) this.push(id, close, { isMobile, never: def.hist === 'never', extra: o.extra, route: o.route || def.route });
            return handle;
        }

        // 面を閉じる: overlays から外し、段を外す (戻る由来 fromHistory は台帳が既に外している)
        close(id, opts) {
            const o = opts || {};
            const def = this.get(id);
            const ov = this._ov();
            // 未登録の面・overlay:false の面は段だけ外す (旧 _modalHistPop と同じ)
            if (def && def.overlay !== false && ov) ov.close(id, { reason: o.reason || 'program' });
            if (o.hist !== false) this.pop(id, { fromHistory: !!o.fromHistory, route: o.route });
        }

        isOpen(id) { const ov = this._ov(); return !!(ov && ov.has(id)); }

        // イシュー#513 S6: 「今の面(複数可)を閉じて、別の面を開く」を1回の履歴操作にする。
        // close→openの2回apply(go予約→push)だと、closeのgo(-n)がmicrotaskで未消化のまま次のpushが
        // 先にreplaceへ変換され、残ったgo(-n)が書き換え済みの新しい段を後から巻き戻す競合が起きる
        // (#513 step3で実測・_confirmOpenSettings等)。重なり(見た目)はfrom毎にov.closeしov.openするが、
        // 履歴の段はnav.switchToの1回のreplaceにまとめる(goを一切発行しない)。戻ると「fromを開く前の
        // 場所」へ行く(fromそのものには戻らない・②判断2026-11-03)。
        switchTo(fromIds, toId, opts) {
            const h = this.host;
            if (!h) return null;
            const o = opts || {};
            const ids = Array.isArray(fromIds) ? fromIds : [fromIds];
            const ov = this._ov();
            for (const fromId of ids) {
                const fromDef = this.get(fromId);
                if (fromDef && fromDef.overlay !== false && ov) ov.close(fromId, { reason: o.fromReason || 'program' });
            }
            const toDef = this.get(toId);
            let handle = null;
            if (toDef && toDef.overlay !== false && ov) {
                const el = this._el(toDef);
                if (ov && el) {
                    handle = ov.open(el, {
                        id: toId, kind: toDef.kind || 'modal', size: toDef.size, hist: false,
                        esc: toDef.esc, backdrop: toDef.backdrop, showClass: toDef.showClass, onOpen: toDef.onOpen,
                        layer: toDef.layer, sizeTarget: toDef.sizeTarget, onClose: toDef.onClose,
                    });
                }
            }
            const close = o.close || (toDef && toDef.close);
            const isMobile = o.isMobile || (toDef && toDef.hist && toDef.hist.isMobile);
            if (close && (!isMobile || isMobile())) {
                h._bindSettingsPopstate();
                h.nav.switchTo(ids, toId, o.extra, close, o.route || (toDef && toDef.route));
            }
            return handle;
        }

        // 段を積む (旧 VirtualBookshelf._modalHistPush の中身そのもの)
        push(id, close, { isMobile, never, extra, route } = {}) {
            const h = this.host;
            if (!h || never) return;
            // route を持つ面は、いつも URL に今のページを映す (面ごとの判定より先・docs/char/s6-scope.md §4-5)
            if (route) { h._bindSettingsPopstate(); h.nav.openRoute(id, extra || null, close, route); return; }
            if (isMobile && !isMobile()) return;
            h._bindSettingsPopstate();
            h.nav.open(id, extra || null, close); // 台帳が pushState する
        }

        // 段を外す (旧 VirtualBookshelf._modalHistPop の中身そのもの)
        pop(id, { fromHistory = false, route } = {}) {
            const h = this.host;
            if (!h) return;
            // × / ESC は台帳が go(-1)・戻る由来 (fromHistory) は台帳が既に外している
            if (fromHistory) return;
            // イシュー#494: settings-modal を × / Esc で閉じる時、詳細段 (settings-cat) が残っていれば
            // 1回の apply でまとめて畳む (#442 の closePublish3 と同じ理由。個別に2回 apply すると
            // go(遅延)とreplace(即時)の実行タイミングが噛み合わず段が余る・#494 step2で実測)。
            // settings-cat 単独の「‹戻る」(_bindSettingsPopstate) はここを通らない(変更なし)
            // イシュー#943: 上に積んだプラグインのページ (plugins-page) が残っていても同じく1回で畳む
            // イシュー#1065: 記事エディタの上に積んだ設定も、書き換え (replace) でなく1段戻る。書き換えだと同じ面の並びの段が2つ残り、次の ← が一覧へ着かない
            // イシュー#1147: 設定は、どこから開いた時も書き換えずに戻る＝「戻る」と同じ所に着く。書き換えると、開く前の画面の段が2つ並び、
            // 読み直した後 (下の画面がまだ組まれていない時) は URL がホームになる
            if (id === 'settings-modal') { h.nav.closeSettings(route); return; }
            // イシュー#1110: unwind の面 (プラグイン) は必ず自分の段を親の上に積んでいる＝書き換えず1段戻る (親のエントリが2つ並ばない・戻ると同じ所に着く)
            const def = this.get(id);
            if (route) h.nav.closeFace(id, route, def && def.unwind ? { unwind: true, also: def.children } : undefined); // イシュー#468: face除去+route復元を1 apply
            else h.nav.close(id);
        }

        // 進むで開き直す関数 (define の reopen)。無ければ null
        reopener(id, extra) {
            const def = this.get(id);
            if (!def || typeof def.reopen !== 'function') return null;
            return () => def.reopen(extra || {});
        }
    }

    // Esc・枠外の判定 (イシュー#509 U3 step3)。各画面の個別の判定をここへ寄せる = 判定の正本を1か所にする
    // (どの面で何をするかは各画面のまま・振る舞いは変えない。出口の決まりをそろえるのは X1)
    // 日本語入力の変換中のキーか (イシュー#1041)。isComposing だけでは足りない: Safari は変換を確定した後の keydown を
    // isComposing:false・keyCode 229 で届ける。入力欄で Enter・矢印・Esc を受ける所は、先にこれを見る
    Surface.isComposing = (e) => !!e && (e.isComposing === true || e.keyCode === 229);
    // 変換を取り消す Esc は Esc と見ない (面を閉じない)
    Surface.isEsc = (e) => !!e && e.key === 'Escape' && !Surface.isComposing(e);
    // keydown を登録し、Esc の時だけ fn を呼ぶ (addEventListener と同じ target・capture)。登録したハンドラを返す
    Surface.onEsc = (target, fn, capture) => {
        const h = (e) => { if (!Surface.isEsc(e)) return; fn(e); };
        target.addEventListener('keydown', h, capture);
        return h;
    };
    // 枠外クリック: 面の root 自身 (= 背景) を押した
    Surface.isBackdrop = (e, el) => !!e && !!el && e.target === el;
    // 枠外クリック: 渡した要素 (面・開いたボタン) のどれにも含まれない所を押した
    Surface.isOutside = (e, ...els) => !!e && els.every((el) => !el || !el.contains(e.target));

    // click が来なかったタップを受ける (イシュー#1115)。iPhone の Safari は、押す物でない所 (見出しの字・余白) のタップでは
    // document へ click を送らない (pointerup までは届く)。指を離した後に click が来なければ、その pointerup を fn へ渡す。
    // click を作って流すことはしない＝後から本物の click が来ても、押した物の動きは1回だけ。
    // 浮くメニューは下の onOutside を使う。ここを直に呼ぶのは iframe の中を見る時だけ (書き直されると見張りも消えるので、そのたびに呼ぶ)
    const TAP_SLOP = 10;    // px。これより動いた指はタップと見ない (スクロール・なぞり)
    const TAP_HOLD = 500;   // ms。これより長い押しはタップと見ない (長押し)
    // 離してから click を待つ時間 (ms)。等倍では click は遅れずに来る。画面を拡大している間だけ、iOS が2度押しを 350ms 待つ
    const clickWait = () => ((window.visualViewport && window.visualViewport.scale > 1) ? 400 : 100);
    Surface.onMissedClick = (doc, fn) => {
        let tap = null, timer = null;
        const drop = () => { tap = null; clearTimeout(timer); };
        doc.addEventListener('pointerdown', (e) => {
            drop(); // 2本目の指 (つまむ操作) が触れた時も、ここで前の指を捨てる
            if (e.pointerType !== 'mouse' && e.isPrimary) tap = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
        }, true);
        doc.addEventListener('pointercancel', drop, true); // スクロールが始まった
        doc.addEventListener('click', drop, true);         // click が来た
        doc.addEventListener('pointerup', (e) => {
            const t = tap;
            tap = null;
            if (!t || t.id !== e.pointerId || e.timeStamp - t.at > TAP_HOLD) return;
            if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_SLOP) return;
            timer = setTimeout(() => fn(e), clickWait());
        }, true);
    };
    // 外の押しを受ける。浮くメニューは document の click を直に張らず、ここを通す (イシュー#1115)。
    // fn は document の click と、click が来なかったタップの両方で呼ばれる。外かどうかは fn の中で isOutside で見る。返り値を呼ぶと外れる
    let outsideFns = null;
    Surface.onOutside = (fn, capture = false) => {
        if (!outsideFns) {
            outsideFns = new Set();
            Surface.onMissedClick(document, (e) => [...outsideFns].forEach((f) => f(e)));
        }
        outsideFns.add(fn);
        document.addEventListener('click', fn, capture);
        return () => { outsideFns.delete(fn); document.removeEventListener('click', fn, capture); };
    };

    window.Surface = Surface;
    if (!window.surface) window.surface = new Surface();
})();
