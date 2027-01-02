// WidgetReserve — 標準機能を読み終えてから出るウィジェットの場所を、前に開いた時の高さで先に取る (イシュー#1205)
//
// プラグインのウィジェットは、保存先を読んでプラグインを読み終えるまで描けない。その間は同じ幅・同じ高さの空の枠を置き、
// 出た時に下のウィジェットが動かないようにする。控えはこの端末の localStorage だけに置き、保存先の home には書かない。
// 入れる物は、保存先の鍵・ウィジェットとプラグインの id・初めの並びの申告・高さだけ (本の題やメモの字は入れない)。
//
// 控えの形: { v, dest, ok, widgets: [{ id, pluginId, span, dl: { after, spanMobile } | null }], heights: { wide: { 'id#1': px }, narrow: {…} } }
//   ok=false は、前の起動が最後まで読めなかった印 (次は枠を出さない)。高さは幅の区分ごと・「id#何個目か」で引く。
// place は DOM を見ない純粋な関数。いつ置くか・いつ控えるかは js/dashboard.js。
(function () {
    'use strict';

    const KEY = 'bookshelf_homeReserve_v1';
    const V = 1;
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

    /** 控えを読む。無い・壊れている・版が違う時は null */
    function load() {
        let rec = null;
        try { rec = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; }
        if (!isObj(rec) || rec.v !== V || typeof rec.dest !== 'string' || !Array.isArray(rec.widgets) || !isObj(rec.heights)) return null;
        if (!rec.widgets.every((w) => isObj(w) && typeof w.id === 'string' && typeof w.pluginId === 'string')) return null;
        return rec;
    }

    /** 控えを書く。前と同じなら書かない。書けない端末 (容量がいっぱい) では何もしない＝枠が出ないだけ */
    function save(rec) {
        const text = JSON.stringify({ v: V, ...rec });
        try { if (localStorage.getItem(KEY) !== text) localStorage.setItem(KEY, text); } catch (_) { /* 無効 */ }
    }

    /**
     * 今描ける並びの間に、枠を差した並びを返す。[{ index }] = 今の並びの index 番目 / [{ reserve: { id, span, spanMobile, height } }] = 枠。
     * 枠が要らない・合わない時は、今の並びのまま返す。
     *   layout:   今描ける並び ([{ id }])   stored: 保存した home.widgets (欄が無い人は undefined)
     *   core:     初めの並びの元 ([{ id }])   registry: 今登録されている部品   migrate: 廃止した id → 置き換え先
     *   rec:      控え   band: 'wide' | 'narrow'   disabled: 切っているプラグインの id
     */
    function place({ layout, stored, core, registry, migrate = {}, rec, band, disabled = [] }) {
        const plain = layout.map((_, index) => ({ index }));
        const heights = rec && isObj(rec.heights[band]) ? rec.heights[band] : null;
        if (!heights) return plain;
        const waiting = new Map(rec.widgets.filter((w) => !registry[w.id] && !disabled.includes(w.pluginId)).map((w) => [w.id, w]));
        if (!waiting.size) return plain;

        // 全部読み終えた時の並び。まだ読めていない物は known に入っている物だけを残す
        let rows;
        if (Array.isArray(stored)) {
            rows = stored.filter((w) => isObj(w) && !migrate[w.id]);
        } else {
            rows = core.map((w) => ({ ...w }));
            const order = [...rec.widgets.map((w) => w.id), ...Object.keys(registry).filter((id) => !rec.widgets.some((w) => w.id === id))];
            for (const id of order) {
                const entry = registry[id], known = waiting.get(id);
                const dl = entry ? entry.defaultLayout : known && known.dl;
                if (!dl || rows.some((w) => w.id === id)) continue;
                const at = dl.after ? rows.findIndex((w) => w.id === dl.after) : -1;
                const row = { id, span: entry ? dl.span || entry.defaultSpan : known.span, spanMobile: dl.spanMobile || undefined };
                if (at < 0) rows.push(row); else rows.splice(at + 1, 0, row);
            }
        }

        const out = [], nth = {};
        let index = 0;
        for (const w of rows) {
            nth[w.id] = (nth[w.id] || 0) + 1;
            if (registry[w.id]) {
                // 廃止した id から置き換わった行は rows に無いので、今の並びの側で読み飛ばす
                while (index < layout.length && layout[index].id !== w.id) out.push({ index: index++ });
                if (index >= layout.length) return plain; // 並びが合わない
                out.push({ index: index++ });
            } else if (waiting.has(w.id)) {
                const height = Number(heights[`${w.id}#${nth[w.id]}`]);
                if (height > 0) out.push({ reserve: { id: w.id, span: w.span, spanMobile: w.spanMobile, height } });
            }
        }
        while (index < layout.length) out.push({ index: index++ });
        return out;
    }

    const api = { KEY, load, save, place };
    if (typeof window !== 'undefined') window.WidgetReserve = api;
    if (typeof globalThis !== 'undefined') globalThis.WidgetReserve = api;
})();
