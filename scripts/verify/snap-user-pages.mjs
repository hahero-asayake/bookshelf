#!/usr/bin/env node
// 公開の利用者のページと記事の「見え方」を控える (読むだけ・GET だけ)。切り替えの前後で同じ URL で出るかを比べる用 (イシュー#973)。
// 使い方:
//   node scripts/verify/snap-user-pages.mjs --base=<配信の origin> --user=<名前> [--user=<名前2>] \
//        [--legacy=<旧 URL (例 ハブの /public/<siteId>/)>] --out=<出力 json>
//   比べる: node scripts/verify/snap-user-pages.mjs --diff=<前の json> --out=<後の json>
// 控える物 (1 URL ごと): 状態・最後の URL (リダイレクトの後)・<title>・canonical・og:url・og:title・書き手の名前
//   (meta author / .pp-name 等)・アイコンの src・記事へのリンク (./<publicId>/)・本文の sha256 と大きさ。
// 加えて /sitemap.xml の利用者の行と、/top の札の利用者への href。
// 名前・URL は引数で受ける (このファイルに書かない)。
import fs from 'node:fs';
import crypto from 'node:crypto';

const args = Object.fromEntries([]);
const multi = { user: [] };
for (const a of process.argv.slice(2)) {
    const m = a.match(/^--([a-z]+)=(.*)$/);
    if (!m) { console.error('引数の形: --key=value'); process.exit(2); }
    if (m[1] === 'user') multi.user.push(m[2]); else args[m[1]] = m[2];
}
if (args.diff) { diff(args.diff, args.out); process.exit(0); }
if (!args.base || !multi.user.length || !args.out) {
    console.error('usage: snap-user-pages.mjs --base=<origin> --user=<名前>... [--legacy=<URL>] --out=<json>');
    process.exit(2);
}
const base = args.base.replace(/\/$/, '');

const pick = (html, re) => { const m = html.match(re); return m ? m[1] : null; };
function readHead(html) {
    return {
        title: pick(html, /<title>([^<]*)<\/title>/i),
        canonical: pick(html, /<link[^>]+rel="canonical"[^>]+href="([^"]*)"/i),
        ogUrl: pick(html, /<meta[^>]+property="og:url"[^>]+content="([^"]*)"/i),
        ogTitle: pick(html, /<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i),
        ogImage: pick(html, /<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i),
        author: pick(html, /<meta[^>]+name="author"[^>]+content="([^"]*)"/i)
            || pick(html, /class="[^"]*(?:pp-name|author-name|art-author)[^"]*"[^>]*>\s*(?:<[^>]+>\s*)*([^<]+)</i),
        avatar: pick(html, /<img[^>]+class="[^"]*(?:pp-avatar|avatar)[^"]*"[^>]+src="([^"]*)"/i)
            || pick(html, /<img[^>]+src="([^"]*avatar[^"]*)"/i),
        articleLinks: [...new Set([...html.matchAll(/href="((?:\.\/|\/[^"/]+\/)?[A-Za-z0-9_-]{10}\/)"/g)].map((m) => m[1]))].sort(),
        hasCopyright: /©/.test(html),
        hasSourceLine: /出典|書影・書誌情報/.test(html),
    };
}

async function get(url, { follow = true } = {}) {
    const r = await fetch(url, { redirect: follow ? 'follow' : 'manual', signal: AbortSignal.timeout(20000) });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, finalUrl: r.url || url, location: r.headers.get('location'), type: r.headers.get('content-type'), buf };
}
async function snap(url, { html = true, follow = true } = {}) {
    try {
        const g = await get(url, { follow });
        const row = { url, status: g.status, finalUrl: g.finalUrl, bytes: g.buf.length, sha256: crypto.createHash('sha256').update(g.buf).digest('hex') };
        if (!follow) row.location = g.location;
        if (html && /html/.test(g.type || '')) Object.assign(row, readHead(g.buf.toString('utf8')));
        return row;
    } catch (e) { return { url, error: String(e && e.message || e) }; }
}

const out = { at: new Date().toISOString(), base, pages: [], sitemap: {}, top: {}, legacy: null };
for (const u of multi.user) {
    const top = await snap(`${base}/${encodeURIComponent(u)}/`);
    out.pages.push({ kind: 'user-top', user: u, ...top });
    out.pages.push({ kind: 'user-noslash', user: u, ...(await snap(`${base}/${encodeURIComponent(u)}`, { html: false, follow: false })) });
    for (const l of top.articleLinks || []) {
        const abs = new URL(l, `${base}/${encodeURIComponent(u)}/`).href;
        out.pages.push({ kind: 'article', user: u, ...(await snap(abs)) });
        out.pages.push({ kind: 'og', user: u, ...(await snap(abs + 'og.png', { html: false })) });
    }
}
const sm = await get(`${base}/sitemap.xml`).catch(() => null);
if (sm) {
    const locs = [...sm.buf.toString('utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    for (const u of multi.user) out.sitemap[u] = locs.filter((l) => l.startsWith(`${base}/${encodeURIComponent(u)}/`)).sort();
    out.sitemap.status = sm.status;
}
const tp = await get(`${base}/top`).catch(() => null);
if (tp) {
    const hrefs = [...tp.buf.toString('utf8').matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    for (const u of multi.user) out.top[u] = [...new Set(hrefs.filter((h) => h.includes(`/${encodeURIComponent(u)}/`)))].sort();
    out.top.status = tp.status;
}
if (args.legacy) out.legacy = await snap(args.legacy, { html: false, follow: false });
fs.writeFileSync(args.out, JSON.stringify(out, null, 1));
const bad = out.pages.filter((p) => p.error || (p.status >= 400 && p.kind !== 'user-noslash'));
console.log(JSON.stringify({ pages: out.pages.length, bad: bad.length, sitemap: Object.fromEntries(multi.user.map((u) => [u, (out.sitemap[u] || []).length])), legacy: out.legacy && out.legacy.status }));

// 前後を比べる: URL ごとに 状態・最後の URL・canonical・og:url・書き手・アイコン・記事のリンクが同じか
function diff(beforePath, afterPath) {
    const a = JSON.parse(fs.readFileSync(beforePath, 'utf8')), b = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
    const keys = ['status', 'finalUrl', 'location', 'canonical', 'ogUrl', 'author', 'avatar', 'articleLinks'];
    const byUrl = new Map(b.pages.map((p) => [p.url, p]));
    let n = 0;
    for (const p of a.pages) {
        const q = byUrl.get(p.url);
        if (!q) { console.log(`無くなった: ${p.url}`); n++; continue; }
        for (const k of keys) if (JSON.stringify(p[k]) !== JSON.stringify(q[k])) { console.log(`違う ${k}: ${p.url}\n  前 ${JSON.stringify(p[k])}\n  後 ${JSON.stringify(q[k])}`); n++; }
    }
    for (const u of Object.keys(a.sitemap)) if (u !== 'status' && JSON.stringify(a.sitemap[u]) !== JSON.stringify(b.sitemap[u])) { console.log(`sitemap の行が違う: ${u}`); n++; }
    if (a.legacy && b.legacy && (a.legacy.status !== b.legacy.status || a.legacy.location !== b.legacy.location)) { console.log('旧 URL の行き先が違う'); n++; }
    console.log(n ? `違い ${n} 件` : '違い 0 件');
    process.exitCode = n ? 1 : 0;
}
