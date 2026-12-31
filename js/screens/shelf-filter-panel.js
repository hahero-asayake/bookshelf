// 絞り込みの面の置き方と、項目の行の開け閉め (イシュー#1127・設計書24 K-3・K-5 の 目14・目24・ADR-242)。
// shelf-filter-band.js と同じ理由で VirtualBookshelf 定義後・インスタンス化より前に、prototype へ取り付ける。

const _FILTER_PANEL_GAP = 8;   // 面と、画面の端・下のメニューの間
const _FILTER_PANEL_TOP = 6;   // ボタンの下と面の間
const _FILTER_ROW_EPS = 0.75;  // px。これ以下のずれは動いていないと見る (送れるのは整数だけなので、0.5までは残る)

class _ShelfFilterPanelMethods {
    /**
     * 面を置く。左右の幅は CSS (スマホは左右14・パソコンは340) が決め、ここでは
     * 上端 (ボタンの下)・使える高さ (下のメニューか画面の下端まで)・パソコンの左の位置 (ボタンの右端にそろえる) を決める。
     * 一覧の箱に対して置くと、箱の外へ出た分が切れるので、画面に対して置く
     */
    _placeFilterPanel() {
        const pop = document.getElementById('filter-popover');
        const btn = document.getElementById('toggle-filter');
        if (!pop || !btn || pop.hidden) return;
        const b = btn.getBoundingClientRect();
        const nav = document.getElementById('mobile-bottom-nav');
        const floor = nav && nav.getClientRects().length ? nav.getBoundingClientRect().top : window.innerHeight;
        const top = b.bottom + _FILTER_PANEL_TOP;
        pop.style.top = `${top}px`;
        pop.style.maxHeight = `${floor - top - _FILTER_PANEL_GAP}px`;
        pop.style.left = ''; // スマホの左右は CSS のまま
        if (window.viewport.isNarrow()) return;
        const w = pop.offsetWidth;
        pop.style.left = `${Math.max(_FILTER_PANEL_GAP, Math.min(b.right, window.innerWidth - _FILTER_PANEL_GAP) - w)}px`;
    }

    _setupFilterPanel() {
        const pop = document.getElementById('filter-popover');
        const view = document.getElementById('view-bookshelf');
        if (!pop) return;
        // 開いている間に幅や高さが変わったら置き直す (左右の列の開け閉め・上の知らせの帯で、一覧の箱の大きさだけが変わる事もある)
        if (view && typeof ResizeObserver === 'function') new ResizeObserver(() => this._placeFilterPanel()).observe(view);
        window.addEventListener('resize', () => this._placeFilterPanel());
        pop.addEventListener('click', (e) => {
            const row = e.target.closest('summary.fp-section-titlerow');
            if (!row || e.target.closest('.fp-reset')) return; // 行の中の解除のボタンは、行を開け閉めしない
            e.preventDefault(); // 開け閉めと送る量を1回にまとめる
            this._toggleFilterRow(row.parentElement);
        });
    }

    /**
     * 項目の行を開け閉めする。一度に開くのは1つ。
     *   1. 前の行が畳まれた分だけ送り、押した行を同じ高さに保つ (目24)。送り切れない時は、前の行を開いたままにする
     *   2. 開いた中身の下が切れていたら、見えるのに要る分だけ送る (目14)。中身が面より高い時は、押した行が上端に来る所まで
     */
    _toggleFilterRow(sec) {
        if (sec.open) { sec.open = false; return; }
        const body = sec.closest('.fp-body');
        const row = sec.querySelector(':scope > summary');
        const y = row.getBoundingClientRect().top;
        const moved = () => row.getBoundingClientRect().top - y;
        const others = [...body.querySelectorAll('details.fp-section[open]')];
        sec.open = true;
        for (const d of others) {
            const at = body.scrollTop;
            d.open = false;
            body.scrollTop = Math.round(body.scrollTop + moved()); // Safari は端数を切り捨てるので、先に丸める
            if (Math.abs(moved()) > _FILTER_ROW_EPS) { d.open = true; body.scrollTop = at; }
        }
        const view = body.getBoundingClientRect();
        const over = sec.getBoundingClientRect().bottom - view.bottom;
        if (over > 0) body.scrollTop += Math.min(Math.ceil(over), row.getBoundingClientRect().top - view.top);
    }
}

const _shelfFilterPanelDescriptors = Object.getOwnPropertyDescriptors(_ShelfFilterPanelMethods.prototype);
delete _shelfFilterPanelDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _shelfFilterPanelDescriptors);
