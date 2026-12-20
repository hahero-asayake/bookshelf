// 書いた人の部品の差し込み (イシュー#896)。
// 記事のページ (sites/<siteId>/<publicId>/index.html) を配る時に、同じサイトの profile.json の部品で
// 「書いた人の部分」(書き手の行・この記事を書いた人の箱・og:site_name・<title> の名前・©の行・JSON-LD の author) を新しくする。
// ＝反映 (自分のページだけの書き出し) で profile.json を置き直せば、記事のページを出し直さずに名前・アイコン・自己紹介が新しくなる。
//
// 決まり:
//  - 純粋な関数。HTMLRewriter は使わない (node の単体テストで通すため・ページは数十KBなので文字列で足りる)。
//  - profile.json の道では、部品 (parts.byline・parts.authorBox) は端末が js/public-profile.js で作った物。
//    D1 の道 (servedArticlePart・切り替え PROFILE_FROM_D1・イシュー#959) では profile-part.js の buildProfilePart が同じ形で組む。
//    Worker が組むのは、名前1つから決まる字 (og:site_name・title の後ろ・©の行・JSON-LD の author.name) だけ。
//  - 印 `<!--pp:<名>-->…<!--/pp:<名>-->` の在るページは印の中を置き換える。
//  - 印の無いページ (#862 以後の今の生成器の出力) は、今の形に当てて置き換える。当たらない所が1つでもあれば何もしない (素通し)。
//    手で変えたページ・古い生成器のページ (#862 より前＝箱の無い物) を壊さないことを優先する (②の指示)。
//  - profile が無い・形が違う時はページをそのまま返す。
//  - profile.hidden (運営がプロフィールを隠した) の時は、自己紹介とアイコンを出さない。

import { buildProfilePart } from './profile-part.js';
import { listPublishedArticleIds } from './seo.js';
import { HUB_BRAND } from './hub-chrome.js';

const PART_NAMES = ['byline', 'authorBox'];

export function escHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function unescHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// 受け取った profile.json を確かめて整える。使えない時は null。
export function normalizeProfilePart(profile) {
    if (!profile || typeof profile !== 'object') return null;
    const name = typeof profile.name === 'string' ? profile.name : '';
    if (!name) return null;
    const src = profile.parts && typeof profile.parts === 'object' ? profile.parts : {};
    const parts = {};
    for (const k of PART_NAMES) {
        if (typeof src[k] === 'string' && src[k]) parts[k] = profile.hidden ? hideParts(src[k]) : src[k];
    }
    return { name, parts, hidden: !!profile.hidden };
}

// 隠されている時: 自己紹介の字とアイコンの絵を抜く (名前と行き先は残す)。
function hideParts(html) {
    return html
        .replace(/<span class="pp-author-bio">[\s\S]*?<\/span>/g, '')
        .replace(/<img class="pp-[a-z-]+-av"[^>]*>/g, '');
}

function countOf(str, re) {
    const m = str.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'));
    return m ? m.length : 0;
}

// 1か所だけ当たる時だけ置き換える。当たらない・2か所以上なら null (＝呼び出し側で素通し)。
function replaceOnce(html, re, fn) {
    if (countOf(html, re) !== 1) return null;
    return html.replace(re, fn);
}

// og:site_name の「<名前> の本棚」から今のページに焼き込まれた名前 (esc 済みの字) を取る。
function bakedName(html) {
    const re = /<meta property="og:site_name" content="([^"]*) の本棚">/;
    if (countOf(html, re) !== 1) return null;
    return html.match(re)[1];
}

// 印の在るページ: 印の中を部品で置き換える。
function applyMarked(html, p) {
    let out = html;
    for (const k of PART_NAMES) {
        if (!(k in p.parts)) continue;
        const re = new RegExp(`<!--pp:${k}-->[\\s\\S]*?<!--/pp:${k}-->`);
        if (countOf(out, re) > 1) return null;
        out = out.replace(re, () => `<!--pp:${k}-->${p.parts[k]}<!--/pp:${k}-->`);
    }
    return out;
}

// 印の無いページ (#862 以後の今の形): 箱と書き手の行を形で当てる。
function applyLegacy(html, p) {
    let out = html;
    if ('authorBox' in p.parts) {
        out = replaceOnce(out, /<aside class="pp-author" aria-label="この記事を書いた人">[\s\S]*?<\/aside>/, () => p.parts.authorBox);
        if (out === null) return null;
    } else return null;   // 箱の無いページ (#862 より前) には足さない＝素通し
    if ('byline' in p.parts) {
        const re = /<p class="pp-byline"><a href="\.\.\/">[\s\S]*?<\/a><\/p>/;
        const n = countOf(out, re);
        if (n > 1) return null;
        if (n === 1) out = out.replace(re, () => p.parts.byline);
    }
    return out;
}

// 名前1つから決まる字 (head・©・JSON-LD)。old は焼き込まれた名前 (esc 済み)。
function applyName(html, old, p) {
    const nameEsc = escHtml(p.name);
    let out = html;
    // og:site_name
    out = out.replace(`<meta property="og:site_name" content="${old} の本棚">`, () => `<meta property="og:site_name" content="${HUB_BRAND}">`); // イシュー#1006: 読む場の名前 (名前は先に bakedName で読む)
    // <title>題 — 名前</title>＝題は og:title から取る (同じページの中の値＝生成器と同じ esc 済み)
    const t = out.match(/<meta property="og:title" content="([^"]*)">/);
    if (t) {
        const reTitle = /<title>[^<]*<\/title>/;
        if (countOf(out, reTitle) === 1 && out.match(reTitle)[0] === `<title>${t[1]} — ${old}</title>`) {
            out = out.replace(reTitle, () => `<title>${t[1]} — ${nameEsc}</title>`);
        }
    }
    // og:description・description・twitter:description の既定 (説明の無い記事＝「名前 の本棚」) だけ
    for (const attr of ['property="og:description"', 'name="description"', 'name="twitter:description"']) {
        out = out.replace(`<meta ${attr} content="${old} の本棚">`, () => `<meta ${attr} content="${nameEsc} の本棚">`);
    }
    // ©の行
    out = out.replace(/(<p class="pub-rights">© \d{4} )([^　<]*)(　)/, (m, a, n, b) => (n === old ? `${a}${nameEsc}${b}` : m));
    // JSON-LD author.name (JSON の文字列。生成器は JSON.stringify の後に < を \u003c にしている)
    out = out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (m, body) => {
        try {
            const data = JSON.parse(body);
            if (!data || !data.author || typeof data.author !== 'object') return m;
            data.author.name = p.name;
            // 説明の無い記事の既定 (「名前 の本棚」) は og:description と同じく新しい名前にする
            if (data.description === `${unescHtml(old)} の本棚`) data.description = `${p.name} の本棚`;
            return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
        } catch (e) { return m; }
    });
    return out;
}

// ===== v2: 名前を焼かない記事 (イシュー#959・⑦のアプリが出す形) =====
// 契約 (アプリが置く物 → ハブが入れる物):
//  - 頭に `<!--pp:v2-->` (この印が在れば v2 の道。v1・印なしの道は通らない)
//  - `<!--pp:head--><!--/pp:head-->` → 中に `<meta property="og:site_name" content="<HUB_BRAND>">` (読む場の名前・イシュー#1006。前は「名前 の本棚」)
//  - `<title>題</title>` (1つ) → `<title>題 — 名前</title>`
//  - JSON-LD の Article は author を持たない → author {"@type":"Person", name, url: 利用者のページ} を足す (< は \u003c)
//    url は opts.userUrl、無ければ JSON-LD の url (記事の URL) の1つ上。どちらも https でなければ付けない。
//  - ©の行 `© 年 <!--pp:name--><!--/pp:name-->　｜…` → 印の中に名前 (esc)
//  - 書き手の行・箱は空の印 `<!--pp:byline--><!--/pp:byline-->`・`<!--pp:authorBox--><!--/pp:authorBox-->` → 印の中に部品 (CSS はアプリが置く)
//  - 説明の無い記事は description を出さない (名前に依る既定を持たない＝ここで触る description は無い)
// 部品が無い (D1 が読めない・名前が空) 時は何も入れない＝印は空のまま配る (崩れない)。
export const V2_MARK = '<!--pp:v2-->';
export function isV2Page(html) { return typeof html === 'string' && html.includes(V2_MARK); }

function httpsUrl(u) {
    try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : ''; } catch (_) { return ''; }
}
function fillMark(html, k, inner) {
    return html.replace(new RegExp(`<!--pp:${k}-->[\\s\\S]*?<!--/pp:${k}-->`, 'g'), () => `<!--pp:${k}-->${inner}<!--/pp:${k}-->`);
}

function applyV2(html, p, opts = {}) {
    const body = applyMarked(html, p);
    if (body === null) return html;
    const nameEsc = escHtml(p.name);
    let out = fillMark(body, 'head', `<meta property="og:site_name" content="${HUB_BRAND}">`); // イシュー#1006: 読む場の名前
    out = fillMark(out, 'name', nameEsc);
    const reTitle = /<title>([^<]*)<\/title>/;
    if (countOf(out, reTitle) === 1) out = out.replace(reTitle, (m, t) => `<title>${t} — ${nameEsc}</title>`);
    out = out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (m, json) => {
        try {
            const data = JSON.parse(json);
            if (!data || typeof data !== 'object' || data['@type'] !== 'Article' || data.author) return m;
            const own = httpsUrl(opts.userUrl);
            let url = own;
            if (!url && data.url) { try { url = httpsUrl(new URL('../', httpsUrl(data.url)).href); } catch (_) { url = ''; } }
            data.author = { '@type': 'Person', name: p.name, ...(url ? { url } : {}) };
            return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
        } catch (e) { return m; }
    });
    return out;
}

// 記事のページに部品を差し込む。差し込めない時は html をそのまま返す。
// opts.userUrl (v2 の JSON-LD の author.url に使う利用者のページ・https のみ)。
export function applyAuthorPart(html, profile, opts = {}) {
    if (typeof html !== 'string' || !html) return html;
    const p = normalizeProfilePart(profile);
    if (!p) return html;
    if (isV2Page(html)) return applyV2(html, p, opts);
    const old = bakedName(html);
    if (old === null) return html;   // 記事のページの形でない＝素通し
    const marked = html.includes('<!--pp:');
    const body = marked ? applyMarked(html, p) : applyLegacy(html, p);
    if (body === null) return html;
    return applyName(body, old, p);
}

// 配る時の ETag: 記事の版と部品の版を分けて読める形 (本番の確かめに使う)。
export function combinedEtag(articleEtag, profileEtag) {
    const strip = (e) => String(e || '').replace(/^W\//, '').replace(/^"|"$/g, '');
    return `W/"${strip(articleEtag)}.${strip(profileEtag)}"`;
}

// 部品を通す対象か: 記事のページ (<publicId>/index.html) だけ。一覧 (index.html)・og.png・アイコンは通さない。
export function isArticlePage(sub) {
    return /^[^/]+\/index\.html$/.test(String(sub || ''));
}

// 配信の口 (bookshelf-cdn・旧道 serveSite) から呼ぶ: 記事のページの R2 の物 (obj) に、同じサイトの profile.json の部品を差し込む。
// profile.json が無い・読めない時は null (＝呼び出し側は obj をそのまま配る)。obj の本文は profile.json を読めた時だけ読む。
export async function articleWithPart(bucket, siteId, obj) {
    let prof;
    try { prof = await bucket.get(`sites/${siteId}/profile.json`); } catch (e) { return null; }
    if (!prof || typeof prof.text !== 'function' || typeof obj.text !== 'function') return null;
    let profile;
    try { profile = JSON.parse(await prof.text()); } catch (e) { return null; }
    const html = await obj.text();
    return { body: applyAuthorPart(html, profile), etag: combinedEtag(obj.httpEtag, prof.httpEtag) };
}

// 配る時に D1 から部品を組む道 (イシュー#959 step4・ADR-205 の改め)。
// 切り替え env.PROFILE_FROM_D1 === '1' かつ profiles の行の texts_at > 0 (自己紹介・リンクがハブに届いた人) の時だけ、
// D1 の行から buildProfilePart で部品を組んで差し込む。件数 (箱の「記事 N件」) は listPublishedArticleIds (sitemap と同じ判定)。
// それ以外 (切り替えが切・uid が分からない・行が無い・texts_at=0・名前が空・D1/R2 の例外) は今の profile.json の道 (articleWithPart)。
// ETag = 記事の版 . d<updated_at>-<件数>＝名前・アイコン・自己紹介・運営の非表示 (どれも updated_at を進める)・件数が替われば替わる。
// 写し (Cache API) は今の max-age=60 のまま＝名前を替えてから 60 秒以内に新しい名前で配られる。
// opts = { uid, username, origin }。origin は利用者のページ (author.url) とハブの /top の元 (https のみ)。
export async function servedArticlePart(env, siteId, obj, { uid = '', username = '', origin = '' } = {}) {
    if (env && env.PROFILE_FROM_D1 === '1' && env.DB && uid && typeof obj.text === 'function') {
        let built = null;
        try {
            const row = await env.DB.prepare(
                `SELECT display_name, avatar_v, status, bio, texts_at, updated_at FROM profiles WHERE uid = ?1`
            ).bind(uid).first();
            if (row && Number(row.texts_at) > 0) {
                const ids = await listPublishedArticleIds(env.BUCKET, siteId);
                const part = buildProfilePart(row, { count: ids.length, hubTopUrl: origin });
                if (part) built = { part, tag: `d${Number(row.updated_at) || 0}-${ids.length}` };
            }
        } catch (e) {
            console.warn('[author-part] D1 から組めない (profile.json の道で配る):', e && e.message);
            built = null;
        }
        if (built) {
            let userUrl = '';
            try { userUrl = username && origin ? new URL(`/${encodeURIComponent(username)}/`, origin).href : ''; } catch (_) { userUrl = ''; }
            const html = await obj.text();
            return { body: applyAuthorPart(html, built.part, { userUrl }), etag: combinedEtag(obj.httpEtag, built.tag) };
        }
    }
    return articleWithPart(env.BUCKET, siteId, obj);
}
