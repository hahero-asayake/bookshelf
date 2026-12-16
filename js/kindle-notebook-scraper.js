/*
 * Kindle のノートブック (read.amazon.co.jp/notebook) からハイライトを読む (イシュー#934)。
 *
 * - 読み方 (DOM の形) は公開の実装 (hadynz/obsidian-kindle-plugin・bookcision) の読みに合わせた。
 *   件数の表示・上限の告知の DOM は実ページで未確認 (取れなくても成り立つ判定にしてある)。
 * - 中身は kindleNotebookScraperFactory() 1つに閉じる。取込ブックマークは
 *   KindleNotebookScraper.factory.toString() をそのまま埋め込む (screens/import.js の
 *   _buildKindleHighlightsBookmarkletCode)。そのため factory の中は外の変数を参照しない・
 *   行コメント (//) を書かない。
 * - パースと判定は純関数 (Document を受け取る)。取得 (fetch・待ち・スクロール) は引数で渡す。
 * - 失敗の文は「段」と「形の要約 (要素の数)」だけ。本文・題を入れない。
 */
(function (root) {
    function kindleNotebookScraperFactory() {
        var LIMIT_RE = /(export limit|truncated|hidden due to|上限|制限|一部のみ|表示されません|表示できません)/i;
        var MAX_PAGES_PER_BOOK = 200;

        function txt(el) { return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
        function val(el) { return el ? String(el.value != null ? el.value : (el.getAttribute && el.getAttribute('value')) || '') : ''; }
        function toInt(s) { var m = String(s || '').replace(/[,，]/g, '').match(/\d+/); return m ? parseInt(m[0], 10) : null; }

        function shapeError(stage, summary) {
            var e = new Error('ノートブックのページが想定と違います（段: ' + stage + '・形: ' + summary + '）');
            e.stage = stage; e.shape = summary; e.isShape = true;
            return e;
        }

        /* ノートブックのページか (read.amazon.<国>/notebook・またはその一覧の枠が在る) */
        function isNotebookPage(loc, doc) {
            var host = String((loc && loc.hostname) || '');
            var path = String((loc && loc.pathname) || '');
            if (/^read\.amazon\.[a-z.]+$/i.test(host) && /^\/notebook/.test(path)) return true;
            return !!(doc && doc.getElementById && doc.getElementById('kp-notebook-library'));
        }

        /* 形の要約 = 目印の要素の数だけ (本文を含めない) */
        function summarizeShape(doc) {
            if (!doc || !doc.querySelectorAll) return 'document なし';
            var q = function (s) { return doc.querySelectorAll(s).length; };
            return 'library=' + q('#kp-notebook-library') + ' books=' + q('.kp-notebook-library-each-book') +
                ' annotations=' + q('#kp-notebook-annotations') + ' rows=' + q('.a-row.a-spacing-base') +
                ' highlight=' + q('#highlight') + ' limitState=' + q('.kp-notebook-content-limit-state') +
                ' next=' + q('.kp-notebook-annotations-next-page-start');
        }

        /* 本の一覧 → [{asin,title,author}] (ASIN で重複を除く) */
        function parseBookList(doc) {
            var out = []; var seen = {};
            var els = doc.querySelectorAll('.kp-notebook-library-each-book');
            for (var i = 0; i < els.length; i++) {
                var el = els[i]; var asin = String(el.id || '').trim();
                if (!asin || seen[asin]) continue;
                seen[asin] = 1;
                var author = txt(el.querySelector('p.kp-notebook-searchable')).replace(/^(著者|By)\s*[:：]\s*/i, '');
                out.push({ asin: asin, title: txt(el.querySelector('h2.kp-notebook-searchable')), author: author });
            }
            return out;
        }

        /* 一覧は下へ送ると続きが読まれる (token が無い)。数が増えなくなるまで送る。
           opts: { scroll(): void, wait(ms): Promise, stableRounds=2, maxRounds=60, waitMs=1500, onProgress(n) } */
        async function collectBookList(doc, opts) {
            opts = opts || {};
            var stable = opts.stableRounds || 2; var maxRounds = opts.maxRounds || 60; var waitMs = opts.waitMs || 1500;
            var books = parseBookList(doc); var same = 0;
            for (var r = 0; r < maxRounds && same < stable; r++) {
                if (opts.scroll) opts.scroll();
                if (opts.wait) await opts.wait(waitMs);
                var next = parseBookList(doc);
                if (next.length > books.length) { books = next; same = 0; if (opts.onProgress) opts.onProgress(books.length); }
                else same++;
            }
            if (!doc.getElementById('kp-notebook-library') && books.length === 0) throw shapeError('本の一覧', summarizeShape(doc));
            return books;
        }

        function parseRow(row) {
            var hl = row.querySelector('#highlight');
            var note = txt(row.querySelector('#note'));
            var text = txt(hl);
            if (!text && !note) return null;
            var item = { text: text };
            if (note) item.note = note;
            var loc = toInt(val(row.querySelector('#kp-annotation-location')));
            if (loc != null) item.location = loc;
            var header = txt(row.querySelector('#annotationHighlightHeader')) || txt(row.querySelector('#annotationNoteHeader'));
            var pm = header.match(/(?:ページ|Page)\s*[:：]?\s*(\d+)/i) || header.match(/(\d+)\s*$/);
            if (pm && /ページ|Page/i.test(header)) item.page = parseInt(pm[1], 10);
            var colorEl = row.querySelector('[class*="kp-notebook-highlight-"]');
            var cm = colorEl && String(colorEl.className || '').match(/kp-notebook-highlight-(yellow|blue|pink|orange)/);
            if (cm) item.color = cm[1];
            return item;
        }

        /* 上限の告知が在るか。本文 (#highlight・#note) の中は見ない */
        function detectLimitNotice(doc) {
            var els = doc.querySelectorAll('[class*="limit"],[id*="limit"]');
            for (var i = 0; i < els.length; i++) {
                var el = els[i];
                if (/^(INPUT|SCRIPT|STYLE)$/i.test(el.tagName || '')) continue;
                if (el.closest && el.closest('#highlight,#note')) continue;
                if (LIMIT_RE.test(txt(el))) return true;
            }
            return false;
        }

        /* 1冊の1ページ → { items, nextToken, contentLimitState, declared, notice } */
        function parseBookPage(doc) {
            var hasFrame = doc.querySelector('#kp-notebook-annotations') || doc.querySelector('.kp-notebook-content-limit-state') ||
                doc.querySelector('.kp-notebook-annotations-next-page-start');
            if (!hasFrame) throw shapeError('本ごとのハイライト', summarizeShape(doc));
            var scope = doc.querySelector('#kp-notebook-annotations') || doc;
            var rows = scope.querySelectorAll('.a-row.a-spacing-base');
            var items = [];
            for (var i = 0; i < rows.length; i++) {
                if (!rows[i].querySelector('#highlight') && !rows[i].querySelector('#note')) continue;
                var it = parseRow(rows[i]);
                if (it) items.push(it);
            }
            var hc = doc.getElementById('kp-notebook-highlights-count');
            var nc = doc.getElementById('kp-notebook-notes-count');
            var declared = null;
            if (hc && toInt(txt(hc)) != null) declared = { highlights: toInt(txt(hc)), notes: nc ? (toInt(txt(nc)) || 0) : 0 };
            return {
                items: items,
                nextToken: val(doc.querySelector('.kp-notebook-annotations-next-page-start')).trim(),
                contentLimitState: val(doc.querySelector('.kp-notebook-content-limit-state')).trim(),
                declared: declared,
                notice: detectLimitNotice(doc)
            };
        }

        function itemKey(it) { return (it.location != null ? it.location : '') + '\u0001' + it.text + '\u0001' + (it.note || ''); }

        function dedupe(items) {
            var seen = {}; var out = [];
            for (var i = 0; i < items.length; i++) { var k = itemKey(items[i]); if (seen[k]) continue; seen[k] = 1; out.push(items[i]); }
            return out;
        }

        function isTruncated(it) { return /(…|\.\.\.)$/.test(it.text || ''); }

        /* 欠けの判定 (D6 の3段): ①件数の表示と比べる ②告知 ③本文が「…」で切れている */
        function judgeLimited(p) {
            var got = p.items.filter(function (it) { return it.text; }).length;
            if (p.declared && p.declared.highlights > got) {
                return { limited: true, reason: 'count', limitedNote: '' };
            }
            if (p.notice) return { limited: true, reason: 'notice', limitedNote: 'Amazon のページに上限の告知があります。' };
            var t = p.items.filter(isTruncated).length;
            if (t > 0) return { limited: true, reason: 'truncated', limitedNote: '途中で切れているハイライトが ' + t + ' 件あります。' };
            return { limited: false, reason: null, limitedNote: '' };
        }

        function bookUrl(base, asin, cls, token) {
            return base + '?asin=' + encodeURIComponent(asin) + '&contentLimitState=' + encodeURIComponent(cls || '') + '&token=' + encodeURIComponent(token || '');
        }

        /* 1冊を最後のページまで読む。deps: { base, fetchHtml(url)→Promise<string>, parseHtml(html)→Document } */
        async function fetchBook(book, deps) {
            var all = []; var cls = ''; var token = ''; var declared = null; var notice = false; var seenTokens = {};
            for (var n = 0; n < MAX_PAGES_PER_BOOK; n++) {
                var html = await deps.fetchHtml(bookUrl(deps.base, book.asin, cls, token));
                var doc = deps.parseHtml(html);
                var p = parseBookPage(doc);
                if (p.declared && !declared) declared = p.declared;
                if (p.notice) notice = true;
                var before = all.length;
                all = dedupe(all.concat(p.items));
                if (!p.nextToken || seenTokens[p.nextToken] || all.length === before) break;
                seenTokens[p.nextToken] = 1;
                token = p.nextToken; cls = p.contentLimitState;
            }
            var j = judgeLimited({ items: all, declared: declared, notice: notice });
            var out = { asin: book.asin, title: book.title || '', author: book.author || '', items: all };
            if (declared) out.declared = declared;
            if (j.limited) { out.limited = true; if (j.limitedNote) out.limitedNote = j.limitedNote; }
            return out;
        }

        /* 全部の本を読む。同時に concurrency 本 (既定3)・本ごとに retries 回 (既定2) やり直す。
           1冊でも読めなければ全体を失敗 (何も返さない)。返り値は本ごとの配列 (中継の items)。 */
        async function scrapeAll(books, deps) {
            var conc = deps.concurrency || 3; var retries = deps.retries != null ? deps.retries : 2;
            var results = new Array(books.length); var next = 0; var done = 0; var failed = null;
            async function one(i) {
                var last = null;
                for (var a = 0; a <= retries; a++) {
                    try { return await fetchBook(books[i], deps); } catch (e) { last = e; if (e && e.isShape) break; }
                }
                var err = new Error('本ごとのハイライトを読めませんでした（' + (i + 1) + '冊目・' + (retries + 1) + '回試した・' +
                    (last && last.isShape ? '形: ' + last.shape : '理由: ' + String((last && last.message) || last).slice(0, 80)) + '）');
                err.stage = '本ごとのハイライト';
                throw err;
            }
            async function worker() {
                while (!failed && next < books.length) {
                    var i = next++;
                    try { results[i] = await one(i); done++; if (deps.onProgress) deps.onProgress(done, books.length); }
                    catch (e) { failed = failed || e; }
                }
            }
            var ws = []; for (var w = 0; w < Math.min(conc, books.length); w++) ws.push(worker());
            await Promise.all(ws);
            if (failed) throw failed;
            return results;
        }

        function countItems(list) {
            var items = 0; var limited = 0;
            for (var i = 0; i < list.length; i++) { items += list[i].items.length; if (list[i].limited) limited++; }
            return { books: list.length, items: items, limitedBooks: limited };
        }

        return {
            isNotebookPage: isNotebookPage, summarizeShape: summarizeShape, parseBookList: parseBookList,
            collectBookList: collectBookList, parseBookPage: parseBookPage, detectLimitNotice: detectLimitNotice,
            dedupe: dedupe, judgeLimited: judgeLimited, bookUrl: bookUrl, fetchBook: fetchBook,
            scrapeAll: scrapeAll, countItems: countItems
        };
    }
    var api = kindleNotebookScraperFactory();
    api.factory = kindleNotebookScraperFactory;
    root.KindleNotebookScraper = api;
})(typeof window !== 'undefined' ? window : globalThis);
