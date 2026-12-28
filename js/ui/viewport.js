// Viewport：画面の「スマホ(狭い)/PC(広い)」判定を1か所にする部品 (イシュー#505・U2)
//
// 背景：この判定は昔からJSは768px・JSの一部とCSSの一部は900pxに割れていて、769〜900pxで
// 「戻る・記事はスマホ、設定・ホーム・⌘KはPC」のまだらが起きていた(820pxで中央ペインが
// 圧縮されるバグの原因=docs/char/u2-breakpoint-decision.md §5)。
//
// 境目は 900px の1組だけ（NARROW_MAX=900・CSS側は @media (max-width: 900px) /
// (min-width: 901px) を使う）。これ以外の幅の数値をJS/CSSに直書きしない。
// JS側は必ずこの部品 (window.viewport.isNarrow()/isWide()/onChange()) を経由する
// (window.matchMedia を直接 '...px' 付きで呼ばない)。
// 検査: scripts/check-breakpoint-literal.mjs (npm run lint:breakpoint) が
// この NARROW_MAX の値を正とし、CSS/JS に他の幅の直書きが無いことを確かめる。
//
// 決定の経緯・根拠: docs/char/u2-breakpoint-decision.md（②決裁 2026-11-03）。
(function () {
    'use strict';

    const NARROW_MAX = 900; // 唯一の数値定義。変える時はCSS側の @media (max-width/min-width) も揃えて直す。
    const QUERY = `(max-width: ${NARROW_MAX}px)`;

    let mql = null;
    try { mql = window.matchMedia(QUERY); } catch (_) { mql = null; }

    const listeners = new Set();

    function isNarrow() {
        try { return mql ? mql.matches : window.matchMedia(QUERY).matches; } catch (_) { return false; }
    }

    function isWide() {
        return !isNarrow();
    }

    // 幅がこの境目を跨いだら cb(isNarrowNow) を呼ぶ。戻り値は購読解除。
    function onChange(cb) {
        if (typeof cb !== 'function') return () => {};
        listeners.add(cb);
        return () => listeners.delete(cb);
    }

    if (mql) {
        const handler = (e) => {
            listeners.forEach((cb) => { try { cb(e.matches); } catch (_) { /* 1つのcbの失敗で他を止めない */ } });
        };
        // 旧Safari(addListener)との互換。両方揃っていれば addEventListener を使う。
        if (typeof mql.addEventListener === 'function') mql.addEventListener('change', handler);
        else if (typeof mql.addListener === 'function') mql.addListener(handler);
    }

    // イシュー#941: スマホのキーボードが出ている間の「見える範囲」を知らせる共通の口。
    // 狭い幅の下から出る面で文字・数の欄を持つ物は、開いている間だけこれを購読し、閉じる時に戻り値で外す。
    // cb({ inset, visTop, visBottom, visH, open }) を、購読した時・visualViewport の resize/scroll・window の resize・
    // フォーカスが移った後 (50ms/250ms・ブラウザが寄せ終わるのを待つ) に呼ぶ。opts.box (面の外枠の要素) を渡すと、
    // その大きさが変わった時も呼ぶ (イシュー#1053: 保存の失敗・未保存の帯が出る・消える・高さが変わると、外枠の上端が動く)。
    // cb の中で box 自身の大きさを変えない (呼び出しが回り続ける)。
    //   inset = 画面の下端からキーボードの上端まで (配置の画面が縮まない iOS の形で > 0。縮む Android の形では 0)
    //   open  = 見える範囲が 150px より多く縮んだ (キーボードが出ている見込み)
    // visualViewport が無い環境では、キーボードは無いものとして1回だけ呼ぶ。
    const KB_MIN = 150;
    function readKeyboard() {
        const vv = window.visualViewport;
        const ih = window.innerHeight;
        if (!vv) return { inset: 0, visTop: 0, visBottom: ih, visH: ih, open: false };
        const visTop = vv.offsetTop || 0;
        const visBottom = visTop + vv.height;
        return { inset: Math.max(0, Math.round(ih - visBottom)), visTop, visBottom, visH: vv.height, open: ih - vv.height > KB_MIN };
    }
    function watchKeyboard(cb, opts) {
        if (typeof cb !== 'function') return () => {};
        let alive = true;
        const timers = new Set();
        const fire = () => { if (alive) { try { cb(readKeyboard()); } catch (_) { /* 呼ぶ側の失敗で止めない */ } } };
        const later = () => {
            [50, 250].forEach((ms) => { const t = setTimeout(() => { timers.delete(t); fire(); }, ms); timers.add(t); });
        };
        const vv = window.visualViewport;
        if (vv) { vv.addEventListener('resize', fire); vv.addEventListener('scroll', fire); }
        window.addEventListener('resize', fire);
        document.addEventListener('focusin', later);
        let ro = null;
        const box = opts && opts.box;
        if (box && typeof ResizeObserver === 'function') { ro = new ResizeObserver(fire); ro.observe(box); }
        fire();
        return () => {
            alive = false;
            timers.forEach((t) => clearTimeout(t)); timers.clear();
            if (vv) { vv.removeEventListener('resize', fire); vv.removeEventListener('scroll', fire); }
            window.removeEventListener('resize', fire);
            document.removeEventListener('focusin', later);
            if (ro) ro.disconnect();
        };
    }

    window.viewport = { NARROW_MAX, isNarrow, isWide, onChange, readKeyboard, watchKeyboard };
})();
