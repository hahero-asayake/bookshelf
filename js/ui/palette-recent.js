// ⌘K の「最近使ったもの」の控え。
// 置き場はこの端末だけ (localStorage の 1 鍵)。保存先へは書かない・同期しない・プラグインには見せない。
//   形: { v: 1, items: [ { k: 'book'|'shelf'|'cmd'|'plugin', id: string, at: ミリ秒 } ] } (新しい順)
//   同じ k と id は 1 行 (使い直したら先頭へ)。覚えるのは KEEP 件まで・出すのは SHOW 件まで
//   (消えた物を飛ばしても SHOW 件に届くように多めに持つ)。
//   題・アイコンは持たない: 出す時に今の本・本棚・コマンドへ引き直す (引けない物は出さず、次に書く時に落とす)。
// 壊れた JSON・localStorage が使えない時は「履歴なし」として動く (例外を外へ出さない)。
(function () {
    'use strict';

    const KEY = 'bookshelf.palette.recent';
    const KEEP = 30;
    const SHOW = 10;
    const KINDS = ['book', 'shelf', 'cmd', 'plugin'];

    function store() {
        try { return window.localStorage || null; } catch (_) { return null; }
    }

    function valid(it) {
        return it && KINDS.includes(it.k) && typeof it.id === 'string' && it.id !== '';
    }

    function load() {
        const ls = store();
        if (!ls) return [];
        try {
            const raw = ls.getItem(KEY);
            if (!raw) return [];
            const data = JSON.parse(raw);
            if (!data || data.v !== 1 || !Array.isArray(data.items)) return [];
            return data.items.filter(valid).slice(0, KEEP);
        } catch (_) {
            return [];
        }
    }

    function save(items) {
        const ls = store();
        if (!ls) return;
        try { ls.setItem(KEY, JSON.stringify({ v: 1, items: items.slice(0, KEEP) })); } catch (_) { /* 容量・無効 = 控えない */ }
    }

    // exists(k, id) を渡すと、今は引けない物を書く時に落とす
    function record(k, id, { exists } = {}) {
        if (!KINDS.includes(k) || id == null || id === '') return;
        id = String(id);
        let items = load().filter((it) => !(it.k === k && it.id === id));
        if (typeof exists === 'function') items = items.filter((it) => { try { return !!exists(it.k, it.id); } catch (_) { return true; } });
        items.unshift({ k, id, at: Date.now() });
        save(items);
    }

    // lookup(k, id) → 今の物 (引けなければ null)。引けた物を新しい順に SHOW 件まで返す
    function resolve(lookup, limit = SHOW) {
        const out = [];
        for (const it of load()) {
            if (out.length >= limit) break;
            let cur = null;
            try { cur = lookup(it.k, it.id); } catch (_) { cur = null; }
            if (cur) out.push(cur);
        }
        return out;
    }

    function clear() {
        const ls = store();
        if (!ls) return;
        try { ls.removeItem(KEY); } catch (_) { /* ignore */ }
    }

    window.PaletteRecent = { KEY, KEEP, SHOW, load, record, resolve, clear };
})();
