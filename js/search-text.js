// 検索の字をそろえて比べる (イシュー#1127・設計書24 K-5 の外71)。
// 打った字と本の字の両方を NFKC (全角の英数・半角のカナ) → 小文字 → 空白を全部除く、の順にそろえる。
// 「霧島透」「霧島　透」「霧島 透」はどれも同じ本に当たる。
//
// 使い方: const q = SearchText.query(打った字); if (q.empty || q.hitBook(book)) …
(function () {
    'use strict';

    const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

    // 本ごとにそろえた字を控える (1字打つたびに全冊をそろえ直さない)。題や著者が書き換わった本は作り直す
    const cache = new WeakMap();
    function bookText(book) {
        const c = cache.get(book);
        if (c && c.title === book.title && c.authors === book.authors) return c;
        const made = { title: book.title, authors: book.authors, t: norm(book.title), a: norm(book.authors) };
        cache.set(book, made);
        return made;
    }

    /** 打った字から比べる物を作る。empty は「何も打っていない」(空白だけも同じ) */
    function query(raw) {
        const n = norm(raw);
        // 題と著者にまたがる打ち方 (「題の語 著者の語」) は、間に空白を打った時だけ当てる。
        // 空白なしでつなぐと、題の終わりと著者の頭をまたいだ字に当たってしまう
        const spaced = /\s/.test(String(raw ?? '').trim());
        return {
            empty: n === '',
            hit: (text) => norm(text).includes(n),
            hitBook: (book) => {
                const c = bookText(book);
                return c.t.includes(n) || c.a.includes(n) || (spaced && (c.t + c.a).includes(n));
            },
        };
    }

    const SearchText = { norm, query };
    if (typeof window !== 'undefined') window.SearchText = SearchText;
    if (typeof globalThis !== 'undefined') globalThis.SearchText = SearchText;
})();
