// イシュー#934: Kindle ノートブックのスクレイパー (js/kindle-notebook-scraper.js) と
// ハイライト用の取込ブックマーク (screens/import.js _buildKindleHighlightsBookmarkletCode) の単体。
// 見本の HTML は tests/fixtures/kindle-notebook/ (作り物)。
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../js/kindle-notebook-scraper.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = resolve(HERE, '../fixtures/kindle-notebook');
const html = (name) => readFileSync(resolve(FIX, name), 'utf8');
const parse = (h) => new DOMParser().parseFromString(h, 'text/html');

let K;
beforeAll(() => { K = window.KindleNotebookScraper; });

// fetchHtml の模擬: asin と token で見本を返す。呼ばれた URL を記録する。
function fakeSite(map) {
    const calls = [];
    const fetchHtml = async (url) => {
        calls.push(url);
        const u = new URL(url);
        const key = u.searchParams.get('asin') + '|' + u.searchParams.get('token');
        const v = map[key];
        if (typeof v === 'function') return v();
        if (v == null) throw new Error('no page: ' + key);
        return html(v);
    };
    return { calls, deps: { base: 'https://read.amazon.co.jp/notebook', fetchHtml, parseHtml: parse } };
}

describe('ノートブックのページの見分け', () => {
    it('read.amazon.co.jp/notebook はノートブック・他は違う', () => {
        expect(K.isNotebookPage({ hostname: 'read.amazon.co.jp', pathname: '/notebook' }, parse(html('other-page.html')))).toBe(true);
        expect(K.isNotebookPage({ hostname: 'www.amazon.co.jp', pathname: '/hz/mycd' }, parse(html('other-page.html')))).toBe(false);
        expect(K.isNotebookPage({ hostname: 'example.test', pathname: '/' }, parse(html('library.html')))).toBe(true);
    });
});

describe('本の一覧', () => {
    it('一覧を読み、著者の前置きを外す', () => {
        const books = K.parseBookList(parse(html('library.html')));
        expect(books).toEqual([
            { asin: 'BTEST00001', title: '見本の本 その一', author: '見本 太郎' },
            { asin: 'BTEST00002', title: '見本の本 その二', author: '見本 花子' }
        ]);
    });

    it('下へ送ると続きが読まれる一覧を、数が増えなくなるまで送って揃える', async () => {
        const doc = parse(html('library.html'));
        const lib = doc.getElementById('kp-notebook-library');
        let added = 0; let scrolls = 0;
        const scroll = () => {
            scrolls++;
            if (added < 3) { // 3回だけ続きが来る (1回に1冊)
                added++;
                const d = doc.createElement('div');
                d.id = 'BTESTX000' + added; d.className = 'kp-notebook-library-each-book';
                d.innerHTML = '<h2 class="kp-notebook-searchable">見本の続き ' + added + '</h2><p class="kp-notebook-searchable">著者: 見本</p>';
                lib.appendChild(d);
            }
        };
        const seen = [];
        const books = await K.collectBookList(doc, { scroll, wait: async () => {}, onProgress: (n) => seen.push(n) });
        expect(books.length).toBe(5);
        expect(seen).toEqual([3, 4, 5]);
        expect(scrolls).toBe(5); // 増えた3回 + 増えなかった2回で止まる
    });

    it('一覧の枠も本も無いページは形の失敗 (本文を含めない)', async () => {
        await expect(K.collectBookList(parse(html('other-page.html')), { wait: async () => {}, maxRounds: 2 }))
            .rejects.toThrow(/段: 本の一覧・形: library=0 books=0/);
    });
});

describe('1冊のハイライト', () => {
    it('1ページ目: 本文・メモ・位置・ページ・色・次の token・件数の表示', () => {
        const p = K.parseBookPage(parse(html('book-p1.html')));
        expect(p.items).toEqual([
            { text: '見本の文その一。上限という語が本文に在っても告知ではない。', note: '見本のメモ', location: 120, color: 'yellow' },
            { text: '見本の文その二。', location: 230, page: 15, color: 'blue' }
        ]);
        expect(p.nextToken).toBe('TOKEN-2');
        expect(p.contentLimitState).toBe('STATE-A');
        expect(p.declared).toEqual({ highlights: 3, notes: 1 });
        expect(p.notice).toBe(false); // 本文の中の「上限」は告知に数えない
    });

    it('ページ送り: token と contentLimitState を次へ渡し、重複を除いて最後まで読む', async () => {
        const site = fakeSite({ 'BTEST00001|': 'book-p1.html', 'BTEST00001|TOKEN-2': 'book-p2.html' });
        const b = await K.fetchBook({ asin: 'BTEST00001', title: 'T', author: 'A' }, site.deps);
        expect(site.calls.length).toBe(2);
        expect(site.calls[1]).toContain('contentLimitState=STATE-A');
        expect(site.calls[1]).toContain('token=TOKEN-2');
        expect(b.items.map(i => i.text)).toEqual(['見本の文その一。上限という語が本文に在っても告知ではない。', '見本の文その二。', '見本の文その三。']);
        expect(b.items[0].note).toBe('見本のメモ');
        expect(b.declared).toEqual({ highlights: 3, notes: 1 });
        expect(b.limited).toBeUndefined(); // 3件の表示で3件取れた
    });

    it('0件の本は items が空で欠けにしない', async () => {
        const site = fakeSite({ 'BTEST00002|': 'book-empty.html' });
        const b = await K.fetchBook({ asin: 'BTEST00002', title: 'T2', author: '' }, site.deps);
        expect(b.items).toEqual([]);
        expect(b.limited).toBeUndefined();
    });

    it('件数の表示より取れた件数が少ない本は limited', async () => {
        const site = fakeSite({ 'B1|': 'book-count-short.html' });
        const b = await K.fetchBook({ asin: 'B1' }, site.deps);
        expect(b.items.length).toBe(2);
        expect(b.declared.highlights).toBe(5);
        expect(b.limited).toBe(true);
    });

    it('上限の告知が在る本は limited (告知の文を limitedNote に写さない)', async () => {
        const site = fakeSite({ 'B1|': 'book-notice.html' });
        const b = await K.fetchBook({ asin: 'B1' }, site.deps);
        expect(b.limited).toBe(true);
        expect(b.limitedNote).toBe('Amazon のページに上限の告知があります。');
    });

    it('本文が「…」で切れている本は limited', () => {
        const j = K.judgeLimited({ items: [{ text: 'あいう…' }, { text: 'えお' }], declared: null, notice: false });
        expect(j).toMatchObject({ limited: true, reason: 'truncated' });
        expect(K.judgeLimited({ items: [{ text: 'えお' }], declared: null, notice: false }).limited).toBe(false);
    });

    it('形が違うページは段と形の要約だけの失敗 (本文を含めない)', () => {
        let err;
        try { K.parseBookPage(parse(html('other-page.html'))); } catch (e) { err = e; }
        expect(err && err.isShape).toBe(true);
        expect(err.message).toMatch(/段: 本ごとのハイライト・形: /);
        expect(err.message).not.toContain('ノートブックではない');
    });
});

describe('全部の本を読む', () => {
    it('同時に3本まで・本ごとの配列で返す', async () => {
        let inFlight = 0; let peak = 0;
        const map = {};
        const books = [];
        for (let i = 0; i < 7; i++) {
            const asin = 'BQ' + i; books.push({ asin, title: 't' + i, author: '' });
            map[asin + '|'] = async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise(r => setTimeout(r, 5)); inFlight--; return html('book-empty.html'); };
        }
        const site = fakeSite(map);
        const prog = [];
        const out = await K.scrapeAll(books, { ...site.deps, onProgress: (d, t) => prog.push(d + '/' + t) });
        expect(out.map(b => b.asin)).toEqual(books.map(b => b.asin));
        expect(peak).toBe(3);
        expect(prog[prog.length - 1]).toBe('7/7');
        expect(K.countItems(out)).toEqual({ books: 7, items: 0, limitedBooks: 0 });
    });

    it('通信の失敗は本ごとに2回やり直す', async () => {
        let n = 0;
        const site = fakeSite({ 'B1|': () => { n++; if (n < 3) throw new Error('HTTP 503'); return html('book-empty.html'); } });
        const out = await K.scrapeAll([{ asin: 'B1' }], site.deps);
        expect(n).toBe(3);
        expect(out.length).toBe(1);
    });

    it('やり直しても駄目な本が1冊あれば全体を失敗にし、何も返さない', async () => {
        const site = fakeSite({ 'B1|': 'book-empty.html', 'B2|': () => { throw new Error('HTTP 500'); } });
        await expect(K.scrapeAll([{ asin: 'B1' }, { asin: 'B2' }], site.deps)).rejects.toThrow(/2冊目・3回試した・理由: HTTP 500/);
    });

    it('形が違う時はやり直さずに失敗にし、文は形の要約だけ', async () => {
        let n = 0;
        const site = fakeSite({ 'B1|': () => { n++; return html('other-page.html'); } });
        const p = K.scrapeAll([{ asin: 'B1' }], site.deps);
        await expect(p).rejects.toThrow(/形: library=0/);
        expect(n).toBe(1);
    });
});

describe('ハイライト用の取込ブックマーク', () => {
    let code;
    beforeAll(async () => {
        // import.js は VirtualBookshelf.prototype へ写す作り。元の class を直接読まずに、生成メソッドだけを取り出して呼ぶ。
        const src = readFileSync(resolve(HERE, '../../js/screens/import.js'), 'utf8');
        const pick = (name) => {
            const s = src.indexOf('\n    ' + name + '() {');
            const e = src.indexOf('\n    }\n', s);
            return src.slice(s + 1, e + 6);
        };
        const obj = new Function(`return {${pick('_buildKindleBookmarkletPanelCode')},\n${pick('_buildKindleHighlightsBookmarkletCode')}};`)();
        const url = obj._buildKindleHighlightsBookmarkletCode();
        expect(url.startsWith('javascript:')).toBe(true);
        code = decodeURIComponent(url.slice('javascript:'.length));
    });

    it('構文が通り、読み方を埋め込んでいる', () => {
        expect(() => new Function(code)).not.toThrow();
        expect(code).toContain('kindleNotebookScraperFactory');
        expect(code).toContain("type:'kindleHighlightsExport'");
        expect(code).toContain('/kindle/relay');
    });
});
