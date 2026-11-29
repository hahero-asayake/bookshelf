// PublishArticleList - 公開の記事一覧の「探す・並べる・絞る」(イシュー#779)
//
// 記事の配列と一覧の状態 ({ query, sort, filter, tag }) を受け、並べた行を返す純関数。
//   PublishArticleList.apply(articles, { query, sort, filter, tag }, ctx) → { rows, total, counts }
//   - rows   … 残った記事を並べた新しい配列 (元の配列も記事も書き換えない・記事は同じ物を指す)
//   - total  … 渡された記事の数 (絞る前)
//   - counts … 絞り込みの項目ごとの件数 { all, published, unpublished, empty, variant }
//              (検索語とタグで絞った後・絞り込みを掛ける前の数＝その項目を選んだら残る数)
//   ctx = { bookOf(asin) → { title, author } | null, shelfNameOf(shelfId) → 名前 | '', emptyTitle }
//     bookOf が null を返す本 (除外中・蔵書に無い) は探す所から外すだけで例外にしない。
// groupByTag(rows) → [{ key, label, rows }] … タグごとの段 (タグ無しの記事は最後の段 key='')。
// isStale(a) → 公開中で変更あり か / bulkPublishPlan(articles, pickedIds) → { fresh, changed, same } (イシュー#795・まとめて公開の内訳)。
//
// 決まり:
// - DOM・storage・時刻に触らない。index.html への読み込みと画面への組み込みは呼び手 (article-editor.js)。
// - 文字の揃え (normalize) と「別の版」の印の判定 (isVariant)・「中身が空」の判定 (isEmpty) は
//   ここの1か所だけに書く (項目名や定義が変わっても直す所は1つ)。
(function () {
    'use strict';

    const SORTS = ['updated', 'created', 'title'];
    const FILTERS = ['all', 'published', 'unpublished', 'empty', 'variant'];

    // 検索の文字の揃え: NFKC (全角英数→半角・半角カナ→全角) → 小文字 → カタカナをひらがなへ。
    // 既存の検索は toLowerCase の部分一致だけで、かなを揃える関数は無い (#779 step1) ＝ここに1か所で書く。
    function normalize(s) {
        let t = String(s == null ? '' : s);
        if (typeof t.normalize === 'function') t = t.normalize('NFKC');
        t = t.toLowerCase();
        return t.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
    }

    // 検索語: 空白 (全角の空白も NFKC で半角になる) で区切り、空の語は捨てる
    function terms(query) {
        return normalize(query).split(/\s+/).filter(Boolean);
    }

    const str = (v) => (typeof v === 'string' ? v : '');
    const blocksOf = (a) => (a && Array.isArray(a.blocks) ? a.blocks.filter((b) => b && typeof b === 'object') : []);
    const tagsOf = (a) => (a && Array.isArray(a.tags) ? a.tags.filter((t) => typeof t === 'string' && t.trim()) : []);

    function safeBook(ctx, asin) {
        if (!asin || !ctx || typeof ctx.bookOf !== 'function') return null;
        try {
            const b = ctx.bookOf(asin);
            return b && typeof b === 'object' ? b : null;
        } catch (_) { return null; }
    }
    function safeShelfName(ctx, shelfId) {
        if (shelfId == null || !ctx || typeof ctx.shelfNameOf !== 'function') return '';
        try { return str(ctx.shelfNameOf(shelfId)); } catch (_) { return ''; }
    }

    // 探す所 (題・タグ・文章・本の題名と著者・本棚名) を揃えて1本の文字列にする。
    // 所の間は改行で区切る＝検索語は空白で区切るので、語が2つの所をまたいで当たらない。
    function haystack(a, ctx) {
        const parts = [str(a && a.title)];
        for (const t of tagsOf(a)) parts.push(t);
        const pushBook = (asin) => {
            const b = safeBook(ctx, asin);
            if (b) parts.push(str(b.title), str(b.author));
        };
        for (const b of blocksOf(a)) {
            if (b.type === 'text') parts.push(str(b.markdown));
            else if (b.type === 'book') pushBook(b.asin);
            else if (b.type === 'shelf') {
                parts.push(safeShelfName(ctx, b.shelfId));
                for (const it of Array.isArray(b.items) ? b.items : []) if (it && typeof it === 'object') pushBook(it.asin);
            }
        }
        return normalize(parts.join('\n'));
    }

    // 「別の版あり」の印 (イシュー#778: mergeNote { role:'kept'|'copy', pair, at })。一覧の札と同じく有るか無いかで見る
    function isVariant(a) {
        return !!(a && a.mergeNote && typeof a.mergeNote === 'object');
    }

    // 「中身が空」(2026-11-29 承認・#779 step1 の書かずに戻った記事の形):
    //   公開していない・タグが無い・文章の字が無い、かつ
    //   ブロックが「無し」か「入口が入れた1つだけ」(本1つで show が全部 false／本棚1つ)、かつ
    //   題が既定 (空・ctx.emptyTitle・その本の題名・その本棚の名前)。
    // 本棚の名前を後で変えた記事は題が一致しなくなり空に数えない (消す候補に出さない側に倒す・記事に項目は足さない)。
    function isEmpty(a, ctx) {
        if (!a || typeof a !== 'object' || a.published) return false;
        if (tagsOf(a).length) return false;
        const blocks = blocksOf(a);
        if (blocks.some((b) => b.type === 'text' && str(b.markdown).trim())) return false;
        const others = blocks.filter((b) => b.type !== 'text');
        const title = str(a.title).trim();
        const defaults = new Set(['', str(ctx && ctx.emptyTitle).trim()]);
        if (others.length === 0) return defaults.has(title);
        if (others.length !== 1) return false;
        const b = others[0];
        if (b.type === 'book') {
            const show = b.show && typeof b.show === 'object' ? b.show : {};
            if (Object.keys(show).some((k) => show[k])) return false;
            const bk = safeBook(ctx, b.asin);
            if (bk && str(bk.title).trim()) defaults.add(str(bk.title).trim());
            return defaults.has(title);
        }
        if (b.type === 'shelf') {
            const name = safeShelfName(ctx, b.shelfId).trim();
            if (name) defaults.add(name);
            return defaults.has(title);
        }
        return false;
    }

    function matchesFilter(key, a, ctx) {
        switch (key) {
            case 'published': return !!(a && a.published);
            case 'unpublished': return !(a && a.published);
            case 'empty': return isEmpty(a, ctx);
            case 'variant': return isVariant(a);
            default: return true;
        }
    }

    const tagKey = (t) => {
        const S = globalThis.PublishArticleStore;
        if (S && typeof S.normalizeTagKey === 'function') return S.normalizeTagKey(t);
        const s = String(t == null ? '' : t).trim();
        return (typeof s.normalize === 'function' ? s.normalize('NFKC') : s).toLowerCase();
    };

    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    let _collator = null;
    const collator = () => (_collator || (_collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })));

    // 並べ替え。同じ値は元の配列の順のまま (index で決着＝安定)。日時・題が無い記事は末尾。知らない sort は元の順
    function sortRows(items, sort) {
        if (!SORTS.includes(sort)) return items;
        const keyOf = sort === 'title'
            ? (a) => { const t = str(a && a.title).trim(); return t ? t : null; }
            : (a) => num(a && (sort === 'created' ? a.createdAt : a.updatedAt));
        const keyed = items.map((a, i) => ({ a, i, k: keyOf(a) }));
        keyed.sort((x, y) => {
            if (x.k === null || y.k === null) {
                if (x.k === null && y.k === null) return x.i - y.i;
                return x.k === null ? 1 : -1;
            }
            const c = sort === 'title' ? collator().compare(x.k, y.k) : y.k - x.k;
            return c || x.i - y.i;
        });
        return keyed.map((e) => e.a);
    }

    function apply(articles, state, ctx) {
        const list = Array.isArray(articles) ? articles.filter((a) => a && typeof a === 'object') : [];
        const st = state && typeof state === 'object' ? state : {};
        const words = terms(st.query);
        const filter = FILTERS.includes(st.filter) ? st.filter : 'all';
        const tag = typeof st.tag === 'string' && st.tag.trim() ? tagKey(st.tag) : null;

        const matched = list.filter((a) => {
            if (tag && !tagsOf(a).some((t) => tagKey(t) === tag)) return false;
            if (!words.length) return true;
            const h = haystack(a, ctx);
            return words.every((w) => h.includes(w));
        });
        const counts = {};
        for (const k of FILTERS) counts[k] = 0;
        for (const a of matched) for (const k of FILTERS) if (matchesFilter(k, a, ctx)) counts[k]++;

        const rows = sortRows(matched.filter((a) => matchesFilter(filter, a, ctx)), st.sort);
        return { rows, total: Array.isArray(articles) ? articles.length : 0, counts };
    }

    // タグごとの段。段の順＝その段の先頭の記事が rows に出る順 (並べ替えの結果を保つ)。1つの記事は持つタグの段すべてに出る。
    // 表記ゆれ (normalizeTagKey が同じ) は1つの段にまとめ、段の名前は最初に出た表記。タグ無しは最後の段 (key='')
    function groupByTag(rows) {
        const groups = new Map();
        const none = [];
        for (const a of Array.isArray(rows) ? rows : []) {
            const seen = new Set();
            for (const t of tagsOf(a)) {
                const k = tagKey(t);
                if (seen.has(k)) continue;
                seen.add(k);
                if (!groups.has(k)) groups.set(k, { key: k, label: t.trim(), rows: [] });
                groups.get(k).rows.push(a);
            }
            if (!seen.size) none.push(a);
        }
        const out = [...groups.values()];
        if (none.length) out.push({ key: '', label: '', rows: none });
        return out;
    }

    // イシュー#795: 公開中で、反映していない変更がある記事 (一覧のカード・行・書く画面の印と同じ式 updatedAt > lastBuiltAt)
    function isStale(a) {
        return !!(a && a.published) && (Number(a.updatedAt) || 0) > (Number(a.lastBuiltAt) || 0);
    }

    // イシュー#795: まとめて［公開］の内訳。選んだ記事 (pickedIds) を保存の順のまま3つに分ける。
    //   fresh＝未公開・changed＝公開中で変更あり・same＝公開中で変更なし (どれも記事の配列)。pickedIds に有って記事に無い id は数えない
    function bulkPublishPlan(articles, pickedIds) {
        const picked = new Set(Array.from(pickedIds || [], String));
        const plan = { fresh: [], changed: [], same: [] };
        for (const a of Array.isArray(articles) ? articles : []) {
            if (!a || !picked.has(String(a.id))) continue;
            if (!a.published) plan.fresh.push(a);
            else if (isStale(a)) plan.changed.push(a);
            else plan.same.push(a);
        }
        return plan;
    }

    const PublishArticleList = { apply, groupByTag, normalize, terms, isEmpty, isVariant, isStale, bulkPublishPlan, SORTS, FILTERS };
    if (typeof window !== 'undefined') window.PublishArticleList = PublishArticleList;
    globalThis.PublishArticleList = PublishArticleList;
})();
