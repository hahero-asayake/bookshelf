// @vitest-environment node
// イシュー#1005: 記事のページの枠 (/reader-actions・#979) の札の見た目 (ハヘロの決め 問1＝A)。
// 枠は別の文書で記事の CSS 変数を受け継がない＝記事の <html data-color> を ?c= で渡し、枠は配色の写しを持つ。
// 写しを generator の ARTICLE_COLOR_TOKENS と字のまま突き合わせる (片方だけ変えたら赤)。配信 Worker の fetch を通す。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { READER_COLOR_TOKENS, READER_DEFAULT_COLOR, READER_FONT_SANS, parseReaderColor, withReaderActionsFrame, renderReaderActionsScript } from '../../cf-worker/reader-actions.js';

await import('../../js/publish-article-generator.js');
const GEN = globalThis.ARTICLE_COLOR_TOKENS;
const ORIGIN = 'https://bookshelf.asayake.org';
const PID = 'AAAAAAAAA1';
const SITE = 's1';
const KEYS = ['surface', 'txt', 'sub', 'line', 'acc', 'accT'];
const article = (color) => `<html lang="ja" data-layout="book-a-shelf-a"${color ? ` data-color="${color}"` : ''}><body><article class="article"><h1>題</h1><p>本文</p>\n</article>\n<footer class="pub-footer"><p>©</p></footer></body></html>`;

function env(html) {
    const kv = new Map([['uname:alice', JSON.stringify({ uid: 'u1', siteId: SITE })]]);
    const files = { [`sites/${SITE}/${PID}/index.html`]: html };
    return {
        KV: { async get(k, t) { const v = kv.get(k); return v == null ? null : (t === 'json' ? JSON.parse(v) : v); } },
        BUCKET: { async get(k) { const b = files[k]; return b == null ? null : { body: b, httpEtag: '"e1"', async text() { return b; } }; }, async head(k) { return files[k] == null ? null : { key: k }; } },
        GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'https://hub.asayake.org'
    };
}
async function get(e, p) {
    const pending = [];
    const res = await worker.fetch(new Request(ORIGIN + p, { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone)' } }), e, { waitUntil(x) { pending.push(x); } });
    await Promise.all(pending);
    return res;
}
beforeEach(() => {
    const store = new Map();
    globalThis.caches = { default: { async match(r) { const x = store.get(r.url); return x ? x.clone() : null; }, async put(r, res) { store.set(r.url, res); } } };
});

describe('枠の配色の写し (イシュー#1005)', () => {
    it('写しの名前と6つの値は generator の ARTICLE_COLOR_TOKENS と同じ', () => {
        expect(Object.keys(READER_COLOR_TOKENS).sort()).toEqual(Object.keys(GEN).sort());
        for (const [k, t] of Object.entries(READER_COLOR_TOKENS)) {
            for (const v of KEYS) expect(`${k}.${v}=${t[v]}`).toBe(`${k}.${v}=${GEN[k][v]}`);
        }
    });
    it('既定は generator の既定 (aqua-white)・知らない値は既定', () => {
        expect(READER_DEFAULT_COLOR).toBe('aqua-white');
        expect(parseReaderColor('rose-dark')).toBe('rose-dark');
        for (const c of ['', null, 'x', 'constructor', '__proto__', 'rose-dark"']) expect(parseReaderColor(c)).toBe('aqua-white');
    });
    it('枠の字は記事の本文と同じ書体', () => {
        expect(READER_FONT_SANS).toBe(globalThis.ARTICLE_TYPE.sans);
    });
});

describe('記事の配色を枠へ渡す (?c=)', () => {
    it('記事の data-color を枠の src の ?c= に載せる', async () => {
        const html = await (await get(env(article('rose-dark')), `/alice/${PID}/`)).text();
        expect(html).toContain(`src="/reader-actions?a=alice/${PID}&amp;c=rose-dark"`);
    });
    it('data-color が無い・知らない値の時は ?c= を付けない', () => {
        expect(withReaderActionsFrame(article(''), 'alice', PID)).toContain(`src="/reader-actions?a=alice/${PID}" `);
        expect(withReaderActionsFrame(article('zzz'), 'alice', PID)).toContain(`src="/reader-actions?a=alice/${PID}" `);
    });
    it('枠のページは ?c= の配色で変数を組む・知らない値は既定', async () => {
        const dark = await (await get(env(article('')), `/reader-actions?a=alice/${PID}&c=rose-dark`)).text();
        const t = GEN['rose-dark'];
        expect(dark).toContain(`--surface:${t.surface};--txt:${t.txt};--sub:${t.sub};--line:${t.line};--acc:${t.acc};--acc-t:${t.accT}`);
        const bad = await (await get(env(article('')), `/reader-actions?a=alice/${PID}&c=%22%3E%3Cscript%3E`)).text();
        expect(bad).toContain(`--acc:${GEN['aqua-white'].acc};`);
        expect(bad).not.toContain('<script>');
    });
});

describe('札 (A)：アイコン＋字＋数・押すと差し色で塗る', () => {
    it('ボタンとリンクはインライン SVG のアイコンと字 (絵文字無し)・押した後は差し色で塗る CSS・hover と focus-visible', async () => {
        const html = await (await get(env(article('aqua-white')), `/reader-actions?a=alice/${PID}&c=aqua-white`)).text();
        for (const id of ['ra-like', 'ra-bm', 'ra-like-link', 'ra-bm-link']) {
            expect(html).toMatch(new RegExp(`id="${id}"[^>]*>\\s*<svg class="ra-ic"[^>]*aria-hidden="true"`));
        }
        expect(html).toContain('<span>スキ</span><span id="ra-like-n" class="ra-n"></span>');
        expect(html).toContain('<span id="ra-bm-t">ブックマーク</span>');
        expect(html).not.toContain('ブックマークする');
        expect(html).toContain('.ra-btn[aria-pressed="true"]{background:var(--acc);border-color:var(--acc);color:var(--acc-t)}');
        expect(html).toContain('.ra-btn:hover{');
        expect(html).toContain('.ra-btn:focus-visible{');
        expect(html).toMatch(/\.ra-btn\{[^}]*min-height:44px/);
        expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}☀-➿]/u);
    });
    it('押した後の字は「ブックマーク済」・未ログインは開いた時から札の段を隠して同じ場所にログイン', () => {
        const js = renderReaderActionsScript('https://hub.asayake.org');
        expect(js).toContain("state.bm ? 'ブックマーク済' : 'ブックマーク'");
        expect(js).toMatch(/show\('ra-row', false\);\s*show\('ra-login', true\);/);
        expect(js).toMatch(/show\('ra-login', false\);\s*show\('ra-row', true\);/);
        // 開いた時に鍵が無ければログインのボタン (押す前から)・他のタブのログアウトでもログインのボタンへ
        expect(js).toMatch(/if \(!getKey\(\)\) needLogin\(''\);\s*readAll\(\)/);
        expect(js).toContain("if (getKey()) showRow(); else needLogin('');");
    });
});
