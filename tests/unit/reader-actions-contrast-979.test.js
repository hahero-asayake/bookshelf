// @vitest-environment node
// イシュー#979 step6: 記事のページの枠 (/reader-actions) の字が、記事の地の上で読める事を数で確かめる。
// 本番で、紺の記事の上に枠の黒い字が乗ってほぼ読めなかった (iframe は親の色を受け継がない)。
// #1005 で記事の配色を ?c= で枠へ渡す形になった。その形が全ての配色 (明・暗・補色) で
// 「字と地のコントラスト比 4.5 以上」を保つかを、配信 Worker の fetch を通して見る
// (記事のページ → 差し込まれた枠の src → 枠のページの :root の変数)。地は枠の後ろに透ける記事の地 (generator の bg)。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';

await import('../../js/publish-article-generator.js');
const GEN = globalThis.ARTICLE_COLOR_TOKENS;
const ORIGIN = 'https://bookshelf.asayake.org';
const PID = 'AAAAAAAAA1';
const SITE = 's1';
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

// WCAG 2 の相対輝度とコントラスト比。
function lum(hex) {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

// 記事のページを配信から取り、差し込まれた枠を開いて、枠の変数を読む。
async function frameVars(color) {
    const e = env(article(color));
    const html = await (await get(e, `/alice/${PID}/`)).text();
    const src = (html.match(/<iframe class="pp-reader" src="([^"]+)"/) || [])[1];
    expect(src, `記事 ${color} に枠が無い`).toBeTruthy();
    const frame = await (await get(e, src.replace(/&amp;/g, '&'))).text();
    const root = (frame.match(/:root\{([^}]*)\}/) || [])[1] || '';
    const v = Object.fromEntries(root.split(';').filter(Boolean).map((s) => s.split(':').map((x) => x.trim())));
    return { src, v };
}

describe('#979 枠の字は記事の地の上で読める (コントラスト比 4.5 以上)', () => {
    const colors = Object.keys(GEN);
    it('配色は明と暗の両方を含む', () => {
        expect(colors.some((c) => c.endsWith('-dark'))).toBe(true);
        expect(colors.some((c) => c.endsWith('-white'))).toBe(true);
    });
    for (const color of colors) {
        it(`${color}: ボタンの字・スキした人の字・押した後の字`, async () => {
            const { src, v } = await frameVars(color);
            expect(src).toContain(`c=${color}`);
            const bg = GEN[color].bg; // 枠の後ろに透ける記事の地
            expect(ratio(v['--txt'], bg), `ボタンの字/記事の地 ${color}`).toBeGreaterThanOrEqual(4.5);
            expect(ratio(v['--txt'], v['--surface']), `ボタンの字/ボタンの地 ${color}`).toBeGreaterThanOrEqual(4.5);
            expect(ratio(v['--sub'], bg), `スキした人の字/記事の地 ${color}`).toBeGreaterThanOrEqual(4.5);
            expect(ratio(v['--acc-t'], v['--acc']), `押した後の字/地 ${color}`).toBeGreaterThanOrEqual(4.5);
        });
    }
    it('配色の印が無い記事は明るい側 (aqua-white) の字＝明るい地で読める', async () => {
        const { src, v } = await frameVars('');
        expect(src).not.toContain('c=');
        expect(v['--txt']).toBe(GEN['aqua-white'].txt);
        expect(ratio(v['--txt'], GEN['aqua-white'].bg)).toBeGreaterThanOrEqual(4.5);
    });
});
