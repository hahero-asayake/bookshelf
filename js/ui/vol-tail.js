// 長い題の終わりの「巻の字」を残す部品 (イシュー#1132 目7)。⌘K・表紙・リストで同じ物を使う。
// 決めた行数で題が切れて巻の字 (上・下・3巻・Vol.12 など) が見えない時だけ、最後の行の右に「…（下）」の形で出す。
//   html(題)     題の HTML。巻の字は属性に持ち、CSS (.vol-tail::after) で描く＝題の字 (textContent・読み上げ) は1回のまま
//   fit(根)      根の中の題を今すぐ測り直す (⌘K の結果)
//   watch(カード)  見えている間だけ測る (本棚。何百冊も一度に測ると並べ替えが遅くなる)
// 測る時は、まとめて読んでから、まとめて書く。見た目は css の .vol-tail・.vol-cut (行数は --vol-lines)。
(function () {
    'use strict';

    // 上から順に当てる。巻の字は1つ目の組 (後読みは古い Safari で読めず、画面ごと止まるので使わない)
    const RULES = [
        /([（(［[【〈<]\s*(?:[上中下前後](?:巻|編|篇)?|第?(?:[0-9０-９]{1,4}|[一二三四五六七八九十百]{1,4})(?:巻|集|部|冊|号)?|[Vv][Oo][Ll][.．]?\s*[0-9０-９]{1,4}|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|[IVX]{1,4})\s*[）)］\]】〉>])$/,
        /([Vv][Oo][Ll][.．]?\s*[0-9０-９]{1,4})$/,
        /(第?(?:[0-9０-９]{1,4}|[一二三四五六七八九十百]{1,4})(?:巻|集|部|冊|号))$/,
        /((?:[上中下]巻|[前中後](?:編|篇)))$/,
        /([#＃][0-9０-９]{1,4})$/,
        /\s([上中下]|[0-9０-９]{1,4}|[IVX]{1,4})$/,
        /([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ])$/,
        /[^\s0-9０-９A-Za-z.．,，:：/／\-－~〜～]([0-9０-９]{1,4})$/,
    ];
    // 巻の字の後ろに付くレーベルの名前など。「作品 3 (見本文庫)」は「3」を探す
    const LABEL = /\s*(?:（[^（）]*）|\([^()]*\)|［[^［］]*］|\[[^[\]]*\]|【[^【】]*】)\s*$/;

    /** 題の終わりの巻の字を探す。無ければ null。end は題の中での終わりの位置 */
    function find(title) {
        let s = String(title || '').trimEnd();
        for (let i = 0; i < 4 && s; i++) {
            for (const rule of RULES) {
                const m = rule.exec(s);
                if (!m) continue;
                const start = s.length - m[1].length;
                return s.slice(0, start).trim() ? { text: m[1], start, end: s.length } : null;
            }
            const cut = s.replace(LABEL, '').trimEnd();
            if (cut === s) return null;
            s = cut;
        }
        return null;
    }

    function html(title) {
        const esc = window.BookshelfEscape.escapeHtml;
        const t = find(title);
        return (t ? `<span class="vol-tail" data-vol="${esc(t.text)}" data-at="${t.start},${t.end}" aria-hidden="true"></span>` : '') + esc(title);
    }

    // 巻の字が、切れた題の見えている所に残っているか (「作品（下）(長いレーベル名…」の形では2回出さない)
    function visible(el, tail, box) {
        const node = tail.nextSibling;
        const [from, to] = tail.dataset.at.split(',').map(Number);
        if (!node || node.nodeType !== 3 || node.length < to) return false;
        const r = document.createRange();
        r.setStart(node, from);
        r.setEnd(node, to);
        const q = r.getBoundingClientRect();
        const line = q.height || 1;
        if (q.bottom <= box.bottom - line * 0.6) return true;               // 最後の行より上
        return q.bottom <= box.bottom + line * 0.3 && q.right <= box.right - line; // 最後の行で、「…」に掛からない
    }

    function measure(tails) {
        const list = tails.map((tail) => ({ tail, el: tail.parentElement })).filter((x) => x.el);
        const was = list.map((x) => x.el.classList.contains('vol-cut'));
        list.forEach((x, i) => { if (was[i]) x.el.classList.remove('vol-cut'); });
        const cut = list.map(({ tail, el }) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1
            && !visible(el, tail, el.getBoundingClientRect()));
        list.forEach((x, i) => { if (cut[i]) x.el.classList.add('vol-cut'); });
    }

    function fit(root) {
        if (root) measure(Array.from(root.querySelectorAll('.vol-tail')));
    }

    // 本棚：画面の少し外までのカードだけを測る。幅が変わったら、いま見えている分だけ測り直す
    const near = new Set();
    let io = null;
    let ro = null;
    let raf = 0;
    const tailsOf = (cards) => cards.map((c) => c.querySelector('.book-title > .vol-tail')).filter(Boolean);
    function start() {
        const shelf = document.getElementById('bookshelf');
        if (!shelf || !window.IntersectionObserver) return false;
        io = new IntersectionObserver((entries) => {
            const come = [];
            for (const e of entries) {
                if (e.isIntersecting) { near.add(e.target); come.push(e.target); } else near.delete(e.target);
            }
            if (come.length) measure(tailsOf(come));
        }, { root: document.getElementById('view-bookshelf'), rootMargin: '300px 0px' });
        if (window.ResizeObserver) {
            let width = 0;
            ro = new ResizeObserver(() => {
                const w = shelf.clientWidth;
                if (w === width) return;
                width = w;
                cancelAnimationFrame(raf);
                raf = requestAnimationFrame(() => measure(tailsOf(Array.from(near))));
            });
            ro.observe(shelf);
        }
        return true;
    }
    function watch(card) {
        if (!card.querySelector('.book-title > .vol-tail')) return;
        if (io || start()) io.observe(card);
    }

    const api = { find, html, fit, watch };
    if (typeof window !== 'undefined') window.VolTail = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
